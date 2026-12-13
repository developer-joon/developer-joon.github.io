import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  activePointerSchema, apartmentCostSchema, candidateSchema, certificationSchema, certificationVerificationProjectionSchema,
  companyEmploymentSchema, manifestSchema, medicalCostSchema, pageReceiptSchema,
  freshnessStateSchema, httpsUrlSchema, recordStateSchema, releaseStateSchema,
  safeRelativePathSchema, schemaDocuments, searchIndexSchema, serviceSchema, shardSchema, sourceDecisionSetSchema,
  sourceReviewDecisionSchema, sourceReviewRequestSchema, sourcedNumberSchema,
  supportProgramSchema, valueStateSchema, verifierReceiptSchema,
} from './contracts'

const root = resolve(import.meta.dirname, '../../..')
const sha = 'a'.repeat(64)
const sha2 = 'b'.repeat(64)
const generatedAt = '2026-12-05T01:02:03Z'
const datasetVersion = '2026-12-05.1'
const sourceRefs = ['source-a']
const services = ['company-employment', 'certifications', 'apartments', 'support-programs', 'medical-costs'] as const
const serviceSchemas = { 'company-employment': companyEmploymentSchema, certifications: certificationSchema, apartments: apartmentCostSchema, 'support-programs': supportProgramSchema, 'medical-costs': medicalCostSchema } as const
const schemaFiles = ['manifest-v1','candidate-v1','certification-verification-projection-v1','search-index-v1','shard-v1','page-receipt-v1','active-pointer-v1','verifier-receipt-v1','source-review-request-v1','source-review-decision-v1','source-decision-set-v1','company-employment-v1','certification-v1','apartment-cost-v1','support-program-v1','medical-cost-v1'] as const
const fixture = (service: typeof services[number], kind: 'valid'|'invalid') => JSON.parse(readFileSync(resolve(root, `scripts/fixtures/data-atlas/contracts/${service}/${kind}.json`), 'utf8'))
const clone = <T>(value: T): T => structuredClone(value)
const fails = (schema: { safeParse(v: unknown): { success: boolean } }, value: unknown) => expect(schema.safeParse(value).success).toBe(false)
const errors = (schema: { safeParse(v: unknown): { success: boolean, error?: { issues: { message: string }[] } } }, value: unknown) => {
  const result = schema.safeParse(value)
  expect(result.success).toBe(false)
  return result.success ? [] : result.error?.issues.map(issue => issue.message) ?? []
}
const addKey = (value: unknown, path: (string | number)[], key = 'extra') => {
  const mutated: unknown = clone(value)
  let target = mutated
  for (const segment of path) {
    if (typeof segment === 'number') {
      if (!Array.isArray(target)) throw new TypeError('mutation path is not an array')
      target = target[segment]
    } else {
      if (target === null || typeof target !== 'object' || Array.isArray(target)) throw new TypeError('mutation path is not an object')
      target = (target as Record<string, unknown>)[segment]
    }
  }
  if (target === null || typeof target !== 'object' || Array.isArray(target)) throw new TypeError('mutation target is not an object')
  ;(target as Record<string, unknown>)[key] = true
  return mutated
}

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
    for (const bad of ['.', '..', 'release/1', 'release%2F1']) fails(manifestSchema, { ...manifest, datasetVersion: bad })
    expect(manifestSchema.safeParse({ ...manifest, datasetVersion: 'current_2026.12-rc1', pages: [{ ...page, datasetVersion: 'current_2026.12-rc1' }] }).success).toBe(true)
  })

  it('preserves canonical wire text and rejects bounds or whitespace before parsing', () => {
    const canonicalScopeText = '대한민국 public filings'
    expect(manifestSchema.parse({ ...manifest, scopeText: canonicalScopeText }).scopeText).toBe(canonicalScopeText)
    fails(manifestSchema, { ...manifest, scopeText: `x${' '.repeat(4000)}` })
    for (const source of [' source-a', 'source-a ', '\tsource-a', 'source-a\n']) fails(manifestSchema, { ...manifest, sources: [source] })
    for (const scopeText of [' Public filings', 'Public filings ', '\tPublic filings', 'Public filings\n']) fails(manifestSchema, { ...manifest, scopeText })

    const medical = fixture('medical-costs', 'valid')
    const canonicalCondition = '급여 대상 내부 조건'
    expect(medicalCostSchema.parse({ ...medical, condition: canonicalCondition }).condition).toBe(canonicalCondition)
    for (const condition of [' bounded text', 'bounded text ', '\tbounded text', 'bounded text\n']) fails(medicalCostSchema, { ...medical, condition })
    expect(medicalCostSchema.parse({ ...medical, condition: null }).condition).toBeNull()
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
    fails(candidateSchema, { ...candidate, manifestPath:'../manifest.json' })
    fails(candidateSchema, { ...candidate, files:[{...candidate.files[0],path:'inventory/%2e%2e.json'},candidate.files[1]] })
  })

  it('requires exact code-unit-sorted index rows and safe sorted shard records', () => {
    const contractOrder = ['Z', '_', 'a', 'é']
    const localeOrder = [...contractOrder].sort((left, right) => left.localeCompare(right, 'en'))
    expect(localeOrder).not.toEqual(contractOrder)
    expect(manifestSchema.safeParse({ ...manifest, sources: contractOrder }).success).toBe(true)
    expect(manifestSchema.safeParse({ ...manifest, sources: localeOrder }).success).toBe(false)
    const index = { schemaVersion:'search-index-v1', service:'certifications', datasetVersion, records:[{id:'a',shard:'shards/a.json',label:'A',searchTokens:['a','b']}] }
    expect(searchIndexSchema.parse(index)).toEqual(index)
    fails(searchIndexSchema, { ...index, records:[{...index.records[0], extra:true}] })
    fails(searchIndexSchema, { ...index, records:[{...index.records[0], searchTokens:['b','a']}] })
    const shard = { schemaVersion:'shard-v1', service:'certifications', datasetVersion, shard:'a', records:[{id:'a',public:true},{id:'b',nested:{ok:'yes'}}] }
    expect(shardSchema.parse(shard)).toEqual(shard)
    fails(shardSchema, { ...shard, records:[shard.records[1],shard.records[0]] })
    for (const bad of [{id:'a',_secret:1},{id:'a',password:'x'},{id:'a',constructor:'x'}]) fails(shardSchema,{...shard,records:[bad]})
    for (const bad of [{id:'a',nested:{Password:'x'}},{id:'a',nested:{credential:'x'}},{id:'a',nested:{prototype:'x'}}]) fails(shardSchema,{...shard,records:[bad]})
    let nested: unknown = 'leaf'
    for (let depth=0;depth<13;depth++) nested={safe:nested}
    fails(shardSchema,{...shard,records:[{id:'a',nested}]})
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
    fails(activePointerSchema, { ...pointer, current:{...pointer.current,datasetVersion:'..',manifestUrl:'/data-artifacts/apartments/../manifest.json'} })
    for (const bad of ['.', 'release/1', 'release%2F1']) fails(activePointerSchema, { ...pointer, current:{...pointer.current,datasetVersion:bad} })
  })

  it('freezes source review wires and sorted pin-only decision sets', () => {
    const request = { schemaVersion:'source-review-request-v1',sourceId:'source-a',locator:'https://example.go.kr/data',snapshotSha256:sha,observedAt:generatedAt,implementerActor:'actor-a',reviewRuleVersion:'1.0.0',status:'draft' }
    expect(sourceReviewRequestSchema.parse(request)).toEqual(request)
    fails(sourceReviewRequestSchema,{...request,locator:'https://u:p@example.com/data'})
    const decision = { schemaVersion:'source-review-decision-v1',sourceId:'source-a',requestSha256:sha,snapshotSha256:sha2,reviewerActor:'actor-b',decidedAt:generatedAt,reviewRuleVersion:'1.0.0',status:'approved',permissions:{storeRaw:true,quote:true,summarize:true,normalize:true,derive:false,redistribute:false},terms:{url:'https://example.go.kr/terms',observedAt:generatedAt,bodySha256:sha},attribution:'Example Agency',notes:null }
    expect(sourceReviewDecisionSchema.parse(decision)).toEqual(decision)
    fails(sourceReviewDecisionSchema,{...decision,implementerActor:'actor-a'})
    const set = { schemaVersion:'source-decision-set-v1',service:'company-employment',generatedAt,entries:[{sourceId:'source-a',decisionPath:'/external/reviews/decisions/source-a.json',decisionSha256:sha}] }
    expect(sourceDecisionSetSchema.parse(set)).toEqual(set)
    fails(sourceDecisionSetSchema,{...set,entries:[{...set.entries[0],decision:{}}]})
    for (const decisionPath of ['decisions/source-a.json','/external/../secret.json','/external//source-a.json','/external/./source-a.json','/external/source-a\\.json',`/external/${String.fromCharCode(0)}source-a.json`]) fails(sourceDecisionSetSchema,{...set,entries:[{...set.entries[0],decisionPath}]})
    fails(sourceDecisionSetSchema,{...set,entries:Array.from({length:65},(_,i)=>({sourceId:`s${String(i).padStart(2,'0')}`,decisionPath:`/external/d/${i}.json`,decisionSha256:sha}))})
  })
})

