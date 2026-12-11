#!/usr/bin/env node

import { constants, closeSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, opendirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { resolveRepositoryHead, walkBoundedInventory } from './company_employment.mjs'
import { renderDataAtlasSeoHead } from '../data-atlas-seo-policy.mjs'

export const APARTMENT_RENDERER_CONTRACT = Object.freeze({
  apartmentInventory: Object.freeze(['compilation/apartment-receipt.json','schemas/apartment-management-cost-v1.schema.json','search-index.json','shards/0000.json']),
  cohortInventory: Object.freeze(['cohorts/apartment-cohorts.json','compilation/apartment-cohorts-receipt.json','schemas/apartment-comparable-cohorts-v1.schema.json']),
  // Changing these bytes requires a new cohort schema version and renderer contract.
  cohortSchemaAuthority: Object.freeze({schemaVersion:'apartment-comparable-cohorts-v1',sha256:'78c72cb02f83ee16adb5fa512384d848e6cc6f7e2c2189377c4ad633d073f688',byteCount:5721}),
  pageReceipt:'verification/apartment-page-receipt.json', pageReceiptSchema:'apartment-page-receipt-v1', routePrefix:'pages/apartments/', generatorVersion:'apartment-renderer-v1',
})

const REPO=path.resolve(import.meta.dirname,'../..'), RENAME_HELPER=path.join(import.meta.dirname,'rename_noreplace.py'), CHECKED_SCHEMA_SHA256='24dc4f5d15419d55f4fd3af03334b58eebdc267c298785380c8480d15407cb3f'
const SOURCES=['kapt-apartment-basic-information-api','kapt-common-management-cost-api','kapt-individual-usage-cost-api','kapt-long-term-repair-reserve-api']
const COST_SOURCES=SOURCES.slice(1), STATUSES=['reported_value','reported_zero','missing','withheld','invalid','out_of_range']
const SYNTHETIC_SCOPE='Synthetic golden K-apt-shaped complex-level aggregates for tests only; not real production data.'
const OPERATIONAL_BLOCKERS=['collection readiness false','credential unavailable','live response schema unvalidated','operation and population closure unvalidated','kaptCode lifecycle unvalidated']
const CATALOG={
  'kapt-apartment-basic-information-api':'https://www.data.go.kr/data/15058453/openapi.do',
  'kapt-common-management-cost-api':'https://www.data.go.kr/data/15057937/openapi.do',
  'kapt-individual-usage-cost-api':'https://www.data.go.kr/data/15059469/openapi.do',
  'kapt-long-term-repair-reserve-api':'https://www.data.go.kr/data/15059160/openapi.do',
}
const ATTRIBUTION={
  'kapt-apartment-basic-information-api':'출처: 국토교통부, 「국토교통부_공동주택 기본 정보제공 서비스」, 공공데이터포털 (https://www.data.go.kr/data/15058453/openapi.do)',
  'kapt-common-management-cost-api':'출처: 국토교통부, 「국토교통부_공동주택관리비(공용관리비)정보제공서비스」, 공공데이터포털 (https://www.data.go.kr/data/15057937/openapi.do)',
  'kapt-individual-usage-cost-api':'출처: 국토교통부, 「국토교통부_공동주택관리비(개별사용료)정보제공서비스」, 공공데이터포털 (https://www.data.go.kr/data/15059469/openapi.do)',
  'kapt-long-term-repair-reserve-api':'출처: 국토교통부, 「국토교통부_공동주택관리비(장기수선충당금)정보서비스」, 공공데이터포털 (https://www.data.go.kr/data/15059160/openapi.do)',
}
const ALGORITHM={algorithmVersion:'apartment-comparable-cohorts-v1.0.0',inputContractVersion:'apartment-management-cost-v1',dimensionDefinition:['referenceMonth','complex.region','complex.householdCount','complex.floorArea','complex.heatingType','complex.useApprovalDate'],minimumSampleSize:10,statisticRule:'arithmetic-mean-and-median-over-valid-complex-level-values-only',roundingRule:'Decimal-ROUND_HALF_UP-to-0.01',statusRule:'reported_value-and-reported_zero-included;missing-withheld-invalid-out_of_range-excluded'}
const SAFE_ID=/^kapt:[A-Za-z0-9][A-Za-z0-9._-]{0,63}:\d{4}-(?:0[1-9]|1[0-2])$/, DATASET=/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const MAX_FILE=32*1024*1024, MAX_TOTAL=256*1024*1024, MAX_RECORDS=1000, MAX_HTML=4*1024*1024
const fail=()=>{throw new Error('rendering-failed')}, digest=b=>createHash('sha256').update(b).digest('hex')
const cmp=(a,b)=>a<b?-1:a>b?1:0

function canonicalValue(value){if(Array.isArray(value))return value.map(canonicalValue);if(value&&typeof value==='object'){const out={};for(const key of Object.keys(value).sort(cmp))out[key]=canonicalValue(value[key]);return out}return value}
function canonicalBytes(value){return Buffer.from(`${JSON.stringify(canonicalValue(value))}\n`,'utf8')}
function exact(value,keys){if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==keys.length||keys.some(k=>!Object.hasOwn(value,k)))fail();return value}
function integer(v,low=0,high=1_000_000){if(!Number.isSafeInteger(v)||v<low||v>high)fail();return v}
function text(v,max=512){if(typeof v!=='string'||!v.length||v.length>max||v.trim()!==v||/[\u0000-\u001f\u007f\ud800-\udfff]/u.test(v))fail();return v}
function sha(v){if(typeof v!=='string'||!/^[a-f0-9]{64}$/.test(v))fail();return v}
function exactArray(v,expected){if(!Array.isArray(v)||v.length!==expected.length)fail();for(let i=0;i<v.length;i++)if(v[i]!==expected[i])fail()}
function scalars(v,depth=0,n={value:0}){if(depth>32||++n.value>200_000)fail();if(typeof v==='string'){if(/[\u0000-\u001f\u007f\ud800-\udfff]/u.test(v))fail()}else if(Array.isArray(v)){for(const x of v)scalars(x,depth+1,n)}else if(v&&typeof v==='object'){for(const [k,x] of Object.entries(v)){scalars(k,depth+1,n);scalars(x,depth+1,n)}}}
export function parseApartmentJson(bytes,parser=JSON.parse){
  let source
  try{source=new TextDecoder('utf-8',{fatal:true}).decode(bytes)}catch{fail()}
  const stack=[]
  let position=0
  while(position<source.length){
    const character=source[position]
    if(character==='"'){
      const start=position++
      let escaped=false,closed=false
      while(position<source.length){
        const current=source[position++]
        if(escaped)escaped=false
        else if(current==='\\')escaped=true
        else if(current==='"'){closed=true;break}
      }
      if(!closed)break
      let following=position
      while(/\s/.test(source[following]??''))following++
      const frame=stack.at(-1)
      if(source[following]===':'&&frame?.keys){
        let key
        try{key=parser(source.slice(start,position))}catch{fail()}
        if(frame.keys.has(key))fail()
        frame.keys.add(key)
      }
      continue
    }
    if(character==='{'||character==='['){
      stack.push(character==='{'?{close:'}',keys:new Set()}:{close:']'})
      if(stack.length>32)fail()
    }else if(character==='}'||character===']'){
      const frame=stack.pop()
      if(frame?.close!==character)fail()
    }
    position++
  }
  let value
  try{value=parser(source)}catch{fail()}
  scalars(value)
  return value
}
const parseJson=parseApartmentJson

