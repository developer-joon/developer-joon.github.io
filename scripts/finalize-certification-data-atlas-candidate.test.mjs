#!/usr/bin/env node

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmod, cp, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { watch } from 'node:fs'
import test from 'node:test'
import { canonicalJsonBytes, verifyDataAtlasArtifact, verifyDataAtlasService } from './verify-data-atlas-artifacts.mjs'
import { validatePublicationAuthority } from './data-atlas-publication-authority.mjs'
import { validateCertificationProjection } from './certification-verification-projection.mjs'
import { assertCertificationPublicContent } from './certification-public-content-policy.mjs'
import { decision } from './fixtures/data-atlas-publisher/fixture.mjs'

const repo=path.resolve(import.meta.dirname,'..')
const cli=path.join(import.meta.dirname,'finalize-certification-data-atlas-candidate.mjs')
const decisionCli=path.join(import.meta.dirname,'data-atlas-decision-set.mjs')
const publishCli=path.join(import.meta.dirname,'publish-data-atlas-artifact.mjs')
const sources=['hrdkorea-ntq-exam-fees','hrdkorea-ntq-exam-schedules','hrdkorea-ntq-qualification-metadata','hrdkorea-ntq-qualification-statistics']
const sha=b=>createHash('sha256').update(b).digest('hex')
const canon=v=>Buffer.concat([canonicalJsonBytes(v),Buffer.from('\n')])
const run=(argv,env={})=>spawnSync(argv[0],argv.slice(1),{cwd:repo,encoding:'utf8',env:{...process.env,...env},timeout:60_000})

async function fixture(){
  const root=await mkdtemp(path.join(os.tmpdir(),'certification-finalizer-'));await chmod(root,0o700)
  const custody=path.join(root,'custody'),decisionsDir=path.join(root,'decision-sets'),compiledParent=path.join(root,'compiled'),renderedParent=path.join(root,'rendered'),finalParent=path.join(root,'final'),publicRoot=path.join(root,'public'),serviceRoot=path.join(publicRoot,'certifications'),receipts=path.join(root,'receipts')
  for(const d of [custody,decisionsDir,compiledParent,renderedParent,finalParent,publicRoot,serviceRoot,receipts])await mkdir(d,{recursive:true,mode:0o700})
  const registry={schemaVersion:'source-registry-v1',sources:[]},entries=[]
  for(const sourceId of sources){const value=decision(sourceId),bytes=Buffer.from(`${JSON.stringify(value)}\n`),decisionPath=path.join(custody,`${sourceId}.json`);await writeFile(decisionPath,bytes,{mode:0o600});const pin=sha(bytes);entries.push(`${sourceId}=${decisionPath}:${pin}`);registry.sources.push({sourceId,service:'certifications',officialDatasetId:`synthetic-${sourceId}`,provider:'Synthetic HRDKorea Fixture',canonicalDocumentUrl:`https://synthetic.example.com/${sourceId}`,endpoints:[{url:`https://synthetic.example.com/api/${sourceId}`,credentialEnv:null,maxRequestsPerMinute:60,maxPageSize:100}],collection:{pagination:'page',closure:'total-count',retryableStatuses:[429,500]},license:{type:'synthetic',termsUrl:'https://synthetic.example.com/terms',attribution:'Synthetic fixture only',rawRetentionDays:0,correctionUrl:null},status:'approved',reviewSeal:{requestPath:`data/data-atlas/source-reviews/${sourceId}.request.json`,requestSha256:value.requestSha256,snapshotSha256:value.snapshotSha256,decisionSha256:pin,reviewerActor:value.reviewerActor,decidedAt:value.decidedAt,reviewRuleVersion:value.reviewRuleVersion,permissions:value.permissions,terms:value.terms,attribution:value.attribution,notes:value.notes}})}
  registry.sources.sort((a,b)=>a.sourceId<b.sourceId?-1:1)
  const registryPath=path.join(root,'registry.json');await writeFile(registryPath,Buffer.from(`${JSON.stringify(registry)}\n`),{mode:0o600})
  const decisionSet=path.join(decisionsDir,'certifications.json'),args=[process.execPath,decisionCli,'--service','certifications'];for(const entry of entries)args.push('--entry',entry);args.push('--output',decisionSet)
  const built=run(args,{DATA_ATLAS_NOW:'2026-12-07T00:00:00Z'});assert.equal(built.status,0,built.stderr)
  return{root,custody,decisionSet,registryPath,compiledParent,renderedParent,finalParent,publicRoot,serviceRoot,receipts,async cleanup(){await rm(root,{recursive:true,force:true})}}
}

async function prepare(f,version,previous='none'){
  const generatedAt='2026-12-07T00:00:00Z'
  const compile=run(['python3','scripts/data_atlas/certifications.py','--fixture','scripts/fixtures/data-atlas/certifications/synthetic-certifications.json','--source-registry','data/data-atlas/sources.json','--source-registry-sha256','0aaafccf26041c2dfd32e3a57afaf20919d05302420556c59802553ce36fe208','--dataset-version',version,'--generated-at',generatedAt,'--output-parent',f.compiledParent,'--accept-synthetic'],{TMPDIR:f.root});assert.equal(compile.status,0,compile.stderr)
  const rendered=path.join(f.renderedParent,`${version}-rendered`),render=run([process.execPath,'scripts/renderers/certification.mjs','--input',path.join(f.compiledParent,version),'--output',rendered,'--generated-at',generatedAt,'--accept-synthetic-input']);assert.equal(render.status,0,render.stderr)
  const outputParent=path.join(f.finalParent,`${version}-package`);await mkdir(outputParent,{mode:0o700})
  const output=path.join(outputParent,version),argv=[process.execPath,cli,'--rendered',rendered,'--decision-set',f.decisionSet,'--source-registry',f.registryPath,'--output',output,'--previous-dataset-version',previous]
  return{version,rendered,outputParent,output,candidatePath:path.join(outputParent,'candidate-v1.json'),argv}
}

async function build(f,version,previous='none'){
  const prepared=await prepare(f,version,previous),result=run(prepared.argv);assert.deepEqual([result.status,result.stdout,result.stderr],[0,'',''])
  const {output,candidatePath}=prepared
  await verifyDataAtlasArtifact(output,{candidatePath,sourceDecisionSetPath:f.decisionSet,sourceRegistryPath:f.registryPath})
  return{version,output,candidatePath}
}

async function files(root){const out=[];async function walk(rel=''){for(const e of await readdir(path.join(root,rel),{withFileTypes:true})){const p=rel?`${rel}/${e.name}`:e.name;if(e.isDirectory())await walk(p);else out.push(p)}}await walk();return out.sort()}

function runAsync(argv,env={}){
  const child=spawn(argv[0],argv.slice(1),{cwd:repo,env:{...process.env,...env},stdio:['ignore','pipe','pipe']});let stdout='',stderr='';child.stdout.on('data',b=>{stdout+=b});child.stderr.on('data',b=>{stderr+=b})
  const result=new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',(status,signal)=>resolve({status,signal,stdout,stderr}))})
  return{child,result}
}

async function waitForFinalStage(parent,count=1){
  const deadline=Date.now()+10_000
  for(;;){const found=(await readdir(parent)).filter(name=>name.startsWith('.certification-final-'));if(found.length>=count)return found;if(Date.now()>=deadline)throw Error('finalizer stage readiness timeout');await new Promise(resolve=>setTimeout(resolve,2))}
}

async function waitForPath(target){
  const deadline=Date.now()+10_000
  for(;;){try{return await lstat(target)}catch(error){if(error.code!=='ENOENT')throw error}if(Date.now()>=deadline)throw Error(`path readiness timeout: ${target}`);await new Promise(resolve=>setTimeout(resolve,2))}
}

async function assertNoFinalizerResidue(parent){
  assert.deepEqual((await readdir(parent)).filter(name=>name.startsWith('.certification-final-')||name.startsWith('.certification-descriptor-')),[])
}

async function waitForBoundary(running,readyPath){
  try{return await lstat(readyPath)}catch(error){if(error.code!=='ENOENT')throw error}
  return await new Promise((resolve,reject)=>{
    const watcher=watch(path.dirname(readyPath),async(_event,filename)=>{if(filename!==path.basename(readyPath))return;try{const stat=await lstat(readyPath);watcher.close();resolve(stat)}catch(error){if(error.code!=='ENOENT'){watcher.close();reject(error)}}})
    running.result.then(result=>{watcher.close();reject(Error(`finalizer exited before boundary readiness: ${JSON.stringify(result)}`))},error=>{watcher.close();reject(error)})
  })
}