describe('SourcedNumber', () => {
  const value = { status:'reported_value',value:1,unit:'KRW',sourceRefs } as const
  it('enforces exact zero/nonzero/null semantics and finite values', () => {
    expect(sourcedNumberSchema.parse(value)).toEqual(value)
    expect(sourcedNumberSchema.parse({...value,status:'reported_zero',value:0})).toBeTruthy()
    expect(sourcedNumberSchema.parse({status:'missing',value:null,unit:null,sourceRefs:[]})).toBeTruthy()
    for (const bad of [{...value,value:0},{...value,value:Infinity},{...value,status:'reported_zero',value:1},{...value,status:'missing',value:1},{...value,sourceRefs:['b','a']},{...value,sourceRefs:['a','a']}]) fails(sourcedNumberSchema,bad)
    fails(sourcedNumberSchema,{status:'missing',value:null,unit:'   ',sourceRefs:[]})
  })
})

describe('standalone state discriminants', () => {
  const stateTables = [
    ['service', serviceSchema, ['company-employment', 'certifications', 'apartments', 'support-programs', 'medical-costs']],
    ['release', releaseStateSchema, ['available', 'unavailable', 'corrupt']],
    ['freshness', freshnessStateSchema, ['fresh', 'stale', 'expired']],
    ['record', recordStateSchema, ['in_scope', 'out_of_scope', 'not_collected', 'not_reported']],
    ['value', valueStateSchema, ['reported_value', 'reported_zero', 'missing', 'withheld', 'invalid']],
  ] as const

  it.each(stateTables)('%s accepts only its independently listed literals', (_name, schema, allowed) => {
    for (const literal of allowed) expect(schema.parse(literal)).toBe(literal)
    fails(schema, 'empty_result')
    fails(schema, 'unknown')
  })

  it('exercises every value-state union arm', () => {
    const arms = [
      { status:'reported_value', value:1, unit:'people', sourceRefs },
      { status:'reported_zero', value:0, unit:'people', sourceRefs },
      { status:'missing', value:null, unit:null, sourceRefs:[] },
      { status:'withheld', value:null, unit:'people', sourceRefs },
      { status:'invalid', value:null, unit:null, sourceRefs },
    ]
    for (const arm of arms) expect(sourcedNumberSchema.safeParse(arm).success).toBe(true)
  })
})

