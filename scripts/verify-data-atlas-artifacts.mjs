#!/usr/bin/env node

import { constants } from 'node:fs'
import { lstat, open, readdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import {
  activePointerSchema, apartmentCostSchema, candidateSchema, certificationSchema, certificationStagedMetadataSchema, certificationGeneralCalendarSchema, certificationVerificationProjectionSchema, companyEmploymentSchema,
  compareCodeUnits, manifestSchema, medicalCostSchema, searchIndexSchema, shardSchema,
  sourceDecisionSetSchema, supportProgramSchema, verifierReceiptSchema,
} from '../community-app/src/dataAtlas/contracts.ts'
import { validatePublicationAuthority } from './data-atlas-publication-authority.mjs'
import { validateCertificationProjection } from './certification-verification-projection.mjs'
import { assertCertificationPublicContent } from './certification-public-content-policy.mjs'

const MAX_FILES = 10_000
const MAX_ENTRIES = 10_000
const MAX_FILE_BYTES = 32 * 1024 * 1024
const MAX_TOTAL_BYTES = 256 * 1024 * 1024
const MAX_CANONICAL_DEPTH = 32
const MAX_CANONICAL_VALUES = 1_000_000
const CHECKED_SCHEMA_ROOT = path.resolve(import.meta.dirname, '../data/data-atlas/schemas')
const SERVICE_SCHEMA = {
  'company-employment': 'company-employment-v1', certifications: 'certification-v1', apartments: 'apartment-cost-v1',
  'support-programs': 'support-program-v1', 'medical-costs': 'medical-cost-v1',
}
const RECORD_SCHEMA = {
  'company-employment-v1': companyEmploymentSchema,
  'certification-v1': certificationSchema,
  'apartment-cost-v1': apartmentCostSchema,
  'support-program-v1': supportProgramSchema,
  'medical-cost-v1': medicalCostSchema,
}

class VerificationError extends Error {
  constructor(message) { super(message); this.name = 'VerificationError' }
}
const fail = message => { throw new VerificationError(message) }
const digest = bytes => createHash('sha256').update(bytes).digest('hex')

function assertScalarString(value) {
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index)
    if (code >= 0xD800 && code <= 0xDBFF) {
      const next = value.charCodeAt(index + 1)
      if (!Number.isInteger(next) || next < 0xDC00 || next > 0xDFFF) fail('canonical JSON contains a lone surrogate')
      index++
    } else if (code >= 0xDC00 && code <= 0xDFFF) fail('canonical JSON contains a lone surrogate')
  }
}

export function canonicalJsonBytes(value) {
  let visited = 0
  function serialize(current, depth) {
    if (++visited > MAX_CANONICAL_VALUES || depth > MAX_CANONICAL_DEPTH) fail('canonical JSON exceeds structural limit')
    if (current === null || typeof current === 'boolean') return JSON.stringify(current)
    if (typeof current === 'string') { assertScalarString(current); return JSON.stringify(current) }
    if (typeof current === 'number') {
      if (!Number.isFinite(current)) fail('canonical JSON contains an unsupported number')
      return JSON.stringify(current)
    }
    if (Array.isArray(current)) return `[${current.map(item => serialize(item, depth + 1)).join(',')}]`
    if (typeof current === 'object' && Object.getPrototypeOf(current) === Object.prototype) {
      const keys = Object.keys(current).sort(compareCodeUnits)
      return `{${keys.map(key => {
        assertScalarString(key)
        return `${JSON.stringify(key)}:${serialize(current[key], depth + 1)}`
      }).join(',')}}`
    }
    fail('canonical JSON contains an unsupported value')
  }
  return Buffer.from(serialize(value, 0))
}

function assertCanonicalAbsolute(target) {
  if (!path.isAbsolute(target) || path.normalize(target) !== target || target.includes('\\') || target.includes('\0')) fail('artifact root must be a canonical absolute path')
}

async function statOrFail(target, label) {
  try { return await lstat(target) } catch { fail(`${label} is missing`) }
}

