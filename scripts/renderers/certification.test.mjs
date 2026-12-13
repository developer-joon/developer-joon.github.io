#!/usr/bin/env node

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmod, cp, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import test from 'node:test'
import { canonicalJsonBytes } from '../verify-data-atlas-artifacts.mjs'
import { certificationProductionReceiptValidator, renderCertification, renderOfficialHref, renderProductionHtml, resolveRepositoryHead, walkBoundedInventory } from './certification.mjs'
import { classifyIndexablePolicyOnly, verifyDetailDocument } from '../verify-data-atlas-seo.mjs'

const root = path.resolve(import.meta.dirname, '../..')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const generatedAt = '2026-12-07T00:00:00Z'
const prohibited = ['manifest.json','verification/receipt.json','verification/candidate-v1.json','candidate-v1.json','source-decision-set.json','active-pointer.json']

async function fixture(version = '2026-12-07') {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'certification-renderer-'))
  await chmod(temp, 0o700)
  const parent = path.join(temp, 'candidates/certifications')
  await mkdir(parent, { recursive: true, mode: 0o700 })
  const args = ['scripts/data_atlas/certifications.py', '--fixture', 'scripts/fixtures/data-atlas/certifications/synthetic-certifications.json',
    '--source-registry', 'data/data-atlas/sources.json', '--source-registry-sha256', '5efffc8fa65aecc9365405b0c2d9506ce6d2474ce693a56eb5288944bab9ba77',
    '--dataset-version', version, '--generated-at', generatedAt, '--output-parent', parent, '--accept-synthetic']
  const compiled = spawnSync('python3', args, { cwd: root, env: { ...process.env, TMPDIR: temp }, encoding: 'utf8' })
  assert.equal(compiled.status, 0, compiled.stderr)
  return { temp, input: path.join(parent, version), output: path.join(parent, `${version}-rendered`) }
}

function render(input, output, env = process.env, extra = [], at = generatedAt) {
  return spawnSync(process.execPath, ['scripts/renderers/certification.mjs', '--input', input, '--output', output, '--generated-at', at, '--accept-synthetic-input', ...extra], { cwd: root, env, encoding: 'utf8', timeout: 30_000 })
}
const fixedFailure = result => assert.deepEqual([result.status,result.stdout,result.stderr],[1,'','certification-renderer: rendering-failed\n'])
async function treeFiles(rootPath) { const out=[]; async function walk(rel=''){ for(const e of await readdir(path.join(rootPath,rel),{withFileTypes:true})){const n=rel?`${rel}/${e.name}`:e.name;if(e.isDirectory())await walk(n);else out.push(n)} } await walk(); return out.sort() }
async function treeState(rootPath) { const out=[]; async function walk(rel=''){for(const name of (await readdir(path.join(rootPath,rel))).sort()){const n=rel?`${rel}/${name}`:name,s=await lstat(path.join(rootPath,n)),type=s.isDirectory()?'dir':s.isFile()?'file':s.isSymbolicLink()?'symlink':s.isFIFO()?'fifo':'other';out.push([n,type,s.mode&0o777,s.size,type==='file'?sha(await readFile(path.join(rootPath,n))):null]);if(type==='dir')await walk(n)}}await walk();return out }
async function cleanResidue(parent) { assert.deepEqual((await readdir(parent)).filter(x=>x.startsWith('.certification-')),[]) }

async function rewriteCandidate(f, mutate) {
  const shardPath=path.join(f.input,'shards/0000.json'), indexPath=path.join(f.input,'search-index.json'), receiptPath=path.join(f.input,'compilation/certification-receipt.json')
  const shard=JSON.parse(await readFile(shardPath)), index=JSON.parse(await readFile(indexPath)); await mutate(shard,index)
  const projection = (({qualificationId,name,grade,jobField,schedulePartitions,statisticsPartitions,fees,officialUrl})=>({qualificationId,name,grade,jobField,schedulePartitions,statisticsPartitions,fees,officialUrl}))(shard.records[0])
  shard.records[0].projectionSha256=sha(Buffer.concat([canonicalJsonBytes(projection),Buffer.from('\n')]))
  await writeFile(shardPath,Buffer.concat([canonicalJsonBytes(shard),Buffer.from('\n')])); await writeFile(indexPath,Buffer.concat([canonicalJsonBytes(index),Buffer.from('\n')]))
  const receipt=JSON.parse(await readFile(receiptPath)); for(const pin of receipt.files){const bytes=await readFile(path.join(f.input,pin.path));pin.sha256=sha(bytes);pin.byteCount=bytes.length}
  await writeFile(receiptPath,Buffer.concat([canonicalJsonBytes(receipt),Buffer.from('\n')]))
}

async function rewriteCompilationReceipt(f, mutate) {
  const receiptPath=path.join(f.input,'compilation/certification-receipt.json'),receipt=JSON.parse(await readFile(receiptPath));await mutate(receipt)
  await writeFile(receiptPath,Buffer.concat([canonicalJsonBytes(receipt),Buffer.from('\n')]))
}

async function snapshot(rootPath) { const out=new Map(); for(const p of await treeFiles(rootPath))out.set(p,await readFile(path.join(rootPath,p))); return out }
async function assertSnapshot(rootPath,before) { assert.deepEqual(await treeFiles(rootPath),[...before.keys()]);for(const [p,b] of before)assert.equal((await readFile(path.join(rootPath,p))).equals(b),true,p) }
async function restoreFixtureModes(f) { for(const p of [f.input,path.join(f.input,'compilation'),path.join(f.input,'schemas'),path.join(f.input,'shards')])try{await chmod(p,0o700)}catch{} }
async function assertNoWriteFailure(mutate, options={}) { const f=await fixture(options.version); try{await mutate(f);const before=options.skipInputCheck?null:options.inputTreeState?await treeState(f.input):await snapshot(f.input);const result=render(f.input,f.output,options.env??process.env,options.extra??[],options.generatedAt??generatedAt);fixedFailure(result);await assert.rejects(lstat(f.output));if(before)await (options.inputTreeState?assert.deepEqual(await treeState(f.input),before):assertSnapshot(f.input,before));await cleanResidue(path.dirname(f.output))}finally{await restoreFixtureModes(f);await rm(f.temp,{recursive:true,force:true})} }

