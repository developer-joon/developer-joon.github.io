#!/usr/bin/env node

import { createHash, randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { accessSync, closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs'
import { chmod, mkdtemp, open, readFile, readdir, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { validateOperatorBenefitV3ReleaseDescriptorShape, verifyOperatorBenefitV3ReleaseDescriptor } from './operator-benefit-v3-release-descriptor.mjs'
import { bindReproducibleSite } from './data-atlas-build-provenance.mjs'
import { LOW_END_MOBILE_PROFILE, PERFORMANCE_BUDGETS, siteSnapshotForRelease } from './verify-data-atlas-performance.mjs'
import { resolveRepositoryHead } from './resolve-repository-head.mjs'

const MODES = new Set(['local', 'development', 'production-readiness'])
const SHA256 = /^[a-f0-9]{64}$/
const RUNNER_OUTPUT_LIMIT = 16 * 1024
const READINESS_INPUT_LIMIT = 64 * 1024
const HOSTED_BODY_LIMIT = 64 * 1024
const MANIFEST_INPUT_LIMIT = 1024 * 1024
const readinessInputBindings = new WeakMap()
const DATABASE_TEST_STEPS = new Set([
  'test-benefit-title-upgrade',
  'test-benefit-seed-importer',
  'test-opendart-benefit-importer',
  'test-operator-benefit-importer',
  'test-storage-upgrade',
  'test-public-listing-upgrade',
  'test-community-snapshot-upgrade',
  'test-public-attachment-integration',
  'test-database',
])
const MANDATORY_DATABASE_TEST_STEPS = new Set([
  'test-benefit-title-upgrade',
  'test-benefit-seed-importer',
  'test-opendart-benefit-importer',
  'test-operator-benefit-importer',
  'test-database',
])
const ORDERED_TRANSCRIPT_DATABASE_STEPS = new Set([
  'test-benefit-title-upgrade',
  'test-benefit-seed-importer',
  'test-opendart-benefit-importer',
  'test-operator-benefit-importer',
])
const CHILD_ENV_ALLOWLIST = Object.freeze([
  'PATH', 'HOME', 'USER', 'LOGNAME',
  'TMPDIR', 'TMP', 'TEMP',
  'LANG', 'LANGUAGE', 'LC_ALL', 'LC_CTYPE', 'TZ', 'TERM', 'CI',
  'XDG_RUNTIME_DIR', 'XDG_CONFIG_HOME',
  'DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH',
])
const SOURCE_CUSTODY_ENV = Object.freeze([
  'DATA_ATLAS_REVIEW_ROOTS_JSON',
  'DATA_ATLAS_REVIEW_ROOT',
])
const SOURCE_CUSTODY_ENV_LIMIT = 64 * 1024
const HOSTED_LOCAL_ENV = [
  'SUPABASE_URL',
  'SUPABASE_PUBLISHABLE_KEY',
  'VITE_SUPABASE_URL',
  'VITE_SUPABASE_PUBLISHABLE_KEY',
  'DEVELOPMENT_SUPABASE_URL',
  'PRODUCTION_SUPABASE_URL',
  'DEVELOPMENT_PROJECT_FINGERPRINT',
  'PRODUCTION_PROJECT_FINGERPRINT',
]
const PRIVILEGED_ENV = new Set([
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_SERVICE_KEY',
  'SUPABASE_DB_PASSWORD',
  'SUPABASE_ACCESS_TOKEN',
])

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child)
    Object.freeze(value)
  }
  return value
}

export function buildChildEnvironment(parentEnvironment = {}, stepEnvironment = {}, stepName) {
  const child = {}
  for (const name of CHILD_ENV_ALLOWLIST) {
    if (typeof parentEnvironment[name] === 'string') child[name] = parentEnvironment[name]
  }
  for (const name of Object.keys(stepEnvironment)) {
    if (name !== 'BENEFITS_CHROMIUM') throw new Error(`step environment override is forbidden: ${name}`)
  }
  if (Object.hasOwn(stepEnvironment, 'BENEFITS_CHROMIUM')) {
    if (stepName !== 'test-benefits-browser') {
      throw new Error('BENEFITS_CHROMIUM step environment is allowed only for test-benefits-browser')
    }
    const browser = stepEnvironment.BENEFITS_CHROMIUM
    if (typeof browser !== 'string' || !path.isAbsolute(browser)) {
      throw new Error('BENEFITS_CHROMIUM step environment must be an absolute path')
    }
    child.BENEFITS_CHROMIUM = browser
  }
  if (stepName === 'verify-data-atlas-source-decisions') {
    const supplied = SOURCE_CUSTODY_ENV.filter(name => Object.hasOwn(parentEnvironment, name))
    if (supplied.length !== 1) {
      throw new Error('source custody environment requires exactly one DATA_ATLAS_REVIEW_ROOTS_JSON or DATA_ATLAS_REVIEW_ROOT variable')
    }
    const name = supplied[0]
    const value = parentEnvironment[name]
    if (typeof value !== 'string' || value.length < 1 || value.length > SOURCE_CUSTODY_ENV_LIMIT || /[\u0000-\u001f\u007f]/.test(value)) {
      throw new Error(`${name} custody environment must be a bounded non-empty primitive string without control characters`)
    }
    child[name] = value
  }
  return child
}

function canonicalProjectRef(value) {
  const match = /^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/i.exec(value ?? '')
  if (!match) throw new Error('Supabase project URL must be exactly https://<project-ref>.supabase.co')
  return match[1].toLowerCase()
}

export function projectFingerprint(url) {
  return createHash('sha256').update(canonicalProjectRef(url)).digest('hex')
}

function parseArgv(argv) {
  let mode = 'local'
  let evidencePath
  let siteRoot
  const seen = new Set()
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]
    if (flag !== '--mode' && flag !== '--evidence' && flag !== '--site-root') throw new Error(`unsupported release option: ${flag}`)
    if (seen.has(flag)) throw new Error(`duplicate release option: ${flag}`)
    seen.add(flag)
    const value = argv[index + 1]
    if (value === undefined || value.startsWith('--')) throw new Error(`${flag} requires a value`)
    index += 1
    if (flag === '--mode') mode = value
    else if (flag === '--evidence') evidencePath = value
    else siteRoot = value
  }
  if (!MODES.has(mode)) throw new Error(`unsupported release mode: ${mode}`)
  if (!evidencePath) throw new Error('--evidence must select an output outside the repository')
  if (!siteRoot) throw new Error('--site-root is required for every release mode')
  return { mode, evidencePath, siteRoot }
}

function validateSiteRoot(siteRoot, context) {
  if (typeof siteRoot !== 'string' || !path.isAbsolute(siteRoot) || path.normalize(siteRoot) !== siteRoot) {
    throw new Error('site root must be a canonical absolute path')
  }
  const parsed = path.parse(siteRoot)
  let current = parsed.root
  for (const component of siteRoot.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, component)
    let entry
    try { entry = context.lstatSync(current) } catch (error) {
      if (error?.code === 'ENOENT') throw new Error('site root must be an existing directory')
      throw error
    }
    if (entry.isSymbolicLink()) throw new Error('site root must have no symlink components')
    if (!entry.isDirectory()) throw new Error('site root must be an existing directory')
  }
  const canonical = context.realpathSync(siteRoot)
  if (canonical !== siteRoot) throw new Error('site root must resolve to one canonical root')
  const repository = context.realpathSync(context.repoRoot)
  const relative = path.relative(repository, canonical)
  if (relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))) {
    throw new Error('site root must resolve outside the repository')
  }
  return canonical
}

function requiredNodeVersion(packageJson) {
  const engine = packageJson?.engines?.node
  const match = /^\^(\d+\.\d+\.\d+)$/.exec(engine ?? '')
  if (!match) throw new Error('community-app/package.json must declare an exact pinned Node engine such as ^24.15.0')
  return match[1]
}

function rejectPrivilegedEnvironment(env) {
  for (const [name, value] of Object.entries(env)) {
    if (!value) continue
    if (PRIVILEGED_ENV.has(name) || (/SUPABASE/i.test(name) && /(?:SERVICE_ROLE|SECRET(?:_KEY)?)/i.test(name))) {
      throw new Error(`privileged Supabase credential environment variable is forbidden: ${name}`)
    }
    if (typeof value === 'string' && /(?:^|\W)sb_secret_[A-Za-z0-9_-]+/.test(value)) {
      throw new Error(`secret Supabase key is forbidden in environment variable: ${name}`)
    }
  }
}

function validateEvidencePath(evidencePath, context) {
  const { repoRoot, lstatSync, realpathSync, accessSync: checkAccess } = context
  if (!path.isAbsolute(repoRoot)) throw new Error('context.repoRoot must be absolute')
  if (typeof lstatSync !== 'function' || typeof realpathSync !== 'function') {
    throw new Error('context must provide lstatSync and realpathSync')
  }

  const absoluteEvidence = path.resolve(evidencePath)
  let evidenceStat
  try {
    evidenceStat = lstatSync(absoluteEvidence)
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
  if (evidenceStat?.isSymbolicLink()) throw new Error('evidence output must not be a symlink')
  if (evidenceStat && !evidenceStat.isFile()) throw new Error('evidence output must be a regular file')

  const canonicalRepo = realpathSync(repoRoot)
  const parent = realpathSync(path.dirname(absoluteEvidence))
  if (typeof checkAccess === 'function') {
    try {
      checkAccess(parent, constants.W_OK)
    } catch {
      throw new Error('evidence output parent must be writable')
    }
    if (evidenceStat) {
      try {
        checkAccess(absoluteEvidence, constants.W_OK)
      } catch {
        throw new Error('existing evidence output must be writable')
      }
    }
  }
  const canonicalEvidence = evidenceStat ? realpathSync(absoluteEvidence) : path.join(parent, path.basename(absoluteEvidence))
  const relative = path.relative(canonicalRepo, canonicalEvidence)
  if (relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))) {
    throw new Error('evidence output must resolve outside the repository')
  }
  return canonicalEvidence
}

function validateInputEvidencePath(evidencePath, name, context) {
  if (!evidencePath) throw new Error(`missing production-readiness evidence: ${name} must point to an external evidence file`)
  const absoluteEvidence = path.resolve(evidencePath)
  let evidenceStat
  try {
    evidenceStat = context.lstatSync(absoluteEvidence)
  } catch (error) {
    if (error?.code === 'ENOENT') throw new Error(`${name} evidence file must exist`)
    throw error
  }
  if (evidenceStat.isSymbolicLink()) throw new Error(`${name} evidence file must not be a symlink`)
  if (!evidenceStat.isFile()) throw new Error(`${name} evidence must be a regular file`)
  if (evidenceStat.nlink !== 1) throw new Error(`${name} evidence file must have a single link`)
  const canonicalRepo = context.realpathSync(context.repoRoot)
  const canonicalEvidence = context.realpathSync(absoluteEvidence)
  const relative = path.relative(canonicalRepo, canonicalEvidence)
  if (relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))) {
    throw new Error(`${name} evidence must resolve outside the repository`)
  }
  let descriptor
  try {
    descriptor = openSync(absoluteEvidence, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
    const openedStat = fstatSync(descriptor)
    if (!openedStat.isFile() || openedStat.nlink !== 1
      || openedStat.dev !== evidenceStat.dev || openedStat.ino !== evidenceStat.ino) {
      throw new Error(`${name} evidence file changed during validation`)
    }
    if (openedStat.size > READINESS_INPUT_LIMIT) throw new Error(`${name} evidence file exceeds the byte limit`)
    const buffer = Buffer.alloc(Math.min(READINESS_INPUT_LIMIT + 1, openedStat.size + 1))
    let offset = 0
    while (offset < buffer.length) {
      const count = readSync(descriptor, buffer, offset, buffer.length - offset, null)
      if (count === 0) break
      offset += count
    }
    if (offset > READINESS_INPUT_LIMIT) throw new Error(`${name} evidence file exceeds the byte limit`)
    return { path: canonicalEvidence, contents: buffer.subarray(0, offset).toString('utf8') }
  } catch (error) {
    if (error?.message?.startsWith(`${name} evidence`)) throw error
    throw new Error(`${name} evidence file could not be securely opened`)
  } finally {
    if (descriptor !== undefined) closeSync(descriptor)
  }
}

function validateTrustedHandoffRoot(env, context) {
  const handoffRoot = env.OPERATOR_PRIORITY_HANDOFF_ROOT
  if (typeof handoffRoot !== 'string' || !path.isAbsolute(handoffRoot)
    || path.normalize(handoffRoot) !== handoffRoot) {
    throw new Error('OPERATOR_PRIORITY_HANDOFF_ROOT must be a canonical absolute path')
  }
  const parsed = path.parse(handoffRoot)
  let current = parsed.root
  let rootStat
  for (const component of handoffRoot.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, component)
    try { rootStat = context.lstatSync(current) } catch (error) {
      if (error?.code === 'ENOENT') throw new Error('OPERATOR_PRIORITY_HANDOFF_ROOT must be an existing directory')
      throw error
    }
    if (rootStat.isSymbolicLink()) throw new Error('OPERATOR_PRIORITY_HANDOFF_ROOT must have no symlink components')
    if (!rootStat.isDirectory()) throw new Error('OPERATOR_PRIORITY_HANDOFF_ROOT must be an existing directory')
  }
  const canonical = context.realpathSync(handoffRoot)
  if (canonical !== handoffRoot) throw new Error('OPERATOR_PRIORITY_HANDOFF_ROOT must resolve to one canonical root')
  rootStat ??= context.lstatSync(handoffRoot)
  if (rootStat.uid !== process.getuid() || (rootStat.mode & 0o777) !== 0o700) {
    throw new Error('OPERATOR_PRIORITY_HANDOFF_ROOT must be current-UID-owned mode 0700')
  }
  const repository = context.realpathSync(context.repoRoot)
  const relative = path.relative(repository, canonical)
  if (relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))) {
    throw new Error('OPERATOR_PRIORITY_HANDOFF_ROOT must resolve outside the repository')
  }
  return canonical
}

