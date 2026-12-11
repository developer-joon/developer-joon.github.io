#!/usr/bin/env node

import assert from 'node:assert/strict'
import { chmod, lstat, mkdir, readFile, readdir, readlink, rm, stat, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import test from 'node:test'
import { sourceDecisionSetSchema } from '../community-app/src/dataAtlas/contracts.ts'
import { validatePublicationAuthority } from './data-atlas-publication-authority.mjs'
import { buildCandidate, canonical, createPublisherFixture, json, sha } from './fixtures/data-atlas-publisher/fixture.mjs'

const cli=path.join(import.meta.dirname,'publish-data-atlas-artifact.mjs')
const verifierCli=path.join(import.meta.dirname,'verify-data-atlas-artifacts.mjs')
const envBase={...process.env,DATA_ATLAS_NOW:'2026-12-05T02:03:04.000Z'}
function args(f,c,receipt=path.join(f.receipts,`${c.descriptor.datasetVersion}.json`)){return [cli,'--candidate',c.candidate,'--public-root',f.publicRoot,'--source-registry',f.registryPath,'--decision-set',c.decisionSetPath,'--receipt-out',receipt]}
function run(f,c,{env={},receipt}={}){return spawnSync(process.execPath,args(f,c,receipt),{encoding:'utf8',env:{...envBase,...env},timeout:15000})}
async function fixtureTest(fn){const f=await createPublisherFixture();try{await fn(f)}finally{await f.cleanup()}}
async function pointer(f){return JSON.parse(await readFile(path.join(f.serviceRoot,'active.json'),'utf8'))}
async function assertNoResidue(f){const names=await readdir(f.serviceRoot);assert.equal(names.some(name=>name.startsWith('.publish-')||name.endsWith('.lock')||name.startsWith('.stage-')),false,names.join(','))}
async function repinDecision(f,c,mutate){const value=JSON.parse(await readFile(f.decisionPath));mutate(value);const bytes=json(value);await writeFile(f.decisionPath,bytes,{mode:0o600});const pin=sha(bytes);const set=JSON.parse(await readFile(c.decisionSetPath));set.entries[0].decisionSha256=pin;const setBytes=canonical(set);await writeFile(c.decisionSetPath,setBytes);const candidate=JSON.parse(await readFile(c.candidatePath));candidate.sourceDecisionSetSha256=sha(setBytes);await writeFile(c.candidatePath,json(candidate));const registry=JSON.parse(await readFile(f.registryPath));registry.sources[0].reviewSeal.decisionSha256=pin;registry.sources[0].reviewSeal.permissions=value.permissions;await writeFile(f.registryPath,json(registry))}
async function repinDecisionSet(c,mutate){const before=await readFile(c.decisionSetPath),value=JSON.parse(before);mutate(value);assert.equal(sourceDecisionSetSchema.safeParse(value).success,true);const bytes=canonical(value);assert.notEqual(sha(bytes),sha(before));await writeFile(c.decisionSetPath,bytes);const candidate=JSON.parse(await readFile(c.candidatePath));candidate.sourceDecisionSetSha256=sha(bytes);await writeFile(c.candidatePath,json(candidate));assert.equal(candidate.sourceDecisionSetSha256,sha(await readFile(c.decisionSetPath)));return candidate}
async function authorityError(f,c,candidate=null){candidate??=JSON.parse(await readFile(c.candidatePath));try{validatePublicationAuthority({candidate,decisionSetPath:c.decisionSetPath,sourceRegistryPath:f.registryPath});assert.fail('authority mutation was accepted')}catch(error){return error}}
async function repinInstalledManifest(f,version,previousDatasetVersion){
  const root=path.join(f.serviceRoot,version),manifestPath=path.join(root,'manifest.json'),receiptPath=path.join(root,'verification/receipt.json'),candidatePath=path.join(root,'verification/candidate-v1.json')
  const manifest=JSON.parse(await readFile(manifestPath));manifest.previousDatasetVersion=previousDatasetVersion;const manifestBytes=json(manifest);await writeFile(manifestPath,manifestBytes)
  const receipt=JSON.parse(await readFile(receiptPath));receipt.manifestSha256=sha(manifestBytes);const receiptBytes=json(receipt);await writeFile(receiptPath,receiptBytes)
  const candidate=JSON.parse(await readFile(candidatePath));candidate.manifestSha256=sha(manifestBytes);candidate.verifierReceiptSha256=sha(receiptBytes);candidate.files.find(file=>file.path==='manifest.json').sha256=sha(manifestBytes);candidate.files.find(file=>file.path==='verification/receipt.json').sha256=sha(receiptBytes);await writeFile(candidatePath,json(candidate))
  return sha(manifestBytes)
}
function verifyService(f,c){return spawnSync(process.execPath,[verifierCli,'--service-root',f.serviceRoot,'--decision-set',c.decisionSetPath,'--source-registry',f.registryPath],{encoding:'utf8'})}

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

await test('rejects a candidate with an extra empty directory before publication',async()=>fixtureTest(async f=>{
  const c=await buildCandidate(f,'synthetic-extra-directory');await mkdir(path.join(c.candidate,'unclaimed-empty'))
  const result=run(f,c);assert.notEqual(result.status,0);assert.deepEqual(await readdir(f.serviceRoot),[]);await assert.rejects(readFile(path.join(f.receipts,'synthetic-extra-directory.json')))
}))

await test('verifies the complete prior current structure before starting a transition',async()=>{
  const cases=['html','data','receipt','candidate','extra-file','missing-file','extra-directory','pointer-url']
  for(const kind of cases)await fixtureTest(async f=>{
    const first=await buildCandidate(f,'synthetic-2026.1');assert.equal(run(f,first).status,0,kind)
    const activePath=path.join(f.serviceRoot,'active.json'),prior=path.join(f.serviceRoot,'synthetic-2026.1')
    if(kind==='html')await writeFile(path.join(prior,'pages/a.html'),'changed')
    else if(kind==='data')await writeFile(path.join(prior,'shards/a.json'),'{}\n')
    else if(kind==='receipt')await writeFile(path.join(prior,'verification/receipt.json'),'{}\n')
    else if(kind==='candidate')await writeFile(path.join(prior,'verification/candidate-v1.json'),'{}\n')
    else if(kind==='extra-file')await writeFile(path.join(prior,'extra'),'extra')
    else if(kind==='missing-file')await rm(path.join(prior,'pages/a.html'))
    else if(kind==='extra-directory')await mkdir(path.join(prior,'unclaimed-empty'))
    else{const active=JSON.parse(await readFile(activePath));active.current.manifestUrl='/wrong';await writeFile(activePath,json(active))}
    const before=await readFile(activePath),second=await buildCandidate(f,'synthetic-2026.2','synthetic-2026.1'),receipt=path.join(f.receipts,`prior-${kind}.json`),result=run(f,second,{receipt})
    assert.notEqual(result.status,0,kind);assert.deepEqual(await readFile(activePath),before,kind)
    await assert.rejects(stat(path.join(f.serviceRoot,'synthetic-2026.2')),undefined,kind);await assert.rejects(readFile(receipt),undefined,kind);await assertNoResidue(f)
  })
})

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

await test('exact retry reuses a prepared receipt and commits without depending on the wall clock',async()=>fixtureTest(async f=>{
  const first=await buildCandidate(f,'synthetic-2026.1');assert.equal(run(f,first).status,0)
  const second=await buildCandidate(f,'synthetic-2026.2','synthetic-2026.1');const receipt=path.join(f.receipts,'retry-prepared.json')
  const before=await readFile(path.join(f.serviceRoot,'active.json'))
  const failed=run(f,second,{receipt,env:{DATA_ATLAS_FAULT:'pointer-rename',DATA_ATLAS_NOW:'2026-12-05T02:03:04Z'}})
  assert.notEqual(failed.status,0);assert.deepEqual(await readFile(path.join(f.serviceRoot,'active.json')),before)
  const receiptBefore=await readFile(receipt)
  const retried=run(f,second,{receipt,env:{DATA_ATLAS_NOW:'2027-01-01T00:00:00Z'}})
  assert.equal(retried.status,0,retried.stderr);assert.deepEqual(await readFile(receipt),receiptBefore)
  assert.equal((await pointer(f)).current.datasetVersion,'synthetic-2026.2')
}))

await test('retains the exact safe candidate projection and service verifier checks current authority plus previous structure',async()=>fixtureTest(async f=>{
  const first=await buildCandidate(f,'synthetic-2026.1');assert.equal(run(f,first).status,0)
  assert.deepEqual(await readFile(path.join(f.serviceRoot,'synthetic-2026.1/verification/candidate-v1.json')),await readFile(first.candidatePath))
  const firstVerify=spawnSync(process.execPath,[verifierCli,'--service-root',f.serviceRoot,'--decision-set',first.decisionSetPath,'--source-registry',f.registryPath],{encoding:'utf8'})
  assert.equal(firstVerify.status,0,firstVerify.stderr);assert.equal(JSON.parse(firstVerify.stdout).previous,null)
  const second=await buildCandidate(f,'synthetic-2026.2','synthetic-2026.1');assert.equal(run(f,second).status,0)
  const verify=spawnSync(process.execPath,[verifierCli,'--service-root',f.serviceRoot,'--decision-set',second.decisionSetPath,'--source-registry',f.registryPath],{encoding:'utf8'})
  assert.equal(verify.status,0,verify.stderr)
  const result=JSON.parse(verify.stdout);assert.equal(result.current.datasetVersion,'synthetic-2026.2');assert.equal(result.previous.datasetVersion,'synthetic-2026.1')
  const installedFiles=(await readdir(f.serviceRoot,{recursive:true,withFileTypes:true})).filter(entry=>entry.isFile()).map(entry=>path.join(entry.parentPath,entry.name))
  const publicText=(await Promise.all(installedFiles.map(file=>readFile(file,'utf8')))).join('\n')
  assert.equal(publicText.includes(f.custody),false);assert.equal(publicText.includes('source-review-decision-v1'),false)
}))

await test('service verifier binds active previous exactly to the current manifest lineage',async()=>fixtureTest(async f=>{
  const versions=[];let previous=null
  for(let index=1;index<=3;index++){const candidate=await buildCandidate(f,`synthetic-2026.${index}`,previous);assert.equal(run(f,candidate).status,0);versions.push(candidate);previous=candidate.descriptor.datasetVersion}
  const activePath=path.join(f.serviceRoot,'active.json'),active=await pointer(f)
  const firstManifest=await readFile(path.join(f.serviceRoot,'synthetic-2026.1/manifest.json'))
  active.previous={datasetVersion:'synthetic-2026.1',manifestUrl:'/data-artifacts/certifications/synthetic-2026.1/manifest.json',manifestSha256:sha(firstManifest)}
  await writeFile(activePath,json(active))
  const forgedPrevious=verifyService(f,versions[2]);assert.notEqual(forgedPrevious.status,0);assert.match(forgedPrevious.stderr,/active previous lineage mismatch/)

  active.previous={datasetVersion:'synthetic-2026.2',manifestUrl:'/data-artifacts/certifications/synthetic-2026.2/manifest.json',manifestSha256:sha(await readFile(path.join(f.serviceRoot,'synthetic-2026.2/manifest.json')))}
  active.current.manifestSha256=await repinInstalledManifest(f,'synthetic-2026.3','synthetic-2026.1');await writeFile(activePath,json(active))
  const forgedManifest=verifyService(f,versions[2]);assert.notEqual(forgedManifest.status,0);assert.match(forgedManifest.stderr,/active previous lineage mismatch/)
}))

await test('service verifier rejects both null/non-null lineage directions and accepts exact bindings',async()=>fixtureTest(async f=>{
  const first=await buildCandidate(f,'synthetic-2026.1',null);assert.equal(run(f,first).status,0);assert.equal(verifyService(f,first).status,0,'null/null must pass')
  const second=await buildCandidate(f,'synthetic-2026.2','synthetic-2026.1');assert.equal(run(f,second).status,0);assert.equal(verifyService(f,second).status,0,'exact match must pass')
  const activePath=path.join(f.serviceRoot,'active.json'),active=await pointer(f)
  active.previous=null;await writeFile(activePath,json(active));const missingPrevious=verifyService(f,second);assert.notEqual(missingPrevious.status,0);assert.match(missingPrevious.stderr,/active previous lineage mismatch/)
  active.previous={datasetVersion:'synthetic-2026.1',manifestUrl:'/data-artifacts/certifications/synthetic-2026.1/manifest.json',manifestSha256:sha(await readFile(path.join(f.serviceRoot,'synthetic-2026.1/manifest.json')))}
  active.current.manifestSha256=await repinInstalledManifest(f,'synthetic-2026.2',null);await writeFile(activePath,json(active));const unexpectedPrevious=verifyService(f,second);assert.notEqual(unexpectedPrevious.status,0);assert.match(unexpectedPrevious.stderr,/active previous lineage mismatch/)
}))

await test('publisher rejects forged prior lineage before version or receipt writes and preserves pointer bytes',async()=>fixtureTest(async f=>{
  let previous=null,last
  for(let index=1;index<=3;index++){last=await buildCandidate(f,`synthetic-2026.${index}`,previous);assert.equal(run(f,last).status,0);previous=last.descriptor.datasetVersion}
  const activePath=path.join(f.serviceRoot,'active.json'),active=await pointer(f),firstManifest=await readFile(path.join(f.serviceRoot,'synthetic-2026.1/manifest.json'))
  active.previous={datasetVersion:'synthetic-2026.1',manifestUrl:'/data-artifacts/certifications/synthetic-2026.1/manifest.json',manifestSha256:sha(firstManifest)};await writeFile(activePath,json(active));const before=await readFile(activePath)
  const fourth=await buildCandidate(f,'synthetic-2026.4','synthetic-2026.3'),receipt=path.join(f.receipts,'forged-prior.json'),result=run(f,fourth,{receipt})
  assert.notEqual(result.status,0);assert.deepEqual(await readFile(activePath),before);await assert.rejects(stat(path.join(f.serviceRoot,'synthetic-2026.4')));await assert.rejects(readFile(receipt));await assertNoResidue(f)
}))

await test('service verification fails closed on retained authority, pointer, prior payload, exact directories, raw decision, and registry mutations',async()=>{
  for(const kind of ['candidate-digest','pointer-url','previous-payload','current-empty-directory','previous-empty-directory','raw-decision','registry-status'])await fixtureTest(async f=>{
    const first=await buildCandidate(f,'synthetic-2026.1');assert.equal(run(f,first).status,0)
    const second=await buildCandidate(f,'synthetic-2026.2','synthetic-2026.1');assert.equal(run(f,second).status,0)
    if(kind==='candidate-digest'){
      const file=path.join(f.serviceRoot,'synthetic-2026.2/verification/candidate-v1.json'),value=JSON.parse(await readFile(file));value.sourceDecisionSetSha256='e'.repeat(64);await writeFile(file,json(value))
    }else if(kind==='pointer-url'){
      const file=path.join(f.serviceRoot,'active.json'),value=JSON.parse(await readFile(file));value.current.manifestUrl='/wrong';await writeFile(file,json(value))
    }else if(kind==='previous-payload')await writeFile(path.join(f.serviceRoot,'synthetic-2026.1/pages/a.html'),'changed')
    else if(kind==='current-empty-directory')await mkdir(path.join(f.serviceRoot,'synthetic-2026.2/unclaimed-empty'))
    else if(kind==='previous-empty-directory')await mkdir(path.join(f.serviceRoot,'synthetic-2026.1/unclaimed-empty'))
    else if(kind==='raw-decision')await writeFile(f.decisionPath,Buffer.from('{}\n'),{mode:0o600})
    else{const registry=JSON.parse(await readFile(f.registryPath));registry.sources[0].status='blocked';await writeFile(f.registryPath,json(registry))}
    const verify=spawnSync(process.execPath,[verifierCli,'--service-root',f.serviceRoot,'--decision-set',second.decisionSetPath,'--source-registry',f.registryPath],{encoding:'utf8'})
    assert.notEqual(verify.status,0,kind);assert.equal(verify.stdout,'');assert.match(verify.stderr,/^Data Atlas artifact verification failed: /)
  })
})

await test('fixed publication authority mutation matrix rejects candidate, decision-set, raw decision, and registry drift before pointer commit',async()=>{
  const cases=['candidate-source','decision-blocked','decision-retired','registry-missing','registry-status','registry-seal','registry-permission']
  for(const kind of cases)await fixtureTest(async f=>{
    const first=await buildCandidate(f,'synthetic-2026.1');assert.equal(run(f,first).status,0)
    const candidate=await buildCandidate(f,`synthetic-${kind}`,'synthetic-2026.1'),activePath=path.join(f.serviceRoot,'active.json'),before=await readFile(activePath)
    if(kind==='candidate-source'){const value=JSON.parse(await readFile(candidate.candidatePath));value.sources=['other-source'];await writeFile(candidate.candidatePath,json(value))}
    else if(kind==='decision-blocked'||kind==='decision-retired')await repinDecision(f,candidate,value=>{value.status=kind.slice(9)})
    else if(kind==='registry-missing'){const value=JSON.parse(await readFile(f.registryPath));value.sources=[];await writeFile(f.registryPath,json(value))}
    else if(kind==='registry-status'){const value=JSON.parse(await readFile(f.registryPath));value.sources[0].status='blocked';await writeFile(f.registryPath,json(value))}
    else if(kind==='registry-seal'){const value=JSON.parse(await readFile(f.registryPath));value.sources[0].reviewSeal.decisionSha256='e'.repeat(64);await writeFile(f.registryPath,json(value))}
    else await repinDecision(f,candidate,value=>{value.permissions.normalize=false})
    const receipt=path.join(f.receipts,`${kind}.json`),result=run(f,candidate,{receipt});assert.notEqual(result.status,0,kind);assert.deepEqual(await readFile(activePath),before,kind);await assert.rejects(readFile(receipt));await assertNoResidue(f)
  })
})

await test('valid coherently repinned decision-set source mutations reach exact source-set equality guard',async()=>{
  for(const kind of ['missing','extra','duplicate'])await fixtureTest(async f=>{
    const c=await buildCandidate(f,`synthetic-source-set-${kind}`)
    let candidate
    if(kind==='missing'){
      candidate=await repinDecisionSet(c,value=>value.entries.push({...value.entries[0],sourceId:'z-source'}))
      candidate.sources.push('z-source');await writeFile(c.candidatePath,json(candidate))
      candidate=await repinDecisionSet(c,value=>value.entries.pop())
    }else candidate=await repinDecisionSet(c,value=>value.entries.push(kind==='extra'?{sourceId:'z-source',decisionPath:path.join(f.custody,'z-source.json'),decisionSha256:'d'.repeat(64)}:{...value.entries[0],sourceId:'z-source'}))
    const error=await authorityError(f,c,candidate)
    assert.equal(error.category,'source-set-equality',`${kind}: ${error.stack}`)
    const result=run(f,c,{receipt:path.join(f.receipts,`${kind}.json`)})
    assert.notEqual(result.status,0,kind);assert.equal(result.stderr,'data-atlas-publisher: publication-failed\n',kind)
  })
})

await test('valid registry seal projection mutations reach full projection equality guard with raw pins fixed',async()=>{
  const cases=[
    ['requestSha256',seal=>seal.requestSha256='d'.repeat(64)],
    ['snapshotSha256',seal=>seal.snapshotSha256='d'.repeat(64)],
    ['reviewerActor',seal=>seal.reviewerActor='other-reviewer'],
    ['decidedAt',seal=>seal.decidedAt='2026-12-05T00:00:01Z'],
    ['reviewRuleVersion',seal=>seal.reviewRuleVersion='synthetic-v2'],
    ['permissions.quote',seal=>seal.permissions.quote=!seal.permissions.quote],
    ['permissions.summarize',seal=>seal.permissions.summarize=!seal.permissions.summarize],
    ['terms.bodySha256',seal=>seal.terms.bodySha256='d'.repeat(64)],
    ['attribution',seal=>seal.attribution='Other attribution'],
    ['notes',seal=>seal.notes='projection drift'],
  ]
  for(const [name,mutate] of cases)await fixtureTest(async f=>{
    const c=await buildCandidate(f,`synthetic-seal-${name.replaceAll('.','-')}`)
    const decisionBefore=await readFile(f.decisionPath),setBefore=await readFile(c.decisionSetPath),set=JSON.parse(setBefore)
    const registry=JSON.parse(await readFile(f.registryPath));mutate(registry.sources[0].reviewSeal);await writeFile(f.registryPath,json(registry))
    assert.deepEqual(await readFile(f.decisionPath),decisionBefore,name);assert.deepEqual(await readFile(c.decisionSetPath),setBefore,name)
    assert.equal(registry.sources[0].status,'approved',name);assert.equal(registry.sources[0].reviewSeal.decisionSha256,set.entries[0].decisionSha256,name)
    assert.equal(registry.sources[0].reviewSeal.permissions.normalize,true,name);assert.equal(registry.sources[0].reviewSeal.permissions.redistribute,true,name)
    const error=await authorityError(f,c)
    assert.equal(error.category,'seal-projection-equality',`${name}: ${error.stack}`)
    const result=run(f,c,{receipt:path.join(f.receipts,`${name}.json`)})
    assert.notEqual(result.status,0,name);assert.equal(result.stderr,'data-atlas-publisher: publication-failed\n',name)
  })
})

await test('fixed transaction fault matrix preserves the pointer before commit and makes prepared/orphan states retryable',async()=>{
  const preCommit=['copy','short-write','zero-write','file-fsync','directory-fsync','install','receipt-write','receipt-fsync','receipt-link','receipt-directory-fsync','pointer-write','pointer-fsync','pointer-rename']
  for(const fault of preCommit)await fixtureTest(async f=>{
    const first=await buildCandidate(f,'synthetic-2026.1');assert.equal(run(f,first).status,0,fault)
    const second=await buildCandidate(f,'synthetic-2026.2','synthetic-2026.1');const receipt=path.join(f.receipts,`${fault}.json`);const before=await readFile(path.join(f.serviceRoot,'active.json'))
    const failed=run(f,second,{receipt,env:{DATA_ATLAS_FAULT:fault}});assert.notEqual(failed.status,0,fault);assert.deepEqual(await readFile(path.join(f.serviceRoot,'active.json')),before,fault)
    try{assert.equal(JSON.parse(await readFile(receipt,'utf8')).status,'prepared',fault)}catch(error){if(error.code!=='ENOENT')throw error}
    const retry=run(f,second,{receipt});assert.equal(retry.status,0,`${fault}: ${retry.stderr}`);assert.equal((await pointer(f)).current.datasetVersion,'synthetic-2026.2');await assertNoResidue(f)
  })
  await fixtureTest(async f=>{
    const candidate=await buildCandidate(f,'synthetic-postcommit');const result=run(f,candidate,{env:{DATA_ATLAS_FAULT:'pointer-parent-fsync'}})
    assert.equal(result.status,0,result.stderr);assert.equal((await pointer(f)).current.datasetVersion,'synthetic-postcommit')
  })
})

await test('foreign or authority-mismatched prepared receipts remain byte-identical and cannot commit',async()=>fixtureTest(async f=>{
  const first=await buildCandidate(f,'synthetic-2026.1');assert.equal(run(f,first).status,0)
  const second=await buildCandidate(f,'synthetic-2026.2','synthetic-2026.1');const activePath=path.join(f.serviceRoot,'active.json');const before=await readFile(activePath)
  const foreignPath=path.join(f.receipts,'foreign.json'),foreign=Buffer.from('{"status":"prepared","foreign":true}\n');await writeFile(foreignPath,foreign);await chmod(foreignPath,0o600)
  assert.notEqual(run(f,second,{receipt:foreignPath}).status,0);assert.deepEqual(await readFile(foreignPath),foreign);assert.deepEqual(await readFile(activePath),before)
  const preparedPath=path.join(f.receipts,'authority-retry.json');assert.notEqual(run(f,second,{receipt:preparedPath,env:{DATA_ATLAS_FAULT:'pointer-rename'}}).status,0);const prepared=await readFile(preparedPath)
  const registry=JSON.parse(await readFile(f.registryPath));registry.sources[0].provider='Changed Provider';await writeFile(f.registryPath,json(registry))
  assert.notEqual(run(f,second,{receipt:preparedPath}).status,0);assert.deepEqual(await readFile(preparedPath),prepared);assert.deepEqual(await readFile(activePath),before)
}))

await test('foreign lock is preserved and a verified owned lock makes contention deterministic',async()=>fixtureTest(async f=>{
  const locked=await buildCandidate(f,'synthetic-locked');const lock=path.join(f.serviceRoot,'.publish.lock');await writeFile(lock,'foreign',{mode:0o600});const blocked=run(f,locked);assert.notEqual(blocked.status,0);assert.equal(await readFile(lock,'utf8'),'foreign');await rm(lock)
  const candidate=await buildCandidate(f,'synthetic-concurrent'),one=path.join(f.receipts,'one.json'),two=path.join(f.receipts,'two.json')
  const a=spawn(process.execPath,args(f,candidate,one),{env:{...envBase,DATA_ATLAS_HOLD_LOCK_MS:'5000'},stdio:['ignore','pipe','pipe']});let aStderr='';a.stderr.on('data',chunk=>aStderr+=chunk)
  const aDone=new Promise(resolve=>a.once('close',(code,signal)=>resolve({code,signal})));let failure=null
  try{
    let lockStat
    for(let attempt=0;attempt<250;attempt++){try{lockStat=await lstat(lock);break}catch{await new Promise(resolve=>setTimeout(resolve,20))}}
    assert.equal(lockStat?.isFile(),true,'publisher A did not expose a regular lock')
    if(process.platform==='linux'){
      const descriptors=await readdir(`/proc/${a.pid}/fd`);let owned=false
      for(const descriptor of descriptors){try{const target=await readlink(`/proc/${a.pid}/fd/${descriptor}`);if(target===lock){const fdStat=await stat(`/proc/${a.pid}/fd/${descriptor}`);owned=fdStat.dev===lockStat.dev&&fdStat.ino===lockStat.ino;break}}catch{}}
      assert.equal(owned,true,'lock inode is not owned by publisher A')
    }
    const lockBytes=await readFile(lock),lockInode=lockStat.ino
    const b=run(f,candidate,{receipt:two});assert.notEqual(b.status,0);assert.equal(b.stderr,'data-atlas-publisher: publication-failed\n');assert.deepEqual(await readFile(lock),lockBytes);assert.equal((await lstat(lock)).ino,lockInode);await assert.rejects(readFile(two))
  }catch(error){failure=error}finally{if(failure&&a.exitCode===null)a.kill('SIGTERM')}
  const aExit=await aDone;if(failure)throw failure
  assert.deepEqual(aExit,{code:0,signal:null},aStderr)
  const active=await pointer(f);assert.equal(active.current.datasetVersion,'synthetic-concurrent');assert.equal(active.previous,null);assert.equal((await readFile(one)).length>0,true);await assert.rejects(readFile(two));assert.deepEqual(await readdir(f.receipts),['one.json']);await assertNoResidue(f)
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