test('synthetic CLI requires one exact explicit operator opt-in before output mutation', async t=>{
  for(const [name,args] of [
    ['absent', ['--input','INPUT','--output','OUTPUT','--generated-at',generatedAt]],
    ['duplicate', ['--input','INPUT','--output','OUTPUT','--generated-at',generatedAt,'--accept-synthetic-input','--accept-synthetic-input']],
    ['wrong value form', ['--input','INPUT','--output','OUTPUT','--generated-at',generatedAt,'--accept-synthetic-input=true']],
    ['unknown flag', ['--input','INPUT','--output','OUTPUT','--generated-at',generatedAt,'--accept-synthetic']],
  ])await t.test(name,async()=>{const f=await fixture();try{const argv=args.map(x=>x==='INPUT'?f.input:x==='OUTPUT'?f.output:x);const before=await snapshot(f.input);const result=spawnSync(process.execPath,['scripts/renderers/certification.mjs',...argv],{cwd:root,encoding:'utf8',timeout:5000});fixedFailure(result);await assert.rejects(lstat(f.output));await assertSnapshot(f.input,before);await cleanResidue(path.dirname(f.output))}finally{await rm(f.temp,{recursive:true,force:true})}})
})

test('input root and every structural directory require exact 0700 modes before output mutation',async t=>{
  for(const relative of ['', 'compilation', 'schemas', 'shards'])for(const mode of [0o500,0o755])await t.test(`${relative||'root'} ${mode.toString(8)}`,()=>assertNoWriteFailure(f=>chmod(path.join(f.input,relative),mode)))
})

test('RFC3339 wire precision rejects a tenth digit without truncating chronology',async t=>{
  await t.test('generated-at tenth digit',()=>assertNoWriteFailure(async f=>{const p=path.join(f.input,'compilation/certification-receipt.json');const v=JSON.parse(await readFile(p));v.generatedAt='2026-12-07T00:00:00.0000000000Z';await writeFile(p,Buffer.concat([canonicalJsonBytes(v),Buffer.from('\n')]))},{generatedAt:'2026-12-07T00:00:00.0000000000Z'}))
  for(const [name,field,index,value] of [
    ['schedule equality tenth digit','schedulePartitions',0,'2026-12-07T00:00:00.0000000000Z'],
    ['statistics future tenth digit','statisticsPartitions',0,'2026-12-07T00:00:00.0000000001Z'],
    ['fee malformed empty fraction','fees',0,'2026-12-07T00:00:00.Z'],
  ])await t.test(name,()=>assertNoWriteFailure(f=>rewriteCandidate(f,async s=>{s.records[0][field][index].sourceObservedAt=value})))
})

test('production CLI rejects every rebound candidate timestamp mutation without residue',async t=>{
  const recordPaths=[
    ['record sourceObservedAt',r=>r],
    ...[0,1,2].map(i=>[`schedulePartitions[${i}].sourceObservedAt`,r=>r.schedulePartitions[i]]),
    ...[0,1].map(i=>[`statisticsPartitions[${i}].sourceObservedAt`,r=>r.statisticsPartitions[i]]),
    ['fees[0].sourceObservedAt',r=>r.fees[0]],
  ]
  const invalid=[
    ['future +1ns','2026-12-07T00:00:00.000000001Z'],
    ['tenth fractional digit','2026-12-06T00:00:00.0000000001Z'],
    ['invalid calendar','2026-02-29T00:00:00Z'],
  ]
  for(const [pathName,select] of recordPaths)for(const [kind,value] of invalid)await t.test(`${pathName}: ${kind}`,()=>assertNoWriteFailure(f=>rewriteCandidate(f,async shard=>{select(shard.records[0]).sourceObservedAt=value})))
  for(const [kind,value] of invalid)await t.test(`compilation receipt generatedAt: ${kind}`,()=>assertNoWriteFailure(f=>rewriteCompilationReceipt(f,async receipt=>{receipt.generatedAt=value})))
})

test('record observation is bounded by generation and all carried contributor observations',async t=>{
  await t.test('stable reproduction: top-level future observation is rejected',()=>assertNoWriteFailure(f=>rewriteCandidate(f,async shard=>{shard.records[0].sourceObservedAt='2026-12-07T00:00:00.000000001Z'})))
  await t.test('top-level observation cannot precede a carried contributor',()=>assertNoWriteFailure(f=>rewriteCandidate(f,async shard=>{shard.records[0].sourceObservedAt='2026-12-05T23:59:59.999999999Z'})))
  await t.test('metadata observation may make the top-level maximum later than every carried partition',async()=>{const f=await fixture();try{
    await rewriteCandidate(f,async shard=>{shard.records[0].sourceObservedAt=generatedAt});const result=render(f.input,f.output);assert.deepEqual([result.status,result.stdout,result.stderr],[0,'',''])
    assert.ok((await readFile(path.join(f.output,'pages/certifications/T100/index.html'),'utf8')).includes(generatedAt))
  }finally{await rm(f.temp,{recursive:true,force:true})}})
})

test('equivalent-offset equality preserves original strings in HTML and receipts',async()=>{
  const f=await fixture();try{
    const offsetGenerated='2026-12-07T09:00:00+09:00',offsetObserved='2026-12-07T09:00:00.000000000+09:00',recordObserved='2026-12-07T00:00:00Z'
    await rewriteCandidate(f,async shard=>{const r=shard.records[0];r.sourceObservedAt=recordObserved;for(const x of [...r.schedulePartitions,...r.statisticsPartitions,...r.fees]){x.sourceObservedAt=offsetObserved;if(x.freshness)x.freshness.state='fresh'}})
    await rewriteCompilationReceipt(f,async receipt=>{receipt.generatedAt=offsetGenerated})
    const result=render(f.input,f.output,process.env,[],offsetGenerated);assert.deepEqual([result.status,result.stdout,result.stderr],[0,'',''])
    const html=await readFile(path.join(f.output,'pages/certifications/T100/index.html'),'utf8'),receipt=JSON.parse(await readFile(path.join(f.output,'verification/page-receipt.json')))
    assert.ok(html.includes(offsetGenerated));assert.ok(html.includes(offsetObserved));assert.ok(html.includes(recordObserved));assert.equal(receipt.generatedAt,offsetGenerated)
  }finally{await rm(f.temp,{recursive:true,force:true})}
})