async function waitForStopped(child){
  for(;;){const stat=await readFile(`/proc/${child.pid}/stat`,'utf8'),state=stat.slice(stat.lastIndexOf(') ')+2).charAt(0);if(state==='T'||state==='t')return;await new Promise(resolve=>setImmediate(resolve))}
}

async function runAtBoundary(prepared,boundary,mutate){
  const readyPath=path.join(path.dirname(prepared.outputParent),`.boundary-${boundary}-${Math.random().toString(16).slice(2)}`)
  const running=runAsync(prepared.argv,{DATA_ATLAS_CERTIFICATION_FINALIZER_BOUNDARY:boundary,DATA_ATLAS_CERTIFICATION_FINALIZER_BOUNDARY_READY:readyPath})
  await waitForBoundary(running,readyPath);await waitForStopped(running.child);await mutate();running.child.kill('SIGCONT');const result=await running.result;await rm(readyPath,{force:true});return result
}

async function snapshotPair(prepared){
  const paths=[prepared.candidatePath,prepared.output]
  async function walk(root){for(const entry of await readdir(root,{withFileTypes:true})){const target=path.join(root,entry.name);paths.push(target);if(entry.isDirectory())await walk(target)}}
  await walk(prepared.output);const entries=[]
  for(const target of paths){const stat=await lstat(target);entries.push([target,stat.dev,stat.ino,stat.mode,stat.isFile()?await readFile(target):null])}
  return entries
}

async function assertPairUnchanged(before){
  for(const [target,dev,ino,mode,bytes] of before){const after=await lstat(target);assert.deepEqual([after.dev,after.ino,after.mode],[dev,ino,mode],target);if(bytes)assert.equal((await readFile(target)).equals(bytes),true,target)}
}

async function snapshotRelativeTree(root){
  const out=[]
  async function walk(relative=''){
    const target=relative?path.join(root,...relative.split('/')):root,stat=await lstat(target)
    out.push([relative,stat.dev,stat.ino,stat.mode,stat.isFile()?sha(await readFile(target)):null])
    if(stat.isDirectory())for(const entry of (await readdir(target)).sort())await walk(relative?`${relative}/${entry}`:entry)
  }
  await walk();return out
}

async function replaceOutputParent(prepared,f,kind){
  const moved=`${prepared.outputParent}-moved`,replacementTarget=path.join(f.root,`replacement-target-${kind}`),sentinel=Buffer.from(`replacement-${kind}\n`),sentinelName='sentinel'
  await rename(prepared.outputParent,moved);await mkdir(replacementTarget,{mode:0o700});await writeFile(path.join(replacementTarget,sentinelName),sentinel,{mode:0o600})
  if(kind==='directory')await rename(replacementTarget,prepared.outputParent);else await symlink(replacementTarget,prepared.outputParent)
  const replacementStat=await lstat(prepared.outputParent),resolvedTarget=kind==='directory'?prepared.outputParent:replacementTarget,sentinelPath=path.join(resolvedTarget,sentinelName),targetStat=await lstat(resolvedTarget),sentinelStat=await lstat(sentinelPath)
  return{moved,replacementTarget,resolvedTarget,sentinelPath,sentinel,replacementStat,targetStat,sentinelStat,async assertUnchanged(){
    const replacementAfter=await lstat(prepared.outputParent),targetAfter=await lstat(resolvedTarget),sentinelAfter=await lstat(sentinelPath)
    assert.deepEqual([replacementAfter.dev,replacementAfter.ino,replacementAfter.mode],[replacementStat.dev,replacementStat.ino,replacementStat.mode])
    assert.deepEqual([targetAfter.dev,targetAfter.ino,targetAfter.mode],[targetStat.dev,targetStat.ino,targetStat.mode])
    assert.deepEqual([sentinelAfter.dev,sentinelAfter.ino,sentinelAfter.mode],[sentinelStat.dev,sentinelStat.ino,sentinelStat.mode]);assert.equal((await readFile(sentinelPath)).equals(sentinel),true)
  },async restore(){await rm(prepared.outputParent,{recursive:true,force:true});await rename(moved,prepared.outputParent)}}
}

async function coherentlyMutateCandidate(f,c,mutate){
  const parent=path.join(f.root,`mutation-${Math.random().toString(16).slice(2)}`),output=path.join(parent,c.version);await mkdir(parent,{mode:0o700});await cp(c.output,output,{recursive:true});const candidatePath=path.join(parent,'candidate-v1.json');await cp(c.candidatePath,candidatePath)
  const projectionPath=path.join(output,'verification/certification.json'),projection=JSON.parse(await readFile(projectionPath)),manifestPath=path.join(output,'manifest.json'),manifest=JSON.parse(await readFile(manifestPath));await mutate({projection,manifest,output})
  let projectionBytes=null;try{await lstat(projectionPath);projectionBytes=canon(projection);await writeFile(projectionPath,projectionBytes)}catch(error){if(error.code!=='ENOENT')throw error}
  if(projectionBytes){const pin=manifest.files.find(x=>x.path==='verification/certification.json');pin.sha256=sha(projectionBytes);pin.byteCount=projectionBytes.length}else manifest.files=manifest.files.filter(x=>x.path!=='verification/certification.json')
  const manifestBytes=canon(manifest);await writeFile(manifestPath,manifestBytes)
  const receiptPath=path.join(output,'verification/receipt.json'),receipt=JSON.parse(await readFile(receiptPath));receipt.manifestSha256=sha(manifestBytes);receipt.totals.files=manifest.files.length;receipt.totals.bytes=manifest.files.reduce((n,x)=>n+x.byteCount,0);const receiptBytes=canon(receipt);await writeFile(receiptPath,receiptBytes)
  const descriptor=JSON.parse(await readFile(candidatePath));descriptor.manifestSha256=sha(manifestBytes);descriptor.verifierReceiptSha256=sha(receiptBytes);descriptor.files=descriptor.files.filter(x=>x.path!=='verification/certification.json');if(projectionBytes)descriptor.files.push({path:'verification/certification.json',sha256:sha(projectionBytes)});descriptor.files.find(x=>x.path==='manifest.json').sha256=sha(manifestBytes);descriptor.files.find(x=>x.path==='verification/receipt.json').sha256=sha(receiptBytes);descriptor.files.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);await writeFile(candidatePath,canon(descriptor))
  return{...c,output,candidatePath}
}

async function mutatePublicSurface(f,c,target,mutate){
  const parent=path.join(f.root,`surface-${Math.random().toString(16).slice(2)}`),output=path.join(parent,c.version);await mkdir(parent,{mode:0o700});await cp(c.output,output,{recursive:true});const candidatePath=path.join(parent,'candidate-v1.json');await cp(c.candidatePath,candidatePath)
  const paths=await files(output),bytes=new Map(await Promise.all(paths.map(async relative=>[relative,await readFile(path.join(output,relative))])))
  const docs={candidate:JSON.parse(await readFile(candidatePath)),manifest:JSON.parse(bytes.get('manifest.json')),receipt:JSON.parse(bytes.get('verification/receipt.json')),projection:JSON.parse(bytes.get('verification/certification.json')),schema:JSON.parse(bytes.get('schemas/certification-v1.schema.json')),index:JSON.parse(bytes.get('search-index.json')),shard:JSON.parse(bytes.get('shards/0000.json')),html:bytes.get('pages/certifications/T100/index.html').toString('utf8')}
  await mutate(docs)
  const targetPath={schema:'schemas/certification-v1.schema.json',index:'search-index.json',shard:'shards/0000.json',html:'pages/certifications/T100/index.html'}[target]
  if(targetPath){const content=target==='html'?Buffer.from(docs.html):canon(docs[target]);bytes.set(targetPath,content);await writeFile(path.join(output,targetPath),content);const projectionPin=docs.projection.publicInventory.find(pin=>pin.path===targetPath);projectionPin.sha256=sha(content);projectionPin.byteCount=content.length}
  const projectionBytes=canon(docs.projection);bytes.set('verification/certification.json',projectionBytes);await writeFile(path.join(output,'verification/certification.json'),projectionBytes)
  for(const [relative,content] of bytes){const pin=docs.manifest.files.find(file=>file.path===relative);if(pin){pin.sha256=sha(content);pin.byteCount=content.length}}
  const manifestBytes=canon(docs.manifest);bytes.set('manifest.json',manifestBytes);await writeFile(path.join(output,'manifest.json'),manifestBytes)
  docs.receipt.manifestSha256=sha(manifestBytes);docs.receipt.totals.bytes=docs.manifest.files.reduce((sum,file)=>sum+file.byteCount,0);const receiptBytes=canon(docs.receipt);bytes.set('verification/receipt.json',receiptBytes);await writeFile(path.join(output,'verification/receipt.json'),receiptBytes)
  docs.candidate.manifestSha256=sha(manifestBytes);docs.candidate.verifierReceiptSha256=sha(receiptBytes);for(const pin of docs.candidate.files)pin.sha256=sha(bytes.get(pin.path));await writeFile(candidatePath,canon(docs.candidate))
  return{...c,output,candidatePath}
}

