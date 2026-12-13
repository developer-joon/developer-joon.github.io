#!/usr/bin/env node

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

const here = import.meta.dirname
const fixtureRoot = path.join(here, 'fixtures/data-atlas-artifacts')
const sha = value => createHash('sha256').update(value).digest('hex')
const json = value => Buffer.from(`${JSON.stringify(value)}\n`)
const generatedAt = '2026-12-05T01:02:03Z'
const compareCodeUnits = (left, right) => left < right ? -1 : left > right ? 1 : 0

function sortJson(value) {
  if (Array.isArray(value)) return value.map(sortJson)
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort((a, b) => a < b ? -1 : a > b ? 1 : 0).map(key => [key, sortJson(value[key])]))
  return value
}
const canonicalJson = value => Buffer.from(JSON.stringify(sortJson(value)))

async function put(root, relative, bytes, mode = 0o600) {
  const target = path.join(root, relative)
  await mkdir(path.dirname(target), { recursive: true })
  await writeFile(target, bytes, { mode })
}

async function buildFixture() {
  const parent = await mkdtemp(path.join(os.tmpdir(), 'data-atlas-artifact-test-'))
  const root = path.join(parent, 'synthetic-2026.1')
  await mkdir(root)
  const sources=['hrdkorea-ntq-exam-fees','hrdkorea-ntq-exam-schedules','hrdkorea-ntq-qualification-metadata','hrdkorea-ntq-qualification-statistics']
  const entries=[],registry={schemaVersion:'source-registry-v1',sources:[]}
  for(const sourceId of sources){const decision={schemaVersion:'source-review-decision-v1',sourceId,requestSha256:'a'.repeat(64),snapshotSha256:'b'.repeat(64),reviewerActor:'reviewer',decidedAt:generatedAt,reviewRuleVersion:'v1',status:'approved',permissions:{storeRaw:false,quote:false,summarize:true,normalize:true,derive:false,redistribute:true},terms:{url:'https://example.com/terms',observedAt:generatedAt,bodySha256:'c'.repeat(64)},attribution:'fixture',notes:null},bytes=json(decision),decisionPath=path.join(parent,`decisions/${sourceId}.json`),decisionSha256=sha(bytes);await put(parent,`decisions/${sourceId}.json`,bytes);entries.push({sourceId,decisionPath,decisionSha256});registry.sources.push({sourceId,service:'certifications',officialDatasetId:sourceId,provider:'Fixture',canonicalDocumentUrl:`https://example.com/${sourceId}`,endpoints:[{url:`https://example.com/api/${sourceId}`,credentialEnv:null,maxRequestsPerMinute:1,maxPageSize:1}],collection:{pagination:'page',closure:'total-count',retryableStatuses:[429]},license:{type:'fixture',termsUrl:'https://example.com/terms',attribution:'fixture',rawRetentionDays:0,correctionUrl:null},status:'approved',reviewSeal:{requestPath:`data/data-atlas/source-reviews/${sourceId}.request.json`,requestSha256:decision.requestSha256,snapshotSha256:decision.snapshotSha256,decisionSha256,reviewerActor:decision.reviewerActor,decidedAt:decision.decidedAt,reviewRuleVersion:decision.reviewRuleVersion,permissions:decision.permissions,terms:decision.terms,attribution:decision.attribution,notes:decision.notes}})}
  const registryBytes=json(registry);await put(parent,'source-registry.json',registryBytes)
  const decisionSet=json({schemaVersion:'source-decision-set-v1',service:'certifications',generatedAt,entries});await put(parent,'source-decision-set.json',decisionSet)
  const payloads = new Map()
  for (const relative of ['shards/a.json', 'search-index.json', 'pages/a.html']) payloads.set(relative, await readFile(path.join(fixtureRoot, relative)))
  payloads.set('schemas/certification-v1.schema.json', await readFile(path.join(fixtureRoot, 'certification-v1.schema.json')))
  const publicInventory=[...payloads].map(([relative,bytes])=>({path:relative,sha256:sha(bytes),byteCount:bytes.length})).sort((a,b)=>compareCodeUnits(a.path,b.path))
  const labels=['compilation-receipt','page-0000','page-receipt','schema','search-index','shard-0000']
  const projection={schemaVersion:'certification-verification-projection-v1',service:'certifications',datasetVersion:'synthetic-2026.1',generatedAt,sources,decisions:entries.map(({sourceId,decisionSha256})=>({sourceId,decisionSha256})),sourceDecisionSetSha256:sha(decisionSet),sourceRegistrySha256:sha(registryBytes),compilationReceiptSha256:'d'.repeat(64),pageReceiptSha256:'e'.repeat(64),sourcePayloadPins:sources.map((sourceId,index)=>({sourceId,payloadSha256:String(index+1).repeat(64)})),records:1,pages:1,inputInventory:labels.map((path,index)=>({path,sha256:String(index+1).repeat(64),byteCount:index+1})),publicInventory}
  payloads.set('verification/certification.json',json(projection))
  for (const [relative, bytes] of payloads) await put(root, relative, bytes)
  const shard = JSON.parse(payloads.get('shards/a.json')), recordBytes = canonicalJson(shard.records[0])
  const files = [...payloads].map(([relative, bytes]) => ({path:relative,sha256:sha(bytes),byteCount:bytes.length,recordCount:relative==='shards/a.json'||relative==='search-index.json'?1:0,schemaVersion:relative==='shards/a.json'?'shard-v1':relative==='search-index.json'?'search-index-v1':relative==='verification/certification.json'?'certification-verification-projection-v1':relative.endsWith('.html')?'page-html-v1':'json-schema-v1'})).sort((a,b)=>compareCodeUnits(a.path,b.path))
  const manifest={schemaVersion:'manifest-v1',service:'certifications',datasetVersion:'synthetic-2026.1',generatedAt,sourceObservedAt:null,sources,scopeText:'Synthetic contract fixture only',coverage:['synthetic'],exclusions:[],freshnessPolicy:{staleAfterDays:30,expireAfterDays:90},releaseState:'available',freshnessState:'fresh',recordCount:1,schemaSha256:sha(payloads.get('schemas/certification-v1.schema.json')),generatorVersion:'test-1',generatorCommit:'a'.repeat(64),previousDatasetVersion:null,files,pages:[{path:'pages/a.html',datasetVersion:'synthetic-2026.1',recordId:'synthetic-record-a',recordSha256:sha(recordBytes),htmlSha256:sha(payloads.get('pages/a.html'))}]}
  const manifestBytes=json(manifest);await put(root,'manifest.json',manifestBytes)
  const receipt={schemaVersion:'verifier-receipt-v1',service:'certifications',datasetVersion:'synthetic-2026.1',manifestSha256:sha(manifestBytes),verifiedAt:generatedAt,verifierVersion:'data-atlas-artifact-verifier-v1',status:'verified',totals:{files:files.length,pages:1,records:1,bytes:[...payloads.values()].reduce((sum,bytes)=>sum+bytes.length,0)},performance:{durationMs:0,peakMemoryBytes:0}}
  const receiptBytes=json(receipt);await put(root,'verification/receipt.json',receiptBytes)
  const inventory=[];async function walk(relative=''){for(const entry of await readdir(path.join(root,relative),{withFileTypes:true})){const child=relative?`${relative}/${entry.name}`:entry.name;if(entry.isDirectory())await walk(child);else inventory.push({path:child,sha256:sha(await readFile(path.join(root,child)))})}}await walk();inventory.sort((a,b)=>compareCodeUnits(a.path,b.path))
  const candidate={schemaVersion:'candidate-v1',service:'certifications',datasetVersion:'synthetic-2026.1',generatedAt,sources,sourceDecisionSetSha256:sha(decisionSet),manifestPath:'manifest.json',manifestSha256:sha(manifestBytes),verifierReceiptPath:'verification/receipt.json',verifierReceiptSha256:sha(receiptBytes),files:inventory}
  await put(parent,'candidate-v1.json',json(candidate))
  return {parent,root,manifest,receipt,candidate}
}

