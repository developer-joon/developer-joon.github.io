#!/usr/bin/env node

import { constants, closeSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, opendirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { companyEmploymentSchema, compareCodeUnits, manifestSchema, searchIndexSchema, shardSchema, verifierReceiptSchema } from '../../community-app/src/dataAtlas/contracts.ts'
import { canonicalJsonBytes, validateCompanyEmploymentLineageReceipt } from '../verify-data-atlas-artifacts.mjs'
import { renderDataAtlasSeoHead } from '../data-atlas-seo-policy.mjs'

const SERVICE = 'company-employment'
const SOURCE = 'opendart-employees'
const MAX_FILE = 32 * 1024 * 1024
const MAX_INPUT_TOTAL = 64 * 1024 * 1024
const MAX_TOTAL = 256 * 1024 * 1024
// Node reports maxRSS in KiB on Linux; receipts normalize it to bytes.
const MAX_PEAK_MEMORY_BYTES = 512 * 1024 * 1024
const MAX_PAGES = 10_000
const MAX_HTML = 4 * 1024 * 1024
const MAX_INPUT_ENTRIES = 32
const MAX_INPUT_DEPTH = 16
const MAX_GIT_POINTER = 4 * 1024
const MAX_GIT_HEAD = 4 * 1024
const MAX_GIT_REF = 4 * 1024
const MAX_PACKED_REFS = 4 * 1024 * 1024
const EXPECTED_INPUT = ['compilation/lineage-receipt.json', 'schemas/company-employment-v1.schema.json', 'search-index.json', 'shards/0000.json']
const SAFE_COMPONENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const VERSION = 'company-employment-renderer-v1'
const STALE_DAYS = 30
const EXPIRE_DAYS = 90
const REPO = path.resolve(import.meta.dirname, '../..')
const CHECKED_SCHEMA = path.join(REPO, 'data/data-atlas/schemas/company-employment-v1.schema.json')
const RENAME_HELPER = path.join(import.meta.dirname, 'rename_noreplace.py')
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const fail = () => { throw new Error('rendering-failed') }

function validTimestamp(value) {
  if (typeof value !== 'string' || value.length > 40) return false
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|([+-])(\d{2}):(\d{2}))$/.exec(value)
  if (!match) return false
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, , zone, , offsetHourText, offsetMinuteText] = match
  const year=Number(yearText), month=Number(monthText), day=Number(dayText), hour=Number(hourText), minute=Number(minuteText), second=Number(secondText)
  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) return false
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
  if (day < 1 || day > days) return false
  return zone === 'Z' || (Number(offsetHourText) <= 23 && Number(offsetMinuteText) <= 59)
}

function canonicalAbsolute(value) {
  return typeof value === 'string' && path.isAbsolute(value) && path.normalize(value) === value && !value.includes('\\') && !value.includes('\0')
}

function parseArgs(argv) {
  if (argv.length !== 8) fail()
  const allowed = new Set(['--input', '--output', '--generated-at', '--previous-dataset-version'])
  const values = {}
  for (let i = 0; i < argv.length; i += 2) {
    const option = argv[i], value = argv[i + 1]
    if (!allowed.has(option) || Object.hasOwn(values, option) || typeof value !== 'string' || !value) fail()
    values[option] = value
  }
  const input = values['--input'], output = values['--output']
  if (!canonicalAbsolute(input) || !canonicalAbsolute(output)) fail()
  if (!validTimestamp(values['--generated-at'])) fail()
  const previous = values['--previous-dataset-version']
  if (previous !== 'none' && !SAFE_COMPONENT.test(previous)) fail()
  return { input, output, generatedAt: values['--generated-at'], previousDatasetVersion: previous === 'none' ? null : previous }
}

function assertRealDirectory(target, modePrivate = false) {
  const parsed = path.parse(target)
  let current = parsed.root
  for (const part of target.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part)
    const stat = lstatSync(current)
    if (stat.isSymbolicLink() || !stat.isDirectory()) fail()
  }
  if (modePrivate && (lstatSync(target).mode & 0o077) !== 0) fail()
}