test('freshness policies use exact nanosecond equality and plus-one boundaries',async t=>{
  const cases=[
    ['schedule stale equality','schedulePartitions',0,'2026-12-05T00:00:00Z','fresh'],
    ['schedule stale plus 1ns','schedulePartitions',0,'2026-12-04T23:59:59.999999999Z','stale'],
    ['schedule expiry equality','schedulePartitions',0,'2026-11-30T00:00:00Z','stale'],
    ['schedule expiry plus 1ns','schedulePartitions',0,'2026-11-29T23:59:59.999999999Z','expired'],
    ['statistics stale equality','statisticsPartitions',0,'2025-11-02T00:00:00Z','fresh'],
    ['statistics stale plus 1ns','statisticsPartitions',0,'2025-11-01T23:59:59.999999999Z','stale'],
    ['statistics expiry equality','statisticsPartitions',0,'2024-09-28T00:00:00Z','stale'],
    ['statistics expiry plus 1ns','statisticsPartitions',0,'2024-09-27T23:59:59.999999999Z','expired'],
  ]
  for(const [name,field,index,observed,state] of cases)await t.test(name,async()=>{const f=await fixture();try{
    await rewriteCandidate(f,async shard=>{const x=shard.records[0][field][index];x.sourceObservedAt=observed;x.freshness.state=state})
    const result=render(f.input,f.output);assert.deepEqual([result.status,result.stdout,result.stderr],[0,'',''])
    const html=await readFile(path.join(f.output,'pages/certifications/T100/index.html'),'utf8');assert.ok(html.includes(observed));assert.ok(html.includes(state))
  }finally{await rm(f.temp,{recursive:true,force:true})}})
})

test('nanosecond precision is byte-preserved and changes record and HTML hashes',async()=>{
  const hashes=[]
  for(const observed of ['2026-12-05T00:00:00.000000001Z','2026-12-05T00:00:00.000000002Z']){const f=await fixture();try{
    await rewriteCandidate(f,async shard=>{const x=shard.records[0].schedulePartitions[0];x.sourceObservedAt=observed;x.freshness.state='fresh'})
    const result=render(f.input,f.output);assert.equal(result.status,0,result.stderr)
    const html=await readFile(path.join(f.output,'pages/certifications/T100/index.html'),'utf8'),receipt=JSON.parse(await readFile(path.join(f.output,'verification/page-receipt.json')))
    assert.ok(html.includes(observed));hashes.push([receipt.pages[0].recordSha256,receipt.pages[0].htmlSha256])
  }finally{await rm(f.temp,{recursive:true,force:true})}}
  assert.notEqual(hashes[0][0],hashes[1][0]);assert.notEqual(hashes[0][1],hashes[1][1])
})

test('compilation receipt descriptor schemaVersion is part of the exact handoff contract',()=>assertNoWriteFailure(f=>rewriteCompilationReceipt(f,receipt=>{
  receipt.files[0].schemaVersion='wrong-schema-v9'
})))

const receiptSources=['hrdkorea-ntq-exam-fees','hrdkorea-ntq-exam-schedules','hrdkorea-ntq-qualification-metadata','hrdkorea-ntq-qualification-statistics']
const receiptBlockers=['credential unavailable','HTTPS transport unvalidated','provider response schemas unvalidated','fee stage mapping unvalidated','statistics stable qualification binding unavailable']
const receiptTopKeys=['schemaVersion','mode','scopeText','generatedAt','datasetVersion','generatorVersion','generatorCommit','authorizedSources','sourceCounts','candidateRecordCount','operationalBlockers','receiptExclusion','files','inventoryTotals']

test('complete compilation receipt wire shape rejects every top-level leaf and key-class mutation',async t=>{
  const leafCases=[
    ['schemaVersion',r=>{r.schemaVersion='certification-compilation-receipt-v2'}],
    ['mode',r=>{r.mode='live'}],
    ['scopeText',r=>{r.scopeText='Synthetic mechanism fixture only'}],
    ['generatedAt',r=>{r.generatedAt='2026-12-06T00:00:00Z'}],
    ['datasetVersion',r=>{r.datasetVersion='other-version'}],
    ['generatorVersion',r=>{r.generatorVersion='certifications-v2'}],
    ['generatorCommit',r=>{r.generatorCommit='g'.repeat(40)}],
    ['authorizedSources',r=>{r.authorizedSources=[...r.authorizedSources].reverse()}],
    ['sourceCounts',r=>{r.sourceCounts=[]}],
    ['candidateRecordCount',r=>{r.candidateRecordCount=2}],
    ['operationalBlockers',r=>{r.operationalBlockers=[...receiptBlockers].reverse()}],
    ['receiptExclusion',r=>{r.receiptExclusion='compilation/other.json'}],
    ['files',r=>{r.files={}}],
    ['inventoryTotals',r=>{r.inventoryTotals=[]}],
  ]
  for(const [name,mutate] of leafCases)await t.test(`leaf ${name}`,()=>assertNoWriteFailure(f=>rewriteCompilationReceipt(f,mutate)))
  for(const [name,mutate] of [
    ['schemaVersion number',r=>{r.schemaVersion=1}],['mode boolean',r=>{r.mode=true}],['scopeText array',r=>{r.scopeText=[]}],
    ['generatedAt number',r=>{r.generatedAt=1}],['datasetVersion object',r=>{r.datasetVersion={}}],['generatorVersion null',r=>{r.generatorVersion=null}],
    ['generatorCommit array',r=>{r.generatorCommit=[]}],['authorizedSources object',r=>{r.authorizedSources={}}],['candidateRecordCount string',r=>{r.candidateRecordCount='1'}],
    ['operationalBlockers object',r=>{r.operationalBlockers={}}],['receiptExclusion null',r=>{r.receiptExclusion=null}],
  ])await t.test(`wrong primitive ${name}`,()=>assertNoWriteFailure(f=>rewriteCompilationReceipt(f,mutate)))
  for(const [name,mutate] of [
    ['scopeText max plus one',r=>{r.scopeText=`not real ${'x'.repeat(3992)}`}],['candidateRecordCount negative',r=>{r.candidateRecordCount=-1}],['candidateRecordCount max plus one',r=>{r.candidateRecordCount=10_001}],
  ])await t.test(`bound ${name}`,()=>assertNoWriteFailure(f=>rewriteCompilationReceipt(f,mutate)))
  for(const key of receiptTopKeys)await t.test(`missing top-level ${key}`,()=>assertNoWriteFailure(f=>rewriteCompilationReceipt(f,r=>{delete r[key]})))
  await t.test('extra top-level key',()=>assertNoWriteFailure(f=>rewriteCompilationReceipt(f,r=>{r.unknown=true})))
})