await test('descriptor commit race preserves a foreign marker and rolls back the owned artifact',async()=>{const f=await fixture();try{
  const prepared=await prepare(f,'2026-12-23'),running=runAsync(prepared.argv);await waitForFinalStage(prepared.outputParent)
  const foreign=Buffer.from('foreign-candidate-descriptor\n');await writeFile(prepared.candidatePath,foreign,{flag:'wx',mode:0o600});const before=await lstat(prepared.candidatePath)
  const result=await running.result,after=await lstat(prepared.candidatePath);let artifactAbsent=false;try{await lstat(prepared.output)}catch(error){if(error.code!=='ENOENT')throw error;artifactAbsent=true}
  assert.deepEqual([result.status,result.signal,result.stdout,result.stderr,after.dev===before.dev&&after.ino===before.ino,(await readFile(prepared.candidatePath)).equals(foreign),artifactAbsent],[1,null,'','certification-finalizer: finalization-failed\n',true,true,true])
  await assertNoFinalizerResidue(prepared.outputParent)
  await rm(prepared.candidatePath);const retry=run(prepared.argv);assert.deepEqual([retry.status,retry.stdout,retry.stderr],[0,'','']);await verifyDataAtlasArtifact(prepared.output,{candidatePath:prepared.candidatePath,sourceDecisionSetPath:f.decisionSet,sourceRegistryPath:f.registryPath});assert.equal(JSON.parse(await readFile(path.join(prepared.output,'manifest.json'))).releaseState,'unavailable')
}finally{await f.cleanup()}})

await test('descriptor commit collisions preserve file, directory, and symlink destinations exactly',async t=>{
  for(const kind of ['empty-directory','nonempty-directory','file','symlink'])await t.test(kind,async()=>{const f=await fixture();try{
    const prepared=await prepare(f,`2026-12-${kind==='empty-directory'?'24':kind==='nonempty-directory'?'25':kind==='file'?'26':'27'}`),running=runAsync(prepared.argv);await waitForFinalStage(prepared.outputParent)
    const marker=Buffer.from(`foreign-descriptor-${kind}`),linkTarget=path.join(prepared.outputParent,`descriptor-target-${kind}`)
    if(kind.endsWith('directory')){await mkdir(prepared.candidatePath,{mode:0o711});if(kind==='nonempty-directory')await writeFile(path.join(prepared.candidatePath,'marker'),marker)}
    else if(kind==='file')await writeFile(prepared.candidatePath,marker,{mode:0o600})
    else{await writeFile(linkTarget,marker,{mode:0o600});await symlink(linkTarget,prepared.candidatePath)}
    const before=await lstat(prepared.candidatePath),result=await running.result,after=await lstat(prepared.candidatePath)
    assert.deepEqual([result.status,result.signal,result.stdout,result.stderr],[1,null,'','certification-finalizer: finalization-failed\n']);assert.deepEqual([after.dev,after.ino],[before.dev,before.ino])
    if(kind==='empty-directory')assert.deepEqual(await readdir(prepared.candidatePath),[])
    else if(kind==='nonempty-directory')assert.equal((await readFile(path.join(prepared.candidatePath,'marker'))).equals(marker),true)
    else if(kind==='file')assert.equal((await readFile(prepared.candidatePath)).equals(marker),true)
    else assert.equal((await readFile(linkTarget)).equals(marker),true)
    await assert.rejects(lstat(prepared.output));await assertNoFinalizerResidue(prepared.outputParent)
  }finally{await f.cleanup()}})
})

await test('descriptor helper accepts only the exact certification descriptor temp contract',async()=>{const parent=await mkdtemp(path.join(os.tmpdir(),'certification-descriptor-helper-'));await chmod(parent,0o700);try{
  const helper=path.join(import.meta.dirname,'renderers/rename_noreplace.py'),token='a'.repeat(32),source=path.join(parent,`.certification-descriptor-${token}`),destination=path.join(parent,'candidate-v1.json'),bytes=Buffer.from('descriptor')
  await writeFile(source,bytes,{mode:0o600});let result=spawnSync('/usr/bin/python3',[helper,source,destination],{encoding:'utf8'});assert.deepEqual([result.status,result.stdout,result.stderr],[0,'','']);assert.equal((await readFile(destination)).equals(bytes),true)
  const near=path.join(parent,`.certification-descriptor-${'b'.repeat(31)}x`);await writeFile(near,bytes);result=spawnSync('/usr/bin/python3',[helper,near,path.join(parent,'other.json')],{encoding:'utf8'});assert.deepEqual([result.status,result.stdout,result.stderr],[12,'','']);assert.equal((await readFile(near)).equals(bytes),true)
}finally{await rm(parent,{recursive:true,force:true})}})

await test('descriptor commit fault rolls back the exact artifact and immediate retry succeeds',async()=>{const f=await fixture();try{
  const prepared=await prepare(f,'2026-12-28'),failed=run(prepared.argv,{DATA_ATLAS_CERTIFICATION_FINALIZER_FAULT:'descriptor-commit'});assert.deepEqual([failed.status,failed.stdout,failed.stderr],[1,'','certification-finalizer: finalization-failed\n']);await assert.rejects(lstat(prepared.output));await assert.rejects(lstat(prepared.candidatePath));await assertNoFinalizerResidue(prepared.outputParent)
  const retry=run(prepared.argv);assert.deepEqual([retry.status,retry.stdout,retry.stderr],[0,'','']);await verifyDataAtlasArtifact(prepared.output,{candidatePath:prepared.candidatePath,sourceDecisionSetPath:f.decisionSet,sourceRegistryPath:f.registryPath})
}finally{await f.cleanup()}})

await test('descriptor parent fsync failure is indeterminate and exact retry converges without rewriting',async()=>{const f=await fixture();try{
  const prepared=await prepare(f,'2027-01-01'),failed=run(prepared.argv,{DATA_ATLAS_CERTIFICATION_FINALIZER_FAULT:'descriptor-parent-fsync'});assert.deepEqual([failed.status,failed.stdout,failed.stderr],[1,'','certification-finalizer: finalization-failed\n'])
  await verifyDataAtlasArtifact(prepared.output,{candidatePath:prepared.candidatePath,sourceDecisionSetPath:f.decisionSet,sourceRegistryPath:f.registryPath});await assertNoFinalizerResidue(prepared.outputParent)
  const before=await snapshotPair(prepared),failedAgain=run(prepared.argv,{DATA_ATLAS_CERTIFICATION_FINALIZER_FAULT:'descriptor-parent-fsync'});assert.deepEqual([failedAgain.status,failedAgain.stdout,failedAgain.stderr],[1,'','certification-finalizer: finalization-failed\n']);await assertPairUnchanged(before)
  const retry=run(prepared.argv);assert.deepEqual([retry.status,retry.stdout,retry.stderr],[0,'','']);await assertPairUnchanged(before);await verifyDataAtlasArtifact(prepared.output,{candidatePath:prepared.candidatePath,sourceDecisionSetPath:f.decisionSet,sourceRegistryPath:f.registryPath});await assertNoFinalizerResidue(prepared.outputParent)
}finally{await f.cleanup()}})

await test('read-back-only failure after durable descriptor fsync retains committed success',async()=>{const f=await fixture();try{
  const prepared=await prepare(f,'2027-01-02'),result=run(prepared.argv,{DATA_ATLAS_CERTIFICATION_FINALIZER_FAULT:'post-durable-readback'});assert.deepEqual([result.status,result.stdout,result.stderr],[0,'','']);await verifyDataAtlasArtifact(prepared.output,{candidatePath:prepared.candidatePath,sourceDecisionSetPath:f.decisionSet,sourceRegistryPath:f.registryPath});await assertNoFinalizerResidue(prepared.outputParent)
}finally{await f.cleanup()}})

