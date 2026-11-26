import { spawn } from 'node:child_process'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  buildApplySql,
  EXPECTED_CATALOG_SHA256,
  exitCodeForFailure,
  openIndependentInputRoots,
  parseCliArguments,
  rejectTargetAuthority,
  runBoundedProcess,
  sanitizeFailure,
  validateIndependentInputs,
  validateTrustedTempRoot,
} from './apply-operator-benefit-import.mjs'

const required = [
  '--candidate-dir','/custody/candidate','--review-dir','/custody/review','--import-dir','/custody/import',
  '--retained-root','/authority/retained','--retained-manifest','/authority/retained/manifest.json',
  '--retained-batch-id','batch','--public-leads','/authority/leads.jsonl','--company-index','/authority/companies.json',
  '--source-registry','/authority/sources.jsonl','--retained-manifest-sha256','1'.repeat(64),
  '--public-leads-sha256','2'.repeat(64),'--company-index-sha256','3'.repeat(64),
  '--source-registry-sha256','4'.repeat(64),'--decisions','/authority/decisions.jsonl',
  '--decisions-sha256','5'.repeat(64),'--producer-id','producer-alpha','--reviewer-id','reviewer-beta',
  '--reviewed-at','2026-11-25T00:00:00Z','--request-key','task10-test',
  '--batch-id','81000000-0000-0000-0000-000000000010',
  '--reviewed-item-namespace','82000000-0000-0000-0000',
  '--publication-namespace','83000000-0000-0000-0000',
]

test('CLI requires exactly one explicit mode and three explicit custody directories', () => {
  assert.equal(parseCliArguments([...required,'--dry-run']).mode,'dry-run')
  assert.equal(parseCliArguments([...required,'--apply']).mode,'apply')
  assert.throws(()=>parseCliArguments(required),/arguments/)
  assert.throws(()=>parseCliArguments([...required,'--apply','--dry-run']),/arguments/)
  assert.throws(()=>parseCliArguments([...required.filter((_,i)=>i<2||i>3),'--apply']),/arguments/)
})

test('CLI rejects unknown, duplicate, missing-value, and noncanonical digest arguments', () => {
  assert.throws(()=>parseCliArguments([...required,'--wat','x','--apply']),/arguments/)
  assert.throws(()=>parseCliArguments([...required,'--request-key','again','--apply']),/arguments/)
  assert.throws(()=>parseCliArguments([...required,'--producer-id','--apply']),/arguments/)
  const bad=[...required]; bad[bad.indexOf('--decisions-sha256')+1]='A'.repeat(64)
  assert.throws(()=>parseCliArguments([...bad,'--apply']),/arguments/)
})

test('all database and inherited libpq target authority is rejected', () => {
  for(const name of ['DATABASE_URL','DB_URL','PGHOST','PGPORT','PGDATABASE','PGUSER','PGSERVICE','PGPASSFILE','PGPASSWORD','PGOPTIONS','PGSSLMODE','PGCONNECT_TIMEOUT']) {
    assert.throws(()=>rejectTargetAuthority({[name]:'secret'}),/target authority forbidden/,name)
  }
  assert.doesNotThrow(()=>rejectTargetAuthority({HOME:'/home/test',TMPDIR:'/safe'}))
})

test('TMPDIR must be absolute, owned, private, non-symlink, and outside repository and inputs', async t => {
  const root=await mkdtemp(path.join(tmpdir(),'operator-import-unit-')); t.after(()=>rm(root,{recursive:true,force:true}))
  await mkdir(path.join(root,'private'),{mode:0o700})
  const privateRoot=path.join(root,'private')
  assert.equal(await validateTrustedTempRoot(privateRoot,{repo:'/repo',protectedPaths:['/inputs/a']}),await realpath(privateRoot))
  await mkdir(path.join(root,'world'),{mode:0o777}); await (await import('node:fs/promises')).chmod(path.join(root,'world'),0o777)
  await assert.rejects(()=>validateTrustedTempRoot(path.join(root,'world'),{repo:'/repo',protectedPaths:[]}),/TMPDIR custody/)
  await symlink(privateRoot,path.join(root,'link'))
  await assert.rejects(()=>validateTrustedTempRoot(path.join(root,'link'),{repo:'/repo',protectedPaths:[]}),/TMPDIR custody/)
  await assert.rejects(()=>validateTrustedTempRoot('relative',{repo:'/repo',protectedPaths:[]}),/TMPDIR custody/)
})