describe('bounded path and external HTTPS URL refinements', () => {
  it('rejects encoded, traversal, control, oversized, query and fragment paths', () => {
    expect(safeRelativePathSchema.parse('records/official.json')).toBe('records/official.json')
    expect(safeRelativePathSchema.parse('a'.repeat(512))).toHaveLength(512)
    for (const bad of ['%2e%2e/secret.json', '../secret.json', 'a\\b', 'a?b', 'a#b', `a${String.fromCharCode(0)}b`, 'a'.repeat(513)]) fails(safeRelativePathSchema, bad)
  })

  it('accepts dotted official hosts and rejects credentials, non-HTTPS and obvious local hosts', () => {
    expect(httpsUrlSchema.parse('https://data.example.go.kr/open/api')).toBe('https://data.example.go.kr/open/api')
    for (const bad of ['https://u:p@example.go.kr/data', 'http://example.go.kr/data', 'https://localhost/data', 'https://localhost./data', 'https://api.localhost/data', 'https://intranet/data', 'https://127.0.0.1/data', 'https://[::1]/data']) fails(httpsUrlSchema, bad)
  })
})

describe('service-specific sourced-number semantics', () => {
  it('uses the exact 14 ASCII digit OpenDART report identifier grammar in runtime and checked schemas', () => {
    const runtime = companyEmploymentSchema
    const checked = z.fromJSONSchema(schemaDocuments['company-employment-v1'])
    const base = fixture('company-employment','valid')
    base.reportId = '20991231000001'
    base.correctedReportId = '20981231000001'
    for (const schema of [runtime,checked]) {
      expect(schema.safeParse(base).success).toBe(true)
      for (const reportId of ['" onmouseover="alert(1)', '1234567890123', '123456789012345', '１２３４５６７８９０１２３４', '+1234567890123', '-1234567890123', ' 12345678901234', '12345678901234 ']) {
        fails(schema,{...base,reportId})
        fails(schema,{...base,correctedReportId:reportId})
      }
    }
  })

  it('requires employment counts to be nonnegative integers and other measures nonnegative', () => {
    const base = fixture('company-employment','valid')
    for (const [field, value] of [['employeeCount', -1], ['employeeCount', 1.5], ['averageTenureYears', -1], ['annualPayroll', -1], ['averageAnnualPay', -1]] as const) {
      const mutated=clone(base); mutated.employees[0][field].value=value; fails(companyEmploymentSchema,mutated)
    }
  })

  it('enforces certification partition numeric and denominator semantics', () => {
    const base = fixture('certifications','valid')
    for (const [field,value] of [['examinees',-1],['examinees',1.5],['passed',-1],['passed',1.5],['passRate',-0.01],['passRate',100.01],['passRate',50.11]] as const) {
      const mutated=clone(base); mutated.statisticsPartitions[0][field].value=value; fails(certificationSchema,mutated)
    }
    const fee=clone(base); fee.fees[0].amount.value=-1; fails(certificationSchema,fee)
    const rounded=clone(base); rounded.statisticsPartitions[0].passRate.value=49.9; expect(certificationSchema.safeParse(rounded).success).toBe(true)
    const zero=clone(base); const stats=zero.statisticsPartitions[0]
    stats.examinees={status:'reported_zero',value:0,unit:'people',sourceRefs}
    stats.passed={status:'reported_zero',value:0,unit:'people',sourceRefs}
    stats.passRate={status:'reported_zero',value:0,unit:'percent',sourceRefs}
    fails(certificationSchema,zero)
  })

  it('requires apartment and medical reported amounts to be nonnegative', () => {
    const apartment=fixture('apartments','valid')
    for (const field of ['amountTotal','amountPerArea']) { const mutated=clone(apartment); mutated.costs[0][field].value=-1; fails(apartmentCostSchema,mutated) }
    const medical=fixture('medical-costs','valid')
    for (const field of ['reportedPrice','reportedMin','reportedMax']) { const mutated=clone(medical); mutated[field].value=-1; fails(medicalCostSchema,mutated) }
  })
})

