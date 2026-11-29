#!/usr/bin/env node

import { createHash } from 'node:crypto'
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, readSync, readdirSync, realpathSync } from 'node:fs'
import { access, chmod, lstat, mkdtemp, mkdir, realpath, rmdir, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { runBoundedProcess } from './bounded-process-runner.mjs'
import { validateOperatorBenefitV3ReleaseDescriptorShape, verifyOperatorBenefitV3ReleaseDescriptor } from './operator-benefit-v3-release-descriptor.mjs'
import {
  decodeBenefitCompanyDetailV3,
  decodeBenefitDirectoryPageV3,
} from '../community-app/src/data/benefitDirectoryRepository.ts'

const SHA256 = /^[a-f0-9]{64}$/
const BATCH_ID = '81000000-0000-0000-0000-000000000012'
const REVIEWED_ITEM_ID = '82000000-0000-0000-0000-000000000001'
const PUBLICATION_ID = '83000000-0000-0000-0000-000000000001'
const FILE_LIMIT = 1024 * 1024
const TOTAL_LIMIT = 8 * FILE_LIMIT
const LIFECYCLE_LIMIT = 32 * FILE_LIMIT
const WORKSPACE_ENTRY_LIMIT = 256
const PROCESS_TIMEOUT_MS = 30_000
const CANDIDATE_FILES = Object.freeze(['SHA256SUMS', 'candidate.json', 'exclusions.json', 'operator-publication-sources.jsonl', 'operator-publications.jsonl', 'source-registry.jsonl'].sort())
const REVIEW_FILES = Object.freeze(['SHA256SUMS', 'reviewed-decisions.jsonl', 'reviewer-receipt.json'].sort())
const IMPORT_FILES = Object.freeze(['SHA256SUMS', 'import-batch.json', 'operator-publication-sources.jsonl', 'operator-publications.jsonl', 'reviewed-items.jsonl'].sort())
const PUBLICATION_KEYS = Object.freeze(['authority', 'candidate_id', 'candidate_inventory_sha256', 'category_id', 'company_id', 'condition_text', 'currentness', 'decision_digest', 'decision_input_sha256', 'description', 'eligibility_text', 'import_schema_version', 'limitation_codes', 'producer_id', 'review_inventory_sha256', 'reviewed_at', 'reviewed_candidate_digest', 'reviewer_id', 'reviewer_receipt_sha256', 'source_binding_digest', 'source_registry_input_sha256', 'title'])
const SOURCE_KEYS = Object.freeze(['candidate_id', 'candidate_inventory_sha256', 'checked_at', 'company_id', 'decision_digest', 'decision_input_sha256', 'import_schema_version', 'ownership_scope', 'producer_id', 'record_digest', 'review_inventory_sha256', 'reviewed_at', 'reviewed_candidate_digest', 'reviewer_id', 'reviewer_receipt_sha256', 'rights_status', 'source_binding_digest', 'source_id', 'source_kind', 'source_registry_input_sha256', 'url'])
const ITEM_KEYS = Object.freeze(['candidate_id', 'candidate_inventory_sha256', 'category', 'currentness', 'decision_digest', 'decision_input_sha256', 'final_authority', 'import_schema_version', 'limitation_codes', 'producer_id', 'review_inventory_sha256', 'reviewed_at', 'reviewed_candidate_digest', 'reviewer_id', 'reviewer_receipt_sha256', 'source_binding_digest', 'source_registry_input_sha256'])
const DECISION_KEYS = Object.freeze(['candidate_id', 'category', 'currentness', 'decision', 'entailment', 'exact_entity_scope', 'limitation_codes', 'paraphrase_safe', 'reason_codes', 'reviewed_candidate_digest', 'source_binding_digest'])
const CANDIDATE_PUBLICATION_KEYS = Object.freeze(['candidate_id', 'category_id', 'company_id', 'condition_text', 'currentness', 'description', 'eligibility_text', 'limitation_codes', 'source_eligibility', 'status', 'title'])
const CANDIDATE_BINDING_KEYS = Object.freeze(['candidate_id', 'source_id'])
const REGISTRY_KEYS = Object.freeze(['checked_at', 'company_id', 'ownership_scope', 'record_digest', 'rights_status', 'source_binding_id', 'source_kind', 'url'])
const READBACK_PUBLICATION_KEYS = Object.freeze(['authority', 'category_id', 'condition_text', 'description', 'eligibility_text', 'limitation_codes', 'observed_at', 'publication_id', 'reviewed_at', 'revision', 'sources', 'title'])
const READBACK_SOURCE_KEYS = Object.freeze(['checked_at', 'observed_at', 'source_id', 'source_kind', 'title', 'url'])
const V3_PRIVATE_PINS=Object.freeze(['priority_selection_sha256','priority_registry_sha256','evidence_authority_package_sha256','evidence_authority_row_sha256'])
const V3_STAGES=Object.freeze(['selection','acquisition','adjudication','priority-union','candidate','candidate-review','import','local-db'])
function walkV3(value,visit,key=''){
  visit(value,key)
  if(Array.isArray(value))for(const item of value)walkV3(item,visit,key)
  else if(value&&typeof value==='object')for(const [childKey,child] of Object.entries(value))walkV3(child,visit,childKey)
}
export function verifyEvidenceAuthorityV3Release(input){
  return validateOperatorBenefitV3ReleaseDescriptorShape(input)
}
const runtimeAuthority = new WeakMap()


class CustodyBudget {
  constructor(limit = LIFECYCLE_LIMIT) { this.limit = limit; this.used = 0 }
  consume(size) {
    if (!Number.isSafeInteger(size) || size < 0 || this.used + size > this.limit) fail('artifact aggregate byte limit exceeded')
    this.used += size
  }
}
// Independently maintained authority for the deterministic canonical fixture. These
// pins are deliberately not exported and are never computed from a generated run.
const SYNTHETIC_AUTHORITY_PINS = Object.freeze({
  authority: '5c07804f54e8efae0b05de9a8a933d1907e526f8fb465a45d563e5ec4b6c3512',
  candidate: '1b67d158676534de139fa672cdb978ff379a54e7002c725f588aaf69ed16c739',
  review: '3347d9cd720fac27233e63aca1b6ad89cded15663b90460fa1f41307f6b3a23a',
  import: '10d149492db2d663a746cb6fb77e8104897020e9d59c459151ecf4a35f1ffdd9',
  database: '839414ce83cc55975ea6834587ca2d7fbdabdd96e7d41436de0a91903427ccd7',
  projection: '9591b55092c31cfc01fd6e86c733e760ab9ad105148ba5b766a5cc3409187424',
})
const privateFixtureValue = encoded => Buffer.from(encoded, 'base64').toString('utf8')

function hash(bytes) { return createHash('sha256').update(bytes).digest('hex') }
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`
  return JSON.stringify(value)
}
function sha256Json(value) { return hash(Buffer.from(`${canonical(value)}\n`)) }
function sha256Jsonl(rows) { return hash(Buffer.from(rows.map(row => `${canonical(row)}\n`).join(''))) }
function domainDigest(domain, value) { return hash(Buffer.concat([Buffer.from(domain), Buffer.from([0]), Buffer.from(canonical(value))])) }
function reasonCode(reason) {
  if (/cleanup residue|cleanup_residue/i.test(reason)) return 'OPERATOR_RELEASE_CLEANUP_RESIDUE'
  if (/process|validator|python|timed out|output/i.test(reason)) return 'OPERATOR_RELEASE_PROCESS'
  if (/custody|changed during|link count|pathname|workspace|opened identity|byte limit/i.test(reason)) return 'OPERATOR_RELEASE_CUSTODY'
  if (/immutable authority pin/i.test(reason)) return 'OPERATOR_RELEASE_PIN'
  if (/schema/i.test(reason)) return 'OPERATOR_RELEASE_SCHEMA'
  if (/inventory|count|duplicate|orphan/i.test(reason)) return 'OPERATOR_RELEASE_INVENTORY'
  if (/database/i.test(reason)) return 'OPERATOR_RELEASE_DATABASE'
  if (/projection|decoded|public/i.test(reason)) return 'OPERATOR_RELEASE_PROJECTION'
  if (/digest|lineage|binding/i.test(reason)) return 'OPERATOR_RELEASE_LINEAGE'
  return 'OPERATOR_RELEASE_PROTOCOL'
}
function fail(reason) {
  const error = new Error(`operator release ${reason}`)
  error.code = reasonCode(reason)
  throw error
}
function exactKeys(value, keys, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || canonical(Object.keys(value).sort()) !== canonical([...keys].sort())) fail(`${label} schema or inventory mismatch`)
}
function uniqueIndex(rows, key, label) {
  const index = new Map()
  for (const row of rows) {
    if (typeof row?.[key] !== 'string' || row[key].length === 0 || index.has(row[key])) fail(`${label} inventory has an invalid or duplicate identity`)
    index.set(row[key], row)
  }
  return index
}
function same(left, right, label) { if (canonical(left) !== canonical(right)) fail(`${label} binding mismatch`) }
function requireSha(value, label) { if (!SHA256.test(value ?? '')) fail(`${label} digest binding is invalid`); return value }

// Custody detects cooperating or accidental same-user mutation/rebinding. It is
// not a sandbox against an arbitrary malicious process with the same UID.
function statIdentity(stat) {
  return [stat.dev, stat.ino, stat.mode, stat.uid, stat.size, stat.ctimeMs, stat.nlink].join(':')
}
function custodyDirectories(file, custodyRoot) {
  const root = path.resolve(custodyRoot)
  const target = path.resolve(file)
  if (target !== root && !target.startsWith(`${root}${path.sep}`)) fail('artifact custody path escaped invocation workspace')
  if (realpathSync(root) !== root) fail('artifact custody workspace is not canonical')
  const rootStat = lstatSync(root)
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink() || rootStat.uid !== process.getuid() || (rootStat.mode & 0o777) !== 0o700) fail('artifact custody workspace is not private')
  const directories = []
  let current = path.dirname(target)
  while (true) {
    const stat = lstatSync(current)
    if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0) fail('artifact custody parent identity is invalid')
    directories.push([current, statIdentity(stat)])
    if (current === root) break
    const parent = path.dirname(current)
    if (parent === current || !current.startsWith(`${root}${path.sep}`)) fail('artifact custody parent escaped invocation workspace')
    current = parent
  }
  return directories
}
function verifyDirectoryChain(chain) {
  for (const [directory, identity] of chain) {
    const stat = lstatSync(directory)
    if (!stat.isDirectory() || stat.isSymbolicLink() || statIdentity(stat) !== identity) fail('artifact custody parent identity changed')
  }
}
function readBounded(file, custodyRoot, budget) {
  if (!(budget instanceof CustodyBudget)) fail('artifact custody budget is unavailable')
  let descriptor
  const parents = custodyDirectories(file, custodyRoot)
  try {
    const beforePath = lstatSync(file)
    if (!beforePath.isFile() || beforePath.isSymbolicLink() || beforePath.nlink !== 1
      || beforePath.uid !== process.getuid() || (beforePath.mode & 0o022) !== 0
      || beforePath.size > FILE_LIMIT) fail('artifact custody byte limit, mode, owner, or type mismatch')
    descriptor = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
    const stat = fstatSync(descriptor)
    if (!stat.isFile() || statIdentity(stat) !== statIdentity(beforePath)) fail('artifact custody opened identity mismatch')
    budget.consume(stat.size)
    const bytes = Buffer.alloc(stat.size)
    let offset = 0
    while (offset < bytes.length) {
      const count = readSync(descriptor, bytes, offset, bytes.length - offset, null)
      if (count === 0) break
      offset += count
    }
    const afterDescriptor = fstatSync(descriptor)
    const afterPath = lstatSync(file)
    verifyDirectoryChain(parents)
    if (offset !== bytes.length || statIdentity(afterDescriptor) !== statIdentity(stat)
      || !afterPath.isFile() || afterPath.isSymbolicLink() || afterPath.nlink !== 1
      || statIdentity(afterPath) !== statIdentity(stat)) fail('artifact changed during bounded custody read or pathname rebind')
    return bytes
  } catch (error) {
    if (error?.message?.startsWith('operator release ')) throw error
    fail('artifact custody read failed')
  } finally {
    if (descriptor !== undefined) closeSync(descriptor)
  }
}
function readDirectory(root, expected, custodyRoot, budget) {
  let names
  try { names = readdirSync(root).sort() } catch { fail('artifact directory inventory could not be read') }
  same(names, expected, 'artifact directory exact inventory')
  let total = 0
  const files = {}
  for (const name of expected) {
    const bytes = readBounded(path.join(root, name), custodyRoot, budget); total += bytes.length
    if (total > TOTAL_LIMIT) fail('artifact aggregate byte limit exceeded')
    files[name] = bytes
  }
  return files
}
function parseJson(bytes, label) { try { return JSON.parse(bytes.toString('utf8')) } catch { fail(`${label} is not canonical JSON`) } }
function parseJsonl(bytes, label) {
  const raw = bytes.toString('utf8')
  if (!raw.endsWith('\n') || raw === '\n') fail(`${label} is not canonical nonempty JSONL`)
  try { return raw.slice(0, -1).split('\n').map(JSON.parse) } catch { fail(`${label} is not canonical JSONL`) }
}
function rootPin(files) {
  return domainDigest('operator-release-artifact-root-v1', Object.keys(files).sort().map(name => ({ name, bytes: files[name].length, sha256: hash(files[name]) })))
}
function assertRootPin(files, expected, label) { if (rootPin(files) !== expected) fail(`${label} immutable authority pin mismatch`) }

async function validatePythonExecutable(candidate) {
  if (typeof candidate !== 'string' || !path.isAbsolute(candidate)) fail('python executable must resolve from an absolute startup path')
  let resolved
  let stat
  try {
    resolved = await realpath(candidate)
    stat = await lstat(resolved)
    await access(resolved, constants.X_OK)
  } catch { fail('python executable preflight failed') }
  if (!path.isAbsolute(resolved) || !stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1
    || ![0, process.getuid()].includes(stat.uid) || (stat.mode & 0o022) !== 0 || (stat.mode & 0o111) === 0) {
    fail('python executable permission or identity check failed')
  }
  return Object.freeze({ path: resolved, identity: statIdentity(stat) })
}

export async function resolvePythonExecutable(env = process.env) {
  if (typeof env.PYTHON === 'string' && env.PYTHON.length > 0) {
    if (!path.isAbsolute(env.PYTHON)) fail('reviewed PYTHON override must be absolute')
    return validatePythonExecutable(env.PYTHON)
  }
  const startupPath = typeof env.PATH === 'string' ? env.PATH : ''
  for (const directory of startupPath.split(path.delimiter)) {
    if (!path.isAbsolute(directory)) continue
    try { return await validatePythonExecutable(path.join(directory, 'python3')) } catch { /* try the next fixed startup PATH entry */ }
  }
  fail('python executable could not be resolved from trusted startup PATH')
}

function processEnvironment(python, workspace) {
  return Object.freeze({
    PATH: `${path.dirname(python.path)}:/usr/bin:/bin`,
    TMPDIR: workspace,
    LANG: 'C.UTF-8',
    LC_ALL: 'C.UTF-8',
  })
}

async function run(python, args, cwd, workspace, overrides = {}) {
  const current = await lstat(python.path).catch(() => null)
  if (!current || statIdentity(current) !== python.identity) fail('python executable identity changed after preflight')
  try {
    return await runBoundedProcess({
      executable: python.path,
      args: ['-I', '-B', '-s', ...args],
      cwd,
      env: processEnvironment(python, workspace),
      stdin: 'ignore',
      timeoutMs: overrides.timeoutMs ?? PROCESS_TIMEOUT_MS,
      termGraceMs: overrides.termGraceMs ?? 500,
      pipeDrainMs: 250,
      stdoutLimitBytes: overrides.stdoutLimitBytes ?? FILE_LIMIT,
      stderrLimitBytes: overrides.stderrLimitBytes ?? FILE_LIMIT,
      combinedLimitBytes: overrides.combinedLimitBytes ?? (2 * FILE_LIMIT),
      diagnosticBytes: 4096,
      label: 'operator release Python validator',
      readinessText: overrides.readinessText,
      readinessTimeoutMs: overrides.readinessTimeoutMs,
    })
  } catch (error) {
    const failure = new Error('operator release production artifact validator rejected the synthetic chain')
    failure.code = 'OPERATOR_RELEASE_PROCESS'
    failure.reason = error?.code === 'PROCESS_CLEANUP_RESIDUE' ? 'cleanup_residue'
      : /timed out/i.test(error?.message) ? 'timeout'
      : /stdout byte limit/i.test(error?.message) ? 'stdout_overflow'
        : /stderr byte limit/i.test(error?.message) ? 'stderr_overflow'
          : /combined output byte limit/i.test(error?.message) ? 'combined_overflow'
            : /lingering_process_group/i.test(error?.message) ? 'lingering_process_group'
              : 'process_failure'
    failure.cleanupSafe = error?.cleanupSafe !== false
    throw failure
  }
}

export async function runOperatorVerifierProcessForTest(python, args, cwd, workspace, overrides = {}) {
  if (process.env.NODE_ENV !== 'test') fail('test process injection is unavailable')
  return run(python, args, cwd, workspace, overrides)
}
async function digestArgs(authority, workspace, budget) {
  const retained = path.join(authority, 'retained')
  const files = { manifest: path.join(retained, 'retained-manifest.json'), leads: path.join(authority, 'public-leads.jsonl'), companies: path.join(authority, 'company-index.json'), registry: path.join(authority, 'source-registry.jsonl') }
  const raw = Object.values(files).map(file => readBounded(file, workspace, budget))
  return { files, args: ['--retained-root', retained, '--retained-manifest', files.manifest, '--retained-batch-id', 'synthetic-candidates', '--public-leads', files.leads, '--company-index', files.companies, '--source-registry', files.registry, '--retained-manifest-sha256', hash(raw[0]), '--public-leads-sha256', hash(raw[1]), '--company-index-sha256', hash(raw[2]), '--source-registry-sha256', hash(raw[3])] }
}
function buildProjection(publication, sources) {
  const company = { company_id: publication.company_id, display_name: 'Task 12 synthetic employer', identity_label: '등록 사업자', industry: 'software', size_label: '분류 미확인', region: null, summary: '공개 검토된 복지 정보입니다.' }
  const operatorPublication = { publication_id: PUBLICATION_ID, category_id: publication.category_id, title: publication.title, description: publication.description, eligibility_text: publication.eligibility_text, condition_text: publication.condition_text, authority: publication.authority, revision: 1, observed_at: null, reviewed_at: publication.reviewed_at, limitation_codes: publication.limitation_codes, sources: sources.map(source => ({ source_id: source.source_id, source_kind: source.source_kind, title: publication.title, url: source.url, observed_at: null, checked_at: source.checked_at })) }
  return {
    search: { items: [{ ...company, benefit_count: 0, official_count: 0, community_count: 0, categories: [], official_source_reviewed_count: publication.authority === 'official_source_reviewed' ? 1 : 0, operator_reviewed_count: publication.authority === 'operator_reviewed' ? 1 : 0, total_public_benefit_count: 1, public_benefit_categories: [publication.category_id] }], has_more: false, next_cursor: null, total: 1 },
    detail: { company, publications: [], claims: [], operator_publications: [operatorPublication] },
  }
}

function directoryIdentity(stat) { return [stat.dev, stat.ino, stat.mode, stat.uid].join(':') }
function workspaceResidue() { return Object.freeze({ status: 'residue', code: 'OPERATOR_RELEASE_CLEANUP_RESIDUE' }) }
function workspaceClean() { return Object.freeze({ status: 'clean', code: 'OPERATOR_RELEASE_CLEAN' }) }

function snapshotOwnedWorkspace(root, rootIdentity) {
  const records = []
  const pending = ['']
  while (pending.length > 0) {
    const relative = pending.pop()
    const directory = relative ? path.join(root, relative) : root
    const stat = lstatSync(directory)
    if (!stat.isDirectory() || stat.isSymbolicLink()) fail('invocation workspace inventory contains an unsafe directory')
    if (relative && (stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0)) fail('invocation workspace inventory contains an unsafe directory')
    if (relative) records.push(Object.freeze({ relative, type: 'directory', identity: directoryIdentity(stat) }))
    const names = readdirSync(directory).sort().reverse()
    for (const name of names) {
      if (records.length + pending.length >= WORKSPACE_ENTRY_LIMIT) fail('invocation workspace inventory exceeds its bound')
      const childRelative = relative ? path.join(relative, name) : name
      const child = path.join(root, childRelative)
      const childStat = lstatSync(child)
      if (childStat.isDirectory() && !childStat.isSymbolicLink()) pending.push(childRelative)
      else if (childStat.isFile() && !childStat.isSymbolicLink() && childStat.uid === process.getuid() && childStat.nlink === 1) records.push(Object.freeze({ relative: childRelative, type: 'file', identity: statIdentity(childStat) }))
      else fail('invocation workspace inventory contains an unsafe member')
    }
  }
  if (directoryIdentity(lstatSync(root)) !== rootIdentity) fail('invocation workspace identity changed during inventory')
  return Object.freeze(records)
}

function workspaceBinding(lifecycle) {
  try {
    const pathnameRoot = lstatSync(lifecycle.root)
    const pathnameParent = lstatSync(lifecycle.parent)
    const openedRoot = fstatSync(lifecycle.rootDescriptor)
    const openedParent = fstatSync(lifecycle.parentDescriptor)
    return pathnameRoot.isDirectory() && !pathnameRoot.isSymbolicLink()
      && directoryIdentity(pathnameRoot) === lifecycle.rootIdentity
      && directoryIdentity(openedRoot) === lifecycle.rootIdentity
      && directoryIdentity(pathnameParent) === lifecycle.parentIdentity
      && directoryIdentity(openedParent) === lifecycle.parentIdentity
  } catch { return false }
}

// Cleanup protects cooperating invocations and accidental pathname replacement.
// It makes no claim against arbitrary same-UID interposition between validation
// and Node's pathname-based unlink/rmdir calls; mismatches preserve residue.
async function cleanupOwnedWorkspace(lifecycle) {
  let residue = false
  try {
    if (!workspaceBinding(lifecycle)) return workspaceResidue()
    const ordered = [...lifecycle.inventory].sort((left, right) => {
      const depth = value => value.relative.split(path.sep).length
      if (left.type !== right.type) return left.type === 'file' ? -1 : 1
      return depth(right) - depth(left)
    })
    for (const record of ordered) {
      if (!workspaceBinding(lifecycle)) return workspaceResidue()
      const target = path.join(lifecycle.root, record.relative)
      let current
      try { current = await lstat(target) } catch (error) {
        if (error.code === 'ENOENT') { residue = true; continue }
        return workspaceResidue()
      }
      const matches = record.type === 'file'
        ? current.isFile() && !current.isSymbolicLink() && current.nlink === 1 && statIdentity(current) === record.identity
        : current.isDirectory() && !current.isSymbolicLink() && directoryIdentity(current) === record.identity
      if (!matches) { residue = true; continue }
      try {
        if (record.type === 'file') await unlink(target)
        else await rmdir(target)
      } catch { residue = true }
    }
    if (!workspaceBinding(lifecycle)) return workspaceResidue()
    let remaining
    try { remaining = readdirSync(lifecycle.root) } catch { return workspaceResidue() }
    if (residue || remaining.length !== 0) return workspaceResidue()
    await rmdir(lifecycle.root)
    try { fsyncSync(lifecycle.parentDescriptor) } catch (error) {
      if (!['EINVAL', 'ENOTSUP'].includes(error.code)) return workspaceResidue()
    }
    try { lstatSync(lifecycle.root); return workspaceResidue() } catch (error) { if (error.code !== 'ENOENT') return workspaceResidue() }
    return workspaceClean()
  } finally {
    closeSync(lifecycle.rootDescriptor)
    closeSync(lifecycle.parentDescriptor)
  }
}

export async function createSyntheticOperatorBenefitReleaseFixture(repoRoot, options = {}) {
  const temporaryRoot = process.env.TMPDIR || tmpdir()
  const root = await mkdtemp(path.join(temporaryRoot, 'operator-benefit-release-')); await chmod(root, 0o700)
  const parent = path.dirname(root)
  const rootDescriptor = openSync(root, constants.O_RDONLY | constants.O_DIRECTORY | (constants.O_NOFOLLOW ?? 0))
  const parentDescriptor = openSync(parent, constants.O_RDONLY | constants.O_DIRECTORY | (constants.O_NOFOLLOW ?? 0))
  const rootIdentity = directoryIdentity(fstatSync(rootDescriptor))
  const parentIdentity = directoryIdentity(fstatSync(parentDescriptor))
  const budget = new CustodyBudget()
  let lifecycle
  try {
    const rootStat = await lstat(root)
    if (await realpath(root) !== path.resolve(root) || !rootStat.isDirectory() || rootStat.isSymbolicLink()
      || rootStat.uid !== process.getuid() || (rootStat.mode & 0o777) !== 0o700) fail('invocation workspace custody invalid')
    const python = await resolvePythonExecutable(process.env)
    await options.afterPythonPreflight?.(python)
    const authority = path.join(root, 'authority')
    await run(python, ['scripts/build-operator-importer-fixture.py', 'inputs', '--root', authority], repoRoot, root, options.processLimits)
    await chmod(authority, 0o700)
    await chmod(path.join(authority, 'retained'), 0o700)
    const { files: authorityFiles, args: authorityArgs } = await digestArgs(authority, root, budget)
    const parents = Object.fromEntries(['candidate', 'review', 'import'].map(name => [name, path.join(root, `${name}-parent`)]))
    for (const parent of Object.values(parents)) await mkdir(parent, { mode: 0o700 })
    const candidateDir = path.join(parents.candidate, 'candidate')
    await run(python, ['scripts/compile-operator-benefit-candidates.py', ...authorityArgs, '--output-parent', parents.candidate, '--output-leaf', 'candidate'], repoRoot, root, options.processLimits)
    const decisions = path.join(authority, 'decisions.jsonl')
    await run(python, ['scripts/build-operator-importer-fixture.py', 'decisions', '--root', authority, '--candidate', candidateDir, '--output', decisions], repoRoot, root, options.processLimits)
    const decisionSha256 = hash(readBounded(decisions, root, budget))
    const reviewDir = path.join(parents.review, 'receipt')
    const reviewArgs = ['--candidate-dir', candidateDir, ...authorityArgs, '--decisions', decisions, '--decisions-sha256', decisionSha256, '--producer-id', 'producer-alpha', '--reviewer-id', 'reviewer-beta', '--reviewed-at', '2026-11-25T00:00:00Z']
    await run(python, ['scripts/review-operator-benefit-candidates.py', ...reviewArgs, '--output-parent', parents.review, '--output-leaf', 'receipt'], repoRoot, root, options.processLimits)
    const importDir = path.join(parents.import, 'bundle')
    await run(python, ['scripts/build-operator-benefit-import.py', ...reviewArgs, '--receipt-dir', reviewDir, '--output-parent', parents.import, '--output-leaf', 'bundle'], repoRoot, root, options.processLimits)
    for (const directory of [authority, path.join(authority, 'retained'), ...Object.values(parents), candidateDir, reviewDir, importDir]) await chmod(directory, 0o700)

    const privateValues = path.join(authority, 'release-private-values.json')
    await writeFile(privateValues, `${canonical({
      retained_statement: privateFixtureValue('UHJpdmF0ZSByZXRhaW5lZCBleGFjdCBzb3VyY2Ugc3RhdGVtZW50IHNlbnRpbmVsLg=='),
      retained_quote: privateFixtureValue('UHJpdmF0ZSByZXRhaW5lZCBleGFjdCBzb3VyY2UgcXVvdGUgc2VudGluZWwu'),
      private_path: privateFixtureValue('L2hvbWUvcHJpdmF0ZS9vcGVyYXRvci1zb3VyY2UuanNvbg=='),
      business_number: privateFixtureValue('MTIzLTQ1LTY3ODkw'),
      representative_name: privateFixtureValue('7ZmN6ri464+Z'),
      opening_date: privateFixtureValue('MjAyNjAxMDI='),
      provenance_identifier: privateFixtureValue('cHJpdmF0ZS1wcm92ZW5hbmNlLW9wZXJhdG9yLTEy'),
    })}\n`, { mode: 0o600 })

    const importFiles = Object.fromEntries(IMPORT_FILES.map(name => [name, readBounded(path.join(importDir, name), root, budget)]))
    const batch = parseJson(importFiles['import-batch.json'], 'import batch')
    const items = parseJsonl(importFiles['reviewed-items.jsonl'], 'reviewed items')
    const publications = parseJsonl(importFiles['operator-publications.jsonl'], 'operator publications')
    const sources = parseJsonl(importFiles['operator-publication-sources.jsonl'], 'operator sources')
    const projection = buildProjection(publications[0], sources)
    const database = {
      batchId: BATCH_ID,
      importBatchSha256: hash(importFiles['import-batch.json']),
      reviewedItemsSha256: hash(importFiles['reviewed-items.jsonl']),
      operatorPublicationsSha256: hash(importFiles['operator-publications.jsonl']),
      operatorPublicationSourcesSha256: hash(importFiles['operator-publication-sources.jsonl']),
      persisted: {
        company: projection.detail.company,
        reviewedItems: items.map(item => ({ batch_id: BATCH_ID, reviewed_item_id: REVIEWED_ITEM_ID, ...item })),
        publications: publications.map(publication => ({ publication_id: PUBLICATION_ID, reviewed_item_id: REVIEWED_ITEM_ID, revision: 1, ...publication })),
        sources: sources.map(source => ({ publication_id: PUBLICATION_ID, ...source })),
      },
      revisions: [{ candidate_id: publications[0].candidate_id, reviewed_item_id: REVIEWED_ITEM_ID, publication_id: PUBLICATION_ID, revision: 1 }],
      readBack: { batch_id: BATCH_ID, company: projection.detail.company, publications: projection.detail.operator_publications },
    }
    const databaseFixture = path.join(root, 'database-readback.json')
    const projectionFixture = path.join(root, 'v3-projection.json')
    await writeFile(databaseFixture, `${canonical(database)}\n`, { mode: 0o600 })
    await writeFile(projectionFixture, `${canonical(projection)}\n`, { mode: 0o600 })
    const paths = Object.freeze({ authorityRoot: authority, privateValues, candidateDir, decisions, reviewDir, importDir, databaseFixture, projectionFixture })
    await options.beforePin?.(paths)

    const authorityBytes = Object.fromEntries(Object.entries(authorityFiles).map(([name, file]) => [name, readBounded(file, root, budget)]))
    authorityBytes.decisions = readBounded(decisions, root, budget)
    authorityBytes.privateValues = readBounded(privateValues, root, budget)
    const retainedManifest = JSON.parse(authorityBytes.manifest)
    for (const descriptor of retainedManifest.files) {
      authorityBytes[`retained/${descriptor.path}`] = readBounded(path.join(authority, 'retained', descriptor.path), root, budget)
    }
    const candidateFiles = Object.fromEntries(CANDIDATE_FILES.map(name => [name, readBounded(path.join(candidateDir, name), root, budget)]))
    const reviewFiles = Object.fromEntries(REVIEW_FILES.map(name => [name, readBounded(path.join(reviewDir, name), root, budget)]))
    const finalImportFiles = Object.fromEntries(IMPORT_FILES.map(name => [name, readBounded(path.join(importDir, name), root, budget)]))
    const generatedPins = { authority: rootPin(authorityBytes), candidate: rootPin(candidateFiles), review: rootPin(reviewFiles), import: rootPin(finalImportFiles), database: hash(readBounded(databaseFixture, root, budget)), projection: hash(readBounded(projectionFixture, root, budget)) }
    for (const [name, expected] of Object.entries(SYNTHETIC_AUTHORITY_PINS)) if (generatedPins[name] !== expected) fail(`${name} immutable authority pin mismatch`)
    const chain = Object.freeze({ artifactAuthority: 'private-runtime-bound' })
    lifecycle = Object.freeze({ root, parent, rootDescriptor, parentDescriptor, rootIdentity, parentIdentity, inventory: snapshotOwnedWorkspace(root, rootIdentity) })
    runtimeAuthority.set(chain, Object.freeze({ repoRoot: path.resolve(repoRoot), workspace: root, python, paths, authorityArgs, reviewArgs, budget, lifecycle }))
    let closed = false
    return { root, chain, paths, close: async () => {
      if (closed) return workspaceResidue()
      closed = true
      return cleanupOwnedWorkspace(lifecycle)
    }, abandon: () => {
      if (closed) return workspaceResidue()
      closed = true
      closeSync(rootDescriptor); closeSync(parentDescriptor)
      return workspaceResidue()
    } }
  } catch (error) {
    if (error?.cleanupSafe === false) {
      closeSync(rootDescriptor); closeSync(parentDescriptor)
      throw error
    }
    let cleanupInvoked = false
    try {
      lifecycle = Object.freeze({ root, parent, rootDescriptor, parentDescriptor, rootIdentity, parentIdentity, inventory: snapshotOwnedWorkspace(root, rootIdentity) })
      cleanupInvoked = true
      const cleanup = await cleanupOwnedWorkspace(lifecycle)
      if (cleanup.status !== 'clean') fail('cleanup residue after failed orchestration')
    } catch (cleanupError) {
      if (!cleanupInvoked) { closeSync(rootDescriptor); closeSync(parentDescriptor) }
      if (cleanupError?.code === 'OPERATOR_RELEASE_CLEANUP_RESIDUE') throw cleanupError
      const residue = new Error('operator release cleanup residue after failed orchestration')
      residue.code = 'OPERATOR_RELEASE_CLEANUP_RESIDUE'
      throw residue
    }
    throw error
  }
}

function loadAuthority(chain) {
  const authority = runtimeAuthority.get(chain)
  if (!authority) fail('immutable runtime authority is unavailable')
  const { paths, workspace, budget } = authority
  const pins = SYNTHETIC_AUTHORITY_PINS
  const authorityFiles = {
    manifest: readBounded(path.join(paths.authorityRoot, 'retained/retained-manifest.json'), workspace, budget),
    leads: readBounded(path.join(paths.authorityRoot, 'public-leads.jsonl'), workspace, budget),
    companies: readBounded(path.join(paths.authorityRoot, 'company-index.json'), workspace, budget),
    registry: readBounded(path.join(paths.authorityRoot, 'source-registry.jsonl'), workspace, budget),
    decisions: readBounded(paths.decisions, workspace, budget),
    privateValues: readBounded(paths.privateValues, workspace, budget),
  }
  const retainedManifest = parseJson(authorityFiles.manifest, 'retained manifest')
  if (!Array.isArray(retainedManifest.files) || retainedManifest.files.length < 1) fail('retained authority inventory mismatch')
  const retainedNames = retainedManifest.files.map(row => row?.path)
  if (retainedNames.some(name => typeof name !== 'string' || name.includes('/') || name === '.' || name === '..')) fail('retained authority path inventory mismatch')
  same(readdirSync(path.join(paths.authorityRoot, 'retained')).sort(), [...retainedNames, 'retained-manifest.json'].sort(), 'retained authority exact inventory')
  for (const descriptor of retainedManifest.files) {
    const bytes = readBounded(path.join(paths.authorityRoot, 'retained', descriptor.path), workspace, budget)
    if (bytes.length !== descriptor.size || hash(bytes) !== descriptor.sha256) fail('retained authority descriptor binding mismatch')
    authorityFiles[`retained/${descriptor.path}`] = bytes
  }
  assertRootPin(authorityFiles, pins.authority, 'private input')
  const candidateFiles = readDirectory(paths.candidateDir, CANDIDATE_FILES, workspace, budget); assertRootPin(candidateFiles, pins.candidate, 'candidate')
  const reviewFiles = readDirectory(paths.reviewDir, REVIEW_FILES, workspace, budget); assertRootPin(reviewFiles, pins.review, 'review receipt')
  const importFiles = readDirectory(paths.importDir, IMPORT_FILES, workspace, budget); assertRootPin(importFiles, pins.import, 'import')
  const databaseBytes = readBounded(paths.databaseFixture, workspace, budget); if (hash(databaseBytes) !== pins.database) fail('database read-back immutable authority pin mismatch')
  const projectionBytes = readBounded(paths.projectionFixture, workspace, budget); if (hash(projectionBytes) !== pins.projection) fail('projection fixture immutable authority pin mismatch')
  return { authority, authorityFiles, candidateFiles, reviewFiles, importFiles, databaseBytes, projectionBytes }
}

function validateSchemas(loaded) {
  const candidate = parseJson(loaded.candidateFiles['candidate.json'], 'candidate manifest')
  exactKeys(candidate, ['artifacts', 'compiler_contract_sha256', 'compiler_contract_version', 'counts', 'input_authority_digests', 'retained_inventory_sha256', 'schema_version', 'status'], 'candidate manifest')
  exactKeys(candidate.counts, ['exclusions', 'input_records', 'publication_sources', 'publications', 'registry_sources'], 'candidate counts')
  exactKeys(candidate.input_authority_digests, ['company_index_sha256', 'public_leads_sha256', 'retained_manifest_sha256', 'source_registry_sha256'], 'candidate authority digests')
  if (!Array.isArray(candidate.artifacts)) fail('candidate artifact descriptors schema or inventory mismatch')
  for (const row of candidate.artifacts) exactKeys(row, ['byte_count', 'filename', 'row_count', 'sha256'], 'candidate artifact descriptor')
  const candidatePublications = parseJsonl(loaded.candidateFiles['operator-publications.jsonl'], 'candidate publications')
  const candidateBindings = parseJsonl(loaded.candidateFiles['operator-publication-sources.jsonl'], 'candidate bindings')
  const registry = parseJsonl(loaded.candidateFiles['source-registry.jsonl'], 'candidate registry')
  for (const row of candidatePublications) exactKeys(row, CANDIDATE_PUBLICATION_KEYS, 'candidate publication')
  for (const row of candidateBindings) exactKeys(row, CANDIDATE_BINDING_KEYS, 'candidate source binding')
  for (const row of registry) exactKeys(row, REGISTRY_KEYS, 'candidate registry row')

  const receipt = parseJson(loaded.reviewFiles['reviewer-receipt.json'], 'reviewer receipt')
  exactKeys(receipt, ['approved_ids', 'candidate_artifacts', 'candidate_compiler_contract_sha256', 'candidate_compiler_contract_version', 'candidate_inventory_sha256', 'candidate_manifest_sha256', 'candidate_schema_version', 'counts', 'decision_digests', 'decision_input_sha256', 'input_authority_digests', 'producer_id', 'rejected_ids', 'reviewed_at', 'reviewer_contract_sha256', 'reviewer_contract_version', 'reviewer_id', 'schema_version'], 'reviewer receipt')
  exactKeys(receipt.counts, ['approved', 'candidates', 'rejected'], 'reviewer receipt counts')
  const decisions = parseJsonl(loaded.reviewFiles['reviewed-decisions.jsonl'], 'reviewed decisions')
  for (const row of decisions) exactKeys(row, DECISION_KEYS, 'review decision')

  const batch = parseJson(loaded.importFiles['import-batch.json'], 'import batch')
  exactKeys(batch, ['approved_ids', 'candidate_inventory_sha256', 'candidate_manifest_sha256', 'counts', 'decision_bindings', 'decision_input_sha256', 'import_contract_sha256', 'import_contract_version', 'producer_id', 'rejected_decisions', 'review_inventory_sha256', 'reviewed_at', 'reviewer_id', 'reviewer_receipt_sha256', 'schema_version', 'source_registry_input_sha256'], 'import batch')
  exactKeys(batch.counts, ['approved', 'publications', 'rejected', 'sources'], 'import batch counts')
  for (const row of batch.decision_bindings ?? []) exactKeys(row, ['candidate_id', 'decision', 'decision_digest', 'reviewed_candidate_digest', 'source_binding_digest'], 'import decision binding')
  const items = parseJsonl(loaded.importFiles['reviewed-items.jsonl'], 'import reviewed items')
  const publications = parseJsonl(loaded.importFiles['operator-publications.jsonl'], 'import publications')
  const sources = parseJsonl(loaded.importFiles['operator-publication-sources.jsonl'], 'import sources')
  for (const row of items) exactKeys(row, ITEM_KEYS, 'import reviewed item')
  for (const row of publications) exactKeys(row, PUBLICATION_KEYS, 'import publication')
  for (const row of sources) exactKeys(row, SOURCE_KEYS, 'import source')
  return { candidate, candidatePublications, candidateBindings, registry, receipt, decisions, batch, items, publications, sources }
}

function verifyExactInventories(data) {
  const candidates = uniqueIndex(data.candidatePublications, 'candidate_id', 'candidate')
  const decisions = uniqueIndex(data.decisions, 'candidate_id', 'decision')
  const bindings = data.candidateBindings.map(row => `${row.candidate_id}\0${row.source_id}`)
  if (new Set(bindings).size !== bindings.length) fail('candidate source binding inventory has duplicates')
  uniqueIndex(data.registry, 'source_binding_id', 'registry')
  same([...decisions.keys()].sort(), [...candidates.keys()].sort(), 'candidate to decision exact inventory')
  const approved = data.decisions.filter(row => row.decision === 'approved').map(row => row.candidate_id).sort()
  const rejected = data.decisions.filter(row => row.decision === 'rejected').map(row => row.candidate_id).sort()
  if (approved.length + rejected.length !== data.decisions.length) fail('decision value inventory mismatch')
  same(data.receipt.approved_ids.slice().sort(), approved, 'receipt approved inventory')
  same(data.receipt.rejected_ids.slice().sort(), rejected, 'receipt rejected inventory')
  same(data.receipt.counts, { approved: approved.length, candidates: candidates.size, rejected: rejected.length }, 'receipt counts')
  same(data.batch.approved_ids.slice().sort(), approved, 'import approved inventory')
  same(data.batch.rejected_decisions.map(row => row.candidate_id).sort(), rejected, 'import rejected inventory')
  same(data.batch.decision_bindings.map(row => row.candidate_id).sort(), [...candidates.keys()].sort(), 'import decision inventory')
  const items = uniqueIndex(data.items, 'candidate_id', 'approved import item')
  const publications = uniqueIndex(data.publications, 'candidate_id', 'import publication')
  same([...items.keys()].sort(), approved, 'approved reviewed item inventory')
  same([...publications.keys()].sort(), approved, 'approved publication inventory')
  for (const source of data.sources) if (!publications.has(source.candidate_id)) fail('import source has an orphan publication')
  const sourceIdentities = data.sources.map(row => `${row.candidate_id}\0${row.source_id}`)
  if (new Set(sourceIdentities).size !== sourceIdentities.length) fail('import source inventory has duplicates')
  same(data.batch.counts, { approved: items.size, publications: publications.size, rejected: rejected.length, sources: data.sources.length }, 'import counts')
  if (data.candidate.counts.publications !== candidates.size || data.candidate.counts.publication_sources !== data.candidateBindings.length || data.candidate.counts.registry_sources !== data.registry.length) fail('candidate manifest count contradiction')
  return { candidates, decisions, items, publications }
}

function verifyLineage(data, loaded, indexes) {
  if (hash(loaded.reviewFiles['reviewer-receipt.json']) !== data.batch.reviewer_receipt_sha256) fail('receipt document byte binding mismatch')
  if (hash(loaded.authorityFiles.decisions) !== data.receipt.decision_input_sha256 || data.receipt.decision_input_sha256 !== data.batch.decision_input_sha256) fail('decision input byte binding mismatch')
  const descriptors = data.receipt.candidate_artifacts
  const inventory = domainDigest('operator-benefit-inventory-v1', descriptors)
  if (inventory !== data.receipt.candidate_inventory_sha256 || inventory !== data.batch.candidate_inventory_sha256) fail('candidate inventory digest binding mismatch')
  for (const candidate of data.candidatePublications) {
    const registry = new Map(data.registry.map(row => [row.source_binding_id, row]))
    const linked = data.candidateBindings.filter(row => row.candidate_id === candidate.candidate_id).map(row => registry.get(row.source_id))
    if (linked.some(row => !row)) fail('candidate source binding references unknown registry source')
    linked.sort((a, b) => Buffer.compare(Buffer.from(a.source_binding_id), Buffer.from(b.source_binding_id)))
    const sourceBindingDigest = domainDigest('operator-benefit-source-binding-v1', { source_registry_input_sha256: data.candidate.input_authority_digests.source_registry_sha256, sources: linked.map(row => ({ source_id: row.source_binding_id, record_digest: row.record_digest })) })
    const sourceRows = linked.map(row => ({ candidate_id: candidate.candidate_id, source_id: row.source_binding_id }))
    const reviewedCandidateDigest = domainDigest('operator-benefit-reviewed-candidate-v1', { publication: candidate, source_rows: sourceRows, authority: { source_eligibility: candidate.source_eligibility, currentness: candidate.currentness, limitation_codes: candidate.limitation_codes } })
    const decision = indexes.decisions.get(candidate.candidate_id)
    if (decision.source_binding_digest !== sourceBindingDigest || decision.reviewed_candidate_digest !== reviewedCandidateDigest) fail('candidate to receipt digest binding mismatch')
    for (const row of [...data.items, ...data.publications, ...data.sources].filter(row => row.candidate_id === candidate.candidate_id)) {
      if (row.source_binding_digest !== sourceBindingDigest || row.reviewed_candidate_digest !== reviewedCandidateDigest) fail('receipt to import lineage binding mismatch')
    }
  }
}

function verifyDatabase(data, loaded) {
  const database = parseJson(loaded.databaseBytes, 'database fixture')
  exactKeys(database, ['batchId', 'importBatchSha256', 'operatorPublicationSourcesSha256', 'operatorPublicationsSha256', 'persisted', 'readBack', 'reviewedItemsSha256', 'revisions'], 'database fixture')
  exactKeys(database.persisted, ['company', 'publications', 'reviewedItems', 'sources'], 'database persisted inventory')
  exactKeys(database.readBack, ['batch_id', 'company', 'publications'], 'database read-back')
  if (database.batchId !== BATCH_ID || database.readBack.batch_id !== BATCH_ID) fail('database batch identity mismatch')
  same(database.readBack.company, database.persisted.company, 'database persisted company to public read-back field parity')
  const expectedDigests = { importBatchSha256: hash(loaded.importFiles['import-batch.json']), reviewedItemsSha256: hash(loaded.importFiles['reviewed-items.jsonl']), operatorPublicationsSha256: hash(loaded.importFiles['operator-publications.jsonl']), operatorPublicationSourcesSha256: hash(loaded.importFiles['operator-publication-sources.jsonl']) }
  for (const [key, value] of Object.entries(expectedDigests)) if (database[key] !== value) fail('import to database declared digest mismatch')
  if (database.revisions.length !== data.publications.length || database.persisted.reviewedItems.length !== data.items.length || database.persisted.publications.length !== data.publications.length || database.persisted.sources.length !== data.sources.length) fail('database cardinality mismatch')
  const dbItems = uniqueIndex(database.persisted.reviewedItems, 'reviewed_item_id', 'database reviewed item')
  const itemByCandidate = uniqueIndex(database.persisted.reviewedItems, 'candidate_id', 'database reviewed item candidate')
  const dbPublications = uniqueIndex(database.persisted.publications, 'publication_id', 'database publication')
  const revisions = uniqueIndex(database.revisions, 'publication_id', 'database revision')
  for (const row of database.revisions) exactKeys(row, ['candidate_id', 'publication_id', 'reviewed_item_id', 'revision'], 'database revision')
  for (const imported of data.items) {
    const persisted = itemByCandidate.get(imported.candidate_id)
    if (!persisted || persisted.batch_id !== BATCH_ID) fail('database reviewed item ownership mismatch')
    const { reviewed_item_id: _id, batch_id: _batch, ...actual } = persisted
    same(actual, imported, 'import reviewed item to database field parity')
  }
  for (const imported of data.publications) {
    const revision = [...revisions.values()].find(row => row.candidate_id === imported.candidate_id)
    if (!revision || !dbItems.has(revision.reviewed_item_id)) fail('database publication reviewed_item_id reference mismatch')
    const persisted = dbPublications.get(revision.publication_id)
    if (!persisted || persisted.reviewed_item_id !== revision.reviewed_item_id || persisted.revision !== revision.revision) fail('database publication relational ownership mismatch')
    const { publication_id: _publication, reviewed_item_id: _item, revision: _revision, ...actual } = persisted
    same(actual, imported, 'import publication to database field parity')
  }
  const importedSources = new Map(data.sources.map(row => [`${row.candidate_id}\0${row.source_id}`, row]))
  const persistedSources = new Map()
  for (const row of database.persisted.sources) {
    const publication = dbPublications.get(row.publication_id)
    if (!publication) fail('database source has orphan publication')
    const key = `${publication.candidate_id}\0${row.source_id}`
    if (persistedSources.has(key)) fail('database source uniqueness mismatch')
    const { publication_id: _publication, ...actual } = row; persistedSources.set(key, actual)
  }
  same([...persistedSources.keys()].sort(), [...importedSources.keys()].sort(), 'database source inventory')
  for (const [key, imported] of importedSources) same(persistedSources.get(key), imported, 'import source to database field parity')
  for (const publication of database.readBack.publications) {
    exactKeys(publication, READBACK_PUBLICATION_KEYS, 'database public publication')
    for (const source of publication.sources) exactKeys(source, READBACK_SOURCE_KEYS, 'database public source')
    const persisted = dbPublications.get(publication.publication_id)
    if (!persisted) fail('database read-back publication is orphaned')
    const expected = buildProjection(persisted, database.persisted.sources.filter(row => row.publication_id === publication.publication_id)).detail.operator_publications[0]
    same(publication, expected, 'database persisted row to public read-back field parity')
  }
  same(database.readBack.publications.map(row => row.publication_id).sort(), [...dbPublications.keys()].sort(), 'database read-back publication inventory')
  return database
}

function collectPrivateDenyset(loaded, data) {
  const denied = new Set([data.receipt.producer_id, data.receipt.reviewer_id])
  const visit = (value, key = '') => {
    if (Array.isArray(value)) { for (const item of value) visit(item, key); return }
    if (value && typeof value === 'object') { for (const [childKey, child] of Object.entries(value)) visit(child, childKey); return }
    if (typeof value !== 'string') return
    if (/(?:statement|quote|body|private|origin|path|representative|opening|reviewer|producer)/iu.test(key) || SHA256.test(value) || /^file:/iu.test(value) || path.isAbsolute(value)) denied.add(value)
  }
  for (const bytes of Object.values(loaded.authorityFiles)) {
    const text = bytes.toString('utf8')
    for (const line of text.trim().split('\n')) { try { visit(JSON.parse(line)) } catch { /* manifest can be ordinary JSON already covered per line */ } }
  }
  return denied
}
function scanPublicStrings(value, denied, allowedByKey, key = '') {
  if (Array.isArray(value)) { for (const item of value) scanPublicStrings(item, denied, allowedByKey, key); return }
  if (value && typeof value === 'object') { for (const [childKey, child] of Object.entries(value)) { if (/(?:private|statement|quote|body|path|reviewer|producer|digest|credential|secret)/iu.test(childKey)) fail('public projection contains a forbidden field'); scanPublicStrings(child, denied, allowedByKey, childKey) } return }
  if (typeof value !== 'string') return
  const urlField = key === 'url'
  let parsed
  if (urlField) { try { parsed = new URL(value) } catch { fail('public projection URL is invalid') } }
  const containsDenied = [...denied].some(secret => secret.length > 0 && value.includes(secret) && !(value === secret && allowedByKey.get(key)?.has(secret) === true))
  const embeddedUrls = value.match(/https?:\/\/[^\s<>"'()[\]{}]+/giu) ?? []
  const unsafeEmbeddedUrl = embeddedUrls.some(raw => {
    const candidate = raw.replace(/[.,;:!?]+$/u, '')
    try {
      const url = new URL(candidate)
      return url.protocol !== 'https:' || Boolean(url.username) || Boolean(url.password)
        || /(?:^|[?&])(?:x-amz-signature|x-goog-signature|signature|token|credential)=/iu.test(url.search)
    } catch { return true }
  })
  if (containsDenied
    || /(?:^|[^0-9])\d{3}-\d{2}-\d{5}(?:$|[^0-9])/u.test(value)
    || /(?:^|[^a-z])file:\/{1,2}/iu.test(value)
    || /(?:^|[\s"'([{=])\/(?!\/)[^/\s"'<>]+(?:\/[^/\s"'<>]+)*/u.test(value)
    || /(?:^|[\s"'([{=])[a-z]:\\[^\\\s"'<>]+(?:\\[^\\\s"'<>]+)*/iu.test(value)
    || /(?:^|[^a-f0-9])[a-f0-9]{64}(?:$|[^a-f0-9])/iu.test(value)
    || (urlField && (parsed.protocol !== 'https:' || parsed.username || parsed.password || /(?:x-amz-signature|x-goog-signature|signature|token|credential)=/iu.test(parsed.search)))
    || unsafeEmbeddedUrl) fail('public projection contains a private string value')
}

function decodedCompanyFromDatabase(company) {
  return {
    companyId: company.company_id,
    displayName: company.display_name,
    identityLabel: company.identity_label,
    industry: company.industry,
    sizeLabel: company.size_label,
    region: company.region,
    summary: company.summary,
  }
}

// The synthetic database fixture intentionally contains no legacy publication or
// community-claim tables, and pagination is transport state rather than persisted
// company authority. Pin those decoded-domain values to the canonical fixture;
// every operator field below is instead derived from persisted/read-back DB rows.
const CANONICAL_DECODED_FIXTURE_AUTHORITY = Object.freeze({
  legacyBenefitCount: 0,
  legacyOfficialCount: 0,
  legacyCommunityCount: 0,
  legacyCategories: Object.freeze([]),
  legacyPublications: Object.freeze([]),
  communityClaims: Object.freeze([]),
  hasMore: false,
  nextCursor: null,
})

export function reconcileDecodedBenefitProjections(database, decodedSearch, decodedDetail) {
  const company = decodedCompanyFromDatabase(database.persisted.company)
  const publications = database.readBack.publications
  const publicBenefitCategories = [...new Set(publications.map(row => row.category_id))]
    .sort((left, right) => Buffer.compare(Buffer.from(left), Buffer.from(right)))
  const expectedSearch = {
    items: [{
      ...company,
      benefitCount: CANONICAL_DECODED_FIXTURE_AUTHORITY.legacyBenefitCount,
      officialCount: CANONICAL_DECODED_FIXTURE_AUTHORITY.legacyOfficialCount,
      communityCount: CANONICAL_DECODED_FIXTURE_AUTHORITY.legacyCommunityCount,
      categories: [...CANONICAL_DECODED_FIXTURE_AUTHORITY.legacyCategories],
      officialSourceReviewedCount: publications.filter(row => row.authority === 'official_source_reviewed').length,
      operatorReviewedCount: publications.filter(row => row.authority === 'operator_reviewed').length,
      totalPublicBenefitCount: publications.length,
      publicBenefitCategories,
    }],
    hasMore: CANONICAL_DECODED_FIXTURE_AUTHORITY.hasMore,
    nextCursor: CANONICAL_DECODED_FIXTURE_AUTHORITY.nextCursor,
    total: new Set([company.companyId]).size,
  }
  const expectedOperatorPublications = publications.map(publication => ({
    publicationId: publication.publication_id,
    categoryId: publication.category_id,
    title: publication.title,
    description: publication.description,
    eligibilityText: publication.eligibility_text,
    conditionText: publication.condition_text,
    authority: publication.authority,
    revision: publication.revision,
    observedAt: publication.observed_at,
    reviewedAt: publication.reviewed_at,
    limitationCodes: publication.limitation_codes,
    sources: publication.sources.map(source => ({
      sourceId: source.source_id,
      sourceKind: source.source_kind,
      title: source.title,
      url: source.url,
      observedAt: source.observed_at,
      checkedAt: source.checked_at,
    })),
  }))
  const expectedDetail = {
    company,
    publications: [...CANONICAL_DECODED_FIXTURE_AUTHORITY.legacyPublications],
    claims: [...CANONICAL_DECODED_FIXTURE_AUTHORITY.communityClaims],
    operatorPublications: expectedOperatorPublications,
  }
  // BenefitCompanyDetailV3 has no currentness member. Its persisted currentness
  // remains import/DB parity checked; the public decoded contract exposes the
  // corresponding limitationCodes without inventing an extra domain property.
  same(decodedSearch, expectedSearch, 'decoded search domain to database')
  same(decodedDetail, expectedDetail, 'decoded detail domain to database')
}

function verifySearchProjection(database, projections) {
  same(projections.detail.company, database.persisted.company, 'database company row to detail projection')
  const publications = database.readBack.publications
  const categories = [...new Set(publications.map(row => row.category_id))].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)))
  const expectedItem = {
    ...database.persisted.company,
    benefit_count: 0,
    official_count: 0,
    community_count: 0,
    categories: [],
    official_source_reviewed_count: publications.filter(row => row.authority === 'official_source_reviewed').length,
    operator_reviewed_count: publications.filter(row => row.authority === 'operator_reviewed').length,
    total_public_benefit_count: publications.length,
    public_benefit_categories: categories,
  }
  same(projections.search, { items: [expectedItem], has_more: false, next_cursor: null, total: 1 }, 'database read-back to search projection')
}

async function verifyLoadedOperatorBenefitRelease(loaded) {
  const data = validateSchemas(loaded)
  const projections = parseJson(loaded.projectionBytes, 'v3 projection fixture')
  const denied = collectPrivateDenyset(loaded, data)
  const allowedByKey = new Map(['title', 'description', 'eligibility_text', 'condition_text'].map(key => [
    key,
    new Set(data.candidatePublications.map(row => row[key]).filter(value => typeof value === 'string')),
  ]))
  scanPublicStrings(projections, denied, allowedByKey)
  const indexes = verifyExactInventories(data)
  // Re-run the production Task 4/5 validators over the same descriptor-bound artifacts.
  await run(loaded.authority.python, ['scripts/review-operator-benefit-candidates.py', ...loaded.authority.reviewArgs, '--dry-run'], loaded.authority.repoRoot, loaded.authority.workspace)
  await run(loaded.authority.python, ['scripts/build-operator-benefit-import.py', ...loaded.authority.reviewArgs, '--receipt-dir', loaded.authority.paths.reviewDir, '--dry-run'], loaded.authority.repoRoot, loaded.authority.workspace)
  verifyLineage(data, loaded, indexes)
  const database = verifyDatabase(data, loaded)
  scanPublicStrings(database.readBack, denied, allowedByKey)
  let decodedSearch
  let decodedDetail
  try {
    decodedSearch = decodeBenefitDirectoryPageV3(projections.search, { pageSize: 20 })
    decodedDetail = decodeBenefitCompanyDetailV3(projections.detail, projections.detail.company.company_id)
  } catch { fail('actual v3 public projection decoder rejected synthetic read-back') }
  same(database.readBack.publications, projections.detail.operator_publications, 'database read-back to public projection')
  verifySearchProjection(database, projections)
  reconcileDecodedBenefitProjections(database, decodedSearch, decodedDetail)
  const counts = { candidates: data.candidatePublications.length, decisions: data.decisions.length, approved: data.items.length, rejected: data.decisions.filter(row => row.decision === 'rejected').length, publications: data.publications.length, sources: data.sources.length, revisions: database.revisions.length }
  if (Object.values(counts).some(count => !Number.isSafeInteger(count) || count < 1)) fail('recomputed counts must be positive')
  return { counts, browserProjectionDecoder: 'actual-v3-search-and-detail-decoders', candidateInventorySha256: requireSha(data.receipt.candidate_inventory_sha256, 'candidate inventory'), reviewerReceiptSha256: requireSha(data.batch.reviewer_receipt_sha256, 'reviewer receipt'), importBatchSha256: requireSha(database.importBatchSha256, 'import batch'), databaseRevisionIds: database.revisions.map(row => row.publication_id) }
}

export async function verifyOperatorBenefitRelease(chain) {
  return verifyLoadedOperatorBenefitRelease(loadAuthority(chain))
}

// Test-only boundary injection occurs only after immutable pins and custody have
// succeeded. Production orchestration has no mutation, skip, or repin option.
export async function verifyOperatorBenefitReleaseBoundaryForTest(chain, mutate) {
  if (process.env.NODE_ENV !== 'test' || typeof mutate !== 'function') fail('test boundary injection is unavailable')
  const pinned = loadAuthority(chain)
  const loaded = {
    ...pinned,
    authorityFiles: Object.fromEntries(Object.entries(pinned.authorityFiles).map(([name, bytes]) => [name, Buffer.from(bytes)])),
    candidateFiles: Object.fromEntries(Object.entries(pinned.candidateFiles).map(([name, bytes]) => [name, Buffer.from(bytes)])),
    reviewFiles: Object.fromEntries(Object.entries(pinned.reviewFiles).map(([name, bytes]) => [name, Buffer.from(bytes)])),
    importFiles: Object.fromEntries(Object.entries(pinned.importFiles).map(([name, bytes]) => [name, Buffer.from(bytes)])),
    databaseBytes: Buffer.from(pinned.databaseBytes),
    projectionBytes: Buffer.from(pinned.projectionBytes),
  }
  await mutate(loaded)
  return verifyLoadedOperatorBenefitRelease(loaded)
}

export async function verifyOperatorBenefitReleaseRepository(repoRoot, options = {}) {
  if(!options.v3ReleaseDescriptorPath||!options.v3ReleaseDescriptorSha256||!options.head)throw Error('v3 release descriptor required')
  const v3Evidence=await verifyOperatorBenefitV3ReleaseDescriptor({descriptorPath:options.v3ReleaseDescriptorPath,descriptorSha256:options.v3ReleaseDescriptorSha256,repoRoot:path.resolve(repoRoot),head:options.head})
  const fixture = await createSyntheticOperatorBenefitReleaseFixture(path.resolve(repoRoot))
  let result
  let primary
  try { result = await verifyOperatorBenefitRelease(fixture.chain) } catch (error) { primary = error }
  if (primary?.cleanupSafe === false) {
    fixture.abandon()
    throw primary
  }
  const cleanup = await fixture.close()
  if (cleanup.status !== 'clean') {
    const error = new Error('operator release cleanup residue')
    error.code = 'OPERATOR_RELEASE_CLEANUP_RESIDUE'
    throw error
  }
  if (primary) throw primary
  return {...result,realV3Verification:v3Evidence,syntheticConstituent:{...result,kind:'synthetic-constituent'}}
}
async function main() {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const descriptor=process.env.OPERATOR_BENEFIT_V3_RELEASE_DESCRIPTOR_PATH
  const descriptorSha256=process.env.OPERATOR_BENEFIT_V3_RELEASE_DESCRIPTOR_SHA256
  if(!descriptor||!path.isAbsolute(descriptor)||!SHA256.test(descriptorSha256??''))throw Error('v3 release descriptor required')
  const git=await runBoundedProcess({executable:'/usr/bin/git',args:['rev-parse','HEAD'],cwd:repoRoot,env:{PATH:'/usr/bin:/bin',LANG:'C',LC_ALL:'C'},stdin:'ignore',timeoutMs:5000,termGraceMs:500,pipeDrainMs:250,stdoutLimitBytes:128,stderrLimitBytes:4096,combinedLimitBytes:4224,diagnosticBytes:1024,label:'release revision'})
  const head=git.stdout.trim()
  const result = await verifyOperatorBenefitReleaseRepository(repoRoot,{v3ReleaseDescriptorPath:descriptor,v3ReleaseDescriptorSha256:descriptorSha256,head})
  console.log(`Real v3 artifacts verified at ${result.realV3Verification.head}: ${result.realV3Verification.selectedCount} selected, ${result.realV3Verification.adjudicatedCount} adjudicated, ${result.realV3Verification.revisionCount} revisions. Synthetic constituent separately verified: ${result.counts.candidates} candidates.`)
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error.message); process.exitCode = 1 })
