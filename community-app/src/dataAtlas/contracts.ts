import { z } from 'zod'

const MAX_TEXT = 512
const MAX_ID = 128
const MAX_SOURCES = 64
const MAX_RECORDS = 1_000_000
const text = (max = MAX_TEXT) => z.string().trim().min(1).max(max)
const nullableText = (max = MAX_TEXT) => z.string().trim().max(max).nullable()
const id = text(MAX_ID)
const sha256 = z.string().regex(/^[a-f0-9]{64}$/)
const timestamp = z.iso.datetime({ offset: true }).max(40)
const date = z.iso.date()
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)
const service = z.enum(['company-employment', 'certifications', 'apartments', 'support-programs', 'medical-costs'])
const releaseState = z.enum(['available', 'unavailable', 'corrupt'])
const freshnessState = z.enum(['fresh', 'stale', 'expired'])
const recordState = z.enum(['in_scope', 'out_of_scope', 'not_collected', 'not_reported'])
const valueState = z.enum(['reported_value', 'reported_zero', 'missing', 'withheld', 'invalid'])
export const serviceSchema = service
export const releaseStateSchema = releaseState
export const freshnessStateSchema = freshnessState
export const recordStateSchema = recordState
export const valueStateSchema = valueState
export type Service = z.infer<typeof serviceSchema>
export type ReleaseState = z.infer<typeof releaseStateSchema>
export type FreshnessState = z.infer<typeof freshnessStateSchema>
export type RecordState = z.infer<typeof recordStateSchema>
const path = z.string().min(1).max(512).superRefine((value, ctx) => {
  const hasControl = Array.from(value).some(character => {
    const code = character.charCodeAt(0)
    return code <= 31 || code === 127
  })
  if (value.startsWith('/') || value.includes('\\') || /[%?#]/.test(value) || hasControl || value.split('/').some(part => part === '' || part === '.' || part === '..')) ctx.addIssue({ code: 'custom', message: 'unsafe relative POSIX path' })
})

const absoluteArtifactPath = z.string().min(1).max(768).regex(/^\/data-artifacts\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/manifest\.json$/)
const httpsUrl = z.url().max(2048).superRefine((value, ctx) => {
  const parsed = new URL(value)
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) ctx.addIssue({ code: 'custom', message: 'credential-free HTTPS URL required' })
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '')
  const localName = host === 'localhost' || host.endsWith('.localhost') || !host.includes('.')
  const literalAddress = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || (host.startsWith('[') && host.endsWith(']'))
  if (localName || literalAddress) ctx.addIssue({ code: 'custom', message: 'external dotted hostname required' })
})
export const sha256Schema = sha256
export const safeRelativePathSchema = path
export const httpsUrlSchema = httpsUrl
export type Sha256 = z.infer<typeof sha256Schema>
export type SafeRelativePath = z.infer<typeof safeRelativePathSchema>

function sortedUnique(schema = id, min = 0, max = MAX_SOURCES) {
  return z.array(schema).min(min).max(max).superRefine((values, ctx) => {
    for (let i = 1; i < values.length; i++) if (!(values[i - 1] < values[i])) ctx.addIssue({ code: 'custom', message: 'must be sorted and unique', path: [i] })
  })
}
const sourceRefs = sortedUnique(id)

export const sourcedNumberSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('reported_value'), value: z.number().finite().refine(v => v !== 0), unit: text(64), sourceRefs: sortedUnique(id, 1) }),
  z.strictObject({ status: z.literal('reported_zero'), value: z.literal(0), unit: text(64), sourceRefs: sortedUnique(id, 1) }),
  z.strictObject({ status: z.enum(['missing', 'withheld', 'invalid']), value: z.null(), unit: nullableText(64), sourceRefs }),
])
export type SourcedNumber = z.infer<typeof sourcedNumberSchema>

type NumericSemantics = { label: string, integer?: boolean, max?: number }
// Service meanings are runtime refinements: SourcedNumber's frozen wire shape is unchanged.
function requireNonnegative(value: SourcedNumber, ctx: z.RefinementCtx, path: (string | number)[], semantics: NumericSemantics): void {
  if (value.value === null) return
  if (value.value < 0) ctx.addIssue({code:'custom',message:`${semantics.label} must be nonnegative`,path})
  if (semantics.integer && !Number.isInteger(value.value)) ctx.addIssue({code:'custom',message:`${semantics.label} must be an integer`,path})
  if (semantics.max !== undefined && value.value > semantics.max) ctx.addIssue({code:'custom',message:`${semantics.label} exceeds maximum`,path})
}