async function assertRealPath(target, label, finalDirectory = false) {
  const parsed = path.parse(target)
  let current = parsed.root
  for (const part of target.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part)
    const stat = await statOrFail(current, label)
    if (stat.isSymbolicLink()) fail(`${label} contains a symbolic link`)
    if (current !== target && !stat.isDirectory()) fail(`${label} has a non-directory parent`)
    if (current === target && finalDirectory && !stat.isDirectory()) fail(`${label} must be a real directory`)
  }
}

function safeRelative(relative) {
  return typeof relative === 'string' && relative.length > 0 && relative.length <= 512 && !path.isAbsolute(relative)
    && !relative.includes('\\') && !relative.includes('\0') && !relative.includes('//')
    && relative.split('/').every(part => part && part !== '.' && part !== '..') && path.posix.normalize(relative) === relative
}

async function readRegular(target, label, max = MAX_FILE_BYTES) {
  const stat = await statOrFail(target, label)
  if (stat.isSymbolicLink()) fail(`${label} is a symbolic link`)
  if (!stat.isFile()) fail(`${label} is not a regular file or is a special entry`)
  if (stat.size > max) fail(`${label} exceeds byte limit`)
  let handle
  try {
    handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
    const bytes = await handle.readFile()
    if (bytes.length !== stat.size || bytes.length > max) fail(`${label} changed or exceeds byte limit`)
    return bytes
  } catch (error) {
    if (error instanceof VerificationError) throw error
    fail(`${label} could not be read safely`)
  } finally { await handle?.close() }
}

function duplicateKeyPreflight(text) {
  const stack = []
  let i = 0
  while (i < text.length) {
    const character = text[i]
    if (character === '"') {
      const start = i++
      let escaped = false
      while (i < text.length) {
        const value = text[i++]
        if (escaped) escaped = false
        else if (value === '\\') escaped = true
        else if (value === '"') break
      }
      let next = i
      while (/\s/.test(text[next] ?? '')) next++
      const frame = stack.at(-1)
      if (text[next] === ':' && frame?.type === 'object') {
        let key
        try { key = JSON.parse(text.slice(start, i)) } catch { fail('malformed JSON') }
        if (frame.keys.has(key)) fail('duplicate JSON key')
        frame.keys.add(key)
      }
      continue
    }
    if (character === '{') stack.push({ type: 'object', keys: new Set() })
    else if (character === '[') stack.push({ type: 'array' })
    else if (character === '}' || character === ']') stack.pop()
    i++
  }
}

function parseJson(bytes, label) {
  let text
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { fail(`${label} is not UTF-8 JSON`) }
  duplicateKeyPreflight(text)
  try { return JSON.parse(text) } catch { fail(`${label} is malformed JSON`) }
}

async function inventoryTree(root, options = {}) {
  const maxEntries = Math.min(options.maxEntries ?? MAX_ENTRIES, MAX_ENTRIES)
  const maxFiles = Math.min(options.maxFiles ?? MAX_FILES, MAX_FILES)
  if (!Number.isInteger(maxEntries) || maxEntries < 0 || !Number.isInteger(maxFiles) || maxFiles < 0) fail('artifact inventory has invalid limits')
  const files = []
  const directories = []
  const pending = ['']
  let total = 0
  let fileCount = 0
  let entryCount = 0
  while (pending.length) {
    const relativeDirectory = pending.pop()
    const absoluteDirectory = relativeDirectory ? path.join(root, ...relativeDirectory.split('/')) : root
    const entries = await readdir(absoluteDirectory, { withFileTypes: true })
    for (const entry of entries) {
      if (++entryCount > maxEntries) fail('artifact inventory exceeds entry limit')
      if (!entry.name || entry.name === '.' || entry.name === '..' || entry.name.includes('/') || entry.name.includes('\\')) fail('unsafe artifact entry name')
      const relative = relativeDirectory ? `${relativeDirectory}/${entry.name}` : entry.name
      const absolute = path.join(root, ...relative.split('/'))
      const stat = await lstat(absolute)
      if (stat.isSymbolicLink()) fail('artifact inventory contains a symbolic link')
      if (stat.isDirectory()) { directories.push(relative); pending.push(relative) }
      else if (stat.isFile()) {
        if (++fileCount > maxFiles) fail('artifact inventory exceeds file limit')
        if (stat.size > MAX_FILE_BYTES || (total += stat.size) > MAX_TOTAL_BYTES) fail('artifact inventory exceeds byte limit')
        files.push({ path: relative, size: stat.size })
      } else fail('artifact inventory contains a special entry')
    }
  }
  files.sort((a, b) => compareCodeUnits(a.path, b.path))
  directories.sort(compareCodeUnits)
  return { files, directories }
}

