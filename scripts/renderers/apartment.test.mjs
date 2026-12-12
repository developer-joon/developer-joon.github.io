#!/usr/bin/env node
// Authoritative: node --experimental-strip-types --test scripts/renderers/apartment.test.mjs

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmod, link, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { APARTMENT_RENDERER_CONTRACT, parseApartmentJson, renderApartment, validateApartmentPathStat } from './apartment.mjs'
import { classifyIndexablePolicyOnly, verifyDetailDocument } from '../verify-data-atlas-seo.mjs'

// Frozen Task19c handoff contract (must change with a new wire version).
export { APARTMENT_RENDERER_CONTRACT }
const root=path.resolve(import.meta.dirname,'../..'), generatedAt='2026-12-01T00:00:00+09:00'
const sha=b=>createHash('sha256').update(b).digest('hex')
const prohibited=['manifest.json','verification/receipt.json','candidate-v1.json','verification/candidate-v1.json','active-pointer.json']
const pythonFixture=String.raw`
import copy,hashlib,json,os,sys
from decimal import Decimal,ROUND_HALF_UP
from pathlib import Path
from scripts.data_atlas import apartments,apartment_cohorts
root=Path(sys.argv[1]); count=int(sys.argv[2]); version=sys.argv[3]; hostile=sys.argv[4]=='hostile'
records0,receipt,_=apartments.compile_fixture(Path('scripts/fixtures/data-atlas/apartments/synthetic-golden-apartments.json'),version,'2026-12-01T00:00:00+09:00',Path('data/data-atlas/sources.json'),'0aaafccf26041c2dfd32e3a57afaf20919d05302420556c59802553ce36fe208',True)
base=records0[0]; records=[]
statuses=['reported_value','reported_zero','missing','withheld','invalid','out_of_range']
for i in range(count):
 r=copy.deepcopy(base); code=f'SYNTH-RENDER-{i:04d}'; r['kaptCode']=code;r['id']=f"kapt:{code}:{r['referenceMonth']}";r['complex']['name']=('<script>alert(1)</script>' if hostile else f'Synthetic Apartments {i}');r['complex']['region']=('&quot; onmouseover=&quot;x' if hostile else r['complex']['region']);r['complex']['heatingType']=('<img src=x onerror=x>' if hostile else r['complex']['heatingType'])
 for j,c in enumerate(r['costs']):
  status=('reported_value' if j==0 and i<10 else statuses[(i+j)%len(statuses)]);c['status']=status
  if status in ('reported_value','reported_zero'):
   total=Decimal('0.00') if status=='reported_zero' else Decimal(100000+i*1000+j*100)
   per=(total/Decimal(r['complex']['floorArea']['value'])).quantize(Decimal('0.01'),rounding=ROUND_HALF_UP)
   c['amountTotal']={'value':f'{total:.2f}','unit':'KRW'};c['amountPerArea']={'value':f'{per:.2f}','unit':'KRW/m2'}
  else:c['amountTotal']=None;c['amountPerArea']=None
 projection={k:r[k] for k in ('kaptCode','identityScope','referenceMonth','complex','costs','freshness')};r['projectionSha256']=hashlib.sha256(apartments.canonical_bytes(projection)).hexdigest();apartments.validate_record(r);records.append(r)
receipt['candidateRecordCount']=count;receipt['providerRowCount']=count*4;receipt['sourcePayloadBindings']={r['id']:r['sourcePayloadSha256'] for r in records}
for value in receipt['sourceCounts'].values():value['providerRowCount']=count;value['candidateRecordCount']=count
ap=root/version;co=root/(version+'-cohorts')
for d in (ap,co):d.mkdir(mode=0o700)
def emit(base,items):
 for item in items:
  p=base/item['path'];p.parent.mkdir(parents=True,exist_ok=True,mode=0o700);p.write_bytes(item['bytes']);p.chmod(0o600)
emit(ap,apartments.build_candidate_files(records,receipt,version)); shard=(ap/'shards/0000.json').read_bytes();emit(co,apartment_cohorts.build_cohort_files(shard,expected_input_sha256=hashlib.sha256(shard).hexdigest()))
`
async function fixture(count=14,version='2026-12-01',hostile=false) {const temp=await mkdtemp(path.join(os.tmpdir(),'apartment-renderer-'));await chmod(temp,0o700);const result=spawnSync('python3',['-c',pythonFixture,temp,String(count),version,hostile?'hostile':'plain'],{cwd:root,encoding:'utf8',env:{...process.env,TMPDIR:temp}});assert.equal(result.status,0,result.stderr);return {temp,input:path.join(temp,version),cohort:path.join(temp,`${version}-cohorts`),output:path.join(temp,`${version}-rendered`)}}
function cli(f,env=process.env,extra=[],at=generatedAt){return spawnSync(process.execPath,['--experimental-strip-types','scripts/renderers/apartment.mjs','--input',f.input,'--cohort-input',f.cohort,'--output',f.output,'--generated-at',at,'--accept-synthetic-input',...extra],{cwd:root,encoding:'utf8',env,timeout:30000})}
const fixedFailure=r=>assert.deepEqual([r.status,r.stdout,r.stderr],[1,'','apartment-renderer: rendering-failed\n'])
async function files(base){const out=[];async function walk(rel=''){for(const e of await readdir(path.join(base,rel),{withFileTypes:true})){const n=rel?`${rel}/${e.name}`:e.name;if(e.isDirectory())await walk(n);else out.push(n)}}await walk();return out.sort()}
async function snapshot(base){const out=new Map();for(const p of await files(base))out.set(p,await readFile(path.join(base,p)));return out}
async function assertSnapshot(base,before){assert.deepEqual(await files(base),[...before.keys()]);for(const [p,b] of before)assert.equal((await readFile(path.join(base,p))).equals(b),true,p)}
async function rewriteJson(file,mutate){const v=JSON.parse(await readFile(file));await mutate(v);await writeFile(file,`${JSON.stringify(sort(v))}\n`)}
function sort(v){if(Array.isArray(v))return v.map(sort);if(v&&typeof v==='object')return Object.fromEntries(Object.keys(v).sort().map(k=>[k,sort(v[k])]));return v}
const canonicalBytes=v=>Buffer.from(`${JSON.stringify(sort(v))}\n`)
const domainDigest=(domain,value)=>sha(Buffer.concat([Buffer.from(domain),canonicalBytes(value)]))
function rehashProjection(record){record.projectionSha256=sha(canonicalBytes(Object.fromEntries(['kaptCode','identityScope','referenceMonth','complex','costs','freshness'].map(k=>[k,record[k]]))))}
async function refreshApartmentReceipt(f){const receiptFile=path.join(f.input,'compilation/apartment-receipt.json'),receipt=JSON.parse(await readFile(receiptFile));for(const descriptor of receipt.files){const body=await readFile(path.join(f.input,descriptor.path));descriptor.sha256=sha(body);descriptor.byteCount=body.length}await writeFile(receiptFile,canonicalBytes(receipt))}
async function refreshCohortAuthority(f,shard,shardBytes,mutateDocument=()=>{}){const rows=[...shard.records].sort((a,b)=>a.id.localeCompare(b.id)).map(record=>({id:record.id,sha256:domainDigest('breadlab:data-atlas:apartment-cohort-input-record:v1\0',record)})),binding={recordCount:rows.length,recordIds:rows.map(x=>x.id),projectionSha256:domainDigest('breadlab:data-atlas:apartment-cohort-input-set:v1\0',{recordCount:rows.length,records:rows})},documentFile=path.join(f.cohort,'cohorts/apartment-cohorts.json'),document=JSON.parse(await readFile(documentFile));await mutateDocument(document);document.inputBinding=binding;const documentBytes=canonicalBytes(document);await writeFile(documentFile,documentBytes);const receiptFile=path.join(f.cohort,'compilation/apartment-cohorts-receipt.json'),receipt=JSON.parse(await readFile(receiptFile));receipt.inputProjectionSha256=binding.projectionSha256;receipt.inputShardSha256=sha(shardBytes);receipt.outputSha256=sha(documentBytes);const descriptor=receipt.files.find(x=>x.path==='cohorts/apartment-cohorts.json');descriptor.sha256=sha(documentBytes);descriptor.bytes=documentBytes.length;await writeFile(receiptFile,canonicalBytes(receipt))}
async function mutateRecordsAndRefresh(f,mutate,mutateDocument){const shardFile=path.join(f.input,'shards/0000.json'),shard=JSON.parse(await readFile(shardFile));await mutate(shard.records);for(const record of shard.records)rehashProjection(record);const shardBytes=canonicalBytes(shard);await writeFile(shardFile,shardBytes);await refreshApartmentReceipt(f);await refreshCohortAuthority(f,shard,shardBytes,mutateDocument)}
function setDocumentUseApprovalDate(document,value){for(const cohort of document.cohorts){cohort.conditions.useApprovalDate=value;for(const statistic of cohort.statistics)statistic.conditions.useApprovalDate=value;cohort.cohortId=`apartment-cohort:${domainDigest('breadlab:data-atlas:apartment-cohort-condition:v1\0',cohort.conditions)}`}document.cohorts.sort((a,b)=>a.cohortId.localeCompare(b.cohortId))}
async function setUseApprovalDateAndRefresh(f,value){await mutateRecordsAndRefresh(f,records=>{for(const record of records)record.complex.useApprovalDate=value},document=>setDocumentUseApprovalDate(document,value))}
async function setCohortUseApprovalDateAndRefresh(f,value){const shardBytes=await readFile(path.join(f.input,'shards/0000.json')),shard=JSON.parse(shardBytes);await refreshCohortAuthority(f,shard,shardBytes,document=>setDocumentUseApprovalDate(document,value))}
async function rejectMutation(mutate,count=14){const f=await fixture(count);try{await mutate(f);const a=await snapshot(f.input),c=await snapshot(f.cohort);fixedFailure(cli(f));await assert.rejects(lstat(f.output));await assertSnapshot(f.input,a);await assertSnapshot(f.cohort,c);assert.deepEqual((await readdir(f.temp)).filter(x=>x.startsWith('.apartment-')),[])}finally{await rm(f.temp,{recursive:true,force:true})}}