export function validateApartmentPathStat(statValue,kind,getuid=process.getuid){
  if(typeof getuid!=='function')fail()
  const uid=getuid()
  if(!Number.isSafeInteger(uid)||uid<0||statValue.uid!==uid)fail()
  if(kind==='file'){
    if(!statValue.isFile()||statValue.nlink!==1||(statValue.mode&0o7777)!==0o600)fail()
  }else if(kind==='directory'){
    if(!statValue.isDirectory()||(statValue.mode&0o7777)!==0o700)fail()
  }else fail()
  return statValue
}
function sameIdentity(left,right){return left.dev===right.dev&&left.ino===right.ino}
function readRegular(target,cap=MAX_FILE){
  const before=validateApartmentPathStat(lstatSync(target),'file')
  if(before.size<=0||before.size>cap)fail()
  const fd=openSync(target,constants.O_RDONLY|constants.O_NOFOLLOW)
  try{
    const current=validateApartmentPathStat(fstatSync(fd),'file')
    if(!sameIdentity(before,current)||current.size!==before.size)fail()
    return readFileSync(fd)
  }finally{closeSync(fd)}
}
function assertDir(target){
  const parsed=path.parse(target)
  let current=parsed.root
  for(const component of target.slice(parsed.root.length).split(path.sep).filter(Boolean)){
    current=path.join(current,component)
    const value=lstatSync(current)
    if(value.isSymbolicLink()||!value.isDirectory())fail()
  }
  const before=validateApartmentPathStat(lstatSync(target),'directory')
  const fd=openSync(target,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW)
  try{if(!sameIdentity(before,validateApartmentPathStat(fstatSync(fd),'directory')))fail()}
  finally{closeSync(fd)}
}
function decimal(v,positive=false){if(typeof v!=='string'||!(/^(?:0|[1-9]\d*)\.\d{2}$/).test(v)||v.length>64)fail();const [a,b]=v.split('.'),c=BigInt(a)*100n+BigInt(b);if(positive&&c===0n)fail();return c}
function calendarDate(v){const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(v);if(!m)fail();const year=Number(m[1]),month=Number(m[2]),day=Number(m[3]);if(year<1||month<1||month>12)fail();const leap=year%4===0&&(year%100!==0||year%400===0),days=[31,leap?29:28,31,30,31,30,31,31,30,31,30,31];if(day<1||day>days[month-1])fail();return v}
function timestamp(v){text(v,40);const m=/^(\d{4})-(\d{2})-(\d{2})T((?:[01]\d|2[0-3])):([0-5]\d):([0-5]\d)(?:\.(\d{1,9}))?\+09:00$/.exec(v);if(!m)fail();const year=Number(m[1]),month=Number(m[2]),day=Number(m[3]);if(year<1||month<1||month>12)fail();const leap=year%4===0&&(year%100!==0||year%400===0),days=[31,leap?29:28,31,30,31,30,31,31,30,31,30,31];if(day<1||day>days[month-1])fail();const instant=new Date(0);instant.setUTCFullYear(year,month-1,day);instant.setUTCHours(Number(m[4])-9,Number(m[5]),Number(m[6]),0);if(Number.isNaN(instant.getTime()))fail();return BigInt(instant.getTime())*1_000_000n+BigInt((m[7]??'').padEnd(9,'0')||'0')}
function freshnessDeadline(month){const m=/^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);if(!m)fail();let year=Number(m[1]),number=Number(m[2])+2;year+=Math.floor((number-1)/12);number=(number-1)%12+1;if(year>9999)fail();return `${String(year).padStart(4,'0')}-${String(number).padStart(2,'0')}-01T00:00:00+09:00`}
function amountShape(value,unit,positive=false){exact(value,['value','unit']);if(value.unit!==unit)fail();return decimal(value.value,positive)}
function validateRecord(r){
  exact(r,['schemaVersion','id','recordState','sourceRefs','sourceObservedAt','sourcePayloadSha256','projectionSha256','licenseRefs','kaptCode','identityScope','referenceMonth','complex','costs','freshness'])
  if(r.schemaVersion!=='apartment-management-cost-v1'||r.recordState!=='in_scope'||r.identityScope!=='source-provided-kaptCode-noncanonical')fail();text(r.kaptCode,64);if(!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(r.kaptCode)||r.id!==`kapt:${r.kaptCode}:${r.referenceMonth}`||!SAFE_ID.test(r.id))fail();exactArray(r.sourceRefs,SOURCES);if(!Array.isArray(r.licenseRefs)||r.licenseRefs.length>64||JSON.stringify(r.licenseRefs)!==JSON.stringify([...new Set(r.licenseRefs)].sort(cmp)))fail();for(const x of r.licenseRefs)text(x,128);sha(r.sourcePayloadSha256);sha(r.projectionSha256);timestamp(r.sourceObservedAt)
  const c=exact(r.complex,['name','region','householdCount','floorArea','heatingType','useApprovalDate']);text(c.name,256);text(c.region,256);integer(c.householdCount);text(c.heatingType,256);calendarDate(c.useApprovalDate);const floor=amountShape(c.floorArea,'m2',true)
  if(!Array.isArray(r.costs)||r.costs.length!==3)fail();let maxObserved=null
  for(let i=0;i<3;i++){const x=exact(r.costs[i],['kind','sourceId','status','amountTotal','amountPerArea','denominatorArea','sourceObservedAt']);if(x.sourceId!==COST_SOURCES[i]||!STATUSES.includes(x.status))fail();text(x.kind,128);if(JSON.stringify(x.denominatorArea)!==JSON.stringify(c.floorArea))fail();const observed=timestamp(x.sourceObservedAt);if(maxObserved===null||observed>maxObserved)maxObserved=observed;if(['missing','withheld','invalid','out_of_range'].includes(x.status)){if(x.amountTotal!==null||x.amountPerArea!==null)fail()}else{const total=amountShape(x.amountTotal,'KRW',x.status==='reported_value'),per=amountShape(x.amountPerArea,'KRW/m2',x.status==='reported_value');if(x.status==='reported_zero'&&(total!==0n||per!==0n))fail();const rounded=(2n*total*100n+floor)/(2n*floor);if(per!==rounded)fail()}}
  const f=exact(r.freshness,['state','zone','freshThrough']),topObserved=timestamp(r.sourceObservedAt),freshThrough=timestamp(f.freshThrough);if(f.state!=='fresh'||f.zone!=='Asia/Seoul'||f.freshThrough!==freshnessDeadline(r.referenceMonth)||topObserved!==maxObserved||r.costs.some(x=>timestamp(x.sourceObservedAt)>topObserved)||topObserved>freshThrough)fail()
  const projection={kaptCode:r.kaptCode,identityScope:r.identityScope,referenceMonth:r.referenceMonth,complex:r.complex,costs:r.costs,freshness:r.freshness};if(r.projectionSha256!==digest(canonicalBytes(projection)))fail();return r
}
function descriptors(bytesByPath,receipt,records){if(!Array.isArray(receipt.files)||receipt.files.length!==3)fail();const expected=[['schemas/apartment-management-cost-v1.schema.json','json-schema-v1',0],['search-index.json','search-index-v1',records.length],['shards/0000.json','shard-v1',records.length]];for(let i=0;i<3;i++){const d=exact(receipt.files[i],['path','schemaVersion','sha256','byteCount','recordCount']),e=expected[i],b=bytesByPath.get(e[0]);if(d.path!==e[0]||d.schemaVersion!==e[1]||sha(d.sha256)!==digest(b)||integer(d.byteCount,1,MAX_FILE)!==b.length||integer(d.recordCount,0,MAX_RECORDS)!==e[2])fail()}}
function validateApartmentReceipt(bytes,bytesByPath,version,records,generatedAt){const r=parseJson(bytes);exact(r,['schemaVersion','mode','scopeText','generatedAt','datasetVersion','generatorVersion','generatorCommit','authorizedSources','sourceCounts','providerRowCount','candidateRecordCount','sourcePayloadBindings','unitContract','freshnessContract','operationalBlockers','receiptExclusion','files','inventoryTotals']);const generated=timestamp(generatedAt);if(r.schemaVersion!=='apartment-compilation-receipt-v1'||r.mode!=='synthetic'||r.scopeText!==SYNTHETIC_SCOPE||r.generatedAt!==generatedAt||r.datasetVersion!==version||r.generatorVersion!=='apartments-v1'||records.some(x=>timestamp(x.sourceObservedAt)>generated))fail();exactArray(r.authorizedSources,SOURCES);integer(r.providerRowCount);if(r.candidateRecordCount!==records.length||r.receiptExclusion!=='compilation/apartment-receipt.json')fail();if(r.generatorCommit!==null&&!/^[a-f0-9]{40}$/.test(r.generatorCommit))fail();exact(r.sourceCounts,SOURCES);let total=0;for(const source of SOURCES){const c=exact(r.sourceCounts[source],['providerRowCount','candidateRecordCount','payloadSha256','quarantinedCount']);total+=integer(c.providerRowCount);if(c.candidateRecordCount!==records.length||sha(c.payloadSha256).length!==64||c.quarantinedCount!==0)fail()}if(total!==r.providerRowCount)fail();exact(r.sourcePayloadBindings,records.map(x=>x.id));for(const x of records)if(r.sourcePayloadBindings[x.id]!==x.sourcePayloadSha256)fail();if(!canonicalBytes(r.unitContract).equals(canonicalBytes({totalUnit:'KRW',areaUnit:'m2',perAreaUnit:'KRW/m2',decimalScale:2,rounding:'ROUND_HALF_UP',equation:'amountPerArea=amountTotal/floorArea'}))||!canonicalBytes(r.freshnessContract).equals(canonicalBytes({zone:'Asia/Seoul',freshThrough:'first-day-of-second-following-month-at-00:00:00+09:00-inclusive'})))fail();exactArray(r.operationalBlockers,OPERATIONAL_BLOCKERS);descriptors(bytesByPath,r,records);if(!canonicalBytes(r.inventoryTotals).equals(canonicalBytes({files:3,candidateRecords:records.length,searchRecords:records.length,schemas:1}))||!canonicalBytes(r).equals(bytes))fail();return r}
function conditions(record){return {referenceMonth:record.referenceMonth,region:record.complex.region,householdCount:record.complex.householdCount,floorArea:record.complex.floorArea,heatingType:record.complex.heatingType,useApprovalDate:record.complex.useApprovalDate}}
function binding(records){const rows=[...records].sort((a,b)=>cmp(a.id,b.id)).map(r=>({id:r.id,sha256:digest(Buffer.concat([Buffer.from('breadlab:data-atlas:apartment-cohort-input-record:v1\0'),canonicalBytes(r)]))}));return {recordCount:rows.length,recordIds:rows.map(x=>x.id),projectionSha256:digest(Buffer.concat([Buffer.from('breadlab:data-atlas:apartment-cohort-input-set:v1\0'),canonicalBytes({recordCount:rows.length,records:rows})]))}}
function money(c){return `${c/100n}.${String(c%100n).padStart(2,'0')}`}
function roundRatio(a,b){return (2n*a+b)/(2n*b)}
function recomputeCohorts(records){const groups=new Map();for(const r of records){const c=conditions(r),k=canonicalBytes(c).toString('utf8');if(!groups.has(k))groups.set(k,[c,[]]);groups.get(k)[1].push(r)}const cohorts=[],suppressed=[];for(const k of [...groups.keys()].sort(cmp)){const [c,members]=groups.get(k);members.sort((a,b)=>cmp(a.id,b.id));const statistics=[];let maximum=0;for(let si=0;si<3;si++){const costs=members.map(r=>[r.id,r.costs[si]]),kind=new Set(costs.map(x=>x[1].kind));if(kind.size!==1)fail();const counts=Object.fromEntries(STATUSES.map(s=>[s,0]));for(const [,x] of costs)counts[x.status]++;for(const [metric,unit] of [['amountTotal','KRW'],['amountPerArea','KRW/m2']]){const vals=costs.filter(([,x])=>['reported_value','reported_zero'].includes(x.status)).map(([id,x])=>[id,decimal(x[metric].value)]);maximum=Math.max(maximum,vals.length);if(vals.length<10)continue;vals.sort((a,b)=>a[1]===b[1]?cmp(a[0],b[0]):a[1]<b[1]?-1:1);const nums=vals.map(x=>x[1]),mid=Math.floor(nums.length/2),median=nums.length%2?nums[mid]:roundRatio(nums[mid-1]+nums[mid],2n);statistics.push({sourceId:COST_SOURCES[si],costKind:[...kind][0],metric,unit,sampleSize:vals.length,memberIds:vals.map(x=>x[0]).sort(cmp),statusCounts:counts,mean:money(roundRatio(nums.reduce((a,b)=>a+b,0n),BigInt(nums.length))),median:money(median),conditions:structuredClone(c)})}}
    const conditionDigest=digest(Buffer.concat([Buffer.from('breadlab:data-atlas:apartment-cohort-condition:v1\0'),Buffer.from(k)]));if(statistics.length)cohorts.push({cohortId:`apartment-cohort:${conditionDigest}`,conditions:c,memberCount:members.length,memberIds:members.map(x=>x.id),statistics:statistics.sort((a,b)=>cmp(`${a.sourceId}:${a.costKind}:${a.metric}`,`${b.sourceId}:${b.costKind}:${b.metric}`))});else suppressed.push({conditionsSha256:conditionDigest,reason:'minimum-valid-sample-not-met',maximumValidSampleSize:maximum})}
  cohorts.sort((a,b)=>cmp(a.cohortId,b.cohortId));suppressed.sort((a,b)=>cmp(a.conditionsSha256,b.conditionsSha256));return {document:{schemaVersion:'apartment-comparable-cohorts-v1',provenance:ALGORITHM,inputBinding:binding(records),cohorts},suppressed}}
