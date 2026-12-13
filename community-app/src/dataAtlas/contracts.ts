import { z } from 'zod'

const MAX_TEXT = 512
const MAX_ID = 128
const MAX_SOURCES = 64
const MAX_RECORDS = 1_000_000
const CANONICAL_TEXT_PATTERN = '^(?!\\s)(?![\\s\\S]*\\s$)[\\s\\S]+$'
const text = (max = MAX_TEXT) => z.string().min(1).max(max).regex(new RegExp(CANONICAL_TEXT_PATTERN))
const nullableText = (max = MAX_TEXT) => text(max).nullable()
const id = text(MAX_ID)
const datasetVersion = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/)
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
const SAFE_PATH_PATTERN = '^(?!/)(?!.*[\\\\%?#])(?![\\s\\S]*[\\u0000-\\u001F\\u007F])(?!(?:.*\\/)?(?:\\.|\\.\\.)(?:\\/|$))(?!.*\\/\\/).+$'
const ABSOLUTE_POSIX_PATH_PATTERN = '^/(?!.*[\\\\\\u0000-\\u001F\\u007F])(?!(?:.*\\/)?(?:\\.|\\.\\.)(?:\\/|$))(?!.*\\/\\/)[^/].*$'
const path = z.string().min(1).max(512).regex(new RegExp(SAFE_PATH_PATTERN))
const absolutePosixPath = z.string().min(2).max(4096).regex(new RegExp(ABSOLUTE_POSIX_PATH_PATTERN))
export const compareCodeUnits = (left: string, right: string): number => left < right ? -1 : left > right ? 1 : 0

const absoluteArtifactPath = z.string().min(1).max(768).regex(/^\/data-artifacts\/(?:company-employment|certifications|apartments|support-programs|medical-costs)\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}\/manifest\.json$/)
const HTTPS_URL_PATTERN = '^https://(?![^/?#]*@)(?!(?:[^./?#]+\\.)*[lL][oO][cC][aA][lL][hH][oO][sS][tT](?::\\d+)?(?:[/?#]|$))(?!(?:\\d{1,3}\\.){3}\\d{1,3}(?::\\d+)?(?:[/?#]|$))(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\\.)+[A-Za-z](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?::\\d+)?(?:[/?#]|$)'
const httpsUrl = z.intersection(z.url().max(2048), z.string().regex(new RegExp(HTTPS_URL_PATTERN))).superRefine((value, ctx) => {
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
    for (let i = 1; i < values.length; i++) if (compareCodeUnits(values[i - 1], values[i]) >= 0) ctx.addIssue({ code: 'custom', message: 'must be sorted and unique', path: [i] })
  })
}
const sourceRefs = sortedUnique(id)

const sourcedNumber = (reportedValue: z.ZodNumber) => z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('reported_value'), value: reportedValue, unit: text(64), sourceRefs: sortedUnique(id, 1) }),
  z.strictObject({ status: z.literal('reported_zero'), value: z.literal(0), unit: text(64), sourceRefs: sortedUnique(id, 1) }),
  z.strictObject({ status: z.enum(['missing', 'withheld', 'invalid']), value: z.null(), unit: nullableText(64), sourceRefs }),
])
export const sourcedNumberSchema = sourcedNumber(z.number().finite().refine(v => v !== 0))
const nonnegativeSourcedNumberSchema = sourcedNumber(z.number().finite().positive())
const nonnegativeIntegerSourcedNumberSchema = sourcedNumber(z.number().finite().int().positive())
const percentSourcedNumberSchema = sourcedNumber(z.number().finite().positive().max(100))
export type SourcedNumber = z.infer<typeof sourcedNumberSchema>

type NumericSemantics = { label: string, integer?: boolean, max?: number }
// Cross-field meanings remain runtime refinements; single-field domains are encoded above.
function requireNonnegative(value: SourcedNumber, ctx: z.RefinementCtx, path: (string | number)[], semantics: NumericSemantics): void {
  if (value.value === null) return
  if (value.value < 0) ctx.addIssue({code:'custom',message:`${semantics.label} must be nonnegative`,path})
  if (semantics.integer && !Number.isInteger(value.value)) ctx.addIssue({code:'custom',message:`${semantics.label} must be an integer`,path})
  if (semantics.max !== undefined && value.value > semantics.max) ctx.addIssue({code:'custom',message:`${semantics.label} exceeds maximum`,path})
}

function compareTuple(left: readonly string[], right: readonly string[]): number {
  for (let i=0;i<left.length;i++) {
    const comparison = compareCodeUnits(left[i], right[i])
    if (comparison !== 0) return comparison
  }
  return 0
}