function parseFingerprint(value, name) {
  if (!SHA256.test(value ?? '')) throw new Error(`${name} must be a lowercase SHA-256 fingerprint`)
  return value
}

function fingerprintInput(env, prefix) {
  const fingerprintName = `${prefix}_PROJECT_FINGERPRINT`
  const urlName = `${prefix}_SUPABASE_URL`
  const explicitFingerprint = env[fingerprintName]
    ? parseFingerprint(env[fingerprintName], fingerprintName)
    : undefined
  const urlFingerprint = env[urlName] ? projectFingerprint(env[urlName]) : undefined
  if (explicitFingerprint && urlFingerprint && explicitFingerprint !== urlFingerprint) {
    throw new Error(`${fingerprintName} must match ${urlName}`)
  }
  if (explicitFingerprint) return explicitFingerprint
  if (urlFingerprint) return urlFingerprint
  throw new Error(`${fingerprintName} is required`)
}

export function validateReleaseOptions(options, context) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new Error('release options must be an object')
  }
  if (!MODES.has(options.mode)) throw new Error(`unsupported release mode: ${options.mode}`)

  const commonKeys = ['evidencePath', 'mode', 'requiredNodeVersion', 'siteRoot']
  const modeKeys = {
    local: commonKeys,
    development: [...commonKeys, 'projectFingerprint'],
    'production-readiness': [
      ...commonKeys,
      'developmentProjectFingerprint',
      'productionProjectFingerprint',
      'localE2eEvidencePath',
      'developmentCloudIntegrationEvidencePath',
      'productionBackupEvidencePath',
      'v3ReleaseDescriptorPath',
      'v3ReleaseDescriptorSha256',
      'v3ReleaseDescriptor',
      'repoRoot',
    ],
  }
  if (JSON.stringify(Object.keys(options).sort()) !== JSON.stringify(modeKeys[options.mode].sort())) {
    throw new Error(`${options.mode} release options must contain exact keys`)
  }

  const required = requiredNodeVersion(context.packageJson)
  if (context.nodeVersion !== required || options.requiredNodeVersion !== required) {
    throw new Error(`release gate requires Node ${required} exactly; received ${context.nodeVersion}`)
  }
  if (typeof options.evidencePath !== 'string' || !path.isAbsolute(options.evidencePath)
    || path.normalize(options.evidencePath) !== options.evidencePath) {
    throw new Error('evidence output must be a canonical absolute path')
  }
  const canonicalEvidencePath = validateEvidencePath(options.evidencePath, context)
  if (canonicalEvidencePath !== options.evidencePath) {
    throw new Error('evidence output must be a canonical path with no symlinked parent components')
  }
  const validated = {
    mode: options.mode,
    evidencePath: canonicalEvidencePath,
    requiredNodeVersion: required,
    siteRoot: validateSiteRoot(options.siteRoot, context),
  }

  const modeEnvironment = context.env ?? {}
  rejectPrivilegedEnvironment(modeEnvironment)
  if (options.mode === 'local') {
    const configured = HOSTED_LOCAL_ENV.find(name => modeEnvironment[name])
    if (configured) throw new Error(`local mode rejects hosted Supabase configuration: ${configured}`)
  }

  if (options.mode === 'development') {
    if (!modeEnvironment.DEVELOPMENT_SUPABASE_URL) {
      throw new Error('DEVELOPMENT_SUPABASE_URL is required in development mode')
    }
    if (modeEnvironment.ALLOW_DEVELOPMENT_CLOUD_READS !== '1') {
      throw new Error('development mode requires ALLOW_DEVELOPMENT_CLOUD_READS=1')
    }
    const expectedFingerprint = projectFingerprint(modeEnvironment.DEVELOPMENT_SUPABASE_URL)
    validated.projectFingerprint = parseFingerprint(options.projectFingerprint, 'development project fingerprint')
    if (validated.projectFingerprint !== expectedFingerprint) {
      throw new Error('development project fingerprint must match the trusted environment identity')
    }
    const productionFingerprints = []
    if (modeEnvironment.PRODUCTION_SUPABASE_URL) {
      productionFingerprints.push(projectFingerprint(modeEnvironment.PRODUCTION_SUPABASE_URL))
    }
    if (modeEnvironment.PRODUCTION_PROJECT_FINGERPRINT) {
      productionFingerprints.push(parseFingerprint(
        modeEnvironment.PRODUCTION_PROJECT_FINGERPRINT,
        'PRODUCTION_PROJECT_FINGERPRINT',
      ))
    }
    if (productionFingerprints.includes(validated.projectFingerprint)) {
      throw new Error('development Supabase project must differ from production')
    }
  }

  if (options.mode === 'production-readiness') {
    if (modeEnvironment.ALLOW_PRODUCTION_READINESS !== '1') {
      throw new Error('production readiness requires ALLOW_PRODUCTION_READINESS=1')
    }
    const expectedDevelopmentFingerprint = fingerprintInput(modeEnvironment, 'DEVELOPMENT')
    const expectedProductionFingerprint = fingerprintInput(modeEnvironment, 'PRODUCTION')
    validated.developmentProjectFingerprint = parseFingerprint(
      options.developmentProjectFingerprint,
      'development project fingerprint',
    )
    validated.productionProjectFingerprint = parseFingerprint(
      options.productionProjectFingerprint,
      'production project fingerprint',
    )
    if (validated.developmentProjectFingerprint !== expectedDevelopmentFingerprint
      || validated.productionProjectFingerprint !== expectedProductionFingerprint) {
      throw new Error('production readiness project fingerprints must match the trusted environment identities')
    }
    if (validated.developmentProjectFingerprint === validated.productionProjectFingerprint) {
      throw new Error('development and production project fingerprints must be distinct')
    }
    const trustedHandoffRoot = validateTrustedHandoffRoot(modeEnvironment, context)
    const inputSpecs = [
      ['localE2eEvidencePath', 'LOCAL_E2E_EVIDENCE_PATH'],
      ['developmentCloudIntegrationEvidencePath', 'DEVELOPMENT_CLOUD_INTEGRATION_EVIDENCE_PATH'],
      ['productionBackupEvidencePath', 'PRODUCTION_BACKUP_EVIDENCE_PATH'],
      ['v3ReleaseDescriptorPath', 'OPERATOR_BENEFIT_V3_RELEASE_DESCRIPTOR_PATH'],
    ]
    const boundInputs = new Map()
    for (const [key, label] of inputSpecs) {
      if (typeof options[key] !== 'string' || !path.isAbsolute(options[key]) || path.normalize(options[key]) !== options[key]) {
        throw new Error(`${label} evidence path must be a canonical absolute path`)
      }
      const input = validateInputEvidencePath(options[key], label, context)
      if (input.path !== options[key]) throw new Error(`${label} evidence path must be canonical`)
      validated[key] = input.path
      boundInputs.set(input.path, input.contents)
    }
    if (validated.v3ReleaseDescriptorPath !== path.join(trustedHandoffRoot, 'release', 'descriptor.json')) {
      throw new Error('selected v3 release descriptor must use the fixed handoff leaf')
    }
    if (validated.evidencePath === validated.localE2eEvidencePath
      || validated.evidencePath === validated.developmentCloudIntegrationEvidencePath
      || validated.evidencePath === validated.productionBackupEvidencePath
      || validated.evidencePath === validated.v3ReleaseDescriptorPath) {
      throw new Error('selected output evidence must differ from production-readiness input evidence paths')
    }
    validated.v3ReleaseDescriptorSha256 = parseFingerprint(
      options.v3ReleaseDescriptorSha256,
      'OPERATOR_BENEFIT_V3_RELEASE_DESCRIPTOR_SHA256',
    )
    const descriptorBytes = boundInputs.get(validated.v3ReleaseDescriptorPath)
    if (createHash('sha256').update(descriptorBytes).digest('hex') !== validated.v3ReleaseDescriptorSha256) {
      throw new Error('selected v3 release descriptor pin mismatch')
    }
    let descriptor
    try { descriptor = JSON.parse(descriptorBytes) } catch { throw new Error('selected v3 release evidence must be valid JSON') }
    validateV3ReleaseEvidence(descriptor)
    if (JSON.stringify(options.v3ReleaseDescriptor) !== JSON.stringify(descriptor)) {
      throw new Error('selected v3 release descriptor does not match its approved bytes')
    }
    validated.v3ReleaseDescriptor = descriptor
    const canonicalRepo = context.realpathSync(context.repoRoot)
    if (options.repoRoot !== canonicalRepo) throw new Error('production readiness repository root must match the trusted repository')
    validated.repoRoot = canonicalRepo
    readinessInputBindings.set(validated, boundInputs)
  }

  return deepFreeze(validated)
}

export function parseReleaseOptions(argv, env, context) {
  const { mode, evidencePath, siteRoot } = parseArgv(argv)
  rejectPrivilegedEnvironment(env)

  const required = requiredNodeVersion(context.packageJson)
  if (context.nodeVersion !== required) throw new Error(`release gate requires Node ${required} exactly; received ${context.nodeVersion}`)
  const evidence = validateEvidencePath(evidencePath, context)

  const options = { mode, evidencePath: evidence, requiredNodeVersion: required }
  const canonicalSiteRoot = validateSiteRoot(siteRoot, context)
  options.siteRoot = canonicalSiteRoot
  if (mode === 'local') {
    const configured = HOSTED_LOCAL_ENV.find((name) => env[name])
    if (configured) throw new Error(`local mode rejects hosted Supabase configuration: ${configured}`)
  }

  if (mode === 'development') {
    if (!env.DEVELOPMENT_SUPABASE_URL) throw new Error('DEVELOPMENT_SUPABASE_URL is required in development mode')
    if (env.ALLOW_DEVELOPMENT_CLOUD_READS !== '1') throw new Error('development mode requires ALLOW_DEVELOPMENT_CLOUD_READS=1')
    const developmentFingerprint = projectFingerprint(env.DEVELOPMENT_SUPABASE_URL)
    const productionFingerprints = []
    if (env.PRODUCTION_SUPABASE_URL) productionFingerprints.push(projectFingerprint(env.PRODUCTION_SUPABASE_URL))
    if (env.PRODUCTION_PROJECT_FINGERPRINT) {
      productionFingerprints.push(parseFingerprint(env.PRODUCTION_PROJECT_FINGERPRINT, 'PRODUCTION_PROJECT_FINGERPRINT'))
    }
    if (productionFingerprints.includes(developmentFingerprint)) {
      throw new Error('development Supabase project must differ from production')
    }
    options.projectFingerprint = developmentFingerprint
  }

  if (mode === 'production-readiness') {
    if (env.ALLOW_PRODUCTION_READINESS !== '1') throw new Error('production readiness requires ALLOW_PRODUCTION_READINESS=1')
    const developmentFingerprint = fingerprintInput(env, 'DEVELOPMENT')
    const productionFingerprint = fingerprintInput(env, 'PRODUCTION')
    if (developmentFingerprint === productionFingerprint) {
      throw new Error('development and production project fingerprints must be distinct')
    }
    options.developmentProjectFingerprint = developmentFingerprint
    options.productionProjectFingerprint = productionFingerprint
    const localE2e = validateInputEvidencePath(env.LOCAL_E2E_EVIDENCE_PATH, 'LOCAL_E2E_EVIDENCE_PATH', context)
    const developmentCloudIntegration = validateInputEvidencePath(
      env.DEVELOPMENT_CLOUD_INTEGRATION_EVIDENCE_PATH,
      'DEVELOPMENT_CLOUD_INTEGRATION_EVIDENCE_PATH',
      context,
    )
    const productionBackup = validateInputEvidencePath(
      env.PRODUCTION_BACKUP_EVIDENCE_PATH,
      'PRODUCTION_BACKUP_EVIDENCE_PATH',
      context,
    )
    const selectedV3 = validateInputEvidencePath(
      env.OPERATOR_BENEFIT_V3_RELEASE_DESCRIPTOR_PATH,
      'OPERATOR_BENEFIT_V3_RELEASE_DESCRIPTOR_PATH',
      context,
    )
    const selectedV3Pin=parseFingerprint(env.OPERATOR_BENEFIT_V3_RELEASE_DESCRIPTOR_SHA256,'OPERATOR_BENEFIT_V3_RELEASE_DESCRIPTOR_SHA256')
    if(createHash('sha256').update(selectedV3.contents).digest('hex')!==selectedV3Pin)throw new Error('selected v3 release descriptor pin mismatch')
    let selectedV3Evidence
    try { selectedV3Evidence = JSON.parse(selectedV3.contents.toString('utf8')) } catch { throw new Error('selected v3 release evidence must be valid JSON') }
    validateV3ReleaseEvidence(selectedV3Evidence)
    options.localE2eEvidencePath = localE2e.path
    options.developmentCloudIntegrationEvidencePath = developmentCloudIntegration.path
    options.productionBackupEvidencePath = productionBackup.path
    options.v3ReleaseDescriptorPath = selectedV3.path
    options.v3ReleaseDescriptorSha256 = selectedV3Pin
    options.v3ReleaseDescriptor = selectedV3Evidence
    options.repoRoot = realpathSync(context.repoRoot)
    readinessInputBindings.set(options, new Map([
      [localE2e.path, localE2e.contents],
      [developmentCloudIntegration.path, developmentCloudIntegration.contents],
      [productionBackup.path, productionBackup.contents],
      [selectedV3.path, selectedV3.contents],
    ]))
  }

  return validateReleaseOptions(options, { ...context, env })
}

function step(name, command, args, environment = {}) {
  return { name, command, args, environment }
}

function timedStep(name, command, args) {
  return { ...step(name, command, args), timeoutMs: 120_000 }
}

const RELEASE_DIRECTORY_PREFIX = 'breadlab-community-release-'
const RELEASE_OWNER_MARKER = '.release-workspace-owner.json'
const WORKSPACE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