test('candidate, review, and import roots reject aliasing, nesting, symlinks, and non-directories', async t => {
  const root=await mkdtemp(path.join(tmpdir(),'operator-input-unit-')); t.after(()=>rm(root,{recursive:true,force:true}))
  const dirs=await Promise.all(['candidate','review','import'].map(async name=>{const p=path.join(root,name); await mkdir(p); return p}))
  const result=await validateIndependentInputs(dirs)
  assert.equal(new Set(result).size,3)
  await assert.rejects(()=>validateIndependentInputs([dirs[0],dirs[0],dirs[2]]),/independent input custody/)
  const nested=path.join(dirs[0],'nested'); await mkdir(nested)
  await assert.rejects(()=>validateIndependentInputs([dirs[0],nested,dirs[2]]),/independent input custody/)
  const link=path.join(root,'linked'); await symlink(dirs[1],link)
  await assert.rejects(()=>validateIndependentInputs([dirs[0],link,dirs[2]]),/independent input custody/)
  const file=path.join(root,'file'); await writeFile(file,'x')
  await assert.rejects(()=>validateIndependentInputs([dirs[0],dirs[1],file]),/independent input custody/)
})

test('descriptor-bound input custody rejects rename plus replacement before bridge completion', async t => {
  const root=await mkdtemp(path.join(tmpdir(),'operator-root-race-')); t.after(()=>rm(root,{recursive:true,force:true}))
  const dirs=[]
  for(const name of ['candidate','review','import']){const p=path.join(root,name);await mkdir(p);dirs.push(p)}
  const custody=await openIndependentInputRoots(dirs); t.after(()=>custody.close())
  await rename(dirs[0],`${dirs[0]}.old`); await mkdir(dirs[0])
  await assert.rejects(()=>custody.verify(),/independent input custody/)
})

test('catalog authority is a reviewed immutable hash, not a live-derived expectation', () => {
  assert.match(EXPECTED_CATALOG_SHA256,/^[0-9a-f]{64}$/)
  assert.notEqual(EXPECTED_CATALOG_SHA256,'0'.repeat(64))
})

test('transaction SQL calls only raw-text RPC, sets bounded local timeouts, verifies, and rolls back dry-run', () => {
  const bridge={rpc_arguments:['request','{"raw":"x\\ny"}','1'.repeat(64),'2'.repeat(64),'3'.repeat(64),'4'.repeat(64)],envelope:{batch_id:'81000000-0000-0000-0000-000000000010',action:'approve',bundle:{import_batch:{counts:{approved:1,publications:1,rejected:0,sources:1}},reviewed_items:[{candidate_id:'C'}],operator_publications:[{candidate_id:'C'}],operator_publication_sources:[{candidate_id:'C'}]},transitions:[{candidate_id:'C',reviewed_item_id:'82000000-0000-0000-0000-000000000001',publication_id:'83000000-0000-0000-0000-000000000001',predecessor_publication_id:null,revision:1}]}}
  const sql=buildApplySql({bridge,mode:'dry-run'})
  assert.match(sql,/BEGIN;/); assert.match(sql,/SET LOCAL statement_timeout/); assert.match(sql,/SET LOCAL lock_timeout/)
  assert.match(sql,/public\.apply_operator_benefit_import_v1/)
  assert.doesNotMatch(sql,/INSERT INTO public\.benefit_operator_/i)
  assert.match(sql,/operator importer exact read-back failed/)
  assert.match(sql,/ROLLBACK;/); assert.doesNotMatch(sql,/\nCOMMIT;/)
  assert.doesNotMatch(sql,/x\\ny/)
})

test('apply SQL commits only after exact read-back and emits an after-commit marker', () => {
  const bridge={rpc_arguments:['request','{}',...['1','2','3','4'].map(x=>x.repeat(64))],envelope:{batch_id:'81000000-0000-0000-0000-000000000010',action:'approve',bundle:{import_batch:{counts:{approved:0,publications:0,rejected:0,sources:0}},reviewed_items:[],operator_publications:[],operator_publication_sources:[]},transitions:[]}}
  const sql=buildApplySql({bridge,mode:'apply'})
  const verify=sql.indexOf('operator importer exact read-back failed'),commit=sql.indexOf('\nCOMMIT;'),marker=sql.indexOf('OPERATOR_IMPORT_COMMITTED')
  assert.ok(verify>0&&verify<commit&&commit<marker)
})

test('bounded runner enforces timeout, output caps, and rejects a successful child with live descendant', async () => {
  const node=process.execPath, env={PATH:'/usr/bin:/bin',LANG:'C',LC_ALL:'C'}
  await assert.rejects(()=>runBoundedProcess({executable:node,args:['-e','setTimeout(()=>{},10000)'],env,input:null,timeoutMs:80,termGraceMs:50,pipeDrainMs:50,stdoutLimitBytes:1024,stderrLimitBytes:1024,combinedLimitBytes:2048,label:'timeout'}),/timed out/)
  await assert.rejects(()=>runBoundedProcess({executable:node,args:['-e','process.stdout.write("x".repeat(10000))'],env,input:null,timeoutMs:2000,termGraceMs:50,pipeDrainMs:50,stdoutLimitBytes:128,stderrLimitBytes:128,combinedLimitBytes:256,label:'overflow'}),/output limit/)
  if(process.platform!=='win32') await assert.rejects(()=>runBoundedProcess({executable:node,args:['-e',`require('node:child_process').spawn(process.execPath,['-e','setTimeout(()=>{},10000)'],{stdio:'ignore'});process.exit(0)`],env,input:null,timeoutMs:2000,termGraceMs:50,pipeDrainMs:50,stdoutLimitBytes:1024,stderrLimitBytes:1024,combinedLimitBytes:2048,label:'descendant'}),/lingering process group/)
})

