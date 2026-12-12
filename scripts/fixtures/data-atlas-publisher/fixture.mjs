import { createHash } from 'node:crypto'
import { chmod, mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const repo = path.resolve(import.meta.dirname, '../../..')
export const generatedAt = '2026-12-05T01:02:03.000Z'
export const sha = value => createHash('sha256').update(value).digest('hex')
export const json = value => Buffer.from(`${JSON.stringify(value)}\n`)
const canonicalValue = value => Array.isArray(value) ? value.map(canonicalValue) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalValue(value[key])])) : value
export const canonical = value => Buffer.from(`${JSON.stringify(canonicalValue(value))}\n`)
export const decision = sourceId => ({
  schemaVersion:'source-review-decision-v1', sourceId, requestSha256:'a'.repeat(64), snapshotSha256:'b'.repeat(64), reviewerActor:'synthetic-reviewer',
  decidedAt:'2026-12-05T00:00:00Z', reviewRuleVersion:'synthetic-v1', status:'approved',
  permissions:{storeRaw:false,quote:false,summarize:true,normalize:true,derive:false,redistribute:true},
  terms:{url:'https://synthetic.example.com/terms',observedAt:'2026-12-04T00:00:00Z',bodySha256:'c'.repeat(64)}, attribution:'Synthetic fixture only',notes:null,
})
const seal = (value, pin) => ({ requestPath:`data/data-atlas/source-reviews/${value.sourceId}.request.json`,requestSha256:value.requestSha256,snapshotSha256:value.snapshotSha256,decisionSha256:pin,reviewerActor:value.reviewerActor,decidedAt:value.decidedAt,reviewRuleVersion:value.reviewRuleVersion,permissions:value.permissions,terms:value.terms,attribution:value.attribution,notes:value.notes })
export async function put(root, relative, content, mode = 0o600) { const target=path.join(root,...relative.split('/')); await mkdir(path.dirname(target),{recursive:true,mode:0o700}); await writeFile(target,content,{mode}); return target }
export async function createPublisherFixture() {
  const root=await mkdtemp(path.join(os.tmpdir(),'atlas-publisher-')); await chmod(root,0o700)
  const publicRoot=path.join(root,'public'); const serviceRoot=path.join(publicRoot,'certifications'); const custody=path.join(root,'custody'); const receipts=path.join(root,'receipts')
  for(const directory of [publicRoot,serviceRoot,custody,receipts]) await mkdir(directory,{mode:0o700})
  const sources=['hrdkorea-ntq-exam-fees','hrdkorea-ntq-exam-schedules','hrdkorea-ntq-qualification-metadata','hrdkorea-ntq-qualification-statistics']
  const registry={schemaVersion:'source-registry-v1',sources:[]},decisionEntries=[]
  for(const sourceId of sources){const decisionValue=decision(sourceId),decisionBytes=json(decisionValue),decisionPath=await put(custody,`${sourceId}.json`,decisionBytes),decisionPin=sha(decisionBytes);decisionEntries.push({sourceId,decisionPath,decisionSha256:decisionPin});registry.sources.push({sourceId,service:'certifications',officialDatasetId:`synthetic-${sourceId}`,provider:'Synthetic Agency',canonicalDocumentUrl:`https://synthetic.example.com/${sourceId}`,endpoints:[{url:`https://synthetic.example.com/api/${sourceId}`,credentialEnv:null,maxRequestsPerMinute:60,maxPageSize:100}],collection:{pagination:'page',closure:'total-count',retryableStatuses:[429,500]},license:{type:'synthetic',termsUrl:'https://synthetic.example.com/terms',attribution:'Synthetic Agency',rawRetentionDays:0,correctionUrl:null},status:'approved',reviewSeal:seal(decisionValue,decisionPin)})}
  const registryPath=await put(root,'registry.json',json(registry))
  return {root,publicRoot,serviceRoot,custody,receipts,sources,decisionEntries,decisionPath:decisionEntries[0].decisionPath,decisionPin:decisionEntries[0].decisionSha256,registryPath,registry,async cleanup(){await rm(root,{recursive:true,force:true})}}
}
export async function buildCandidate(f, datasetVersion, previousDatasetVersion=null) {
  const parent=path.join(f.root,'candidates',datasetVersion); const candidate=path.join(parent,datasetVersion); await mkdir(candidate,{recursive:true,mode:0o700})
  const fixtureRoot=path.join(repo,'scripts/fixtures/data-atlas-artifacts'); const payloads=new Map()
  for(const relative of ['shards/a.json','search-index.json','pages/a.html']) payloads.set(relative,await readFile(path.join(fixtureRoot,relative)))
  payloads.set('schemas/certification-v1.schema.json',await readFile(path.join(repo,'data/data-atlas/schemas/certification-v1.schema.json')))
  // Rebind static JSON payloads to this immutable version.
  for(const relative of ['shards/a.json','search-index.json']) { const value=JSON.parse(payloads.get(relative)); value.datasetVersion=datasetVersion; payloads.set(relative,json(value)) }
  for(const [relative,content] of payloads) await put(candidate,relative,content)
  const decisionSet={schemaVersion:'source-decision-set-v1',service:'certifications',generatedAt,entries:f.decisionEntries}; const decisionBytes=canonical(decisionSet); const decisionSetPath=await put(parent,'source-decision-set.json',decisionBytes)
  const publicInventory=[...payloads].map(([relative,content])=>({path:relative,sha256:sha(content),byteCount:content.length})).sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0)
  const inputLabels=['compilation-receipt','page-0000','page-receipt','schema','search-index','shard-0000']
  const projection={schemaVersion:'certification-verification-projection-v1',service:'certifications',datasetVersion,generatedAt,sources:f.sources,decisions:f.decisionEntries.map(({sourceId,decisionSha256})=>({sourceId,decisionSha256})),sourceDecisionSetSha256:sha(decisionBytes),sourceRegistrySha256:sha(await readFile(f.registryPath)),compilationReceiptSha256:'e'.repeat(64),pageReceiptSha256:'f'.repeat(64),sourcePayloadPins:f.sources.map((sourceId,index)=>({sourceId,payloadSha256:String(index+1).repeat(64)})),records:1,pages:1,inputInventory:inputLabels.map((path,index)=>({path,sha256:String(index+1).repeat(64),byteCount:index+1})),publicInventory}
  const projectionBytes=json(projection);payloads.set('verification/certification.json',projectionBytes);await put(candidate,'verification/certification.json',projectionBytes)
  const shard=JSON.parse(payloads.get('shards/a.json')); const recordSha=sha(Buffer.from(JSON.stringify(canonicalValue(shard.records[0]))))
  const files=[...payloads].map(([relative,content])=>({path:relative,sha256:sha(content),byteCount:content.length,recordCount:['shards/a.json','search-index.json'].includes(relative)?1:0,schemaVersion:relative==='shards/a.json'?'shard-v1':relative==='search-index.json'?'search-index-v1':relative==='verification/certification.json'?'certification-verification-projection-v1':relative.endsWith('.html')?'page-html-v1':'json-schema-v1'})).sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0)
  const manifest={schemaVersion:'manifest-v1',service:'certifications',datasetVersion,generatedAt,sourceObservedAt:null,sources:f.sources,scopeText:'Synthetic mechanism fixture only',coverage:['synthetic'],exclusions:[],freshnessPolicy:{staleAfterDays:30,expireAfterDays:90},releaseState:'available',freshnessState:'fresh',recordCount:1,schemaSha256:sha(payloads.get('schemas/certification-v1.schema.json')),generatorVersion:'synthetic-v1',generatorCommit:'d'.repeat(64),previousDatasetVersion,files,pages:[{path:'pages/a.html',datasetVersion,recordId:'synthetic-record-a',recordSha256:recordSha,htmlSha256:sha(payloads.get('pages/a.html'))}]}
  const manifestBytes=json(manifest); await put(candidate,'manifest.json',manifestBytes)
  const verifier={schemaVersion:'verifier-receipt-v1',service:'certifications',datasetVersion,manifestSha256:sha(manifestBytes),verifiedAt:generatedAt,verifierVersion:'data-atlas-artifact-verifier-v1',status:'verified',totals:{files:files.length,pages:1,records:1,bytes:[...payloads.values()].reduce((n,b)=>n+b.length,0)},performance:{durationMs:0,peakMemoryBytes:0}}
  const verifierBytes=json(verifier); await put(candidate,'verification/receipt.json',verifierBytes)
  const inventory=[]; async function walk(relative=''){for(const entry of await readdir(path.join(candidate,relative),{withFileTypes:true})){const child=relative?`${relative}/${entry.name}`:entry.name;if(entry.isDirectory())await walk(child);else inventory.push({path:child,sha256:sha(await readFile(path.join(candidate,child)))})}} await walk(); inventory.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0)
  const descriptor={schemaVersion:'candidate-v1',service:'certifications',datasetVersion,generatedAt,sources:f.sources,sourceDecisionSetSha256:sha(decisionBytes),manifestPath:'manifest.json',manifestSha256:sha(manifestBytes),verifierReceiptPath:'verification/receipt.json',verifierReceiptSha256:sha(verifierBytes),files:inventory}; const candidatePath=await put(parent,'candidate-v1.json',json(descriptor))
  return {parent,candidate,candidatePath,decisionSetPath,manifest,descriptor}
}