describe('service collection determinism and exact state matrices', () => {
  it('requires employee rows sorted unique by the exact businessSegment/gender/employmentType tuple', () => {
    const base=fixture('company-employment','valid')
    const later=clone(base.employees[0]); later.businessSegment='zoology'
    const valid={...base,employees:[base.employees[0],later]}
    expect(companyEmploymentSchema.safeParse(valid).success).toBe(true)
    fails(companyEmploymentSchema,{...base,employees:[later,base.employees[0]]})
    fails(companyEmploymentSchema,{...base,employees:[base.employees[0],clone(base.employees[0])]})
  })

  it('requires certification partitions and fees sorted unique by year/round/stage', () => {
    const base=fixture('certifications','valid')
    const later={...clone(base.schedulePartitions[0]),stage:'practical'}
    expect(certificationSchema.safeParse({...base,schedulePartitions:[base.schedulePartitions[0],later]}).success).toBe(true)
    fails(certificationSchema,{...base,schedulePartitions:[later,base.schedulePartitions[0]]})
    fails(certificationSchema,{...base,schedulePartitions:[base.schedulePartitions[0],clone(base.schedulePartitions[0])]})
    fails(certificationSchema,{...base,statisticsPartitions:[base.statisticsPartitions[0],clone(base.statisticsPartitions[0])]})
    fails(certificationSchema,{...base,fees:[base.fees[0],clone(base.fees[0])]})
  })

  it('requires apartment costs sorted unique by kind', () => {
    const base=fixture('apartments','valid')
    const utilities={...clone(base.costs[0]),kind:'utilities'}
    expect(apartmentCostSchema.safeParse({...base,costs:[base.costs[0],utilities]}).success).toBe(true)
    fails(apartmentCostSchema,{...base,costs:[utilities,base.costs[0]]})
    fails(apartmentCostSchema,{...base,costs:[base.costs[0],clone(base.costs[0])]})
  })

  it('enforces both sides of the apartment cohort threshold', () => {
    const base=fixture('apartments','valid')
    fails(apartmentCostSchema,{...base,cohort:{...base.cohort,sampleSize:9,median:100000},comparison:'insufficient_sample'})
    fails(apartmentCostSchema,{...base,cohort:{...base.cohort,sampleSize:9,median:null},comparison:'above_median'})
    fails(apartmentCostSchema,{...base,cohort:{...base.cohort,sampleSize:10,median:null},comparison:'above_median'})
    fails(apartmentCostSchema,{...base,cohort:{...base.cohort,sampleSize:10,median:100000},comparison:'insufficient_sample'})
    expect(errors(apartmentCostSchema,{...base,cohort:{...base.cohort,region:'different-region'}})).toContain('cohort region mismatch')
    expect(errors(apartmentCostSchema,{...base,cohort:{...base.cohort,heatingType:'different-heating'}})).toContain('cohort heating type mismatch')
  })

  it('enforces the exact derived-support permission/status matrix', () => {
    const base=fixture('support-programs','valid')
    const valid = [
      {derivationAllowed:false,status:'not_allowed',summary:null,tags:[]},
      {derivationAllowed:true,status:'derived',summary:'Derived summary',tags:[]},
      {derivationAllowed:true,status:'not_available',summary:null,tags:[]},
    ]
    for (const derived of valid) expect(supportProgramSchema.safeParse({...base,derived}).success).toBe(true)
    const invalid = [
      {derivationAllowed:false,status:'derived',summary:null,tags:[]},
      {derivationAllowed:true,status:'not_allowed',summary:null,tags:[]},
      {derivationAllowed:false,status:'not_allowed',summary:'forbidden',tags:[]},
      {derivationAllowed:false,status:'not_allowed',summary:null,tags:['forbidden']},
      {derivationAllowed:true,status:'derived',summary:null,tags:[]},
      {derivationAllowed:true,status:'derived',summary:'   ',tags:[]},
      {derivationAllowed:true,status:'not_available',summary:'forbidden',tags:[]},
      {derivationAllowed:true,status:'not_available',summary:null,tags:['forbidden']},
    ]
    for (const derived of invalid) fails(supportProgramSchema,{...base,derived})
  })

  it('rejects whitespace-only nullable service text', () => {
    const medical=fixture('medical-costs','valid')
    fails(medicalCostSchema,{...medical,condition:'   '})
  })
})