test('complete compilation receipt validates exact source authority, summaries, contributors, and counts',async t=>{
  for(const [name,mutate] of [
    ['authorized missing',r=>{r.authorizedSources.pop()}],
    ['authorized duplicate',r=>{r.authorizedSources[3]=r.authorizedSources[2]}],
    ['authorized extra',r=>{r.authorizedSources.push('unknown-source')}],
    ['authorized wrong primitive',r=>{r.authorizedSources[0]=1}],
    ['sourceCounts missing authority',r=>{delete r.sourceCounts[receiptSources[0]]}],
    ['sourceCounts extra authority',r=>{r.sourceCounts['unknown-source']=structuredClone(r.sourceCounts[receiptSources[0]])}],
  ])await t.test(name,()=>assertNoWriteFailure(f=>rewriteCompilationReceipt(f,mutate)))
  for(const source of receiptSources)for(const [field,mutate] of [
    ['providerRowCount',v=>v+1],['candidateRecordCount',v=>v+1],['partitionCount',v=>v+1],['quarantinedCount',()=>1],['payloadSha256',()=> '0'.repeat(64)],
  ])await t.test(`${source} ${field}`,()=>assertNoWriteFailure(f=>rewriteCompilationReceipt(f,r=>{r.sourceCounts[source][field]=mutate(r.sourceCounts[source][field])})))
  for(const field of ['providerRowCount','candidateRecordCount','payloadSha256','partitionCount','quarantinedCount'])await t.test(`source summary missing ${field}`,()=>assertNoWriteFailure(f=>rewriteCompilationReceipt(f,r=>{delete r.sourceCounts[receiptSources[0]][field]})))
  await t.test('source summary extra key',()=>assertNoWriteFailure(f=>rewriteCompilationReceipt(f,r=>{r.sourceCounts[receiptSources[0]].unknown=0})))
  await t.test('source summary wrong primitive before arithmetic',()=>assertNoWriteFailure(f=>rewriteCompilationReceipt(f,r=>{r.sourceCounts[receiptSources[0]].partitionCount='1'})))
  await t.test('top-level contributor missing while carried partitions remain',()=>assertNoWriteFailure(f=>rewriteCandidate(f,async shard=>{shard.records[0].sourceRefs=shard.records[0].sourceRefs.slice(1)})))
  await t.test('partition contributor does not match its authority',()=>assertNoWriteFailure(f=>rewriteCandidate(f,async shard=>{shard.records[0].fees[0].sourceRefs=[receiptSources[1]]})))
  await t.test('payload lineage is bound to authorized source digests',()=>assertNoWriteFailure(f=>rewriteCandidate(f,async shard=>{shard.records[0].sourcePayloadSha256='0'.repeat(64)})))
})

test('complete compilation receipt validates exact descriptors and inventory semantics',async t=>{
  const descriptorVersions=['json-schema-v1','search-index-v1','shard-v1']
  for(let i=0;i<3;i++)for(const [field,mutate] of [
    ['path',()=>`wrong-${i}.json`],['schemaVersion',()=>`${descriptorVersions[i]}-wrong`],['sha256',()=> '0'.repeat(64)],['byteCount',v=>v+1],['recordCount',v=>v+1],
  ])await t.test(`files[${i}].${field}`,()=>assertNoWriteFailure(f=>rewriteCompilationReceipt(f,r=>{r.files[i][field]=mutate(r.files[i][field])})))
  for(const field of ['path','schemaVersion','sha256','byteCount','recordCount'])await t.test(`descriptor missing ${field}`,()=>assertNoWriteFailure(f=>rewriteCompilationReceipt(f,r=>{delete r.files[0][field]})))
  await t.test('descriptor extra key',()=>assertNoWriteFailure(f=>rewriteCompilationReceipt(f,r=>{r.files[0].unknown=true})))
  await t.test('descriptor wrong primitive before digest lookup',()=>assertNoWriteFailure(f=>rewriteCompilationReceipt(f,r=>{r.files[0].path=1})))
  for(const [name,mutate] of [
    ['duplicate',r=>{r.files[2]=structuredClone(r.files[1])}],['missing',r=>{r.files.pop()}],['extra',r=>{r.files.push(structuredClone(r.files[0]))}],['reordered',r=>{r.files.reverse()}],
  ])await t.test(`descriptor set ${name}`,()=>assertNoWriteFailure(f=>rewriteCompilationReceipt(f,mutate)))
  for(const [field,value] of [['files',4],['candidateRecords',2],['searchRecords',2],['schemas',2]])await t.test(`inventory ${field}`,()=>assertNoWriteFailure(f=>rewriteCompilationReceipt(f,r=>{r.inventoryTotals[field]=value})))
  for(const field of ['files','candidateRecords','searchRecords','schemas'])await t.test(`inventory missing ${field}`,()=>assertNoWriteFailure(f=>rewriteCompilationReceipt(f,r=>{delete r.inventoryTotals[field]})))
  await t.test('inventory extra key',()=>assertNoWriteFailure(f=>rewriteCompilationReceipt(f,r=>{r.inventoryTotals.unknown=0})))
  await t.test('inventory wrong primitive before count comparison',()=>assertNoWriteFailure(f=>rewriteCompilationReceipt(f,r=>{r.inventoryTotals.files='3'})))
})

test('special files and rebound receipt, schema, and inventory mismatches reach production guards',async t=>{
  await t.test('FIFO handoff leaf is rejected without hang or write',()=>assertNoWriteFailure(async f=>{const p=path.join(f.input,'search-index.json');await rm(p);assert.equal(spawnSync('mkfifo',[p]).status,0)},{inputTreeState:true}))
  await t.test('receipt count mismatch after valid pinned inputs',()=>assertNoWriteFailure(async f=>{const p=path.join(f.input,'compilation/certification-receipt.json');const v=JSON.parse(await readFile(p));v.candidateRecordCount++;v.inventoryTotals.candidateRecords++;await writeFile(p,Buffer.concat([canonicalJsonBytes(v),Buffer.from('\n')]))}))
  await t.test('checked schema mismatch after receipt digest refresh',()=>assertNoWriteFailure(async f=>{const schema=path.join(f.input,'schemas/certification-v1.schema.json');await writeFile(schema,'{}\n');const receiptPath=path.join(f.input,'compilation/certification-receipt.json'),v=JSON.parse(await readFile(receiptPath)),pin=v.files.find(x=>x.path==='schemas/certification-v1.schema.json'),bytes=await readFile(schema);pin.sha256=sha(bytes);pin.byteCount=bytes.length;await writeFile(receiptPath,Buffer.concat([canonicalJsonBytes(v),Buffer.from('\n')]))}))
  await t.test('receipt inventory mismatch with valid file digests',()=>assertNoWriteFailure(async f=>{const p=path.join(f.input,'compilation/certification-receipt.json');const v=JSON.parse(await readFile(p));v.inventoryTotals.schemas=2;await writeFile(p,Buffer.concat([canonicalJsonBytes(v),Buffer.from('\n')]))}))
})

