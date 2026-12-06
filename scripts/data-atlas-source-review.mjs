#!/usr/bin/env node
import {
  constants as C, closeSync, fsyncSync, fstatSync, lstatSync, mkdirSync,
  openSync, readSync, realpathSync, renameSync, unlinkSync, writeSync, linkSync,
} from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { dirname, join, resolve, relative, isAbsolute, sep, parse as parsePath } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT_PATH = fileURLToPath(import.meta.url)
export const REPO_ROOT = resolve(dirname(SCRIPT_PATH), '..')
export const REGISTRY_REL = 'data/data-atlas/sources.json'
export const HTTPS_URL_PATTERN = '^https:\\/\\/(?![^/?#]*@)(?!(?:[^./?#]+\\.)*[lL][oO][cC][aA][lL][hH][oO][sS][tT](?::\\d+)?(?:[/?#]|$))(?!(?:\\d{1,3}\\.){3}\\d{1,3}(?::\\d+)?(?:[/?#]|$))(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\\.)+[A-Za-z](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?::\\d+)?(?:[/?#]|$)'

const HTTPS_URL_RE = new RegExp(HTTPS_URL_PATTERN)
const HEX = /^[a-f0-9]{64}$/
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const ENV = /^[A-Z][A-Z0-9_]{0,127}$/
const REQUEST_PATH = /^data\/data-atlas\/source-reviews\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.request\.json$/
const SERVICES = new Set(['company-employment', 'certifications', 'apartments', 'support-programs', 'medical-costs'])
const STATUSES = new Set(['research', 'approved', 'blocked', 'retired'])
const MAX = { request: 32768, decision: 65536, registry: 1048576, snapshot: 16777216 }

function exact(value, keys, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) {
    throw Error(`invalid ${label}`)
  }
}
function text(value, max, label) {
  if (typeof value !== 'string' || value.length < 1 || value.length > max || value !== value.trim()) {
    throw Error(`invalid ${label}`)
  }
  return value
}
function id(value, label) {
  if (typeof value !== 'string' || !ID.test(value)) throw Error(`invalid ${label}`)
  return value
}
function rule(value, label = 'review rule') {
  if (typeof value !== 'string' || value.length > 64 || !ID.test(value)) throw Error(`invalid ${label}`)
  return value
}
const hash = bytes => createHash('sha256').update(bytes).digest('hex')

export function isHttpsUrl(value) {
  if (typeof value !== 'string' || value.length > 2048 || value !== value.trim() || !HTTPS_URL_RE.test(value)) return false
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password
  } catch { return false }
}
function url(value, label) {
  if (!isHttpsUrl(value)) throw Error(`invalid ${label}`)
  return value
}
function timestamp(value, label) {
  const match = typeof value === 'string' && value.match(
    /^(\d{4})-(\d{2})-(\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/,
  )
  if (!match || value.length > 40 || !Number.isFinite(Date.parse(value))) throw Error(`invalid ${label}`)
  const [year, month, day] = match.slice(1).map(Number)
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate()
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > days) throw Error(`invalid ${label}`)
  return value
}
function sha(value, label) {
  if (typeof value !== 'string' || !HEX.test(value)) throw Error(`invalid ${label}`)
  return value
}
function integer(value, min, max, label) {
  if (!Number.isInteger(value) || value < min || value > max) throw Error(`invalid ${label}`)
  return value
}