function compareTuple(left: readonly string[], right: readonly string[]): number {
  for (let i=0;i<left.length;i++) {
    if (left[i] < right[i]) return -1
    if (left[i] > right[i]) return 1
  }
  return 0
}

const pageReceiptFields = { path, datasetVersion: id, recordId: id, recordSha256: sha256, htmlSha256: sha256 }
export const pageReceiptSchema = z.strictObject(pageReceiptFields)
export type PageReceipt = z.infer<typeof pageReceiptSchema>

const fileDescriptor = z.strictObject({ path, sha256, byteCount: z.number().int().positive().max(Number.MAX_SAFE_INTEGER), recordCount: z.number().int().nonnegative().max(MAX_RECORDS), schemaVersion: id })
const freshnessPolicy = z.strictObject({ staleAfterDays: z.number().int().nonnegative().max(3650), expireAfterDays: z.number().int().positive().max(3650) }).refine(v => v.expireAfterDays >= v.staleAfterDays, 'expiry precedes staleness')
export const manifestSchema = z.strictObject({
  schemaVersion: z.literal('manifest-v1'), service, datasetVersion: id, generatedAt: timestamp, sourceObservedAt: timestamp.nullable(), sources: sortedUnique(id, 1),
  scopeText: text(4000), coverage: sortedUnique(text(256), 0, 256), exclusions: sortedUnique(text(256), 0, 256), freshnessPolicy,
  releaseState, freshnessState, recordCount: z.number().int().nonnegative().max(MAX_RECORDS), schemaSha256: sha256,
  generatorVersion: text(64), generatorCommit: sha256, previousDatasetVersion: id.nullable(), files: z.array(fileDescriptor).max(10_000), pages: z.array(pageReceiptSchema).max(10_000),
}).superRefine((value, ctx) => {
  const sorted = (values: string[], field: string) => { for (let i=1;i<values.length;i++) if (!(values[i-1] < values[i])) ctx.addIssue({code:'custom',message:`${field} must be sorted and unique`,path:[field,i]}) }
  sorted(value.files.map(v=>v.path),'files'); sorted(value.pages.map(v=>v.path),'pages')
  if (value.pages.some(v=>v.datasetVersion !== value.datasetVersion)) ctx.addIssue({code:'custom',message:'page dataset mismatch',path:['pages']})
  if (value.files.some(v=>v.path === 'manifest.json')) ctx.addIssue({code:'custom',message:'manifest inventory excludes itself',path:['files']})
})
export type Manifest = z.infer<typeof manifestSchema>

const inventoryPin = z.strictObject({ path, sha256 })
export const candidateSchema = z.strictObject({
  schemaVersion:z.literal('candidate-v1'),service,datasetVersion:id,generatedAt:timestamp,sources:sortedUnique(id,1),sourceDecisionSetSha256:sha256,
  manifestPath:path,manifestSha256:sha256,verifierReceiptPath:path,verifierReceiptSha256:sha256,files:z.array(inventoryPin).min(2).max(10_000),
}).superRefine((v,ctx)=>{
  for(let i=1;i<v.files.length;i++) if(!(v.files[i-1].path < v.files[i].path)) ctx.addIssue({code:'custom',message:'files sorted unique',path:['files',i]})
  const exact=(p:string,h:string)=>v.files.filter(f=>f.path===p&&f.sha256===h).length===1
  if(!exact(v.manifestPath,v.manifestSha256)) ctx.addIssue({code:'custom',message:'manifest binding mismatch'})
  if(!exact(v.verifierReceiptPath,v.verifierReceiptSha256)) ctx.addIssue({code:'custom',message:'verifier binding mismatch'})
  if(v.files.some(f=>/candidate(?:-v1)?\.json$/.test(f.path))) ctx.addIssue({code:'custom',message:'candidate inventory excludes itself'})
})
export type Candidate = z.infer<typeof candidateSchema>

const indexRecord = z.strictObject({id,shard:path,label:text(256),searchTokens:sortedUnique(text(128),0,32)})
export const searchIndexSchema = z.strictObject({schemaVersion:z.literal('search-index-v1'),service,datasetVersion:id,records:z.array(indexRecord).max(MAX_RECORDS)}).superRefine((v,ctx)=>{
  for(let i=1;i<v.records.length;i++) if(!(v.records[i-1].id < v.records[i].id)) ctx.addIssue({code:'custom',message:'records sorted unique',path:['records',i,'id']})
})
export type SearchIndex = z.infer<typeof searchIndexSchema>

