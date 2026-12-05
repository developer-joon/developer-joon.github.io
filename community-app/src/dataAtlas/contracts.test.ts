import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  activePointerSchema, apartmentCostSchema, candidateSchema, certificationSchema,
  companyEmploymentSchema, manifestSchema, medicalCostSchema, pageReceiptSchema,
  schemaDocuments, searchIndexSchema, shardSchema, sourceDecisionSetSchema,
  sourceReviewDecisionSchema, sourceReviewRequestSchema, sourcedNumberSchema,
  supportProgramSchema, verifierReceiptSchema,
} from './contracts'

const root = resolve(import.meta.dirname, '../../..')
const sha = 'a'.repeat(64)
const sha2 = 'b'.repeat(64)
const generatedAt = '2026-12-05T01:02:03Z'
const datasetVersion = '2026-12-05.1'
const sourceRefs = ['source-a']
const services = ['company-employment', 'certifications', 'apartments', 'support-programs', 'medical-costs'] as const
const serviceSchemas = { 'company-employment': companyEmploymentSchema, certifications: certificationSchema, apartments: apartmentCostSchema, 'support-programs': supportProgramSchema, 'medical-costs': medicalCostSchema } as const
const schemaFiles = ['manifest-v1','candidate-v1','search-index-v1','shard-v1','page-receipt-v1','active-pointer-v1','verifier-receipt-v1','source-review-request-v1','source-review-decision-v1','source-decision-set-v1','company-employment-v1','certification-v1','apartment-cost-v1','support-program-v1','medical-cost-v1'] as const
const fixture = (service: typeof services[number], kind: 'valid'|'invalid') => JSON.parse(readFileSync(resolve(root, `scripts/fixtures/data-atlas/contracts/${service}/${kind}.json`), 'utf8'))
const clone = <T>(value: T): T => structuredClone(value)
const fails = (schema: { safeParse(v: unknown): { success: boolean } }, value: unknown) => expect(schema.safeParse(value).success).toBe(false)

const page = { path: 'pages/a.html', datasetVersion, recordId: 'a', recordSha256: sha, htmlSha256: sha2 }
const file = { path: 'records/a.json', sha256: sha, byteCount: 10, recordCount: 1, schemaVersion: 'company-employment-v1' }
const manifest = {
  schemaVersion: 'manifest-v1', service: 'company-employment', datasetVersion, generatedAt, sourceObservedAt: null,
  sources: sourceRefs, scopeText: 'Public filings', coverage: ['Korea'], exclusions: [],
  freshnessPolicy: { staleAfterDays: 30, expireAfterDays: 90 }, releaseState: 'available', freshnessState: 'fresh',
  recordCount: 1, schemaSha256: sha, generatorVersion: '1.0.0', generatorCommit: sha2, previousDatasetVersion: null,
  files: [file], pages: [page],
}