export async function inventory(root, options = {}) { return (await inventoryTree(root, options)).files }

function parseWith(schema, value, label) {
  const parsed = schema.safeParse(value)
  if (!parsed.success) fail(`${label} violates schema v1`)
  return parsed.data
}

function equalPaths(left, right) { return left.length === right.length && left.every((value, index) => value === right[index]) }

const LINEAGE_KEYS = ['schemaVersion', 'synthetic', 'previousShardSha256', 'previousDatasetVersion', 'currentDatasetVersion', 'records']
const LINEAGE_RECORD_KEYS = ['companyId', 'reportType', 'reportPeriodStart', 'reportPeriodEnd', 'currentReportId', 'previousReportId', 'correctedReportId']
const DATASET_VERSION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const PIN = /^[a-f0-9]{64}$/
const REPORT_ID = /^[0-9]{14}$/
function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value) && equalPaths(Object.keys(value).sort(compareCodeUnits), [...keys].sort(compareCodeUnits))
}

export function validateCompanyEmploymentLineageReceipt(value, records, binding) {
  if (!exactKeys(value, LINEAGE_KEYS) || value.schemaVersion !== 'company-employment-lineage-receipt-v1' ||
      typeof value.synthetic !== 'boolean' || !DATASET_VERSION.test(value.currentDatasetVersion ?? '') ||
      !Array.isArray(value.records) || value.records.length > MAX_FILES) fail('company employment lineage receipt violates schema')
  const previousNull = value.previousShardSha256 === null && value.previousDatasetVersion === null
  const previousPinned = typeof value.previousShardSha256 === 'string' && PIN.test(value.previousShardSha256) &&
    typeof value.previousDatasetVersion === 'string' && DATASET_VERSION.test(value.previousDatasetVersion)
  if (!previousNull && !previousPinned) fail('company employment lineage receipt previous binding mismatch')
  if (!binding || binding.service !== 'company-employment' || value.currentDatasetVersion !== binding.datasetVersion ||
      value.previousDatasetVersion !== binding.previousDatasetVersion) fail('company employment lineage receipt dataset binding mismatch')
  if (!Array.isArray(records) || value.records.length !== records.length) fail('company employment lineage receipt record coverage mismatch')
  const expected = new Map()
  for (const record of records) {
    if (!record || typeof record !== 'object') fail('company employment lineage receipt record binding mismatch')
    const key = JSON.stringify([record.companyId, record.reportType, record.reportPeriodStart, record.reportPeriodEnd])
    if (expected.has(key)) fail('company employment lineage receipt duplicate record binding')
    expected.set(key, record)
  }
  const seen = new Set()
  for (const row of value.records) {
    if (!exactKeys(row, LINEAGE_RECORD_KEYS) || ![row.companyId, row.reportType, row.reportPeriodStart, row.reportPeriodEnd, row.currentReportId]
      .every(item => typeof item === 'string' && item.length > 0 && item.length <= 128) ||
      !REPORT_ID.test(row.currentReportId) || (row.previousReportId !== null && !REPORT_ID.test(row.previousReportId ?? '')) ||
      (row.correctedReportId !== null && !REPORT_ID.test(row.correctedReportId ?? ''))) fail('company employment lineage receipt record violates schema')
    const key = JSON.stringify([row.companyId, row.reportType, row.reportPeriodStart, row.reportPeriodEnd])
    const record = expected.get(key)
    const lineagePairValid = row.previousReportId === null
      ? row.correctedReportId === null
      : row.previousReportId === row.currentReportId
        ? row.correctedReportId !== row.currentReportId
        : row.correctedReportId === row.previousReportId
    if (!record || seen.has(key) || row.currentReportId !== record.reportId || row.correctedReportId !== record.correctedReportId || !lineagePairValid) fail('company employment lineage receipt record binding mismatch')
    seen.add(key)
  }
  return value
}