function workspacePaths(root, ownership = {}) {
  if (!path.isAbsolute(root)) throw new Error('release workspace root must be absolute')
  return {
    root,
    siteA: path.join(root, 'site-a'),
    siteB: path.join(root, 'site-b'),
    manifests: path.join(root, 'manifests'),
    ...ownership,
  }
}

function workspaceIdentity(stat, realpath) {
  return {
    realpath,
    dev: stat.dev,
    ino: stat.ino,
    uid: stat.uid,
    mode: stat.mode & 0o777,
  }
}

function sameWorkspaceIdentity(stat, identity) {
  return stat.dev === identity.dev &&
    stat.ino === identity.ino &&
    stat.uid === identity.uid &&
    (stat.mode & 0o777) === identity.mode
}

async function validateWorkspaceMarker(marker, runId) {
  const markerStat = lstatSync(marker)
  if (markerStat.isSymbolicLink() || !markerStat.isFile() || markerStat.size > 128) {
    throw new Error('refusing to clean a release workspace with an invalid owner marker')
  }
  if (markerStat.uid !== process.getuid() || (markerStat.mode & 0o777) !== 0o600) {
    throw new Error('refusing to clean a release workspace with an unowned marker')
  }
  const handle = await open(
    marker,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
  )
  try {
    const openedStat = await handle.stat()
    if (
      !openedStat.isFile() ||
      openedStat.dev !== markerStat.dev ||
      openedStat.ino !== markerStat.ino ||
      openedStat.uid !== process.getuid() ||
      (openedStat.mode & 0o777) !== 0o600 ||
      openedStat.size > 128
    ) {
      throw new Error('refusing to clean a release workspace whose marker identity changed')
    }
    const raw = await handle.readFile({ encoding: 'utf8' })
    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch {
      throw new Error('refusing to clean a release workspace with a malformed owner marker')
    }
    if (
      !parsed ||
      Object.keys(parsed).length !== 1 ||
      parsed.runId !== runId
    ) throw new Error('refusing to clean a release workspace with the wrong owner marker')
  } finally {
    await handle.close()
  }
}

function descriptorPath(descriptor) {
  return `/proc/self/fd/${descriptor}`
}

function requireDescriptorNamespace(directory, identity, platform = process.platform) {
  if (platform !== 'linux') {
    throw new Error('release workspace cleanup requires the Linux descriptor namespace')
  }
  let descriptorStat
  try {
    descriptorStat = statSync(descriptorPath(directory.fd))
  } catch {
    throw new Error('release workspace cleanup descriptor namespace is unavailable')
  }
  if (!sameWorkspaceIdentity(descriptorStat, identity)) {
    throw new Error('release workspace cleanup descriptor namespace identity changed')
  }
}

async function removeDirectoryContents(directory, displayPath, hooks) {
  const namespace = descriptorPath(directory.fd)
  for (const name of await readdir(namespace)) {
    const entryPath = path.join(namespace, name)
    const entryStat = lstatSync(entryPath)
    if (!entryStat.isDirectory() || entryStat.isSymbolicLink()) {
      await unlink(entryPath)
      continue
    }

    const child = await open(
      entryPath,
      constants.O_RDONLY | (constants.O_DIRECTORY ?? 0) | (constants.O_NOFOLLOW ?? 0),
    )
    try {
      const openedStat = await child.stat()
      if (openedStat.dev !== entryStat.dev || openedStat.ino !== entryStat.ino) {
        throw new Error('refusing to clean a release workspace whose child identity changed')
      }
      await hooks.afterDirectoryValidation?.({
        name,
        path: path.join(displayPath, name),
      })
      await removeDirectoryContents(child, path.join(displayPath, name), hooks)
      const finalOpenedStat = await child.stat()
      const finalEntryStat = lstatSync(entryPath)
      if (
        finalOpenedStat.dev !== openedStat.dev ||
        finalOpenedStat.ino !== openedStat.ino ||
        finalEntryStat.isSymbolicLink() ||
        !finalEntryStat.isDirectory() ||
        finalEntryStat.dev !== openedStat.dev ||
        finalEntryStat.ino !== openedStat.ino
      ) throw new Error('refusing to clean a release workspace whose child identity changed')
      await rmdir(entryPath)
    } finally {
      await child.close()
    }
  }
}

async function removeOpenedWorkspace(directory, pathname, identity, hooks = {}) {
  const openedStat = await directory.stat()
  if (!sameWorkspaceIdentity(openedStat, identity)) {
    throw new Error('refusing to clean a release workspace whose opened inode changed')
  }
  requireDescriptorNamespace(directory, identity, hooks.platform)
  if (hooks.runId) {
    await validateWorkspaceMarker(
      path.join(descriptorPath(directory.fd), RELEASE_OWNER_MARKER),
      hooks.runId,
    )
  }
  await hooks.afterWorkspaceValidation?.(pathname)
  await removeDirectoryContents(directory, pathname, hooks)

  const finalOpenedStat = await directory.stat()
  const finalPathStat = lstatSync(pathname)
  if (
    !sameWorkspaceIdentity(finalOpenedStat, identity) ||
    finalPathStat.isSymbolicLink() ||
    !finalPathStat.isDirectory() ||
    !sameWorkspaceIdentity(finalPathStat, identity)
  ) throw new Error('refusing to remove a release workspace whose final identity changed')
  await rmdir(pathname)
}

async function removeOwnedWorkspace(pathname, identity, hooks = {}) {
  const directory = await open(
    pathname,
    constants.O_RDONLY | (constants.O_DIRECTORY ?? 0) | (constants.O_NOFOLLOW ?? 0),
  )
  try {
    await removeOpenedWorkspace(directory, pathname, identity, hooks)
  } finally {
    await directory.close()
  }
}

export async function createReleaseWorkspace(
  scratchRoot = process.env.TMPDIR || tmpdir(),
  runId = randomUUID(),
  hooks = {},
) {
  if (!WORKSPACE_UUID.test(runId)) throw new Error('release workspace run ID must be a UUID')
  const parent = realpathSync(path.resolve(scratchRoot))
  const root = await mkdtemp(path.join(parent, `${RELEASE_DIRECTORY_PREFIX}${runId}-`))
  let identity
  try {
    await chmod(root, 0o700)
    const rootStat = lstatSync(root)
    const canonicalRoot = realpathSync(root)
    identity = workspaceIdentity(rootStat, canonicalRoot)
    if (
      rootStat.isSymbolicLink() ||
      !rootStat.isDirectory() ||
      identity.uid !== process.getuid() ||
      identity.mode !== 0o700
    ) throw new Error('release workspace ownership or mode is invalid')
    const marker = path.join(root, RELEASE_OWNER_MARKER)
    await writeFile(marker, `${JSON.stringify({ runId })}\n`, {
      mode: 0o600,
      flag: 'wx',
    })
    await chmod(marker, 0o600)
    await hooks.afterMarkerCreated?.(root)
    return deepFreeze(workspacePaths(root, {
      runId,
      marker,
      scratchRoot: parent,
      identity,
    }))
  } catch (error) {
    try {
      if (identity) await removeOwnedWorkspace(root, identity, { platform: hooks.platform })
    } catch {
      // Preserve the creation failure and retain anything that cannot be safely removed.
    }
    throw error
  }
}

export async function cleanupReleaseWorkspace(
  workspace,
  scratchRoot = process.env.TMPDIR || tmpdir(),
  hooks = {},
) {
  const parent = realpathSync(path.resolve(scratchRoot))
  const root = path.resolve(workspace?.root ?? '')
  const runId = workspace?.runId
  const identity = workspace?.identity
  const expectedPrefix = `${RELEASE_DIRECTORY_PREFIX}${runId}-`
  if (
    !WORKSPACE_UUID.test(runId ?? '') ||
    workspace?.scratchRoot !== parent ||
    identity?.realpath !== root ||
    path.dirname(root) !== parent ||
    !path.basename(root).startsWith(expectedPrefix) ||
    workspace?.marker !== path.join(root, RELEASE_OWNER_MARKER)
  ) throw new Error('refusing to clean an unowned release workspace')

  const rootStat = lstatSync(root)
  if (
    rootStat.isSymbolicLink() ||
    !rootStat.isDirectory() ||
    rootStat.uid !== process.getuid() ||
    (rootStat.mode & 0o777) !== 0o700 ||
    !sameWorkspaceIdentity(rootStat, identity) ||
    realpathSync(root) !== identity.realpath
  ) throw new Error('refusing to clean a release workspace whose identity changed')
  await validateWorkspaceMarker(workspace.marker, runId)

  const directory = await open(
    root,
    constants.O_RDONLY | (constants.O_DIRECTORY ?? 0) | (constants.O_NOFOLLOW ?? 0),
  )
  const quarantine = path.join(parent, `${RELEASE_DIRECTORY_PREFIX}${runId}-cleanup-${randomUUID()}`)
  try {
    const openedStat = await directory.stat()
    if (!sameWorkspaceIdentity(openedStat, identity)) {
      throw new Error('refusing to clean a release workspace whose opened inode changed')
    }
    requireDescriptorNamespace(directory, identity, hooks.platform)
    await rename(root, quarantine)
    await hooks.afterQuarantine?.(quarantine)
    const quarantinedStat = lstatSync(quarantine)
    const stillOpenedStat = await directory.stat()
    if (
      quarantinedStat.isSymbolicLink() ||
      !quarantinedStat.isDirectory() ||
      !sameWorkspaceIdentity(quarantinedStat, identity) ||
      !sameWorkspaceIdentity(stillOpenedStat, identity)
    ) throw new Error('refusing to clean a release workspace whose quarantined identity changed')
    await removeOpenedWorkspace(directory, quarantine, identity, { ...hooks, runId })
  } finally {
    await directory.close()
  }
}

function localCoreSteps(workspace) {
  const { siteA, siteB, manifests } = workspace
  return [
    step('repository-preflight', 'git', ['status', '--porcelain']),
    step('verify-benefit-claims-release', 'node', ['scripts/verify-benefit-claims-release.mjs']),
    step('verify-operator-benefit-release', 'node', ['scripts/verify-operator-benefit-release.mjs']),
    step('check-benefit-seed-generation', 'node', ['scripts/generate-benefit-directory-seed.mjs', '--check']),
    step('verify-benefit-seed', 'node', ['scripts/verify-benefit-directory-seed.mjs']),
    step('check-opendart-benefit-generation', 'node', ['scripts/generate-opendart-benefit-directory.mjs', '--check', '--source', 'docs/research/company-benefits/opendart/CORPCODE.zip', '--authority', 'docs/research/company-benefits/opendart/authority.json']),
    step('verify-opendart-benefit-directory', 'node', ['scripts/verify-opendart-benefit-directory.mjs', '--source', 'docs/research/company-benefits/opendart/CORPCODE.zip', '--authority', 'docs/research/company-benefits/opendart/authority.json', '--bundle', 'supabase/fixtures/benefit-directory-opendart']),
    step('start-local-supabase', 'npm', ['--prefix', 'community-app', 'run', 'db:start']),
    step('reset-local-database', 'npm', ['--prefix', 'community-app', 'run', 'db:reset']),
    step('test-benefit-title-upgrade', 'npm', ['--prefix', 'community-app', 'run', 'db:test:benefit-title-upgrade']),
    step('test-benefit-seed-importer', 'npm', ['--prefix', 'community-app', 'run', 'db:test:benefit-seed-importer']),
    step('test-opendart-benefit-importer', 'npm', ['--prefix', 'community-app', 'run', 'db:test:opendart-benefit-importer']),
    step('test-operator-benefit-importer', 'npm', ['--prefix', 'community-app', 'run', 'db:test:operator-benefit-importer']),
    step('test-storage-upgrade', 'npm', ['--prefix', 'community-app', 'run', 'db:test:storage-upgrade']),
    step('test-public-listing-upgrade', 'npm', ['--prefix', 'community-app', 'run', 'db:test:public-listing-upgrade']),
    step('test-community-snapshot-upgrade', 'npm', ['--prefix', 'community-app', 'run', 'db:test:community-snapshot-upgrade']),
    step('test-public-attachment-integration', 'npm', ['--prefix', 'community-app', 'run', 'db:test:public-attachment-integration']),
    step('test-database', 'npm', ['--prefix', 'community-app', 'run', 'db:test']),
    step('lint-database', 'npm', ['--prefix', 'community-app', 'run', 'db:lint']),
    step('check-nts-edge-function', 'npx', ['--yes', 'deno@2.9.6', 'check', '--lock=deno.lock', '--frozen-lockfile', 'supabase/functions/verify-benefit-company/index.ts', 'supabase/functions/verify-benefit-company/index.test.ts']),
    step('test-nts-edge-function', 'npx', ['--yes', 'deno@2.9.6', 'test', '--allow-env', '--allow-read', '--lock=deno.lock', '--frozen-lockfile', 'supabase/functions/verify-benefit-company/index.test.ts']),
    step('fmt-nts-edge-functions', 'npx', ['--yes', 'deno@2.9.6', 'fmt', '--check', 'supabase/functions']),
    step('frontend-check', 'npm', ['--prefix', 'community-app', 'run', 'check']),
    step('frontend-build', 'npm', ['--prefix', 'community-app', 'run', 'build']),
    step('test-node-scripts', 'node', [
      '--test',
      'scripts/build-definition.test.mjs',
      'scripts/check-benefits-browser.test.mjs',
      'scripts/community-snapshots.test.mjs',
      'scripts/assert-benefit-seed-target.test.mjs',
      'scripts/verify-benefit-directory-seed.test.mjs',
      'scripts/verify-benefit-claims-release.test.mjs',
      'scripts/verify-operator-benefit-release.test.mjs',
      'scripts/verify-site.test.mjs',
    ]),
    step('build-site-a', './scripts/build-site-docker.sh', [siteA]),
    step('build-site-b', './scripts/build-site-docker.sh', [siteB]),
    step('verify-site-a', 'node', ['scripts/verify-site.mjs', siteA]),
    step('verify-site-b', 'node', ['scripts/verify-site.mjs', siteB]),
    step('verify-site-reproducibility', './scripts/verify-site-reproducibility.sh', [siteA, siteB, manifests]),
    step('test-benefits-browser', 'node', [
      'scripts/check-benefits-browser.mjs',
      `${siteA}/community`,
    ]),
  ]
}