async function loadVerifier() { return import('./verify-data-atlas-artifacts.mjs') }

async function withFixture(run) {
  const fixture = await buildFixture()
  try { return await run(fixture) } finally { await rm(fixture.parent, { recursive: true, force: true }) }
}

async function mutateJson(file, mutate) {
  const value = JSON.parse(await readFile(file, 'utf8'))
  mutate(value)
  await writeFile(file, json(value))
}

async function repinArtifact(parent, root) {
  const manifestBytes = await readFile(path.join(root, 'manifest.json'))
  const receiptPath = path.join(root, 'verification/receipt.json')
  const receipt = JSON.parse(await readFile(receiptPath, 'utf8'))
  receipt.manifestSha256 = sha(manifestBytes)
  try {
    const manifest = JSON.parse(manifestBytes)
    receipt.totals = {
      files: manifest.files.length,
      pages: manifest.pages.length,
      records: manifest.recordCount,
      bytes: manifest.files.reduce((sum, file) => sum + file.byteCount, 0),
    }
  } catch { /* malformed-manifest tests keep the existing derived totals */ }
  await writeFile(receiptPath, json(receipt))
  const receiptBytes = await readFile(receiptPath)
  await mutateJson(path.join(parent, 'candidate-v1.json'), candidate => {
    candidate.manifestSha256 = sha(manifestBytes)
    candidate.verifierReceiptSha256 = sha(receiptBytes)
    candidate.files.find(file => file.path === 'manifest.json').sha256 = sha(manifestBytes)
    candidate.files.find(file => file.path === 'verification/receipt.json').sha256 = sha(receiptBytes)
  })
}