export function exactArtifactDirectories(candidate, { retained = false } = {}) {
  const directories = new Set()
  const paths = candidate.files.map(entry => entry.path).concat(retained ? ['verification/candidate-v1.json'] : [])
  for (const relative of paths) {
    if (!safeRelative(relative)) fail('candidate inventory has unsafe path')
    const parts = relative.split('/')
    for (let length = 1; length < parts.length; length++) directories.add(parts.slice(0, length).join('/'))
  }
  return [...directories].sort(compareCodeUnits)
}

export async function verifyDataAtlasArtifact(root, options = {}) {
  assertCanonicalAbsolute(root)
  await assertRealPath(root, 'artifact root', true)
  const parent = path.dirname(root)
  const retained = options.retainedCandidate === true
  const candidatePath = options.candidatePath ?? (retained ? path.join(root, 'verification/candidate-v1.json') : path.join(parent, 'candidate-v1.json'))
  const decisionPath = options.sourceDecisionSetPath ?? path.join(parent, 'source-decision-set.json')
  const registryPath = options.sourceRegistryPath ?? path.join(parent, 'source-registry.json')
  assertCanonicalAbsolute(candidatePath)
  await assertRealPath(path.dirname(candidatePath), 'candidate descriptor parent', true)
  const [candidateBytes, rootInventory] = await Promise.all([
    readRegular(candidatePath, 'candidate descriptor', 2 * 1024 * 1024), inventoryTree(root, options.inventoryLimits),
  ])
  const candidate = parseWith(candidateSchema, parseJson(candidateBytes, 'candidate descriptor'), 'candidate descriptor')
  assertCertificationPublicContent({ candidate, files:new Map([['verification/candidate-v1.json', candidateBytes]]) })
  let decisionSet = null, authority = null
  const assemblyProjection = options.certificationAssemblyProjection === true
  if ((!retained || candidate.service === 'certifications') && !assemblyProjection) {
    for (const [target,label] of [[decisionPath,'source decision set'],...(candidate.service==='certifications'?[[registryPath,'source registry']]:[])]) { assertCanonicalAbsolute(target); await assertRealPath(path.dirname(target), `${label} parent`, true) }
    const decisionBytes = await readRegular(decisionPath, 'source decision set', 2 * 1024 * 1024)
    decisionSet = parseWith(sourceDecisionSetSchema, parseJson(decisionBytes, 'source decision set'), 'source decision set')
    if (digest(decisionBytes) !== candidate.sourceDecisionSetSha256) fail('source decision set digest mismatch')
    if (decisionSet.service !== candidate.service) fail('source decision set service mismatch')
    if (!equalPaths(decisionSet.entries.map(entry => entry.sourceId), candidate.sources)) fail('source decision sources mismatch')
    if (candidate.service === 'certifications') {
      if (!registryPath) fail('certification projection requires source registry')
      try { authority = validatePublicationAuthority({ candidate, decisionSetPath:decisionPath, sourceRegistryPath:registryPath }) } catch { fail('certification external authority mismatch') }
    }
  }
  const decisionSources = decisionSet ? decisionSet.entries.map(entry => entry.sourceId) : candidate.sources
  const expectedBasename = candidate.service === 'company-employment'
    ? [candidate.datasetVersion, `${candidate.datasetVersion}-rendered`]
    : [candidate.datasetVersion]
  if (!expectedBasename.includes(path.basename(root))) fail('candidate dataset binding mismatch')

  const actualPaths = rootInventory.files.map(entry => entry.path)
  const candidatePaths = candidate.files.map(entry => entry.path).concat(retained ? ['verification/candidate-v1.json'] : []).sort(compareCodeUnits)
  if (!equalPaths(actualPaths, candidatePaths)) fail('candidate inventory does not exactly match artifact files')
  if (!equalPaths(rootInventory.directories, exactArtifactDirectories(candidate, { retained }))) fail('candidate directory structure does not exactly match artifact files')
  const bytesByPath = new Map()
  for (const pin of candidate.files) {
    if (!safeRelative(pin.path)) fail('candidate inventory has unsafe path')
    const bytes = await readRegular(path.join(root, ...pin.path.split('/')), 'candidate inventory file')
    if (digest(bytes) !== pin.sha256) fail('candidate inventory hash mismatch')
    bytesByPath.set(pin.path, bytes)
  }
  assertCertificationPublicContent({ candidate, files:bytesByPath })

  if (candidate.manifestPath !== 'manifest.json') fail('candidate manifest path must be manifest.json')
  const manifestBytes = bytesByPath.get('manifest.json')
  if (!manifestBytes || digest(manifestBytes) !== candidate.manifestSha256) fail('candidate manifest digest mismatch')
  const manifest = parseWith(manifestSchema, parseJson(manifestBytes, 'manifest'), 'manifest')
  if (manifest.service !== candidate.service || manifest.datasetVersion !== candidate.datasetVersion) fail('manifest service or dataset binding mismatch')
  if (!equalPaths(manifest.sources, candidate.sources) || !equalPaths(manifest.sources, decisionSources)) fail('manifest source authority binding mismatch')

  const lineagePath = 'verification/lineage-receipt.json'
  const hasLineage = actualPaths.includes(lineagePath)
  if (hasLineage && candidate.service !== 'company-employment') fail('lineage receipt is forbidden for this service')
  const operational = new Set(['manifest.json', candidate.verifierReceiptPath, ...(hasLineage ? [lineagePath] : []), ...(retained ? ['verification/candidate-v1.json'] : [])])
  const publicPaths = actualPaths.filter(value => !operational.has(value))
  if (!equalPaths(publicPaths, manifest.files.map(file => file.path))) fail('manifest exact public file inventory mismatch')

  const records = new Map()
  const recordOrigins = new Map()
  const indexRecords = new Map()
  let searchIndexCount = 0
  let countedRecords = 0
  let totalBytes = 0
  let certificationProjection = null
  const productionCertification = manifest.service === 'certifications' && manifest.files.some(file => file.path === 'schemas/certification-staged-metadata-v1.schema.json')
  for (const descriptor of manifest.files) {
    if (!safeRelative(descriptor.path)) fail('manifest file path is unsafe')
    const bytes = bytesByPath.get(descriptor.path)
    if (!bytes) fail('manifest file is missing')
    totalBytes += bytes.length
    if (bytes.length !== descriptor.byteCount || digest(bytes) !== descriptor.sha256) fail('manifest file byte count or hash mismatch')
    let actualCount = 0
    if (descriptor.schemaVersion === 'shard-v1') {
      const shard = parseWith(shardSchema, parseJson(bytes, 'shard'), 'shard')
      if (shard.service !== manifest.service || shard.datasetVersion !== manifest.datasetVersion) fail('shard binding mismatch')
      actualCount = shard.records.length
      countedRecords += actualCount
      for (const record of shard.records) {
        const serviceRecord = parseWith(productionCertification ? certificationStagedMetadataSchema : RECORD_SCHEMA[SERVICE_SCHEMA[manifest.service]], record, 'service record')
        const id = serviceRecord.id
        if (records.has(id)) fail('duplicate record across shards')
        records.set(id, serviceRecord)
        recordOrigins.set(id, descriptor.path)
      }
    } else if (descriptor.schemaVersion === 'search-index-v1') {
      searchIndexCount++
      const index = parseWith(searchIndexSchema, parseJson(bytes, 'search index'), 'search index')
      if (index.service !== manifest.service || index.datasetVersion !== manifest.datasetVersion) fail('search index binding mismatch')
      actualCount = index.records.length
      for (const row of index.records) {
        if (indexRecords.has(row.id)) fail('duplicate record across search indexes')
        indexRecords.set(row.id, row.shard)
      }
    } else if (descriptor.schemaVersion === 'certification-general-calendar-v1') {
      if (!productionCertification || descriptor.path !== 'calendar/general-2026.json') fail('unexpected calendar')
      actualCount = parseWith(certificationGeneralCalendarSchema, parseJson(bytes, 'calendar'), 'calendar').entries.length
    } else if (descriptor.schemaVersion === 'certification-calendar-page-html-v1') {
      if (!productionCertification || descriptor.path !== 'pages/certifications/calendar/index.html') fail('unexpected calendar page')
    } else if (descriptor.schemaVersion === 'certification-verification-projection-v1') {
      if (certificationProjection !== null || manifest.service !== 'certifications') fail('orphan or duplicate certification verification projection')
      certificationProjection = parseWith(certificationVerificationProjectionSchema, parseJson(bytes, 'certification verification projection'), 'certification verification projection')
      if (certificationProjection.service !== manifest.service || certificationProjection.datasetVersion !== manifest.datasetVersion ||
          !equalPaths(certificationProjection.sources, manifest.sources) || certificationProjection.sourceDecisionSetSha256 !== candidate.sourceDecisionSetSha256) fail('certification verification projection binding mismatch')
    } else if (SERVICE_SCHEMA[manifest.service] === descriptor.schemaVersion) {
      const record = parseWith(RECORD_SCHEMA[descriptor.schemaVersion], parseJson(bytes, 'record'), 'record')
      actualCount = 1
      if (records.has(record.id)) fail('record identity mismatch')
      records.set(record.id, record); recordOrigins.set(record.id, descriptor.path); countedRecords++
    } else if (descriptor.schemaVersion !== 'page-html-v1' && descriptor.schemaVersion !== 'json-schema-v1') fail('unsupported manifest file schema version')
    if (descriptor.recordCount !== actualCount) fail('declared record count mismatch')
  }
  if (countedRecords !== manifest.recordCount) fail('manifest record count mismatch')
  if (assemblyProjection && candidate.service === 'certifications' && certificationProjection !== null) {
    authority = {
      decisionSet: { entries: candidate.sources.map(sourceId => ({ sourceId })) },
      decisions: certificationProjection.decisions,
      sourceRegistrySha256: certificationProjection.sourceRegistrySha256,
    }
  }
  try {
    certificationProjection = validateCertificationProjection({
      candidate, manifest, projection:certificationProjection, projectionPaths:manifest.files.map(file=>file.path), authority,
      records:countedRecords, pages:manifest.pages.length,
      sentinels:authority ? [decisionPath, registryPath, ...authority.decisionSet.entries.map(entry=>entry.decisionPath).filter(value => typeof value === 'string')] : [],
      graph:{candidate,manifest,projection:certificationProjection,payloads:[...bytesByPath.values()].map(bytes=>bytes.toString('utf8'))},
    })
  } catch { fail('certification verification projection contract mismatch') }
  if (searchIndexCount > 0) {
    if (indexRecords.size !== records.size) fail('search index record inventory mismatch')
    for (const [id, shardPath] of indexRecords) {
      if (!records.has(id) || recordOrigins.get(id) !== shardPath) fail('search index record shard binding mismatch')
    }
  }

  if (manifest.service === 'company-employment' && records.size > 0) {
    if (!hasLineage) fail('company employment lineage receipt is missing')
    const lineageBytes = bytesByPath.get(lineagePath)
    if (!lineageBytes) fail('company employment lineage receipt is missing')
    const lineage = parseJson(lineageBytes, 'company employment lineage receipt')
    if (!Buffer.concat([canonicalJsonBytes(lineage), Buffer.from('\n')]).equals(lineageBytes)) fail('company employment lineage receipt is not canonical')
    validateCompanyEmploymentLineageReceipt(lineage, [...records.values()], manifest)
  } else if (hasLineage) fail('orphan company employment lineage receipt')

  const checkedSchemaName = productionCertification ? 'certification-staged-metadata-v1' : SERVICE_SCHEMA[manifest.service]
  if (productionCertification) {
    const calendarSchema = bytesByPath.get('schemas/certification-general-calendar-v1.schema.json')
    const checked = await readRegular(path.join(CHECKED_SCHEMA_ROOT, 'certification-general-calendar-v1.schema.json'), 'checked calendar schema')
    if (!calendarSchema || !calendarSchema.equals(checked) || !bytesByPath.has('calendar/general-2026.json') || !bytesByPath.has('pages/certifications/calendar/index.html')) fail('production calendar inventory mismatch')
  }
  const schemaPath = `schemas/${checkedSchemaName}.schema.json`
  const schemaBytes = bytesByPath.get(schemaPath)
  if (!schemaBytes || digest(schemaBytes) !== manifest.schemaSha256) fail('checked service schema digest mismatch')
  const checkedSchemaBytes = await readRegular(path.join(CHECKED_SCHEMA_ROOT, `${checkedSchemaName}.schema.json`), 'checked service schema')
  if (!schemaBytes.equals(checkedSchemaBytes)) fail('checked service schema bytes mismatch')

  const pagePaths = new Set()
  const pageRecordIds = new Set()
  for (const page of manifest.pages) {
    if (pagePaths.has(page.path) || pageRecordIds.has(page.recordId)) fail('duplicate page receipt')
    pagePaths.add(page.path)
    pageRecordIds.add(page.recordId)
    const descriptor = manifest.files.find(file => file.path === page.path && file.schemaVersion === 'page-html-v1')
    const html = bytesByPath.get(page.path)
    const record = records.get(page.recordId)
    if (!descriptor || !html || !record) fail('missing page, descriptor, or record')
    if (page.datasetVersion !== manifest.datasetVersion || digest(html) !== page.htmlSha256 || digest(canonicalJsonBytes(record)) !== page.recordSha256) fail('page record or HTML hash mismatch')
  }
  const htmlPaths = manifest.files.filter(file => file.schemaVersion === 'page-html-v1').map(file => file.path)
  if (!equalPaths([...pagePaths].sort(compareCodeUnits), htmlPaths)) fail('orphan or missing page receipt')

  const receiptBytes = bytesByPath.get(candidate.verifierReceiptPath)
  if (!receiptBytes || digest(receiptBytes) !== candidate.verifierReceiptSha256) fail('verifier receipt digest mismatch')
  const receipt = parseWith(verifierReceiptSchema, parseJson(receiptBytes, 'verifier receipt'), 'verifier receipt')
  const expected = {
    ...receipt, service: manifest.service, datasetVersion: manifest.datasetVersion, manifestSha256: digest(manifestBytes), status: 'verified',
    totals: { files: manifest.files.length, pages: manifest.pages.length, records: countedRecords, bytes: totalBytes },
  }
  if (JSON.stringify(receipt) !== JSON.stringify(expected)) fail('verifier receipt totals or binding mismatch')
  return options.returnContext ? { receipt: expected, candidate, candidateBytes, manifest, manifestBytes, certificationProjection, records } : expected
}