test('apartment renderer module exports the frozen wire contract',()=>{
 assert.deepEqual(APARTMENT_RENDERER_CONTRACT,{apartmentInventory:['compilation/apartment-receipt.json','schemas/apartment-management-cost-v1.schema.json','search-index.json','shards/0000.json'],cohortInventory:['cohorts/apartment-cohorts.json','compilation/apartment-cohorts-receipt.json','schemas/apartment-comparable-cohorts-v1.schema.json'],cohortSchemaAuthority:{schemaVersion:'apartment-comparable-cohorts-v1',sha256:'78c72cb02f83ee16adb5fa512384d848e6cc6f7e2c2189377c4ad633d073f688',byteCount:5721},pageReceipt:'verification/apartment-page-receipt.json',pageReceiptSchema:'apartment-page-receipt-v1',routePrefix:'pages/apartments/',generatorVersion:'apartment-renderer-v1'})
 assert.equal(typeof renderApartment,'function')
 assert.deepEqual(parseApartmentJson(Buffer.from(`${'['.repeat(32)}0${']'.repeat(32)}`)),[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[0]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]]])
 let parserCalls=0
 const parser=text=>{parserCalls++;return JSON.parse(text)}
 const started=Date.now()
 assert.throws(()=>parseApartmentJson(Buffer.from(`${'['.repeat(33)}0`),parser),/rendering-failed/)
 assert.equal(parserCalls,0)
 assert.ok(Date.now()-started<1000)
 assert.deepEqual(parseApartmentJson(Buffer.from('{"quote\\"and\\\\slash":1}')),{'quote"and\\slash':1})
 assert.throws(()=>parseApartmentJson(Buffer.from('{"escaped\\\\key":1,"escaped\\\\key":2}'),parser),/rendering-failed/)
 assert.equal(parserCalls,2)
 const uid=process.getuid()
 const foreign={uid:uid+1,mode:0o100600,nlink:1,isFile:()=>true,isDirectory:()=>false}
 assert.throws(()=>validateApartmentPathStat(foreign,'file'),/rendering-failed/)
 assert.throws(()=>validateApartmentPathStat(foreign,'file',null),/rendering-failed/)
})