async function repinPublicFile(parent, root, relative, { serviceSchema = false } = {}) {
  const bytes = await readFile(path.join(root, relative))
  const projectionPath=path.join(root,'verification/certification.json')
  if(relative!=='verification/certification.json')await mutateJson(projectionPath,projection=>{const pin=projection.publicInventory.find(file=>file.path===relative);if(pin){pin.sha256=sha(bytes);pin.byteCount=bytes.length}})
  const projectionBytes=await readFile(projectionPath)
  await mutateJson(path.join(root, 'manifest.json'), manifest => {
    const descriptor = manifest.files.find(file => file.path === relative)
    descriptor.sha256 = sha(bytes)
    descriptor.byteCount = bytes.length
    const projectionDescriptor=manifest.files.find(file=>file.path==='verification/certification.json');projectionDescriptor.sha256=sha(projectionBytes);projectionDescriptor.byteCount=projectionBytes.length
    if (serviceSchema) manifest.schemaSha256 = sha(bytes)
  })
  await mutateJson(path.join(parent, 'candidate-v1.json'), candidate => {
    candidate.files.find(file => file.path === relative).sha256 = sha(bytes)
    candidate.files.find(file=>file.path==='verification/certification.json').sha256=sha(projectionBytes)
  })
  await repinArtifact(parent, root)
}

async function mutateAndRepinCertificationRecord(fixture, mutate) {
  let record
  await mutateJson(path.join(fixture.root, 'shards/a.json'), shard => { mutate(shard.records[0]); record=shard.records[0] })
  await mutateJson(path.join(fixture.root, 'manifest.json'), manifest => { manifest.pages[0].recordSha256=sha(canonicalJson(record)) })
  await repinPublicFile(fixture.parent, fixture.root, 'shards/a.json')
}

function statisticsPartition(examinees, passed, passRate) {
  const sourced=(value,unit)=>({status:value===0?'reported_zero':'reported_value',value,unit,sourceRefs:['synthetic-source']})
  return {year:2026,round:1,stage:'written',examinees:sourced(examinees,'people'),passed:sourced(passed,'people'),passRate:sourced(passRate,'percent'),sourceRefs:['synthetic-source'],sourceObservedAt:generatedAt,freshness:{state:'fresh',staleAfterHours:9600,expireAfterHours:19200}}
}