// The manifest inventory deliberately excludes manifest.json (no self-digest cycle).
describe('boundary contracts', () => {
  it('accepts a bound manifest and rejects enums, nested extras, reordering, duplicates and path attacks', () => {
    expect(manifestSchema.parse(manifest)).toEqual(manifest)
    for (const service of services) expect(manifestSchema.parse({ ...manifest, service }).service).toBe(service)
    fails(manifestSchema, { ...manifest, releaseState: 'empty_result' })
    fails(manifestSchema, { ...manifest, freshnessPolicy: { ...manifest.freshnessPolicy, extra: true } })
    fails(manifestSchema, { ...manifest, sources: ['source-b','source-a'] })
    fails(manifestSchema, { ...manifest, sources: ['source-a','source-a'] })
    fails(manifestSchema, { ...manifest, files: [{ ...file, path: '../a' }] })
    fails(manifestSchema, { ...manifest, files: [{ ...file, path: 'a\\b' }] })
    fails(manifestSchema, { ...manifest, schemaSha256: 'A'.repeat(64) })
  })

  it('binds candidate inventory paths and hashes and keeps the candidate acyclic', () => {
    const candidate = { schemaVersion:'candidate-v1', service:'company-employment', datasetVersion, generatedAt, sources:sourceRefs,
      sourceDecisionSetSha256:sha, manifestPath:'manifest.json', manifestSha256:sha,
      verifierReceiptPath:'verification/receipt.json', verifierReceiptSha256:sha2,
      files:[{path:'manifest.json',sha256:sha},{path:'verification/receipt.json',sha256:sha2}] }
    expect(candidateSchema.parse(candidate)).toEqual(candidate)
    fails(candidateSchema, { ...candidate, manifestSha256: sha2 })
    fails(candidateSchema, { ...candidate, files:[...candidate.files,{path:'candidate.json',sha256:sha}] })
    fails(candidateSchema, { ...candidate, files:[candidate.files[1],candidate.files[0]] })
  })

  it('requires exact sorted index rows and safe sorted shard records', () => {
    const index = { schemaVersion:'search-index-v1', service:'certifications', datasetVersion, records:[{id:'a',shard:'shards/a.json',label:'A',searchTokens:['a','b']}] }
    expect(searchIndexSchema.parse(index)).toEqual(index)
    fails(searchIndexSchema, { ...index, records:[{...index.records[0], extra:true}] })
    fails(searchIndexSchema, { ...index, records:[{...index.records[0], searchTokens:['b','a']}] })
    const shard = { schemaVersion:'shard-v1', service:'certifications', datasetVersion, shard:'a', records:[{id:'a',public:true},{id:'b',nested:{ok:'yes'}}] }
    expect(shardSchema.parse(shard)).toEqual(shard)
    fails(shardSchema, { ...shard, records:[shard.records[1],shard.records[0]] })
    for (const bad of [{id:'a',_secret:1},{id:'a',password:'x'},{id:'a',constructor:'x'}]) fails(shardSchema,{...shard,records:[bad]})
  })

  it('freezes exact page receipt and verifier receipt shapes', () => {
    expect(pageReceiptSchema.parse(page)).toEqual(page)
    fails(pageReceiptSchema, { ...page, extra:true })
    const receipt = { schemaVersion:'verifier-receipt-v1',service:'company-employment',datasetVersion,manifestSha256:sha,verifiedAt:generatedAt,verifierVersion:'1.0.0',status:'verified',totals:{files:1,pages:1,records:1,bytes:10},performance:{durationMs:10,peakMemoryBytes:1000} }
    expect(verifierReceiptSchema.parse(receipt)).toEqual(receipt)
    fails(verifierReceiptSchema, { ...receipt, approved:true })
  })

  it('binds active pointer service and dataset in same-origin artifact URLs', () => {
    const pointer = { schemaVersion:'active-pointer-v1',service:'apartments',generatedAt,current:{datasetVersion,manifestUrl:`/data-artifacts/apartments/${datasetVersion}/manifest.json`,manifestSha256:sha},previous:{datasetVersion:'2026-12-04.1',manifestUrl:'/data-artifacts/apartments/2026-12-04.1/manifest.json',manifestSha256:sha2} }
    expect(activePointerSchema.parse(pointer)).toEqual(pointer)
    fails(activePointerSchema, { ...pointer, current:{...pointer.current,manifestUrl:`/data-artifacts/certifications/${datasetVersion}/manifest.json`} })
    fails(activePointerSchema, { ...pointer, current:{...pointer.current,manifestUrl:'https://example.com/manifest.json'} })
    fails(activePointerSchema, { ...pointer, previous:{...pointer.current} })
  })

  it('freezes source review wires and sorted pin-only decision sets', () => {
    const request = { schemaVersion:'source-review-request-v1',sourceId:'source-a',locator:'https://example.go.kr/data',snapshotSha256:sha,observedAt:generatedAt,implementerActor:'actor-a',reviewRuleVersion:'1.0.0',status:'draft' }
    expect(sourceReviewRequestSchema.parse(request)).toEqual(request)
    fails(sourceReviewRequestSchema,{...request,locator:'https://u:p@example.com/data'})
    const decision = { schemaVersion:'source-review-decision-v1',sourceId:'source-a',requestSha256:sha,snapshotSha256:sha2,reviewerActor:'actor-b',decidedAt:generatedAt,reviewRuleVersion:'1.0.0',status:'approved',permissions:{storeRaw:true,quote:true,summarize:true,normalize:true,derive:false,redistribute:false},terms:{url:'https://example.go.kr/terms',observedAt:generatedAt,bodySha256:sha},attribution:'Example Agency',notes:null }
    expect(sourceReviewDecisionSchema.parse(decision)).toEqual(decision)
    fails(sourceReviewDecisionSchema,{...decision,implementerActor:'actor-a'})
    const set = { schemaVersion:'source-decision-set-v1',service:'company-employment',generatedAt,entries:[{sourceId:'source-a',decisionPath:'decisions/source-a.json',decisionSha256:sha}] }
    expect(sourceDecisionSetSchema.parse(set)).toEqual(set)
    fails(sourceDecisionSetSchema,{...set,entries:[{...set.entries[0],decision:{}}]})
    fails(sourceDecisionSetSchema,{...set,entries:Array.from({length:65},(_,i)=>({sourceId:`s${String(i).padStart(2,'0')}`,decisionPath:`d/${i}.json`,decisionSha256:sha}))})
  })
})

describe('SourcedNumber', () => {
  const value = { status:'reported_value',value:1,unit:'KRW',sourceRefs } as const
  it('enforces exact zero/nonzero/null semantics and finite values', () => {
    expect(sourcedNumberSchema.parse(value)).toEqual(value)
    expect(sourcedNumberSchema.parse({...value,status:'reported_zero',value:0})).toBeTruthy()
    expect(sourcedNumberSchema.parse({status:'missing',value:null,unit:null,sourceRefs:[]})).toBeTruthy()
    for (const bad of [{...value,value:0},{...value,value:Infinity},{...value,status:'reported_zero',value:1},{...value,status:'missing',value:1},{...value,sourceRefs:['b','a']},{...value,sourceRefs:['a','a']}]) fails(sourcedNumberSchema,bad)
  })
})

describe('service golden records', () => {
  it.each(services)('%s accepts valid and rejects semantic invalid fixture', service => {
    expect(serviceSchemas[service].safeParse(fixture(service,'valid')).success).toBe(true)
    expect(serviceSchemas[service].safeParse(fixture(service,'invalid')).success).toBe(false)
  })
  it('rejects common provenance mutations and unknown nested keys', () => {
    const value = fixture('company-employment','valid')
    fails(companyEmploymentSchema,{...value,recordState:'empty_result'})
    fails(companyEmploymentSchema,{...value,sourceObservedAt:undefined})
    const nested=clone(value); nested.employees[0].employeeCount.extra=true; fails(companyEmploymentSchema,nested)
  })
})

describe('checked-in Draft 2020-12 schemas', () => {
  it.each(schemaFiles)('%s exactly matches the generated runtime representation', name => {
    const checked = JSON.parse(readFileSync(resolve(root,`data/data-atlas/schemas/${name}.schema.json`),'utf8'))
    expect(checked).toEqual(schemaDocuments[name])
    expect(checked.$schema).toBe('https://json-schema.org/draft/2020-12/schema')
    expect(checked.$id).toBe(`https://breadlab.dev/data-atlas/schemas/${name}.schema.json`)
  })
})