test('production inventory entry and depth bounds accept exact maxima and reject max plus one',async()=>{
  const temp=await mkdtemp(path.join(os.tmpdir(),'certification-boundary-'));try{
    for(let i=0;i<32;i++)await writeFile(path.join(temp,`f${String(i).padStart(2,'0')}`),'x')
    assert.equal(walkBoundedInventory(temp,{maxEntries:32,maxDepth:16,maxTotalBytes:32}).entries,32)
    await writeFile(path.join(temp,'overflow'),'x');assert.throws(()=>walkBoundedInventory(temp,{maxEntries:32,maxDepth:16,maxTotalBytes:33}),/rendering-failed/);await rm(path.join(temp,'overflow'))
    let current=temp;for(let i=0;i<16;i++){current=path.join(current,'d');await mkdir(current)}
    assert.equal(walkBoundedInventory(temp,{maxEntries:48,maxDepth:16,maxTotalBytes:32}).entries,48)
    await mkdir(path.join(current,'d'));assert.throws(()=>walkBoundedInventory(temp,{maxEntries:49,maxDepth:16,maxTotalBytes:32}),/rendering-failed/)
  }finally{await rm(temp,{recursive:true,force:true})}
})

test('certification CLI provenance ignores PATH git and binds the authenticated linked-worktree HEAD',async()=>{
  const f=await fixture();try{const bin=path.join(f.temp,'bin'),sentinel=path.join(f.temp,'git-invoked');await mkdir(bin);const fake=path.join(bin,'git');await writeFile(fake,`#!/bin/sh\n: > "${sentinel}"\n/bin/sleep 30\n`);await chmod(fake,0o700)
    const result=render(f.input,f.output,{...process.env,PATH:`${bin}:${process.env.PATH}`});assert.deepEqual([result.status,result.signal,result.stdout,result.stderr],[0,null,'','']);await assert.rejects(lstat(sentinel));const receipt=JSON.parse(await readFile(path.join(f.output,'verification/page-receipt.json')));assert.equal(receipt.generatorCommit,sha(Buffer.from(resolveRepositoryHead(root),'ascii')))
  }finally{await rm(f.temp,{recursive:true,force:true})}
})

test('official URL is component-encoded then attribute-escaped',()=>{
  assert.equal(renderOfficialHref('https://example.go.kr/cert/T100?a="&b=x'), 'https://example.go.kr/cert/T100?a=%22&amp;b=x')
})

function htmlDecodedOfficialHref(html) {
  const match=/<p>공식 출처: <a href="([^"]+)">/.exec(html);assert.ok(match)
  return match[1].replaceAll('&amp;','&').replaceAll('&quot;','"').replaceAll('&#39;',"'").replaceAll('&lt;','<').replaceAll('&gt;','>')
}

test('production HTML preserves official URL query tuples and fragment semantics',async t=>{
  const cases=[
    ['Q-Net two parameters','https://www.q-net.or.kr/crf005.do?id=crf00503&jmCd=1320',[['id','crf00503'],['jmCd','1320']],''],
    ['repeated names in order','https://example.go.kr/cert/T100?stage=written&stage=practical&stage=interview',[['stage','written'],['stage','practical'],['stage','interview']],''],
    ['empty values','https://example.go.kr/cert/T100?empty=&alsoEmpty=',[['empty',''],['alsoEmpty','']],''],
    ['fragment','https://example.go.kr/cert/T100?id=T100#시험 일정',[['id','T100']],'#%EC%8B%9C%ED%97%98%20%EC%9D%BC%EC%A0%95'],
    ['reserved value data','https://example.go.kr/cert/T100?return=%2Fdetail%3Fa%3D1%26b%3D2%23part',[['return','/detail?a=1&b=2#part']],''],
    ['non-ASCII value','https://example.go.kr/cert/T100?name=정보처리기사',[['name','정보처리기사']],''],
    ['single parameter','https://example.go.kr/cert/T100?id=T100',[['id','T100']],''],
  ]
  for(const [name,officialUrl,parameters,hash] of cases)await t.test(name,async()=>{const f=await fixture();try{
    await rewriteCandidate(f,async shard=>{shard.records[0].officialUrl=officialUrl})
    const result=render(f.input,f.output);assert.equal(result.status,0,result.stderr)
    const html=await readFile(path.join(f.output,'pages/certifications/T100/index.html'),'utf8')
    const encoded=renderOfficialHref(officialUrl);assert.ok(html.includes(`href="${encoded}"`),encoded)
    if(name==='Q-Net two parameters')assert.ok(html.includes('href="https://www.q-net.or.kr/crf005.do?id=crf00503&amp;jmCd=1320"'))
    const navigated=new URL(htmlDecodedOfficialHref(html)),expected=new URL(officialUrl)
    assert.deepEqual([navigated.protocol,navigated.hostname,navigated.port,navigated.pathname],[expected.protocol,expected.hostname,expected.port,expected.pathname])
    assert.deepEqual([...navigated.searchParams],parameters);assert.equal(navigated.hash,hash)
  }finally{await rm(f.temp,{recursive:true,force:true})}})
})

test('official URL contract keeps rejecting hostile and invalid inputs before output',async t=>{
  const cases=[
    ['scheme','http://example.go.kr/cert/T100'],
    ['missing authority','https:/cert/T100'],
    ['credentials','https://user:pass@example.go.kr/cert/T100'],
    ['localhost authority','https://localhost/cert/T100'],
    ['control','https://example.go.kr/cert/T100?name=line\nbreak'],
    ['wrong scalar type',42],
  ]
  for(const [name,officialUrl] of cases)await t.test(name,()=>assertNoWriteFailure(f=>rewriteCandidate(f,async shard=>{shard.records[0].officialUrl=officialUrl})))
  await t.test('lone scalar surrogate',()=>assertNoWriteFailure(async f=>{
    const shardPath=path.join(f.input,'shards/0000.json'),receiptPath=path.join(f.input,'compilation/certification-receipt.json')
    const shard=JSON.parse(await readFile(shardPath));shard.records[0].officialUrl='https://example.go.kr/cert/T100?name=\ud800'
    const bytes=Buffer.from(`${JSON.stringify(shard)}\n`);await writeFile(shardPath,bytes)
    const receipt=JSON.parse(await readFile(receiptPath)),pin=receipt.files.find(x=>x.path==='shards/0000.json');pin.sha256=sha(bytes);pin.byteCount=bytes.length
    await writeFile(receiptPath,Buffer.concat([canonicalJsonBytes(receipt),Buffer.from('\n')]))
  }))
})