test('real Python candidates render exact pages, status semantics, cohort facts, and receipt',async()=>{const f=await fixture();try{const beforeA=await snapshot(f.input),beforeC=await snapshot(f.cohort),r=cli(f);assert.deepEqual([r.status,r.stdout,r.stderr],[0,'','']);const actual=await files(f.output),pageFiles=actual.filter(x=>x.startsWith('pages/apartments/'));assert.equal(pageFiles.length,14);assert.ok(actual.includes('verification/apartment-page-receipt.json'));for(const x of prohibited)assert.equal(actual.includes(x),false,x);await assertSnapshot(f.input,beforeA);await assertSnapshot(f.cohort,beforeC)
 const html=(await Promise.all(pageFiles.map(p=>readFile(path.join(f.output,p),'utf8')))).join('\n');for(const s of ['합성 테스트 데이터 — 운영·실데이터가 아님','reported_zero','0원','0원/㎡','미공시','비공개','유효하지 않음','범위 초과','비교 조건','sampleSize','평균','중앙값','apartment-comparable-cohorts-v1.0.0','관리 품질·효율성·법적 적정성·추천/순위를 뜻하지 않음','세대·개인을 추론하지 않습니다','영구 canonical identity가 아님'])assert.ok(html.includes(s),s);for(const u of ['15058453','15057937','15059469','15059160'])assert.ok(html.includes(`https://www.data.go.kr/data/${u}/openapi.do`),u)
 const receipt=JSON.parse(await readFile(path.join(f.output,APARTMENT_RENDERER_CONTRACT.pageReceipt)));assert.equal(receipt.schemaVersion,'apartment-page-receipt-v1');assert.equal(receipt.synthetic,true);assert.deepEqual(receipt.totals,{inputFiles:7,records:14,pages:14,htmlBytes:receipt.pages.reduce((n,p)=>n+p.htmlBytes,0),outputFiles:22});assert.equal(receipt.pages.length,14);assert.equal(receipt.cohort.publishableCohortCount,1);for(const p of receipt.pages){const body=await readFile(path.join(f.output,p.route));assert.equal(p.htmlSha256,sha(body));assert.equal(p.htmlBytes,body.length);assert.match(p.route,/^pages\/apartments\/kapt:SYNTH-RENDER-\d{4}:2026-10\/index\.html$/)}}finally{await rm(f.temp,{recursive:true,force:true})}})

