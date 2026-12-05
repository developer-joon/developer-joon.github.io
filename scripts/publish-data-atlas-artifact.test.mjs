#!/usr/bin/env node

import assert from 'node:assert/strict'
import { readFile, readdir, stat, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import test from 'node:test'
import { buildCandidate, canonical, createPublisherFixture, json, sha } from './fixtures/data-atlas-publisher/fixture.mjs'

const cli=path.join(import.meta.dirname,'publish-data-atlas-artifact.mjs')
const envBase={...process.env,DATA_ATLAS_NOW:'2026-12-05T02:03:04.000Z'}
function args(f,c,receipt=path.join(f.receipts,`${c.descriptor.datasetVersion}.json`)){return [cli,'--candidate',c.candidate,'--public-root',f.publicRoot,'--source-registry',f.registryPath,'--decision-set',c.decisionSetPath,'--receipt-out',receipt]}
function run(f,c,{env={},receipt}={}){return spawnSync(process.execPath,args(f,c,receipt),{encoding:'utf8',env:{...envBase,...env},timeout:15000})}
async function fixtureTest(fn){const f=await createPublisherFixture();try{await fn(f)}finally{await f.cleanup()}}
async function pointer(f){return JSON.parse(await readFile(path.join(f.serviceRoot,'active.json'),'utf8'))}
async function assertNoResidue(f){const names=await readdir(f.serviceRoot);assert.equal(names.some(name=>name.startsWith('.publish-')||name.endsWith('.lock')||name.startsWith('.stage-')),false,names.join(','))}

await test('installs a verified immutable version and commits active pointer last',async()=>fixtureTest(async f=>{
  const c=await buildCandidate(f,'synthetic-2026.1',null);const result=run(f,c);assert.equal(result.status,0,result.stderr)
  const active=await pointer(f);assert.equal(active.current.datasetVersion,'synthetic-2026.1');assert.equal(active.previous,null);assert.equal(active.current.manifestSha256,c.descriptor.manifestSha256)
  assert.deepEqual(await readFile(path.join(f.serviceRoot,'synthetic-2026.1/manifest.json')),await readFile(path.join(c.candidate,'manifest.json')))
  const receipt=JSON.parse(await readFile(path.join(f.receipts,'synthetic-2026.1.json'),'utf8'));assert.equal(receipt.schemaVersion,'publication-receipt-v1');assert.equal(receipt.status,'prepared');assert.equal(receipt.installedInventorySha256.length,64);assert.deepEqual(receipt.retainedDatasetVersions,['synthetic-2026.1'])
  await assertNoResidue(f)
}))

await test('advances current/previous and preserves at least the four recent immutable versions',async()=>fixtureTest(async f=>{
  let previous=null
  for(let index=1;index<=4;index++){const version=`synthetic-2026.${index}`;const c=await buildCandidate(f,version,previous);const result=run(f,c);assert.equal(result.status,0,result.stderr);previous=version}
  const active=await pointer(f);assert.equal(active.current.datasetVersion,'synthetic-2026.4');assert.equal(active.previous.datasetVersion,'synthetic-2026.3')
  const names=(await readdir(f.serviceRoot)).filter(name=>name.startsWith('synthetic-')).sort();assert.deepEqual(names,['synthetic-2026.1','synthetic-2026.2','synthetic-2026.3','synthetic-2026.4'])
  const receipt=JSON.parse(await readFile(path.join(f.receipts,'synthetic-2026.4.json'),'utf8'));assert.deepEqual(receipt.retainedDatasetVersions,names)
}))

await test('idempotent existing version is accepted only with exact complete bytes',async()=>fixtureTest(async f=>{
  const c=await buildCandidate(f,'synthetic-2026.1');assert.equal(run(f,c).status,0)
  const before=await readFile(path.join(f.serviceRoot,'active.json'));const retryReceipt=path.join(f.receipts,'retry.json');assert.equal(run(f,c,{receipt:retryReceipt}).status,0);assert.deepEqual(await readFile(path.join(f.serviceRoot,'active.json')),before)
  await writeFile(path.join(f.serviceRoot,'synthetic-2026.1/pages/a.html'),'changed')
  const result=run(f,c,{receipt:path.join(f.receipts,'changed.json')});assert.notEqual(result.status,0);assert.deepEqual(await readFile(path.join(f.serviceRoot,'active.json')),before);await assert.rejects(readFile(path.join(f.receipts,'changed.json')))
}))

await test('rejects symlinks, unapproved permissions, and a missing page receipt before public mutation',async()=>fixtureTest(async f=>{
  for(const kind of ['symlink','unapproved','page']){
    const version=`synthetic-${kind}`;const c=await buildCandidate(f,version)
    if(kind==='symlink'){const target=path.join(c.candidate,'pages/a.html');const real=`${target}.real`;await writeFile(real,await readFile(target));await writeFile(target,'');await (await import('node:fs/promises')).rm(target);await symlink(real,target)}
    if(kind==='unapproved'){const registry=structuredClone(f.registry);registry.sources[0].reviewSeal.permissions.redistribute=false;await writeFile(f.registryPath,json(registry))}
    if(kind==='page'){const manifest=JSON.parse(await readFile(path.join(c.candidate,'manifest.json')));manifest.pages=[];const content=json(manifest);await writeFile(path.join(c.candidate,'manifest.json'),content)}
    const result=run(f,c,{receipt:path.join(f.receipts,`${kind}.json`)});assert.notEqual(result.status,0,kind);assert.equal(result.stderr,'data-atlas-publisher: publication-failed\n');assert.deepEqual(await readdir(f.serviceRoot),[])
    if(kind==='unapproved')await writeFile(f.registryPath,json(f.registry))
  }
}))

await test('pointer commit fault preserves old pointer bytes, leaves an orphan immutable version, and never reports published receipt',async()=>fixtureTest(async f=>{
  const first=await buildCandidate(f,'synthetic-2026.1');assert.equal(run(f,first).status,0);const before=await readFile(path.join(f.serviceRoot,'active.json'))
  const second=await buildCandidate(f,'synthetic-2026.2','synthetic-2026.1');const result=run(f,second,{env:{DATA_ATLAS_FAULT:'pointer-rename'}});assert.notEqual(result.status,0);assert.deepEqual(await readFile(path.join(f.serviceRoot,'active.json')),before)
  assert.equal((await readFile(path.join(f.serviceRoot,'synthetic-2026.2/manifest.json'))).length>0,true)
  const receipt=JSON.parse(await readFile(path.join(f.receipts,'synthetic-2026.2.json'),'utf8'));assert.equal(receipt.status,'prepared');await assertNoResidue(f)
}))

await test('foreign lock is preserved and two cooperating publishers serialize without stale residue',async()=>fixtureTest(async f=>{
  const locked=await buildCandidate(f,'synthetic-locked');const lock=path.join(f.serviceRoot,'.publish.lock');await writeFile(lock,'foreign',{mode:0o600});const blocked=run(f,locked);assert.notEqual(blocked.status,0);assert.equal(await readFile(lock,'utf8'),'foreign');await (await import('node:fs/promises')).rm(lock)
  const candidate=await buildCandidate(f,'synthetic-concurrent');const outputs=[path.join(f.receipts,'one.json'),path.join(f.receipts,'two.json')]
  const children=outputs.map((receipt,index)=>spawn(process.execPath,args(f,candidate,receipt),{env:{...envBase,...(index===0?{DATA_ATLAS_HOLD_LOCK_MS:'150'}:{})},stdio:['ignore','pipe','pipe']}))
  const results=await Promise.all(children.map(child=>new Promise(resolve=>{let stderr='';child.stderr.on('data',chunk=>stderr+=chunk);child.on('close',status=>resolve({status,stderr}))})))
  assert.equal(results.filter(r=>r.status===0).length>=1,true,JSON.stringify(results));assert.equal((await pointer(f)).current.datasetVersion,'synthetic-concurrent');await assertNoResidue(f)
}))

await test('SIGTERM removes only the owned lock and an immediate retry can publish',async()=>fixtureTest(async f=>{
  const candidate=await buildCandidate(f,'synthetic-signal');const lock=path.join(f.serviceRoot,'.publish.lock');const receipt=path.join(f.receipts,'signal-interrupted.json')
  const child=spawn(process.execPath,args(f,candidate,receipt),{env:{...envBase,DATA_ATLAS_HOLD_LOCK_MS:'5000'},stdio:['ignore','ignore','pipe']})
  for(let attempt=0;attempt<100;attempt++){try{await stat(lock);break}catch{await new Promise(resolve=>setTimeout(resolve,20))}}
  await stat(lock);child.kill('SIGTERM');const exit=await new Promise(resolve=>child.on('close',(code,signal)=>resolve({code,signal})))
  assert.equal(exit.code===143||exit.signal==='SIGTERM',true,JSON.stringify(exit));await assert.rejects(stat(lock));await assert.rejects(readFile(receipt))
  const retry=run(f,candidate,{receipt:path.join(f.receipts,'signal-retry.json')});assert.equal(retry.status,0,retry.stderr);assert.equal((await pointer(f)).current.datasetVersion,'synthetic-signal');await assertNoResidue(f)
}))

await test('rejects malformed prior pointer and previous-version mismatch without changing pointer bytes',async()=>fixtureTest(async f=>{
  const activePath=path.join(f.serviceRoot,'active.json');await writeFile(activePath,'{"schemaVersion":"active-pointer-v1"}\n');const malformed=await readFile(activePath)
  const first=await buildCandidate(f,'synthetic-malformed');const rejected=run(f,first);assert.notEqual(rejected.status,0);assert.deepEqual(await readFile(activePath),malformed)
  await (await import('node:fs/promises')).rm(activePath);const valid=await buildCandidate(f,'synthetic-2026.1');assert.equal(run(f,valid).status,0);const before=await readFile(activePath)
  const mismatch=await buildCandidate(f,'synthetic-2026.2',null);const result=run(f,mismatch);assert.notEqual(result.status,0);assert.deepEqual(await readFile(activePath),before);await assert.rejects(readFile(path.join(f.receipts,'synthetic-2026.2.json')))
}))