describe('recursive boundary strictness mutations', () => {
  const candidate = { schemaVersion:'candidate-v1', service:'company-employment', datasetVersion, generatedAt, sources:sourceRefs,
    sourceDecisionSetSha256:sha, manifestPath:'manifest.json', manifestSha256:sha,
    verifierReceiptPath:'verification/receipt.json', verifierReceiptSha256:sha2,
    files:[{path:'manifest.json',sha256:sha},{path:'verification/receipt.json',sha256:sha2}] }
  const index = { schemaVersion:'search-index-v1', service:'certifications', datasetVersion, records:[{id:'a',shard:'shards/a.json',label:'A',searchTokens:['a','b']}] }
  const pointer = { schemaVersion:'active-pointer-v1',service:'apartments',generatedAt,current:{datasetVersion,manifestUrl:`/data-artifacts/apartments/${datasetVersion}/manifest.json`,manifestSha256:sha},previous:null }
  const receipt = { schemaVersion:'verifier-receipt-v1',service:'company-employment',datasetVersion,manifestSha256:sha,verifiedAt:generatedAt,verifierVersion:'1.0.0',status:'verified',totals:{files:1,pages:1,records:1,bytes:10},performance:{durationMs:10,peakMemoryBytes:1000} }
  const decision = { schemaVersion:'source-review-decision-v1',sourceId:'source-a',requestSha256:sha,snapshotSha256:sha2,reviewerActor:'actor-b',decidedAt:generatedAt,reviewRuleVersion:'1.0.0',status:'approved',permissions:{storeRaw:true,quote:true,summarize:true,normalize:true,derive:false,redistribute:false},terms:{url:'https://example.go.kr/terms',observedAt:generatedAt,bodySha256:sha},attribution:'Example Agency',notes:null }
  const decisionSet = { schemaVersion:'source-decision-set-v1',service:'company-employment',generatedAt,entries:[{sourceId:'source-a',decisionPath:'/external/reviews/decisions/source-a.json',decisionSha256:sha}] }
  const employment = fixture('company-employment','valid')
  const certification = fixture('certifications','valid')
  const apartment = fixture('apartments','valid')
  const support = fixture('support-programs','valid')
  const medical = fixture('medical-costs','valid')
  const cases = [
    ['manifest file descriptor',manifestSchema,manifest,['files',0]],
    ['manifest page receipt',manifestSchema,manifest,['pages',0]],
    ['candidate inventory pin',candidateSchema,candidate,['files',0]],
    ['index row',searchIndexSchema,index,['records',0]],
    ['active pointer binding',activePointerSchema,pointer,['current']],
    ['verifier totals',verifierReceiptSchema,receipt,['totals']],
    ['verifier performance',verifierReceiptSchema,receipt,['performance']],
    ['source permissions',sourceReviewDecisionSchema,decision,['permissions']],
    ['source terms',sourceReviewDecisionSchema,decision,['terms']],
    ['decision-set entry',sourceDecisionSetSchema,decisionSet,['entries',0]],
    ['employment employee',companyEmploymentSchema,employment,['employees',0]],
    ['certification schedule',certificationSchema,certification,['schedulePartitions',0]],
    ['certification stats',certificationSchema,certification,['statisticsPartitions',0]],
    ['certification fee',certificationSchema,certification,['fees',0]],
    ['apartment cost',apartmentCostSchema,apartment,['costs',0]],
    ['apartment cohort',apartmentCostSchema,apartment,['cohort']],
    ['support derived',supportProgramSchema,support,['derived']],
    ['medical derived',medicalCostSchema,medical,['derived']],
    ['medical range',medicalCostSchema,medical,['derived','range']],
  ] as const

  it.each(cases)('%s rejects one unknown key at the targeted valid nesting', (_name, schema, valid, mutationPath) => {
    expect(schema.safeParse(valid).success).toBe(true)
    fails(schema,addKey(valid,[...mutationPath]))
  })

  it('keeps nested shard public objects dynamic but rejects unsafe keys at depth', () => {
    const shard = { schemaVersion:'shard-v1', service:'certifications', datasetVersion, shard:'a', records:[{id:'a',profile:{publicName:'Example'}}] }
    expect(shardSchema.safeParse(shard).success).toBe(true)
    fails(shardSchema,addKey(shard,['records',0,'profile'],'credential'))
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

  const compileChecked = (name: typeof schemaFiles[number]) => {
    const checked = JSON.parse(readFileSync(resolve(root,`data/data-atlas/schemas/${name}.schema.json`),'utf8'))
    return z.fromJSONSchema(checked)
  }

  it('keeps the certification projection runtime and checked corpora equivalent for representable safety', () => {
    const sources=['hrdkorea-ntq-exam-fees','hrdkorea-ntq-exam-schedules','hrdkorea-ntq-qualification-metadata','hrdkorea-ntq-qualification-statistics']
    const labels=['compilation-receipt','page-0000','page-receipt','schema','search-index','shard-0000']
    const valid={schemaVersion:'certification-verification-projection-v1',service:'certifications',datasetVersion,generatedAt,sources,decisions:sources.map((sourceId,index)=>({sourceId,decisionSha256:String(index+1).repeat(64)})),sourceDecisionSetSha256:sha,sourceRegistrySha256:sha2,compilationReceiptSha256:'c'.repeat(64),pageReceiptSha256:'d'.repeat(64),sourcePayloadPins:sources.map((sourceId,index)=>({sourceId,payloadSha256:String(index+1).repeat(64)})),records:1,pages:1,inputInventory:labels.map((path,index)=>({path,sha256:String(index+1).repeat(64),byteCount:index+1})),publicInventory:[{path:'pages/a.html',sha256:sha,byteCount:1},{path:'schemas/certification-v1.schema.json',sha256:sha,byteCount:1},{path:'search-index.json',sha256:sha,byteCount:1},{path:'shards/0000.json',sha256:sha,byteCount:1}]}
    const checked=compileChecked('certification-verification-projection-v1')
    expect(certificationVerificationProjectionSchema.safeParse(valid).success).toBe(true);expect(checked.safeParse(valid).success).toBe(true)
    const mutations=[{...valid,inputInventory:valid.inputInventory.slice(1)},{...valid,inputInventory:valid.inputInventory.map((entry,index)=>index?entry:{...entry,path:'credential'})},{...valid,decisions:valid.decisions.map((entry,index)=>index?entry:{...entry,decisionPath:'/private/decision.json'})}]
    for(const mutation of mutations){fails(certificationVerificationProjectionSchema,mutation);fails(checked,mutation)}
    const document=schemaDocuments['certification-verification-projection-v1'] as {$comment?:string,additionalProperties?:boolean}
    expect(document.additionalProperties).toBe(false)
    for(const refinement of ['exact-individual-decision-authority','exact-input-label-set','recursive-in-memory-sentinel-scan'])expect(document.$comment).toContain(refinement)
  })

  it('checked source-review request requires a credential-free external dotted HTTPS URL', () => {
    const checked = JSON.parse(readFileSync(resolve(root,'data/data-atlas/schemas/source-review-request-v1.schema.json'),'utf8'))
    const locatorSchema = checked.properties.locator as {allOf?: {type?:string,format?:string,pattern?:string}[]}
    expect(locatorSchema.allOf).toEqual(expect.arrayContaining([
      expect.objectContaining({type:'string',format:'uri'}),
      expect.objectContaining({type:'string',pattern:expect.any(String)}),
    ]))
    const schema = z.fromJSONSchema(checked)
    const request = { schemaVersion:'source-review-request-v1',sourceId:'source-a',locator:'https://example.go.kr/path',snapshotSha256:sha,observedAt:generatedAt,implementerActor:'actor-a',reviewRuleVersion:'1.0.0',status:'draft' }
    expect(schema.safeParse(request).success).toBe(true)
    for (const locator of ['http://localhost/x','https://u:p@example.com/x','https://localhost/x','https://127.0.0.1/x','https://[::1]/x','https://intranet/x','https://example.com./x']) fails(schema,{...request,locator})
  })

  it('checked wire text preserves canonical values and rejects pre-normalization bounds or whitespace', () => {
    const manifestChecked = compileChecked('manifest-v1')
    const canonicalScopeText = '대한민국 public filings'
    const parsedManifest = manifestChecked.parse({ ...manifest, scopeText: canonicalScopeText }) as typeof manifest
    expect(parsedManifest.scopeText).toBe(canonicalScopeText)
    fails(manifestChecked, { ...manifest, scopeText: `x${' '.repeat(4000)}` })
    for (const source of [' source-a', 'source-a ', '\tsource-a', 'source-a\n']) fails(manifestChecked, { ...manifest, sources: [source] })
    for (const scopeText of [' Public filings', 'Public filings ', '\tPublic filings', 'Public filings\n']) fails(manifestChecked, { ...manifest, scopeText })

    const medicalChecked = compileChecked('medical-cost-v1')
    const medical = fixture('medical-costs', 'valid')
    const canonicalCondition = '급여 대상 내부 조건'
    const parsedMedical = medicalChecked.parse({ ...medical, condition: canonicalCondition }) as typeof medical
    expect(parsedMedical.condition).toBe(canonicalCondition)
    for (const condition of [' bounded text', 'bounded text ', '\tbounded text', 'bounded text\n']) fails(medicalChecked, { ...medical, condition })
    expect((medicalChecked.parse({ ...medical, condition: null }) as typeof medical).condition).toBeNull()
  })

  it('checked shard record IDs contain a non-whitespace character', () => {
    const schema = compileChecked('shard-v1')
    const shard = {schemaVersion:'shard-v1',service:'certifications',datasetVersion,shard:'a',records:[{id:'record-a'}]}
    expect(schema.safeParse(shard).success).toBe(true)
    fails(schema,{...shard,records:[{id:'   '}]})
  })

  it('checked page receipt path excludes ASCII control characters', () => {
    const schema = compileChecked('page-receipt-v1')
    expect(schema.safeParse({...page,path:'페이지/official-file.json'}).success).toBe(true)
    for (const path of [`a${String.fromCharCode(0)}b`,`a\nb`,`a\n`,`a${String.fromCharCode(127)}b`]) fails(schema,{...page,path})
  })

  it('checked medical nullable text is null or canonical nonblank text', () => {
    const schema = compileChecked('medical-cost-v1')
    const medical = fixture('medical-costs','valid')
    expect(schema.safeParse({...medical,condition:null}).success).toBe(true)
    expect(schema.safeParse({...medical,condition:'bounded internal text'}).success).toBe(true)
    for (const condition of [' bounded text ', ' \t\n ']) fails(schema,{...medical,condition})
  })

  it('checked service sourced numbers enforce their field-specific numeric domains', () => {
    const employmentSchema = compileChecked('company-employment-v1')
    const employment = fixture('company-employment','valid')
    for (const [field,value] of [['employeeCount',-1],['employeeCount',1.5],['averageTenureYears',-1],['annualPayroll',-1],['averageAnnualPay',-1]] as const) {
      const mutated=clone(employment); mutated.employees[0][field].value=value; fails(employmentSchema,mutated)
    }

    const certificationSchema = compileChecked('certification-v1')
    const certification = fixture('certifications','valid')
    for (const [field,value] of [['fee',-1],['examinees',-1],['examinees',1.5],['passed',-1],['passed',1.5],['passRate',-0.01],['passRate',100.01]] as const) {
      const mutated=clone(certification)
      const target=field==='fee'?mutated.fees[0].amount:mutated.statisticsPartitions[0][field]
      target.value=value
      fails(certificationSchema,mutated)
    }

    const apartmentSchema = compileChecked('apartment-cost-v1')
    const apartment = fixture('apartments','valid')
    for (const field of ['amountTotal','amountPerArea'] as const) { const mutated=clone(apartment); mutated.costs[0][field].value=-1; fails(apartmentSchema,mutated) }

    const medicalSchema = compileChecked('medical-cost-v1')
    const medical = fixture('medical-costs','valid')
    for (const field of ['reportedPrice','reportedMin','reportedMax'] as const) { const mutated=clone(medical); mutated[field].value=-1; fails(medicalSchema,mutated) }

    expect(employmentSchema.safeParse(employment).success).toBe(true)
    expect(certificationSchema.safeParse(certification).success).toBe(true)
    expect(apartmentSchema.safeParse(apartment).success).toBe(true)
    expect(medicalSchema.safeParse(medical).success).toBe(true)
    const zero=clone(certification); zero.fees[0].amount={status:'reported_zero',value:0,unit:'KRW',sourceRefs}; expect(certificationSchema.safeParse(zero).success).toBe(true)
    const missing=clone(certification); missing.fees[0].amount={status:'missing',value:null,unit:null,sourceRefs:[]}; expect(certificationSchema.safeParse(missing).success).toBe(true)
  })

  it('checked certification schema encodes every representable invariant and declares runtime-only refinements', () => {
    const schema = compileChecked('certification-v1')
    const base = fixture('certifications','valid')
    const mutations: unknown[]=[]
    let changed=clone(base);changed.schedulePartitions[0].freshness.staleAfterHours=47;mutations.push(changed)
    changed=clone(base);changed.schedulePartitions[0].freshness.expireAfterHours=169;mutations.push(changed)
    changed=clone(base);changed.statisticsPartitions[0].freshness.staleAfterHours=9599;mutations.push(changed)
    changed=clone(base);changed.statisticsPartitions[0].freshness.expireAfterHours=19201;mutations.push(changed)
    changed=clone(base);changed.schedulePartitions[0].stage='oral';mutations.push(changed)
    changed=clone(base);changed.schedulePartitions[0].extra=true;mutations.push(changed)
    changed=clone(base);changed.statisticsPartitions[0].examinees={status:'reported_value',value:0,unit:'people',sourceRefs};mutations.push(changed)
    changed=clone(base);changed.statisticsPartitions[0].passRate={status:'missing',value:1,unit:'percent',sourceRefs};mutations.push(changed)
    changed=clone(base);changed.statisticsPartitions[0].examinees.unit='persons';mutations.push(changed)
    changed=clone(base);changed.statisticsPartitions[0].passRate.unit='ratio';mutations.push(changed)
    changed=clone(base);changed.fees[0].amount.unit='won';mutations.push(changed)
    expect(schema.safeParse(base).success).toBe(true)
    for(const mutation of mutations)fails(schema,mutation)
    const document=schemaDocuments['certification-v1'] as {$comment?:string,properties?:Record<string,{uniqueItems?:boolean,items?:{properties?:Record<string,{uniqueItems?:boolean}>}}>}
    expect(document.properties?.schedulePartitions.uniqueItems).toBe(true)
    expect(document.properties?.statisticsPartitions.uniqueItems).toBe(true)
    expect(document.properties?.fees.uniqueItems).toBe(true)
    expect(document.properties?.sourceRefs.uniqueItems).toBe(true)
    for(const invariant of ['schedule-date-order','partition-key-sorted-unique','passed-lte-examinees','zero-denominator-pass-rate','pass-rate-tolerance']) expect(document.$comment).toContain(invariant)
  })

  it('compiles every checked schema with Zod and independently enforces single-field safety', () => {
    const compiled = Object.fromEntries(schemaFiles.map(name => [name,compileChecked(name)])) as Record<typeof schemaFiles[number], z.ZodType>
    const candidate = { schemaVersion:'candidate-v1', service:'company-employment', datasetVersion, generatedAt, sources:sourceRefs,
      sourceDecisionSetSha256:sha, manifestPath:'manifest.json', manifestSha256:sha,
      verifierReceiptPath:'verification/receipt.json', verifierReceiptSha256:sha2,
      files:[{path:'manifest.json',sha256:sha},{path:'verification/receipt.json',sha256:sha2}] }
    fails(compiled['candidate-v1'],{...candidate,manifestPath:'../manifest.json'})
    fails(compiled['candidate-v1'],{...candidate,files:[{...candidate.files[0],path:'inventory/%2e%2e.json'},candidate.files[1]]})
    const shard = {schemaVersion:'shard-v1',service:'certifications',datasetVersion,shard:'a',records:[{id:'a',nested:{safe:true}}]}
    for (const bad of [{id:'a',nested:{Password:'x'}},{id:'a',nested:{credential:'x'}},{id:'a',nested:{prototype:'x'}}]) fails(compiled['shard-v1'],{...shard,records:[bad]})
    let nested: unknown = 'leaf'
    for (let depth=0;depth<13;depth++) nested={safe:nested}
    fails(compiled['shard-v1'],{...shard,records:[{id:'a',nested}]})
    fails(compiled['active-pointer-v1'],{schemaVersion:'active-pointer-v1',service:'apartments',generatedAt,current:{datasetVersion:'..',manifestUrl:'/data-artifacts/apartments/../manifest.json',manifestSha256:sha},previous:null})
  })

  it('bounds every checked shard object, array, string, and depth level structurally', () => {
    const checked = schemaDocuments['shard-v1'] as { $defs?: Record<string,{maxProperties?:number,maxItems?:number,propertyNames?:{pattern?:string},anyOf?:{type?:string,maxLength?:number}[]}>, properties?: {records?:{maxItems?:number}} }
    expect(checked.properties?.records?.maxItems).toBe(1_000_000)
    const definitions=Object.entries(checked.$defs ?? {})
    const objects=definitions.filter(([name])=>name.startsWith('public-object-'))
    const arrays=definitions.filter(([name])=>name.startsWith('public-array-'))
    const values=definitions.filter(([name])=>name.startsWith('public-value-'))
    expect(objects).toHaveLength(13)
    expect(arrays).toHaveLength(12)
    expect(values).toHaveLength(13)
    for (const [,level] of objects) {
      expect(level.maxProperties).toBe(256)
      expect(level.propertyNames?.pattern).toBeTruthy()
    }
    for (const [,level] of arrays) expect(level.maxItems).toBe(1000)
    for (const [,level] of values) expect(level.anyOf?.find(branch=>branch.type==='string')?.maxLength).toBe(10_000)
  })

  it('safeParse rejects a 5,000-level shard in a standalone process without throwing', () => {
    const source = `import { shardSchema } from './src/dataAtlas/contracts.ts';let nested='leaf';for(let i=0;i<5000;i++)nested={safe:nested};const value={schemaVersion:'shard-v1',service:'certifications',datasetVersion:'${datasetVersion}',shard:'a',records:[{id:'a',nested}]};const result=shardSchema.safeParse(value);console.log(String(result.success));`
    const probe=spawnSync(process.execPath,['--experimental-strip-types','--input-type=module','--eval',source],{cwd:resolve(root,'community-app'),encoding:'utf8',timeout:10_000})
    expect({status:probe.status,signal:probe.signal,stderr:probe.stderr,stdout:probe.stdout.trim()}).toEqual({status:0,signal:null,stderr:'',stdout:'false'})
  })
})

it('accepts versioned production staged metadata and an independent general calendar', async () => {
  const contracts = await import('./contracts')
  expect(contracts.certificationStagedMetadataSchema.parse({ schemaVersion: 'certification-staged-metadata-v1', id: `hrdkorea-15082998-${'a'.repeat(32)}`, identifierKind: 'derived-source-row-key-v1', name: '정보처리기사', qualificationType: '국가기술자격', seriesName: '정보기술', sourceRefs: ['hrdkorea-ntq-current-items-file'], sourceObservedAt: '2026-12-07T00:00:00Z', coverage: { metadata: 'collected', itemSchedules: 'not_collected', fees: 'not_collected', statistics: 'not_collected' } })).toHaveProperty('seriesName', '정보기술')
  const phase = { registrationStart: null, registrationEnd: null, examStart: null, examEnd: null, resultDate: null }
  const calendar = contracts.certificationGeneralCalendarSchema.parse({ schemaVersion: 'certification-general-calendar-v1', year: 2026, binding: 'general-not-item-specific', sourceRefs: ['hrdkorea-ntq-general-schedule-2026'], sourceObservedAt: '2026-12-07T00:00:00Z', entries: [
    { description: '국가기술자격 기능사 (2026년도 제0회)', round: 0, qualificationTypeCode: 'T', qualificationTypeName: '국가기술자격', written: phase, practicalOrInterview: phase },
    { description: '국가기술자격 기능사 (2026년도 제201회)', round: 201, qualificationTypeCode: 'T', qualificationTypeName: '국가기술자격', written: phase, practicalOrInterview: phase },
  ] })
  expect(calendar).toHaveProperty('binding', 'general-not-item-specific')
  expect(calendar.entries.map((entry) => entry.round)).toEqual([0, 201])
})