test('renders exact pre-final tree, truthful content, and a bounded page receipt', async()=>{
  const f=await fixture(); try{
    const inputBefore=new Map();for(const p of await treeFiles(f.input))inputBefore.set(p,await readFile(path.join(f.input,p)))
    const result=render(f.input,f.output);assert.deepEqual([result.status,result.stdout,result.stderr],[0,'',''])
    const files=await treeFiles(f.output)
    assert.deepEqual(files,['compilation/certification-receipt.json','pages/certifications/T100/index.html','schemas/certification-v1.schema.json','search-index.json','shards/0000.json','verification/page-receipt.json'])
    for(const name of prohibited)assert.equal(files.includes(name),false,name)
    for(const [p,b] of inputBefore){assert.equal((await readFile(path.join(f.input,p))).equals(b),true,p);if(p==='compilation/certification-receipt.json')assert.equal((await readFile(path.join(f.output,p))).equals(b),true,'validated compilation receipt bytes')}
    const htmlBytes=await readFile(path.join(f.output,'pages/certifications/T100/index.html')), html=htmlBytes.toString()
    for(const text of ['Synthetic Data Technician','technical','Synthetic IT','생성 시각','2026-12-07T00:00:00Z','자료 관찰 시각','신선도','필기','실기','면접','2026년 1회','접수 시작','시험 시작','결과 발표','20,000원','응시자 수','합격자 수','합격률','분모가 0','공식 출처','T100','국가전문자격','과정평가형','일학습병행','지원자 수가 아닌 응시자 수','합성 테스트 데이터'])assert.ok(html.includes(text),text)
    assert.ok(html.includes('https://example.go.kr/qualification/T100'))
    const receipt=JSON.parse(await readFile(path.join(f.output,'verification/page-receipt.json')))
    assert.deepEqual(Object.keys(receipt),['schemaVersion','service','datasetVersion','generatedAt','generatorVersion','generatorCommit','synthetic','inputs','pages','totals'])
    assert.equal(receipt.schemaVersion,'certification-page-receipt-v1');assert.equal(receipt.synthetic,true);assert.match(receipt.generatorCommit,/^[a-f0-9]{64}$/)
    assert.deepEqual(receipt.inputs.map(x=>x.path),['compilation/certification-receipt.json','schemas/certification-v1.schema.json','search-index.json','shards/0000.json'])
    assert.deepEqual(receipt.pages[0],{recordId:'T100',qualificationId:'T100',route:'pages/certifications/T100/index.html',recordSha256:sha(canonicalJsonBytes(JSON.parse(await readFile(path.join(f.input,'shards/0000.json'))).records[0])),htmlSha256:sha(htmlBytes),htmlBytes:htmlBytes.length})
    assert.deepEqual(receipt.totals,{inputFiles:4,records:1,pages:1,htmlBytes:htmlBytes.length,outputFiles:6})
    const record=JSON.parse(await readFile(path.join(f.input,'shards/0000.json'))).records[0]
    const registry=JSON.parse(await readFile(path.join(root,'data/data-atlas/sources.json'))),sources=new Map(registry.sources.map(value=>[value.sourceId,value]))
    const manifest={service:'certifications',datasetVersion:path.basename(f.input),releaseState:'unavailable',freshnessState:'fresh',sourceObservedAt:record.sourceObservedAt,sources:record.sourceRefs,scopeText:'국가기술자격 시험 일정, 수수료 및 시험 통계',exclusions:['국가전문자격·과정평가형·일학습병행','추정 값·원문 인용·공식 로고']}
    const page={path:receipt.pages[0].route,datasetVersion:manifest.datasetVersion,recordId:record.id,recordSha256:receipt.pages[0].recordSha256,htmlSha256:receipt.pages[0].htmlSha256}
    const descriptor={path:page.path,schemaVersion:'page-html-v1',sha256:page.htmlSha256,byteCount:htmlBytes.length}
    assert.equal(classifyIndexablePolicyOnly({manifest,record,sources}),false)
    assert.doesNotThrow(()=>verifyDetailDocument({htmlBytes,route:'/data/certifications/T100/',canonical:'https://www.breadlab.ai/data/certifications/T100/',service:'certifications',manifest,record,page,descriptor,sources,indexable:false}))
  }finally{await rm(f.temp,{recursive:true,force:true})}
})

test('escapes text, encodes URL context, and distinguishes zero from unavailable values',async()=>{
  const f=await fixture();try{
    await rewriteCandidate(f,async(shard,index)=>{const r=shard.records[0];r.name='<script>alert(1)</script>';index.records[0].label=r.name;r.grade='" onmouseover="x';r.officialUrl='https://example.go.kr/cert/T100?a=%22%26b%3Dx';r.fees=[{...r.fees[0],amount:{status:'reported_zero',value:0,unit:'KRW',sourceRefs:r.fees[0].amount.sourceRefs}},{stage:'practical',amount:{status:'missing',value:null,unit:null,sourceRefs:r.fees[0].amount.sourceRefs},sourceRefs:r.fees[0].sourceRefs,sourceObservedAt:r.fees[0].sourceObservedAt},{stage:'interview',amount:{status:'withheld',value:null,unit:null,sourceRefs:r.fees[0].amount.sourceRefs},sourceRefs:r.fees[0].sourceRefs,sourceObservedAt:r.fees[0].sourceObservedAt}]})
    await rewriteCompilationReceipt(f,receipt=>{receipt.sourceCounts[receiptSources[0]].providerRowCount=3;receipt.sourceCounts[receiptSources[0]].partitionCount=3})
    const result=render(f.input,f.output);assert.equal(result.status,0,result.stderr);const html=await readFile(path.join(f.output,'pages/certifications/T100/index.html'),'utf8')
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));assert.match(html,/<script data-data-atlas-robots-policy>/);assert.doesNotMatch(html.replace(/<script data-data-atlas-robots-policy>[\s\S]*?<\/script>/,''),/<script| onmouseover="/i)
    for(const x of ['0원','미공시','비공개'])assert.ok(html.includes(x),x)
  }finally{await rm(f.temp,{recursive:true,force:true})}
})