await test('exact-pair resume rejects and preserves mismatches, partial pairs, and foreign modes or types',async t=>{
  await t.test('descriptor generated-at mismatch',async()=>{const f=await fixture();try{const prepared=await prepare(f,'2027-01-03');assert.equal(run(prepared.argv).status,0);const descriptor=JSON.parse(await readFile(prepared.candidatePath));descriptor.generatedAt='2026-12-08T00:00:00Z';await writeFile(prepared.candidatePath,canon(descriptor));const before=await snapshotPair(prepared),result=run(prepared.argv);assert.equal(result.status,1);await assertPairUnchanged(before);await assertNoFinalizerResidue(prepared.outputParent)}finally{await f.cleanup()}})
  await t.test('artifact mismatch',async()=>{const f=await fixture();try{const prepared=await prepare(f,'2027-01-04');assert.equal(run(prepared.argv).status,0);await writeFile(path.join(prepared.output,'manifest.json'),Buffer.from('{}\n'));const before=await snapshotPair(prepared),result=run(prepared.argv);assert.equal(result.status,1);await assertPairUnchanged(before);await assertNoFinalizerResidue(prepared.outputParent)}finally{await f.cleanup()}})
  await t.test('external authority mismatch',async()=>{const f=await fixture();try{const prepared=await prepare(f,'2027-01-05');assert.equal(run(prepared.argv).status,0);const registry=JSON.parse(await readFile(f.registryPath));registry.sources[0].provider='foreign authority';await writeFile(f.registryPath,Buffer.from(`${JSON.stringify(registry)}\n`));const before=await snapshotPair(prepared),result=run(prepared.argv);assert.equal(result.status,1);await assertPairUnchanged(before);await assertNoFinalizerResidue(prepared.outputParent)}finally{await f.cleanup()}})
  await t.test('artifact only',async()=>{const f=await fixture();try{const prepared=await prepare(f,'2027-01-06');assert.equal(run(prepared.argv).status,0);await rm(prepared.candidatePath);const before=await files(prepared.output),result=run(prepared.argv);assert.equal(result.status,1);assert.deepEqual(await files(prepared.output),before);await assertNoFinalizerResidue(prepared.outputParent)}finally{await f.cleanup()}})
  await t.test('descriptor only',async()=>{const f=await fixture();try{const prepared=await prepare(f,'2027-01-07');assert.equal(run(prepared.argv).status,0);const descriptor=await readFile(prepared.candidatePath),stat=await lstat(prepared.candidatePath);await rm(prepared.output,{recursive:true});const result=run(prepared.argv),after=await lstat(prepared.candidatePath);assert.equal(result.status,1);assert.deepEqual([after.dev,after.ino],[stat.dev,stat.ino]);assert.equal((await readFile(prepared.candidatePath)).equals(descriptor),true);await assertNoFinalizerResidue(prepared.outputParent)}finally{await f.cleanup()}})
  await t.test('foreign mode',async()=>{const f=await fixture();try{const prepared=await prepare(f,'2027-01-08');assert.equal(run(prepared.argv).status,0);await chmod(path.join(prepared.output,'manifest.json'),0o644);const before=await snapshotPair(prepared),result=run(prepared.argv);assert.equal(result.status,1);await assertPairUnchanged(before);await assertNoFinalizerResidue(prepared.outputParent)}finally{await f.cleanup()}})
  await t.test('special output type',async()=>{const f=await fixture();try{const prepared=await prepare(f,'2027-01-09');assert.equal(run(prepared.argv).status,0);await rm(prepared.output,{recursive:true});assert.equal(spawnSync('mkfifo',[prepared.output]).status,0);const before=await lstat(prepared.output),result=run(prepared.argv),after=await lstat(prepared.output);assert.equal(result.status,1);assert.equal(after.isFIFO(),true);assert.deepEqual([after.dev,after.ino],[before.dev,before.ino]);await assertNoFinalizerResidue(prepared.outputParent)}finally{await f.cleanup()}})
})

await test('exact-pair resume requires exact canonical modes including special bits',async t=>{
  const specialBits=[0o4000,0o2000,0o1000]
  const targets=[
    ['descriptor',prepared=>prepared.candidatePath,0o600],
    ['artifact root',prepared=>prepared.output,0o700],
    ['schemas directory',prepared=>path.join(prepared.output,'schemas'),0o700],
    ['shards directory',prepared=>path.join(prepared.output,'shards'),0o700],
    ['verification directory',prepared=>path.join(prepared.output,'verification'),0o700],
    ['pages directory',prepared=>path.join(prepared.output,'pages'),0o700],
    ['nested certifications directory',prepared=>path.join(prepared.output,'pages/certifications'),0o700],
    ['nested record directory',prepared=>path.join(prepared.output,'pages/certifications/T100'),0o700],
    ['manifest',prepared=>path.join(prepared.output,'manifest.json'),0o600],
    ['verification projection',prepared=>path.join(prepared.output,'verification/certification.json'),0o600],
    ['verification receipt',prepared=>path.join(prepared.output,'verification/receipt.json'),0o600],
    ['schema',prepared=>path.join(prepared.output,'schemas/certification-v1.schema.json'),0o600],
    ['search index',prepared=>path.join(prepared.output,'search-index.json'),0o600],
    ['shard',prepared=>path.join(prepared.output,'shards/0000.json'),0o600],
    ['page',prepared=>path.join(prepared.output,'pages/certifications/T100/index.html'),0o600],
  ]
  for(const specialBit of specialBits)await t.test(`rejects ${specialBit.toString(8)} on every canonical class`,async t=>{const f=await fixture();try{
    const prepared=await prepare(f,`2027-02-${specialBit===0o4000?'01':specialBit===0o2000?'02':'03'}`);assert.equal(run(prepared.argv).status,0)
    for(const [name,resolveTarget,expectedMode] of targets)await t.test(name,async()=>{
      const target=resolveTarget(prepared);await chmod(target,expectedMode|specialBit)
      try{const before=await snapshotPair(prepared),result=run(prepared.argv)
        assert.deepEqual([result.status,result.stdout,result.stderr],[1,'','certification-finalizer: finalization-failed\n'],`${name} ${specialBit.toString(8)}`)
        await assertPairUnchanged(before);await assertNoFinalizerResidue(prepared.outputParent)
      }finally{await chmod(target,expectedMode)}
    })
    const before=await snapshotPair(prepared),retry=run(prepared.argv);assert.deepEqual([retry.status,retry.stdout,retry.stderr],[0,'','']);await assertPairUnchanged(before)
  }finally{await f.cleanup()}})
})

await test('pre-existing output parent must be current-owned exact 0700 before any finalizer residue',async t=>{
  const modes=[0o700,0o2700,0o4700,0o1700,0o7700,0o500,0o750,0o755]
  for(const [index,mode] of modes.entries())await t.test(mode.toString(8),async()=>{const f=await fixture();let prepared;try{
    prepared=await prepare(f,`2027-03-${String(index+1).padStart(2,'0')}`);await chmod(prepared.outputParent,mode)
    const parentBefore=await lstat(prepared.outputParent),result=run(prepared.argv),parentAfter=await lstat(prepared.outputParent)
    assert.deepEqual([parentAfter.dev,parentAfter.ino,parentAfter.uid,parentAfter.mode&0o7777],[parentBefore.dev,parentBefore.ino,parentBefore.uid,mode])
    if(mode!==0o700){
      assert.deepEqual([result.status,result.stdout,result.stderr],[1,'','certification-finalizer: finalization-failed\n'])
      assert.deepEqual(await readdir(prepared.outputParent),[]);await assert.rejects(lstat(prepared.output));await assert.rejects(lstat(prepared.candidatePath));await assertNoFinalizerResidue(prepared.outputParent)
      return
    }
    assert.deepEqual([result.status,result.stdout,result.stderr],[0,'',''])
    const before=await snapshotPair(prepared);for(const [target,,,createdMode,bytes] of before)assert.equal(createdMode&0o7777,bytes===null?0o700:0o600,target)
    const retry=run(prepared.argv);assert.deepEqual([retry.status,retry.stdout,retry.stderr],[0,'','']);await assertPairUnchanged(before);await assertNoFinalizerResidue(prepared.outputParent)
  }finally{await chmod(prepared?.outputParent??f.finalParent,0o700).catch(()=>{});await f.cleanup()}})
})