const forbiddenKey = /^(?:__proto__|prototype|constructor|password|passwd|secret|token|api[-_]?key|authorization|credential|private[-_]?key)$/i
// JSON Schema bounds each public value. Depth, key-count, key safety, ordering,
// uniqueness, and cross-field bindings remain runtime refinements and are mutation-tested.
const publicJsonValue: z.ZodType<unknown> = z.lazy(()=>z.union([z.string().max(10_000),z.number().finite(),z.boolean(),z.null(),z.array(publicJsonValue).max(1000),z.record(z.string().min(1).max(128),publicJsonValue)]))
function inspectPublic(value: unknown, ctx: z.RefinementCtx, depth=0): void {
  if(depth>12){ctx.addIssue({code:'custom',message:'public JSON depth exceeded'});return}
  if(Array.isArray(value)){value.forEach(v=>inspectPublic(v,ctx,depth+1));return}
  if(value&&typeof value==='object'){
    const entries=Object.entries(value); if(entries.length>256)ctx.addIssue({code:'custom',message:'too many public JSON keys'})
    for(const [key,v] of entries){if(key.startsWith('_')||forbiddenKey.test(key))ctx.addIssue({code:'custom',message:'unsafe public JSON key'});inspectPublic(v,ctx,depth+1)}
  }
}
const publicRecord = z.record(z.string().min(1).max(128),publicJsonValue).and(z.object({id})).superRefine(inspectPublic)
export const shardSchema = z.strictObject({schemaVersion:z.literal('shard-v1'),service,datasetVersion:id,shard:id,records:z.array(publicRecord).max(MAX_RECORDS)}).superRefine((v,ctx)=>{
  for(let i=1;i<v.records.length;i++) if(!((v.records[i-1] as {id:string}).id < (v.records[i] as {id:string}).id))ctx.addIssue({code:'custom',message:'records sorted unique',path:['records',i,'id']})
})
export type Shard = z.infer<typeof shardSchema>

const pointerBinding = z.strictObject({datasetVersion:id,manifestUrl:absoluteArtifactPath,manifestSha256:sha256})
export const activePointerSchema = z.strictObject({schemaVersion:z.literal('active-pointer-v1'),service,generatedAt:timestamp,current:pointerBinding,previous:pointerBinding.nullable()}).superRefine((v,ctx)=>{
  const expected=(b:z.infer<typeof pointerBinding>)=>`/data-artifacts/${v.service}/${b.datasetVersion}/manifest.json`
  if(v.current.manifestUrl!==expected(v.current))ctx.addIssue({code:'custom',message:'current URL binding mismatch'})
  if(v.previous){if(v.previous.manifestUrl!==expected(v.previous))ctx.addIssue({code:'custom',message:'previous URL binding mismatch'});if(v.previous.datasetVersion===v.current.datasetVersion)ctx.addIssue({code:'custom',message:'current and previous must differ'})}
})
export type ActivePointer = z.infer<typeof activePointerSchema>

export const verifierReceiptSchema = z.strictObject({schemaVersion:z.literal('verifier-receipt-v1'),service,datasetVersion:id,manifestSha256:sha256,verifiedAt:timestamp,verifierVersion:text(64),status:z.literal('verified'),totals:z.strictObject({files:z.number().int().nonnegative().max(10_000),pages:z.number().int().nonnegative().max(10_000),records:z.number().int().nonnegative().max(MAX_RECORDS),bytes:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)}),performance:z.strictObject({durationMs:z.number().nonnegative().finite().max(86_400_000),peakMemoryBytes:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)})})
export type VerifierReceipt = z.infer<typeof verifierReceiptSchema>