test('real apartment renderer output satisfies the bounded SEO document gate',async()=>{const f=await fixture();try{const r=cli(f);assert.equal(r.status,0,r.stderr);const receipt=JSON.parse(await readFile(path.join(f.output,APARTMENT_RENDERER_CONTRACT.pageReceipt))),pageReceipt=receipt.pages[0],record=JSON.parse(await readFile(path.join(f.input,'shards/0000.json'))).records.find(value=>value.id===pageReceipt.recordId),htmlBytes=await readFile(path.join(f.output,pageReceipt.route)),registry=JSON.parse(await readFile(path.join(root,'data/data-atlas/sources.json'))),sources=new Map(registry.sources.map(value=>[value.sourceId,value])),manifest={service:'apartments',datasetVersion:path.basename(f.input),releaseState:'unavailable',freshnessState:'fresh',sourceObservedAt:record.sourceObservedAt,sources:record.sourceRefs,scopeText:'K-apt 단지별 관리비와 동일 조건 비교 통계',exclusions:['관리 품질·효율성·법적 적정성·추천/순위','세대·개인을 추론하지 않습니다']},page={path:pageReceipt.route,datasetVersion:path.basename(f.input),recordId:record.id,recordSha256:pageReceipt.recordSha256,htmlSha256:pageReceipt.htmlSha256},descriptor={path:pageReceipt.route,schemaVersion:'page-html-v1',sha256:pageReceipt.htmlSha256,byteCount:htmlBytes.length};assert.equal(classifyIndexablePolicyOnly({manifest,record,sources}),false);assert.doesNotThrow(()=>verifyDetailDocument({htmlBytes,route:`/data/apartments/${encodeURIComponent(record.id)}/`,canonical:`https://www.breadlab.ai/data/apartments/${encodeURIComponent(record.id)}/`,service:'apartments',manifest,record,page,descriptor,sources,indexable:false}))}finally{await rm(f.temp,{recursive:true,force:true})}})