test('validates the exact company employment lineage runtime contract and record bindings', async () => {
  const { validateCompanyEmploymentLineageReceipt } = await loadVerifier()
  const record = { companyId: 'KR-BIZ-1', reportType: 'annual', reportPeriodStart: '2026-01-01', reportPeriodEnd: '2026-12-31', reportId: '20261231000001', correctedReportId: '20251231000001' }
  const valid = { schemaVersion: 'company-employment-lineage-receipt-v1', synthetic: true, previousShardSha256: 'a'.repeat(64), previousDatasetVersion: '2025', currentDatasetVersion: '2026', records: [
    { companyId: record.companyId, reportType: record.reportType, reportPeriodStart: record.reportPeriodStart, reportPeriodEnd: record.reportPeriodEnd,
      currentReportId: record.reportId, previousReportId: '20251231000001', correctedReportId: record.correctedReportId },
  ] }
  assert.equal(validateCompanyEmploymentLineageReceipt(valid, [record], { service: 'company-employment', datasetVersion: '2026', previousDatasetVersion: '2025' }), valid)
  const mutations = [
    value => { value.extra = true }, value => { delete value.synthetic }, value => { value.synthetic = 'true' },
    value => { value.previousShardSha256 = null }, value => { value.currentDatasetVersion = 'other' },
    value => { value.records = [] }, value => { value.records[0].currentReportId = 'wrong' }, value => { value.records[0].correctedReportId = null },
    value => { value.records[0].previousReportId = 'unbound' },
  ]
  for (const mutate of mutations) {
    const changed = structuredClone(valid); mutate(changed)
    assert.throws(() => validateCompanyEmploymentLineageReceipt(changed, [record], { service: 'company-employment', datasetVersion: '2026', previousDatasetVersion: '2025' }), /lineage/)
  }
  for (const reportId of ['20991231000001"', '1234567890123', '123456789012345', '１２３４５６７８９０１２３４', '+1234567890123', '-1234567890123', ' 12345678901234', '12345678901234 ']) {
    for (const field of ['currentReportId', 'previousReportId', 'correctedReportId']) {
      const changed = structuredClone(valid)
      const changedRecord = structuredClone(record)
      if (field === 'currentReportId') {
        changed.records[0].currentReportId = reportId
        changedRecord.reportId = reportId
      } else {
        changed.records[0].previousReportId = reportId
        changed.records[0].correctedReportId = reportId
        changedRecord.correctedReportId = reportId
      }
      assert.throws(() => validateCompanyEmploymentLineageReceipt(changed, [changedRecord], { service: 'company-employment', datasetVersion: '2026', previousDatasetVersion: '2025' }), /lineage/)
    }
  }
})

test('rejects a retained company lineage receipt on a cross-service candidate after repinning inventory', async () => withFixture(async fixture => {
  const bytes = Buffer.from('{"currentDatasetVersion":"synthetic-2026.1","previousDatasetVersion":null,"previousShardSha256":null,"records":[],"schemaVersion":"company-employment-lineage-receipt-v1","synthetic":true}\n')
  await put(fixture.root, 'verification/lineage-receipt.json', bytes)
  await mutateJson(path.join(fixture.parent, 'candidate-v1.json'), candidate => {
    candidate.files.push({ path: 'verification/lineage-receipt.json', sha256: sha(bytes) })
    candidate.files.sort((a, b) => compareCodeUnits(a.path, b.path))
  })
  const { verifyDataAtlasArtifact } = await loadVerifier()
  await assert.rejects(verifyDataAtlasArtifact(fixture.root), /lineage.*forbidden|forbidden.*lineage/)
}))

test('verifies an exact immutable artifact and returns its deterministic receipt without writing', async () => withFixture(async ({ root, receipt }) => {
  const before = await snapshot(root)
  const { verifyDataAtlasArtifact } = await loadVerifier()
  assert.deepEqual(await verifyDataAtlasArtifact(root), receipt)
  assert.deepEqual(await snapshot(root), before)
}))

test('only company employment may use the temporary rendered dataset basename', async () => withFixture(async fixture => {
  const rendered = `${fixture.root}-rendered`
  await rename(fixture.root, rendered)
  fixture.root = rendered
  const { verifyDataAtlasArtifact } = await loadVerifier()
  await assert.rejects(verifyDataAtlasArtifact(fixture.root), /dataset binding mismatch/)
}))

test('canonical JSON bytes ignore object insertion order and use UTF-16 key ordering', async () => {
  const { canonicalJsonBytes } = await loadVerifier()
  const left = { z: { b: 2, a: 1 }, '\uE000': 3, '𐀀': 4 }
  const right = { '𐀀': 4, '\uE000': 3, z: { a: 1, b: 2 } }
  assert.deepEqual(canonicalJsonBytes(left), canonicalJsonBytes(right))
  assert.equal(canonicalJsonBytes(left).toString(), '{"z":{"a":1,"b":2},"𐀀":4,"":3}')
  assert.throws(() => canonicalJsonBytes({ value: String.fromCharCode(0xD800) }), /surrogate/)
})

test('accepts a production-shaped service record in a shard', async () => withFixture(async ({ root }) => {
  const shard = JSON.parse(await readFile(path.join(root, 'shards/a.json'), 'utf8'))
  assert.equal(shard.records[0].schemaVersion, 'certification-v1')
  assert.equal(shard.records[0].recordState, 'not_collected')
  const { verifyDataAtlasArtifact } = await loadVerifier()
  await verifyDataAtlasArtifact(root)
}))