const pageReceiptFields = { path, datasetVersion, recordId: id, recordSha256: sha256, htmlSha256: sha256 }
export const pageReceiptSchema = z.strictObject(pageReceiptFields)
export type PageReceipt = z.infer<typeof pageReceiptSchema>

const fileDescriptor = z.strictObject({ path, sha256, byteCount: z.number().int().positive().max(Number.MAX_SAFE_INTEGER), recordCount: z.number().int().nonnegative().max(MAX_RECORDS), schemaVersion: id })
const freshnessPolicy = z.strictObject({ staleAfterDays: z.number().int().nonnegative().max(3650), expireAfterDays: z.number().int().positive().max(3650) }).refine(v => v.expireAfterDays >= v.staleAfterDays, 'expiry precedes staleness')
export const manifestSchema = z.strictObject({
  schemaVersion: z.literal('manifest-v1'), service, datasetVersion, generatedAt: timestamp, sourceObservedAt: timestamp.nullable(), sources: sortedUnique(id, 1),
  scopeText: text(4000), coverage: sortedUnique(text(256), 0, 256), exclusions: sortedUnique(text(256), 0, 256), freshnessPolicy,
  releaseState, freshnessState, recordCount: z.number().int().nonnegative().max(MAX_RECORDS), schemaSha256: sha256,
  generatorVersion: text(64), generatorCommit: sha256, previousDatasetVersion: datasetVersion.nullable(), files: z.array(fileDescriptor).max(10_000), pages: z.array(pageReceiptSchema).max(10_000),
}).superRefine((value, ctx) => {
  const sorted = (values: string[], field: string) => { for (let i=1;i<values.length;i++) if (compareCodeUnits(values[i-1], values[i]) >= 0) ctx.addIssue({code:'custom',message:`${field} must be sorted and unique`,path:[field,i]}) }
  sorted(value.files.map(v=>v.path),'files'); sorted(value.pages.map(v=>v.path),'pages')
  if (value.pages.some(v=>v.datasetVersion !== value.datasetVersion)) ctx.addIssue({code:'custom',message:'page dataset mismatch',path:['pages']})
  if (value.files.some(v=>v.path === 'manifest.json')) ctx.addIssue({code:'custom',message:'manifest inventory excludes itself',path:['files']})
})
export type Manifest = z.infer<typeof manifestSchema>

const inventoryPin = z.strictObject({ path, sha256 })
export const candidateSchema = z.strictObject({
  schemaVersion:z.literal('candidate-v1'),service,datasetVersion,generatedAt:timestamp,sources:sortedUnique(id,1),sourceDecisionSetSha256:sha256,
  manifestPath:path,manifestSha256:sha256,verifierReceiptPath:path,verifierReceiptSha256:sha256,files:z.array(inventoryPin).min(2).max(10_000),
}).superRefine((v,ctx)=>{
  for(let i=1;i<v.files.length;i++) if(compareCodeUnits(v.files[i-1].path, v.files[i].path) >= 0) ctx.addIssue({code:'custom',message:'files sorted unique',path:['files',i]})
  const exact=(p:string,h:string)=>v.files.filter(f=>f.path===p&&f.sha256===h).length===1
  if(!exact(v.manifestPath,v.manifestSha256)) ctx.addIssue({code:'custom',message:'manifest binding mismatch'})
  if(!exact(v.verifierReceiptPath,v.verifierReceiptSha256)) ctx.addIssue({code:'custom',message:'verifier binding mismatch'})
  if(v.files.some(f=>/candidate(?:-v1)?\.json$/.test(f.path))) ctx.addIssue({code:'custom',message:'candidate inventory excludes itself'})
})
export type Candidate = z.infer<typeof candidateSchema>