const DATA_ATLAS_SITE_STEPS = new Set([
  'verify-data-atlas-immutable-artifacts',
  'verify-data-atlas-active-pages',
  'verify-data-atlas-seo',
  'verify-data-atlas-privacy',
  'verify-data-atlas-performance',
  'scan-data-atlas-secrets',
])

const DATA_ATLAS_STEPS = new Set([
  'verify-data-atlas-source-decisions',
  ...DATA_ATLAS_SITE_STEPS,
])

function dataAtlasPreflightSteps(siteRoot) {
  return [
    timedStep('verify-data-atlas-source-decisions', 'node', ['scripts/verify-data-atlas-sources.mjs', 'data/data-atlas/sources.json']),
    timedStep('verify-data-atlas-immutable-artifacts', 'node', ['scripts/verify-data-atlas-performance.mjs', '--artifacts', siteRoot]),
    timedStep('verify-data-atlas-active-pages', 'node', ['scripts/verify-data-atlas-performance.mjs', '--active-pages', siteRoot]),
    timedStep('verify-data-atlas-seo', 'node', ['scripts/verify-data-atlas-performance.mjs', '--seo', siteRoot]),
    timedStep('verify-data-atlas-privacy', 'node', ['scripts/verify-data-atlas-performance.mjs', '--privacy', siteRoot]),
    timedStep('verify-data-atlas-performance', 'node', ['scripts/verify-data-atlas-performance.mjs', siteRoot]),
    timedStep('scan-data-atlas-secrets', 'node', ['scripts/verify-data-atlas-performance.mjs', '--secrets', siteRoot]),
  ]
}

export function buildReleasePlan(
  options,
  workspace = workspacePaths(path.join(process.env.TMPDIR || tmpdir(), `${RELEASE_DIRECTORY_PREFIX}${randomUUID()}`)),
) {
  let steps
  if (options.mode === 'local') {
    steps = [...localCoreSteps(workspace), step('local-e2e', 'node', ['scripts/community-e2e-sentinel.mjs'])]
  } else if (options.mode === 'development') {
    steps = [
      ...localCoreSteps(workspace),
      step('development-read-only-health', 'node', ['scripts/development-readonly-probe.mjs']),
      step('development-integration', 'node', ['scripts/development-integration-sentinel.mjs']),
    ]
  } else if (options.mode === 'production-readiness') {
    const build = localCoreSteps(workspace)
    const required = new Set(['repository-preflight', 'build-site-a', 'build-site-b', 'verify-site-a', 'verify-site-b', 'verify-site-reproducibility'])
    steps = [...build.filter(item => required.has(item.name)), { name: 'validate-production-readiness-evidence', kind: 'internal' }]
  } else {
    throw new Error(`unsupported release mode: ${options.mode}`)
  }
  steps = [...dataAtlasPreflightSteps(options.siteRoot), ...steps]
  return deepFreeze({ mode: options.mode, evidencePath: options.evidencePath, workspace, steps })
}

const EVIDENCE_KEYS = [
  'schemaVersion',
  'runId',
  'revision',
  'mode',
  'status',
  'startedAt',
  'finishedAt',
  'durationMs',
  'developmentProjectFingerprint',
  'productionProjectFingerprint',
  'artifactManifest',
  'dataAtlasArtifact',
  'dataAtlasChecks',
  'databaseTests',
  'readinessEvidence',
  'steps',
  'failure',
].sort()
const STEP_EVIDENCE_KEYS = ['name', 'status', 'startedAt', 'finishedAt', 'durationMs'].sort()
const FAILURE_EVIDENCE_KEYS = ['step', 'kind', 'message'].sort()
const ARTIFACT_MANIFEST_KEYS = ['sha256', 'fileCount'].sort()
const DATA_ATLAS_ARTIFACT_KEYS = ['sha256', 'fileCount', 'directoryCount'].sort()
const DATABASE_TESTS_KEYS = ['steps', 'total'].sort()
const DATABASE_TEST_KEYS = ['name', 'count'].sort()
const READINESS_COMMON_KEYS = ['schemaVersion', 'type', 'mode', 'status', 'revision', 'finishedAt']
const LOCAL_READINESS_KEYS = [...READINESS_COMMON_KEYS].sort()
const DEVELOPMENT_READINESS_KEYS = [...READINESS_COMMON_KEYS, 'projectFingerprint'].sort()
const PRODUCTION_BACKUP_READINESS_KEYS = [...READINESS_COMMON_KEYS, 'projectFingerprint', 'backupChecksum'].sort()
const READINESS_EVIDENCE_KEYS = ['localE2e', 'developmentIntegration', 'productionBackup'].sort()
const LOCAL_READINESS_OUTPUT_KEYS = ['revision', 'finishedAt'].sort()
const DEVELOPMENT_READINESS_OUTPUT_KEYS = ['revision', 'finishedAt', 'projectFingerprint'].sort()
const PRODUCTION_BACKUP_READINESS_OUTPUT_KEYS = ['revision', 'finishedAt', 'projectFingerprint', 'backupChecksum'].sort()
const REVISION = /^[a-f0-9]{40}$/
const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
const READINESS_MAX_AGE_MS = 24 * 60 * 60 * 1000
const PROJECT_ID = 'developer-joon-community-design'


