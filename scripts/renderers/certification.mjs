#!/usr/bin/env node

import { constants, closeSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, opendirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { certificationSchema, certificationStagedMetadataSchema, certificationGeneralCalendarSchema, compareCodeUnits, searchIndexSchema, shardSchema } from '../../community-app/src/dataAtlas/contracts.ts'
import { canonicalJsonBytes } from '../verify-data-atlas-artifacts.mjs'
import { resolveRepositoryHead, walkBoundedInventory } from './company_employment.mjs'
import { renderDataAtlasSeoHead } from '../data-atlas-seo-policy.mjs'

export { resolveRepositoryHead, walkBoundedInventory }

const SERVICE='certifications', VERSION='certification-renderer-v1'
const EXPECTED=['compilation/certification-receipt.json','schemas/certification-v1.schema.json','search-index.json','shards/0000.json']
const PRODUCTION_EXPECTED=['calendar/general-2026.json','compilation/certification-receipt.json','schemas/certification-general-calendar-v1.schema.json','schemas/certification-staged-metadata-v1.schema.json','search-index.json','shards/0000.json']
const PRODUCTION_SOURCES=['hrdkorea-ntq-current-items-file','hrdkorea-ntq-general-schedule-2026']
const PRODUCTION_METADATA_URL='https://www.data.go.kr/data/15082998/fileData.do'
const PRODUCTION_METADATA_ATTRIBUTION='출처: 한국산업인력공단, 「한국산업인력공단_국가자격 종목 목록 정보」, 공공데이터포털 (https://www.data.go.kr/data/15082998/fileData.do)'
const EXPECTED_DIRS=['compilation','schemas','shards']
const SOURCE_IDS=['hrdkorea-ntq-exam-fees','hrdkorea-ntq-exam-schedules','hrdkorea-ntq-qualification-metadata','hrdkorea-ntq-qualification-statistics']
const [FEES,SCHEDULES,METADATA,STATISTICS]=SOURCE_IDS
const OPERATIONAL_BLOCKERS=['credential unavailable','HTTPS transport unvalidated','provider response schemas unvalidated','fee stage mapping unvalidated','statistics stable qualification binding unavailable']
const RECEIPT_KEYS=['schemaVersion','mode','scopeText','generatedAt','datasetVersion','generatorVersion','generatorCommit','authorizedSources','sourceCounts','candidateRecordCount','operationalBlockers','receiptExclusion','files','inventoryTotals']
const SOURCE_COUNT_KEYS=['providerRowCount','candidateRecordCount','payloadSha256','partitionCount','quarantinedCount']
const FILE_DESCRIPTOR_KEYS=['path','schemaVersion','sha256','byteCount','recordCount']
const INVENTORY_KEYS=['files','candidateRecords','searchRecords','schemas']
const SAFE_COMPONENT=/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const MAX_FILE=32*1024*1024, MAX_INPUT_TOTAL=64*1024*1024, MAX_HTML=4*1024*1024, MAX_TOTAL=256*1024*1024, MAX_PAGES=10_000
const REPO=path.resolve(import.meta.dirname,'../..'), CHECKED_SCHEMA=path.join(REPO,'data/data-atlas/schemas/certification-v1.schema.json')
const RENAME_HELPER=path.join(import.meta.dirname,'rename_noreplace.py')
const digest=b=>createHash('sha256').update(b).digest('hex')
const fail=()=>{throw new Error('rendering-failed')}

export function timestampNs(value){
  if(typeof value!=='string'||value.length>40)fail()
  const m=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|([+-])(\d{2}):(\d{2}))$/.exec(value);if(!m)fail()
  const y=+m[1],mo=+m[2],d=+m[3],h=+m[4],mi=+m[5],s=+m[6],leap=y%4===0&&(y%100!==0||y%400===0),daysInMonth=[31,leap?29:28,31,30,31,30,31,31,30,31,30,31][mo-1]
  if(y<1||mo<1||mo>12||d<1||d>daysInMonth||h>=24||mi>=60||s>=60||(m[8]!=='Z'&&(+m[10]>=24||+m[11]>=60)))fail()
  const priorYear=y-1,daysBeforeYear=365*priorYear+Math.floor(priorYear/4)-Math.floor(priorYear/100)+Math.floor(priorYear/400)
  const monthStarts=leap?[0,31,60,91,121,152,182,213,244,274,305,335]:[0,31,59,90,120,151,181,212,243,273,304,334]
  const days=daysBeforeYear+monthStarts[mo-1]+d-1-719162
  const offset=m[8]==='Z'?0:(+m[10]*60+ +m[11])*(m[9]==='+'?1:-1)
  const seconds=BigInt(days*86400+h*3600+mi*60+s-offset*60)
  return seconds*1_000_000_000n+BigInt((m[7]??'').padEnd(9,'0')||'0')
}
function freshnessState(observedNs,generatedNs,stale,expire){const age=generatedNs-observedNs;if(age<0n)fail();const hour=3_600_000_000_000n;return age<=BigInt(stale)*hour?'fresh':age<=BigInt(expire)*hour?'stale':'expired'}
function canonicalAbsolute(v){return typeof v==='string'&&path.isAbsolute(v)&&path.normalize(v)===v&&!v.includes('\\')&&!v.includes('\0')}
function parseArgs(argv){
  if(![6,7].includes(argv.length)||argv.filter(x=>x==='--accept-synthetic-input').length>1)fail()
  const args=argv.filter(x=>x!=='--accept-synthetic-input'),allowed=new Set(['--input','--output','--generated-at']),v={}
  for(let i=0;i<args.length;i+=2){if(!allowed.has(args[i])||Object.hasOwn(v,args[i])||!args[i+1])fail();v[args[i]]=args[i+1]}
  if(!canonicalAbsolute(v['--input'])||!canonicalAbsolute(v['--output']))fail();timestampNs(v['--generated-at'])
  return{input:v['--input'],output:v['--output'],generatedAt:v['--generated-at'],acceptSynthetic:argv.includes('--accept-synthetic-input')}
}
function assertRealDirectory(target,privateMode=false){const p=path.parse(target);let cur=p.root;for(const part of target.slice(p.root.length).split(path.sep).filter(Boolean)){cur=path.join(cur,part);const s=lstatSync(cur);if(s.isSymbolicLink()||!s.isDirectory())fail()}if(privateMode&&(lstatSync(target).mode&0o777)!==0o700)fail()}
function readRegular(target,cap=MAX_FILE){const before=lstatSync(target);if(before.isSymbolicLink()||!before.isFile()||before.size<=0||before.size>cap||(before.mode&0o777)!==0o600)fail();const fd=openSync(target,constants.O_RDONLY|constants.O_NOFOLLOW);try{const s=fstatSync(fd);if(!s.isFile()||s.dev!==before.dev||s.ino!==before.ino||s.size!==before.size)fail();return readFileSync(fd)}finally{closeSync(fd)}}
function parseJson(bytes){let text;try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes)}catch{fail()}try{return JSON.parse(text)}catch{fail()}}
function safeScalars(value,depth=0){if(depth>20)fail();if(typeof value==='string'){if(/[\u0000-\u001f\u007f]|[\ud800-\udfff]/u.test(value))fail()}else if(Array.isArray(value)){for(const x of value)safeScalars(x,depth+1)}else if(value&&typeof value==='object'){for(const [k,x] of Object.entries(value)){safeScalars(k,depth+1);safeScalars(x,depth+1)}}}
function esc(v){return String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')}
export function renderOfficialHref(value){try{const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password)fail();return esc(u.href)}catch{fail()}}
const stageLabel={written:'필기',practical:'실기',interview:'면접'}
const statusLabel={missing:'미공시',withheld:'비공개',invalid:'유효하지 않음'}
function shown(field,unit){if(field.value===null)return statusLabel[field.status];const n=String(field.value).replace(/\B(?=(\d{3})+(?!\d))/g,',');return `${n}${unit}`}
function dateShown(v){return v===null?'미공시':esc(v)}
function renderHtml(record,generatedAt,synthetic){
  const schedules=record.schedulePartitions.map(x=>`<tr><td>${x.year}년 ${x.round}회</td><td>${stageLabel[x.stage]}</td><td>${dateShown(x.registrationStart)}</td><td>${dateShown(x.registrationEnd)}</td><td>${dateShown(x.examStart)}</td><td>${dateShown(x.examEnd)}</td><td>${dateShown(x.resultDate)}</td><td>${esc(x.sourceObservedAt)}</td><td>${stageLabel[x.stage]} ${esc(x.freshness.state)}</td></tr>`).join('\n')
  const stats=record.statisticsPartitions.map(x=>`<tr><td>${x.year}년 ${x.round}회</td><td>${stageLabel[x.stage]}</td><td>${shown(x.examinees,'명')}</td><td>${shown(x.passed,'명')}</td><td>${x.examinees.value===0?'분모가 0이므로 합격률 없음':shown(x.passRate,'%')}</td><td>${esc(x.sourceObservedAt)}</td><td>${esc(x.freshness.state)}</td></tr>`).join('\n')
  const fees=record.fees.length?record.fees.map(x=>`<li${x.amount.value===null?'':` data-atlas-core-value="${esc(x.amount.value)}" data-unit="${esc(x.amount.unit)}"`}>${stageLabel[x.stage]}: ${shown(x.amount,'원')} (관찰 ${esc(x.sourceObservedAt)})</li>`).join(''):'<li>공시된 수수료 없음</li>'
  const official=renderOfficialHref(record.officialUrl)
  const authoritySources=[['hrdkorea-ntq-exam-fees','https://www.data.go.kr/data/15003029/openapi.do','출처: 한국산업인력공단, 「한국산업인력공단_국가기술자격 종목별 시험정보」, 공공데이터포털 (https://www.data.go.kr/data/15003029/openapi.do)'],['hrdkorea-ntq-exam-schedules','https://www.data.go.kr/data/15003029/openapi.do','출처: 한국산업인력공단, 「한국산업인력공단_국가기술자격 종목별 시험정보」, 공공데이터포털 (https://www.data.go.kr/data/15003029/openapi.do)'],['hrdkorea-ntq-qualification-metadata','https://www.data.go.kr/data/15003024/openapi.do','출처: 한국산업인력공단, 「한국산업인력공단_국가자격 종목 목록 정보」, 공공데이터포털 (https://www.data.go.kr/data/15003024/openapi.do)'],['hrdkorea-ntq-qualification-statistics','https://www.data.go.kr/data/15089380/openapi.do','출처: 한국산업인력공단, 「한국산업인력공단_연도별 회별 국가기술자격 합격률」, 공공데이터포털 (https://www.data.go.kr/data/15089380/openapi.do)']].filter(([id])=>record.sourceRefs.includes(id)).map(([id,url,label])=>`<p data-atlas-source="${id}"><a href="${url}">${label}</a></p>`).join('')
  const canonical=`https://www.breadlab.ai/data/certifications/${encodeURIComponent(record.qualificationId)}/`
  return Buffer.from(`<!doctype html>\n<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(record.name)} 국가기술자격</title>${renderDataAtlasSeoHead({canonical,indexable:!synthetic})}</head><body><main>\n<h1>${esc(record.name)}</h1>${synthetic?'<p><strong>합성 테스트 데이터</strong> — 운영·실데이터가 아닙니다.</p>':''}\n<section><h2>자격 정보</h2><dl><dt>자격 ID</dt><dd>${esc(record.qualificationId)}</dd><dt>자격 유형</dt><dd>${esc(record.grade)}</dd><dt>직무 분야</dt><dd>${esc(record.jobField)}</dd><dt>생성 시각</dt><dd>${esc(generatedAt)}</dd><dt>자료 관찰 시각</dt><dd><time data-atlas-observed-at="${esc(record.sourceObservedAt??'')}">${esc(record.sourceObservedAt??'미수집')}</time></dd><dt>신선도</dt><dd>일정·통계 행별 표시</dd></dl><p>공식 출처: <a href="${official}">${esc(record.officialUrl)}</a> (식별자 ${esc(record.qualificationId)})</p>${authoritySources}</section>\n<section><h2>시험 일정</h2><table><thead><tr><th>연도·회차</th><th>단계</th><th>접수 시작</th><th>접수 종료</th><th>시험 시작</th><th>시험 종료</th><th>결과 발표</th><th>관찰 시각</th><th>신선도</th></tr></thead><tbody>${schedules}</tbody></table></section>\n<section><h2>수수료</h2><ul>${fees}</ul><p>0원은 실제 공시된 숫자 0이며, 미공시·비공개 상태와 다릅니다.</p></section>\n<section><h2>시험 통계</h2><table><thead><tr><th>연도·회차</th><th>단계</th><th>응시자 수</th><th>합격자 수</th><th>합격률</th><th>관찰 시각</th><th>신선도</th></tr></thead><tbody>${stats}</tbody></table><p>응시자 수는 지원자 수가 아닌 응시자 수입니다. 분모가 0인 경우 합격률을 계산하거나 추정하지 않습니다.</p></section>\n<section data-atlas-scope><h2>범위와 한계</h2><p>국가기술자격 시험 일정, 수수료 및 시험 통계. 국가전문자격·과정평가형·일학습병행. 추정 값·원문 인용·공식 로고.</p></section>\n</main></body></html>`,'utf8')
}
function exactObject(value,keys){if(!value||typeof value!=='object'||Array.isArray(value))fail();const actual=Object.keys(value);if(actual.length!==keys.length||keys.some(k=>!Object.hasOwn(value,k)))fail();return value}
function exactStringArray(value,expected){if(!Array.isArray(value)||value.length!==expected.length||value.some(x=>typeof x!=='string'))fail();for(let i=0;i<expected.length;i++)if(value[i]!==expected[i])fail()}
function boundedInteger(value,low,high){if(!Number.isSafeInteger(value)||value<low||value>high)fail();return value}
function boundedText(value,max){if(typeof value!=='string'||value.length<1||value.length>max||value.trim()!==value)fail();return value}
function sha256(value){if(typeof value!=='string'||!/^[a-f0-9]{64}$/.test(value))fail();return value}
export function validateCertificationCompilationReceipt(receiptBytes,bytesByPath,datasetVersion,records,generatedAt){
  const receipt=parseJson(receiptBytes)
  safeScalars(receipt);exactObject(receipt,RECEIPT_KEYS)
  if(typeof receipt.schemaVersion!=='string'||receipt.schemaVersion!=='certification-compilation-receipt-v1'||typeof receipt.mode!=='string'||receipt.mode!=='synthetic')fail()
  const scope=boundedText(receipt.scopeText,4000);if(!scope.toLowerCase().includes('not real'))fail()
  if(typeof receipt.generatedAt!=='string'||receipt.generatedAt!==generatedAt)fail();timestampNs(receipt.generatedAt)
  if(typeof receipt.datasetVersion!=='string'||!SAFE_COMPONENT.test(receipt.datasetVersion)||receipt.datasetVersion!==datasetVersion)fail()
  if(typeof receipt.generatorVersion!=='string'||receipt.generatorVersion!=='certifications-v1')fail()
  if(receipt.generatorCommit!==null&&(typeof receipt.generatorCommit!=='string'||!/^[a-f0-9]{40}$/.test(receipt.generatorCommit)))fail()
  exactStringArray(receipt.authorizedSources,SOURCE_IDS);exactStringArray(receipt.operationalBlockers,OPERATIONAL_BLOCKERS)
  const candidateCount=boundedInteger(receipt.candidateRecordCount,1,MAX_PAGES);if(candidateCount!==records.length)fail()
  if(typeof receipt.receiptExclusion!=='string'||receipt.receiptExclusion!==EXPECTED[0])fail()

  exactObject(receipt.sourceCounts,SOURCE_IDS)
  const counts=new Map()
  for(const source of SOURCE_IDS){
    const summary=exactObject(receipt.sourceCounts[source],SOURCE_COUNT_KEYS)
    const providerRowCount=boundedInteger(summary.providerRowCount,0,1_000_000)
    const sourceCandidateCount=boundedInteger(summary.candidateRecordCount,0,candidateCount)
    const partitionCount=boundedInteger(summary.partitionCount,0,1_000_000)
    const quarantinedCount=boundedInteger(summary.quarantinedCount,0,1_000_000)
    const payloadSha256=sha256(summary.payloadSha256)
    if(providerRowCount!==partitionCount||quarantinedCount!==0)fail()
    counts.set(source,{providerRowCount,candidateRecordCount:sourceCandidateCount,partitionCount,payloadSha256})
  }
  const derived=new Map(SOURCE_IDS.map(source=>[source,{candidateRecordCount:0,partitionCount:0}]))
  for(const record of records){
    const expected=[METADATA]
    if(record.fees.length)expected.push(FEES)
    if(record.schedulePartitions.length)expected.push(SCHEDULES)
    if(record.statisticsPartitions.length)expected.push(STATISTICS)
    expected.sort(compareCodeUnits);exactStringArray(record.sourceRefs,expected)
    exactStringArray(record.schedulePartitions.flatMap(x=>x.sourceRefs),Array(record.schedulePartitions.length).fill(SCHEDULES))
    exactStringArray(record.fees.flatMap(x=>x.sourceRefs),Array(record.fees.length).fill(FEES))
    exactStringArray(record.statisticsPartitions.flatMap(x=>x.sourceRefs),Array(record.statisticsPartitions.length).fill(STATISTICS))
    for(const x of record.fees)exactStringArray(x.amount.sourceRefs,[FEES])
    for(const x of record.statisticsPartitions)for(const field of ['examinees','passed','passRate'])exactStringArray(x[field].sourceRefs,[STATISTICS])
    for(const source of expected)derived.get(source).candidateRecordCount++
    derived.get(METADATA).partitionCount++
    derived.get(FEES).partitionCount+=record.fees.length
    derived.get(SCHEDULES).partitionCount+=record.schedulePartitions.length
    derived.get(STATISTICS).partitionCount+=record.statisticsPartitions.length
    const payloadHashes=Object.fromEntries(expected.map(source=>[source,counts.get(source).payloadSha256]))
    if(record.sourcePayloadSha256!==digest(Buffer.concat([canonicalJsonBytes(payloadHashes),Buffer.from('\n')])))fail()
  }
  for(const source of SOURCE_IDS){const actual=counts.get(source),expected=derived.get(source);if(actual.candidateRecordCount!==expected.candidateRecordCount||actual.partitionCount!==expected.partitionCount)fail()}

  if(!Array.isArray(receipt.files)||receipt.files.length!==3)fail()
  const expectedDescriptors=new Map([
    [EXPECTED[1],['json-schema-v1',0]],[EXPECTED[2],['search-index-v1',candidateCount]],[EXPECTED[3],['shard-v1',candidateCount]],
  ])
  for(let i=0;i<receipt.files.length;i++){
    const descriptor=exactObject(receipt.files[i],FILE_DESCRIPTOR_KEYS)
    if(typeof descriptor.path!=='string'||descriptor.path!==EXPECTED[i+1]||typeof descriptor.schemaVersion!=='string')fail()
    const expected=expectedDescriptors.get(descriptor.path);if(!expected||descriptor.schemaVersion!==expected[0])fail()
    const descriptorSha=sha256(descriptor.sha256),byteCount=boundedInteger(descriptor.byteCount,1,MAX_FILE),recordCount=boundedInteger(descriptor.recordCount,0,MAX_PAGES)
    const bytes=bytesByPath.get(descriptor.path);if(!Buffer.isBuffer(bytes)||descriptorSha!==digest(bytes)||byteCount!==bytes.length||recordCount!==expected[1])fail()
  }
  const totals=exactObject(receipt.inventoryTotals,INVENTORY_KEYS)
  const files=boundedInteger(totals.files,0,3),candidateRecords=boundedInteger(totals.candidateRecords,0,MAX_PAGES),searchRecords=boundedInteger(totals.searchRecords,0,MAX_PAGES),schemas=boundedInteger(totals.schemas,0,1)
  if(files!==3||candidateRecords!==candidateCount||searchRecords!==candidateCount||schemas!==1)fail()
  if(!Buffer.concat([canonicalJsonBytes(receipt),Buffer.from('\n')]).equals(receiptBytes))fail()
  return Object.freeze({synthetic:true,receiptBytes})
}
function validateRecordRuntime(record,generatedNs){
  if(!SAFE_COMPONENT.test(record.qualificationId)||record.id!==record.qualificationId)fail()
  const recordObservedNs=timestampNs(record.sourceObservedAt);if(recordObservedNs>generatedNs)fail()
  const rank={written:0,practical:1,interview:2}
  for(const field of ['schedulePartitions','statisticsPartitions']){let last=null;for(const x of record[field]){const key=`${String(x.year).padStart(4,'0')}:${String(x.round).padStart(3,'0')}:${rank[x.stage]}`;if(last!==null&&key<=last)fail();last=key;const observedNs=timestampNs(x.sourceObservedAt);if(observedNs>generatedNs||observedNs>recordObservedNs)fail();const limits=field==='schedulePartitions'?[48,168]:[9600,19200];if(x.freshness.state!==freshnessState(observedNs,generatedNs,...limits))fail()}}
  for(const x of record.schedulePartitions){const dates=[x.registrationStart,x.registrationEnd,x.examStart,x.examEnd,x.resultDate].filter(Boolean);for(let i=1;i<dates.length;i++)if(dates[i-1]>dates[i])fail()}
  for(const x of record.statisticsPartitions){const e=x.examinees.value,p=x.passed.value,r=x.passRate.value;if(e!==null&&p!==null&&p>e)fail();if(e===0&&r!==null)fail();if(e!==null&&e>0&&p!==null&&r!==null&&Math.abs(r-p/e*100)>0.1+Number.EPSILON*100)fail()}
  let lastFee=-1;for(const x of record.fees){if(rank[x.stage]<=lastFee)fail();lastFee=rank[x.stage];const observedNs=timestampNs(x.sourceObservedAt);if(observedNs>generatedNs||observedNs>recordObservedNs)fail()}
}
export function validateCertificationRecordRuntime(record,generatedAt){const generatedNs=timestampNs(generatedAt);validateRecordRuntime(record,generatedNs);const {qualificationId,name,grade,jobField,schedulePartitions,statisticsPartitions,fees,officialUrl}=record;const projection={qualificationId,name,grade,jobField,schedulePartitions,statisticsPartitions,fees,officialUrl};if(record.projectionSha256!==digest(Buffer.concat([canonicalJsonBytes(projection),Buffer.from('\n')])))fail();return record}
function writeDurable(target,bytes){mkdirSync(path.dirname(target),{recursive:true,mode:0o700});const fd=openSync(target,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);try{writeFileSync(fd,bytes);fsyncSync(fd)}finally{closeSync(fd)}}
function forEachEntry(target,fn){const d=opendirSync(target);try{for(;;){const e=d.readSync();if(e===null)break;fn(e)}}finally{d.closeSync()}}
function fsyncDirs(root){const dirs=[],pending=[root];while(pending.length){const c=pending.pop();dirs.push(c);forEachEntry(c,e=>{if(e.isDirectory())pending.push(path.join(c,e.name))})}for(const d of dirs.reverse()){const fd=openSync(d,constants.O_RDONLY);try{fsyncSync(fd)}finally{closeSync(fd)}}}
function atomicNoReplace(source,dest){try{const out=execFileSync('/usr/bin/python3',[RENAME_HELPER,source,dest],{encoding:'buffer',env:{PATH:'/usr/bin:/bin',LANG:'C'},timeout:5000,maxBuffer:1024});if(out.length)fail()}catch{fail()}}
function expectedOutput(payloads){return [...payloads.keys()].sort(compareCodeUnits)}
function verifyExisting(output,payloads){const inv=walkBoundedInventory(output,{maxEntries:20_100,maxDepth:16,maxTotalBytes:MAX_TOTAL});if(JSON.stringify(inv.files)!==JSON.stringify(expectedOutput(payloads)))fail();const dirs=new Set(['compilation','schemas','shards','pages','pages/certifications','verification']);for(const p of payloads.keys()){let d=path.posix.dirname(p);while(d!=='.'){dirs.add(d);d=path.posix.dirname(d)}}if(JSON.stringify(inv.directories)!==JSON.stringify([...dirs].sort(compareCodeUnits)))fail();if((lstatSync(output).mode&0o777)!==0o700)fail();for(const d of dirs)if((lstatSync(path.join(output,...d.split('/'))).mode&0o777)!==0o700)fail();for(const [p,b] of payloads)if(!readRegular(path.join(output,...p.split('/')),Math.max(MAX_FILE,MAX_HTML)).equals(b))fail();return true}