function absoluteNoSymlinks(target, { leafMayNotExist = false } = {}) {
  if (!isAbsolute(target) || resolve(target) !== target) throw Error('noncanonical path')
  const root = parsePath(target).root
  const parts = relative(root, target).split(sep).filter(Boolean)
  let current = root
  for (let index = 0; index < parts.length; index += 1) {
    current = join(current, parts[index])
    try {
      const stat = lstatSync(current)
      if (stat.isSymbolicLink()) throw Error('symlink path')
      if (index < parts.length - 1 && !stat.isDirectory()) throw Error('invalid ancestor')
    } catch (error) {
      if (leafMayNotExist && index === parts.length - 1 && error.code === 'ENOENT') return
      throw error
    }
  }
}
export function repoCustody() {
  if (realpathSync(SCRIPT_PATH) !== SCRIPT_PATH || realpathSync(REPO_ROOT) !== REPO_ROOT) throw Error('noncanonical repository')
  for (const path of [REPO_ROOT, join(REPO_ROOT, 'scripts'), join(REPO_ROOT, 'data'), join(REPO_ROOT, 'data/data-atlas')]) {
    absoluteNoSymlinks(path)
    if (!lstatSync(path).isDirectory()) throw Error('invalid repository parent')
  }
}
function noSymlinkPath(root, target, { leafMayNotExist = false } = {}) {
  const resolvedRoot = resolve(root)
  const resolvedTarget = resolve(target)
  if (resolvedTarget !== resolvedRoot && !resolvedTarget.startsWith(resolvedRoot + sep)) throw Error('path outside custody root')
  let current = resolvedRoot
  const rootStat = lstatSync(current)
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) throw Error('invalid custody root')
  const parts = relative(resolvedRoot, resolvedTarget).split(sep).filter(Boolean)
  for (let index = 0; index < parts.length; index += 1) {
    current = join(current, parts[index])
    try {
      const stat = lstatSync(current)
      if (stat.isSymbolicLink()) throw Error('symlink custody path')
      if (index < parts.length - 1 && !stat.isDirectory()) throw Error('invalid custody ancestor')
    } catch (error) {
      if (leafMayNotExist && index === parts.length - 1 && error.code === 'ENOENT') return
      throw error
    }
  }
}
export function reviewRoot() {
  const value = process.env.DATA_ATLAS_REVIEW_ROOT
  if (!value || !isAbsolute(value) || resolve(value) !== value) throw Error('invalid review root')
  absoluteNoSymlinks(value)
  if (realpathSync(value) !== value) throw Error('invalid review root')
  for (const child of ['snapshots', 'decisions']) {
    const path = join(value, child)
    noSymlinkPath(value, path)
    if (!lstatSync(path).isDirectory()) throw Error('invalid review parent')
  }
  return value
}
export function boundedRead(path, cap, root = dirname(path)) {
  noSymlinkPath(root, path)
  const fd = openSync(path, C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile()) throw Error('custody input must be a regular file')
    if (stat.size > cap) throw Error('custody input exceeds size limit')
    const output = Buffer.alloc(stat.size)
    let offset = 0
    while (offset < output.length) {
      const count = readSync(fd, output, offset, output.length - offset, offset)
      if (count <= 0) throw Error('short custody read')
      offset += count
    }
    return output
  } finally { closeSync(fd) }
}
function json(bytes, label) {
  try { return JSON.parse(bytes.toString('utf8')) } catch { throw Error(`invalid ${label} JSON`) }
}