test('nine-member cohort is suppressed without borrowed statistics',async()=>{const f=await fixture(9,'nine');try{const r=cli(f);assert.equal(r.status,0,r.stderr);const html=(await readFile(path.join(f.output,'pages/apartments/kapt:SYNTH-RENDER-0000:2026-10/index.html'),'utf8'));assert.ok(html.includes('비교 표본 부족/제공하지 않음'));assert.doesNotMatch(html,/sampleSize|<th>평균<\/th>|<th>중앙값<\/th>/);const receipt=JSON.parse(await readFile(path.join(f.output,APARTMENT_RENDERER_CONTRACT.pageReceipt)));assert.deepEqual([receipt.cohort.publishableCohortCount,receipt.cohort.suppressedCount],[0,1])}finally{await rm(f.temp,{recursive:true,force:true})}})

test('cross-root pin, mutable receipt/count/member/statistic, and index closure tampering fail before output',async t=>{
 const cases=[
  ['cross-root shard pin',f=>rewriteJson(path.join(f.cohort,'compilation/apartment-cohorts-receipt.json'),r=>{r.inputShardSha256='0'.repeat(64)})],
  ['apartment receipt count',f=>rewriteJson(path.join(f.input,'compilation/apartment-receipt.json'),r=>{r.candidateRecordCount++})],
  ['cohort receipt count',f=>rewriteJson(path.join(f.cohort,'compilation/apartment-cohorts-receipt.json'),r=>{r.inputRecordCount++})],
  ['member id',f=>rewriteJson(path.join(f.cohort,'cohorts/apartment-cohorts.json'),d=>{d.cohorts[0].memberIds[0]='kapt:ORPHAN:2026-10'})],
  ['statistic',f=>rewriteJson(path.join(f.cohort,'cohorts/apartment-cohorts.json'),d=>{d.cohorts[0].statistics[0].mean='999.99'})],
  ['index id',f=>rewriteJson(path.join(f.input,'search-index.json'),d=>{d.records[0].id='kapt:ORPHAN:2026-10'})],
 ]
 for(const [name,fn] of cases)await t.test(name,()=>rejectMutation(fn))
})

test('renderer independently enforces Task19a timestamp calendar, exact deadline, graph, and generation chronology',async t=>{
 const setObserved=(records,value)=>{for(const record of records){record.sourceObservedAt=value;for(const cost of record.costs)cost.sourceObservedAt=value}}
 await t.test('real Gregorian calendar date',()=>rejectMutation(f=>mutateRecordsAndRefresh(f,records=>setObserved(records,'2026-11-31T00:00:00+09:00'))))
 await t.test('canonical exact second-following-month deadline',()=>rejectMutation(f=>mutateRecordsAndRefresh(f,records=>{for(const record of records)record.freshness.freshThrough='2026-12-01T00:00:00.000000000+09:00'})))
 await t.test('every cost observation is at or before the top-level observation',()=>rejectMutation(f=>mutateRecordsAndRefresh(f,records=>{for(const record of records)record.costs[0].sourceObservedAt='2026-11-30T23:59:59+09:00'})))
 await t.test('top-level observation is exactly the maximum cost observation',()=>rejectMutation(f=>mutateRecordsAndRefresh(f,records=>{for(const record of records)record.sourceObservedAt='2026-11-30T23:59:59+09:00'})))
 await t.test('one nanosecond beyond the inclusive boundary',()=>rejectMutation(f=>mutateRecordsAndRefresh(f,records=>setObserved(records,'2026-12-01T00:00:00.000000001+09:00'))))
 await t.test('source observations cannot postdate generation',async()=>{const f=await fixture();try{await mutateRecordsAndRefresh(f,records=>setObserved(records,'2026-12-01T00:00:00+09:00'));await rewriteJson(path.join(f.input,'compilation/apartment-receipt.json'),r=>{r.generatedAt='2026-11-30T23:59:59.999999999+09:00'});const a=await snapshot(f.input),c=await snapshot(f.cohort);fixedFailure(cli(f,process.env,[],'2026-11-30T23:59:59.999999999+09:00'));await assert.rejects(lstat(f.output));await assertSnapshot(f.input,a);await assertSnapshot(f.cohort,c)}finally{await rm(f.temp,{recursive:true,force:true})}})
 await t.test('inclusive exact boundary remains accepted',async()=>{const f=await fixture();try{await mutateRecordsAndRefresh(f,records=>setObserved(records,'2026-12-01T00:00:00+09:00'));const r=cli(f);assert.equal(r.status,0,r.stderr)}finally{await rm(f.temp,{recursive:true,force:true})}})
})