const certificationSources=['hrdkorea-ntq-exam-fees','hrdkorea-ntq-exam-schedules','hrdkorea-ntq-qualification-metadata','hrdkorea-ntq-qualification-statistics'] as const
const certificationInputLabels=['compilation-receipt','page-0000','page-receipt','schema','search-index','shard-0000'] as const
const certificationDecisionPin=z.strictObject({sourceId:z.enum([...certificationSources,'hrdkorea-ntq-current-items-file','hrdkorea-ntq-general-schedule-2026']),decisionSha256:sha256})
const certificationInputInventoryPin=z.strictObject({path:z.union([z.enum([...certificationInputLabels,'calendar','calendar-page','schema-calendar']),z.string().regex(/^page-[0-9]{4}$/)]),sha256,byteCount:z.number().int().positive().max(Number.MAX_SAFE_INTEGER)})
const certificationPublicInventoryPin=z.strictObject({path,sha256,byteCount:z.number().int().positive().max(Number.MAX_SAFE_INTEGER)})
const certificationSourcePayloadPin=z.union([
  z.strictObject({sourceId:z.enum([...certificationSources,'hrdkorea-ntq-current-items-file']),payloadSha256:sha256}),
  z.strictObject({sourceId:z.literal('hrdkorea-ntq-general-schedule-2026'),payloadSha256s:z.array(sha256).min(1).max(100)}),
])
type CertificationProjectionWire={sources:string[],decisions:{sourceId:string,decisionSha256:string}[],sourcePayloadPins:({sourceId:string,payloadSha256:string}|{sourceId:string,payloadSha256s:string[]})[],inputInventory:{path:string,sha256:string,byteCount:number}[],publicInventory:{path:string,sha256:string,byteCount:number}[]}
export const certificationVerificationProjectionSchema=z.strictObject({
  schemaVersion:z.literal('certification-verification-projection-v1'),service:z.literal('certifications'),datasetVersion,generatedAt:timestamp,
  sources:sortedUnique(id,2,4),decisions:z.array(certificationDecisionPin).min(2).max(4),sourceDecisionSetSha256:sha256,sourceRegistrySha256:sha256,
  compilationReceiptSha256:sha256,pageReceiptSha256:sha256,records:z.number().int().positive().max(MAX_RECORDS),pages:z.number().int().positive().max(10_000),
  sourcePayloadPins:z.array(certificationSourcePayloadPin).min(1).max(4),
  inputInventory:z.array(certificationInputInventoryPin).min(6).max(10010),publicInventory:z.array(certificationPublicInventoryPin).min(4).max(10_000),
}).superRefine((v:CertificationProjectionWire,ctx:z.RefinementCtx)=>{
  const keyOf=(entry:{sourceId:string}|{path:string}):string=>'sourceId' in entry?entry.sourceId:entry.path
  for(const field of ['decisions','sourcePayloadPins','inputInventory','publicInventory'] as const)for(let i=1;i<v[field].length;i++){
    const left=keyOf(v[field][i-1]),right=keyOf(v[field][i])
    if(compareCodeUnits(left,right)>=0)ctx.addIssue({code:'custom',message:`${field} sorted unique`,path:[field,i]})
  }
  if(v.decisions.some((entry:{sourceId:string},index:number)=>entry.sourceId!==v.sources[index]))ctx.addIssue({code:'custom',message:'decision source coverage mismatch'})
})
export type CertificationVerificationProjection=z.infer<typeof certificationVerificationProjectionSchema>

const indexRecord = z.strictObject({id,shard:path,label:text(256),searchTokens:sortedUnique(text(128),0,32)})
export const searchIndexSchema = z.strictObject({schemaVersion:z.literal('search-index-v1'),service,datasetVersion,records:z.array(indexRecord).max(MAX_RECORDS)}).superRefine((v,ctx)=>{
  for(let i=1;i<v.records.length;i++) if(compareCodeUnits(v.records[i-1].id, v.records[i].id) >= 0) ctx.addIssue({code:'custom',message:'records sorted unique',path:['records',i,'id']})
})
export type SearchIndex = z.infer<typeof searchIndexSchema>

const caseInsensitivePattern = (value: string) => Array.from(value, character => /[a-z]/i.test(character) ? `[${character.toLowerCase()}${character.toUpperCase()}]` : character.replace(/[-\\]/g, '\\$&')).join('')
const forbiddenPublicKeys = ['__proto__','prototype','constructor','password','passwd','secret','token','api-key','api_key','apikey','authorization','credential','private-key','private_key','privatekey']
const PUBLIC_KEY_PATTERN = `^(?!_)(?!(?:${forbiddenPublicKeys.map(caseInsensitivePattern).join('|')})$)[\\s\\S]{1,128}$`
const publicKey = z.string().regex(new RegExp(PUBLIC_KEY_PATTERN))
const publicPrimitive = z.union([z.string().max(10_000),z.number().finite(),z.boolean(),z.null()])
const boundPublicObject = (value: z.ZodType<unknown>) => z.record(publicKey,value).superRefine((record,ctx)=>{
  if(Object.keys(record).length>256)ctx.addIssue({code:'custom',message:'too many public JSON keys'})
})
let publicJsonValue: z.ZodType<unknown> = publicPrimitive
for(let depth=0;depth<12;depth++) publicJsonValue=z.union([publicPrimitive,z.array(publicJsonValue).max(1000),boundPublicObject(publicJsonValue)])
const publicRecord = z.record(publicKey,publicJsonValue).superRefine((record,ctx)=>{
  if(Object.keys(record).length>256)ctx.addIssue({code:'custom',message:'too many public JSON keys'})
  if(!Object.hasOwn(record,'id')||!id.safeParse(record.id).success)ctx.addIssue({code:'custom',message:'public record id required',path:['id']})
})
export const shardSchema = z.strictObject({schemaVersion:z.literal('shard-v1'),service,datasetVersion,shard:id,records:z.array(publicRecord).max(MAX_RECORDS)}).superRefine((v,ctx)=>{
  for(let i=1;i<v.records.length;i++) if(compareCodeUnits((v.records[i-1] as {id:string}).id, (v.records[i] as {id:string}).id) >= 0)ctx.addIssue({code:'custom',message:'records sorted unique',path:['records',i,'id']})
})
export type Shard = z.infer<typeof shardSchema>