export async function verifyDataAtlasActivePointer(serviceRoot, options = {}) {
  assertCanonicalAbsolute(serviceRoot)
  await assertRealPath(serviceRoot, 'service root', true)
  const pointerBytes = await readRegular(path.join(serviceRoot, 'active.json'), 'active pointer', 2 * 1024 * 1024)
  const pointer = parseWith(activePointerSchema, parseJson(pointerBytes, 'active pointer'), 'active pointer')
  if (path.basename(serviceRoot) !== pointer.service) fail('active pointer service binding mismatch')
  const verifyBinding = async binding => {
    const expectedUrl = `/data-artifacts/${pointer.service}/${binding.datasetVersion}/manifest.json`
    if (binding.manifestUrl !== expectedUrl) fail('active version URL binding mismatch')
    const versionRoot = path.join(serviceRoot, binding.datasetVersion)
    const context = await verifyDataAtlasArtifact(versionRoot, {
      retainedCandidate: true,
      returnContext: true,
      sourceDecisionSetPath: options.decisionSetPath,
      sourceRegistryPath: options.sourceRegistryPath,
      certificationAssemblyProjection: options.certificationAssemblyProjection,
    })
    if (context.candidate.service !== pointer.service || context.candidate.datasetVersion !== binding.datasetVersion) fail('active version candidate binding mismatch')
    if (digest(context.manifestBytes) !== binding.manifestSha256) fail('active version manifest digest mismatch')
    return context
  }
  const current = await verifyBinding(pointer.current)
  const previous = pointer.previous ? await verifyBinding(pointer.previous) : null
  const manifestPrevious = current.manifest.previousDatasetVersion
  const pointerPrevious = pointer.previous?.datasetVersion ?? null
  if (manifestPrevious !== pointerPrevious) fail('active previous lineage mismatch')
  return { pointer, pointerBytes, current, previous }
}

