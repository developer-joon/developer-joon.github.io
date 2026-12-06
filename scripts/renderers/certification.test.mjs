#!/usr/bin/env node

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmod, cp, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import test from 'node:test'
import { canonicalJsonBytes } from '../verify-data-atlas-artifacts.mjs'
import { renderCertification, renderOfficialHref, resolveRepositoryHead, walkBoundedInventory } from './certification.mjs'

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
    '--source-registry', 'data/data-atlas/sources.json', '--source-registry-sha256', 'be9f002f1211984f9ca92345464446c13ff1cb3fbff00266128be19cb7bdc393',
    '--dataset-version', version, '--generated-at', generatedAt, '--output-parent', parent, '--accept-synthetic']
  const compiled = spawnSync('python3', args, { cwd: root, env: { ...process.env, TMPDIR: temp }, encoding: 'utf8' })
  assert.equal(compiled.status, 0, compiled.stderr)
  return { temp, input: path.join(parent, version), output: path.join(parent, `${version}-rendered`) }
}

function render(input, output, env = process.env) {
  return spawnSync(process.execPath, ['scripts/renderers/certification.mjs', '--input', input, '--output', output, '--generated-at', generatedAt], { cwd: root, env, encoding: 'utf8', timeout: 10_000 })
}
const fixedFailure = result => assert.deepEqual([result.status,result.stdout,result.stderr],[1,'','certification-renderer: rendering-failed\n'])
async function treeFiles(rootPath) { const out=[]; async function walk(rel=''){ for(const e of await readdir(path.join(rootPath,rel),{withFileTypes:true})){const n=rel?`${rel}/${e.name}`:e.name;if(e.isDirectory())await walk(n);else out.push(n)} } await walk(); return out.sort() }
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

async function assertNoWriteFailure(mutate) { const f=await fixture(); try{await mutate(f);const before=new Map((await treeFiles(f.input)).map(async()=>[]));const result=render(f.input,f.output);fixedFailure(result);await assert.rejects(lstat(f.output));await cleanResidue(path.dirname(f.output))}finally{await rm(f.temp,{recursive:true,force:true})} }

test('official URL is component-encoded then attribute-escaped',()=>{
  assert.equal(renderOfficialHref('https://example.go.kr/cert/T100?a="&b=x'), 'https://example.go.kr/cert/T100?a=%22%26b%3Dx')
})

test('renders exact pre-final tree, truthful content, and a bounded page receipt', async()=>{
  const f=await fixture(); try{
    const inputBefore=new Map();for(const p of await treeFiles(f.input))inputBefore.set(p,await readFile(path.join(f.input,p)))
    const result=render(f.input,f.output);assert.deepEqual([result.status,result.stdout,result.stderr],[0,'',''])
    const files=await treeFiles(f.output)
    assert.deepEqual(files,['compilation/certification-receipt.json','pages/certifications/T100/index.html','schemas/certification-v1.schema.json','search-index.json','shards/0000.json','verification/page-receipt.json'])
    for(const name of prohibited)assert.equal(files.includes(name),false,name)
    for(const [p,b] of inputBefore)assert.equal((await readFile(path.join(f.input,p))).equals(b),true,p)
    const htmlBytes=await readFile(path.join(f.output,'pages/certifications/T100/index.html')), html=htmlBytes.toString()
    for(const text of ['Synthetic Data Technician','technical','Synthetic IT','생성 시각','2026-12-07T00:00:00Z','자료 관찰 시각','신선도','필기','실기','면접','2026년 1회','접수 시작','시험 시작','결과 발표','20,000원','응시자 수','합격자 수','합격률','분모가 0','공식 출처','T100','국가전문자격','과정평가형','일학습병행','지원자 수가 아닌 응시자 수','합성 테스트 데이터'])assert.ok(html.includes(text),text)
    assert.ok(html.includes('https://example.go.kr/qualification/T100'))
    const receipt=JSON.parse(await readFile(path.join(f.output,'verification/page-receipt.json')))
    assert.deepEqual(Object.keys(receipt),['schemaVersion','service','datasetVersion','generatedAt','generatorVersion','generatorCommit','synthetic','inputs','pages','totals'])
    assert.equal(receipt.schemaVersion,'certification-page-receipt-v1');assert.equal(receipt.synthetic,true);assert.match(receipt.generatorCommit,/^[a-f0-9]{64}$/)
    assert.deepEqual(receipt.inputs.map(x=>x.path),['compilation/certification-receipt.json','schemas/certification-v1.schema.json','search-index.json','shards/0000.json'])
    assert.deepEqual(receipt.pages[0],{recordId:'T100',qualificationId:'T100',route:'pages/certifications/T100/index.html',recordSha256:sha(canonicalJsonBytes(JSON.parse(await readFile(path.join(f.input,'shards/0000.json'))).records[0])),htmlSha256:sha(htmlBytes),htmlBytes:htmlBytes.length})
    assert.deepEqual(receipt.totals,{inputFiles:4,records:1,pages:1,htmlBytes:htmlBytes.length,outputFiles:6})
  }finally{await rm(f.temp,{recursive:true,force:true})}
})