const pointerBinding = z.strictObject({datasetVersion,manifestUrl:absoluteArtifactPath,manifestSha256:sha256})
export const activePointerSchema = z.strictObject({schemaVersion:z.literal('active-pointer-v1'),service,generatedAt:timestamp,current:pointerBinding,previous:pointerBinding.nullable()}).superRefine((v,ctx)=>{
  const expected=(b:z.infer<typeof pointerBinding>)=>`/data-artifacts/${v.service}/${b.datasetVersion}/manifest.json`
  if(v.current.manifestUrl!==expected(v.current))ctx.addIssue({code:'custom',message:'current URL binding mismatch'})
  if(v.previous){if(v.previous.manifestUrl!==expected(v.previous))ctx.addIssue({code:'custom',message:'previous URL binding mismatch'});if(v.previous.datasetVersion===v.current.datasetVersion)ctx.addIssue({code:'custom',message:'current and previous must differ'})}
})
export type ActivePointer = z.infer<typeof activePointerSchema>

export const verifierReceiptSchema = z.strictObject({schemaVersion:z.literal('verifier-receipt-v1'),service,datasetVersion,manifestSha256:sha256,verifiedAt:timestamp,verifierVersion:text(64),status:z.literal('verified'),totals:z.strictObject({files:z.number().int().nonnegative().max(10_000),pages:z.number().int().nonnegative().max(10_000),records:z.number().int().nonnegative().max(MAX_RECORDS),bytes:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)}),performance:z.strictObject({durationMs:z.number().nonnegative().finite().max(86_400_000),peakMemoryBytes:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)})})
export type VerifierReceipt = z.infer<typeof verifierReceiptSchema>

export const sourceReviewRequestSchema = z.strictObject({schemaVersion:z.literal('source-review-request-v1'),sourceId:id,locator:httpsUrl,snapshotSha256:sha256,observedAt:timestamp,implementerActor:id,reviewRuleVersion:text(64),status:z.literal('draft')})
export type SourceReviewRequest = z.infer<typeof sourceReviewRequestSchema>
const permissions = z.strictObject({storeRaw:z.boolean(),quote:z.boolean(),summarize:z.boolean(),normalize:z.boolean(),derive:z.boolean(),redistribute:z.boolean()})
const terms = z.strictObject({url:httpsUrl,observedAt:timestamp,bodySha256:sha256})
export const sourceReviewDecisionSchema = z.strictObject({schemaVersion:z.literal('source-review-decision-v1'),sourceId:id,requestSha256:sha256,snapshotSha256:sha256,reviewerActor:id,decidedAt:timestamp,reviewRuleVersion:text(64),status:z.enum(['approved','blocked','retired']),permissions,terms,attribution:text(1000),notes:nullableText(4000)})
export type SourceReviewDecision = z.infer<typeof sourceReviewDecisionSchema>
const decisionEntry=z.strictObject({sourceId:id,decisionPath:absolutePosixPath,decisionSha256:sha256})
export const sourceDecisionSetSchema=z.strictObject({schemaVersion:z.literal('source-decision-set-v1'),service,generatedAt:timestamp,entries:z.array(decisionEntry).min(1).max(64)}).superRefine((v,ctx)=>{for(let i=1;i<v.entries.length;i++)if(compareCodeUnits(v.entries[i-1].sourceId,v.entries[i].sourceId)>=0)ctx.addIssue({code:'custom',message:'entries sorted unique',path:['entries',i]})})
export type SourceDecisionSet=z.infer<typeof sourceDecisionSetSchema>