export async function verifyDataAtlasActivePointerForAssembly(serviceRoot) {
  return verifyDataAtlasActivePointer(serviceRoot, { certificationAssemblyProjection: true })
}

export async function verifyDataAtlasService(serviceRoot, { decisionSetPath, sourceRegistryPath }) {
  const { pointer, current, previous } = await verifyDataAtlasActivePointer(serviceRoot, { decisionSetPath, sourceRegistryPath })
  try {
    const authority = validatePublicationAuthority({ candidate: current.candidate, decisionSetPath, sourceRegistryPath })
    if (current.certificationProjection !== null && current.certificationProjection.sourceRegistrySha256 !== authority.sourceRegistrySha256) fail('certification verification projection registry mismatch')
  } catch { fail('current publication authority mismatch') }
  return {
    schemaVersion: 'data-atlas-service-verification-v1', service: pointer.service,
    current: { datasetVersion: pointer.current.datasetVersion, manifestSha256: pointer.current.manifestSha256, authority: 'current-external-verified' },
    previous: previous ? { datasetVersion: pointer.previous.datasetVersion, manifestSha256: pointer.previous.manifestSha256, authority: 'structural-only' } : null,
  }
}

async function main() {
  const argv = process.argv.slice(2)
  if (argv.length === 1 && !argv[0].startsWith('--')) {
    const receipt = await verifyDataAtlasArtifact(path.resolve(argv[0]))
    process.stdout.write(`${JSON.stringify(receipt)}\n`)
    return
  }
  if (argv.length !== 6) fail('invalid service verification arguments')
  const values = {}
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index], value = argv[index + 1]
    if (!['--service-root', '--decision-set', '--source-registry'].includes(flag) || Object.hasOwn(values, flag)) fail('invalid service verification arguments')
    values[flag] = value
  }
  if (!path.isAbsolute(values['--service-root']) || !path.isAbsolute(values['--decision-set'])) fail('service root and decision set must be absolute')
  const registryArgument = values['--source-registry']
  if (typeof registryArgument !== 'string' || registryArgument.includes('\\') || registryArgument.includes('\0')) fail('invalid source registry path')
  if (path.isAbsolute(registryArgument)) {
    if (path.normalize(registryArgument) !== registryArgument) fail('invalid source registry path')
  } else if (path.normalize(registryArgument) !== registryArgument || registryArgument.split(path.sep).some(part => !part || part === '.' || part === '..')) fail('invalid source registry path')
  const registry = path.resolve(registryArgument)
  const result = await verifyDataAtlasService(values['--service-root'], { decisionSetPath: values['--decision-set'], sourceRegistryPath: registry })
  process.stdout.write(`${JSON.stringify(result)}\n`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { await main() } catch (error) {
    const message = error instanceof VerificationError ? error.message : 'unexpected verification error'
    process.stderr.write(`Data Atlas artifact verification failed: ${message}\n`)
    process.exitCode = 1
  }
}