test('rejects exact-handoff mutations and runtime-only semantic violations without writes',async t=>{
  const cases=[
    ['extra',f=>writeFile(path.join(f.input,'extra'),'x')],['missing',f=>rm(path.join(f.input,'search-index.json'))],
    ['symlink',async f=>{const p=path.join(f.input,'search-index.json'),b=await readFile(p),o=path.join(f.temp,'outside');await rm(p);await writeFile(o,b);await symlink(o,p)}],
    ['mode',async f=>chmod(path.join(f.input,'search-index.json'),0o644)],['hash',async f=>writeFile(path.join(f.input,'search-index.json'),'{}\n')],
    ['unsafe id',f=>rewriteCandidate(f,async s=>{s.records[0].qualificationId='../escape'})],
    ['chronology',f=>rewriteCandidate(f,async s=>{s.records[0].schedulePartitions[0].registrationEnd='2025-01-01'})],
    ['duplicate partition',f=>rewriteCandidate(f,async s=>{s.records[0].schedulePartitions[1]=structuredClone(s.records[0].schedulePartitions[0])})],
    ['passed exceeds',f=>rewriteCandidate(f,async s=>{s.records[0].statisticsPartitions[0].passed.value=101})],
    ['zero denominator numeric rate',f=>rewriteCandidate(f,async s=>{const x=s.records[0].statisticsPartitions[1];x.passRate={status:'reported_zero',value:0,unit:'percent',sourceRefs:x.sourceRefs}})],
    ['rate arithmetic',f=>rewriteCandidate(f,async s=>{s.records[0].statisticsPartitions[0].passRate.value=49})],
    ['freshness nanosecond',f=>rewriteCandidate(f,async s=>{s.records[0].schedulePartitions[0].sourceObservedAt='2026-12-04T23:59:59.999999999Z';s.records[0].schedulePartitions[0].freshness.state='fresh'})],
  ]
  for(const [name,mutate] of cases)await t.test(name,()=>assertNoWriteFailure(mutate))
})

test('bounds, failures, interruption, divergence, and deterministic exact rerun are fail closed',async()=>{
  const f=await fixture();try{
    let r=render(f.input,f.output,{...process.env,DATA_ATLAS_RENDERER_TEST_FAULT:'write'});fixedFailure(r);await cleanResidue(path.dirname(f.output))
    r=render(f.input,f.output);assert.equal(r.status,0,r.stderr);const first=new Map();for(const p of await treeFiles(f.output))first.set(p,await readFile(path.join(f.output,p)))
    r=render(f.input,f.output);assert.equal(r.status,0,r.stderr);for(const [p,b] of first)assert.equal((await readFile(path.join(f.output,p))).equals(b),true,p)
  }finally{await rm(f.temp,{recursive:true,force:true})}
})

test('every divergent existing-tree shape is rejected without replacement',async t=>{
  const cases=[
    ['extra file',f=>writeFile(path.join(f.output,'extra'),'x')],
    ['missing file',f=>rm(path.join(f.output,'search-index.json'))],
    ['replaced file bytes',f=>writeFile(path.join(f.output,'search-index.json'),'{}\n')],
    ['file mode',f=>chmod(path.join(f.output,'search-index.json'),0o644)],
    ['symlink file',async f=>{const p=path.join(f.output,'search-index.json');await rm(p);await symlink(path.join(f.output,'shards/0000.json'),p)}],
    ['FIFO file',async f=>{const p=path.join(f.output,'search-index.json');await rm(p);assert.equal(spawnSync('mkfifo',[p]).status,0)}],
    ['directory mode',f=>chmod(path.join(f.output,'pages'),0o755)],
    ['missing directory',f=>rm(path.join(f.output,'pages'),{recursive:true})],
    ['symlink directory',async f=>{const p=path.join(f.output,'pages');await rm(p,{recursive:true});await symlink(path.join(f.output,'schemas'),p)}],
    ['extra directory',f=>mkdir(path.join(f.output,'extra-dir'))],
  ]
  for(const [name,mutate] of cases)await t.test(name,async()=>{const f=await fixture();try{const inputBefore=await snapshot(f.input);assert.equal(render(f.input,f.output).status,0);await mutate(f);const beforeStat=await lstat(f.output),beforeTree=await treeState(f.output);const result=render(f.input,f.output);fixedFailure(result);const afterStat=await lstat(f.output);assert.deepEqual([afterStat.dev,afterStat.ino],[beforeStat.dev,beforeStat.ino]);assert.deepEqual(await treeState(f.output),beforeTree);await assertSnapshot(f.input,inputBefore);await cleanResidue(path.dirname(f.output));for(const p of prohibited)assert.equal((await treeFiles(f.output)).includes(p),false,p)}finally{await restoreFixtureModes(f);await rm(f.temp,{recursive:true,force:true})}})
})

test('SIGTERM during actual materialization cleans owned staging and permits immediate retry',async()=>{
  const f=await fixture('signal-write');try{const inputBefore=await snapshot(f.input),stable=path.join(path.dirname(f.output),'stable-rendered');await mkdir(stable,{mode:0o700});await writeFile(path.join(stable,'sentinel'),'stable');const stableBefore=await snapshot(stable)
    const child=spawn(process.execPath,['scripts/renderers/certification.mjs','--input',f.input,'--output',f.output,'--generated-at',generatedAt,'--accept-synthetic-input'],{cwd:root,env:{...process.env,DATA_ATLAS_RENDERER_TEST_HOOK:'pause-after-first-write'},stdio:['ignore','pipe','pipe']});let stdout='',stderr='';child.stdout.on('data',b=>{stdout+=b});child.stderr.on('data',b=>{stderr+=b});await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('materialization readiness timeout')),5000);child.stdout.on('data',()=>{if(stdout.includes('materialized\n')){clearTimeout(timer);resolve()}});child.once('exit',()=>{clearTimeout(timer);reject(new Error('renderer exited before readiness'))})});child.kill('SIGTERM');const code=await new Promise(resolve=>child.once('exit',resolve));assert.equal(code,1);assert.equal(stdout,'materialized\n');assert.equal(stderr,'certification-renderer: rendering-failed\n');await assert.rejects(lstat(f.output));await cleanResidue(path.dirname(f.output));await assertSnapshot(f.input,inputBefore);await assertSnapshot(stable,stableBefore)
    const retry=render(f.input,f.output);assert.equal(retry.status,0,retry.stderr)
  }finally{await rm(f.temp,{recursive:true,force:true})}
})