const common = {id,recordState,sourceRefs,sourceObservedAt:timestamp.nullable(),sourcePayloadSha256:sha256,projectionSha256:sha256,licenseRefs:sortedUnique(id,0,64)}
const employee=z.strictObject({gender:text(64),businessSegment:text(128),employmentType:text(64),employeeCount:nonnegativeIntegerSourcedNumberSchema,averageTenureYears:nonnegativeSourcedNumberSchema,annualPayroll:nonnegativeSourcedNumberSchema,averageAnnualPay:nonnegativeSourcedNumberSchema}).superRefine((v,ctx)=>{
  requireNonnegative(v.employeeCount,ctx,['employeeCount','value'],{label:'employee count',integer:true})
  requireNonnegative(v.averageTenureYears,ctx,['averageTenureYears','value'],{label:'average tenure'})
  requireNonnegative(v.annualPayroll,ctx,['annualPayroll','value'],{label:'annual payroll'})
  requireNonnegative(v.averageAnnualPay,ctx,['averageAnnualPay','value'],{label:'average annual pay'})
})
const openDartReportId=z.string().length(14).regex(/^[0-9]{14}$/)
export const companyEmploymentSchema=z.strictObject({schemaVersion:z.literal('company-employment-v1'),...common,companyId:id,reportId:openDartReportId,reportType:text(64),reportPeriodStart:date,reportPeriodEnd:date,correctedReportId:openDartReportId.nullable(),employees:z.array(employee).min(1).max(10_000),unsupportedFields:sortedUnique(text(256),0,256)}).superRefine((v,ctx)=>{
  if(v.reportPeriodStart>v.reportPeriodEnd)ctx.addIssue({code:'custom',message:'report date order'})
  for(let i=1;i<v.employees.length;i++)if(compareTuple([v.employees[i-1].businessSegment,v.employees[i-1].gender,v.employees[i-1].employmentType],[v.employees[i].businessSegment,v.employees[i].gender,v.employees[i].employmentType])>=0)ctx.addIssue({code:'custom',message:'employees must be sorted and unique',path:['employees',i]})
})
export type CompanyEmployment=z.infer<typeof companyEmploymentSchema>