test('bounded runner enforces stdout, stderr, and combined caps independently and kills TERM-ignoring groups', async () => {
  const listeners={SIGINT:process.listenerCount('SIGINT'),SIGTERM:process.listenerCount('SIGTERM')}
  const common={executable:process.execPath,env:{PATH:'/usr/bin:/bin',LANG:'C',LC_ALL:'C'},input:null,timeoutMs:2000,termGraceMs:30,pipeDrainMs:80,label:'matrix'}
  await assert.rejects(()=>runBoundedProcess({...common,args:['-e','process.stdout.write("o".repeat(200))'],stdoutLimitBytes:64,stderrLimitBytes:512,combinedLimitBytes:576}),/output limit/)
  await assert.rejects(()=>runBoundedProcess({...common,args:['-e','process.stderr.write("e".repeat(200))'],stdoutLimitBytes:512,stderrLimitBytes:64,combinedLimitBytes:576}),/output limit/)
  await assert.rejects(()=>runBoundedProcess({...common,args:['-e','process.stdout.write("o".repeat(80));process.stderr.write("e".repeat(80))'],stdoutLimitBytes:128,stderrLimitBytes:128,combinedLimitBytes:120}),/output limit/)
  await assert.rejects(()=>runBoundedProcess({...common,args:['-e','process.on("SIGTERM",()=>{});setInterval(()=>{},1000)'],timeoutMs:60,stdoutLimitBytes:128,stderrLimitBytes:128,combinedLimitBytes:256}),/timed out/)
  assert.deepEqual({SIGINT:process.listenerCount('SIGINT'),SIGTERM:process.listenerCount('SIGTERM')},listeners)
})

test('signal failures preserve conventional SIGINT and SIGTERM outcomes', () => {
  assert.equal(exitCodeForFailure({code:'parent-signal',signalName:'SIGINT'}),130)
  assert.equal(exitCodeForFailure({code:'parent-signal',signalName:'SIGTERM'}),143)
  assert.equal(exitCodeForFailure(new Error('ordinary')),1)
})

test('production runner forwards parent SIGINT and SIGTERM and exits 130/143', async t => {
  const root=await mkdtemp(path.join(tmpdir(),'operator-signal-runner-'));t.after(()=>rm(root,{recursive:true,force:true}))
  const moduleUrl=new URL('./apply-operator-benefit-import.mjs',import.meta.url).href
  const fixture=path.join(root,'runner.mjs')
  await writeFile(fixture,`import {runBoundedProcess,exitCodeForFailure} from ${JSON.stringify(moduleUrl)};try{await runBoundedProcess({executable:process.execPath,args:['-e','process.on("SIGTERM",()=>{});process.on("SIGINT",()=>{});setInterval(()=>{},1000)'],env:{PATH:'/usr/bin:/bin',LANG:'C',LC_ALL:'C'},input:null,timeoutMs:10000,termGraceMs:30,pipeDrainMs:100,stdoutLimitBytes:128,stderrLimitBytes:128,combinedLimitBytes:256,label:'signal-fixture'})}catch(e){process.exitCode=exitCodeForFailure(e)}`)
  for(const [signal,expected] of [['SIGINT',130],['SIGTERM',143]]){
    const child=spawn(process.execPath,[fixture],{stdio:'ignore'});await new Promise(resolve=>setTimeout(resolve,100));child.kill(signal)
    const outcome=await new Promise(resolve=>child.once('exit',(code,signalCode)=>resolve({code,signalCode})))
    assert.deepEqual(outcome,{code:expected,signalCode:null})
  }
})

test('bounded runner writes exact stdin without shell interpolation', async () => {
  const value='line one\n$HOME `quoted` \' " \\u0000\n'
  const result=await runBoundedProcess({executable:process.execPath,args:['-e','process.stdin.pipe(process.stdout)'],env:{PATH:'/usr/bin:/bin',LANG:'C',LC_ALL:'C'},input:Buffer.from(value),timeoutMs:2000,termGraceMs:50,pipeDrainMs:50,stdoutLimitBytes:4096,stderrLimitBytes:4096,combinedLimitBytes:8192,label:'stdin'})
  assert.equal(result.stdout,value)
})

test('sanitized failures are bounded and never reveal content, paths, URLs, SQL, or credentials', () => {
  const privateText='PRIVATE candidate statement postgresql://user:pass@host/db /private/input/path SELECT secret'
  const text=sanitizeFailure(new Error(privateText,{cause:new Error('nested secret')}))
  assert.equal(text,'operator benefit import failed')
  assert.ok(Buffer.byteLength(text)<=256)
  assert.doesNotMatch(text,/PRIVATE|postgres|private|SELECT|secret/i)
})