export function validateRequest(value) {
  exact(value, ['schemaVersion', 'sourceId', 'locator', 'snapshotSha256', 'observedAt', 'implementerActor', 'reviewRuleVersion', 'status'], 'request')
  if (value.schemaVersion !== 'source-review-request-v1' || value.status !== 'draft') throw Error('invalid request')
  id(value.sourceId, 'sourceId'); url(value.locator, 'locator'); sha(value.snapshotSha256, 'snapshot digest')
  timestamp(value.observedAt, 'observedAt'); id(value.implementerActor, 'implementer actor'); rule(value.reviewRuleVersion)
  return value
}
function validatePermissions(value) {
  const keys = ['storeRaw', 'quote', 'summarize', 'normalize', 'derive', 'redistribute']
  exact(value, keys, 'permissions')
  for (const key of keys) if (typeof value[key] !== 'boolean') throw Error('invalid permissions')
}
function validateTerms(value) {
  exact(value, ['url', 'observedAt', 'bodySha256'], 'terms')
  url(value.url, 'terms URL'); timestamp(value.observedAt, 'terms observedAt'); sha(value.bodySha256, 'terms digest')
}
function termsBeforeDecision(terms, decidedAt) {
  if (Date.parse(terms.observedAt) > Date.parse(decidedAt)) throw Error('invalid review chronology')
}
export function validateDecision(value) {
  exact(value, ['schemaVersion', 'sourceId', 'requestSha256', 'snapshotSha256', 'reviewerActor', 'decidedAt', 'reviewRuleVersion', 'status', 'permissions', 'terms', 'attribution', 'notes'], 'decision')
  if (value.schemaVersion !== 'source-review-decision-v1' || !['approved', 'blocked', 'retired'].includes(value.status)) throw Error('invalid decision')
  id(value.sourceId, 'sourceId'); sha(value.requestSha256, 'request digest'); sha(value.snapshotSha256, 'snapshot digest')
  id(value.reviewerActor, 'reviewer actor'); timestamp(value.decidedAt, 'decidedAt'); rule(value.reviewRuleVersion)
  validatePermissions(value.permissions); validateTerms(value.terms); termsBeforeDecision(value.terms, value.decidedAt)
  text(value.attribution, 1000, 'attribution'); if (value.notes !== null) text(value.notes, 4000, 'notes')
  return value
}
function validateSeal(value) {
  exact(value, ['requestPath', 'requestSha256', 'snapshotSha256', 'decisionSha256', 'reviewerActor', 'decidedAt', 'reviewRuleVersion', 'permissions', 'terms', 'attribution', 'notes'], 'review seal')
  if (typeof value.requestPath !== 'string' || !REQUEST_PATH.test(value.requestPath)) throw Error('invalid request path')
  sha(value.requestSha256, 'request digest'); sha(value.snapshotSha256, 'snapshot digest'); sha(value.decisionSha256, 'decision digest')
  id(value.reviewerActor, 'reviewer actor'); timestamp(value.decidedAt, 'decidedAt'); rule(value.reviewRuleVersion)
  validatePermissions(value.permissions); validateTerms(value.terms); termsBeforeDecision(value.terms, value.decidedAt)
  text(value.attribution, 1000, 'attribution'); if (value.notes !== null) text(value.notes, 4000, 'notes')
}
function validateSource(value) {
  exact(value, ['sourceId', 'service', 'officialDatasetId', 'provider', 'canonicalDocumentUrl', 'endpoints', 'collection', 'license', 'status', 'reviewSeal'], 'source')
  id(value.sourceId, 'sourceId'); if (!SERVICES.has(value.service)) throw Error('invalid service')
  id(value.officialDatasetId, 'official dataset ID'); text(value.provider, 512, 'provider'); url(value.canonicalDocumentUrl, 'canonical URL')
  if (!Array.isArray(value.endpoints) || value.endpoints.length < 1 || value.endpoints.length > 16) throw Error('invalid endpoints')
  let previous = ''
  for (const endpoint of value.endpoints) {
    exact(endpoint, ['url', 'credentialEnv', 'maxRequestsPerMinute', 'maxPageSize'], 'endpoint'); url(endpoint.url, 'endpoint URL')
    if (endpoint.url <= previous) throw Error('endpoints must be sorted and unique')
    previous = endpoint.url
    if (endpoint.credentialEnv !== null && (typeof endpoint.credentialEnv !== 'string' || !ENV.test(endpoint.credentialEnv))) throw Error('invalid credential environment name')
    integer(endpoint.maxRequestsPerMinute, 1, 100000, 'request rate'); integer(endpoint.maxPageSize, 1, 100000, 'page size')
  }
  exact(value.collection, ['pagination', 'closure', 'retryableStatuses'], 'collection')
  if (!['page', 'cursor', 'none'].includes(value.collection.pagination) || !['total-count', 'next-cursor', 'empty-page', 'single-response'].includes(value.collection.closure) || !Array.isArray(value.collection.retryableStatuses) || value.collection.retryableStatuses.length > 16) throw Error('invalid collection')
  previous = 399
  for (const status of value.collection.retryableStatuses) {
    integer(status, 400, 599, 'retry status'); if (status <= previous) throw Error('retry statuses must be sorted and unique'); previous = status
  }
  exact(value.license, ['type', 'termsUrl', 'attribution', 'rawRetentionDays', 'correctionUrl'], 'license')
  text(value.license.type, 512, 'license type'); url(value.license.termsUrl, 'license URL'); text(value.license.attribution, 1000, 'license attribution')
  integer(value.license.rawRetentionDays, 0, 3650, 'retention'); if (value.license.correctionUrl !== null) url(value.license.correctionUrl, 'correction URL')
  if (!STATUSES.has(value.status)) throw Error('invalid source status')
  if (value.status === 'research') { if (value.reviewSeal !== null) throw Error('research source cannot be sealed') } else validateSeal(value.reviewSeal)
  return value
}
export function validateRegistry(value) {
  exact(value, ['schemaVersion', 'sources'], 'registry')
  if (value.schemaVersion !== 'source-registry-v1' || !Array.isArray(value.sources) || value.sources.length > 64) throw Error('invalid registry')
  let previous = ''
  for (const source of value.sources) {
    validateSource(source); if (source.sourceId <= previous) throw Error('sources must be sorted and unique'); previous = source.sourceId
  }
  return value
}
export function validateReviewChronology(request, decision) {
  if (Date.parse(request.observedAt) > Date.parse(decision.terms.observedAt) || Date.parse(decision.terms.observedAt) > Date.parse(decision.decidedAt)) throw Error('invalid review chronology')
}