const PASS_RATE_ROUNDING_TOLERANCE = 0.1
const certificationStage=z.enum(['written','practical','interview'])
type CertificationStage='written'|'practical'|'interview'
type PartitionFreshness={state:z.infer<typeof freshnessState>,staleAfterHours:number,expireAfterHours:number}
type SchedulePartition={year:number,round:number,stage:CertificationStage,registrationStart:string|null,registrationEnd:string|null,examStart:string|null,examEnd:string|null,resultDate:string|null,sourceRefs:string[],sourceObservedAt:string,freshness:PartitionFreshness}
type StatisticsPartition={year:number,round:number,stage:CertificationStage,examinees:SourcedNumber,passed:SourcedNumber,passRate:SourcedNumber,sourceRefs:string[],sourceObservedAt:string,freshness:PartitionFreshness}
const scheduleFreshness=z.strictObject({state:freshnessState,staleAfterHours:z.literal(48),expireAfterHours:z.literal(168)})
const statisticsFreshness=z.strictObject({state:freshnessState,staleAfterHours:z.literal(9600),expireAfterHours:z.literal(19200)})
const schedulePartition=z.strictObject({year:z.number().int().min(1900).max(2200),round:z.number().int().positive().max(100),stage:certificationStage,registrationStart:date.nullable(),registrationEnd:date.nullable(),examStart:date.nullable(),examEnd:date.nullable(),resultDate:date.nullable(),sourceRefs:sortedUnique(id,1),sourceObservedAt:timestamp,freshness:scheduleFreshness}).superRefine((v:SchedulePartition,ctx:z.RefinementCtx)=>{const d=[v.registrationStart,v.registrationEnd,v.examStart,v.examEnd,v.resultDate].filter((x):x is string=>x!==null);for(let i=1;i<d.length;i++)if(d[i-1]>d[i])ctx.addIssue({code:'custom',message:'schedule date order'})})
const statisticsPartition=z.strictObject({year:z.number().int().min(1900).max(2200),round:z.number().int().positive().max(100),stage:certificationStage,examinees:nonnegativeIntegerSourcedNumberSchema,passed:nonnegativeIntegerSourcedNumberSchema,passRate:percentSourcedNumberSchema,sourceRefs:sortedUnique(id,1),sourceObservedAt:timestamp,freshness:statisticsFreshness}).superRefine((v:StatisticsPartition,ctx:z.RefinementCtx)=>{
  requireNonnegative(v.examinees,ctx,['examinees','value'],{label:'examinees',integer:true})
  requireNonnegative(v.passed,ctx,['passed','value'],{label:'passed',integer:true})
  requireNonnegative(v.passRate,ctx,['passRate','value'],{label:'pass rate',max:100})
  for(const field of ['examinees','passed'] as const)if(v[field].unit!==null&&v[field].unit!=='people')ctx.addIssue({code:'custom',message:`${field} unit must be people`,path:[field,'unit']})
  if(v.passRate.unit!==null&&v.passRate.unit!=='percent')ctx.addIssue({code:'custom',message:'pass rate unit must be percent',path:['passRate','unit']})
  if(v.examinees.value!==null&&v.passed.value!==null&&v.passed.value>v.examinees.value)ctx.addIssue({code:'custom',message:'passed exceeds examinees'})
  if(v.examinees.value===0&&v.passRate.value!==null)ctx.addIssue({code:'custom',message:'numeric pass rate requires examinees'})
  if(v.examinees.value!==null&&v.examinees.value>0&&v.passed.value!==null&&v.passRate.value!==null){
    const expected=v.passed.value/v.examinees.value*100
    if(Math.abs(v.passRate.value-expected)>PASS_RATE_ROUNDING_TOLERANCE+Number.EPSILON*100)ctx.addIssue({code:'custom',message:'pass rate inconsistent within 0.1 percentage point',path:['passRate','value']})
  }
})
type CertificationFee={stage:CertificationStage,amount:SourcedNumber,sourceRefs:string[],sourceObservedAt:string}
type CertificationRecord={schedulePartitions:SchedulePartition[],statisticsPartitions:StatisticsPartition[],fees:CertificationFee[]}
const certificationFee=z.strictObject({stage:certificationStage,amount:nonnegativeSourcedNumberSchema,sourceRefs:sortedUnique(id,1),sourceObservedAt:timestamp}).superRefine((v:CertificationFee,ctx:z.RefinementCtx)=>{requireNonnegative(v.amount,ctx,['amount','value'],{label:'fee'});if(v.amount.unit!==null&&v.amount.unit!=='KRW')ctx.addIssue({code:'custom',message:'fee unit must be KRW',path:['amount','unit']})})
const certificationTuple=(v:{year:number,round:number,stage:CertificationStage})=>[String(v.year).padStart(4,'0'),String(v.round).padStart(3,'0'),String({written:0,practical:1,interview:2}[v.stage])]
export const certificationSchema=z.strictObject({schemaVersion:z.literal('certification-v1'),...common,qualificationId:id,name:text(256),grade:text(128),jobField:text(128),schedulePartitions:z.array(schedulePartition).max(10_000),statisticsPartitions:z.array(statisticsPartition).max(10_000),fees:z.array(certificationFee).max(3),officialUrl:httpsUrl}).superRefine((v:CertificationRecord,ctx:z.RefinementCtx)=>{
  const rank={written:0,practical:1,interview:2}
  for(const field of ['schedulePartitions','statisticsPartitions'] as const)for(let i=1;i<v[field].length;i++)if(compareTuple(certificationTuple(v[field][i-1]),certificationTuple(v[field][i]))>=0)ctx.addIssue({code:'custom',message:`${field} must be sorted and unique`,path:[field,i]})
  for(let i=1;i<v.fees.length;i++)if(rank[v.fees[i-1].stage]>=rank[v.fees[i].stage])ctx.addIssue({code:'custom',message:'fees must be sorted and unique',path:['fees',i]})
})
export type Certification=z.infer<typeof certificationSchema>

