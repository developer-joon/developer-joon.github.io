#!/usr/bin/env node

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmod, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { canonicalJsonBytes, verifyDataAtlasArtifact } from './verify-data-atlas-artifacts.mjs'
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

async function build(f,version,previous='none'){
  const generatedAt='2026-12-07T00:00:00Z'
  const compile=run(['python3','scripts/data_atlas/certifications.py','--fixture','scripts/fixtures/data-atlas/certifications/synthetic-certifications.json','--source-registry','data/data-atlas/sources.json','--source-registry-sha256','be9f002f1211984f9ca92345464446c13ff1cb3fbff00266128be19cb7bdc393','--dataset-version',version,'--generated-at',generatedAt,'--output-parent',f.compiledParent,'--accept-synthetic'],{TMPDIR:f.root});assert.equal(compile.status,0,compile.stderr)
  const rendered=path.join(f.renderedParent,`${version}-rendered`),render=run([process.execPath,'scripts/renderers/certification.mjs','--input',path.join(f.compiledParent,version),'--output',rendered,'--generated-at',generatedAt,'--accept-synthetic-input']);assert.equal(render.status,0,render.stderr)
  const outputParent=path.join(f.finalParent,`${version}-package`);await mkdir(outputParent,{mode:0o700})
  const output=path.join(outputParent,version),result=run([process.execPath,cli,'--rendered',rendered,'--decision-set',f.decisionSet,'--source-registry',f.registryPath,'--output',output,'--previous-dataset-version',previous]);assert.deepEqual([result.status,result.stdout,result.stderr],[0,'',''])
  const candidatePath=path.join(outputParent,'candidate-v1.json');await verifyDataAtlasArtifact(output,{candidatePath,sourceDecisionSetPath:f.decisionSet})
  return{version,output,candidatePath}
}

async function files(root){const out=[];async function walk(rel=''){for(const e of await readdir(path.join(root,rel),{withFileTypes:true})){const p=rel?`${rel}/${e.name}`:e.name;if(e.isDirectory())await walk(p);else out.push(p)}}await walk();return out.sort()}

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
  for(const c of versions)await verifyDataAtlasArtifact(path.join(f.serviceRoot,c.version),{retainedCandidate:true})
  assert.deepEqual(await files(repoPublic),before)
}finally{await f.cleanup()}})