function readRegular(target, cap = MAX_FILE) {
  const before = lstatSync(target)
  if (before.isSymbolicLink() || !before.isFile() || before.size <= 0 || before.size > cap) fail()
  const fd = openSync(target, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.dev !== before.dev || stat.ino !== before.ino || stat.size !== before.size) fail()
    return readFileSync(fd)
  } finally { closeSync(fd) }
}

function isWithin(root, target) {
  const relative = path.relative(root, target)
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))
}

function assertNoSymlinkDirectory(target) {
  if (!path.isAbsolute(target) || path.normalize(target) !== target) fail()
  const parsed = path.parse(target)
  let current = parsed.root
  for (const component of target.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, component)
    const stat = lstatSync(current)
    if (stat.isSymbolicLink() || !stat.isDirectory()) fail()
  }
}

function readMetadata(root, target, cap, optional = false) {
  if (!isWithin(root, target) || path.normalize(target) !== target) fail()
  const relative = path.relative(root, target)
  let current = root
  for (const component of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, component)
    let stat
    try { stat = lstatSync(current) } catch (error) { if (optional && error.code === 'ENOENT') return null; throw error }
    if (stat.isSymbolicLink()) fail()
    if (current !== target && !stat.isDirectory()) fail()
  }
  let bytes
  try { bytes = readRegular(target, cap) } catch (error) { if (optional && error.code === 'ENOENT') return null; throw error }
  if (bytes.some(byte => byte > 0x7f)) fail()
  return bytes.toString('ascii')
}

function validRefName(ref) {
  if (!ref.startsWith('refs/') || ref.length > 1024 || ref.includes('..') || ref.includes('//')) return false
  const components = ref.split('/')
  return components.length >= 3 && components.every((component, index) => index === 0 ||
    (/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(component) && !component.endsWith('.') && !component.endsWith('.lock')))
}

function parseCommit(text) {
  if (!/^[a-f0-9]{40}\n$/.test(text)) fail()
  return text.slice(0, 40)
}

function packedCommit(commonDirectory, ref) {
  const text = readMetadata(commonDirectory, path.join(commonDirectory, 'packed-refs'), MAX_PACKED_REFS)
  if (!text.endsWith('\n')) fail()
  let found = null, peelableTag = false
  for (const line of text.slice(0, -1).split('\n')) {
    if (line === '' || line.startsWith('#')) {
      peelableTag = false
      continue
    }
    if (/^\^[a-f0-9]{40}$/.test(line)) {
      if (!peelableTag) fail()
      peelableTag = false
      continue
    }
    const match = /^([a-f0-9]{40}) (refs\/[A-Za-z0-9._\/-]+)$/.exec(line)
    if (!match || !validRefName(match[2])) fail()
    peelableTag = match[2].startsWith('refs/tags/')
    if (match[2] === ref) {
      if (found !== null) fail()
      found = match[1]
    }
  }
  if (found === null) fail()
  return found
}

