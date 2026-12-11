#!/usr/bin/env node
import { createHash } from 'node:crypto'
import {
  closeSync, constants as C, fstatSync, lstatSync, openSync, readSync, readdirSync, realpathSync,
} from 'node:fs'
import { resolve, join, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  boundedRead,
  validateRegistry,
  validateRequest,
  validateDecision,
  validateReviewChronology,
  repoCustody,
  REPO_ROOT,
  REGISTRY_REL,
} from './data-atlas-source-review.mjs'

const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const VERIFIED_REGISTRY_DIGEST = Symbol('verified-registry-digest')
const equal = (left, right) => JSON.stringify(left) === JSON.stringify(right)
const MAX_SNAPSHOT_FILES = 256
const MAX_SNAPSHOT_BYTES = 16 * 1024 * 1024
const MAX_SNAPSHOT_AGGREGATE = 64 * 1024 * 1024
const MAX_DECISION_FILES = 64
const MAX_DECISION_BYTES = 64 * 1024
const MAX_DECISION_AGGREGATE = MAX_DECISION_FILES * MAX_DECISION_BYTES

function validateCustodyRoot(root) {
  if (typeof root !== 'string' || !root || !isAbsolute(root) || resolve(root) !== root) {
    throw Error('invalid review root')
  }
  if (realpathSync(root) !== root) throw Error('invalid review root')
  for (const path of [root, join(root, 'snapshots'), join(root, 'decisions')]) {
    const stat = lstatSync(path)
    if (stat.isSymbolicLink() || !stat.isDirectory() || realpathSync(path) !== path ||
        stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0) {
      throw Error('invalid review root')
    }
  }
  return root
}

export function reviewRoots() {
  const single = process.env.DATA_ATLAS_REVIEW_ROOT
  const list = process.env.DATA_ATLAS_REVIEW_ROOTS_JSON
  if (Boolean(single) === Boolean(list)) throw Error('invalid review roots')
  if (single) return [validateCustodyRoot(single)]
  let values
  try { values = JSON.parse(list) } catch { throw Error('invalid review roots') }
  if (!Array.isArray(values) || values.length < 1 || values.length > 64 ||
      values.some(value => typeof value !== 'string') || new Set(values).size !== values.length) {
    throw Error('invalid review roots')
  }
  return values.map(validateCustodyRoot)
}

function snapshotInventory(root) {
  const parent = join(root, 'snapshots')
  const entries = readdirSync(parent, { withFileTypes: true })
  if (entries.length > MAX_SNAPSHOT_FILES) throw Error('snapshot inventory exceeds entry limit')
  let aggregate = 0
  const digestCounts = new Map()
  for (const entry of entries) {
    if (entry.name.startsWith('.') || !entry.isFile() || entry.isSymbolicLink()) {
      throw Error('invalid snapshot inventory entry')
    }
    const { digest, size } = streamHash(join(parent, entry.name), MAX_SNAPSHOT_BYTES)
    aggregate += size
    if (aggregate > MAX_SNAPSHOT_AGGREGATE) throw Error('snapshot inventory exceeds aggregate limit')
    digestCounts.set(digest, (digestCounts.get(digest) ?? 0) + 1)
  }
  return digestCounts
}

function decisionInventory(root, expectedNames) {
  const parent = join(root, 'decisions')
  const entries = readdirSync(parent, { withFileTypes: true })
  if (entries.length > MAX_DECISION_FILES) throw Error('decision inventory exceeds entry limit')
  if (entries.length !== expectedNames.size) throw Error('decision inventory mismatch')
  let aggregate = 0
  for (const entry of entries) {
    if (entry.name.startsWith('.') || !expectedNames.has(entry.name) ||
        !entry.isFile() || entry.isSymbolicLink()) {
      throw Error('invalid decision inventory entry')
    }
    const path = join(parent, entry.name)
    const fd = openSync(path, C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK)
    try {
      const stat = fstatSync(fd)
      if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid() ||
          (stat.mode & 0o077) !== 0) {
        throw Error('invalid decision inventory entry')
      }
      if (stat.size > MAX_DECISION_BYTES) throw Error('decision inventory entry exceeds size limit')
      aggregate += stat.size
      if (aggregate > MAX_DECISION_AGGREGATE) throw Error('decision inventory exceeds aggregate limit')
    } finally { closeSync(fd) }
  }
}

function streamHash(path, cap) {
  const fd = openSync(path, C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid() ||
        (stat.mode & 0o077) !== 0) {
      throw Error('invalid snapshot inventory entry')
    }
    if (stat.size > cap) throw Error('snapshot inventory entry exceeds size limit')
    const digest = createHash('sha256')
    const chunk = Buffer.alloc(64 * 1024)
    let offset = 0
    while (offset < stat.size) {
      const count = readSync(fd, chunk, 0, Math.min(chunk.length, stat.size - offset), offset)
      if (count <= 0) throw Error('short snapshot inventory read')
      digest.update(chunk.subarray(0, count))
      offset += count
    }
    return { digest: digest.digest('hex'), size: stat.size }
  } finally { closeSync(fd) }
}