test('shared rename helper permits certification names only and preserves no-replace semantics',async()=>{
  const parent=await mkdtemp(path.join(os.tmpdir(),'certification-helper-'));await chmod(parent,0o700);try{const helper=path.join(root,'scripts/renderers/rename_noreplace.py'),token='a'.repeat(32),source=path.join(parent,`.certification-stage-${token}`),destination=path.join(parent,'v-rendered');await mkdir(source);await mkdir(destination,{mode:0o711});let result=spawnSync('/usr/bin/python3',[helper,source,destination],{encoding:'utf8'});assert.deepEqual([result.status,result.stdout,result.stderr],[10,'','']);assert.equal((await lstat(source)).isDirectory(),true);assert.equal((await lstat(destination)).mode&0o777,0o711)
    const near=path.join(parent,`.certificationx-stage-${token}`);await mkdir(near);result=spawnSync('/usr/bin/python3',[helper,near,path.join(parent,'other-rendered')],{encoding:'utf8'});assert.deepEqual([result.status,result.stdout,result.stderr],[12,'','']);assert.equal((await lstat(near)).isDirectory(),true)
  }finally{await rm(parent,{recursive:true,force:true})}
})

test('shared bounded inventory and safe repository resolver remain available',async()=>{
  assert.match(resolveRepositoryHead(root),/^[a-f0-9]{40}$/);const t=await mkdtemp(path.join(os.tmpdir(),'cert-walk-'));try{await writeFile(path.join(t,'a'),'a');assert.deepEqual(walkBoundedInventory(t,{maxEntries:1,maxDepth:1,maxTotalBytes:1}),{files:['a'],directories:[],totalBytes:1,entries:1});assert.throws(()=>walkBoundedInventory(t,{maxEntries:0}),/rendering-failed/)}finally{await rm(t,{recursive:true,force:true})}
})

test('production metadata HTML satisfies the indexable detail contract', async () => {
  const artifactRoot=path.join(root,'community-app/public/data-artifacts/certifications/2026-12-12-certifications-v3')
  const manifest=JSON.parse(await readFile(path.join(artifactRoot,'manifest.json')))
  const record=JSON.parse(await readFile(path.join(artifactRoot,'shards/0000.json'))).records[0]
  const htmlBytes=renderProductionHtml(record,manifest.generatedAt)
  const registry=JSON.parse(await readFile(path.join(root,'data/data-atlas/sources.json')))
  const sources=new Map(registry.sources.map(source=>[source.sourceId,source]))
  const route=`/data/certifications/${record.id}/`,canonical=`https://www.breadlab.ai${route}`
  const page={path:`pages/certifications/${record.id}/index.html`,datasetVersion:manifest.datasetVersion,recordId:record.id,recordSha256:sha(canonicalJsonBytes(record)),htmlSha256:sha(htmlBytes)}
  const descriptor={path:page.path,schemaVersion:'page-html-v1',sha256:page.htmlSha256,byteCount:htmlBytes.length}
  assert.equal(classifyIndexablePolicyOnly({manifest,record,sources}),true)
  assert.doesNotThrow(()=>verifyDetailDocument({htmlBytes,route,canonical,service:'certifications',manifest,record,page,descriptor,sources,indexable:true}))
})

test('production receipt validates exact source authority and inventory pins', async () => {
  const f=await fixture();try {
    const files=new Map(),paths=['calendar/general-2026.json','schemas/certification-general-calendar-v1.schema.json','schemas/certification-staged-metadata-v1.schema.json','search-index.json','shards/0000.json']
    for(const p of paths)files.set(p,Buffer.from(p))
    const sources=['hrdkorea-ntq-current-items-file','hrdkorea-ntq-general-schedule-2026'],calendar={entries:[]},records=[{id:'one'}]
    const receipt={schemaVersion:'certification-compilation-receipt-v1',mode:'production',generatedAt,datasetVersion:'2026-12-07',generatorVersion:'certifications-v1',generatorCommit:null,authorizedSources:sources,sourceCounts:{[sources[0]]:{providerRowCount:1,candidateRecordCount:1,excludedProfessionalCount:0,payloadSha256:'a'.repeat(64)},[sources[1]]:{providerRowCount:0,calendarEntryCount:0,payloadSha256:['b'.repeat(64)],paginationClosure:true,declaredTotal:0,pageRowCounts:[0],closureKind:'total-count'}},candidateRecordCount:1,calendarEntryCount:0,calendarPaginationClosure:true,receiptExclusion:'compilation/certification-receipt.json',files:paths.map((p,i)=>({path:p,schemaVersion:['certification-general-calendar-v1','json-schema-v1','json-schema-v1','search-index-v1','shard-v1'][i],sha256:sha(files.get(p)),byteCount:files.get(p).length,recordCount:[0,0,0,1,1][i]})),inventoryTotals:{files:5,candidateRecords:1,searchRecords:1,schemas:2}}
    const encode=v=>Buffer.concat([canonicalJsonBytes(v),Buffer.from('\n')])
    assert.equal(certificationProductionReceiptValidator(encode(receipt),files,'2026-12-07',records,generatedAt,calendar).synthetic,false)
    const closure=receipt.sourceCounts[sources[1]]
    closure.declaredTotal=null;closure.closureKind='terminal-short-page'
    assert.equal(certificationProductionReceiptValidator(encode(receipt),files,'2026-12-07',records,generatedAt,calendar).synthetic,false)
    for(const counts of [[50],[24,0],[0,0]]){closure.pageRowCounts=counts;closure.payloadSha256=counts.map(()=> 'b'.repeat(64));assert.throws(()=>certificationProductionReceiptValidator(encode(receipt),files,'2026-12-07',records,generatedAt,calendar))}
    closure.pageRowCounts=[0];closure.payloadSha256=['b'.repeat(64)]
    receipt.authorizedSources.reverse();assert.throws(()=>certificationProductionReceiptValidator(encode(receipt),files,'2026-12-07',records,generatedAt,calendar))
    receipt.authorizedSources=[...sources,'z-extra'];assert.throws(()=>certificationProductionReceiptValidator(encode(receipt),files,'2026-12-07',records,generatedAt,calendar))
  } finally {await rm(f.temp,{recursive:true,force:true})}
})