await test('output parent identity and exact mode are revalidated at every transaction boundary',async t=>{
  const cases=[
    ['before-stage-create','pre'],['before-descriptor-temp-create','pre'],['before-artifact-commit','pre'],['before-descriptor-commit','pre'],
    ['after-descriptor-marker','indeterminate'],['after-parent-fsync','indeterminate'],['before-success-return','indeterminate'],
  ]
  for(const [index,[boundary,outcome]] of cases.entries())await t.test(boundary,async()=>{const f=await fixture();let prepared;try{
    prepared=await prepare(f,`2027-04-${String(index+1).padStart(2,'0')}`);const result=await runAtBoundary(prepared,boundary,()=>chmod(prepared.outputParent,0o755))
    assert.deepEqual([result.status,result.signal,result.stdout,result.stderr],[1,null,'','certification-finalizer: finalization-failed\n']);assert.equal((await lstat(prepared.outputParent)).mode&0o7777,0o755)
    if(outcome==='pre'){await assert.rejects(lstat(prepared.output));await assert.rejects(lstat(prepared.candidatePath))}
    else await verifyDataAtlasArtifact(prepared.output,{candidatePath:prepared.candidatePath,sourceDecisionSetPath:f.decisionSet,sourceRegistryPath:f.registryPath})
    await assertNoFinalizerResidue(prepared.outputParent);await chmod(prepared.outputParent,0o700)
    const before=outcome==='indeterminate'?await snapshotPair(prepared):null,retry=run(prepared.argv);assert.deepEqual([retry.status,retry.stdout,retry.stderr],[0,'','']);if(before)await assertPairUnchanged(before)
  }finally{await chmod(prepared?.outputParent??f.finalParent,0o700).catch(()=>{});await f.cleanup()}})
})

await test('output parent special-bit mutation is rejected before artifact publication without normalization',async()=>{const f=await fixture();let prepared;try{
  prepared=await prepare(f,'2027-04-08');const result=await runAtBoundary(prepared,'before-artifact-commit',()=>chmod(prepared.outputParent,0o2700))
  assert.deepEqual([result.status,result.signal,result.stdout,result.stderr],[1,null,'','certification-finalizer: finalization-failed\n']);assert.equal((await lstat(prepared.outputParent)).mode&0o7777,0o2700);await assert.rejects(lstat(prepared.output));await assert.rejects(lstat(prepared.candidatePath));await assertNoFinalizerResidue(prepared.outputParent)
  await chmod(prepared.outputParent,0o700);assert.equal(run(prepared.argv).status,0)
}finally{await chmod(prepared?.outputParent??f.finalParent,0o700).catch(()=>{});await f.cleanup()}})

await test('output parent pathname replacement with a symlink is rejected before stage creation',async()=>{const f=await fixture();let prepared,moved;try{
  prepared=await prepare(f,'2027-04-09');moved=`${prepared.outputParent}-moved`;const replacement=path.join(f.root,'replacement');await mkdir(replacement,{mode:0o700})
  const result=await runAtBoundary(prepared,'before-stage-create',async()=>{await rename(prepared.outputParent,moved);await symlink(replacement,prepared.outputParent)})
  assert.deepEqual([result.status,result.signal,result.stdout,result.stderr],[1,null,'','certification-finalizer: finalization-failed\n']);assert.equal((await lstat(prepared.outputParent)).isSymbolicLink(),true);assert.deepEqual(await readdir(moved),[]);assert.deepEqual(await readdir(replacement),[])
  await rm(prepared.outputParent);await rename(moved,prepared.outputParent);moved=null;assert.equal(run(prepared.argv).status,0)
}finally{if(moved){await rm(prepared.outputParent,{force:true});await rename(moved,prepared.outputParent).catch(()=>{})}await f.cleanup()}})

await test('pathname replacement cleanup and rollback stay anchored to the retained output parent',async t=>{
  const cases=[
    ['before-stage-create','empty'],['before-descriptor-temp-create','empty'],['before-artifact-commit','empty'],['before-descriptor-commit','empty'],
    ['after-descriptor-marker','pair'],['after-parent-fsync','pair'],['before-success-return','pair'],
  ]
  let ordinal=0
  for(const kind of ['directory','symlink'])for(const [boundary,outcome] of cases)await t.test(`${kind} ${boundary}`,async()=>{const f=await fixture();let replacement;try{
    const prepared=await prepare(f,`2027-05-${String(++ordinal).padStart(2,'0')}`)
    const result=await runAtBoundary(prepared,boundary,async()=>{replacement=await replaceOutputParent(prepared,f,kind)})
    assert.deepEqual([result.status,result.signal,result.stdout,result.stderr],[1,null,'','certification-finalizer: finalization-failed\n']);await replacement.assertUnchanged()
    if(outcome==='empty')assert.deepEqual(await readdir(replacement.moved),[])
    else{await verifyDataAtlasArtifact(path.join(replacement.moved,prepared.version),{candidatePath:path.join(replacement.moved,'candidate-v1.json'),sourceDecisionSetPath:f.decisionSet,sourceRegistryPath:f.registryPath});await assertNoFinalizerResidue(replacement.moved)}
    const before=outcome==='pair'?await snapshotRelativeTree(replacement.moved):null;await replacement.restore();replacement=null
    const retry=run(prepared.argv);assert.deepEqual([retry.status,retry.stdout,retry.stderr],[0,'','']);if(before)assert.deepEqual(await snapshotRelativeTree(prepared.outputParent),before);await assertNoFinalizerResidue(prepared.outputParent)
  }finally{if(replacement)await replacement.restore().catch(()=>{});await f.cleanup()}})
})

await test('mutated owned stage trees are preserved rather than partly deleted during anchored cleanup',async t=>{
  const mutations=[
    ['extra-file',async stage=>writeFile(path.join(stage,'extra'),'foreign',{mode:0o600})],
    ['symlink',async stage=>symlink('/dev/null',path.join(stage,'foreign-link'))],
    ['mode',async stage=>chmod(path.join(stage,'manifest.json'),0o640)],
    ['hash',async stage=>writeFile(path.join(stage,'manifest.json'),'foreign-change')],
  ]
  let ordinal=14
  for(const [name,mutate] of mutations)await t.test(name,async()=>{const f=await fixture();let replacement;try{
    const prepared=await prepare(f,`2027-05-${String(++ordinal).padStart(2,'0')}`)
    const result=await runAtBoundary(prepared,'before-descriptor-temp-create',async()=>{
      const [container]=await waitForFinalStage(prepared.outputParent),stage=path.join(prepared.outputParent,container,prepared.version);await mutate(stage);replacement=await replaceOutputParent(prepared,f,'directory')
    })
    assert.deepEqual([result.status,result.signal,result.stdout,result.stderr],[1,null,'','certification-finalizer: finalization-failed\n']);await replacement.assertUnchanged()
    const [container]=await waitForFinalStage(replacement.moved);const stage=path.join(replacement.moved,container,prepared.version);await lstat(stage)
    if(name==='extra-file')assert.equal((await readFile(path.join(stage,'extra'),'utf8')),'foreign')
    else if(name==='symlink')assert.equal((await lstat(path.join(stage,'foreign-link'))).isSymbolicLink(),true)
    else if(name==='mode')assert.equal((await lstat(path.join(stage,'manifest.json'))).mode&0o7777,0o640)
    else assert.equal((await readFile(path.join(stage,'manifest.json'),'utf8')),'foreign-change')
  }finally{await f.cleanup()}})
})

await test('fresh finalization creates only exact canonical 0600 files and 0700 directories',async()=>{const f=await fixture();try{
  const prepared=await prepare(f,'2027-02-04'),result=run(prepared.argv);assert.deepEqual([result.status,result.stdout,result.stderr],[0,'',''])
  const snapshot=await snapshotPair(prepared)
  for(const [target,,,mode,bytes] of snapshot)assert.equal(mode&0o7777,bytes===null?0o700:0o600,target)
}finally{await f.cleanup()}})