function resolveRepositoryHeadInternal(repository) {
  assertNoSymlinkDirectory(repository)
  const dotGit = path.join(repository, '.git')
  const dotGitStat = lstatSync(dotGit)
  if (dotGitStat.isSymbolicLink()) fail()
  let gitDirectory, commonDirectory
  if (dotGitStat.isDirectory()) {
    gitDirectory = dotGit
    commonDirectory = dotGit
    assertNoSymlinkDirectory(gitDirectory)
  } else if (dotGitStat.isFile()) {
    const pointer = readMetadata(repository, dotGit, MAX_GIT_POINTER)
    const match = /^gitdir: ([^\0\r\n]+)\n$/.exec(pointer)
    if (!match) fail()
    gitDirectory = path.resolve(repository, match[1])
    assertNoSymlinkDirectory(gitDirectory)
    const commonPointer = readMetadata(gitDirectory, path.join(gitDirectory, 'commondir'), MAX_GIT_POINTER)
    if (!/^[^\0\r\n]+\n$/.test(commonPointer)) fail()
    commonDirectory = path.resolve(gitDirectory, commonPointer.slice(0, -1))
    assertNoSymlinkDirectory(commonDirectory)
    const worktrees = path.join(commonDirectory, 'worktrees')
    const relativeWorktree = path.relative(worktrees, gitDirectory)
    if (!SAFE_COMPONENT.test(relativeWorktree) || relativeWorktree.includes(path.sep)) fail()
  } else fail()

  const head = readMetadata(gitDirectory, path.join(gitDirectory, 'HEAD'), MAX_GIT_HEAD)
  if (/^[a-f0-9]{40}\n$/.test(head)) return head.slice(0, 40)
  const symbolic = /^ref: ([^\r\n]+)\n$/.exec(head)
  if (!symbolic || !validRefName(symbolic[1])) fail()
  const ref = symbolic[1]
  if (ref.startsWith('refs/tags/')) fail()
  const loose = []
  for (const base of gitDirectory === commonDirectory ? [gitDirectory] : [gitDirectory, commonDirectory]) {
    const value = readMetadata(base, path.join(base, ...ref.split('/')), MAX_GIT_REF, true)
    if (value !== null) loose.push(parseCommit(value))
  }
  if (loose.length > 1) fail()
  if (loose.length === 1) return loose[0]
  return packedCommit(commonDirectory, ref)
}

export function resolveRepositoryHead(repository) {
  try { return resolveRepositoryHeadInternal(repository) } catch (error) { if (error?.message === 'rendering-failed') throw error; fail() }
}

function forEachDirectoryEntry(target, visit, opendir = opendirSync) {
  const directory = opendir(target)
  let primaryError = null
  try {
    for (;;) {
      const entry = directory.readSync()
      if (entry === null) break
      visit(entry)
    }
  } catch (error) {
    primaryError = error
    throw error
  } finally {
    try { directory.closeSync() } catch (error) { if (primaryError === null) throw error }
  }
}

export function walkBoundedInventory(root, {
  maxEntries = MAX_INPUT_ENTRIES, maxDepth = MAX_INPUT_DEPTH, maxTotalBytes = MAX_INPUT_TOTAL, opendir = opendirSync,
} = {}) {
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 0 || !Number.isSafeInteger(maxDepth) || maxDepth < 0 ||
      !Number.isSafeInteger(maxTotalBytes) || maxTotalBytes < 0 || typeof opendir !== 'function') fail()
  const files = [], directories = [], pending = [{ relative: '', depth: 0 }]
  let totalBytes = 0, entries = 0
  while (pending.length) {
    const { relative, depth } = pending.pop()
    forEachDirectoryEntry(path.join(root, relative), entry => {
      if (++entries > maxEntries || depth + 1 > maxDepth) fail()
      const next = relative ? `${relative}/${entry.name}` : entry.name
      const stat = lstatSync(path.join(root, next))
      if (stat.isSymbolicLink()) fail()
      if (stat.isDirectory()) { directories.push(next); pending.push({ relative: next, depth: depth + 1 }) }
      else if (stat.isFile()) { if ((totalBytes += stat.size) > maxTotalBytes) fail(); files.push(next) }
      else fail()
    }, opendir)
  }
  files.sort(compareCodeUnits); directories.sort(compareCodeUnits)
  return { files, directories, totalBytes, entries }
}

function inventory(root) {
  const { files, directories } = walkBoundedInventory(root)
  if (JSON.stringify(files) !== JSON.stringify(EXPECTED_INPUT) || JSON.stringify(directories) !== JSON.stringify(['compilation', 'schemas', 'shards'])) fail()
}

function duplicateKeys(text) {
  const stack = []; let index = 0
  while (index < text.length) {
    if (text[index] === '"') {
      const start = index++; let escaped = false
      while (index < text.length) { const c = text[index++]; if (escaped) escaped = false; else if (c === '\\') escaped = true; else if (c === '"') break }
      let next = index; while (/\s/.test(text[next] ?? '')) next++
      const frame = stack.at(-1)
      if (text[next] === ':' && frame?.keys) { let key; try { key = JSON.parse(text.slice(start, index)) } catch { fail() }; if (frame.keys.has(key)) fail(); frame.keys.add(key) }
    } else { if (text[index] === '{') stack.push({ keys: new Set() }); else if (text[index] === '[') stack.push({}); else if (text[index] === '}' || text[index] === ']') stack.pop(); index++ }
  }
}