export const sourceReviewRequestSchema = z.strictObject({schemaVersion:z.literal('source-review-request-v1'),sourceId:id,locator:httpsUrl,snapshotSha256:sha256,observedAt:timestamp,implementerActor:id,reviewRuleVersion:text(64),status:z.literal('draft')})
export type SourceReviewRequest = z.infer<typeof sourceReviewRequestSchema>
const permissions = z.strictObject({storeRaw:z.boolean(),quote:z.boolean(),summarize:z.boolean(),normalize:z.boolean(),derive:z.boolean(),redistribute:z.boolean()})
const terms = z.strictObject({url:httpsUrl,observedAt:timestamp,bodySha256:sha256})
export const sourceReviewDecisionSchema = z.strictObject({schemaVersion:z.literal('source-review-decision-v1'),sourceId:id,requestSha256:sha256,snapshotSha256:sha256,reviewerActor:id,decidedAt:timestamp,reviewRuleVersion:text(64),status:z.enum(['approved','blocked','retired']),permissions,terms,attribution:text(1000),notes:nullableText(4000)})
export type SourceReviewDecision = z.infer<typeof sourceReviewDecisionSchema>
const decisionEntry=z.strictObject({sourceId:id,decisionPath:path,decisionSha256:sha256})
export const sourceDecisionSetSchema=z.strictObject({schemaVersion:z.literal('source-decision-set-v1'),service,generatedAt:timestamp,entries:z.array(decisionEntry).min(1).max(64)}).superRefine((v,ctx)=>{for(let i=1;i<v.entries.length;i++)if(!(v.entries[i-1].sourceId<v.entries[i].sourceId))ctx.addIssue({code:'custom',message:'entries sorted unique',path:['entries',i]})})
export type SourceDecisionSet=z.infer<typeof sourceDecisionSetSchema>

const common = {id,recordState,sourceRefs,sourceObservedAt:timestamp.nullable(),sourcePayloadSha256:sha256,projectionSha256:sha256,licenseRefs:sortedUnique(id,0,64)}
const employee=z.strictObject({gender:text(64),businessSegment:text(128),employmentType:text(64),employeeCount:sourcedNumberSchema,averageTenureYears:sourcedNumberSchema,annualPayroll:sourcedNumberSchema,averageAnnualPay:sourcedNumberSchema}).superRefine((v,ctx)=>{
  requireNonnegative(v.employeeCount,ctx,['employeeCount','value'],{label:'employee count',integer:true})
  requireNonnegative(v.averageTenureYears,ctx,['averageTenureYears','value'],{label:'average tenure'})
  requireNonnegative(v.annualPayroll,ctx,['annualPayroll','value'],{label:'annual payroll'})
  requireNonnegative(v.averageAnnualPay,ctx,['averageAnnualPay','value'],{label:'average annual pay'})
})
export const companyEmploymentSchema=z.strictObject({schemaVersion:z.literal('company-employment-v1'),...common,companyId:id,reportId:id,reportType:text(64),reportPeriodStart:date,reportPeriodEnd:date,correctedReportId:id.nullable(),employees:z.array(employee).min(1).max(10_000),unsupportedFields:sortedUnique(text(256),0,256)}).superRefine((v,ctx)=>{
  if(v.reportPeriodStart>v.reportPeriodEnd)ctx.addIssue({code:'custom',message:'report date order'})
  for(let i=1;i<v.employees.length;i++)if(compareTuple([v.employees[i-1].businessSegment,v.employees[i-1].gender,v.employees[i-1].employmentType],[v.employees[i].businessSegment,v.employees[i].gender,v.employees[i].employmentType])>=0)ctx.addIssue({code:'custom',message:'employees must be sorted and unique',path:['employees',i]})
})
export type CompanyEmployment=z.infer<typeof companyEmploymentSchema>

const stage=z.strictObject({stage:z.enum(['written','practical','interview']),applicationStart:date.nullable(),applicationEnd:date.nullable(),examDate:date.nullable(),resultDate:date.nullable()}).superRefine((v,ctx)=>{const d=[v.applicationStart,v.applicationEnd,v.examDate,v.resultDate].filter((x):x is string=>x!==null);for(let i=1;i<d.length;i++)if(d[i-1]>d[i])ctx.addIssue({code:'custom',message:'stage date order'})})
const PASS_RATE_ROUNDING_TOLERANCE = 0.1
const annualStats=z.strictObject({applicants:sourcedNumberSchema,passed:sourcedNumberSchema,passRate:sourcedNumberSchema}).superRefine((v,ctx)=>{
  requireNonnegative(v.applicants,ctx,['applicants','value'],{label:'applicants',integer:true})
  requireNonnegative(v.passed,ctx,['passed','value'],{label:'passed',integer:true})
  requireNonnegative(v.passRate,ctx,['passRate','value'],{label:'pass rate',max:100})
  if(v.applicants.value!==null&&v.passed.value!==null&&v.passed.value>v.applicants.value)ctx.addIssue({code:'custom',message:'passed exceeds applicants'})
  if(v.applicants.value===0&&v.passRate.value!==null)ctx.addIssue({code:'custom',message:'numeric pass rate requires applicants'})
  if(v.applicants.value!==null&&v.applicants.value>0&&v.passed.value!==null&&v.passRate.value!==null){
    const expected=v.passed.value/v.applicants.value*100
    if(Math.abs(v.passRate.value-expected)>PASS_RATE_ROUNDING_TOLERANCE+Number.EPSILON*100)ctx.addIssue({code:'custom',message:'pass rate inconsistent within 0.1 percentage point',path:['passRate','value']})
  }
})
export const certificationSchema=z.strictObject({schemaVersion:z.literal('certification-v1'),...common,certificationCode:id,name:text(256),grade:text(128),field:text(128),year:z.number().int().min(1900).max(2200),session:z.number().int().positive().max(100),stages:z.array(stage).min(1).max(3),fee:sourcedNumberSchema,annualStats,officialUrl:httpsUrl}).superRefine((v,ctx)=>{
  requireNonnegative(v.fee,ctx,['fee','value'],{label:'fee'})
  const rank={written:0,practical:1,interview:2}
  for(let i=1;i<v.stages.length;i++)if(rank[v.stages[i-1].stage]>=rank[v.stages[i].stage])ctx.addIssue({code:'custom',message:'stages must follow lifecycle order and be unique',path:['stages',i]})
})
export type Certification=z.infer<typeof certificationSchema>