test('rejects a generic-only shard record after all mutable digests are repinned', async () => withFixture(async fixture => {
  await mutateJson(path.join(fixture.root, 'shards/a.json'), shard => { shard.records[0] = { id: 'synthetic-record-a' } })
  await repinPublicFile(fixture.parent, fixture.root, 'shards/a.json')
  const { verifyDataAtlasArtifact } = await loadVerifier()
  await assert.rejects(verifyDataAtlasArtifact(fixture.root), /service record|record.*schema/)
}))

for (const [name, mutate] of Object.entries({
  'schedule date ordering': record => { record.schedulePartitions=[{year:2026,round:1,stage:'written',registrationStart:'2026-02-01',registrationEnd:'2026-01-01',examStart:null,examEnd:null,resultDate:null,sourceRefs:['synthetic-source'],sourceObservedAt:generatedAt,freshness:{state:'fresh',staleAfterHours:48,expireAfterHours:168}}] },
  'schedule partition key uniqueness with different payload': record => { const base={year:2026,round:1,stage:'written',registrationStart:null,registrationEnd:null,examStart:null,examEnd:null,resultDate:null,sourceRefs:['synthetic-source'],sourceObservedAt:generatedAt,freshness:{state:'fresh',staleAfterHours:48,expireAfterHours:168}}; record.schedulePartitions=[base,{...base,resultDate:'2026-03-01'}] },
  'passed less than or equal to examinees': record => { record.statisticsPartitions=[statisticsPartition(10,11,100)] },
  'zero denominator conditional': record => { record.statisticsPartitions=[statisticsPartition(0,0,0)] },
  'pass rate tolerance': record => { record.statisticsPartitions=[statisticsPartition(10,5,50.11)] },
})) test(`production verifier rejects runtime-only certification invariant: ${name}`, async () => withFixture(async fixture => {
  await mutateAndRepinCertificationRecord(fixture, mutate)
  const { verifyDataAtlasArtifact } = await loadVerifier()
  await assert.rejects(verifyDataAtlasArtifact(fixture.root), /service record|record.*schema/)
}))

test('page record pins use canonical bytes rather than insertion order', async () => withFixture(async fixture => {
  await mutateJson(path.join(fixture.root, 'shards/a.json'), shard => {
    shard.records[0] = Object.fromEntries(Object.entries(shard.records[0]).reverse())
  })
  await repinPublicFile(fixture.parent, fixture.root, 'shards/a.json')
  const { verifyDataAtlasArtifact } = await loadVerifier()
  await verifyDataAtlasArtifact(fixture.root)

  const shard = JSON.parse(await readFile(path.join(fixture.root, 'shards/a.json'), 'utf8'))
  await mutateJson(path.join(fixture.root, 'manifest.json'), manifest => {
    manifest.pages[0].recordSha256 = sha(Buffer.from(JSON.stringify(shard.records[0])))
  })
  await repinArtifact(fixture.parent, fixture.root)
  await assert.rejects(verifyDataAtlasArtifact(fixture.root), /page record/)
}))

test('inventory bounds every descendant entry including empty directories', async () => {
  const parent = await mkdtemp(path.join(os.tmpdir(), 'data-atlas-inventory-test-'))
  try {
    await mkdir(path.join(parent, 'one'))
    await mkdir(path.join(parent, 'two'))
    const { inventory } = await loadVerifier()
    assert.deepEqual(await inventory(parent, { maxEntries: 2 }), [])
    await mkdir(path.join(parent, 'three'))
    await assert.rejects(inventory(parent, { maxEntries: 2 }), /entry limit/)
    assert.deepEqual(await inventory(parent, { maxEntries: 1_000_000 }), [])
  } finally { await rm(parent, { recursive: true, force: true }) }
})

test('rejects empty directories outside the exact candidate structure', async () => withFixture(async fixture => {
  await mkdir(path.join(fixture.root, 'unclaimed-empty'))
  const { verifyDataAtlasArtifact } = await loadVerifier()
  await assert.rejects(verifyDataAtlasArtifact(fixture.root), /director|inventory|structure/)
}))