export async function renderCertification({input,output,generatedAt,acceptSynthetic=false}){
  timestampNs(generatedAt);assertRealDirectory(input,true);assertRealDirectory(path.dirname(output),true);const version=path.basename(input);if(path.basename(output)!==`${version}-rendered`||path.relative(input,output)===''||!path.relative(input,output).startsWith('..')||!path.relative(output,input).startsWith('..'))fail()
  const receiptMode=parseJson(readRegular(path.join(input,'compilation/certification-receipt.json'),2*1024*1024)).mode
  if(receiptMode==='production')return renderProduction({input,output,generatedAt})
  if(receiptMode!=='synthetic'||!acceptSynthetic)fail()
  const inv=walkBoundedInventory(input,{maxEntries:32,maxDepth:16,maxTotalBytes:MAX_INPUT_TOTAL});if(JSON.stringify(inv.files)!==JSON.stringify(EXPECTED)||JSON.stringify(inv.directories)!==JSON.stringify(EXPECTED_DIRS))fail();for(const d of EXPECTED_DIRS)if((lstatSync(path.join(input,d)).mode&0o777)!==0o700)fail()
  const bytesByPath=new Map(EXPECTED.map(p=>[p,readRegular(path.join(input,...p.split('/')),p===EXPECTED[0]?2*1024*1024:MAX_FILE)]));if(!bytesByPath.get(EXPECTED[1]).equals(readFileSync(CHECKED_SCHEMA)))fail()
  const rawShard=parseJson(bytesByPath.get(EXPECTED[3])),rawIndex=parseJson(bytesByPath.get(EXPECTED[2]));if(!Buffer.concat([canonicalJsonBytes(rawShard),Buffer.from('\n')]).equals(bytesByPath.get(EXPECTED[3]))||!Buffer.concat([canonicalJsonBytes(rawIndex),Buffer.from('\n')]).equals(bytesByPath.get(EXPECTED[2])))fail();const shardResult=shardSchema.safeParse(rawShard),indexResult=searchIndexSchema.safeParse(rawIndex);if(!shardResult.success||!indexResult.success)fail();const shard=shardResult.data,index=indexResult.data
  if(shard.service!==SERVICE||index.service!==SERVICE||shard.datasetVersion!==version||index.datasetVersion!==version||shard.shard!=='0000'||shard.records.length<1||shard.records.length>MAX_PAGES||index.records.length!==shard.records.length)fail()
  const records=shard.records.map(v=>{safeScalars(v);const p=certificationSchema.safeParse(v);if(!p.success)fail();return validateCertificationRecordRuntime(p.data,generatedAt)})
  for(let i=0;i<records.length;i++){const row=index.records[i],r=records[i];safeScalars(row);if(row.id!==r.id||row.label!==r.name||row.shard!=='shards/0000.json')fail()}
  const compilation=validateCertificationCompilationReceipt(bytesByPath.get(EXPECTED[0]),bytesByPath,version,records,generatedAt)
  const revision=resolveRepositoryHead(REPO), generatorCommit=digest(Buffer.from(revision,'ascii')), synthetic=compilation.synthetic
  const payloads=new Map(EXPECTED.map(p=>[p,p===EXPECTED[0]?compilation.receiptBytes:bytesByPath.get(p)])),pages=[];let htmlTotal=0
  for(const r of records){const route=`pages/certifications/${r.qualificationId}/index.html`;if(!SAFE_COMPONENT.test(r.qualificationId))fail();const html=renderHtml(r,generatedAt,synthetic);if(html.length>MAX_HTML||(htmlTotal+=html.length)>MAX_TOTAL)fail();payloads.set(route,html);pages.push({recordId:r.id,qualificationId:r.qualificationId,route,recordSha256:digest(canonicalJsonBytes(r)),htmlSha256:digest(html),htmlBytes:html.length})}
  pages.sort((a,b)=>compareCodeUnits(a.route,b.route));const inputs=EXPECTED.map(p=>({path:p,sha256:digest(bytesByPath.get(p)),byteCount:bytesByPath.get(p).length}))
  const receipt={schemaVersion:'certification-page-receipt-v1',service:SERVICE,datasetVersion:version,generatedAt,generatorVersion:VERSION,generatorCommit,synthetic,inputs,pages,totals:{inputFiles:4,records:records.length,pages:pages.length,htmlBytes:htmlTotal,outputFiles:EXPECTED.length+pages.length+1}}
  const receiptBytes=Buffer.from(`${JSON.stringify(receipt)}\n`);if(receiptBytes.length>2*1024*1024)fail();payloads.set('verification/page-receipt.json',receiptBytes)
  try{lstatSync(output);return verifyExisting(output,payloads)}catch(error){if(error?.message==='rendering-failed'||error?.code!=='ENOENT')throw error}
  const token=randomBytes(16).toString('hex'),probe=path.join(path.dirname(output),`.certification-probe-source-${token}`),probeDest=path.join(path.dirname(output),`.certification-probe-target-${token}`);mkdirSync(probe,{mode:0o700});try{atomicNoReplace(probe,probeDest)}finally{rmSync(probe,{recursive:true,force:true});rmSync(probeDest,{recursive:true,force:true})}
  const stage=path.join(path.dirname(output),`.certification-stage-${token}`);mkdirSync(stage,{mode:0o700});let interrupted=false,releasePause=null;const cleanup=()=>{interrupted=true;rmSync(stage,{recursive:true,force:true});releasePause?.()};process.once('SIGINT',cleanup);process.once('SIGTERM',cleanup)
  try{
    let written=0
    for(const [p,b] of payloads){
      if(process.env.DATA_ATLAS_RENDERER_TEST_FAULT==='write')fail()
      writeDurable(path.join(stage,...p.split('/')),b);written++
      await new Promise(resolve=>setImmediate(resolve))
      if(process.env.DATA_ATLAS_RENDERER_TEST_HOOK==='pause-after-first-write'&&written===1){
        process.stdout.write('materialized\n')
        await new Promise(resolve=>{const timer=setTimeout(resolve,5000);releasePause=()=>{clearTimeout(timer);resolve()}})
        releasePause=null
      }
      if(interrupted)fail()
    }
    fsyncDirs(stage);if(interrupted)fail();atomicNoReplace(stage,output)
  }finally{process.removeListener('SIGINT',cleanup);process.removeListener('SIGTERM',cleanup);rmSync(stage,{recursive:true,force:true})}
  return receipt
}