function parseJson(bytes) {
  let text
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { fail() }
  duplicateKeys(text)
  try { return JSON.parse(text) } catch { fail() }
}

function esc(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')
}

export function renderReportHref(reportId) {
  return esc(`https://dart.fss.or.kr/dsaf001/main.do?rcpNo=${encodeURIComponent(reportId)}`)
}

function groupDigits(value) {
  const text = String(value), [whole, fraction] = text.split('.')
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return fraction === undefined ? grouped : `${grouped}.${fraction}`
}

function shown(field, kind) {
  const states = { missing: '미공시', withheld: '비공개', invalid: '유효하지 않음' }
  if (field.status in states) return states[field.status]
  const value = groupDigits(field.value)
  if (kind === 'people') return `${value}명`
  if (kind === 'years') return `${value}년`
  return `${value}원`
}

function recordState(value) {
  return ({ in_scope: '수집 범위 내', out_of_scope: '수집 범위 밖', not_collected: '미수집', not_reported: '미공시' })[value]
}

function marked(field, kind) {
  const attributes = (field.status === 'reported_value' || field.status === 'reported_zero')
    ? ` data-atlas-core-value="${esc(field.value)}" data-unit="${esc(field.unit ?? '')}"` : ''
  return `<td${attributes}>${shown(field, kind)}</td>`
}