function present(path) {
  try { lstatSync(path); return true } catch (error) {
    if (error.code === 'ENOENT') return false
    throw error
  }
}

function sourceRoot(sourceId, roots) {
  const decisionRoots = roots.filter(root => present(join(root, 'decisions', `${sourceId}.json`)))
  const snapshotRoots = roots.filter(root => present(join(root, 'snapshots', `${sourceId}.bin`)))
  if (decisionRoots.length !== 1 || snapshotRoots.length !== 1 || decisionRoots[0] !== snapshotRoots[0]) {
    throw Error('source custody root mismatch')
  }
  return decisionRoots[0]
}

function parse(bytes, label) {
  try {
    return JSON.parse(bytes.toString('utf8'))
  } catch {
    throw Error(`invalid ${label} JSON`)
  }
}

function verifyDigests(requestBytes, decisionBytes, seal) {
  if (hash(requestBytes) !== seal.requestSha256 || hash(decisionBytes) !== seal.decisionSha256) {
    throw Error('custody digest mismatch')
  }
}

function verifyBindings(source, request, decision, seal) {
  if (
    request.sourceId !== source.sourceId ||
    request.locator !== source.canonicalDocumentUrl ||
    request.snapshotSha256 !== seal.snapshotSha256 ||
    decision.sourceId !== source.sourceId ||
    decision.requestSha256 !== seal.requestSha256 ||
    decision.snapshotSha256 !== seal.snapshotSha256 ||
    decision.reviewRuleVersion !== request.reviewRuleVersion ||
    decision.reviewerActor === request.implementerActor ||
    decision.status !== source.status
  ) throw Error('custody binding mismatch')
  validateReviewChronology(request, decision)
}

function verifyProjection(decision, seal) {
  if (
    decision.reviewerActor !== seal.reviewerActor ||
    decision.decidedAt !== seal.decidedAt ||
    decision.reviewRuleVersion !== seal.reviewRuleVersion ||
    !equal(decision.permissions, seal.permissions) ||
    !equal(decision.terms, seal.terms) ||
    decision.attribution !== seal.attribution ||
    decision.notes !== seal.notes
  ) throw Error('review projection mismatch')
}

function verifySource(source, root, inventory) {
  const seal = source.reviewSeal
  const expectedRequest = `data/data-atlas/source-reviews/${source.sourceId}.request.json`
  if (seal.requestPath !== expectedRequest) throw Error('request path binding mismatch')

  const requestBytes = boundedRead(join(REPO_ROOT, expectedRequest), 32768, REPO_ROOT)
  const request = validateRequest(parse(requestBytes, 'request'))
  const decisionPath = join(root, 'decisions', `${source.sourceId}.json`)
  const decisionBytes = boundedRead(decisionPath, 65536, root)
  verifyDigests(requestBytes, decisionBytes, seal)
  const decision = validateDecision(parse(decisionBytes, 'decision'))
  verifyBindings(source, request, decision, seal)
  verifyProjection(decision, seal)
  if (inventory.get(decision.terms.bodySha256) !== 1) throw Error('terms evidence mismatch')

  const snapshot = boundedRead(join(root, 'snapshots', `${source.sourceId}.bin`), 16777216, root)
  if (hash(snapshot) !== seal.snapshotSha256) throw Error('snapshot digest mismatch')
}

export function verify(registryArgument) {
  if (registryArgument !== REGISTRY_REL) throw Error('invalid registry argument')
  repoCustody()
  const registryPath = join(REPO_ROOT, REGISTRY_REL)
  const registryBytes = boundedRead(registryPath, 1048576, REPO_ROOT)
  const registry = validateRegistry(parse(registryBytes, 'registry'))
  Object.defineProperty(registry, VERIFIED_REGISTRY_DIGEST, { value: hash(registryBytes) })
  const sealed = registry.sources.filter(source => source.status !== 'research')
  if (!sealed.length) return registry
  const roots = reviewRoots()
  const inventories = new Map(roots.map(root => [root, snapshotInventory(root)]))
  const assigned = sealed.map(source => ({ source, root: sourceRoot(source.sourceId, roots) }))
  for (const root of roots) {
    const expectedNames = new Set(assigned
      .filter(assignment => assignment.root === root)
      .map(assignment => `${assignment.source.sourceId}.json`))
    decisionInventory(root, expectedNames)
  }
  for (const { source, root } of assigned) {
    verifySource(source, root, inventories.get(root))
  }
  return registry
}

export function verifiedRegistrySha256(registry) {
  const digest = registry?.[VERIFIED_REGISTRY_DIGEST]
  if (!/^[a-f0-9]{64}$/u.test(digest ?? '')) throw Error('registry is not verified')
  return digest
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 3) throw Error('invalid arguments')
    const registry = verify(process.argv[2])
    const registrySha256 = verifiedRegistrySha256(registry)
    const approved = registry.sources.filter(source => source.status === 'approved').length
    process.stdout.write(`${JSON.stringify({ status: 'passed', registrySha256, sourceCount: registry.sources.length, approvedCount: approved })}\n`)
  } catch {
    console.error('data-atlas-source-verifier: verification-failed')
    process.exitCode = 1
  }
}