function parseArgs(argv) {
  const command = argv[0]
  if (!['init', 'seal'].includes(command)) throw Error('usage: data-atlas-source-review.mjs init|seal')
  const output = { command }
  for (let index = 1; index < argv.length; index += 2) {
    if (!argv[index]?.startsWith('--') || argv[index + 1] === undefined || Object.hasOwn(output, argv[index].slice(2))) throw Error('invalid arguments')
    output[argv[index].slice(2)] = argv[index + 1]
  }
  const allowed = command === 'init' ? new Set(['source', 'locator', 'snapshot', 'request', 'observed-at']) : new Set(['request', 'decision', 'decision-sha256', 'registry'])
  if (Object.keys(output).some(key => key !== 'command' && !allowed.has(key))) throw Error('invalid arguments')
  return output
}
const expectedRequest = sourceId => `data/data-atlas/source-reviews/${sourceId}.request.json`
function fsyncDir(path) {
  const fd = openSync(path, C.O_RDONLY)
  try { fsyncSync(fd) } finally { closeSync(fd) }
}
function safeClose(fd, close) { if (fd !== undefined) try { close(fd) } catch {} }
function safeUnlink(path) { try { unlinkSync(path) } catch {} }
function writeAll(fd, bytes, write) {
  let offset = 0
  while (offset < bytes.length) {
    const count = write(fd, bytes, offset, bytes.length - offset, offset)
    if (!Number.isInteger(count) || count <= 0) throw Error('write made no progress')
    if (count > bytes.length - offset) throw Error('invalid write progress')
    offset += count
  }
}
function fileIdentity(fd) { const stat = fstatSync(fd); return [stat.dev, stat.ino] }
function sameIdentity(path, identity) {
  try { const stat = lstatSync(path); return !stat.isSymbolicLink() && stat.dev === identity[0] && stat.ino === identity[1] } catch { return false }
}

export function atomicNoReplace(path, bytes, dependencies = {}) {
  const write = dependencies.write ?? writeSync
  const close = dependencies.close ?? closeSync
  mkdirSync(dirname(path), { recursive: true }); noSymlinkPath(REPO_ROOT, dirname(path)); noSymlinkPath(REPO_ROOT, path, { leafMayNotExist: true })
  const temp = join(dirname(path), `.${randomBytes(12).toString('hex')}.tmp`)
  let fd
  try {
    fd = openSync(temp, C.O_WRONLY | C.O_CREAT | C.O_EXCL | C.O_NOFOLLOW, 0o600)
    writeAll(fd, bytes, write); fsyncSync(fd); close(fd); fd = undefined
    linkSync(temp, path); unlinkSync(temp); fsyncDir(dirname(path))
  } catch (primary) { safeClose(fd, close); safeUnlink(temp); throw primary }
}
export function atomicReplace(path, bytes, dependencies = {}, ownership) {
  const write = dependencies.write ?? writeSync
  const close = dependencies.close ?? closeSync
  const temp = join(dirname(path), `.${randomBytes(12).toString('hex')}.tmp`)
  let fd
  try {
    fd = openSync(temp, C.O_WRONLY | C.O_CREAT | C.O_EXCL | C.O_NOFOLLOW, 0o600)
    ownership?.claimTemp(temp, fileIdentity(fd)); writeAll(fd, bytes, write); fsyncSync(fd); close(fd); fd = undefined
    renameSync(temp, path); ownership?.releaseTemp(temp); fsyncDir(dirname(path))
  } catch (primary) {
    safeClose(fd, close); if (!ownership || ownership.removeOwnedTemp(temp)) safeUnlink(temp); ownership?.releaseTemp(temp); throw primary
  }
}