function renderHtml(record, label, indexable) {
  const reportUrl = renderReportHref(record.reportId)
  const rows = record.employees.map(row => `        <tr><td>${esc(row.businessSegment)}</td><td>${esc(row.gender)}</td><td>${esc(row.employmentType)}</td>${marked(row.employeeCount, 'people')}${marked(row.averageTenureYears, 'years')}${marked(row.annualPayroll, 'money')}${marked(row.averageAnnualPay, 'money')}</tr>`).join('\n')
  const correction = record.correctedReportId === null ? '정정 전 보고서 없음' : `정정 전 보고서: ${esc(record.correctedReportId)}`
  const unsupported = record.unsupportedFields.length ? record.unsupportedFields.map(value => `<li>${esc(value)}</li>`).join('') : '<li>없음</li>'
  return Buffer.from(`<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(label)} 직원 현황</title>${renderDataAtlasSeoHead({ canonical: `https://www.breadlab.ai/benefits/company/${encodeURIComponent(record.companyId)}/`, indexable })}</head>
<body><main>
  <h1>${esc(label)}</h1>
  <section aria-labelledby="report"><h2 id="report">기업 직원 현황</h2>
    <dl><dt>기업 ID</dt><dd>${esc(record.companyId)}</dd><dt>보고서 유형</dt><dd>${esc(record.reportType)}</dd><dt>보고 기간</dt><dd>${esc(record.reportPeriodStart)} ~ ${esc(record.reportPeriodEnd)}</dd><dt>자료 관찰 시각·기준일</dt><dd><time data-atlas-observed-at="${esc(record.sourceObservedAt ?? '')}">${esc(record.sourceObservedAt ?? '미수집')}</time></dd><dt>수집 상태</dt><dd>${recordState(record.recordState)}</dd></dl>
    <p data-atlas-source="opendart-employees"><a href="https://opendart.fss.or.kr/guide/detail.do?apiGrpCd=DS002&amp;apiId=2019011">금융감독원 전자공시시스템 OpenDART 직원 현황</a></p>
    <p>접수번호 rcept_no: <a href="${reportUrl}">${esc(record.reportId)}</a></p><p>${correction}</p>
  </section>
  <section aria-labelledby="employees"><h2 id="employees">직원 현황</h2><table><thead><tr><th>사업부문</th><th>성별</th><th>고용 형태</th><th>직원 수</th><th>평균 근속연수</th><th>연간 급여 총액</th><th>1인 평균 급여액</th></tr></thead><tbody>
${rows}
  </tbody></table><p>평균 근속연수 단위는 년, 직원 수 단위는 명, 1인 평균 급여액 단위는 원입니다. 1인 평균 급여액은 개인 연봉이나 입사 초봉이 아닙니다.</p></section>
  <section aria-labelledby="scope" data-atlas-scope><h2 id="scope">수집 범위</h2><p>OpenDART 사업보고서 직원 현황의 사업부문·성별·고용형태별 직원 수, 평균 근속연수, 급여 공시. 범위 밖 또는 미수집·미공시 값은 상태로 구분합니다.</p><h3>지원하지 않는 항목</h3><p>개인 연봉 및 입사 초봉. 정규직·계약직 세부 구분과 비고 등 unsupportedFields.</p><ul>${unsupported}</ul></section>
  <aside><p>본 페이지는 공시 제출인의 책임으로 제출된 내용을 정리한 것입니다. 금융감독원은 공시 내용의 정확성·완전성을 보증하지 않습니다.</p></aside>
</main></body></html>`, 'utf8')
}

function descriptor(relative, bytes, recordCount, schemaVersion) {
  return { path: relative, sha256: digest(bytes), byteCount: bytes.length, recordCount, schemaVersion }
}

function freshness(generatedAt, observedAt) {
  if (observedAt === null) return 'expired'
  const age = Math.max(0, Date.parse(generatedAt) - Date.parse(observedAt)) / 86_400_000
  return age >= EXPIRE_DAYS ? 'expired' : age >= STALE_DAYS ? 'stale' : 'fresh'
}

function writeDurable(target, bytes) {
  mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 })
  const fd = openSync(target, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600)
  try { writeFileSync(fd, bytes); fsyncSync(fd) } finally { closeSync(fd) }
}

function fsyncDirectory(target) {
  const fd = openSync(target, constants.O_RDONLY)
  try { fsyncSync(fd) } finally { closeSync(fd) }
}

function fsyncTreeDirectories(root) {
  const directories = []
  const pending = [root]
  while (pending.length) {
    const current = pending.pop(); directories.push(current)
    forEachDirectoryEntry(current, entry => { if (entry.isDirectory()) pending.push(path.join(current, entry.name)) })
  }
  for (const directory of directories.reverse()) fsyncDirectory(directory)
}

function atomicNoReplace(source, destination) {
  if (process.env.DATA_ATLAS_RENDERER_TEST_FAULT === 'helper') fail()
  const result = execFileSync('/usr/bin/python3', [RENAME_HELPER, source, destination], {
    encoding: 'buffer', env: { PATH: '/usr/bin:/bin', LANG: 'C' }, timeout: 5_000, maxBuffer: 1_024,
  })
  if (result.length !== 0) fail()
}

function runAtomicNoReplace(source, destination) {
  try { atomicNoReplace(source, destination) } catch { fail() }
}

function preflightNoReplace(parent) {
  const token = randomBytes(16).toString('hex')
  const source = path.join(parent, `.company-employment-probe-source-${token}`)
  const destination = path.join(parent, `.company-employment-probe-target-${token}`)
  mkdirSync(source, { mode: 0o700 })
  try { runAtomicNoReplace(source, destination) } finally {
    rmSync(source, { recursive: true, force: true })
    rmSync(destination, { recursive: true, force: true })
  }
}

export function renderCompanyEmployment({ input, output, generatedAt, previousDatasetVersion, durationMs = 0, peakMemoryBytes = 0, measurePerformance = null }) {
  assertRealDirectory(input); assertRealDirectory(path.dirname(output), true)
  try { lstatSync(output); fail() } catch (error) { if (error.message === 'rendering-failed' || error.code !== 'ENOENT') throw error }
  if (path.relative(input, output) === '' || !path.relative(input, output).startsWith('..') || !path.relative(output, input).startsWith('..')) fail()
  const inputVersion = path.basename(input)
  if (path.basename(output) !== `${inputVersion}-rendered`) fail()
  preflightNoReplace(path.dirname(output))
  inventory(input)
  const shardBytes = readRegular(path.join(input, 'shards/0000.json'))
  const indexBytes = readRegular(path.join(input, 'search-index.json'))
  const schemaBytes = readRegular(path.join(input, 'schemas/company-employment-v1.schema.json'))
  const lineageBytes = readRegular(path.join(input, 'compilation/lineage-receipt.json'), 2 * 1024 * 1024)
  if (!schemaBytes.equals(readFileSync(CHECKED_SCHEMA))) fail()
  const shardResult = shardSchema.safeParse(parseJson(shardBytes)), indexResult = searchIndexSchema.safeParse(parseJson(indexBytes))
  if (!shardResult.success || !indexResult.success) fail()
  const shard = shardResult.data, index = indexResult.data
  if (shard.service !== SERVICE || index.service !== SERVICE || shard.datasetVersion !== inputVersion || index.datasetVersion !== inputVersion || shard.shard !== '0000') fail()
  if (shard.records.length === 0 || shard.records.length > MAX_PAGES || index.records.length !== shard.records.length) fail()
  const records = shard.records.map(value => {
    const parsed = companyEmploymentSchema.safeParse(value)
    if (!parsed.success) fail()
    const record = parsed.data
    const projection = { companyId: record.companyId, reportId: record.reportId, correctedReportId: record.correctedReportId, employees: record.employees }
    if (record.projectionSha256 !== digest(canonicalJsonBytes(projection))) fail()
    return record
  })
  const byId = new Map(records.map(record => [record.id, record]))
  for (let i = 0; i < index.records.length; i++) {
    const row = index.records[i], record = records[i]
    if (row.id !== record.id || row.shard !== 'shards/0000.json' || !byId.has(row.id) || !SAFE_COMPONENT.test(record.companyId)) fail()
  }
  const lineage = parseJson(lineageBytes)
  validateCompanyEmploymentLineageReceipt(lineage, records, { service: SERVICE, datasetVersion: inputVersion, previousDatasetVersion })
  if (!Buffer.concat([canonicalJsonBytes(lineage), Buffer.from('\n')]).equals(lineageBytes)) fail()
  const observed = [...new Set(records.map(record => record.sourceObservedAt))]
  if (observed.length !== 1 || observed[0] === null) fail()
  const revision = resolveRepositoryHead(REPO)
  const generatorCommit = digest(Buffer.from(revision, 'ascii'))
  const payloads = new Map([
    ['schemas/company-employment-v1.schema.json', schemaBytes], ['search-index.json', indexBytes], ['shards/0000.json', shardBytes],
  ])
  const pages = [], usedCompanies = new Set(), indexById = new Map(index.records.map(row => [row.id, row]))
  let htmlTotal = 0
  for (const record of records) {
    if (usedCompanies.has(record.companyId)) fail(); usedCompanies.add(record.companyId)
    const relative = `pages/benefits/company/${record.companyId}/index.html`
    const html = renderHtml(record, indexById.get(record.id).label, !lineage.synthetic)
    if (html.length > MAX_HTML || (htmlTotal += html.length) > MAX_TOTAL) fail()
    payloads.set(relative, html)
    pages.push({ path: relative, datasetVersion: inputVersion, recordId: record.id, recordSha256: digest(canonicalJsonBytes(record)), htmlSha256: digest(html) })
  }
  pages.sort((a, b) => compareCodeUnits(a.path, b.path))
  const files = [...payloads].map(([relative, bytes]) => descriptor(relative, bytes,
    relative === 'search-index.json' || relative === 'shards/0000.json' ? records.length : 0,
    relative === 'search-index.json' ? 'search-index-v1' : relative === 'shards/0000.json' ? 'shard-v1' : relative.endsWith('.html') ? 'page-html-v1' : 'json-schema-v1')).sort((a, b) => compareCodeUnits(a.path, b.path))
  const manifest = {
    schemaVersion: 'manifest-v1', service: SERVICE, datasetVersion: inputVersion, generatedAt, sourceObservedAt: observed[0], sources: [SOURCE],
    scopeText: 'OpenDART 사업보고서 직원 현황의 사업부문·성별·고용형태별 직원 수, 평균 근속연수, 급여 공시',
    coverage: ['사업부문·성별·고용형태별 직원 수', '평균 근속연수', '연간 급여 총액', '1인 평균 급여액'].sort(compareCodeUnits),
    exclusions: ['개인 연봉 및 입사 초봉', '정규직·계약직 세부 구분과 비고 등 unsupportedFields'].sort(compareCodeUnits),
    freshnessPolicy: { staleAfterDays: STALE_DAYS, expireAfterDays: EXPIRE_DAYS }, releaseState: lineage.synthetic ? 'unavailable' : 'available',
    freshnessState: freshness(generatedAt, observed[0]), recordCount: records.length, schemaSha256: digest(schemaBytes),
    generatorVersion: VERSION, generatorCommit, previousDatasetVersion, files, pages,
  }
  const manifestBytes = Buffer.from(`${JSON.stringify(manifest)}\n`)
  if (!manifestSchema.safeParse(manifest).success) fail()
  const measured = measurePerformance === null ? { durationMs, peakMemoryBytes } : measurePerformance()
  if (!measured || !Number.isFinite(measured.durationMs) || measured.durationMs < 0 || !Number.isSafeInteger(measured.peakMemoryBytes) || measured.peakMemoryBytes <= 0 || measured.peakMemoryBytes > MAX_PEAK_MEMORY_BYTES) fail()
  const receipt = { schemaVersion: 'verifier-receipt-v1', service: SERVICE, datasetVersion: inputVersion, manifestSha256: digest(manifestBytes),
    verifiedAt: generatedAt, verifierVersion: 'data-atlas-artifact-verifier-v1', status: 'verified',
    totals: { files: files.length, pages: pages.length, records: records.length, bytes: files.reduce((sum, file) => sum + file.byteCount, 0) },
    performance: measured }
  if (!verifierReceiptSchema.safeParse(receipt).success) fail()
  const stage = path.join(path.dirname(output), `.company-employment-stage-${randomBytes(16).toString('hex')}`)
  mkdirSync(stage, { mode: 0o700 })
  try {
    for (const [relative, bytes] of payloads) {
      if (process.env.DATA_ATLAS_RENDERER_TEST_FAULT === 'write') fail()
      writeDurable(path.join(stage, ...relative.split('/')), bytes)
    }
    writeDurable(path.join(stage, 'verification/lineage-receipt.json'), lineageBytes)
    writeDurable(path.join(stage, 'manifest.json'), manifestBytes)
    writeDurable(path.join(stage, 'verification/receipt.json'), Buffer.from(`${JSON.stringify(receipt)}\n`))
    if (process.env.DATA_ATLAS_RENDERER_TEST_FAULT === 'fsync') fail()
    fsyncTreeDirectories(stage)
    if (process.env.DATA_ATLAS_RENDERER_TEST_HOOK === 'create-output-before-commit') mkdirSync(output, { mode: 0o711 })
    runAtomicNoReplace(stage, output)
    try { fsyncDirectory(path.dirname(output)) } catch { /* rename is the no-clobber commit boundary */ }
  } finally { rmSync(stage, { recursive: true, force: true }) }
  return { manifest, receipt }
}

async function main() {
  const started = process.hrtime.bigint()
  const options = parseArgs(process.argv.slice(2))
  renderCompanyEmployment({ ...options, measurePerformance: () => {
    if (process.platform !== 'linux' || typeof process.resourceUsage !== 'function') fail()
    const maxRSS = process.resourceUsage().maxRSS
    if (!Number.isSafeInteger(maxRSS) || maxRSS <= 0 || maxRSS > Math.floor(Number.MAX_SAFE_INTEGER / 1024)) fail()
    return { durationMs: Number(process.hrtime.bigint() - started) / 1e6, peakMemoryBytes: maxRSS * 1024 }
  } })
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { await main() } catch { process.stderr.write('company-employment-renderer: rendering-failed\n'); process.exitCode = 1 }
}