await test('rollback preserves every requested operation when installed artifact inventory changed',async()=>{const f=await fixture();try{
  const prepared=await prepare(f,'2026-12-29'),failed=run(prepared.argv,{DATA_ATLAS_CERTIFICATION_FINALIZER_FAULT:'rollback-identity-mismatch'});assert.deepEqual([failed.status,failed.stdout,failed.stderr],[1,'','certification-finalizer: finalization-failed\n']);assert.equal((await readFile(path.join(prepared.output,'.rollback-identity-mismatch'))).toString(),'foreign-change');await assert.rejects(lstat(prepared.candidatePath))
  const residue=(await readdir(prepared.outputParent)).filter(name=>name.startsWith('.certification-descriptor-'));assert.equal(residue.length,1);const descriptorStat=await lstat(path.join(prepared.outputParent,residue[0]));assert.equal(descriptorStat.isFile(),true);assert.equal(descriptorStat.mode&0o7777,0o600);assert.ok(descriptorStat.size>0)
}finally{await f.cleanup()}})

await test('signals before, during, and after the durable descriptor marker respect the commit boundary',async t=>{
  await t.test('before descriptor marker rolls back owned state and permits retry',async()=>{const f=await fixture();try{const prepared=await prepare(f,'2026-12-30'),running=runAsync(prepared.argv,{DATA_ATLAS_CERTIFICATION_FINALIZER_PAUSE:'before-descriptor'});await waitForPath(prepared.output);running.child.kill('SIGINT');const result=await running.result;assert.deepEqual([result.status,result.signal,result.stdout,result.stderr],[130,null,'','']);await assert.rejects(lstat(prepared.output));await assert.rejects(lstat(prepared.candidatePath));await assertNoFinalizerResidue(prepared.outputParent);assert.equal(run(prepared.argv).status,0)}finally{await f.cleanup()}})
  await t.test('at marker-linked boundary preserves the indeterminate pair for exact retry',async()=>{const f=await fixture();try{const prepared=await prepare(f,'2027-01-10'),running=runAsync(prepared.argv,{DATA_ATLAS_CERTIFICATION_FINALIZER_PAUSE:'marker-linked'});await waitForPath(prepared.candidatePath);running.child.kill('SIGTERM');const result=await running.result;assert.deepEqual([result.status,result.signal,result.stdout,result.stderr],[143,null,'','']);const before=await snapshotPair(prepared);assert.equal(run(prepared.argv).status,0);await assertPairUnchanged(before);await assertNoFinalizerResidue(prepared.outputParent)}finally{await f.cleanup()}})
  await t.test('after durable descriptor marker preserves committed state',async()=>{const f=await fixture();try{const prepared=await prepare(f,'2026-12-31'),running=runAsync(prepared.argv,{DATA_ATLAS_CERTIFICATION_FINALIZER_PAUSE:'after-descriptor'});await waitForPath(prepared.candidatePath);running.child.kill('SIGTERM');const result=await running.result;assert.deepEqual([result.status,result.signal,result.stdout,result.stderr],[143,null,'','']);await verifyDataAtlasArtifact(prepared.output,{candidatePath:prepared.candidatePath,sourceDecisionSetPath:f.decisionSet,sourceRegistryPath:f.registryPath});await assertNoFinalizerResidue(prepared.outputParent)}finally{await f.cleanup()}})
})

await test('commit-window collisions preserve every foreign destination inode and bytes',async t=>{
  for(const kind of ['empty-directory','nonempty-directory','file','symlink'])await t.test(kind,async()=>{const f=await fixture();try{
    const prepared=await prepare(f,`2026-12-${kind==='empty-directory'?'18':kind==='nonempty-directory'?'19':kind==='file'?'20':'21'}`),running=runAsync(prepared.argv);await waitForFinalStage(prepared.outputParent)
    const marker=Buffer.from(`foreign-${kind}`),linkTarget=path.join(prepared.outputParent,`foreign-target-${kind}`)
    if(kind.endsWith('directory')){await mkdir(prepared.output,{mode:0o711});if(kind==='nonempty-directory')await writeFile(path.join(prepared.output,'marker'),marker)}
    else if(kind==='file')await writeFile(prepared.output,marker,{mode:0o600})
    else{await writeFile(linkTarget,marker,{mode:0o600});await symlink(linkTarget,prepared.output)}
    const before=await lstat(prepared.output),result=await running.result
    assert.deepEqual([result.status,result.signal,result.stdout,result.stderr],[1,null,'','certification-finalizer: finalization-failed\n'])
    const after=await lstat(prepared.output);assert.deepEqual([after.dev,after.ino],[before.dev,before.ino])
    if(kind==='empty-directory')assert.deepEqual(await readdir(prepared.output),[])
    else if(kind==='nonempty-directory')assert.equal((await readFile(path.join(prepared.output,'marker'))).equals(marker),true)
    else if(kind==='file')assert.equal((await readFile(prepared.output)).equals(marker),true)
    else assert.equal((await readFile(linkTarget)).equals(marker),true)
    await assert.rejects(lstat(prepared.candidatePath));await assertNoFinalizerResidue(prepared.outputParent)
    await rm(prepared.output,{recursive:true,force:true});const retry=run(prepared.argv);assert.deepEqual([retry.status,retry.stdout,retry.stderr],[0,'','']);await verifyDataAtlasArtifact(prepared.output,{candidatePath:prepared.candidatePath,sourceDecisionSetPath:f.decisionSet,sourceRegistryPath:f.registryPath});await assertNoFinalizerResidue(prepared.outputParent)
  }finally{await f.cleanup()}})
})

await test('two cooperating finalizers have exactly one success and leave one exact residue-free tree',async()=>{const f=await fixture();try{
  const prepared=await prepare(f,'2026-12-22'),first=runAsync(prepared.argv),second=runAsync(prepared.argv),results=await Promise.all([first.result,second.result])
  assert.deepEqual(results.map(result=>result.status).sort(),[0,1]);for(const result of results)assert.equal(result.stdout,'');assert.deepEqual(results.map(result=>result.stderr).sort(),['','certification-finalizer: finalization-failed\n'])
  await verifyDataAtlasArtifact(prepared.output,{candidatePath:prepared.candidatePath,sourceDecisionSetPath:f.decisionSet,sourceRegistryPath:f.registryPath});assert.deepEqual(await files(prepared.output),['manifest.json','pages/certifications/T100/index.html','schemas/certification-v1.schema.json','search-index.json','shards/0000.json','verification/certification.json','verification/receipt.json']);await assertNoFinalizerResidue(prepared.outputParent)
}finally{await f.cleanup()}})

await test('NFKC credential assignment is rejected at helper, artifact, publisher, and active service ingress',async()=>{const f=await fixture();try{
  const original=await build(f,'2026-12-15'),leak='API＿KEY=secret'
  const changed=await coherentlyMutateCandidate(f,original,async({manifest})=>{manifest.scopeText=leak})
  const candidate=JSON.parse(await readFile(changed.candidatePath)),manifest=JSON.parse(await readFile(path.join(changed.output,'manifest.json'))),projection=JSON.parse(await readFile(path.join(changed.output,'verification/certification.json')))
  const authority=validatePublicationAuthority({candidate,decisionSetPath:f.decisionSet,sourceRegistryPath:f.registryPath})
  assert.throws(()=>validateCertificationProjection({candidate,manifest,projection,projectionPaths:manifest.files.map(file=>file.path),authority,records:manifest.recordCount,pages:manifest.pages.length,graph:{candidate,manifest,projection}}),/certification|public|private|credential|leak/)
  await assert.rejects(verifyDataAtlasArtifact(changed.output,{candidatePath:changed.candidatePath,sourceDecisionSetPath:f.decisionSet,sourceRegistryPath:f.registryPath}),/certification|public|private|credential|leak/)
  const poisonedReceipt=path.join(f.receipts,'scope-poison.json'),poisonedPublish=run([process.execPath,publishCli,'--candidate',changed.output,'--public-root',f.publicRoot,'--source-registry',f.registryPath,'--decision-set',f.decisionSet,'--receipt-out',poisonedReceipt]);assert.notEqual(poisonedPublish.status,0);assert.deepEqual(await files(f.serviceRoot),[]);await assert.rejects(readFile(poisonedReceipt))
  const receipt=path.join(f.receipts,'scope-clean.json');assert.equal(run([process.execPath,publishCli,'--candidate',original.output,'--public-root',f.publicRoot,'--source-registry',f.registryPath,'--decision-set',f.decisionSet,'--receipt-out',receipt]).status,0)
  const installed=path.join(f.serviceRoot,original.version);for(const relative of ['manifest.json','verification/receipt.json'])await cp(path.join(changed.output,relative),path.join(installed,relative),{force:true});await cp(changed.candidatePath,path.join(installed,'verification/candidate-v1.json'),{force:true})
  const pointerPath=path.join(f.serviceRoot,'active.json'),pointer=JSON.parse(await readFile(pointerPath));pointer.current.manifestSha256=sha(await readFile(path.join(installed,'manifest.json')));await writeFile(pointerPath,canon(pointer))
  await assert.rejects(verifyDataAtlasService(f.serviceRoot,{decisionSetPath:f.decisionSet,sourceRegistryPath:f.registryPath}),/certification|public|private|credential|leak/)
}finally{await f.cleanup()}})