test('escapes text, encodes URL context, and distinguishes zero from unavailable values',async()=>{
  const f=await fixture();try{
    await rewriteCandidate(f,async(shard,index)=>{const r=shard.records[0];r.name='<script>alert(1)</script>';index.records[0].label=r.name;r.grade='" onmouseover="x';r.officialUrl='https://example.go.kr/cert/T100?a=%22%26b%3Dx';r.fees=[{...r.fees[0],amount:{status:'reported_zero',value:0,unit:'KRW',sourceRefs:r.fees[0].amount.sourceRefs}},{stage:'practical',amount:{status:'missing',value:null,unit:null,sourceRefs:[]},sourceRefs:r.fees[0].sourceRefs,sourceObservedAt:r.fees[0].sourceObservedAt},{stage:'interview',amount:{status:'withheld',value:null,unit:null,sourceRefs:[]},sourceRefs:r.fees[0].sourceRefs,sourceObservedAt:r.fees[0].sourceObservedAt}]})
    const result=render(f.input,f.output);assert.equal(result.status,0,result.stderr);const html=await readFile(path.join(f.output,'pages/certifications/T100/index.html'),'utf8')
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));assert.doesNotMatch(html,/<script| onmouseover="/i)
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
    await writeFile(path.join(f.output,'divergent'),'x');r=render(f.input,f.output);fixedFailure(r);assert.equal(await readFile(path.join(f.output,'divergent'),'utf8'),'x')
  }finally{await rm(f.temp,{recursive:true,force:true})}
  const f2=await fixture('interrupt');try{const child=spawn(process.execPath,['scripts/renderers/certification.mjs','--input',f2.input,'--output',f2.output,'--generated-at',generatedAt],{cwd:root,env:{...process.env,DATA_ATLAS_RENDERER_TEST_PAUSE:'1'}});await new Promise(r=>setTimeout(r,300));child.kill('SIGTERM');await new Promise(r=>child.once('exit',r));await assert.rejects(lstat(f2.output));await cleanResidue(path.dirname(f2.output))}finally{await rm(f2.temp,{recursive:true,force:true})}
})

test('shared bounded inventory and safe repository resolver remain available',async()=>{
  assert.match(resolveRepositoryHead(root),/^[a-f0-9]{40}$/);const t=await mkdtemp(path.join(os.tmpdir(),'cert-walk-'));try{await writeFile(path.join(t,'a'),'a');assert.deepEqual(walkBoundedInventory(t,{maxEntries:1,maxDepth:1,maxTotalBytes:1}),{files:['a'],directories:[],totalBytes:1,entries:1});assert.throws(()=>walkBoundedInventory(t,{maxEntries:0}),/rendering-failed/)}finally{await rm(t,{recursive:true,force:true})}
})
