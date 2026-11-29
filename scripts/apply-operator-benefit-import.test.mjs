import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { chmod, mkdtemp, mkdir, open, readFile, readdir, realpath, rename, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  applyOperatorBenefitImport,
  buildApplySql,
  cleanupWorkspace,
  createWorkspace,
  executeCommand,
  EXPECTED_CATALOG_SHA256,
  exitCodeForFailure,
  resolveLocalIdentity,
  openIndependentInputRoots,
  parseCliArguments,
  publicFailureMessage,
  rejectTargetAuthority,
  runBoundedProcess,
  sanitizeFailure,
  validateIndependentInputs,
  validateTrustedTempRoot,
  validateV3InputsDescriptor,
  validateV3ApplyEnvelope,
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


test('v3 apply envelope consumes four exact pins without public persistence',()=>{
  const pin=n=>String(n).repeat(64)
  const canon=value=>Array.isArray(value)?`[${value.map(canon)}]`:value&&typeof value==='object'?`{${Object.keys(value).sort().map(key=>`${JSON.stringify(key)}:${canon(value[key])}`)}}`:JSON.stringify(value)
  const authority={binding_id:'binding-1',observer_id:'observer',adjudicator_id:'adjudicator',review_status:'complete_independent_authority',body_integrity_review:'verified',check_time_review:'verified',retained_span_entailment:'entailed',entity_review:'exact_entity',source_kind_review:'company_owned_page',rights_review:'official_factual_paraphrase_policy',quote_publication_allowed:false,flags:[],flag_occurrence_counts:{},blocked_occurrence_count:0,duplicate_occurrence_count:0,reason_codes:[],binding_sha256:pin(1),company_id:'COMPANY-1',source_url_sha256:pin(2),priority_selection_sha256:pin(9),selection_row_sha256:pin(3),acquisition_manifest_sha256:pin(4),transport_receipt_sha256:pin(5),evidence_record_sha256:pin(6),response_sha256:pin(7),canonical_locator_sha256:pin(8),checked_at:'2026-11-30T00:00:00Z',snapshot_sha256:pin(7),retention_policy_sha256:'a'.repeat(64),extraction_sha256:'b'.repeat(64),extraction_version:'EXTRACT-1',spans:{},rights_evidence_sha256:'d'.repeat(64),snapshot_permission:'allowed'}
  const rowPin=createHash('sha256').update(canon(authority)).digest('hex')
  const common={candidate_inventory_sha256:pin(1),reviewed_candidate_digest:pin(2),source_registry_input_sha256:pin(3),source_binding_digest:pin(4),decision_digest:pin(5),decision_input_sha256:pin(6),reviewer_receipt_sha256:pin(7),review_inventory_sha256:pin(8),producer_id:'producer-alpha',reviewer_id:'reviewer-beta',reviewed_at:'2026-11-30T00:00:00Z',import_schema_version:'operator-benefit-public-import-v1',priority_selection_sha256:pin(9),priority_registry_sha256:'a'.repeat(64),evidence_authority_package_sha256:'b'.repeat(64),evidence_authority_row_sha256:rowPin}
  const projection={candidate_id:'candidate-1',priority_selection_sha256:pin(9),priority_registry_sha256:'a'.repeat(64),evidence_authority_package_sha256:'b'.repeat(64),evidence_authority_row_sha256:rowPin,registry_row:{binding_id:'binding-1',company_id:'COMPANY-1',source_kind:'company_owned_page',ownership_scope:'exact_entity',rights_status:'paraphrase_allowed',checked_at:'2026-11-30T00:00:00Z',quote_publication_allowed:false},authority_row:authority,ledger_entry:{binding_id:'binding-1',evidence_authority_row_sha256:rowPin},source_record:{source_binding_id:'source-1',company_id:'COMPANY-1',url:'https://example.com/benefit',source_kind:'company_owned_page',ownership_scope:'exact_entity',rights_status:'paraphrase_allowed',record_digest:'d'.repeat(64),checked_at:'2026-11-30T00:00:00Z'},package_descriptor:{shard_id:'00',package_sha256:'b'.repeat(64),authority_row_ledger_sha256:'d'.repeat(64)}}
  const envelope={schema_version:'operator-benefit-apply-envelope-v3',action:'approve',batch_id:'81000000-0000-0000-0000-000000000010',bundle:{import_batch:{schema_version:'operator-benefit-import-v3',counts:{approved:1,rejected:0,publications:1,sources:1}},reviewed_items:[{candidate_id:'candidate-1',category:'health',currentness:'current',limitation_codes:[],final_authority:'official_source_reviewed'}],operator_publications:[{candidate_id:'candidate-1',company_id:'COMPANY-1',category_id:'health',title:'Benefit',description:'Benefit',eligibility_text:'Not specified',condition_text:'Not specified',currentness:'current',limitation_codes:[],authority:'official_source_reviewed'}],operator_publication_sources:[{candidate_id:'candidate-1',source_id:'source-1',company_id:'COMPANY-1',url:'https://example.com/benefit',source_kind:'company_owned_page',ownership_scope:'exact_entity',rights_status:'paraphrase_allowed',record_digest:'d'.repeat(64),checked_at:'2026-11-30T00:00:00Z'}]},private_bindings:[common],authority_projection:[projection],transitions:[{candidate_id:'candidate-1',predecessor_publication_id:null,publication_id:'83000000-0000-0000-0000-000000000001',reviewed_item_id:'82000000-0000-0000-0000-000000000001',revision:1}]}
  const privateEnvelope=validateV3ApplyEnvelope(envelope)
  assert.equal(privateEnvelope.schema_version,'operator-benefit-apply-envelope-v3')
  const sql=buildApplySql({mode:'dry-run',bridge:{rpc_arguments:['request',JSON.stringify(envelope),pin(1),pin(2),pin(3),pin(4)],envelope}})
  assert.match(sql,/apply_operator_benefit_import_v3/)
  assert.doesNotMatch(sql,/apply_operator_benefit_import_v1/)
  assert.throws(()=>validateV3ApplyEnvelope({...envelope,private_bindings:[{...common,authority_digest:pin(1)}]}),/v3 envelope/)
  assert.throws(()=>buildApplySql({mode:'dry-run',bridge:{rpc_arguments:['request','{}',pin(1),pin(2),pin(3),pin(4)],envelope:{...envelope,private_bindings:[{...common,authority_digest:pin(1)}]}}}),/v3 envelope/)
  assert.throws(()=>validateV3ApplyEnvelope({...envelope,private_bindings:[{...common,evidence_authority_row_sha256:'A'.repeat(64)}]}),/v3 envelope/)
  assert.throws(()=>validateV3ApplyEnvelope({...envelope,authority_projection:[{...projection,evidence_authority_row_sha256:'d'.repeat(64)}]}),/v3 envelope/)
})

test('v3 CLI requires the fixed descriptor and producer handoff pins',()=>{
  const v3=[...required,'--inputs-json','/custody/inputs.json','--inputs-sha256','6'.repeat(64),'--paraphrases','/custody/paraphrases.jsonl','--paraphrases-sha256','7'.repeat(64)]
  assert.equal(parseCliArguments([...v3,'--dry-run']).mode,'dry-run')
  assert.throws(()=>parseCliArguments([...required,'--inputs-json','/custody/inputs.json','--dry-run']),/arguments/)
})

test('v3 importer independently enforces exact descriptor order and argv parity',()=>{
  const shard=i=>({shard_id:String(i).padStart(2,'0'),package_root:`/external/authority/${String(i).padStart(2,'0')}`,package_sha256:'7'.repeat(64),authority_row_ledger_sha256:'8'.repeat(64)})
  const descriptor={schema:'operator-benefit-priority-candidate-inputs/v1',retained:{root:'/external/retained',manifest:'/external/retained/manifest.json',batch_id:'batch',manifest_sha256:'1'.repeat(64)},public_leads:{path:'/external/leads.jsonl',sha256:'2'.repeat(64)},company_index:{path:'/external/companies.json',sha256:'3'.repeat(64)},source_registry:{path:'/external/sources.jsonl',sha256:'4'.repeat(64)},priority_selection:{root:'/external/selection',sha256:'5'.repeat(64)},priority_registry:{path:'/external/registry.jsonl',sha256:'6'.repeat(64)},authority_shards:Array.from({length:10},(_,i)=>shard(i))}
  const argv={'retained-root':descriptor.retained.root,'retained-manifest':descriptor.retained.manifest,'retained-batch-id':'batch','public-leads':descriptor.public_leads.path,'company-index':descriptor.company_index.path,'source-registry':descriptor.source_registry.path,'retained-manifest-sha256':'1'.repeat(64),'public-leads-sha256':'2'.repeat(64),'company-index-sha256':'3'.repeat(64),'source-registry-sha256':'4'.repeat(64)}
  assert.equal(validateV3InputsDescriptor(descriptor,argv,{repo:'/repo',handoff:'/handoff'}),descriptor)
  for(const mutate of [x=>x.extra=true,x=>x.authority_shards.reverse(),x=>x.authority_shards.push(shard(0)),x=>x.priority_registry.sha256='A'.repeat(64),x=>x.retained.root='/repo/private']){const value=structuredClone(descriptor);mutate(value);assert.throws(()=>validateV3InputsDescriptor(value,argv,{repo:'/repo',handoff:'/handoff'}),/descriptor/)}
  assert.throws(()=>validateV3InputsDescriptor(descriptor,{...argv,'public-leads':'/external/wrong'},{repo:'/repo',handoff:'/handoff'}),/descriptor/)
})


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
  await mkdir(path.join(root,'world'),{mode:0o777}); await chmod(path.join(root,'world'),0o777)
  await assert.rejects(()=>validateTrustedTempRoot(path.join(root,'world'),{repo:'/repo',protectedPaths:[]}),/TMPDIR custody/)
  await mkdir(path.join(root,'group-readable'),{mode:0o750}); await chmod(path.join(root,'group-readable'),0o750)
  await assert.rejects(()=>validateTrustedTempRoot(path.join(root,'group-readable'),{repo:'/repo',protectedPaths:[]}),/TMPDIR custody/)
  await assert.rejects(()=>validateTrustedTempRoot(path.join(root,'absent'),{repo:'/repo',protectedPaths:[]}),/TMPDIR custody/)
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

async function realCustodyFixture(t,prefix){
  const root=await mkdtemp(path.join(tmpdir(),prefix));t.after(()=>rm(root,{recursive:true,force:true}))
  const parents=[],dirs=[]
  for(const name of ['a','b','c']){
    const parent=path.join(root,name),input=path.join(parent,'input')
    await mkdir(parent);await mkdir(input);parents.push(parent);dirs.push(input)
  }
  const custody=await openIndependentInputRoots(dirs);t.after(()=>custody.close())
  return{root,parents,dirs,custody}
}

test('parent-directory custody rejects reviewer rename-away followed by swap-back', async t => {
  const {parents,custody}=await realCustodyFixture(t,'operator-parent-swap-back-')
  await rename(parents[0],`${parents[0]}-away`);await rename(`${parents[0]}-away`,parents[0])
  await assert.rejects(()=>custody.verify(),/independent input custody/)
})

test('parent-directory custody rejects a replacement parent followed by restoration', async t => {
  const {parents,custody}=await realCustodyFixture(t,'operator-parent-replace-')
  const away=`${parents[0]}-away`
  await rename(parents[0],away);await mkdir(parents[0]);await rm(parents[0],{recursive:true});await rename(away,parents[0])
  await assert.rejects(()=>custody.verify(),/independent input custody/)
})

test('descriptor-bound child custody still rejects root rename-away followed by swap-back', async t => {
  const {dirs,custody}=await realCustodyFixture(t,'operator-root-swap-back-')
  await rename(dirs[0],`${dirs[0]}.away`);await rename(`${dirs[0]}.away`,dirs[0])
  await assert.rejects(()=>custody.verify(),/independent input custody/)
})

test('unchanged parent custody passes every transaction and fresh-read checkpoint', async t => {
  const {custody}=await realCustodyFixture(t,'operator-parent-stable-')
  assert.ok(custody.identities.every(item=>typeof item.parentCtimeNs==='bigint'))
  for(let checkpoint=0;checkpoint<6;checkpoint++)assert.equal(await custody.verify(),true)
})

test('parent drift never cleans a replacement tree and custody descriptors close', async t => {
  const {parents,custody}=await realCustodyFixture(t,'operator-parent-cleanup-')
  const away=`${parents[0]}-away`,wrong=`${parents[0]}-wrong`,sentinel=path.join(parents[0],'sentinel')
  await rename(parents[0],away);await mkdir(parents[0]);await writeFile(sentinel,'wrong tree\n');await rename(parents[0],wrong);await rename(away,parents[0])
  await assert.rejects(()=>custody.verify(),/independent input custody/)
  assert.equal(await readFile(path.join(wrong,'sentinel'),'utf8'),'wrong tree\n')
  const handles=custody.identities.flatMap(item=>[item.parent,item.root])
  await custody.close()
  for(const handle of handles)await assert.rejects(()=>handle.stat(),error=>error.code==='EBADF')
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
  await writeFile(fixture,`import {writeFile,rename} from 'node:fs/promises';import {runBoundedProcess,exitCodeForFailure} from ${JSON.stringify(moduleUrl)};const ready=process.argv[2],pending=runBoundedProcess({executable:process.execPath,args:['-e','process.on("SIGTERM",()=>{});process.on("SIGINT",()=>{});setInterval(()=>{},1000)'],env:{PATH:'/usr/bin:/bin',LANG:'C',LC_ALL:'C'},input:null,timeoutMs:10000,termGraceMs:30,pipeDrainMs:100,stdoutLimitBytes:128,stderrLimitBytes:128,combinedLimitBytes:256,label:'signal-fixture'});await writeFile(ready+'.tmp','ready',{flag:'wx'});await rename(ready+'.tmp',ready);try{await pending}catch(e){process.exitCode=exitCodeForFailure(e)}`)
  for(const [signal,expected] of [['SIGINT',130],['SIGTERM',143]]){
    const ready=path.join(root,`ready-${signal}`),child=spawn(process.execPath,[fixture,ready],{stdio:'ignore'})
    const outcomePending=new Promise(resolve=>child.once('exit',(code,signalCode)=>resolve({code,signalCode})))
    const deadline=Date.now()+5000
    for(;;){
      try{assert.equal(await readFile(ready,'utf8'),'ready');break}catch(error){if(error.code!=='ENOENT')throw error}
      assert.equal(child.exitCode,null,`${signal} fixture exited before readiness`)
      assert.ok(Date.now()<deadline,`${signal} fixture readiness timed out`)
      await new Promise(resolve=>setImmediate(resolve))
    }
    assert.equal(child.exitCode,null,`${signal} fixture exited before signal`)
    assert.equal(child.signalCode,null,`${signal} fixture was signaled before readiness`)
    assert.equal(child.kill(signal),true,`${signal} fixture was not alive`)
    const outcome=await outcomePending
    assert.deepEqual(outcome,{code:expected,signalCode:null})
  }
})

test('bounded runner writes exact stdin without shell interpolation', async () => {
  const value='line one\n$HOME `quoted` \' " \\u0000\n'
  const result=await runBoundedProcess({executable:process.execPath,args:['-e','process.stdin.pipe(process.stdout)'],env:{PATH:'/usr/bin:/bin',LANG:'C',LC_ALL:'C'},input:Buffer.from(value),timeoutMs:2000,termGraceMs:50,pipeDrainMs:50,stdoutLimitBytes:4096,stderrLimitBytes:4096,combinedLimitBytes:8192,label:'stdin'})
  assert.equal(result.stdout,value)
})

test('sanitized failures are bounded and never reveal content, paths, URLs, SQL, or credentials', () => {
  const privateText='PRIVATE candidate statement postgresql://user:***@host/db /private/input/path SELECT secret'
  const text=sanitizeFailure(new Error(privateText,{cause:new Error('nested secret')}))
  assert.equal(text,'operator benefit import failed')
  assert.ok(Buffer.byteLength(text)<=256)
  assert.doesNotMatch(text,/PRIVATE|postgres|private|SELECT|secret/i)
})

const identityConfig=`project_id = "task10-local"\n[db]\nport = 54322\nmajor_version = 17\n`
const identityId='a'.repeat(64)
const identityLive={database:'postgres',user:'postgres',port:5432,version:'170006',system_identifier:'123456789',started_at:'2026-11-27T00:00:00+00:00'}
function identityFixture(overrides={}){
  const state={
    status:JSON.stringify({DB_URL:'postgresql://postgres:postgres@127.0.0.1:54322/postgres'}),
    ids:identityId.slice(0,12),
    container:{Id:identityId,Name:'/supabase_db_task10-local',State:{Running:true},Config:{Labels:{'com.supabase.cli.project':'task10-local','com.docker.compose.project':'task10-local','com.supabase.cli.workdir':'/repo'}},HostConfig:{PortBindings:{'5432/tcp':[{HostIp:'127.0.0.1',HostPort:'54322'}]}},NetworkSettings:{Networks:{'supabase_network_task10-local':{}}}},
    version:'psql (PostgreSQL) 17.6\n',live:identityLive,...overrides,
  }
  return {
    state,
    read:async()=>state.config??identityConfig,
    run:async(_executable,args,options)=>{
      if(options.label===state.failLabel)throw Object.assign(Error(`${state.failLabel} failed`),{exitCode:9,stdout:'',stderr:'hostile'})
      if(options.label==='supabase status')return{stdout:state.status,stderr:''}
      if(options.label==='docker ps')return{stdout:`${state.ids}\n`,stderr:''}
      if(options.label==='docker inspect')return{stdout:JSON.stringify([state.container]),stderr:''}
      if(options.label==='local psql version')return{stdout:state.version,stderr:''}
      if(options.label==='local postgres identity')return{stdout:JSON.stringify(state.live),stderr:''}
      throw Error(`unexpected identity call ${args.join(' ')}`)
    },
  }
}

const identityCases=[
  ['hosted status URL',{status:JSON.stringify({DB_URL:'postgresql://postgres:x@db.example.com:54322/postgres'})}],
  ['non-loopback status URL',{status:JSON.stringify({DB_URL:'postgresql://postgres:x@127.0.0.2:54322/postgres'})}],
  ['wrong status port',{status:JSON.stringify({DB_URL:'postgresql://postgres:x@127.0.0.1:54323/postgres'})}],
  ['wrong status database',{status:JSON.stringify({DB_URL:'postgresql://postgres:x@127.0.0.1:54322/other'})}],
  ['malformed status JSON',{status:'not-json'}],
  ['duplicate status key',{status:'{"DB_URL":"postgresql://postgres:x@127.0.0.1:54322/postgres","DB_URL":"postgresql://postgres:x@127.0.0.1:54322/postgres"}'}],
  ['config project mismatch',{config:identityConfig.replace('task10-local','other-project')}],
  ['zero containers',{ids:''}],
  ['multiple containers',{ids:`${identityId.slice(0,12)}\n${'b'.repeat(12)}`}],
  ['wrong container name',{}],
  ['wrong supabase label',{}],
  ['wrong compose project label',{}],
  ['wrong container ID',{container:{Id:'wrong'}}],
  ['malformed psql version',{version:'psql unknown\n'}],
  ['live database mismatch',{live:{...identityLive,database:'other'}}],
  ['live port mismatch',{live:{...identityLive,port:5433}}],
  ['live server version mismatch',{live:{...identityLive,version:'160009'}}],
]

// Mutators are applied explicitly so every row executes the production verifier.
for(const row of identityCases){
  if(row[0]==='wrong container name'){
    const fixture=identityFixture();fixture.state.container={...fixture.state.container,Name:'/wrong'};row[1]=fixture
  }
  if(row[0]==='wrong supabase label'){
    const fixture=identityFixture();fixture.state.container={...fixture.state.container,Config:{Labels:{...fixture.state.container.Config.Labels,'com.supabase.cli.project':'wrong'}}};row[1]=fixture
  }
  if(row[0]==='wrong compose project label'){
    const fixture=identityFixture();fixture.state.container={...fixture.state.container,Config:{Labels:{...fixture.state.container.Config.Labels,'com.docker.compose.project':'wrong'}}};row[1]=fixture
  }
}

test('production local identity verifier rejects the complete target mismatch matrix', async () => {
  const good=identityFixture()
  assert.equal((await resolveLocalIdentity({supabase:'/supabase',docker:'/docker'},{repo:'/repo',...good})).containerId,identityId)
  for(const [name,changes] of identityCases){
    const fixture=changes.run?changes:identityFixture(changes)
    await assert.rejects(()=>resolveLocalIdentity({supabase:'/supabase',docker:'/docker'},{repo:'/repo',...fixture}),/local identity invalid/,name)
  }
})

test('production local identity verifier classifies psql version and live probe failures before mutation', async () => {
  for(const failLabel of ['local psql version','local postgres identity']){
    const fixture=identityFixture({failLabel})
    await assert.rejects(()=>resolveLocalIdentity({supabase:'/supabase',docker:'/docker'},{repo:'/repo',...fixture}),new RegExp(`${failLabel} failed`))
  }
})

test('executable Docker/psql shims classify nonzero failures and hostile stderr overflow deterministically', async t => {
  const root=await mkdtemp(path.join(tmpdir(),'operator-identity-shim-'));t.after(()=>rm(root,{recursive:true,force:true}))
  for(const stage of ['version','probe']){
    for(const [mode,pattern] of [['nonzero',/failed/],['overflow',/output limit/]]){
      const shim=path.join(root,`shim-${stage}-${mode}.mjs`)
      const container=identityFixture().state.container
      await writeFile(shim,`#!/usr/bin/env node\nconst a=process.argv.slice(2);if(a[0]==='status'){console.log(${JSON.stringify(identityFixture().state.status)});process.exit()}if(a[0]==='ps'){console.log('${identityId.slice(0,12)}');process.exit()}if(a[0]==='inspect'){console.log(${JSON.stringify(JSON.stringify([container]))});process.exit()}if(a.includes('--version')){if('${stage}'==='version'){process.stderr.write('HOSTILE_PSQL_VERSION'.repeat('${mode}'==='overflow'?30000:1));if('${mode}'==='overflow')setInterval(()=>{},1000);else process.exit(19)}else{console.log('psql (PostgreSQL) 17.6');process.exit()}}else if(a[0]==='exec'){if('${stage}'==='probe'){process.stderr.write('HOSTILE_PSQL_PROBE'.repeat('${mode}'==='overflow'?30000:1));if('${mode}'==='overflow')setInterval(()=>{},1000);else process.exit(20)}else{console.log(${JSON.stringify(JSON.stringify(identityLive))});process.exit()}}else process.exit(21)\n`)
      await chmod(shim,0o700)
      let failure
      try{await resolveLocalIdentity({supabase:shim,docker:shim},{repo:'/repo',read:async()=>identityConfig})}catch(error){failure=error}
      assert.match(failure.message,pattern,`${stage} ${mode}`)
      assert.equal(sanitizeFailure(failure),'operator benefit import failed')
      assert.doesNotMatch(sanitizeFailure(failure),/HOSTILE|PSQL|repo|postgres/i)
    }
  }
})

test('production Docker command path bounds hostile stderr, crash, timeout, and combined streams', async t => {
  const root=await mkdtemp(path.join(tmpdir(),'operator-docker-shim-'));t.after(()=>rm(root,{recursive:true,force:true}))
  const shim=path.join(root,'shim.mjs')
  await writeFile(shim,`const mode=process.argv[2];if(mode==='nonzero'){process.exit(23)}if(mode==='overflow'){process.stderr.write('HOSTILE_PRIVATE_SENTINEL'.repeat(20000));setInterval(()=>{},1000)}if(mode==='crash'){process.kill(process.pid,'SIGKILL')}if(mode==='timeout'){process.stdout.write(String(process.pid)+'\\n');setInterval(()=>{},1000)}if(mode==='combined'){process.stdout.write('o'.repeat(700000));process.stderr.write('e'.repeat(700000));setInterval(()=>{},1000)}`)
  for(const [mode,pattern,timeoutMs] of [['nonzero',/failed/,2000],['overflow',/output limit/,2000],['crash',/failed/,2000],['timeout',/timed out/,2000],['combined',/output limit/,2000]]){
    let failure
    try{await executeCommand(process.execPath,[shim,mode],{label:'docker cli',timeoutMs,stdoutLimitBytes:800000})}catch(error){failure=error}
    assert.match(failure.message,pattern,mode)
    assert.equal(sanitizeFailure(failure),'operator benefit import failed')
    assert.doesNotMatch(sanitizeFailure(failure),/HOSTILE|PRIVATE|docker|path|postgres/i)
    if(mode==='timeout'){
      const pid=Number(failure.stdout.trim());assert.ok(pid>0)
      assert.throws(()=>process.kill(pid,0),error=>error.code==='ESRCH')
    }
  }
})

function bridgeFixture(){
  return {rpc_arguments:['request','{}',...['1','2','3','4'].map(x=>x.repeat(64))],envelope:{batch_id:'81000000-0000-0000-0000-000000000010',action:'approve',bundle:{import_batch:{counts:{}},reviewed_items:[],operator_publications:[],operator_publication_sources:[]},transitions:[]}}
}
function resultOutput(){return `OPERATOR_IMPORT_RESULT=${Buffer.from(JSON.stringify({status:'applied',request_key:'request',batch_id:'81000000-0000-0000-0000-000000000010',request_sha256:'f'.repeat(64),reviewed_item_count:0,publication_count:0,source_count:0})).toString('base64')}\nOPERATOR_IMPORT_COMMITTING\nOPERATOR_IMPORT_COMMITTED\n`}
function orchestrationFixture({mode='apply',identitySequence=[],psqlFailure=null,cleanupFailure=false,tempFailure=false}={}){
  const base={containerId:identityId,project:'task10-local',port:54322,live:identityLive}
  const calls=[],bridge={count:0},custody={closed:false,verify:async()=>calls.push('custody.verify'),close:async()=>{custody.closed=true;calls.push('custody.close')}}
  let identityCall=0
  const deps={
    env:{TMPDIR:'/safe-tmp'},tools:async()=>({}),
    resolveLocalIdentity:async()=>identitySequence[identityCall++]??base,
    verifyCatalog:async()=> 'catalog',
    validateTrustedTempRoot:async()=>{calls.push('temp');if(tempFailure)throw Error('TMPDIR custody invalid');return '/safe-tmp'},
    openIndependentInputRoots:async()=>{calls.push('custody.open');return custody},
    createWorkspace:async()=>{calls.push('workspace');return '/safe-tmp/workspace'},
    runBridge:async()=>{bridge.count++;calls.push('bridge');return bridgeFixture()},
    psql:async(_tools,_identity,_sql,options)=>{
      calls.push(options.label)
      if(psqlFailure?.label===options.label)throw Object.assign(Error(psqlFailure.kind),psqlFailure.error??{})
      if(options.label==='baseline read'||options.label==='post transaction read')return{stdout:'snapshot\n',stderr:''}
      if(options.label==='operator import transaction')return{stdout:mode==='apply'?resultOutput():resultOutput().replace('OPERATOR_IMPORT_COMMITTING\nOPERATOR_IMPORT_COMMITTED\n',''),stderr:''}
      if(options.label==='fresh persisted read-back')return{stdout:'OPERATOR_IMPORT_VERIFIED\n',stderr:''}
      throw Error(`unexpected psql ${options.label}`)
    },
    cleanupWorkspace:async()=>{calls.push('cleanup');if(cleanupFailure)throw Error('unlink denied')},
  }
  const args={...Object.fromEntries(['candidate-dir','review-dir','import-dir','retained-root','retained-manifest','public-leads','company-index','source-registry','decisions'].map(key=>[key,`/inputs/${key}`])),mode}
  return{args,deps,calls,bridge,custody,base}
}

test('production orchestration classifies psql failures without retry', async () => {
  const cases=[
    ['transaction nonzero before COMMIT','operator import transaction',{exitCode:1,stdout:'rolled back'},1],
    ['psql crash before COMMIT','operator import transaction',{signal:'SIGKILL',stdout:''},1],
    ['psql timeout before COMMIT','operator import transaction',{code:'timed out',stdout:''},1],
    ['failure around COMMIT','operator import transaction',{exitCode:1,stdout:'OPERATOR_IMPORT_COMMITTING\n'},2],
    ['fresh read-back nonzero','fresh persisted read-back',{exitCode:1,stdout:''},3],
  ]
  for(const [name,label,error,exit] of cases){
    const fixture=orchestrationFixture({psqlFailure:{label,kind:name,error}});let failure
    try{await applyOperatorBenefitImport(fixture.args,fixture.deps)}catch(errorValue){failure=errorValue}
    assert.equal(exitCodeForFailure(failure),exit,name)
    assert.equal(fixture.calls.filter(value=>value===label).length,1,`${name} retried`)
    assert.equal(fixture.custody.closed,true,name)
  }
})

test('TMPDIR rejection precedes input custody and bridge execution', async () => {
  const fixture=orchestrationFixture({tempFailure:true})
  await assert.rejects(()=>applyOperatorBenefitImport(fixture.args,fixture.deps),/TMPDIR custody/)
  assert.deepEqual(fixture.calls,['temp'])
  assert.equal(fixture.bridge.count,0)
})

test('identity swaps stop before mutation or become committed-but-unverified after commit', async () => {
  const initial=orchestrationFixture();initial.deps.resolveLocalIdentity=async()=>{throw Error('local identity invalid')}
  await assert.rejects(()=>applyOperatorBenefitImport(initial.args,initial.deps),/local identity invalid/)
  assert.deepEqual(initial.calls,[]);assert.equal(initial.bridge.count,0)
  const changed={containerId:'b'.repeat(64),project:'task10-local',port:54322,live:{...identityLive,system_identifier:'999'}}
  const afterBridge=orchestrationFixture({identitySequence:[undefined,changed]})
  await assert.rejects(()=>applyOperatorBenefitImport(afterBridge.args,afterBridge.deps),/local identity changed/)
  assert.equal(afterBridge.calls.includes('operator import transaction'),false)
  const beforeTransaction=orchestrationFixture({identitySequence:[undefined,undefined,changed]})
  await assert.rejects(()=>applyOperatorBenefitImport(beforeTransaction.args,beforeTransaction.deps),/local identity changed/)
  assert.equal(beforeTransaction.calls.includes('operator import transaction'),false)
  for(const sequence of [[undefined,undefined,undefined,changed],[undefined,undefined,undefined,undefined,changed]]){
    const after=orchestrationFixture({identitySequence:sequence});let failure
    try{await applyOperatorBenefitImport(after.args,after.deps)}catch(error){failure=error}
    assert.equal(exitCodeForFailure(failure),3)
    assert.equal(after.calls.filter(value=>value==='operator import transaction').length,1)
    assert.equal(after.calls.includes('fresh persisted read-back'),false)
  }
})

test('workspace creation fs adapter exposes mkdir, marker, marker-fsync, and directory-fsync failures with closed descriptors', async t => {
  const root=await mkdtemp(path.join(tmpdir(),'operator-workspace-fs-'));await chmod(root,0o700);t.after(()=>rm(root,{recursive:true,force:true}))
  const real={mkdtemp,chmod,open,unlink:async p=>(await import('node:fs/promises')).unlink(p),rmdir:async p=>(await import('node:fs/promises')).rmdir(p)}
  const cases=['mkdir','marker-open','marker-write','marker-fsync','directory-fsync']
  for(const failure of cases){
    let workspacePath
    const fs={...real,
      mkdtemp:async prefix=>{if(failure==='mkdir')throw Error('mkdir denied');workspacePath=await mkdtemp(prefix);return workspacePath},
      open:async (target,...args)=>{
        if(failure==='marker-open'&&target.endsWith('.owner'))throw Error('marker open denied')
        const handle=await open(target,...args),isMarker=target.endsWith('.owner')
        return new Proxy(handle,{get(object,key){
          if(key==='writeFile'&&failure==='marker-write'&&isMarker)return async()=>{throw Error('marker write denied')}
          if(key==='sync'&&((failure==='marker-fsync'&&isMarker)||(failure==='directory-fsync'&&!isMarker)))return async()=>{throw Error('fsync denied')}
          const value=object[key];return typeof value==='function'?value.bind(object):value
        }})
      },
    }
    await assert.rejects(()=>createWorkspace(root,{fs}),failure==='mkdir'?/mkdir denied/:/denied|residue/)
    if(workspacePath)assert.equal((await readdir(root)).includes(path.basename(workspacePath)),false,failure)
  }
})

test('cleanup unlink/rmdir failures preserve truthful precommit and committed outcomes', async t => {
  const root=await mkdtemp(path.join(tmpdir(),'operator-cleanup-fs-'));await chmod(root,0o700);t.after(()=>rm(root,{recursive:true,force:true}))
  for(const operation of ['unlink','rmdir']){
    const workspace=await createWorkspace(root)
    const base={unlink:async p=>(await import('node:fs/promises')).unlink(p),rmdir:async p=>(await import('node:fs/promises')).rmdir(p),open}
    const fs={...base,[operation]:async()=>{throw Error(`${operation} denied`)}}
    await assert.rejects(()=>cleanupWorkspace(workspace,{fs,tempRoot:root}),new RegExp(`${operation} denied`))
    assert.ok((await stat(workspace)).isDirectory())
    await rm(workspace,{recursive:true,force:true})
  }
  const pre=orchestrationFixture({psqlFailure:{label:'operator import transaction',kind:'precommit',error:{stdout:''}},cleanupFailure:true});let preError
  try{await applyOperatorBenefitImport(pre.args,pre.deps)}catch(error){preError=error}
  assert.equal(exitCodeForFailure(preError),5)
  assert.equal(publicFailureMessage(preError),'operator benefit import failed-with-residue; perform manual cleanup')
  const post=orchestrationFixture({cleanupFailure:true});let postError
  try{await applyOperatorBenefitImport(post.args,post.deps)}catch(error){postError=error}
  assert.equal(exitCodeForFailure(postError),4)
  assert.equal(publicFailureMessage(postError),'operator benefit import committed-and-verified-with-cleanup-residue; perform manual cleanup')
  assert.equal(post.calls.includes('fresh persisted read-back'),true)
})

test('commit, verification, ambiguity, and cleanup outcomes retain distinct public classifications', async () => {
  const cases=[
    ['verified-cleanup-residue',orchestrationFixture({cleanupFailure:true}),4,'operator benefit import committed-and-verified-with-cleanup-residue; perform manual cleanup'],
    ['unverified-clean',orchestrationFixture({psqlFailure:{label:'fresh persisted read-back',kind:'verify',error:{stdout:''}}}),3,'operator benefit import committed-but-unverified; perform manual read-only reconciliation'],
    ['unverified-residue',orchestrationFixture({psqlFailure:{label:'fresh persisted read-back',kind:'verify',error:{stdout:''}},cleanupFailure:true}),6,'operator benefit import committed-but-unverified-with-residue; perform manual read-only reconciliation and cleanup'],
    ['indeterminate-clean',orchestrationFixture({psqlFailure:{label:'operator import transaction',kind:'commit',error:{stdout:'OPERATOR_IMPORT_COMMITTING\n'}}}),2,'operator benefit import indeterminate; perform manual read-only reconciliation'],
    ['indeterminate-residue',orchestrationFixture({psqlFailure:{label:'operator import transaction',kind:'commit',error:{stdout:'OPERATOR_IMPORT_COMMITTING\n'}},cleanupFailure:true}),7,'operator benefit import indeterminate-with-residue; perform manual read-only reconciliation and cleanup'],
  ]
  for(const [name,fixture,code,message] of cases){let failure
    try{await applyOperatorBenefitImport(fixture.args,fixture.deps)}catch(error){failure=error}
    assert.equal(exitCodeForFailure(failure),code,name)
    assert.equal(publicFailureMessage(failure),message,name)
  }
})

test('input custody is revalidated after transaction and after fresh persisted read-back', async () => {
  for(const stage of ['operator import transaction','fresh persisted read-back']){
    const fixture=orchestrationFixture();let verifyCalls=0
    fixture.custody.verify=async()=>{verifyCalls++;fixture.calls.push('custody.verify');if((stage==='operator import transaction'&&verifyCalls===3)||(stage==='fresh persisted read-back'&&verifyCalls===6))throw Error('independent input custody invalid')}
    let failure;try{await applyOperatorBenefitImport(fixture.args,fixture.deps)}catch(error){failure=error}
    assert.equal(exitCodeForFailure(failure),3,stage)
    assert.equal(publicFailureMessage(failure),'operator benefit import committed-but-unverified; perform manual read-only reconciliation',stage)
  }
  const dryRun=orchestrationFixture({mode:'dry-run'});let dryRunVerifies=0
  dryRun.custody.verify=async()=>{dryRunVerifies++;if(dryRunVerifies===5)throw Error('independent input custody invalid')}
  await assert.rejects(()=>applyOperatorBenefitImport(dryRun.args,dryRun.deps),/independent input custody invalid/)
})

test('bounded runner drains pipes, kills every process-group member, restores listeners, and leaks no descriptors', async () => {
  if(process.platform==='win32')return
  const beforeFds=(await readdir('/proc/self/fd')).length
  const listeners={SIGINT:process.listenerCount('SIGINT'),SIGTERM:process.listenerCount('SIGTERM')}
  let failure
  try{await runBoundedProcess({executable:process.execPath,args:['-e',`process.stdout.write(process.pid+'\\n');process.on('SIGTERM',()=>{process.stderr.write('PIPES_DRAINED\\n');setTimeout(()=>process.exit(0),20)});setInterval(()=>{},1000)`],env:{PATH:'/usr/bin:/bin',LANG:'C',LC_ALL:'C'},input:null,timeoutMs:100,termGraceMs:300,pipeDrainMs:300,stdoutLimitBytes:1024,stderrLimitBytes:1024,combinedLimitBytes:2048,label:'cleanup-matrix'})}catch(error){failure=error}
  assert.match(failure.stderr,/PIPES_DRAINED/)
  const pids=[Number(failure.stdout.trim())]
  const deadline=Date.now()+2000
  for(const pid of pids){
    while(Date.now()<deadline){try{process.kill(pid,0);await new Promise(resolve=>setTimeout(resolve,10))}catch(error){if(error.code==='ESRCH')break;throw error}}
    assert.throws(()=>process.kill(pid,0),error=>error.code==='ESRCH')
  }
  assert.throws(()=>process.kill(-pids[0],0),error=>error.code==='ESRCH')
  assert.deepEqual({SIGINT:process.listenerCount('SIGINT'),SIGTERM:process.listenerCount('SIGTERM')},listeners)
  const afterFds=(await readdir('/proc/self/fd')).length
  assert.ok(afterFds<=beforeFds+1,`descriptor delta ${afterFds-beforeFds}`)
})