await test('caller-independent recursive grammar rejects recognizable leaks and accepts bounded benign public text',async()=>{const f=await fixture();try{
  const c=await build(f,'2026-12-16'),candidate=JSON.parse(await readFile(c.candidatePath)),manifest=JSON.parse(await readFile(path.join(c.output,'manifest.json'))),projection=JSON.parse(await readFile(path.join(c.output,'verification/certification.json'))),authority=validatePublicationAuthority({candidate,decisionSetPath:f.decisionSet,sourceRegistryPath:f.registryPath})
  const check=value=>validateCertificationProjection({candidate,manifest,projection,projectionPaths:manifest.files.map(file=>file.path),authority,records:manifest.recordCount,pages:manifest.pages.length,graph:{value}})
  for(const leak of [
    'api_key = abc123','API_KEY','SERVICE-ACCESS-KEY: abc123','AWS_ACCESS_KEY_ID=AKIAEXAMPLE','aws.secret.access.key = example','Authorization','Authorization: Bearer abc.def','bearer abcdef123456','password','password=hunter2','PASSWD: hunter2','refresh-token','refresh_token=refresh123','client.secret','client-secret: client123','-----BEGIN PRIVATE KEY-----',
    'API＿KEY=secret','ＡＰＩ＿ＫＥＹ＝secret','Ａｐｉ－Ｋｅｙ：secret','aＰi＿KeY＝secret','SERVICE－ACCESS－KEY：secret',
    '/home/runner/.hermes/profiles/conan/private.json','C:\\Users\\runner\\AppData\\Local\\Temp\\private.json','file:///tmp/raw.json','~/private/evidence.json','custody/evidence.json','raw-response-capture.json','raw source capture','decisionPath','source-decision-set.json','private evidence receipt',
    'https://www.q-net.or.kr/path?access_token=secret','https://www.q-net.or.kr/path#client_secret=secret','https://www.q-net.or.kr/path?X-Amz-Signature=deadbeef',
    'https://www.q-net.or.kr/path?ＡＰＩ＿ＫＥＹ＝secret','https://www.q-net.or.kr/path#ＣＬＩＥＮＴ＿ＳＥＣＲＥＴ＝secret',
  ])assert.throws(()=>check(leak),/certification|public|private|credential|leak/,leak)
  for(const benign of ['국가기술자격 종목·일정·수수료·통계 안내','https://www.q-net.or.kr/crf005.do?id=crf00503&gSite=Q&gId=','tokenization passwordless secretariat accesskeynote','ＡＰＩ 키 안내와 전각 문장：자격 정보','자격－종목＿설명＝공개',`sha256:${'a'.repeat(64)}`,...sources,'Synthetic fixture marker only'])assert.doesNotThrow(()=>check(benign),benign)
}finally{await f.cleanup()}})

await test('every public JSON class, HTML, URL, and descriptor surface is rejected at verifier, publisher, and service ingress',async()=>{const f=await fixture();try{
  const original=await build(f,'2026-12-17'),cases=[
    ['candidate',d=>{d.candidate.sources[0]='api_key=secret'}],
    ['manifest',d=>{d.manifest.scopeText='AWS_SECRET_ACCESS_KEY=secret'}],
    ['receipt',d=>{d.receipt.verifierVersion='Authorization: Bearer abcdef'}],
    ['projection',d=>{d.projection.publicInventory[0].path='custody/evidence.json'}],
    ['schema',d=>{d.schema.$comment='-----BEGIN PRIVATE KEY-----'}],
    ['index',d=>{d.index.records[0].label='C:\\Users\\runner\\private.json'}],
    ['shard',d=>{d.shard.records[0].name='raw-response-capture'}],
    ['html',d=>{d.html+='\nhttps://www.q-net.or.kr/path?X-Amz-Signature=deadbeef'}],
    ['url',d=>{d.shard.records[0].officialUrl='https://www.q-net.or.kr/path?access_token=secret'}],
  ],mutations=[]
  for(const [name,mutate] of cases){const target=name==='url'?'shard':name,changed=await mutatePublicSurface(f,original,target,mutate);mutations.push([name,changed]);await assert.rejects(verifyDataAtlasArtifact(changed.output,{candidatePath:changed.candidatePath,sourceDecisionSetPath:f.decisionSet,sourceRegistryPath:f.registryPath}),/certification|public|policy/);const receipt=path.join(f.receipts,`surface-${name}.json`),result=run([process.execPath,publishCli,'--candidate',changed.output,'--public-root',f.publicRoot,'--source-registry',f.registryPath,'--decision-set',f.decisionSet,'--receipt-out',receipt]);assert.notEqual(result.status,0,name);assert.deepEqual(await files(f.serviceRoot),[],name);await assert.rejects(readFile(receipt))}
  const cleanReceipt=path.join(f.receipts,'surface-clean.json');assert.equal(run([process.execPath,publishCli,'--candidate',original.output,'--public-root',f.publicRoot,'--source-registry',f.registryPath,'--decision-set',f.decisionSet,'--receipt-out',cleanReceipt]).status,0)
  const installed=path.join(f.serviceRoot,original.version),pointerPath=path.join(f.serviceRoot,'active.json')
  for(const [name,changed] of mutations){for(const relative of await files(changed.output))await cp(path.join(changed.output,relative),path.join(installed,relative),{force:true});await cp(changed.candidatePath,path.join(installed,'verification/candidate-v1.json'),{force:true});const pointer=JSON.parse(await readFile(pointerPath));pointer.current.manifestSha256=sha(await readFile(path.join(installed,'manifest.json')));await writeFile(pointerPath,canon(pointer));await assert.rejects(verifyDataAtlasService(f.serviceRoot,{decisionSetPath:f.decisionSet,sourceRegistryPath:f.registryPath}),/certification|public|policy/,name);for(const relative of await files(original.output))await cp(path.join(original.output,relative),path.join(installed,relative),{force:true});await cp(original.candidatePath,path.join(installed,'verification/candidate-v1.json'),{force:true});pointer.current.manifestSha256=sha(await readFile(path.join(installed,'manifest.json')));await writeFile(pointerPath,canon(pointer))}
}finally{await f.cleanup()}})

await test('certification finalizer produces only public-safe final bytes and binds four independent decisions',async()=>{const f=await fixture();try{
  const c=await build(f,'2026-12-07')
  assert.deepEqual(await files(c.output),['manifest.json','pages/certifications/T100/index.html','schemas/certification-v1.schema.json','search-index.json','shards/0000.json','verification/certification.json','verification/receipt.json'])
  const projection=JSON.parse(await readFile(path.join(c.output,'verification/certification.json'))),descriptor=JSON.parse(await readFile(c.candidatePath))
  assert.equal(projection.schemaVersion,'certification-verification-projection-v1');assert.deepEqual(projection.sources,sources);assert.deepEqual(projection.decisions.map(x=>x.sourceId),sources)
  assert.equal(projection.compilationReceiptSha256,sha(await readFile(path.join(f.renderedParent,'2026-12-07-rendered/compilation/certification-receipt.json'))));assert.equal(projection.pageReceiptSha256,sha(await readFile(path.join(f.renderedParent,'2026-12-07-rendered/verification/page-receipt.json'))))
  assert.deepEqual(descriptor.files.find(x=>x.path==='verification/certification.json'),{path:'verification/certification.json',sha256:sha(await readFile(path.join(c.output,'verification/certification.json')))})
  const publicText=(await Promise.all((await files(c.output)).map(p=>readFile(path.join(c.output,p),'utf8')))).join('\n'),projectionText=JSON.stringify(projection)
  for(const forbidden of [f.custody,'decisionPath','reviewerActor','credentialEnv','compilation/certification-receipt.json','verification/page-receipt.json'])assert.equal(publicText.includes(forbidden),false,forbidden)
  assert.equal(projectionText.includes('sourcePayloadSha256'),false)
  const registryBytes=await readFile(f.registryPath),drifted=JSON.parse(registryBytes);drifted.sources[0].provider='Synthetic drift after finalization';await writeFile(f.registryPath,Buffer.from(`${JSON.stringify(drifted)}\n`),{mode:0o600})
  const driftReceipt=path.join(f.receipts,'registry-drift.json'),drift=run([process.execPath,publishCli,'--candidate',c.output,'--public-root',f.publicRoot,'--source-registry',f.registryPath,'--decision-set',f.decisionSet,'--receipt-out',driftReceipt]);assert.notEqual(drift.status,0);assert.deepEqual(await files(f.serviceRoot),[]);await writeFile(f.registryPath,registryBytes,{mode:0o600})
}finally{await f.cleanup()}})