export function init(a, { publishRequest = atomicNoReplace } = {}) {
  repoCustody()
  for (const key of ['source', 'locator', 'snapshot', 'request']) if (!a[key]) throw Error(`missing --${key}`)
  const root = reviewRoot()
  const sourceId = id(a.source, 'sourceId')
  const requestRelative = expectedRequest(sourceId)
  if (a.request !== requestRelative) throw Error('invalid request path')
  url(a.locator, 'locator')
  const snapshot = join(root, 'snapshots', `${sourceId}.bin`)
  if (resolve(a.snapshot) !== snapshot || a.snapshot !== snapshot) throw Error('invalid snapshot path')
  const snapshotBytes = boundedRead(snapshot, MAX.snapshot, root)
  const observedAt = a['observed-at'] ?? new Date().toISOString()
  timestamp(observedAt, 'observedAt')
  const implementerActor = id(process.env.DATA_ATLAS_IMPLEMENTER_ACTOR, 'implementer actor')
  const reviewRuleVersion = rule(process.env.DATA_ATLAS_REVIEW_RULE_VERSION)
  const request = { schemaVersion: 'source-review-request-v1', sourceId, locator: a.locator, snapshotSha256: hash(snapshotBytes), observedAt, implementerActor, reviewRuleVersion, status: 'draft' }
  publishRequest(join(REPO_ROOT, requestRelative), Buffer.from(JSON.stringify(request, null, 2) + '\n'))
}

function removeOwnedPath(path, identity) {
  if (!identity || !sameIdentity(path, identity)) return false
  try { unlinkSync(path); try { fsyncDir(dirname(path)) } catch {}; return true } catch { return false }
}
function transaction(lockPath) {
  return { lockPath, lockFd: undefined, lockIdentity: undefined, lockOwned: false, tempPath: undefined, tempIdentity: undefined, committed: false, active: true, handlingSignal: false }
}
function cleanupTemp(state) {
  if (!state.tempPath) return false
  const removed = removeOwnedPath(state.tempPath, state.tempIdentity)
  state.tempPath = undefined; state.tempIdentity = undefined
  return removed
}
function cleanupLock(state) {
  if (!state.lockOwned) return false
  const removed = removeOwnedPath(state.lockPath, state.lockIdentity)
  state.lockOwned = false
  return removed
}
function closeLock(state) { safeClose(state.lockFd, closeSync); state.lockFd = undefined }
function installSignalHandlers(state) {
  const handlers = new Map()
  const restore = () => { for (const [signal, handler] of handlers) process.removeListener(signal, handler) }
  for (const [signal, exitCode] of [['SIGINT', 130], ['SIGTERM', 143]]) {
    const handler = () => {
      if (!state.active || state.handlingSignal) return
      state.handlingSignal = true
      if (!state.committed) cleanupTemp(state)
      cleanupLock(state); closeLock(state); state.active = false; restore(); process.exit(exitCode)
    }
    handlers.set(signal, handler); process.on(signal, handler)
  }
  return restore
}
function ownership(state) {
  return {
    claimTemp(path, identity) { state.tempPath = path; state.tempIdentity = identity },
    releaseTemp(path) { if (state.tempPath === path) { state.tempPath = undefined; state.tempIdentity = undefined } },
    removeOwnedTemp(path) { return state.tempPath === path ? cleanupTemp(state) : false },
  }
}
function acquireLock(state, onLockAcquired = () => undefined) {
  try {
    state.lockFd = openSync(state.lockPath, C.O_WRONLY | C.O_CREAT | C.O_EXCL | C.O_NOFOLLOW, 0o600)
    state.lockOwned = true; state.lockIdentity = fileIdentity(state.lockFd)
    return onLockAcquired()
  } catch (error) { if (error.code === 'EEXIST') throw Error('lock-unavailable'); throw error }
}
function validateSealArguments(a) {
  for (const key of ['request', 'decision', 'decision-sha256', 'registry']) if (!a[key]) throw Error(`missing --${key}`)
  if (a.registry !== REGISTRY_REL || isAbsolute(a.registry)) throw Error('invalid registry path')
  sha(a['decision-sha256'], 'decision pin'); if (!REQUEST_PATH.test(a.request)) throw Error('invalid request path')
}
function loadInputs(a, root, sourceId, requestPath, decisionPath, registryPath) {
  const requestBytes = boundedRead(requestPath, MAX.request, REPO_ROOT)
  const request = validateRequest(json(requestBytes, 'request'))
  if (request.sourceId !== sourceId) throw Error('request source binding mismatch')
  const decisionBytes = boundedRead(decisionPath, MAX.decision, root)
  if (hash(decisionBytes) !== a['decision-sha256']) throw Error('decision pin mismatch')
  const decision = validateDecision(json(decisionBytes, 'decision'))
  const registry = validateRegistry(json(boundedRead(registryPath, MAX.registry, REPO_ROOT), 'registry'))
  return { requestBytes, request, decisionBytes, decision, registry }
}
function validateBindings(root, sourceId, inputs) {
  const { requestBytes, request, decision } = inputs
  if (decision.sourceId !== request.sourceId || decision.requestSha256 !== hash(requestBytes) || decision.snapshotSha256 !== request.snapshotSha256 || decision.reviewRuleVersion !== request.reviewRuleVersion) throw Error('decision binding mismatch')
  const snapshotBytes = boundedRead(join(root, 'snapshots', `${sourceId}.bin`), MAX.snapshot, root)
  if (hash(snapshotBytes) !== request.snapshotSha256) throw Error('snapshot digest mismatch')
  if (decision.reviewerActor === request.implementerActor) throw Error('independent reviewer required')
  validateReviewChronology(request, decision)
}
function projectedRegistry(a, sourceId, inputs) {
  const { requestBytes, request, decisionBytes, decision, registry } = inputs
  const matches = registry.sources.filter(source => source.sourceId === sourceId)
  if (matches.length !== 1) throw Error('registry must contain exactly one source')
  const entry = matches[0]
  if (entry.status !== 'research' || entry.reviewSeal !== null) throw Error('source is not sealable')
  if (entry.canonicalDocumentUrl !== request.locator) throw Error('source locator mismatch')
  entry.status = decision.status
  entry.reviewSeal = {
    requestPath: a.request, requestSha256: hash(requestBytes), snapshotSha256: request.snapshotSha256,
    decisionSha256: hash(decisionBytes), reviewerActor: decision.reviewerActor, decidedAt: decision.decidedAt,
    reviewRuleVersion: decision.reviewRuleVersion, permissions: decision.permissions, terms: decision.terms,
    attribution: decision.attribution, notes: decision.notes,
  }
  validateRegistry(registry)
  return Buffer.from(JSON.stringify(registry, null, 2) + '\n')
}