const apartmentCost=z.strictObject({kind:text(128),amountTotal:nonnegativeSourcedNumberSchema,amountPerArea:nonnegativeSourcedNumberSchema}).superRefine((v,ctx)=>{
  requireNonnegative(v.amountTotal,ctx,['amountTotal','value'],{label:'total amount'})
  requireNonnegative(v.amountPerArea,ctx,['amountPerArea','value'],{label:'amount per area'})
})
const cohort=z.strictObject({region:text(128),householdBand:text(64),areaBand:text(64),heatingType:text(64),month,algorithmVersion:text(64),sampleSize:z.number().int().nonnegative().max(MAX_RECORDS),median:z.number().finite().nonnegative().nullable()}).superRefine((v,ctx)=>{
  if(v.sampleSize<10&&v.median!==null)ctx.addIssue({code:'custom',message:'small cohort median must be null'})
  if(v.sampleSize>=10&&v.median===null)ctx.addIssue({code:'custom',message:'qualified cohort median required'})
})
export const apartmentCostSchema=z.strictObject({schemaVersion:z.literal('apartment-cost-v1'),...common,apartmentId:id,name:text(256),region:text(128),referenceMonth:month,householdCount:z.number().int().nonnegative().max(MAX_RECORDS),floorArea:z.number().positive().finite().max(100_000),heatingType:text(64),useApprovalDate:date,costs:z.array(apartmentCost).min(1).max(256),cohort,comparison:z.enum(['below_median','at_median','above_median','insufficient_sample'])}).superRefine((v,ctx)=>{
  if(v.referenceMonth!==v.cohort.month)ctx.addIssue({code:'custom',message:'cohort month mismatch'})
  if(v.region!==v.cohort.region)ctx.addIssue({code:'custom',message:'cohort region mismatch'})
  if(v.heatingType!==v.cohort.heatingType)ctx.addIssue({code:'custom',message:'cohort heating type mismatch'})
  if(v.cohort.sampleSize<10&&v.comparison!=='insufficient_sample')ctx.addIssue({code:'custom',message:'small cohort comparison unavailable'})
  if(v.cohort.sampleSize>=10&&v.comparison==='insufficient_sample')ctx.addIssue({code:'custom',message:'qualified cohort comparison required'})
  for(let i=1;i<v.costs.length;i++)if(compareCodeUnits(v.costs[i-1].kind,v.costs[i].kind)>=0)ctx.addIssue({code:'custom',message:'costs must be sorted and unique',path:['costs',i]})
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
export const medicalCostSchema=z.strictObject({schemaVersion:z.literal('medical-cost-v1'),...common,institutionId:id,institutionName:text(256),institutionType:text(128),region:text(128),standardItemCode:id,standardItemName:text(256),institutionItemName:text(256),condition:nullableText(1000),material:nullableText(1000),method:nullableText(1000),effectiveStart:date,effectiveEnd:date.nullable(),reportedPrice:nonnegativeSourcedNumberSchema,reportedMin:nonnegativeSourcedNumberSchema,reportedMax:nonnegativeSourcedNumberSchema,derived:medicalDerived,officialUrl:httpsUrl,institutionUrl:httpsUrl}).superRefine((v,ctx)=>{
  requireNonnegative(v.reportedPrice,ctx,['reportedPrice','value'],{label:'reported price'})
  requireNonnegative(v.reportedMin,ctx,['reportedMin','value'],{label:'reported minimum'})
  requireNonnegative(v.reportedMax,ctx,['reportedMax','value'],{label:'reported maximum'})
  if(v.effectiveEnd!==null&&v.effectiveStart>v.effectiveEnd)ctx.addIssue({code:'custom',message:'effective date order'});const min=v.reportedMin.value,max=v.reportedMax.value,price=v.reportedPrice.value;if(min!==null&&max!==null&&min>max)ctx.addIssue({code:'custom',message:'reported range order'});if(price!==null&&min!==null&&max!==null&&(price<min||price>max))ctx.addIssue({code:'custom',message:'price outside range'})
})
export type MedicalCost=z.infer<typeof medicalCostSchema>

const schemaMap = {
  'manifest-v1':manifestSchema,'candidate-v1':candidateSchema,'certification-verification-projection-v1':certificationVerificationProjectionSchema,'search-index-v1':searchIndexSchema,'shard-v1':shardSchema,'page-receipt-v1':pageReceiptSchema,'active-pointer-v1':activePointerSchema,'verifier-receipt-v1':verifierReceiptSchema,'source-review-request-v1':sourceReviewRequestSchema,'source-review-decision-v1':sourceReviewDecisionSchema,'source-decision-set-v1':sourceDecisionSetSchema,'company-employment-v1':companyEmploymentSchema,'certification-v1':certificationSchema,'apartment-cost-v1':apartmentCostSchema,'support-program-v1':supportProgramSchema,'medical-cost-v1':medicalCostSchema,
} as const
export type SchemaDocumentName=keyof typeof schemaMap
const publicPrimitiveDocument = [{type:'string',maxLength:10_000},{type:'number'},{type:'boolean'},{type:'null'}]
function publicShardDefinitions(): Record<string,unknown> {
  const definitions: Record<string,unknown> = {'public-value-0':{anyOf:publicPrimitiveDocument}}
  for(let level=0;level<12;level++){
    definitions[`public-object-${level}`]={type:'object',maxProperties:256,propertyNames:{type:'string',pattern:PUBLIC_KEY_PATTERN},additionalProperties:{$ref:`#/$defs/public-value-${level}`}}
    definitions[`public-array-${level}`]={type:'array',maxItems:1000,items:{$ref:`#/$defs/public-value-${level}`}}
    definitions[`public-value-${level+1}`]={anyOf:[...publicPrimitiveDocument,{$ref:`#/$defs/public-array-${level}`},{$ref:`#/$defs/public-object-${level}`} ]}
  }
  definitions['public-object-12']={
    type:'object',maxProperties:256,propertyNames:{type:'string',pattern:PUBLIC_KEY_PATTERN},
    properties:{id:{type:'string',minLength:1,maxLength:MAX_ID,pattern:CANONICAL_TEXT_PATTERN}},required:['id'],additionalProperties:{$ref:'#/$defs/public-value-12'},
  }
  return definitions
}
export const schemaDocuments=Object.fromEntries(Object.entries(schemaMap).map(([name,schema])=>{
  const document=z.toJSONSchema(schema,{io:'input'}) as Record<string,unknown>
  if(name==='shard-v1'){
    const properties=document.properties as Record<string,unknown>
    properties.records={type:'array',maxItems:MAX_RECORDS,items:{$ref:'#/$defs/public-object-12'}}
    document.$defs=publicShardDefinitions()
  }
  if(name==='certification-v1'){
    const uniqueNames=new Set(['sourceRefs','licenseRefs','schedulePartitions','statisticsPartitions','fees'])
    const markUnique=(value:unknown,key=''):void=>{
      if(!value||typeof value!=='object')return
      const object=value as Record<string,unknown>
      if(object.type==='array'&&uniqueNames.has(key))object.uniqueItems=true
      for(const [childKey,child] of Object.entries(object))markUnique(child,childKey)
    }
    markUnique(document)
    type JsonSchemaNode={oneOf?:JsonSchemaNode[],anyOf?:JsonSchemaNode[],properties?:Record<string,JsonSchemaNode>,items?:JsonSchemaNode,type?:string,const?:unknown}
    const properties=document.properties as Record<string,JsonSchemaNode>
    const exactUnit=(numberSchema:JsonSchemaNode,unit:string)=>{for(const branch of numberSchema.oneOf??[]){if(!branch.properties?.unit)continue;const current=branch.properties.unit;branch.properties.unit=current.anyOf?{anyOf:[{type:'string',const:unit},{type:'null'}]}:{type:'string',const:unit}}}
    const statisticProperties=properties.statisticsPartitions.items?.properties??{}
    exactUnit(statisticProperties.examinees??{},'people');exactUnit(statisticProperties.passed??{},'people');exactUnit(statisticProperties.passRate??{},'percent')
    exactUnit(properties.fees.items?.properties?.amount??{},'KRW')
    document.$comment='Runtime verifier required for: schedule-date-order; partition-key-sorted-unique when payloads differ; passed-lte-examinees; zero-denominator-pass-rate; pass-rate-tolerance.'
  }
  if(name==='certification-verification-projection-v1') document.$comment='Runtime verifier required for: exact-source-order; exact-individual-decision-authority; exact-input-label-set; exact-public-inventory; external-digest-bindings; recursive-in-memory-sentinel-scan.'
  // Cross-field sorting, uniqueness, hash/path equality, and bindings are runtime-only.
  // Single-field path, dataset, key, depth, and size safety is represented in JSON Schema.
  document.$schema='https://json-schema.org/draft/2020-12/schema';document.$id=`https://breadlab.dev/data-atlas/schemas/${name}.schema.json`;document.title=name
  return [name,document]
})) as Record<SchemaDocumentName,Record<string,unknown>>

export const certificationStagedMetadataSchema = z.object({
  schemaVersion: z.literal('certification-staged-metadata-v1'), id: z.string().regex(/^hrdkorea-15082998-[a-f0-9]{32}$/), identifierKind: z.literal('derived-source-row-key-v1'),
  name: text(256), qualificationType: z.literal('국가기술자격'), seriesName: text(256), sourceRefs: z.tuple([z.literal('hrdkorea-ntq-current-items-file')]), sourceObservedAt: timestamp,
  coverage: z.object({ metadata: z.literal('collected'), itemSchedules: z.literal('not_collected'), fees: z.literal('not_collected'), statistics: z.literal('not_collected') }).strict(),
}).strict()
const calendarPhase = z.object({ registrationStart: date.nullable(), registrationEnd: date.nullable(), examStart: date.nullable(), examEnd: date.nullable(), resultDate: date.nullable() }).strict()
export const certificationGeneralCalendarSchema = z.object({
  schemaVersion: z.literal('certification-general-calendar-v1'), year: z.literal(2026), binding: z.literal('general-not-item-specific'), sourceRefs: z.tuple([z.literal('hrdkorea-ntq-general-schedule-2026')]), sourceObservedAt: timestamp,
  entries: z.array(z.object({ description: z.string().max(256), round: z.number().int().min(0).max(9999), qualificationTypeCode: z.literal('T'), qualificationTypeName: z.literal('국가기술자격'), written: calendarPhase, practicalOrInterview: calendarPhase }).strict()).max(1000),
}).strict()
export type CertificationStagedMetadata = z.infer<typeof certificationStagedMetadataSchema>
export type CertificationGeneralCalendar = z.infer<typeof certificationGeneralCalendarSchema>