export function certificationProductionReceiptValidator(receiptBytes, bytes, version, records, generatedAt, calendar) {
  const r=parseJson(receiptBytes); safeScalars(r)
  exactObject(r,['schemaVersion','mode','generatedAt','datasetVersion','generatorVersion','generatorCommit','authorizedSources','sourceCounts','candidateRecordCount','calendarEntryCount','calendarPaginationClosure','receiptExclusion','files','inventoryTotals'])
  if(r.schemaVersion!=='certification-compilation-receipt-v1'||r.mode!=='production'||r.generatedAt!==generatedAt||r.datasetVersion!==version||r.generatorVersion!=='certifications-v1'||(r.generatorCommit!==null&&!/^[a-f0-9]{40}$/.test(r.generatorCommit))||r.receiptExclusion!=='compilation/certification-receipt.json'||r.candidateRecordCount!==records.length||r.calendarEntryCount!==calendar.entries.length||r.calendarPaginationClosure!==true)fail()
  exactStringArray(r.authorizedSources,PRODUCTION_SOURCES);exactObject(r.sourceCounts,PRODUCTION_SOURCES)
  const m=exactObject(r.sourceCounts[PRODUCTION_SOURCES[0]],['providerRowCount','candidateRecordCount','excludedProfessionalCount','payloadSha256']);boundedInteger(m.providerRowCount,records.length,1_000_000);boundedInteger(m.excludedProfessionalCount,0,1_000_000);if(m.candidateRecordCount!==records.length||m.providerRowCount!==m.candidateRecordCount+m.excludedProfessionalCount)fail();sha256(m.payloadSha256)
  const c=exactObject(r.sourceCounts[PRODUCTION_SOURCES[1]],['providerRowCount','calendarEntryCount','payloadSha256','paginationClosure','declaredTotal','pageRowCounts','closureKind']);boundedInteger(c.providerRowCount,0,1_000_000);if(c.calendarEntryCount!==calendar.entries.length||c.paginationClosure!==true||!Array.isArray(c.payloadSha256)||!c.payloadSha256.length||!Array.isArray(c.pageRowCounts)||c.pageRowCounts.length!==c.payloadSha256.length||c.pageRowCounts.length>100)fail();c.payloadSha256.forEach(sha256);c.pageRowCounts.forEach(n=>boundedInteger(n,0,50));if(c.pageRowCounts.reduce((a,b)=>a+b,0)!==c.providerRowCount||c.pageRowCounts.slice(0,-1).some(n=>n!==50))fail();if(c.declaredTotal===null){if(c.closureKind!=='terminal-short-page'||c.pageRowCounts.at(-1)>=50)fail()}else{boundedInteger(c.declaredTotal,0,1_000_000);if(c.closureKind!=='total-count'||c.providerRowCount!==c.declaredTotal)fail()}
  const paths=PRODUCTION_EXPECTED.filter(p=>p!==r.receiptExclusion);if(!Array.isArray(r.files)||r.files.length!==paths.length)fail()
  const versions=['certification-general-calendar-v1','json-schema-v1','json-schema-v1','search-index-v1','shard-v1'],counts=[calendar.entries.length,0,0,records.length,records.length]
  r.files.forEach((d,i)=>{exactObject(d,FILE_DESCRIPTOR_KEYS);const b=bytes.get(paths[i]);if(d.path!==paths[i]||d.schemaVersion!==versions[i]||!b||d.sha256!==digest(b)||d.byteCount!==b.length||d.recordCount!==counts[i])fail()})
  exactObject(r.inventoryTotals,INVENTORY_KEYS);if(r.inventoryTotals.files!==5||r.inventoryTotals.candidateRecords!==records.length||r.inventoryTotals.searchRecords!==records.length||r.inventoryTotals.schemas!==2||!Buffer.concat([canonicalJsonBytes(r),Buffer.from('\n')]).equals(receiptBytes))fail()
  return Object.freeze({synthetic:false,receiptBytes})
}
export function renderProductionHtml(r,generatedAt){return Buffer.from(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${esc(r.name)}</title>${renderDataAtlasSeoHead({canonical:`https://www.breadlab.ai/data/certifications/${encodeURIComponent(r.id)}/`,indexable:true})}</head><body><main><h1>${esc(r.name)}</h1><dl><dt>종목명</dt><dd data-atlas-core-value="${esc(r.name)}">${esc(r.name)}</dd><dt>파생 식별자</dt><dd>${esc(r.id)}</dd><dt>자격 유형</dt><dd>${esc(r.qualificationType)}</dd><dt>계열</dt><dd>${esc(r.seriesName)}</dd><dt>자료 관찰 시각</dt><dd><time data-atlas-observed-at="${esc(r.sourceObservedAt)}">${esc(r.sourceObservedAt)}</time></dd><dt>생성 시각</dt><dd>${esc(generatedAt)}</dd></dl><p data-atlas-source="${PRODUCTION_SOURCES[0]}"><a href="${PRODUCTION_METADATA_URL}">${PRODUCTION_METADATA_ATTRIBUTION}</a></p><p>종목별 시험 일정: 수집하지 않음</p><p>수수료: 수집하지 않음</p><p>시험 통계: 수집하지 않음</p><section data-atlas-scope><h2>범위와 한계</h2><p>National technical qualification metadata and general calendar; item schedules, fees and statistics not collected.</p><ul><li>fees</li><li>item schedules</li><li>statistics</li></ul></section></main></body></html>`)}
async function renderProduction({input,output,generatedAt}) {
  const version=path.basename(input),inv=walkBoundedInventory(input,{maxEntries:32,maxDepth:16,maxTotalBytes:MAX_INPUT_TOTAL}),dirs=['calendar','compilation','schemas','shards'];if(JSON.stringify(inv.files)!==JSON.stringify(PRODUCTION_EXPECTED)||JSON.stringify(inv.directories)!==JSON.stringify(dirs))fail();for(const d of dirs)if((lstatSync(path.join(input,d)).mode&0o777)!==0o700)fail()
  const bytes=new Map(PRODUCTION_EXPECTED.map(p=>[p,readRegular(path.join(input,...p.split('/')))]));for(const n of ['certification-staged-metadata-v1','certification-general-calendar-v1'])if(!bytes.get(`schemas/${n}.schema.json`).equals(readFileSync(path.join(REPO,`data/data-atlas/schemas/${n}.schema.json`))))fail()
  const parseCanonical=p=>{const v=parseJson(bytes.get(p));if(!Buffer.concat([canonicalJsonBytes(v),Buffer.from('\n')]).equals(bytes.get(p)))fail();safeScalars(v);return v}
  const shard=shardSchema.parse(parseCanonical('shards/0000.json')),index=searchIndexSchema.parse(parseCanonical('search-index.json')),calendar=certificationGeneralCalendarSchema.parse(parseCanonical('calendar/general-2026.json'));if(shard.service!==SERVICE||index.service!==SERVICE||shard.datasetVersion!==version||index.datasetVersion!==version||shard.shard!=='0000'||!shard.records.length||shard.records.length>MAX_PAGES||shard.records.length!==index.records.length||timestampNs(calendar.sourceObservedAt)>timestampNs(generatedAt))fail()
  const records=shard.records.map(v=>{const r=certificationStagedMetadataSchema.parse(v);if(timestampNs(r.sourceObservedAt)>timestampNs(generatedAt))fail();return r});records.forEach((r,i)=>{const row=index.records[i];if(row.id!==r.id||row.label!==r.name||row.shard!=='shards/0000.json')fail()})
  certificationProductionReceiptValidator(bytes.get('compilation/certification-receipt.json'),bytes,version,records,generatedAt,calendar)
  const payloads=new Map(bytes),pages=[];let htmlTotal=0;for(const r of records){const route=`pages/certifications/${r.id}/index.html`,html=renderProductionHtml(r,generatedAt);htmlTotal+=html.length;payloads.set(route,html);pages.push({recordId:r.id,qualificationId:r.id,route,recordSha256:digest(canonicalJsonBytes(r)),htmlSha256:digest(html),htmlBytes:html.length})}pages.sort((a,b)=>compareCodeUnits(a.route,b.route))
  const calendarRoute='pages/certifications/calendar/index.html',calendarHtml=Buffer.from(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>2026년 일반 일정</title></head><body><main><h1>2026년 일반 일정</h1><p>개별 종목에 연결되지 않은 전체 일정입니다.</p>${calendar.entries.map(e=>`<p>${esc(e.description)} · ${e.round}회 · 필기 ${esc(e.written.examStart??'미공개')} · 실기 ${esc(e.practicalOrInterview.examStart??'미공개')}</p>`).join('')}</main></body></html>`);payloads.set(calendarRoute,calendarHtml)
  const inputs=PRODUCTION_EXPECTED.map(p=>({path:p,sha256:digest(bytes.get(p)),byteCount:bytes.get(p).length})),receipt={schemaVersion:'certification-page-receipt-v1',service:SERVICE,datasetVersion:version,generatedAt,generatorVersion:VERSION,generatorCommit:digest(Buffer.from(resolveRepositoryHead(REPO),'ascii')),synthetic:false,inputs,pages,calendarPage:{route:calendarRoute,htmlSha256:digest(calendarHtml),htmlBytes:calendarHtml.length},totals:{inputFiles:inputs.length,records:records.length,pages:pages.length,htmlBytes:htmlTotal,outputFiles:payloads.size+1}};payloads.set('verification/page-receipt.json',Buffer.from(`${JSON.stringify(receipt)}\n`))
  try{lstatSync(output);return verifyExisting(output,payloads)}catch(e){if(e?.message==='rendering-failed'||e?.code!=='ENOENT')throw e}
  const stage=path.join(path.dirname(output),`.certification-stage-${randomBytes(16).toString('hex')}`);mkdirSync(stage,{mode:0o700});try{for(const [p,b] of payloads)writeDurable(path.join(stage,...p.split('/')),b);fsyncDirs(stage);atomicNoReplace(stage,output)}finally{rmSync(stage,{recursive:true,force:true})}return receipt
}

async function main(){const o=parseArgs(process.argv.slice(2));await renderCertification(o)}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){try{await main()}catch{process.stderr.write('certification-renderer: rendering-failed\n');process.exitCode=1}}