export async function seal(
  a,
  {
    publishRegistry = (path, bytes, owned) => atomicReplace(path, bytes, {}, owned),
    onLockAcquired = () => undefined,
    afterLock = () => undefined,
    afterCommit = () => undefined,
  } = {},
) {
  repoCustody(); validateSealArguments(a)
  const root = reviewRoot()
  const sourceId = a.request.slice(a.request.lastIndexOf('/') + 1, -'.request.json'.length)
  const requestPath = join(REPO_ROOT, a.request)
  const decisionPath = join(root, 'decisions', `${sourceId}.json`)
  if (a.decision !== decisionPath || resolve(a.decision) !== decisionPath) throw Error('invalid decision path')
  const registryPath = join(REPO_ROOT, REGISTRY_REL)
  noSymlinkPath(REPO_ROOT, requestPath); noSymlinkPath(REPO_ROOT, registryPath); noSymlinkPath(root, decisionPath)
  const state = transaction(`${registryPath}.lock`)
  const restoreSignals = installSignalHandlers(state)
  try {
    // Cover the lock-acquisition boundary so an arriving signal cannot leave a
    // lock behind before the cleanup handlers exist.
    await acquireLock(state, onLockAcquired)
    await afterLock()
    const inputs = loadInputs(a, root, sourceId, requestPath, decisionPath, registryPath)
    validateBindings(root, sourceId, inputs)
    publishRegistry(registryPath, projectedRegistry(a, sourceId, inputs), ownership(state))
    state.committed = true
    await afterCommit()
  } finally {
    state.active = false; restoreSignals(); cleanupTemp(state); cleanupLock(state); closeLock(state)
  }
}
export async function main(argv = process.argv.slice(2)) {
  const parsed = parseArgs(argv)
  if (parsed.command === 'init') init(parsed); else await seal(parsed)
}
if (process.argv[1] && resolve(process.argv[1]) === SCRIPT_PATH) {
  try { await main() } catch (error) {
    console.error(`data-atlas-source-review: ${error?.message === 'lock-unavailable' ? 'lock-unavailable' : 'operation-failed'}`)
    process.exitCode = 1
  }
}