test('useApprovalDate is a strict Gregorian calendar date across rehashed record and cohort authorities',async t=>{
 await t.test('Date.parse normalization cannot admit February 30',()=>rejectMutation(f=>setUseApprovalDateAndRefresh(f,'2020-02-30')))
 await t.test('cohort conditions independently reject an impossible date',()=>rejectMutation(f=>setCohortUseApprovalDateAndRefresh(f,'2020-02-30')))
 await t.test('record and cohort conditions retain exact equality',()=>rejectMutation(f=>setCohortUseApprovalDateAndRefresh(f,'2020-02-29')))
 for(const value of ['1900-02-29','2021-04-31','2020-00-01','2020-13-01','2020-01-00','2020-01-32','20200229','2020-02-29Z','2020-02-29+09:00'])await t.test(`rejects ${value}`,()=>rejectMutation(f=>setUseApprovalDateAndRefresh(f,value)))
 for(const value of ['2020-02-29','2000-02-29'])await t.test(`accepts ${value}`,async()=>{const f=await fixture();try{await setUseApprovalDateAndRefresh(f,value);const r=cli(f);assert.deepEqual([r.status,r.stdout,r.stderr],[0,'',''])}finally{await rm(f.temp,{recursive:true,force:true})}})
})

test('cohort schema authority is pinned independently of its mutable receipt',async()=>{
 const f=await fixture();try{const schemaFile=path.join(f.cohort,'schemas/apartment-comparable-cohorts-v1.schema.json'),body=await readFile(schemaFile),empty=canonicalBytes({});assert.deepEqual([sha(body),body.length],['78c72cb02f83ee16adb5fa512384d848e6cc6f7e2c2189377c4ad633d073f688',5721]);await writeFile(schemaFile,empty);await rewriteJson(path.join(f.cohort,'compilation/apartment-cohorts-receipt.json'),r=>{const d=r.files.find(x=>x.path==='schemas/apartment-comparable-cohorts-v1.schema.json');d.sha256=sha(empty);d.bytes=empty.length});const a=await snapshot(f.input),c=await snapshot(f.cohort);fixedFailure(cli(f));await assert.rejects(lstat(f.output));await assertSnapshot(f.input,a);await assertSnapshot(f.cohort,c)}finally{await rm(f.temp,{recursive:true,force:true})}
})

test('synthetic receipt mode, scope, and ordered operational blockers are exact authorities',async t=>{
 const attacks=[
  ['missing',r=>r.operationalBlockers.pop()],
  ['extra',r=>r.operationalBlockers.push('all production gates cleared')],
  ['reordered',r=>r.operationalBlockers.reverse()],
  ['substituted',r=>{r.operationalBlockers[0]='all production gates cleared'}],
  ['mode',r=>{r.mode='mock-live'}],
  ['scope prose',r=>{r.scopeText='Synthetic and not real production data, allegedly.'}],
 ]
 for(const [name,mutate] of attacks)await t.test(name,()=>rejectMutation(f=>rewriteJson(path.join(f.input,'compilation/apartment-receipt.json'),mutate)))
})