const apartmentCost=z.strictObject({kind:text(128),amountTotal:sourcedNumberSchema,amountPerArea:sourcedNumberSchema}).superRefine((v,ctx)=>{
  requireNonnegative(v.amountTotal,ctx,['amountTotal','value'],{label:'total amount'})
  requireNonnegative(v.amountPerArea,ctx,['amountPerArea','value'],{label:'amount per area'})
})
const cohort=z.strictObject({region:text(128),householdBand:text(64),areaBand:text(64),heatingType:text(64),month,algorithmVersion:text(64),sampleSize:z.number().int().nonnegative().max(MAX_RECORDS),median:z.number().finite().nonnegative().nullable()}).superRefine((v,ctx)=>{
  if(v.sampleSize<10&&v.median!==null)ctx.addIssue({code:'custom',message:'small cohort median must be null'})
  if(v.sampleSize>=10&&v.median===null)ctx.addIssue({code:'custom',message:'qualified cohort median required'})
})
export const apartmentCostSchema=z.strictObject({schemaVersion:z.literal('apartment-cost-v1'),...common,apartmentId:id,name:text(256),region:text(128),referenceMonth:month,householdCount:z.number().int().nonnegative().max(MAX_RECORDS),floorArea:z.number().positive().finite().max(100_000),heatingType:text(64),useApprovalDate:date,costs:z.array(apartmentCost).min(1).max(256),cohort,comparison:z.enum(['below_median','at_median','above_median','insufficient_sample'])}).superRefine((v,ctx)=>{
  if(v.referenceMonth!==v.cohort.month)ctx.addIssue({code:'custom',message:'cohort month mismatch'})
  if(v.cohort.sampleSize<10&&v.comparison!=='insufficient_sample')ctx.addIssue({code:'custom',message:'small cohort comparison unavailable'})
  if(v.cohort.sampleSize>=10&&v.comparison==='insufficient_sample')ctx.addIssue({code:'custom',message:'qualified cohort comparison required'})
  for(let i=1;i<v.costs.length;i++)if(!(v.costs[i-1].kind<v.costs[i].kind))ctx.addIssue({code:'custom',message:'costs must be sorted and unique',path:['costs',i]})
})
export type ApartmentCost=z.infer<typeof apartmentCostSchema>

const derivedSupport=z.strictObject({summary:nullableText(2000),tags:sortedUnique(text(64),0,64),status:z.enum(['derived','not_allowed','not_available']),derivationAllowed:z.boolean()}).superRefine((v,ctx)=>{
  if(!v.derivationAllowed&&(v.status!=='not_allowed'||v.summary!==null||v.tags.length!==0))ctx.addIssue({code:'custom',message:'derivation-disabled state contradiction'})
  if(v.derivationAllowed&&v.status==='derived'&&(v.summary===null||v.summary.trim()===''))ctx.addIssue({code:'custom',message:'derived summary required'})
  if(v.derivationAllowed&&v.status==='not_available'&&(v.summary!==null||v.tags.length!==0))ctx.addIssue({code:'custom',message:'unavailable derived content forbidden'})
  if(v.derivationAllowed&&v.status==='not_allowed')ctx.addIssue({code:'custom',message:'derived status contradiction'})
})
export const supportProgramSchema=z.strictObject({schemaVersion:z.literal('support-program-v1'),...common,programId:id,title:text(256),leadAgency:text(256),executingAgency:text(256),fields:sortedUnique(text(128),1,64),applicationStart:date.nullable(),applicationEnd:date.nullable(),officialEligibility:text(10_000),derived:derivedSupport,applicationMethod:text(2000),officialUrl:httpsUrl,region:text(128),lastCheckedAt:timestamp,lineageIds:sortedUnique(id,1,64)}).refine(v=>v.applicationStart===null||v.applicationEnd===null||v.applicationStart<=v.applicationEnd,{message:'application date order'})
export type SupportProgram=z.infer<typeof supportProgramSchema>