function validateCohort(cohortBytes,receiptBytes,schemaBytes,shardBytes,records){const doc=parseJson(cohortBytes),receipt=parseJson(receiptBytes);if(!Array.isArray(doc.cohorts))fail();for(const cohort of doc.cohorts){calendarDate(cohort?.conditions?.useApprovalDate);if(!Array.isArray(cohort.statistics))fail();for(const statistic of cohort.statistics)calendarDate(statistic?.conditions?.useApprovalDate)}const expected=recomputeCohorts(records);if(!canonicalBytes(doc).equals(cohortBytes)||!canonicalBytes(receipt).equals(receiptBytes)||!canonicalBytes(doc).equals(canonicalBytes(expected.document)))fail();exact(receipt,['schemaVersion','provenance','inputRecordCount','inputRecordIds','inputProjectionSha256','inputShardSha256','outputSha256','publishableCohortCount','suppressed','files']);if(receipt.schemaVersion!=='apartment-cohort-compilation-receipt-v1'||!canonicalBytes(receipt.provenance).equals(canonicalBytes(ALGORITHM))||receipt.inputRecordCount!==records.length||JSON.stringify(receipt.inputRecordIds)!==JSON.stringify(expected.document.inputBinding.recordIds)||receipt.inputProjectionSha256!==expected.document.inputBinding.projectionSha256||receipt.inputShardSha256!==digest(shardBytes)||receipt.outputSha256!==digest(cohortBytes)||receipt.publishableCohortCount!==doc.cohorts.length||!canonicalBytes(receipt.suppressed).equals(canonicalBytes(expected.suppressed)))fail();if(!Array.isArray(receipt.files)||receipt.files.length!==3)fail();const expectedFiles=[{path:'cohorts/apartment-cohorts.json',role:'cohort-document',schemaVersion:'apartment-comparable-cohorts-v1',sha256:digest(cohortBytes),bytes:cohortBytes.length,recordCount:doc.cohorts.length},{path:'compilation/apartment-cohorts-receipt.json',role:'commit-marker',schemaVersion:'apartment-cohort-compilation-receipt-v1'},{path:'schemas/apartment-comparable-cohorts-v1.schema.json',role:'schema',schemaVersion:'json-schema-2020-12',sha256:digest(schemaBytes),bytes:schemaBytes.length}];if(!canonicalBytes(receipt.files).equals(canonicalBytes(expectedFiles)))fail();return {doc,receipt}}
function esc(v){return String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')}
function grouped(v){const [a,b]=v.split('.');return `${a.replace(/\B(?=(\d{3})+(?!\d))/g,',')}${b==='00'?'':`.${b}`}`}
const statusLabel={missing:'미공시',withheld:'비공개',invalid:'유효하지 않음',out_of_range:'범위 초과'}
function shown(cost,metric){if(statusLabel[cost.status])return statusLabel[cost.status];const unit=metric==='amountTotal'?'원':'원/㎡';return `${grouped(cost[metric].value)}${unit}`}
function markedCost(cost,metric){const attributes=statusLabel[cost.status]?'':` data-atlas-core-value="${esc(cost[metric].value)}" data-unit="${esc(cost[metric].unit)}"`;return `<td${attributes}>${shown(cost,metric)}</td>`}
function renderHtml(record,cohort){const c=record.complex,sourceRows=record.costs.map(x=>`<tr><td>${esc(x.kind)}</td>${markedCost(x,'amountTotal')}${markedCost(x,'amountPerArea')}<td>${esc(x.status)}</td><td><time data-atlas-observed-at="${esc(x.sourceObservedAt)}">${esc(x.sourceObservedAt)}</time></td><td>${esc(record.freshness.freshThrough)}</td><td><p data-atlas-source="${esc(x.sourceId)}"><a href="${CATALOG[x.sourceId]}">${esc(ATTRIBUTION[x.sourceId])}</a></p></td></tr>`).join('\n');let comparison='<p>비교 표본 부족/제공하지 않음</p>';if(cohort){const rows=cohort.statistics.map(x=>`<tr><td>${esc(x.costKind)}</td><td>${esc(x.metric==='amountTotal'?'총액':'면적당 금액')}</td><td>${x.sampleSize}</td><td>${grouped(x.mean)} ${esc(x.unit)}</td><td>${grouped(x.median)} ${esc(x.unit)}</td><td>${STATUSES.map(s=>`${s}: ${x.statusCounts[s]}`).join(', ')}</td></tr>`).join('\n');comparison=`<p>비교 조건: ${esc(JSON.stringify(cohort.conditions))}</p><p>알고리즘: ${esc(ALGORITHM.algorithmVersion)}; 최소 표본 ${ALGORITHM.minimumSampleSize}; 실제 구성원 ${cohort.memberCount}</p><table><thead><tr><th>비용</th><th>지표</th><th>sampleSize</th><th>평균</th><th>중앙값</th><th>상태별 수</th></tr></thead><tbody>${rows}</tbody></table>`}return Buffer.from(`<!doctype html>\n<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(c.name)} 관리비</title>${renderDataAtlasSeoHead({canonical:`https://www.breadlab.ai/data/apartments/${encodeURIComponent(record.id)}/`,indexable:false})}</head><body><main><p><strong>합성 테스트 데이터 — 운영·실데이터가 아님</strong></p><h1>${esc(c.name)}</h1><section><h2>단지 정보</h2><dl><dt>지역</dt><dd>${esc(c.region)}</dd><dt>기준월</dt><dd>${esc(record.referenceMonth)}</dd><dt>면적</dt><dd>${grouped(c.floorArea.value)}㎡</dd><dt>세대수</dt><dd>${c.householdCount}</dd><dt>난방</dt><dd>${esc(c.heatingType)}</dd><dt>사용승인일</dt><dd>${esc(c.useApprovalDate)}</dd><dt>레코드 ID</dt><dd>${esc(record.id)}</dd><dt>kaptCode</dt><dd>${esc(record.kaptCode)} (제공자 식별자이며 영구 canonical identity가 아님)</dd></dl><p data-atlas-source="${SOURCES[0]}"><a href="${CATALOG[SOURCES[0]]}">${esc(ATTRIBUTION[SOURCES[0]])}</a></p></section><section><h2>관리비 상세</h2><table><thead><tr><th>source-kind</th><th>총액</th><th>면적당 금액</th><th>status</th><th>observedAt</th><th>freshThrough</th><th>source</th></tr></thead><tbody>${sourceRows}</tbody></table><p>0원은 reported_zero이며, 누락 상태를 0으로 바꾸지 않습니다.</p></section><section><h2>동일 조건 비교</h2>${comparison}</section><aside data-atlas-scope><p>K-apt 단지별 관리비와 동일 조건 비교 통계.</p><p>관리 품질·효율성·법적 적정성·추천/순위를 뜻하지 않음.</p><p>단지 수준 aggregate factual data이며 세대·개인을 추론하지 않습니다.</p></aside></main></body></html>`,'utf8')}
function rootPin(files,bytes){const descriptors=files.map(p=>({path:p,sha256:digest(bytes.get(p)),byteCount:bytes.get(p).length}));return {files:descriptors,rootSha256:digest(canonicalBytes(descriptors))}}
function writeDurable(target,body){mkdirSync(path.dirname(target),{recursive:true,mode:0o700});const fd=openSync(target,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);try{writeFileSync(fd,body);fsyncSync(fd)}finally{closeSync(fd)}}
function forEntries(target,fn){const d=opendirSync(target);try{for(;;){const e=d.readSync();if(e===null)break;fn(e)}}finally{d.closeSync()}}
function fsyncTree(root){
  const directories=[],pending=[root]
  while(pending.length){
    const directory=pending.pop()
    directories.push(directory)
    forEntries(directory,entry=>{if(entry.isDirectory())pending.push(path.join(directory,entry.name))})
  }
  for(const directory of directories.reverse()){
    const fd=openOwnedDirectory(directory)
    try{fsyncSync(fd)}finally{closeSync(fd)}
  }
}
function openOwnedDirectory(target){
  const before=validateApartmentPathStat(lstatSync(target),'directory')
  const fd=openSync(target,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW)
  try{
    if(!sameIdentity(before,validateApartmentPathStat(fstatSync(fd),'directory')))fail()
    return fd
  }catch(error){closeSync(fd);throw error}
}
function assertRetainedDirectory(target,fd){
  const named=validateApartmentPathStat(lstatSync(target),'directory')
  const retained=validateApartmentPathStat(fstatSync(fd),'directory')
  if(!sameIdentity(named,retained))fail()
}
function fsyncPublicationParent(fd){
  if(process.env.DATA_ATLAS_RENDERER_TEST_FAULT==='parent-fsync')fail()
  fsyncSync(fd)
}
function atomic(source,dest){try{const b=execFileSync('/usr/bin/python3',[RENAME_HELPER,source,dest],{encoding:'buffer',env:{PATH:'/usr/bin:/bin',LANG:'C'},timeout:5000,maxBuffer:1024});if(b.length)fail()}catch{fail()}}
function outputDirs(payloads){const d=new Set();for(const p of payloads.keys()){let x=path.posix.dirname(p);while(x!=='.'){d.add(x);x=path.posix.dirname(x)}}return [...d].sort(cmp)}
function verifyExisting(output,payloads){
  assertDir(output)
  const inventory=walkBoundedInventory(output,{maxEntries:5000,maxDepth:16,maxTotalBytes:MAX_TOTAL})
  const directories=outputDirs(payloads)
  if(JSON.stringify(inventory.files)!==JSON.stringify([...payloads.keys()].sort(cmp))||JSON.stringify(inventory.directories)!==JSON.stringify(directories))fail()
  for(const directory of directories)assertDir(path.join(output,...directory.split('/')))
  for(const [relative,body] of payloads){
    if(!readRegular(path.join(output,...relative.split('/')),Math.max(MAX_FILE,MAX_HTML)).equals(body))fail()
  }
  return true
}
function readRoot(root,files,dirs){assertDir(root);const inv=walkBoundedInventory(root,{maxEntries:32,maxDepth:8,maxTotalBytes:64*1024*1024});if(JSON.stringify(inv.files)!==JSON.stringify(files)||JSON.stringify(inv.directories)!==JSON.stringify(dirs))fail();for(const d of dirs)assertDir(path.join(root,...d.split('/')));return new Map(files.map(p=>[p,readRegular(path.join(root,...p.split('/')))]))}
function parseArgs(argv){if(argv.filter(x=>x==='--accept-synthetic-input').length!==1)fail();const rest=argv.filter(x=>x!=='--accept-synthetic-input'),allowed=new Set(['--input','--cohort-input','--output','--generated-at']);if(rest.length!==8)fail();const o={};for(let i=0;i<8;i+=2){if(!allowed.has(rest[i])||Object.hasOwn(o,rest[i])||!rest[i+1])fail();o[rest[i]]=rest[i+1]}for(const k of ['--input','--cohort-input','--output'])if(typeof o[k]!=='string'||!path.isAbsolute(o[k])||path.normalize(o[k])!==o[k]||o[k].includes('\\')||o[k].includes('\0'))fail();timestamp(o['--generated-at']);return {input:o['--input'],cohortInput:o['--cohort-input'],output:o['--output'],generatedAt:o['--generated-at']}}

export async function renderApartment({input,cohortInput,output,generatedAt}){
  timestamp(generatedAt)
  const outputParent=path.dirname(output)
  assertDir(outputParent)
  if(input===cohortInput)fail()
  const version=path.basename(input)
  if(!DATASET.test(version)||path.basename(output)!==`${version}-rendered`)fail()
  for(const candidate of [input,cohortInput]){
    if(path.relative(candidate,output)===''||!path.relative(candidate,output).startsWith('..')||!path.relative(output,candidate).startsWith('..'))fail()
  }
  const a=readRoot(input,APARTMENT_RENDERER_CONTRACT.apartmentInventory,['compilation','schemas','shards']),b=readRoot(cohortInput,APARTMENT_RENDERER_CONTRACT.cohortInventory,['cohorts','compilation','schemas'])
  if(digest(a.get('schemas/apartment-management-cost-v1.schema.json'))!==CHECKED_SCHEMA_SHA256)fail()
  const cohortSchema=b.get('schemas/apartment-comparable-cohorts-v1.schema.json'),schemaAuthority=APARTMENT_RENDERER_CONTRACT.cohortSchemaAuthority;if(cohortSchema.length!==schemaAuthority.byteCount||digest(cohortSchema)!==schemaAuthority.sha256)fail()
  const shard=parseJson(a.get('shards/0000.json')),index=parseJson(a.get('search-index.json'));exact(shard,['schemaVersion','service','datasetVersion','shard','records']);exact(index,['schemaVersion','service','datasetVersion','records']);if(shard.schemaVersion!=='shard-v1'||shard.service!=='apartments'||shard.datasetVersion!==version||shard.shard!=='0000'||index.schemaVersion!=='search-index-v1'||index.service!=='apartments'||index.datasetVersion!==version||!Array.isArray(shard.records)||!shard.records.length||shard.records.length>MAX_RECORDS||!Array.isArray(index.records)||index.records.length!==shard.records.length||!canonicalBytes(shard).equals(a.get('shards/0000.json'))||!canonicalBytes(index).equals(a.get('search-index.json')))fail()
  const records=shard.records.map(validateRecord),ids=new Set();for(let i=0;i<records.length;i++){const r=records[i],x=exact(index.records[i],['id','shard','label','searchTokens']);if(ids.has(r.id)||x.id!==r.id||x.shard!=='shards/0000.json'||x.label!==r.complex.name||JSON.stringify(x.searchTokens)!==JSON.stringify([...new Set([r.complex.name,r.kaptCode])].sort(cmp)))fail();ids.add(r.id)}
  validateApartmentReceipt(a.get('compilation/apartment-receipt.json'),a,version,records,generatedAt)
  const cohort=validateCohort(b.get('cohorts/apartment-cohorts.json'),b.get('compilation/apartment-cohorts-receipt.json'),b.get('schemas/apartment-comparable-cohorts-v1.schema.json'),a.get('shards/0000.json'),records)
  const cohortByMember=new Map();for(const c of cohort.doc.cohorts)for(const id of c.memberIds){if(!ids.has(id)||cohortByMember.has(id))fail();cohortByMember.set(id,c)}
  const payloads=new Map([...a,...b]),pages=[];let htmlBytes=0;for(const r of records){const route=`pages/apartments/${r.id}/index.html`,html=renderHtml(r,cohortByMember.get(r.id));if(html.length>MAX_HTML||(htmlBytes+=html.length)>MAX_TOTAL)fail();payloads.set(route,html);pages.push({recordId:r.id,route,recordSha256:digest(canonicalBytes(r)),htmlSha256:digest(html),htmlBytes:html.length})}pages.sort((x,y)=>cmp(x.route,y.route))
  const apartmentPin=rootPin(APARTMENT_RENDERER_CONTRACT.apartmentInventory,a),cohortPin=rootPin(APARTMENT_RENDERER_CONTRACT.cohortInventory,b),generatorCommit=digest(Buffer.from(resolveRepositoryHead(REPO),'ascii'))
  const receipt={schemaVersion:APARTMENT_RENDERER_CONTRACT.pageReceiptSchema,service:'apartments',datasetVersion:version,generatedAt,generatorVersion:APARTMENT_RENDERER_CONTRACT.generatorVersion,generatorCommit,synthetic:true,inputRoots:{apartment:apartmentPin,cohort:cohortPin},cohort:{documentSha256:digest(b.get('cohorts/apartment-cohorts.json')),receiptSha256:digest(b.get('compilation/apartment-cohorts-receipt.json')),provenance:ALGORITHM,publishableCohortCount:cohort.doc.cohorts.length,suppressedCount:cohort.receipt.suppressed.length},pages,totals:{inputFiles:7,records:records.length,pages:pages.length,htmlBytes,outputFiles:7+pages.length+1}}
  const receiptBytes=Buffer.from(`${JSON.stringify(receipt)}\n`);if(receiptBytes.length>2*1024*1024)fail();payloads.set(APARTMENT_RENDERER_CONTRACT.pageReceipt,receiptBytes)
  const parentDescriptor=openOwnedDirectory(outputParent)
  try{
    try{
      lstatSync(output)
      verifyExisting(output,payloads)
      assertRetainedDirectory(outputParent,parentDescriptor)
      fsyncPublicationParent(parentDescriptor)
      return true
    }catch(error){
      if(error?.message==='rendering-failed'||error?.code!=='ENOENT')throw error
    }

    const token=randomBytes(16).toString('hex')
    const probe=path.join(outputParent,`.apartment-probe-source-${token}`)
    const probeDestination=path.join(outputParent,`.apartment-probe-target-${token}`)
    mkdirSync(probe,{mode:0o700})
    try{atomic(probe,probeDestination)}
    finally{rmSync(probe,{recursive:true,force:true});rmSync(probeDestination,{recursive:true,force:true})}

    const stage=path.join(outputParent,`.apartment-stage-${token}`)
    mkdirSync(stage,{mode:0o700})
    let interrupted=false,release=null,visible=false
    const cleanup=()=>{interrupted=true;if(!visible)rmSync(stage,{recursive:true,force:true});release?.()}
    process.once('SIGINT',cleanup)
    process.once('SIGTERM',cleanup)
    try{
      let written=0
      for(const [relative,body] of payloads){
        if(process.env.DATA_ATLAS_RENDERER_TEST_FAULT==='write')fail()
        writeDurable(path.join(stage,...relative.split('/')),body)
        written++
        await new Promise(resolve=>setImmediate(resolve))
        if(process.env.DATA_ATLAS_RENDERER_TEST_HOOK==='pause-after-first-write'&&written===1){
          process.stdout.write('materialized\n')
          await new Promise(resolve=>{const timeout=setTimeout(resolve,5000);release=()=>{clearTimeout(timeout);resolve()}})
          release=null
        }
        if(interrupted)fail()
      }
      verifyExisting(stage,payloads)
      if(process.env.DATA_ATLAS_RENDERER_TEST_FAULT==='fsync')fail()
      fsyncTree(stage)
      if(interrupted)fail()
      assertRetainedDirectory(outputParent,parentDescriptor)
      atomic(stage,output)
      // The no-replace rename is the visibility commit point. Until the retained
      // parent is fsynced, any failure is indeterminate and output must survive.
      visible=true
      fsyncPublicationParent(parentDescriptor)
    }finally{
      process.removeListener('SIGINT',cleanup)
      process.removeListener('SIGTERM',cleanup)
      if(!visible)rmSync(stage,{recursive:true,force:true})
    }
    return receipt
  }finally{closeSync(parentDescriptor)}
}
async function main(){await renderApartment(parseArgs(process.argv.slice(2)))}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){try{await main()}catch{process.stderr.write('apartment-renderer: rendering-failed\n');process.exitCode=1}}