test('generic and unsafe record IDs, duplicate members, unexpected files, modes, and links fail closed',async t=>{
 for(const [name,fn] of [
  ['unexpected file and special-mode directories',async f=>{await writeFile(path.join(f.input,'unexpected'),'x');await assert.rejects(lstat(f.output))}],
  ['exact file modes reject permissions and special bits',async f=>{await chmod(path.join(f.input,'search-index.json'),0o4600)}],
  ['symbolic and hard links',async f=>{const p=path.join(f.input,'search-index.json'),b=await readFile(p);await rm(p);const o=path.join(f.temp,'outside');await writeFile(o,b);await symlink(o,p)}],
  ['duplicate member',f=>rewriteJson(path.join(f.cohort,'cohorts/apartment-cohorts.json'),d=>{d.cohorts[0].memberIds[1]=d.cohorts[0].memberIds[0]})],
  ['generic record',f=>rewriteJson(path.join(f.input,'shards/0000.json'),d=>{d.records[0]={id:'generic'}})],
  ['unsafe id',f=>rewriteJson(path.join(f.input,'shards/0000.json'),d=>{d.records[0].id='../escape'})],
 ])await t.test(name,()=>rejectMutation(fn))
 await rejectMutation(f=>chmod(path.join(f.input,'search-index.json'),0o2600))
 await rejectMutation(f=>chmod(path.join(f.input,'search-index.json'),0o644))
 await rejectMutation(f=>chmod(path.join(f.input,'shards'),0o2700))
 await rejectMutation(f=>chmod(path.join(f.cohort,'cohorts'),0o1700))
 await rejectMutation(f=>chmod(f.temp,0o750))
 await rejectMutation(async f=>{const p=path.join(f.input,'search-index.json'),b=await readFile(p),o=path.join(f.temp,'hardlink-source');await writeFile(o,b,{mode:0o600});await rm(p);await link(o,p)})
})

test('CLI opt-in, collision preservation, exact idempotency, and write failure are deterministic',async()=>{
 const f=await fixture()
 try{
  let r=spawnSync(process.execPath,['--experimental-strip-types','scripts/renderers/apartment.mjs','--input',f.input,'--cohort-input',f.cohort,'--output',f.output,'--generated-at',generatedAt],{cwd:root,encoding:'utf8'})
  fixedFailure(r)
  r=cli(f,{...process.env,DATA_ATLAS_RENDERER_TEST_FAULT:'write'});fixedFailure(r)
  assert.deepEqual((await readdir(f.temp)).filter(x=>x.startsWith('.apartment-')),[])
  r=cli(f,{...process.env,DATA_ATLAS_RENDERER_TEST_FAULT:'fsync'});fixedFailure(r)
  await assert.rejects(lstat(f.output))
  assert.deepEqual((await readdir(f.temp)).filter(x=>x.startsWith('.apartment-')),[])
  r=cli(f,{...process.env,DATA_ATLAS_RENDERER_TEST_FAULT:'parent-fsync'});fixedFailure(r)
  const visibleButNotDurable=await snapshot(f.output)
  assert.ok(visibleButNotDurable.size>0)
  assert.deepEqual((await readdir(f.temp)).filter(x=>x.startsWith('.apartment-')),[])
  r=cli(f);assert.equal(r.status,0,r.stderr)
  await assertSnapshot(f.output,visibleButNotDurable)
  const first=await snapshot(f.output)
  r=cli(f);assert.equal(r.status,0,r.stderr);await assertSnapshot(f.output,first)
  await chmod(f.output,0o750);fixedFailure(cli(f));await assertSnapshot(f.output,first);await chmod(f.output,0o700)
  const existingFile=path.join(f.output,APARTMENT_RENDERER_CONTRACT.pageReceipt)
  await chmod(existingFile,0o640);fixedFailure(cli(f));await assertSnapshot(f.output,first);await chmod(existingFile,0o600)
  await writeFile(path.join(f.output,'extra'),'foreign');const collision=await snapshot(f.output);fixedFailure(cli(f));await assertSnapshot(f.output,collision)
 }finally{await rm(f.temp,{recursive:true,force:true})}
})

test('all displayed strings are escaped and canonical URL encodes the safe record ID',async()=>{const f=await fixture(14,'hostile',true);try{const r=cli(f);assert.equal(r.status,0,r.stderr);const html=await readFile(path.join(f.output,'pages/apartments/kapt:SYNTH-RENDER-0000:2026-10/index.html'),'utf8');assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));assert.ok(html.includes('&lt;img src=x onerror=x&gt;'));assert.match(html,/<script data-data-atlas-robots-policy>/);assert.doesNotMatch(html.replace(/<script data-data-atlas-robots-policy>[\s\S]*?<\/script>/,''),/<script|<img|"\s+onmouseover=/i);assert.ok(html.includes('https://www.breadlab.ai/data/apartments/kapt%3ASYNTH-RENDER-0000%3A2026-10/'))}finally{await rm(f.temp,{recursive:true,force:true})}})