const numericRange=z.strictObject({min:z.number().finite().nonnegative(),max:z.number().finite().nonnegative()}).refine(v=>v.min<=v.max,{message:'range order'})
const medicalDerived=z.strictObject({comparable:z.boolean(),sampleSize:z.number().int().nonnegative().max(MAX_RECORDS),median:z.number().finite().nonnegative().nullable(),range:numericRange.nullable()}).superRefine((v,ctx)=>{if((!v.comparable||v.sampleSize<10)&&(v.median!==null||v.range!==null))ctx.addIssue({code:'custom',message:'aggregate outputs forbidden'});if(v.comparable&&v.sampleSize>=10&&(v.median===null||v.range===null))ctx.addIssue({code:'custom',message:'aggregate outputs required'});if(v.median!==null&&v.range&&(v.median<v.range.min||v.median>v.range.max))ctx.addIssue({code:'custom',message:'median outside range'})})
export const medicalCostSchema=z.strictObject({schemaVersion:z.literal('medical-cost-v1'),...common,institutionId:id,institutionName:text(256),institutionType:text(128),region:text(128),standardItemCode:id,standardItemName:text(256),institutionItemName:text(256),condition:nullableText(1000),material:nullableText(1000),method:nullableText(1000),effectiveStart:date,effectiveEnd:date.nullable(),reportedPrice:sourcedNumberSchema,reportedMin:sourcedNumberSchema,reportedMax:sourcedNumberSchema,derived:medicalDerived,officialUrl:httpsUrl,institutionUrl:httpsUrl}).superRefine((v,ctx)=>{
  requireNonnegative(v.reportedPrice,ctx,['reportedPrice','value'],{label:'reported price'})
  requireNonnegative(v.reportedMin,ctx,['reportedMin','value'],{label:'reported minimum'})
  requireNonnegative(v.reportedMax,ctx,['reportedMax','value'],{label:'reported maximum'})
  if(v.effectiveEnd!==null&&v.effectiveStart>v.effectiveEnd)ctx.addIssue({code:'custom',message:'effective date order'});const min=v.reportedMin.value,max=v.reportedMax.value,price=v.reportedPrice.value;if(min!==null&&max!==null&&min>max)ctx.addIssue({code:'custom',message:'reported range order'});if(price!==null&&min!==null&&max!==null&&(price<min||price>max))ctx.addIssue({code:'custom',message:'price outside range'})
})
export type MedicalCost=z.infer<typeof medicalCostSchema>

const schemaMap = {
  'manifest-v1':manifestSchema,'candidate-v1':candidateSchema,'search-index-v1':searchIndexSchema,'shard-v1':shardSchema,'page-receipt-v1':pageReceiptSchema,'active-pointer-v1':activePointerSchema,'verifier-receipt-v1':verifierReceiptSchema,'source-review-request-v1':sourceReviewRequestSchema,'source-review-decision-v1':sourceReviewDecisionSchema,'source-decision-set-v1':sourceDecisionSetSchema,'company-employment-v1':companyEmploymentSchema,'certification-v1':certificationSchema,'apartment-cost-v1':apartmentCostSchema,'support-program-v1':supportProgramSchema,'medical-cost-v1':medicalCostSchema,
} as const
export type SchemaDocumentName=keyof typeof schemaMap
export const schemaDocuments=Object.fromEntries(Object.entries(schemaMap).map(([name,schema])=>{
  const document=z.toJSONSchema(schema,{io:'input',unrepresentable:'any'}) as Record<string,unknown>
  document.$schema='https://json-schema.org/draft/2020-12/schema';document.$id=`https://breadlab.dev/data-atlas/schemas/${name}.schema.json`;document.title=name
  return [name,document]
})) as Record<SchemaDocumentName,Record<string,unknown>>