test('inventory uses ECMAScript code-unit order rather than locale collation', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'data-atlas-order-test-'))
  try {
    const names = ['Z.json', '_meta.json', 'a.json', 'é.json']
    for (const name of names) await writeFile(path.join(root, name), '{}')
    const localeOrder = [...names].sort((left, right) => left.localeCompare(right, 'en'))
    assert.notDeepEqual(localeOrder, names)
    const { inventory } = await loadVerifier()
    assert.deepEqual((await inventory(root)).map(entry => entry.path), names)
  } finally { await rm(root, { recursive: true, force: true }) }
})

async function snapshot(root) {
  const result = []
  async function walk(relative = '') {
    for (const entry of (await readdir(path.join(root, relative), { withFileTypes: true })).sort((a, b) => compareCodeUnits(a.name, b.name))) {
      const child = relative ? `${relative}/${entry.name}` : entry.name
      if (entry.isDirectory()) await walk(child)
      else result.push([child, sha(await readFile(path.join(root, child)))])
    }
  }
  await walk(); return result
}

for (const [name, mutate, pattern] of [
  ['missing file', ({ root }) => rm(path.join(root, 'pages/a.html')), /inventory|missing/],
  ['file replaced by directory', async ({ root }) => { await rm(path.join(root, 'pages/a.html')); await mkdir(path.join(root, 'pages/a.html')) }, /inventory|missing|director/],
  ['extra file', ({ root }) => put(root, 'extra.json', '{}'), /inventory|undeclared/],
  ['file hash', ({ root }) => writeFile(path.join(root, 'pages/a.html'), 'changed'), /hash|byte/],
  ['file byte count', async ({ root, parent }) => { await mutateJson(path.join(root, 'manifest.json'), m => { m.files.find(f => f.path === 'pages/a.html').byteCount++ }); await repinArtifact(parent, root) }, /byte count/],
  ['declared record count', async ({ root, parent }) => { await mutateJson(path.join(root, 'manifest.json'), m => { m.files.find(f => f.path === 'shards/a.json').recordCount = 0 }); await repinArtifact(parent, root) }, /record count/],
  ['schema hash', async ({ root, parent }) => { await mutateJson(path.join(root, 'manifest.json'), m => { m.schemaSha256 = 'c'.repeat(64) }); await repinArtifact(parent, root) }, /schema digest/],
  ['page record hash', async ({ root, parent }) => { await mutateJson(path.join(root, 'manifest.json'), m => { m.pages[0].recordSha256 = 'c'.repeat(64) }); await repinArtifact(parent, root) }, /page record/],
  ['page html hash', async ({ root, parent }) => { await mutateJson(path.join(root, 'manifest.json'), m => { m.pages[0].htmlSha256 = 'c'.repeat(64) }); await repinArtifact(parent, root) }, /page record|HTML/],
  ['unknown manifest major', async ({ root, parent }) => { await mutateJson(path.join(root, 'manifest.json'), m => { m.schemaVersion = 'manifest-v2' }); await repinArtifact(parent, root) }, /manifest.*schema v1/],
  ['source decision pin', ({ parent }) => writeFile(path.join(parent, 'source-decision-set.json'), '{}'), /source decision/],
  ['candidate pin', ({ parent }) => mutateJson(path.join(parent, 'candidate-v1.json'), c => { c.sourceDecisionSetSha256 = 'c'.repeat(64) }), /source decision/],
]) test(`rejects ${name}`, async () => withFixture(async fixture => {
  await mutate(fixture)
  const { verifyDataAtlasArtifact } = await loadVerifier()
  await assert.rejects(verifyDataAtlasArtifact(fixture.root), pattern)
}))

test('rejects a substituted service schema even when every mutable digest is repinned', async () => withFixture(async fixture => {
  await writeFile(path.join(fixture.root, 'schemas/certification-v1.schema.json'), '{}\n')
  await repinPublicFile(fixture.parent, fixture.root, 'schemas/certification-v1.schema.json', { serviceSchema: true })
  const { verifyDataAtlasArtifact } = await loadVerifier()
  await assert.rejects(verifyDataAtlasArtifact(fixture.root), /checked service schema/)
}))

test('rejects a search index record bound to the wrong declared shard', async () => withFixture(async fixture => {
  await mutateJson(path.join(fixture.root, 'search-index.json'), index => { index.records[0].shard = 'shards/z.json' })
  await repinPublicFile(fixture.parent, fixture.root, 'search-index.json')
  const { verifyDataAtlasArtifact } = await loadVerifier()
  await assert.rejects(verifyDataAtlasArtifact(fixture.root), /search index.*shard|record.*shard/)
}))