function exactKeys(value, expected, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} evidence must be an object`)
  if (JSON.stringify(Object.keys(value).sort()) !== JSON.stringify(expected)) {
    throw new Error(`${label} evidence must contain exact keys`)
  }
}

function validTime(value) {
  if (typeof value !== 'string' || !ISO_UTC.test(value)) return false
  const milliseconds = Date.parse(value)
  return !Number.isNaN(milliseconds) && new Date(milliseconds).toISOString() === value
}

const DATA_ATLAS_CHECK_KEYS = ['provenance', 'sourceDecisions', 'immutableArtifacts', 'activePages', 'seo', 'privacy', 'performance', 'secrets'].sort()
const SERVICE_NAME = /^(?:company-employment|certifications|apartments|support-programs|medical-costs)$/
const boundedCount = value => Number.isSafeInteger(value) && value >= 0 && value <= 20_000
function assertSiteBinding(report, label) {
  if (!SHA256.test(report.siteSha256 ?? '') || !boundedCount(report.fileCount) || report.fileCount < 1 || !boundedCount(report.directoryCount) || report.directoryCount < 1) throw new Error(`${label} report has an invalid site binding`)
}
function validateServiceRows(rows, keys, label) {
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 5) throw new Error(`${label} service report is invalid`)
  const names = new Set()
  for (const row of rows) {
    exactKeys(row, keys, label)
    if (!SERVICE_NAME.test(row.service ?? '') || names.has(row.service) || typeof row.datasetVersion !== 'string' || row.datasetVersion.length > 128) throw new Error(`${label} service binding is invalid`)
    names.add(row.service)
  }
}
function validateDataAtlasChecks(checks, revision, artifact, releaseStatus, artifactManifest) {
  if (checks === null) {
    if (releaseStatus === 'passed') throw new Error('passed release evidence requires complete Data Atlas checks')
    return
  }
  exactKeys(checks, DATA_ATLAS_CHECK_KEYS, 'Data Atlas checks')
  const provenance = checks.provenance
  exactKeys(provenance, ['status', 'revision', 'payloadSha256', 'payloadFileCount', 'payloadDirectoryCount', 'manifestSha256'].sort(), 'Data Atlas provenance')
  if (releaseStatus !== 'passed' || provenance.manifestSha256 !== artifactManifest?.sha256 || provenance.status !== 'passed' || provenance.revision !== revision || !SHA256.test(provenance.payloadSha256 ?? '') || !boundedCount(provenance.payloadFileCount) || !boundedCount(provenance.payloadDirectoryCount) || !SHA256.test(provenance.manifestSha256 ?? '')
    || provenance.payloadSha256 !== artifact?.sha256 || provenance.payloadFileCount !== artifact?.fileCount || provenance.payloadDirectoryCount !== artifact?.directoryCount) throw new Error('Data Atlas provenance is invalid')
  const source = checks.sourceDecisions
  exactKeys(source, ['status', 'registrySha256', 'sourceCount', 'approvedCount'].sort(), 'Data Atlas source decisions')
  if (source.status !== 'passed' || !SHA256.test(source.registrySha256 ?? '') || !boundedCount(source.sourceCount) || !boundedCount(source.approvedCount) || source.approvedCount > source.sourceCount) throw new Error('Data Atlas source decision result is invalid')
  const immutable = checks.immutableArtifacts
  exactKeys(immutable, ['status', 'siteSha256', 'fileCount', 'directoryCount', 'services'].sort(), 'Data Atlas immutable artifacts')
  assertSiteBinding(immutable, 'Data Atlas immutable artifacts')
  validateServiceRows(immutable.services, ['service', 'datasetVersion', 'pointerSha256', 'manifestSha256', 'verifierReceiptSha256', 'pageReceiptsSha256', 'pages', 'records'].sort(), 'Data Atlas immutable artifact')
  for (const row of immutable.services) if (![row.pointerSha256, row.manifestSha256, row.verifierReceiptSha256, row.pageReceiptsSha256].every(value => SHA256.test(value ?? '')) || !boundedCount(row.pages) || !boundedCount(row.records)) throw new Error('Data Atlas immutable artifact details are invalid')
  const active = checks.activePages
  exactKeys(active, ['status', 'siteSha256', 'fileCount', 'directoryCount', 'services', 'pages'].sort(), 'Data Atlas active pages')
  assertSiteBinding(active, 'Data Atlas active pages')
  validateServiceRows(active.services, ['service', 'datasetVersion', 'pages'].sort(), 'Data Atlas active pages')
  if (!boundedCount(active.pages) || active.services.some(row => !boundedCount(row.pages)) || active.services.reduce((sum, row) => sum + row.pages, 0) !== active.pages) throw new Error('Data Atlas active page counts are invalid')
  const serviceBindings = rows => rows.map(({ service, datasetVersion, pages }) => ({ service, datasetVersion, pages })).sort((a, b) => a.service.localeCompare(b.service))
  if (JSON.stringify(serviceBindings(immutable.services)) !== JSON.stringify(serviceBindings(active.services))) throw new Error('Data Atlas active pages do not match immutable artifacts')
  const seo = checks.seo
  exactKeys(seo, ['status', 'siteSha256', 'fileCount', 'directoryCount', 'services', 'pages', 'indexable'].sort(), 'Data Atlas SEO')
  assertSiteBinding(seo, 'Data Atlas SEO')
  if (![seo.services, seo.pages, seo.indexable].every(boundedCount) || seo.services !== immutable.services.length || seo.pages !== active.pages || seo.indexable > seo.pages) throw new Error('Data Atlas SEO result is invalid')
  for (const [key, label] of [['privacy', 'privacy'], ['secrets', 'secret']]) {
    const report = checks[key]
    exactKeys(report, ['status', 'siteSha256', 'fileCount', 'directoryCount', 'checkedFiles'].sort(), `Data Atlas ${label}`)
    assertSiteBinding(report, `Data Atlas ${label}`)
    if (report.status !== 'passed' || !boundedCount(report.checkedFiles) || report.checkedFiles !== artifact?.fileCount) throw new Error(`Data Atlas ${label} result is invalid`)
  }
  const performance = checks.performance
  exactKeys(performance, ['status', 'siteSha256', 'fileCount', 'directoryCount', 'services', 'versions', 'budgets', 'gzip', 'browser'].sort(), 'Data Atlas performance')
  assertSiteBinding(performance, 'Data Atlas performance')
  if (performance.services !== immutable.services.length || performance.versions !== immutable.services.length || JSON.stringify(performance.budgets) !== JSON.stringify(PERFORMANCE_BUDGETS)) throw new Error('Data Atlas performance summary is invalid')
  exactKeys(performance.gzip, ['searchIndexes', 'resultShards', 'detailRecords', 'hubJavaScript'].sort(), 'Data Atlas gzip')
  for (const values of Object.values(performance.gzip)) if (!Array.isArray(values) || values.length > 20_000 || values.some(value => !boundedCount(value))) throw new Error('Data Atlas gzip samples are invalid')
  exactKeys(performance.browser, ['profile', 'samples'].sort(), 'Data Atlas browser performance')
  if (JSON.stringify(performance.browser.profile) !== JSON.stringify(LOW_END_MOBILE_PROFILE)) throw new Error('Data Atlas browser profile is invalid')
  exactKeys(performance.browser.samples, ['initialInteractionMs', 'searchLatencyMs', 'peakHeapBytes', 'sampledPeakHeapBytes', 'heapSampleIntervalMs', 'artifactRequestPaths'].sort(), 'Data Atlas browser samples')
  const samples = performance.browser.samples
  if (![samples.initialInteractionMs, samples.searchLatencyMs, samples.peakHeapBytes, samples.sampledPeakHeapBytes, samples.heapSampleIntervalMs].every(value => typeof value === 'number' && Number.isFinite(value) && value >= 0)
    || samples.heapSampleIntervalMs <= 0 || samples.heapSampleIntervalMs > 10
    || !Array.isArray(samples.artifactRequestPaths) || samples.artifactRequestPaths.length < 1 || samples.artifactRequestPaths.length > 2
    || samples.artifactRequestPaths.some(value => typeof value !== 'string' || value.startsWith('/') || value.includes('?') || value.includes('#') || value.includes('..'))
    || samples.initialInteractionMs > PERFORMANCE_BUDGETS.initialInteractionMs || samples.searchLatencyMs > PERFORMANCE_BUDGETS.searchLatencyMs
    || Math.max(samples.peakHeapBytes, samples.sampledPeakHeapBytes) > PERFORMANCE_BUDGETS.peakHeapBytes) throw new Error('Data Atlas browser samples exceed budget')
  for (const report of [immutable, active, seo, checks.privacy, performance, checks.secrets]) if (report.status !== 'passed' || report.siteSha256 !== artifact?.sha256 || report.fileCount !== artifact?.fileCount || report.directoryCount !== artifact?.directoryCount) throw new Error('Data Atlas stage reports must bind the exact same site artifact')
}

export function validateV3ReleaseEvidence(evidence){
  try{return validateOperatorBenefitV3ReleaseDescriptorShape(evidence)}catch{throw new Error('v3 release gate rejected')}
}

export function validateSelectedV3Release(options,evidence){
  if(options?.mode&&options.mode!=='production-readiness')return null
  if(!evidence)throw new Error('v3 release gate rejected: selected evidence required')
  return validateV3ReleaseEvidence(evidence)
}

function validateCanonicalEvidenceSteps(evidence) {
  const canonical = buildReleasePlan({ mode: evidence.mode, siteRoot: '/canonical-site', evidencePath: '/canonical-evidence' }).steps.map(({ name }) => name)
  const observed = evidence.steps.map(({ name }) => name)
  const cleanupAllowed = evidence.mode === 'local' || evidence.mode === 'development'
  const hasCleanup = observed.at(-1) === 'cleanup-local-supabase'
  if (hasCleanup && !cleanupAllowed) throw new Error('release evidence canonical step sequence forbids cleanup in this mode')
  const executed = hasCleanup ? observed.slice(0, -1) : observed
  if (hasCleanup && executed.length <= DATA_ATLAS_STEPS.size) throw new Error('cleanup evidence is allowed only after the existing release gate starts')
  if (executed.some((name, index) => name !== canonical[index]) || executed.length > canonical.length) {
    throw new Error('release evidence must contain the canonical step sequence')
  }
  const executedRows = hasCleanup ? evidence.steps.slice(0, -1) : evidence.steps
  const failedIndexes = executedRows.flatMap((row, index) => row.status === 'failed' ? [index] : [])
  if (evidence.status === 'passed') {
    const expected = cleanupAllowed ? [...canonical, 'cleanup-local-supabase'] : canonical
    if (JSON.stringify(observed) !== JSON.stringify(expected) || evidence.steps.some(row => row.status !== 'passed')) {
      throw new Error('passed release evidence must contain the exact canonical step sequence')
    }
    return
  }
  if (failedIndexes.length > 1 || (failedIndexes.length === 1 && failedIndexes[0] !== executedRows.length - 1)) {
    throw new Error('failed release evidence must be an exact executed prefix ending at the failed step')
  }
  if (executedRows.some((row, index) => row.status !== (index === failedIndexes[0] ? 'failed' : 'passed'))) {
    throw new Error('failed release evidence step statuses are not canonical')
  }
  const cleanup = hasCleanup ? evidence.steps.at(-1) : null
  if (cleanup && !['passed', 'failed'].includes(cleanup.status)) throw new Error('cleanup evidence status is invalid')
  const primaryStep = failedIndexes.length === 1 ? executedRows.at(-1).name : cleanup?.status === 'failed' ? cleanup.name : null
  if (primaryStep !== null && evidence.failure.step !== primaryStep) throw new Error('failure evidence must identify the canonical failed step')
  if (primaryStep === null) {
    if (executed.length !== 0 || !canonical.includes(evidence.failure.step)) {
      throw new Error('failed release evidence must identify a canonical pre-execution step')
    }
  }
}

export function validateEvidence(evidence) {
  exactKeys(evidence, EVIDENCE_KEYS, 'release')
  if (evidence.schemaVersion !== 3) throw new Error('release evidence schemaVersion must be 3')
  if (!RUN_ID.test(evidence.runId)) throw new Error('release evidence runId must be a UUID')
  if (!REVISION.test(evidence.revision)) throw new Error('release evidence revision must be a full lowercase Git revision')
  if (!MODES.has(evidence.mode)) throw new Error('release evidence mode is invalid')
  if (!['passed', 'failed'].includes(evidence.status)) throw new Error('release evidence status is invalid')
  if (!validTime(evidence.startedAt) || !validTime(evidence.finishedAt)) throw new Error('release evidence timestamps must be UTC ISO timestamps')
  if (!Number.isInteger(evidence.durationMs) || evidence.durationMs < 0) throw new Error('release evidence durationMs is invalid')
  if (evidence.developmentProjectFingerprint !== null && !SHA256.test(evidence.developmentProjectFingerprint)) {
    throw new Error('release evidence developmentProjectFingerprint is invalid')
  }
  if (evidence.productionProjectFingerprint !== null && !SHA256.test(evidence.productionProjectFingerprint)) {
    throw new Error('release evidence productionProjectFingerprint is invalid')
  }
  if (evidence.mode === 'local' && (evidence.developmentProjectFingerprint !== null || evidence.productionProjectFingerprint !== null)) {
    throw new Error('local release evidence must not contain hosted project fingerprints')
  }
  if (evidence.mode === 'development' && (evidence.developmentProjectFingerprint === null || evidence.productionProjectFingerprint !== null)) {
    throw new Error('development release evidence must contain only the development project fingerprint')
  }
  if (evidence.mode === 'production-readiness' && (
    evidence.developmentProjectFingerprint === null
    || evidence.productionProjectFingerprint === null
    || evidence.developmentProjectFingerprint === evidence.productionProjectFingerprint
  )) {
    throw new Error('production-readiness release evidence must contain distinct development and production project fingerprints')
  }
  if (evidence.artifactManifest !== null) {
    exactKeys(evidence.artifactManifest, ARTIFACT_MANIFEST_KEYS, 'artifact manifest')
    if (!SHA256.test(evidence.artifactManifest.sha256)
      || !Number.isSafeInteger(evidence.artifactManifest.fileCount)
      || evidence.artifactManifest.fileCount < 1) {
      throw new Error('release evidence artifactManifest is invalid')
    }
  }
  if (evidence.dataAtlasArtifact !== null) {
    exactKeys(evidence.dataAtlasArtifact, DATA_ATLAS_ARTIFACT_KEYS, 'Data Atlas artifact')
    if (!SHA256.test(evidence.dataAtlasArtifact.sha256)
      || !Number.isSafeInteger(evidence.dataAtlasArtifact.fileCount)
      || evidence.dataAtlasArtifact.fileCount < 1
      || !Number.isSafeInteger(evidence.dataAtlasArtifact.directoryCount)
      || evidence.dataAtlasArtifact.directoryCount < 1) {
      throw new Error('release evidence dataAtlasArtifact is invalid')
    }
  }
  if (evidence.status === 'passed' && evidence.dataAtlasArtifact === null) {
    throw new Error('passed Data Atlas release evidence requires an artifact binding')
  }
  validateDataAtlasChecks(evidence.dataAtlasChecks, evidence.revision, evidence.dataAtlasArtifact, evidence.status, evidence.artifactManifest)
  if (evidence.databaseTests !== null) {
    exactKeys(evidence.databaseTests, DATABASE_TESTS_KEYS, 'database tests')
    if (!Array.isArray(evidence.databaseTests.steps) || evidence.databaseTests.steps.length === 0) {
      throw new Error('release evidence databaseTests steps are invalid')
    }
    let total = 0
    const names = new Set()
    for (const item of evidence.databaseTests.steps) {
      exactKeys(item, DATABASE_TEST_KEYS, 'database test')
      if (!DATABASE_TEST_STEPS.has(item.name) || !Number.isSafeInteger(item.count) || item.count < 0) {
        throw new Error('release evidence database test count is invalid')
      }
      if (names.has(item.name)) throw new Error('release evidence database test names must be unique')
      names.add(item.name)
      if (MANDATORY_DATABASE_TEST_STEPS.has(item.name) && item.count === 0) {
        throw new Error('release evidence mandatory database test counts must be greater than zero')
      }
      total += item.count
      if (!Number.isSafeInteger(total)) throw new Error('release evidence database test total is invalid')
    }
    if (evidence.databaseTests.total !== total) throw new Error('release evidence databaseTests total is invalid')
  }
  if (evidence.status === 'passed' && evidence.mode !== 'production-readiness') {
    if (evidence.databaseTests === null) {
      throw new Error('passed local or development release evidence requires databaseTests')
    }
    const names = evidence.databaseTests.steps.map(({ name }) => name)
    for (const required of MANDATORY_DATABASE_TEST_STEPS) {
      if (names.filter((name) => name === required).length !== 1) {
        throw new Error(`passed local or development release evidence requires database test ${required} exactly once`)
      }
    }
  }
  if (evidence.mode !== 'production-readiness') {
    if (evidence.readinessEvidence !== null) throw new Error('non-production release readinessEvidence must be null')
  } else if (evidence.status === 'failed' && evidence.readinessEvidence === null) {
    // Failed validation has no trustworthy source set to publish.
  } else {
    exactKeys(evidence.readinessEvidence, READINESS_EVIDENCE_KEYS, 'readiness')
    const readiness = evidence.readinessEvidence
    exactKeys(readiness.localE2e, LOCAL_READINESS_OUTPUT_KEYS, 'local E2E readiness')
    exactKeys(readiness.developmentIntegration, DEVELOPMENT_READINESS_OUTPUT_KEYS, 'development integration readiness')
    exactKeys(readiness.productionBackup, PRODUCTION_BACKUP_READINESS_OUTPUT_KEYS, 'production backup readiness')
    for (const item of Object.values(readiness)) {
      if (item.revision !== evidence.revision || !validTime(item.finishedAt)) {
        throw new Error('release readiness evidence revision or finishedAt is invalid')
      }
    }
    if (readiness.developmentIntegration.projectFingerprint !== evidence.developmentProjectFingerprint
      || readiness.productionBackup.projectFingerprint !== evidence.productionProjectFingerprint) {
      throw new Error('release readiness evidence project fingerprint is invalid')
    }
    if (!SHA256.test(readiness.productionBackup.backupChecksum)) {
      throw new Error('release readiness evidence backupChecksum is invalid')
    }
  }
  if (!Array.isArray(evidence.steps)) throw new Error('release evidence steps must be an array')
  for (const item of evidence.steps) {
    exactKeys(item, STEP_EVIDENCE_KEYS, 'step')
    if (typeof item.name !== 'string' || !['passed', 'failed'].includes(item.status)) throw new Error('step evidence status is invalid')
    if (!validTime(item.startedAt) || !validTime(item.finishedAt)) throw new Error('step evidence timestamps are invalid')
    if (!Number.isInteger(item.durationMs) || item.durationMs < 0) throw new Error('step evidence durationMs is invalid')
  }
  if (evidence.status === 'passed' && evidence.failure !== null) throw new Error('passed release evidence must not contain failure evidence')
  if (evidence.status === 'failed') {
    exactKeys(evidence.failure, FAILURE_EVIDENCE_KEYS, 'failure')
    if (![evidence.failure.step, evidence.failure.kind, evidence.failure.message].every((value) => typeof value === 'string' && value.length > 0)) {
      throw new Error('failure evidence values are invalid')
    }
  }
  validateCanonicalEvidenceSteps(evidence)
  return evidence
}

class ReleaseFailure extends Error {
  constructor(stepName, kind, message) {
    super(message)
    this.stepName = stepName
    this.kind = kind
  }
}

function timestamp(clock) {
  const value = clock()
  if (!(value instanceof Date) || Number.isNaN(value.valueOf())) throw new Error('clock must return a valid Date')
  return value
}

async function readBoundedFile(filesystem, filePath, limit) {
  if (typeof filesystem.open !== 'function') {
    const contents = Buffer.from(await filesystem.readFile(filePath))
    if (contents.length > limit) throw new Error('file exceeds byte limit')
    return contents
  }
  const handle = await filesystem.open(filePath, 'r')
  try {
    const fileStat = await handle.stat()
    if (!fileStat.isFile() || fileStat.size > limit) throw new Error('file exceeds byte limit')
    const contents = Buffer.alloc(limit + 1)
    let offset = 0
    while (offset < contents.length) {
      const { bytesRead } = await handle.read(contents, offset, contents.length - offset, null)
      if (bytesRead === 0) break
      offset += bytesRead
    }
    if (offset > limit) throw new Error('file exceeds byte limit')
    return contents.subarray(0, offset)
  } finally {
    await handle.close()
  }
}

export function validateManifestBytes(contents) {
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(contents)
  } catch {
    throw new Error('reproducibility manifest must be valid UTF-8')
  }
  if (!text.endsWith('\n')) throw new Error('reproducibility manifest must use canonical newline-terminated records')
  const lines = text.slice(0, -1).split('\n')
  if (lines.length === 0 || lines.some((line) => line.length === 0)) {
    throw new Error('reproducibility manifest must contain at least one file')
  }
  let previousPath
  for (const line of lines) {
    const match = /^([a-f0-9]{64})  (\.\/.+)$/.exec(line)
    if (!match) throw new Error('reproducibility manifest record is not canonical sha256sum output')
    const relativePath = match[2]
    const segments = relativePath.slice(2).split('/')
    if (relativePath.includes('\\') || segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
      throw new Error('reproducibility manifest path is unsafe')
    }
    if (previousPath !== undefined && Buffer.compare(Buffer.from(previousPath), Buffer.from(relativePath)) >= 0) {
      throw new Error('reproducibility manifest paths must be unique and LC_ALL=C sorted')
    }
    previousPath = relativePath
  }
  return lines.length
}

// Compare the two bounded build manifests and derive only public metadata.
export function parseReproducibilityManifests(first, second) {
  const firstBytes = Buffer.from(first)
  const secondBytes = Buffer.from(second)
  if (!firstBytes.equals(secondBytes)) throw new Error('reproducibility manifests do not match')
  const fileCount = validateManifestBytes(firstBytes)
  return { sha256: createHash('sha256').update(firstBytes).digest('hex'), fileCount }
}

export function validateReadinessInput(evidence, expected, revision, now) {
  exactKeys(evidence, expected.keys, expected.label)
  if (evidence.schemaVersion !== 1) throw new Error(`${expected.label} evidence schemaVersion must be 1`)
  if (evidence.type !== expected.type) throw new Error(`${expected.label} evidence type must be ${expected.type}`)
  if (evidence.mode !== expected.mode) throw new Error(`${expected.label} evidence mode must be ${expected.mode}`)
  if (evidence.status !== 'passed') throw new Error(`${expected.label} evidence status must be passed`)
  if (!REVISION.test(evidence.revision) || evidence.revision !== revision) {
    throw new Error(`${expected.label} evidence revision must match the current full revision`)
  }
  if (!validTime(evidence.finishedAt)) throw new Error(`${expected.label} evidence finishedAt must be a UTC timestamp`)
  const evidenceTime = Date.parse(evidence.finishedAt)
  if (evidenceTime > now.valueOf()) throw new Error(`${expected.label} evidence finishedAt must not be in the future`)
  if (now.valueOf() - evidenceTime > READINESS_MAX_AGE_MS) {
    throw new Error(`${expected.label} evidence must be no more than 24 hours old`)
  }
  if (expected.projectFingerprint !== undefined && evidence.projectFingerprint !== expected.projectFingerprint) {
    throw new Error(`${expected.label} evidence ${expected.identity} fingerprint does not match the approved fingerprint`)
  }
  if (expected.backupChecksum && !SHA256.test(evidence.backupChecksum ?? '')) {
    throw new Error(`${expected.label} evidence backup checksum must be a lowercase SHA-256 checksum`)
  }
}

async function validateProductionReadinessEvidence(options, filesystem, revision, now) {
  if (typeof filesystem.readFile !== 'function') {
    throw new ReleaseFailure('validate-production-readiness-evidence', 'evidence', 'production-readiness filesystem must provide readFile')
  }
  const inputs = [
    {
      path: options.localE2eEvidencePath,
      label: 'local E2E',
      type: 'local-e2e',
      mode: 'local',
      keys: LOCAL_READINESS_KEYS,
      outputKey: 'localE2e',
    },
    {
      path: options.developmentCloudIntegrationEvidencePath,
      label: 'development cloud integration',
      type: 'development-cloud-integration',
      mode: 'development',
      identity: 'development',
      projectFingerprint: options.developmentProjectFingerprint,
      keys: DEVELOPMENT_READINESS_KEYS,
      outputKey: 'developmentIntegration',
    },
    {
      path: options.productionBackupEvidencePath,
      label: 'production backup',
      type: 'production-backup',
      mode: 'production-readiness',
      identity: 'production',
      projectFingerprint: options.productionProjectFingerprint,
      backupChecksum: true,
      keys: PRODUCTION_BACKUP_READINESS_KEYS,
      outputKey: 'productionBackup',
    },
  ]

  const readinessEvidence = {}
  const boundInputs = readinessInputBindings.get(options)
  for (const expected of inputs) {
    let contents
    try {
      contents = boundInputs?.get(expected.path)
        ?? (await readBoundedFile(filesystem, expected.path, READINESS_INPUT_LIMIT)).toString('utf8')
    } catch {
      throw new ReleaseFailure(
        'validate-production-readiness-evidence',
        'evidence',
        `${expected.label} evidence could not be read from its approved path`,
      )
    }
    let evidence
    try {
      evidence = JSON.parse(contents)
    } catch {
      throw new ReleaseFailure('validate-production-readiness-evidence', 'evidence', `${expected.label} evidence must be valid JSON`)
    }
    try {
      validateReadinessInput(evidence, expected, revision, now)
    } catch (error) {
      throw new ReleaseFailure('validate-production-readiness-evidence', 'evidence', error.message)
    }
    readinessEvidence[expected.outputKey] = {
      revision: evidence.revision,
      finishedAt: evidence.finishedAt,
      ...(expected.projectFingerprint === undefined ? {} : { projectFingerprint: evidence.projectFingerprint }),
      ...(expected.backupChecksum ? { backupChecksum: evidence.backupChecksum } : {}),
    }
  }
  try {
    const selectedBytes=await readBoundedFile(filesystem,options.v3ReleaseDescriptorPath,READINESS_INPUT_LIMIT)
    const selected=JSON.parse(selectedBytes.toString('utf8'))
    validateV3ReleaseEvidence(selected)
    if(JSON.stringify(selected)!==JSON.stringify(options.v3ReleaseDescriptor))throw new Error('selected v3 release descriptor changed')
    await verifyOperatorBenefitV3ReleaseDescriptor({descriptorPath:options.v3ReleaseDescriptorPath,descriptorSha256:options.v3ReleaseDescriptorSha256,repoRoot:options.repoRoot,head:revision})
  } catch(error) {
    throw new ReleaseFailure('validate-production-readiness-evidence','evidence',error.message)
  }
  return { code: 0, readinessEvidence }
}

function safeFailure(step, result) {
  const sentinel = step.args.find((value) => /sentinel\.mjs$/.test(value))
  const subject = sentinel ?? step.name
  if (result?.timedOut) return new ReleaseFailure(step.name, 'timeout', `${subject} exceeded its bounded timeout`)
  const exit = Number.isInteger(result?.code) ? `exit code ${result.code}` : `signal ${result?.signal ?? 'unknown'}`
  return new ReleaseFailure(step.name, sentinel ? 'sentinel' : 'command', `${subject} failed with ${exit}`)
}

function validateMandatoryOrderedTranscript(stepName, result, streamValues) {
  const transcript = result?.orderedTranscript
  if (!transcript || !Array.isArray(transcript.events)
    || !Number.isSafeInteger(transcript.bytes) || transcript.bytes < 0
    || typeof transcript.truncated !== 'boolean') {
    throw new ReleaseFailure(stepName, 'evidence', `${stepName} requires a production-shaped ordered transcript`)
  }
  if (transcript.events.length > RUNNER_OUTPUT_LIMIT || transcript.truncated || transcript.bytes > RUNNER_OUTPUT_LIMIT) {
    throw new ReleaseFailure(stepName, 'evidence', `${stepName} ordered transcript is incomplete because it exceeded the byte limit`)
  }
  const reconstructed = { stdout: '', stderr: '' }
  let actualBytes = 0
  const completed = []
  const pending = { stdout: '', stderr: '' }
  let lastStream
  for (const [eventIndex, event] of transcript.events.entries()) {
    if (!event || !['stdout', 'stderr'].includes(event.stream)
      || typeof event.chunk !== 'string' || event.chunk.length === 0) {
      throw new ReleaseFailure(stepName, 'evidence', `${stepName} ordered transcript has an invalid event`)
    }
    if (lastStream && lastStream !== event.stream && pending[lastStream].length > 0) {
      const previous = transcript.events[eventIndex - 1]
      completed.push({
        stream: lastStream,
        text: pending[lastStream],
        eventIndex: eventIndex - 1,
        offset: previous.chunk.length - 1,
        terminated: false,
      })
      pending[lastStream] = ''
    }
    lastStream = event.stream
    actualBytes += Buffer.byteLength(event.chunk)
    reconstructed[event.stream] += event.chunk
    for (let offset = 0; offset < event.chunk.length; offset += 1) {
      const character = event.chunk[offset]
      pending[event.stream] += character
      if (character === '\n') {
        completed.push({
          stream: event.stream,
          text: pending[event.stream].slice(0, -1).replace(/\r$/, ''),
          eventIndex,
          offset,
          terminated: true,
        })
        pending[event.stream] = ''
      }
    }
  }
  if (actualBytes !== transcript.bytes
    || reconstructed.stdout.replaceAll('\r\n', '\n') !== streamValues[0]
    || reconstructed.stderr.replaceAll('\r\n', '\n') !== streamValues[1]) {
    throw new ReleaseFailure(stepName, 'evidence', `${stepName} ordered transcript does not match captured streams`)
  }
  const summaries = completed.filter(line => /^\s*Tests=.*?\s*$/.test(line.text))
  if (summaries.length !== 1) {
    throw new ReleaseFailure(stepName, 'evidence', `${stepName} ordered transcript must contain exactly one Tests=<integer> summary`)
  }
  const summary = summaries[0]
  if (summary.stream !== 'stdout' || !summary.terminated) {
    throw new ReleaseFailure(stepName, 'evidence', `${stepName} Tests=<integer> summary must be a complete line emitted on stdout`)
  }
  const summaryEvent = transcript.events[summary.eventIndex]
  const hasLaterBytes = summary.offset + 1 < summaryEvent.chunk.length
    || transcript.events.slice(summary.eventIndex + 1).some(event => event.chunk.length > 0)
  if (hasLaterBytes || pending.stdout.length > 0 || pending.stderr.length > 0
    || completed.at(-1) !== summary) {
    throw new ReleaseFailure(stepName, 'evidence', `${stepName} Tests=<integer> summary must be the unique final ordered transcript line`)
  }
}

export function databaseTestCount(stepName, result) {
  const streamValues = ['stdout', 'stderr'].map((name) => {
    const value = String(result?.[name] ?? '')
    const metadata = result?.streamMetadata?.[name]
    if (metadata?.truncated === true
      || (Number.isSafeInteger(metadata?.bytes) && metadata.bytes > RUNNER_OUTPUT_LIMIT)
      || Buffer.byteLength(value) > RUNNER_OUTPUT_LIMIT) {
      throw new ReleaseFailure(stepName, 'evidence', `${stepName} output is incomplete because ${name} was truncated`)
    }
    const normalized = value.replaceAll('\r\n', '\n')
    if (/[\r\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\p{Cf}\p{Zl}\p{Zp}]/u.test(normalized)) {
      throw new ReleaseFailure(stepName, 'evidence', `${stepName} output contains disallowed protocol control characters`)
    }
    return normalized
  })
  const streams = streamValues.map((value) => value.split('\n'))
  const lines = streams.flat()
  if (stepName === 'test-operator-benefit-importer' && streamValues[1].length !== 0) {
    throw new ReleaseFailure(stepName, 'evidence', `${stepName} strict protocol forbids every stderr event`)
  }
  if (ORDERED_TRANSCRIPT_DATABASE_STEPS.has(stepName)) {
    validateMandatoryOrderedTranscript(stepName, result, streamValues)
  }
  const standaloneSummaries = streams.flatMap((streamLines, streamIndex) =>
    streamLines.flatMap((line, lineIndex) => {
      const match = /^\s*Tests=(.*?)\s*$/.exec(line)
      return match ? [{ value: match[1], streamIndex, lineIndex }] : []
    }),
  )
  const proveSummaries = []
  const provePattern = /^\s*Files=([1-9]\d*), Tests=(\d+),\s+\d+(?:\.\d+)? wallclock secs \(\s*\d+(?:\.\d+)? usr\s+\d+(?:\.\d+)? sys \+\s+\d+(?:\.\d+)? cusr\s+\d+(?:\.\d+)? csys =\s+\d+(?:\.\d+)? CPU\)\s*$/
  const resultPattern = /^\s*Result:\s*(.*?)\s*$/
  const proveFailurePattern = /^(?:\s*not ok(?:\s+\d+)?(?:\s+-\s+.*)?\s*|\s*Test Summary Report\s*|\s*Failed \d+\/\d+ (?:test programs?|subtests?)(?:\. \d+\/\d+ subtests? failed\.)?\s*|\s*Failed tests?:\s+.+|\s*Non-zero exit status:\s+\d+\s*|\s*Parse errors?:\s+.+|\s*Dubious,\s+test returned\s+\d+.*)$/i
  const invalidProve = (detail = '') => new ReleaseFailure(
    stepName,
    'evidence',
    `${stepName} must emit a Tests=<integer> summary or valid prove aggregate summary${detail}`,
  )

  if (lines.some((line) => /^\s*Result:\s*FAIL\s*$/.test(line) || proveFailurePattern.test(line))) {
    throw invalidProve('; prove failure marker detected')
  }

  let proveBlocks = 0
  let allSuccessMarkers = 0
  let resultMarkers = 0
  for (const streamLines of streams) {
    allSuccessMarkers += streamLines.filter((line) => line.trim() === 'All tests successful.').length
    resultMarkers += streamLines.filter((line) => resultPattern.test(line)).length
    for (let index = 0; index < streamLines.length; index += 1) {
      if (!/^\s*Files=/.test(streamLines[index])) continue
      const summary = provePattern.exec(streamLines[index])
      if (!summary
        || streamLines[index - 1]?.trim() !== 'All tests successful.'
        || streamLines[index + 1]?.trim() !== 'Result: PASS') {
        throw invalidProve()
      }
      const files = Number(summary[1])
      if (!Number.isSafeInteger(files)) {
        throw new ReleaseFailure(stepName, 'evidence', `${stepName} prove Files count must be a safe integer`)
      }
      proveBlocks += 1
      proveSummaries.push(summary[2])
    }
  }

  if (allSuccessMarkers !== proveBlocks || resultMarkers !== proveBlocks) {
    if (allSuccessMarkers > 0 || resultMarkers > 0 || proveBlocks > 0) throw invalidProve('; ambiguous prove result markers')
  }

  const summaries = [...standaloneSummaries.map((summary) => summary.value), ...proveSummaries]
  if (summaries.length === 0) {
    if (MANDATORY_DATABASE_TEST_STEPS.has(stepName)) {
      throw new ReleaseFailure(stepName, 'evidence', `${stepName} must emit exactly one Tests=<integer> summary or valid prove aggregate summary`)
    }
    return undefined
  }
  if (MANDATORY_DATABASE_TEST_STEPS.has(stepName) && summaries.length !== 1) {
    throw new ReleaseFailure(stepName, 'evidence', `${stepName} must emit exactly one Tests=<integer> summary`)
  }
  if (MANDATORY_DATABASE_TEST_STEPS.has(stepName) && standaloneSummaries.length === 1) {
    const { streamIndex, lineIndex } = standaloneSummaries[0]
    // stdout/stderr chronology is unavailable, so enforce terminality only within
    // the captured stream that carries the standalone protocol summary.
    if (streams[streamIndex].slice(lineIndex + 1).some(line => line.trim() !== '')) {
      throw new ReleaseFailure(stepName, 'evidence', `${stepName} Tests=<integer> summary must be the final nonempty line in its stream`)
    }
  }
  const counts = summaries.map((summary) => {
    if (!/^\d+$/.test(summary)) {
      throw new ReleaseFailure(stepName, 'evidence', `${stepName} must emit a valid Tests=<integer> summary`)
    }
    const count = Number(summary)
    if (!Number.isSafeInteger(count)) {
      throw new ReleaseFailure(stepName, 'evidence', `${stepName} Tests count must be a safe integer`)
    }
    return count
  })
  if (new Set(counts).size !== 1) {
    throw new ReleaseFailure(stepName, 'evidence', `${stepName} emitted conflicting Tests=<integer> summaries`)
  }
  if (MANDATORY_DATABASE_TEST_STEPS.has(stepName) && counts[0] === 0) {
    throw new ReleaseFailure(stepName, 'evidence', `${stepName} Tests count must be greater than zero`)
  }
  return counts[0]
}

function cleanupStep() {
  return {
    name: 'cleanup-local-supabase',
    command: 'npm',
    args: ['--prefix', 'community-app', 'run', 'db:stop', '--', '--project-id', PROJECT_ID],
    environment: {},
  }
}

function isExecutableFile(candidate) {
  try {
    if (!statSync(candidate).isFile()) return false
    accessSync(candidate, constants.X_OK)
    return true
  } catch {
    return false
  }
}

const BROWSER_COMMANDS = [
  'chromium',
  'chromium-browser',
  'google-chrome',
  'google-chrome-stable',
]
const BROWSER_ABSOLUTE_CANDIDATES = [
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
]

export function resolveBrowserExecutable(env = process.env) {
  if (env.BENEFITS_CHROMIUM) {
    const explicit = path.resolve(env.BENEFITS_CHROMIUM)
    if (!isExecutableFile(explicit)) {
      throw new Error('BENEFITS_CHROMIUM must name an executable regular file')
    }
    return realpathSync(explicit)
  }
  const executablePaths = env.PATH?.split(path.delimiter).filter(Boolean) ?? []
  const candidates = [
    ...BROWSER_ABSOLUTE_CANDIDATES,
    ...BROWSER_COMMANDS.flatMap((command) =>
      executablePaths.map((directory) => path.join(directory, command)),
    ),
  ]
  const discovered = candidates.find(isExecutableFile)
  if (!discovered) {
    throw new Error(
      'no supported Chromium executable found; install chromium/google-chrome or set BENEFITS_CHROMIUM to an executable path',
    )
  }
  return realpathSync(discovered)
}

export function defaultExecutablePreflight(plan, repoRoot, env = process.env) {
  const executablePaths = env.PATH?.split(path.delimiter).filter(Boolean) ?? []
  const resolved = new Map()

  const commands = [...plan.steps, cleanupStep()]
    .filter((releaseStep) => releaseStep.command)
    .map((releaseStep) => releaseStep.command)
  for (const command of new Set(commands)) {
    const candidates = command === 'node'
      ? [process.execPath]
      : command.includes(path.sep)
        ? [path.isAbsolute(command) ? command : path.resolve(repoRoot, command)]
        : executablePaths.map((directory) => path.join(directory, command))
    const executable = candidates.find(isExecutableFile)
    if (!executable) {
      throw new ReleaseFailure(
        'repository-preflight',
        'preflight',
        `required release executable is unavailable: ${command}`,
      )
    }
    resolved.set(command, realpathSync(executable))
  }
  if (plan.steps.some(({ name }) => name === 'test-benefits-browser')) {
    try {
      resolved.set('BENEFITS_CHROMIUM', resolveBrowserExecutable(env))
    } catch (error) {
      throw new ReleaseFailure('repository-preflight', 'preflight', error.message)
    }
  }
  return resolved
}

async function runHostedProbes(options, dependencies) {
  const developmentUrl = dependencies.developmentUrl
  if (projectFingerprint(developmentUrl) !== options.projectFingerprint) {
    throw new ReleaseFailure('development-read-only-health', 'configuration', 'development project identity does not match the approved fingerprint')
  }
  const fetchImplementation = dependencies.fetch
  if (typeof fetchImplementation !== 'function') throw new Error('development mode requires an injected fetch implementation')
  const probes = [
    ['/auth/v1/health', 'GET'],
    ['/auth/v1/settings', 'GET'],
  ]
  for (const [pathname, method] of probes) {
    let response
    const signal = dependencies.probeSignal?.() ?? AbortSignal.timeout(dependencies.probeTimeoutMs ?? 10_000)
    try {
      response = await fetchImplementation(`${developmentUrl}${pathname}`, {
        method,
        redirect: 'error',
        signal,
      })
    } catch {
      throw new ReleaseFailure(
        'development-read-only-health',
        'hosted-probe',
        'resume the development Supabase project and retry the read-only probe',
      )
    }
    if (!response.ok) {
      if (response.status >= 500 || response.status === 404) {
        throw new ReleaseFailure(
          'development-read-only-health',
          'hosted-probe',
          'resume the development Supabase project and retry the read-only probe',
        )
      }
      throw new ReleaseFailure('development-read-only-health', 'hosted-probe', `development read-only probe failed with HTTP ${response.status}`)
    }
    let body
    try {
      body = await new Promise((resolve, reject) => {
        const abort = () => reject(signal.reason ?? new Error('hosted probe body timed out'))
        signal.addEventListener('abort', abort, { once: true })
        Promise.resolve()
          .then(async () => {
            const declared = response.headers?.get?.('content-length')
            if (declared !== null && declared !== undefined) {
              if (!/^\d+$/.test(declared) || Number(declared) > HOSTED_BODY_LIMIT) {
                throw new Error('hosted probe body exceeds byte limit')
              }
            }
            if (!response.body?.getReader) {
              const text = await response.text()
              if (Buffer.byteLength(text) > HOSTED_BODY_LIMIT) throw new Error('hosted probe body exceeds byte limit')
              return text
            }
            const reader = response.body.getReader()
            const chunks = []
            let bytes = 0
            try {
              while (true) {
                const { done, value } = await reader.read()
                if (done) break
                const chunk = Buffer.from(value)
                bytes += chunk.length
                if (bytes > HOSTED_BODY_LIMIT) {
                  await reader.cancel()
                  throw new Error('hosted probe body exceeds byte limit')
                }
                chunks.push(chunk)
              }
              return Buffer.concat(chunks, bytes).toString('utf8')
            } finally {
              reader.releaseLock()
            }
          })
          .then(resolve, reject)
          .finally(() => signal.removeEventListener('abort', abort))
      })
    } catch {
      throw new ReleaseFailure(
        'development-read-only-health',
        'hosted-probe',
        'resume the development Supabase project and retry the read-only probe',
      )
    }
    if (/project\s+(?:is\s+)?(?:paused|inactive)|(?:paused|inactive)\s+project/i.test(body)) {
      throw new ReleaseFailure(
        'development-read-only-health',
        'hosted-probe',
        'resume the development Supabase project and retry the read-only probe',
      )
    }

  }
  return { code: 0 }
}

function defaultRunner(repoRoot, signal, spawnImplementation = spawn, killGraceMs = 2_000, parentEnvironment = process.env) {
  return (releaseStep, { ignoreAbort = false } = {}) => new Promise((resolve, reject) => {
    if (releaseStep.timeoutMs !== undefined && (!Number.isSafeInteger(releaseStep.timeoutMs) || releaseStep.timeoutMs < 1 || releaseStep.timeoutMs > 10 * 60_000)) {
      reject(new Error('release step timeout is invalid'))
      return
    }
    const activeSignal = ignoreAbort ? undefined : signal
    const useProcessGroup = process.platform !== 'win32'
    const child = spawnImplementation(releaseStep.command, releaseStep.args, {
      cwd: repoRoot,
      env: buildChildEnvironment(parentEnvironment, releaseStep.environment, releaseStep.name),
      shell: false,
      detached: useProcessGroup,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = Buffer.alloc(0)
    let stderr = Buffer.alloc(0)
    let stdoutBytes = 0
    let stderrBytes = 0
    let transcriptBytes = 0
    let retainedTranscriptBytes = 0
    let transcriptTruncated = false
    const transcriptEvents = []
    let escalation
    let timeout
    let timedOut = false
    let settled = false
    const append = (current, chunk) => {
      const next = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      if (next.length >= RUNNER_OUTPUT_LIMIT) return Buffer.from(next.subarray(-RUNNER_OUTPUT_LIMIT))
      const combined = Buffer.concat([current, next])
      return combined.length > RUNNER_OUTPUT_LIMIT
        ? Buffer.from(combined.subarray(combined.length - RUNNER_OUTPUT_LIMIT))
        : combined
    }
    const appendTranscript = (stream, chunk) => {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      transcriptBytes = Math.min(Number.MAX_SAFE_INTEGER, transcriptBytes + bytes.length)
      const remaining = Math.max(0, RUNNER_OUTPUT_LIMIT - retainedTranscriptBytes)
      if (remaining > 0) {
        const portion = bytes.subarray(0, remaining)
        if (portion.length > 0) {
          transcriptEvents.push({ stream, chunk: portion.toString('utf8') })
          retainedTranscriptBytes += portion.length
        }
      }
      if (bytes.length > remaining) transcriptTruncated = true
    }
    child.stdout.on('data', (chunk) => {
      stdoutBytes = Math.min(Number.MAX_SAFE_INTEGER, stdoutBytes + Buffer.byteLength(chunk))
      stdout = append(stdout, chunk)
      appendTranscript('stdout', chunk)
    })
    child.stderr.on('data', (chunk) => {
      stderrBytes = Math.min(Number.MAX_SAFE_INTEGER, stderrBytes + Buffer.byteLength(chunk))
      stderr = append(stderr, chunk)
      appendTranscript('stderr', chunk)
    })
    const kill = (childSignal) => {
      try {
        if (useProcessGroup && Number.isInteger(child.pid) && child.pid > 0) process.kill(-child.pid, childSignal)
        else child.kill(childSignal)
      } catch (error) {
        if (error?.code !== 'ESRCH') throw error
      }
    }
    const finish = (callback) => {
      if (settled) return
      settled = true
      if (escalation && !useProcessGroup) clearTimeout(escalation)
      if (timeout) clearTimeout(timeout)
      activeSignal?.removeEventListener('abort', abort)
      callback()
    }
    const abort = () => {
      try {
        kill('SIGTERM')
      } catch (error) {
        process.emitWarning(error)
      }
      escalation ??= setTimeout(() => {
        try {
          kill('SIGKILL')
        } catch (error) {
          process.emitWarning(error)
        }
      }, killGraceMs)
    }
    activeSignal?.addEventListener('abort', abort, { once: true })
    if (releaseStep.timeoutMs !== undefined) {
      timeout = setTimeout(() => { timedOut = true; abort() }, releaseStep.timeoutMs)
    }
    child.once('error', (error) => finish(() => reject(error)))
    child.once('close', (code, childSignal) => finish(() => resolve({
      code,
      signal: childSignal,
      timedOut,
      stdout: stdout.toString('utf8'),
      stderr: stderr.toString('utf8'),
      streamMetadata: {
        stdout: { bytes: stdoutBytes, truncated: stdoutBytes > RUNNER_OUTPUT_LIMIT },
        stderr: { bytes: stderrBytes, truncated: stderrBytes > RUNNER_OUTPUT_LIMIT },
      },
      orderedTranscript: {
        events: transcriptEvents,
        bytes: transcriptBytes,
        truncated: transcriptTruncated,
      },
    })))
    if (activeSignal?.aborted) abort()
  })
}

// Execute one supplied command with the same capture and cancellation rules as the gate.
// This does not construct a release plan or authorize publication.
export function runReleaseCommand(releaseStep, { repoRoot, signal, spawnImplementation = spawn, killGraceMs = 2_000, parentEnvironment = process.env, ignoreAbort = false } = {}) {
  return defaultRunner(repoRoot, signal, spawnImplementation, killGraceMs, parentEnvironment)(releaseStep, { ignoreAbort })
}

export async function atomicReplaceBytes(evidencePath, contents, filesystem) {
  if (!(contents instanceof Uint8Array)) throw new TypeError('atomic replacement contents must be bytes')
  const temporary = path.join(path.dirname(evidencePath), `.${path.basename(evidencePath)}.${randomUUID()}.tmp`)
  try {
    await filesystem.writeFile(temporary, contents, { mode: 0o600, flag: 'wx', flush: true })
    await filesystem.rename(temporary, evidencePath)
  } catch (error) {
    try {
      await filesystem.rm?.(temporary, { force: true })
    } catch {
      // Preserve the original write or rename failure.
    }
    throw error
  }
}

async function publishEvidence(evidencePath, evidence, filesystem) {
  validateEvidence(evidence)
  await atomicReplaceBytes(evidencePath, Buffer.from(`${JSON.stringify(evidence, null, 2)}\n`), filesystem)
}

async function runReleaseGateCore(options, dependencies = {}) {
  if (dependencies.plan !== undefined) throw new Error('caller-controlled release plan is forbidden')
  const scratchRoot = path.resolve(
    dependencies.scratchRoot ?? process.env.TMPDIR ?? tmpdir(),
  )
  const clock = dependencies.clock ?? (() => new Date())
  const filesystem = dependencies.filesystem ?? { open, readFile, writeFile, rename, rm }
  const repoRoot = dependencies.repoRoot ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const revision = dependencies.revision
  if (!REVISION.test(revision ?? '')) throw new Error('runReleaseGate requires a full lowercase Git revision')
  const started = timestamp(clock)
  const runId = randomUUID()
  const buildPlan = dependencies.buildPlan ?? buildReleasePlan
  buildPlan(
    options,
    workspacePaths(path.join(scratchRoot, `${RELEASE_DIRECTORY_PREFIX}${runId}-planned`)),
  )

  const inputEvidencePaths = [
    options.localE2eEvidencePath,
    options.developmentCloudIntegrationEvidencePath,
    options.productionBackupEvidencePath,
    options.v3ReleaseDescriptorPath,
  ].filter(Boolean)
  if (inputEvidencePaths.includes(options.evidencePath)) {
    throw new Error('selected output evidence must differ from production-readiness input evidence paths')
  }
  try {
    await atomicReplaceBytes(
      options.evidencePath,
      Buffer.from('{"schemaVersion":0,"status":"invalidated"}\n'),
      filesystem,
    )
  } catch {
    throw new ReleaseFailure(
      'invalidate-release-evidence',
      'evidence',
      'could not invalidate: write an evidence tombstone failed; verify the output file is writable',
    )
  }
  try {
    await filesystem.rm(options.evidencePath, { force: true })
  } catch {
    throw new ReleaseFailure(
      'invalidate-release-evidence',
      'evidence',
      'could not invalidate existing release evidence after tombstoning; verify the output parent is writable',
    )
  }

  const parentEnvironment = dependencies.parentEnvironment ?? process.env
  const usesDefaultRunner = dependencies.runner === undefined
  const runner = dependencies.runner ?? defaultRunner(
    repoRoot,
    dependencies.signal,
    dependencies.spawn,
    dependencies.killGraceMs,
    parentEnvironment,
  )
  const injectedExecutablePreflight = dependencies.executablePreflight
  let ownedWorkspace
  let plan
  try {
    ownedWorkspace = await createReleaseWorkspace(scratchRoot, runId)
    plan = buildPlan(options, ownedWorkspace)
  } catch (error) {
    if (ownedWorkspace) {
      try {
        await cleanupReleaseWorkspace(ownedWorkspace, scratchRoot)
      } catch (cleanupError) {
        throw new Error(`${error.message}; cleanup also failed: ${cleanupError.message}`, { cause: error })
      }
    }
    throw error
  }
  const executablePreflight =
    injectedExecutablePreflight ??
    (() => defaultExecutablePreflight(plan, repoRoot, parentEnvironment))

  const steps = []
  let artifactManifest = null
  let dataAtlasArtifact = null
  const dataAtlasChecks = {}
  let readinessEvidence = null
  const databaseTestSteps = []
  let primaryFailure
  let cleanupFailure
  let existingGateStarted = false
  let resolvedExecutables

  if (usesDefaultRunner) {
    try {
      resolvedExecutables = await executablePreflight(plan, repoRoot)
    } catch (error) {
      primaryFailure = error
    }
  }

  const execute = async (releaseStep, { ignoreAbort = false } = {}) => {
    const stepStarted = timestamp(clock)
    let result
    let failure
    try {
      if (!ignoreAbort && dependencies.signal?.aborted) {
        throw new ReleaseFailure(releaseStep.name, 'signal', `release gate aborted by ${dependencies.signal.reason ?? 'signal'}`)
      }
      if (releaseStep.kind === 'internal') {
        if (releaseStep.name === 'validate-production-readiness-evidence') {
          result = await validateProductionReadinessEvidence(options, filesystem, revision, stepStarted)
          readinessEvidence = result.readinessEvidence
        } else {
          throw new ReleaseFailure(releaseStep.name, 'configuration', `unsupported internal release step: ${releaseStep.name}`)
        }
      } else {
        const resolvedStep = {
          ...releaseStep,
          command: resolvedExecutables?.get(releaseStep.command) ?? releaseStep.command,
          environment: releaseStep.name === 'test-benefits-browser'
            ? {
                ...releaseStep.environment,
                BENEFITS_CHROMIUM: resolvedExecutables?.get('BENEFITS_CHROMIUM'),
              }
            : releaseStep.environment,
        }
        result = releaseStep.name === 'development-read-only-health'
          ? await runHostedProbes(options, dependencies)
          : await runner(resolvedStep, { ignoreAbort })
      }
      if (!ignoreAbort && dependencies.signal?.aborted) {
        throw new ReleaseFailure(releaseStep.name, 'signal', `release gate aborted by ${dependencies.signal.reason ?? 'signal'}`)
      }
      if (result?.code !== 0) throw safeFailure(releaseStep, result)
      if (DATA_ATLAS_STEPS.has(releaseStep.name)) {
        let report = result.report
        if (!report) {
          try { report = JSON.parse(result.stdout?.trim() ?? '') } catch {
            throw new ReleaseFailure(releaseStep.name, 'evidence', 'Data Atlas check output is not valid JSON')
          }
        }
        const snapshot = await siteSnapshotForRelease(options.siteRoot)
        const observed = { sha256: snapshot.siteSha256, fileCount: snapshot.fileCount, directoryCount: snapshot.directoryCount }
        if (dataAtlasArtifact !== null && JSON.stringify(dataAtlasArtifact) !== JSON.stringify(observed)) throw new ReleaseFailure(releaseStep.name, 'evidence', 'site artifact changed between Data Atlas checks')
        dataAtlasArtifact = observed
        if (DATA_ATLAS_SITE_STEPS.has(releaseStep.name) && (report?.siteSha256 !== observed.sha256 || report?.fileCount !== observed.fileCount || report?.directoryCount !== observed.directoryCount)) throw new ReleaseFailure(releaseStep.name, 'evidence', 'Data Atlas check output lacks the exact artifact binding')
        const key = ({
          'verify-data-atlas-source-decisions': 'sourceDecisions',
          'verify-data-atlas-immutable-artifacts': 'immutableArtifacts',
          'verify-data-atlas-active-pages': 'activePages',
          'verify-data-atlas-seo': 'seo',
          'verify-data-atlas-privacy': 'privacy',
          'verify-data-atlas-performance': 'performance',
          'scan-data-atlas-secrets': 'secrets',
        })[releaseStep.name]
        dataAtlasChecks[key] = report
      }
      if (releaseStep.name === 'repository-preflight' && result.stdout?.trim()) {
        throw new ReleaseFailure(releaseStep.name, 'preflight', 'repository-preflight requires a clean Git working tree')
      }
      if (releaseStep.name === 'repository-preflight' && !usesDefaultRunner) {
        const preflightResult = await executablePreflight(plan, repoRoot)
        if (preflightResult instanceof Map) resolvedExecutables = preflightResult
      }
      if (DATABASE_TEST_STEPS.has(releaseStep.name)) {
        const count = databaseTestCount(releaseStep.name, result)
        if (count !== undefined) databaseTestSteps.push({ name: releaseStep.name, count })
      }
      if (releaseStep.name === 'verify-site-reproducibility') {
        const manifestRoot = plan.workspace?.manifests
        if (!manifestRoot) {
          throw new ReleaseFailure(releaseStep.name, 'configuration', 'release workspace manifests path is missing')
        }
        const manifestPaths = [
          path.join(manifestRoot, 'build-1.sha256'),
          path.join(manifestRoot, 'build-2.sha256'),
        ]
        let first
        let second
        try {
          [first, second] = await Promise.all(
            manifestPaths.map((manifestPath) => readBoundedFile(filesystem, manifestPath, MANIFEST_INPUT_LIMIT)),
          )
        } catch {
          throw new ReleaseFailure(releaseStep.name, 'evidence', 'reproducibility manifests could not be read')
        }
        try {
          artifactManifest = parseReproducibilityManifests(first, second)
        } catch (error) {
          throw new ReleaseFailure(releaseStep.name, 'evidence', error.message)
        }
        const payloadBinding = await bindReproducibleSite(plan.workspace.siteA, options.siteRoot)
        dataAtlasChecks.provenance = {
          status: 'passed',
          revision,
          ...payloadBinding,
          manifestSha256: artifactManifest.sha256,
        }
      }
      if (!ignoreAbort && dependencies.signal?.aborted) {
        throw new ReleaseFailure(releaseStep.name, 'signal', `release gate aborted by ${dependencies.signal.reason ?? 'signal'}`)
      }
    } catch (error) {
      failure = error instanceof ReleaseFailure
        ? error
        : new ReleaseFailure(releaseStep.name, 'command', `${releaseStep.name} could not be executed`)
    }
    const stepFinished = timestamp(clock)
    steps.push({
      name: releaseStep.name,
      status: failure ? 'failed' : 'passed',
      startedAt: stepStarted.toISOString(),
      finishedAt: stepFinished.toISOString(),
      durationMs: Math.max(0, stepFinished.valueOf() - stepStarted.valueOf()),
    })
    if (failure) throw failure
  }

  try {
    if (primaryFailure) throw primaryFailure
    for (const releaseStep of plan.steps) {
      if (!DATA_ATLAS_STEPS.has(releaseStep.name)) existingGateStarted = true
      await execute(releaseStep)
    }
    validateSelectedV3Release(options,options.v3ReleaseDescriptor)
  } catch (error) {
    primaryFailure = error
  } finally {
    if ((options.mode === 'local' || options.mode === 'development')
      && (!options.siteRoot || existingGateStarted)) {
      try {
        await execute(cleanupStep(), { ignoreAbort: true })
      } catch (error) {
        cleanupFailure = error
      }
    }
    if (ownedWorkspace) {
      try {
        await cleanupReleaseWorkspace(ownedWorkspace, scratchRoot)
      } catch (error) {
        cleanupFailure ??= new ReleaseFailure('cleanup-release-artifacts', 'cleanup', 'cleanup-release-artifacts could not be completed')
      }
    }
  }

  const failure = primaryFailure ?? cleanupFailure
  const finished = timestamp(clock)
  const evidence = {
    schemaVersion: 3,
    runId,
    revision,
    mode: options.mode,
    status: failure ? 'failed' : 'passed',
    startedAt: started.toISOString(),
    finishedAt: finished.toISOString(),
    durationMs: Math.max(0, finished.valueOf() - started.valueOf()),
    developmentProjectFingerprint: options.developmentProjectFingerprint ?? options.projectFingerprint ?? null,
    productionProjectFingerprint: options.productionProjectFingerprint ?? null,
    artifactManifest,
    dataAtlasArtifact,
    dataAtlasChecks: !failure && Object.keys(dataAtlasChecks).length === DATA_ATLAS_CHECK_KEYS.length ? dataAtlasChecks : null,
    databaseTests: databaseTestSteps.length > 0
      ? {
          steps: databaseTestSteps,
          total: databaseTestSteps.reduce((total, item) => total + item.count, 0),
        }
      : null,
    readinessEvidence,
    steps,
    failure: failure ? { step: failure.stepName, kind: failure.kind, message: failure.message } : null,
  }
  await publishEvidence(options.evidencePath, evidence, filesystem)

  if (failure) {
    if (primaryFailure && cleanupFailure) {
      throw new Error(`${primaryFailure.message}; cleanup also failed: ${cleanupFailure.message}`, { cause: primaryFailure })
    }
    throw failure
  }
  return evidence
}

async function runReleaseGateWithSignalsCore(options, dependencies, signalTarget = process) {
  const controller = new AbortController()
  const handlers = new Map()
  for (const signal of ['SIGINT', 'SIGTERM']) {
    const handler = () => {
      if (!controller.signal.aborted) controller.abort(signal)
    }
    handlers.set(signal, handler)
    signalTarget.on(signal, handler)
  }
  try {
    return await runReleaseGateCore(options, { ...dependencies, signal: controller.signal })
  } finally {
    for (const [signal, handler] of handlers) signalTarget.removeListener(signal, handler)
  }
}

function trustedReleaseDependencies(signal) {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  let revision
  try {
    revision = resolveRepositoryHead(repoRoot)
  } catch (error) {
    throw new Error('unable to determine release Git revision from trusted repository metadata', { cause: error })
  }
  if (!REVISION.test(revision)) throw new Error('unable to determine release Git revision from trusted repository metadata')
  return {
    repoRoot,
    revision,
    signal,
    developmentUrl: process.env.DEVELOPMENT_SUPABASE_URL,
    fetch: globalThis.fetch,
  }
}

function trustedReleaseOptionsContext() {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  let packageJson
  try {
    packageJson = JSON.parse(readFileSync(path.join(repoRoot, 'community-app/package.json'), 'utf8'))
  } catch (error) {
    throw new Error('unable to read the trusted release package configuration', { cause: error })
  }
  return {
    repoRoot,
    nodeVersion: process.versions.node,
    packageJson,
    env: process.env,
    lstatSync,
    realpathSync,
    accessSync,
  }
}

export async function runReleaseGate(options) {
  if (arguments.length !== 1) throw new Error('runReleaseGate does not accept caller-controlled dependencies')
  const validatedOptions = validateReleaseOptions(options, trustedReleaseOptionsContext())
  return runReleaseGateCore(validatedOptions, trustedReleaseDependencies())
}

export async function runReleaseGateWithSignals(options) {
  if (arguments.length !== 1) throw new Error('runReleaseGateWithSignals does not accept caller-controlled dependencies')
  const validatedOptions = validateReleaseOptions(options, trustedReleaseOptionsContext())
  return runReleaseGateWithSignalsCore(validatedOptions, trustedReleaseDependencies(), process)
}

async function main() {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const packageJson = JSON.parse(await readFile(path.join(repoRoot, 'community-app/package.json'), 'utf8'))
  const options = parseReleaseOptions(process.argv.slice(2), process.env, {
    repoRoot,
    nodeVersion: process.versions.node,
    packageJson,
    lstatSync,
    realpathSync,
    accessSync,
  })
  await runReleaseGateWithSignals(options)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