await test('certification operator V1 retry and V2/V3 lineage use the real publisher without mutating repository public',async()=>{const f=await fixture();try{
  const repoPublic=path.join(repo,'community-app/public'),before=await files(repoPublic)
  const versions=[]
  for(const [version,previous] of [['2026-12-05','none'],['2026-12-06','2026-12-05'],['2026-12-07','2026-12-06']]){const c=await build(f,version,previous),receipt=path.join(f.receipts,`${version}.json`);const publish=(extra={})=>run([process.execPath,publishCli,'--candidate',c.output,'--public-root',f.publicRoot,'--source-registry',f.registryPath,'--decision-set',f.decisionSet,'--receipt-out',receipt],{DATA_ATLAS_NOW:`${version}T01:00:00Z`,...extra});if(version==='2026-12-07'){assert.notEqual(publish({DATA_ATLAS_FAULT:'pointer-rename'}).status,0);assert.equal(JSON.parse(await readFile(path.join(f.serviceRoot,'active.json'))).current.datasetVersion,'2026-12-06')}assert.equal(publish().status,0);if(!versions.length){const snapshot=await files(f.serviceRoot);assert.equal(publish().status,0);assert.deepEqual(await files(f.serviceRoot),snapshot)}versions.push(c)}
  const pointer=JSON.parse(await readFile(path.join(f.serviceRoot,'active.json')));assert.equal(pointer.current.datasetVersion,'2026-12-07');assert.equal(pointer.previous.datasetVersion,'2026-12-06')
  for(const c of versions){const installed=path.join(f.serviceRoot,c.version);await verifyDataAtlasArtifact(installed,{retainedCandidate:true,sourceDecisionSetPath:f.decisionSet,sourceRegistryPath:f.registryPath});const installedPaths=await files(installed),installedBytes=new Map(await Promise.all(installedPaths.map(async relative=>[relative,await readFile(path.join(installed,relative))]))),candidate=JSON.parse(installedBytes.get('verification/candidate-v1.json'));assert.doesNotThrow(()=>assertCertificationPublicContent({candidate,files:installedBytes}))}
  assert.deepEqual(await files(repoPublic),before)
}finally{await f.cleanup()}})

await test('all production boundaries reject every coherently repinned individual decision projection before writes',async()=>{const f=await fixture();try{
  const original=await build(f,'2026-12-08')
  for(let index=0;index<sources.length;index++){
    const mutated=await coherentlyMutateCandidate(f,original,async({projection})=>{projection.decisions[index].decisionSha256=String(index+5).repeat(64)})
    await assert.rejects(verifyDataAtlasArtifact(mutated.output,{candidatePath:mutated.candidatePath,sourceDecisionSetPath:f.decisionSet,sourceRegistryPath:f.registryPath}),/certification|decision|authority/)
    const receipt=path.join(f.receipts,`decision-pin-${index}.json`),published=run([process.execPath,publishCli,'--candidate',mutated.output,'--public-root',f.publicRoot,'--source-registry',f.registryPath,'--decision-set',f.decisionSet,'--receipt-out',receipt]);assert.notEqual(published.status,0);assert.deepEqual(await files(f.serviceRoot),[]);await assert.rejects(readFile(receipt))
  }
}finally{await f.cleanup()}})

await test('projection source, decision shape, and inventory mutation matrix reaches production contract',async()=>{const f=await fixture();try{
  const original=await build(f,'2026-12-14'),mutations=[
    projection=>projection.sources.reverse(),projection=>projection.sources.pop(),projection=>projection.sources.push('z-extra'),projection=>projection.sources[0]='wrong-source',
    projection=>projection.decisions.reverse(),projection=>projection.decisions.pop(),projection=>projection.decisions.push({...projection.decisions[0]}),projection=>projection.decisions[0].sourceId='wrong-source',projection=>projection.decisions[0].decisionPath='/private/decision.json',
    projection=>projection.inputInventory.pop(),projection=>projection.inputInventory.push({...projection.inputInventory[0]}),projection=>projection.inputInventory[0].path='../private',
  ]
  for(const mutate of mutations){const changed=await coherentlyMutateCandidate(f,original,async({projection})=>mutate(projection));await assert.rejects(verifyDataAtlasArtifact(changed.output,{candidatePath:changed.candidatePath,sourceDecisionSetPath:f.decisionSet,sourceRegistryPath:f.registryPath}),/certification|projection|authority/)}
}finally{await f.cleanup()}})

await test('active service verifier independently rejects every individual projection decision pin',async()=>{
  for(let index=0;index<sources.length;index++){const f=await fixture();try{
    const original=await build(f,`2026-12-${String(10+index).padStart(2,'0')}`),receipt=path.join(f.receipts,`active-${index}.json`)
    assert.equal(run([process.execPath,publishCli,'--candidate',original.output,'--public-root',f.publicRoot,'--source-registry',f.registryPath,'--decision-set',f.decisionSet,'--receipt-out',receipt]).status,0)
    const mutated=await coherentlyMutateCandidate(f,original,async({projection})=>{projection.decisions[index].decisionSha256=String(index+5).repeat(64)}),installed=path.join(f.serviceRoot,original.version)
    for(const relative of ['manifest.json','verification/certification.json','verification/receipt.json'])await cp(path.join(mutated.output,relative),path.join(installed,relative),{force:true})
    await cp(mutated.candidatePath,path.join(installed,'verification/candidate-v1.json'),{force:true})
    const pointerPath=path.join(f.serviceRoot,'active.json'),pointer=JSON.parse(await readFile(pointerPath));pointer.current.manifestSha256=sha(await readFile(path.join(installed,'manifest.json')));await writeFile(pointerPath,canon(pointer))
    await assert.rejects(verifyDataAtlasService(f.serviceRoot,{decisionSetPath:f.decisionSet,sourceRegistryPath:f.registryPath}),/certification|authority|projection/)
  }finally{await f.cleanup()}}
})

await test('mandatory projection and frozen logical inventory reject omission and sentinel strings',async()=>{const f=await fixture();try{
  const original=await build(f,'2026-12-09')
  const missing=await coherentlyMutateCandidate(f,original,async({output})=>rm(path.join(output,'verification/certification.json')))
  await assert.rejects(verifyDataAtlasArtifact(missing.output,{candidatePath:missing.candidatePath,sourceDecisionSetPath:f.decisionSet,sourceRegistryPath:f.registryPath}),/certification.*projection|projection.*certification/)
  let result=run([process.execPath,publishCli,'--candidate',missing.output,'--public-root',f.publicRoot,'--source-registry',f.registryPath,'--decision-set',f.decisionSet,'--receipt-out',path.join(f.receipts,'missing-projection.json')]);assert.notEqual(result.status,0);assert.deepEqual(await files(f.serviceRoot),[])
  for(const value of [f.custody,'credential','private-receipt','raw-source','custody/path']){
    const poisoned=await coherentlyMutateCandidate(f,original,async({projection})=>{projection.inputInventory[0].path=value})
    await assert.rejects(verifyDataAtlasArtifact(poisoned.output,{candidatePath:poisoned.candidatePath,sourceDecisionSetPath:f.decisionSet,sourceRegistryPath:f.registryPath}),/certification|inventory|sentinel|projection/)
    result=run([process.execPath,publishCli,'--candidate',poisoned.output,'--public-root',f.publicRoot,'--source-registry',f.registryPath,'--decision-set',f.decisionSet,'--receipt-out',path.join(f.receipts,`poison-${sha(value).slice(0,8)}.json`)]);assert.notEqual(result.status,0);assert.deepEqual(await files(f.serviceRoot),[])
  }
}finally{await f.cleanup()}})