test('rejects manifest sources repinned to an unreviewed authority', async () => withFixture(async fixture => {
  await mutateJson(path.join(fixture.root, 'manifest.json'), manifest => { manifest.sources = ['unreviewed-source'] })
  await repinArtifact(fixture.parent, fixture.root)
  const { verifyDataAtlasArtifact } = await loadVerifier()
  await assert.rejects(verifyDataAtlasArtifact(fixture.root), /manifest.*source.*authority|source.*binding/)
}))

test('requires an explicitly present empty search index to cover nonempty records', async () => withFixture(async fixture => {
  await mutateJson(path.join(fixture.root, 'search-index.json'), index => { index.records = [] })
  await mutateJson(path.join(fixture.root, 'manifest.json'), manifest => {
    manifest.files.find(file => file.path === 'search-index.json').recordCount = 0
  })
  await repinPublicFile(fixture.parent, fixture.root, 'search-index.json')
  const { verifyDataAtlasArtifact } = await loadVerifier()
  await assert.rejects(verifyDataAtlasArtifact(fixture.root), /search index record inventory/)
}))

test('rejects symlinks, special files, noncanonical roots and traversal declarations', { skip: process.platform === 'win32' }, async () => {
  await withFixture(async fixture => {
    await rm(path.join(fixture.root, 'pages/a.html'))
    await symlink(path.join(fixture.parent, 'source-decision-set.json'), path.join(fixture.root, 'pages/a.html'))
    const { verifyDataAtlasArtifact } = await loadVerifier()
    await assert.rejects(verifyDataAtlasArtifact(fixture.root), /symbolic link/)
  })
  await withFixture(async fixture => {
    const fifo = path.join(fixture.root, 'special.fifo')
    assert.equal(spawnSync('mkfifo', [fifo]).status, 0)
    const { verifyDataAtlasArtifact } = await loadVerifier()
    await assert.rejects(verifyDataAtlasArtifact(fixture.root), /special|regular file/)
  })
  const { verifyDataAtlasArtifact } = await loadVerifier()
  await assert.rejects(verifyDataAtlasArtifact('../relative'), /absolute|canonical/)
  await withFixture(async fixture => {
    const raw = await readFile(path.join(fixture.root, 'manifest.json'), 'utf8')
    await writeFile(path.join(fixture.root, 'manifest.json'), raw.replace('"pages/a.html"', '"../a.html"'))
    await repinArtifact(fixture.parent, fixture.root)
    await assert.rejects(verifyDataAtlasArtifact(fixture.root), /manifest|path/)
  })
})

test('rejects duplicate-key and unknown-major JSON without echoing content or private paths', async () => withFixture(async fixture => {
  const { verifyDataAtlasArtifact } = await loadVerifier()
  await writeFile(path.join(fixture.root, 'manifest.json'), '{"schemaVersion":"manifest-v1","schemaVersion":"manifest-v2","secret":"DO_NOT_ECHO"}')
  await repinArtifact(fixture.parent, fixture.root)
  await assert.rejects(verifyDataAtlasArtifact(fixture.root), error => {
    assert.match(error.message, /duplicate JSON key/)
    assert.doesNotMatch(error.message, /DO_NOT_ECHO/)
    assert.doesNotMatch(error.message, new RegExp(fixture.parent.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    return true
  })
}))

test('CLI emits only the verified JSON receipt on stdout and sanitized failure on stderr', async () => withFixture(async ({ root, receipt }) => {
  const success = spawnSync(process.execPath, ['scripts/verify-data-atlas-artifacts.mjs', root], { cwd: path.resolve(here, '..'), encoding: 'utf8' })
  assert.equal(success.status, 0, success.stderr)
  assert.deepEqual(JSON.parse(success.stdout), receipt)
  const failure = spawnSync(process.execPath, ['scripts/verify-data-atlas-artifacts.mjs', `${root}/missing`], { cwd: path.resolve(here, '..'), encoding: 'utf8' })
  assert.equal(failure.status, 1)
  assert.match(failure.stderr, /^Data Atlas artifact verification failed: /)
  assert.doesNotMatch(failure.stderr, new RegExp(root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
}))
