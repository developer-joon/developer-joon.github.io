#!/usr/bin/env node

import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { chmodSync, closeSync, cpSync, openSync, linkSync, lstatSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { open as openFile, readFile as readFileAsync } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawn, spawnSync } from 'node:child_process'
import test from 'node:test'
import { resolveRepositoryHead } from './resolve-repository-head.mjs'
import {
  buildChildEnvironment,
  buildReleasePlan,
  atomicReplaceBytes,
  databaseTestCount,
  defaultExecutablePreflight,
  validateManifestBytes,
  validateReleaseOptions,
  parseReproducibilityManifests,
  cleanupReleaseWorkspace,
  createReleaseWorkspace,
  projectFingerprint,
  runReleaseCommand,
  resolveBrowserExecutable,
  validateEvidence,
  validateSelectedV3Release,
  validateV3ReleaseEvidence,
} from './release-gate.mjs'

// Exercise the private orchestration core without publishing a production seam.
// The generated sibling keeps relative imports exact and is removed after tests.
const releaseGateSourcePath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'release-gate.mjs')
const instrumentedReleaseGatePath = path.join(
  path.dirname(releaseGateSourcePath),
  `.release-gate.instrumented-${process.pid}-${randomUUID()}.mjs`,
)
const releaseGateSource = readFileSync(releaseGateSourcePath, 'utf8')
const coreMarker = 'async function runReleaseGateCore(options, dependencies = {}) {'
const signalCoreMarker = 'async function runReleaseGateWithSignalsCore(options, dependencies, signalTarget = process) {'
const trustedDependenciesMarker = 'function trustedReleaseDependencies(signal) {'
assert.equal(releaseGateSource.split(coreMarker).length, 2, 'private release core marker must remain exact')
assert.equal(releaseGateSource.split(signalCoreMarker).length, 2, 'private signal core marker must remain exact')
assert.equal(releaseGateSource.split(trustedDependenciesMarker).length, 2, 'private trusted dependency marker must remain exact')
writeFileSync(
  instrumentedReleaseGatePath,
  releaseGateSource
    .replace(coreMarker, `export ${coreMarker}`)
    .replace(signalCoreMarker, `export ${signalCoreMarker}`)
    .replace(trustedDependenciesMarker, `export ${trustedDependenciesMarker}`),
  { mode: 0o600, flag: 'wx' },
)
const {
  runReleaseGateCore: instrumentedRunReleaseGateCore,
  runReleaseGateWithSignalsCore: instrumentedRunReleaseGateWithSignalsCore,
  trustedReleaseDependencies: instrumentedTrustedReleaseDependencies,
  parseReleaseOptions,
} = await import(`${pathToFileURL(instrumentedReleaseGatePath).href}?test=${randomUUID()}`)
const removeInstrumentedReleaseGate = () => rmSync(instrumentedReleaseGatePath, { force: true })
process.once('exit', removeInstrumentedReleaseGate)
test.after(removeInstrumentedReleaseGate)

test('trusted release revision resolution is subprocess-free and ignores PATH git shims', () => {
  assert.doesNotMatch(releaseGateSource, /\/usr\/bin\/git|spawnSync\s*\(/)
  assert.match(releaseGateSource, /resolveRepositoryHead\(repoRoot\)/)
  const root = mkdtempSync(path.join(tmpdir(), 'release-gate-path-'))
  try {
    const bin = path.join(root, 'bin')
    const sentinel = path.join(root, 'git-invoked')
    mkdirSync(bin)
    const fakeGit = path.join(bin, 'git')
    writeFileSync(fakeGit, `#!/bin/sh\n: > "${sentinel}"\nexit 99\n`, { mode: 0o700 })
    const repository = path.resolve(import.meta.dirname, '..')
    const expected = resolveRepositoryHead(repository)
    const previousPath = process.env.PATH
    process.env.PATH = `${bin}:${previousPath ?? ''}`
    try {
      assert.equal(instrumentedTrustedReleaseDependencies().revision, expected)
    } finally {
      if (previousPath === undefined) delete process.env.PATH
      else process.env.PATH = previousPath
    }
    assert.throws(() => lstatSync(sentinel), { code: 'ENOENT' })
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('release revision resolver reads linked-worktree HEAD from bounded metadata', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'release-gate-linked-head-'))
  try {
    const repository = path.join(root, 'repo')
    const common = path.join(root, 'main.git')
    const gitDirectory = path.join(common, 'worktrees', 'release')
    const commit = '7'.repeat(40)
    mkdirSync(repository)
    mkdirSync(path.join(common, 'refs', 'heads'), { recursive: true })
    mkdirSync(gitDirectory, { recursive: true })
    writeFileSync(path.join(repository, '.git'), 'gitdir: ../main.git/worktrees/release\n')
    writeFileSync(path.join(gitDirectory, 'commondir'), '../..\n')
    writeFileSync(path.join(gitDirectory, 'HEAD'), 'ref: refs/heads/main\n')
    writeFileSync(path.join(common, 'refs', 'heads', 'main'), `${commit}\n`)
    assert.equal(resolveRepositoryHead(repository), commit)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

async function runChild(command, args, options = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'release-child-'))
  const outputPath = path.join(root, 'stdout')
  const errorPath = path.join(root, 'stderr')
  const out = openSync(outputPath, 'w')
  const err = openSync(errorPath, 'w')
  try {
    const result = await new Promise((resolve, reject) => {
      const child = spawn(command, args, { cwd: options.cwd, env: options.env, stdio: ['ignore', out, err] })
      const timer = options.timeout ? setTimeout(() => child.kill('SIGKILL'), options.timeout) : undefined
      child.once('error', reject)
      child.once('close', (status, signal) => { clearTimeout(timer); resolve({ status, signal }) })
    })
    return { ...result, stdout: readFileSync(outputPath, 'utf8'), stderr: readFileSync(errorPath, 'utf8') }
  } finally {
    closeSync(out)
    closeSync(err)
    rmSync(root, { recursive: true, force: true })
  }
}

async function runReleaseGate(options, dependencies = {}) {
  // Legacy unit tests may describe the focused steps they care about, but only
  // the production gate is allowed to choose the authoritative release plan.
  if (dependencies.plan !== undefined) {
    dependencies.fixturePlanNames = new Set(dependencies.plan.steps
      .filter(step => step.fixtureDatabaseCount === undefined)
      .map(step => step.name))
    delete dependencies.plan
  }
  return instrumentedRunReleaseGateCore(options, dependencies)
}


test('release gate accepts only the bounded v3 priority lane',()=>{
  const evidence=structuredClone(V3_RELEASE_EVIDENCE)
  assert.deepEqual(validateV3ReleaseEvidence(evidence),evidence)
  for(const mutate of [x=>x.schema='wrong',x=>x.workspace_root='relative',x=>x.inputs_sha256='A'.repeat(64),x=>x.rpc.extra=true,x=>x.head='A'.repeat(40)]){const bad=structuredClone(evidence);mutate(bad);assert.throws(()=>validateV3ReleaseEvidence(bad),/v3 release gate/)}
})

test('production execution cannot bypass selected v3 evidence',()=>{
  assert.throws(()=>validateSelectedV3Release({},undefined),/v3 release gate/)
  assert.throws(()=>validateSelectedV3Release({requireV3Evidence:true},{status:'legacy'}),/v3 release gate/)
})


const ENGINE = '^24.15.0'
const DEVELOPMENT_REF = 'abcdefghijklmnopqrst'
const PRODUCTION_REF = 'zyxwvutsrqponmlkjihg'
const DEVELOPMENT_URL = `https://${DEVELOPMENT_REF}.supabase.co`
const PRODUCTION_URL = `https://${PRODUCTION_REF}.supabase.co`
const V3_RELEASE_EVIDENCE=(()=>{const leaf=name=>({path:`/external/${name}`,sha256:'0'.repeat(64)});return{schema:'operator-benefit-v3-release-execution/v1',workspace_root:'/external/workspace',handoff_root:'/external/handoff',inputs_sha256:'1'.repeat(64),head:'0'.repeat(40),rpc:leaf('rpc'),dom:leaf('dom')}})()
const MANDATORY_DATABASE_COUNTS = [
  { name: 'test-benefit-title-upgrade', count: 4 },
  { name: 'test-benefit-seed-importer', count: 7 },
  { name: 'test-opendart-benefit-importer', count: 1 },
  { name: 'test-operator-benefit-importer', count: 42 },
  { name: 'test-database', count: 1146 },
]
const MANDATORY_DATABASE_TOTAL = MANDATORY_DATABASE_COUNTS.reduce((total, item) => total + item.count, 0)
const LOCAL_STEP_NAMES = [
  'repository-preflight',
  'verify-benefit-claims-release',
  'verify-operator-benefit-release',
  'check-benefit-seed-generation',
  'verify-benefit-seed',
  'check-opendart-benefit-generation',
  'verify-opendart-benefit-directory',
  'start-local-supabase',
  'reset-local-database',
  'test-benefit-title-upgrade',
  'test-benefit-seed-importer',
  'test-opendart-benefit-importer',
  'test-operator-benefit-importer',
  'test-storage-upgrade',
  'test-public-listing-upgrade',
  'test-community-snapshot-upgrade',
  'test-public-attachment-integration',
  'test-database',
  'lint-database',
  'check-nts-edge-function',
  'test-nts-edge-function',
  'fmt-nts-edge-functions',
  'frontend-check',
  'frontend-build',
  'test-node-scripts',
  'build-site-a',
  'build-site-b',
  'verify-site-a',
  'verify-site-b',
  'verify-site-reproducibility',
  'test-benefits-browser',
  'local-e2e',
]
const DATA_ATLAS_STEP_NAMES = [
  'verify-data-atlas-source-decisions',
  'verify-data-atlas-immutable-artifacts',
  'verify-data-atlas-active-pages',
  'verify-data-atlas-seo',
  'verify-data-atlas-privacy',
  'verify-data-atlas-performance',
  'scan-data-atlas-secrets',
]
const PRODUCTION_BUILD_BINDING_STEP_NAMES = ['repository-preflight', 'build-site-a', 'build-site-b', 'verify-site-a', 'verify-site-b', 'verify-site-reproducibility']

function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), 'release-gate-test-'))
  const repoRoot = path.join(root, 'repo')
  const evidenceRoot = path.join(root, 'evidence')
  const siteRoot = path.join(root, 'final-site')
  mkdirSync(repoRoot)
  mkdirSync(evidenceRoot, { mode: 0o700 })
  mkdirSync(siteRoot)
  const readinessEvidence = {
    local: path.join(evidenceRoot, 'local-e2e.json'),
    development: path.join(evidenceRoot, 'development-cloud-integration.json'),
    backup: path.join(evidenceRoot, 'production-backup.json'),
    v3: path.join(evidenceRoot, 'release', 'descriptor.json'),
  }
  mkdirSync(path.dirname(readinessEvidence.v3),{recursive:true})
  for (const evidencePath of Object.values(readinessEvidence)) writeFileSync(evidencePath, '{}\n')
  writeFileSync(readinessEvidence.v3,JSON.stringify(V3_RELEASE_EVIDENCE)+'\n')
  const context = {
    repoRoot,
    nodeVersion: '24.15.0',
    packageJson: { engines: { node: ENGINE } },
    lstatSync,
    realpathSync,
  }
  return {
    root,
    repoRoot,
    siteRoot,
    evidence: path.join(evidenceRoot, 'release.json'),
    readinessEvidence,
    context,
    close: () => rmSync(root, { recursive: true, force: true }),
  }
}

function parse(argv = [], env = {}, updateContext = {}) {
  const state = fixture()
  try {
    const resolvedEnv = Object.fromEntries(Object.entries(env).map(([name, value]) => [
      name,
      value === '$LOCAL_EVIDENCE'
        ? state.readinessEvidence.local
        : value === '$DEVELOPMENT_EVIDENCE'
          ? state.readinessEvidence.development
          : value === '$BACKUP_EVIDENCE'
            ? state.readinessEvidence.backup
            : value === '$V3_EVIDENCE'
              ? state.readinessEvidence.v3
              : value === '$HANDOFF_ROOT'
                ? path.dirname(path.dirname(state.readinessEvidence.v3))
            : value,
    ]))
    const mappedArgv = (argv.length === 0 ? ['--evidence', state.evidence] : argv.map((value) => value === '$EVIDENCE' ? state.evidence : value === '$SITE_ROOT' ? state.siteRoot : value))
    if (!mappedArgv.includes('--site-root')) mappedArgv.unshift('--site-root', state.siteRoot)
    return parseReleaseOptions(
      mappedArgv,
      resolvedEnv,
      { ...state.context, ...updateContext },
    )
  } finally {
    state.close()
  }
}

function productionEnv(overrides = {}) {
  return {
    DEVELOPMENT_PROJECT_FINGERPRINT: projectFingerprint(DEVELOPMENT_URL),
    PRODUCTION_PROJECT_FINGERPRINT: projectFingerprint(PRODUCTION_URL),
    LOCAL_E2E_EVIDENCE_PATH: '$LOCAL_EVIDENCE',
    DEVELOPMENT_CLOUD_INTEGRATION_EVIDENCE_PATH: '$DEVELOPMENT_EVIDENCE',
    PRODUCTION_BACKUP_EVIDENCE_PATH: '$BACKUP_EVIDENCE',
    OPERATOR_PRIORITY_HANDOFF_ROOT: '$HANDOFF_ROOT',
    OPERATOR_BENEFIT_V3_RELEASE_DESCRIPTOR_PATH: '$V3_EVIDENCE',
    OPERATOR_BENEFIT_V3_RELEASE_DESCRIPTOR_SHA256: createHash('sha256').update(`${JSON.stringify(V3_RELEASE_EVIDENCE)}\n`).digest('hex'),
    ALLOW_PRODUCTION_READINESS: '1',
    ...overrides,
  }
}

test('defaults to local mode and builds the exact ordered local plan', () => {
  const options = parse()
  assert.equal(options.mode, 'local')
  assert.deepEqual(buildReleasePlan(options).steps.map(({ name }) => name), [...DATA_ATLAS_STEP_NAMES, ...LOCAL_STEP_NAMES])
})

test('site root is mandatory in every mode and must be a canonical external real directory', () => {
  const options = parse(['--site-root', '$SITE_ROOT', '--evidence', '$EVIDENCE'])
  assert.equal(path.basename(options.siteRoot), 'final-site')
  const missing = fixture()
  try { assert.throws(() => parseReleaseOptions(['--evidence', missing.evidence], {}, missing.context), /--site-root.*required/i) } finally { missing.close() }
  assert.throws(() => parse(['--site-root', 'relative', '--evidence', '$EVIDENCE']), /site root.*absolute/i)
  assert.throws(() => parse(['--site-root', '$EVIDENCE', '--evidence', '$EVIDENCE']), /site root.*directory/i)
})

test('site root rejects repository paths and every symlink component', () => {
  const state = fixture()
  try {
    const inRepository = path.join(state.repoRoot, 'site')
    mkdirSync(inRepository)
    assert.throws(() => parseReleaseOptions(['--site-root', inRepository, '--evidence', state.evidence], {}, state.context), /outside the repository/i)
    const link = path.join(state.root, 'site-link')
    symlinkSync(state.siteRoot, link, 'dir')
    assert.throws(() => parseReleaseOptions(['--site-root', link, '--evidence', state.evidence], {}, state.context), /symlink/i)
    const linkedParent = path.join(state.root, 'linked-parent')
    const realParent = path.join(state.root, 'real-parent')
    mkdirSync(path.join(realParent, 'site'), { recursive: true })
    symlinkSync(realParent, linkedParent, 'dir')
    assert.throws(() => parseReleaseOptions(['--site-root', path.join(linkedParent, 'site'), '--evidence', state.evidence], {}, state.context), /symlink/i)
  } finally { state.close() }
})

test('resolved option validation rejects noncanonical evidence paths through symlinked parents', () => {
  const state = fixture()
  try {
    const linkedEvidenceRoot = path.join(state.root, 'linked-evidence')
    symlinkSync(path.dirname(state.evidence), linkedEvidenceRoot, 'dir')
    assert.throws(() => validateReleaseOptions({
      mode: 'local',
      evidencePath: path.join(linkedEvidenceRoot, path.basename(state.evidence)),
      requiredNodeVersion: '24.15.0',
      siteRoot: state.siteRoot,
    }, state.context), /evidence.*canonical/i)
  } finally { state.close() }
})

test('resolved option validation independently enforces environment-derived mode authority', () => {
  const state = fixture()
  try {
    const developmentOptions = {
      mode: 'development',
      evidencePath: state.evidence,
      requiredNodeVersion: '24.15.0',
      siteRoot: state.siteRoot,
      projectFingerprint: projectFingerprint(DEVELOPMENT_URL),
    }
    assert.throws(() => validateReleaseOptions(developmentOptions, {
      ...state.context,
      env: { DEVELOPMENT_SUPABASE_URL: DEVELOPMENT_URL },
    }), /ALLOW_DEVELOPMENT_CLOUD_READS/i)
    assert.throws(() => validateReleaseOptions(developmentOptions, {
      ...state.context,
      env: {
        DEVELOPMENT_SUPABASE_URL: PRODUCTION_URL,
        ALLOW_DEVELOPMENT_CLOUD_READS: '1',
      },
    }), /fingerprint|identity/i)
  } finally { state.close() }
})

test('site-root Data Atlas preflight is exact, ordered, read-only, and precedes the unchanged local gate', () => {
  const options = parse(['--site-root', '$SITE_ROOT', '--evidence', '$EVIDENCE'])
  const steps = buildReleasePlan(options).steps
  assert.deepEqual(steps.slice(0, DATA_ATLAS_STEP_NAMES.length).map(step => step.name), DATA_ATLAS_STEP_NAMES)
  assert.deepEqual(steps.slice(DATA_ATLAS_STEP_NAMES.length).map(step => step.name), LOCAL_STEP_NAMES)
  const serialized = steps.slice(0, DATA_ATLAS_STEP_NAMES.length)
    .map(step => [step.command, ...(step.args ?? [])].join(' ')).join('\n')
  assert.doesNotMatch(serialized, /publish|install|finalize|rename|write|pointer.*(?:set|update)/i)
  assert.equal(steps.filter(step => DATA_ATLAS_STEP_NAMES.slice(1).includes(step.name)).every(step => step.args.includes(options.siteRoot)), true)
  assert.equal(steps.slice(0, DATA_ATLAS_STEP_NAMES.length).every(step => step.timeoutMs === 120_000), true)
})

test('Data Atlas preflight failure stops before the existing release gate', async () => {
  const state = executionFixture('local')
  try {
    state.options.siteRoot = state.siteRoot
    state.dependencies.plan = buildReleasePlan(state.options)
    const calls = []
    state.dependencies.runner = async step => {
      calls.push(step.name)
      return step.name === DATA_ATLAS_STEP_NAMES[1] ? { code: 1, stdout: '', stderr: 'bounded failure' } : passingResult(step.name)
    }
    await assert.rejects(runReleaseGate(state.options, state.dependencies), /immutable-artifacts/)
    assert.deepEqual(calls, [DATA_ATLAS_STEP_NAMES[0], DATA_ATLAS_STEP_NAMES[1]])
    assert.equal(calls.includes('repository-preflight'), false)
  } finally { state.close() }
})

test('dynamic benefits seed, DB projection, and frontend boundary commands are mandatory and fixed', () => {
  const steps = buildReleasePlan(parse()).steps
  const byName = Object.fromEntries(steps.map(item => [item.name, item]))
  assert.deepEqual(byName['check-benefit-seed-generation'], {
    name: 'check-benefit-seed-generation', command: 'node',
    args: ['scripts/generate-benefit-directory-seed.mjs', '--check'], environment: {},
  })
  assert.deepEqual(byName['verify-benefit-seed'], {
    name: 'verify-benefit-seed', command: 'node',
    args: ['scripts/verify-benefit-directory-seed.mjs'], environment: {},
  })
  assert.deepEqual(byName['test-benefit-title-upgrade'].args, ['--prefix', 'community-app', 'run', 'db:test:benefit-title-upgrade'])
  assert.deepEqual(byName['test-benefit-seed-importer'].args, ['--prefix', 'community-app', 'run', 'db:test:benefit-seed-importer'])
  assert.deepEqual(byName['frontend-check'].args, ['--prefix', 'community-app', 'run', 'check'])
  assert.deepEqual(byName['frontend-build'].args, ['--prefix', 'community-app', 'run', 'build'])
  assert.ok(byName['test-node-scripts'].args.includes('scripts/verify-benefit-directory-seed.test.mjs'))
  assert.ok(steps.indexOf(byName['frontend-check']) < steps.indexOf(byName['build-site-a']))
  assert.ok(steps.indexOf(byName['frontend-build']) < steps.indexOf(byName['build-site-a']))
})

test('benefit claims release commands are mandatory, fixed argv, and run before assembly', () => {
  const steps = buildReleasePlan(parse()).steps
  const byName = Object.fromEntries(steps.map(item => [item.name, item]))
  assert.deepEqual(byName['verify-benefit-claims-release'], {
    name: 'verify-benefit-claims-release', command: 'node',
    args: ['scripts/verify-benefit-claims-release.mjs'], environment: {},
  })
  assert.deepEqual(byName['check-opendart-benefit-generation'], {
    name: 'check-opendart-benefit-generation', command: 'node',
    args: ['scripts/generate-opendart-benefit-directory.mjs', '--check', '--source', 'docs/research/company-benefits/opendart/CORPCODE.zip', '--authority', 'docs/research/company-benefits/opendart/authority.json'], environment: {},
  })
  assert.deepEqual(byName['verify-opendart-benefit-directory'], {
    name: 'verify-opendart-benefit-directory', command: 'node',
    args: ['scripts/verify-opendart-benefit-directory.mjs', '--source', 'docs/research/company-benefits/opendart/CORPCODE.zip', '--authority', 'docs/research/company-benefits/opendart/authority.json', '--bundle', 'supabase/fixtures/benefit-directory-opendart'], environment: {},
  })
  assert.deepEqual(byName['test-opendart-benefit-importer'].args, ['--prefix', 'community-app', 'run', 'db:test:opendart-benefit-importer'])
  assert.deepEqual(byName['check-nts-edge-function'].args, ['--yes', 'deno@2.9.6', 'check', '--lock=deno.lock', '--frozen-lockfile', 'supabase/functions/verify-benefit-company/index.ts', 'supabase/functions/verify-benefit-company/index.test.ts'])
  assert.deepEqual(byName['test-nts-edge-function'].args, ['--yes', 'deno@2.9.6', 'test', '--allow-env', '--allow-read', '--lock=deno.lock', '--frozen-lockfile', 'supabase/functions/verify-benefit-company/index.test.ts'])
  assert.deepEqual(byName['fmt-nts-edge-functions'].args, ['--yes', 'deno@2.9.6', 'fmt', '--check', 'supabase/functions'])
  assert.ok(byName['test-node-scripts'].args.includes('scripts/verify-benefit-claims-release.test.mjs'))
  assert.ok(steps.indexOf(byName['verify-benefit-claims-release']) < steps.indexOf(byName['build-site-a']))
})

test('operator publication verifier and importer evidence are mandatory in the shared local and development core', () => {
  const local = buildReleasePlan(parse()).steps
  const development = buildReleasePlan(parse(
    ['--mode', 'development', '--evidence', '$EVIDENCE'],
    { DEVELOPMENT_SUPABASE_URL: DEVELOPMENT_URL, ALLOW_DEVELOPMENT_CLOUD_READS: '1' },
  )).steps
  for (const steps of [local, development]) {
    const byName = Object.fromEntries(steps.map(item => [item.name, item]))
    assert.deepEqual(byName['verify-operator-benefit-release'], {
      name: 'verify-operator-benefit-release', command: 'node',
      args: ['scripts/verify-operator-benefit-release.mjs'], environment: {},
    })
    assert.deepEqual(byName['test-operator-benefit-importer'], {
      name: 'test-operator-benefit-importer', command: 'npm',
      args: ['--prefix', 'community-app', 'run', 'db:test:operator-benefit-importer'], environment: {},
    })
    assert.ok(byName['test-node-scripts'].args.includes('scripts/verify-operator-benefit-release.test.mjs'))
    assert.ok(steps.indexOf(byName['verify-operator-benefit-release']) < steps.indexOf(byName['test-operator-benefit-importer']))
    assert.equal(steps.filter(step => step.name === 'verify-operator-benefit-release').length, 1)
  }
})

test('operator importer completes cleanup before one dynamic terminal positive summary', () => {
  const script = readFileSync(path.join(path.resolve(import.meta.dirname, '..'), 'supabase/tests/operator_benefit_importer_integration.sh'), 'utf8')
  const cleanup = script.lastIndexOf('cleanup 0')
  const guard = script.lastIndexOf('(( cleanup_status == 0 )) || exit "$cleanup_status"')
  const summary = script.lastIndexOf("printf 'Tests=%d\\n' \"$tests\"")
  assert.ok(cleanup >= 0 && cleanup < guard && guard < summary)
  assert.equal(script.slice(summary).trim(), "printf 'Tests=%d\\n' \"$tests\"")
  assert.doesNotMatch(script.slice(summary), /Tests=(?:0|64)\\b/)
})

test('operator importer derives persisted cardinality from checksum-pinned bundle rows', () => {
  const script = readFileSync(path.join(path.resolve(import.meta.dirname, '..'), 'supabase/tests/operator_benefit_importer_integration.sh'), 'utf8')
  const fixtureCounts = script.indexOf('expected_persisted_counts=')
  const databaseStart = script.indexOf('"$cli" start --workdir "$repo"')
  assert.ok(fixtureCounts >= 0 && fixtureCounts < databaseStart)
  assert.match(script, /SHA256SUMS/)
  assert.match(script, /reviewed-items\.jsonl/)
  assert.match(script, /operator-publications\.jsonl/)
  assert.match(script, /operator-publication-sources\.jsonl/)
  assert.equal(script.match(/== "\$expected_persisted_counts"/g)?.length, 3)
  assert.doesNotMatch(script, /1:1:1:2:1:1/)
})

test('OpenDART importer reports PASS and count only after successful explicit cleanup', () => {
  const repoRoot = path.resolve(import.meta.dirname, '..')
  const script = readFileSync(path.join(repoRoot, 'supabase/tests/opendart_benefit_importer_integration.sh'), 'utf8')
  const cleanup = script.lastIndexOf('cleanup 0')
  const cleanupGuard = script.lastIndexOf('if (( cleanup_status != 0 )); then exit "$cleanup_status"; fi')
  const pass = script.lastIndexOf('OpenDART importer integration PASS:')
  const count = script.lastIndexOf("printf 'Tests=1\\n'")
  assert.ok(cleanup >= 0 && cleanup < cleanupGuard)
  assert.ok(cleanupGuard < pass && pass < count)
  assert.equal(script.slice(count).trim(), "printf 'Tests=1\\n'")
})

test('community package release entry forwards dynamically to root evidence validation', async () => {
  const repoRoot = path.resolve(import.meta.dirname, '..')
  const packageJson = JSON.parse(readFileSync(path.join(repoRoot, 'community-app/package.json'), 'utf8'))
  assert.equal(packageJson.scripts['release:check'], 'node ../scripts/release-gate.mjs')
  const result = await runChild('npm', ['--prefix', 'community-app', 'run', 'release:check'], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: process.env.HOME, LANG: 'C', LC_ALL: 'C' },
  })
  assert.notEqual(result.status, 0)
  assert.match(`${result.stdout}\n${result.stderr}`, /--evidence must select an output outside the repository/)
})

test('automatic release plans contain no hosted mutation or deployment command in any mode', () => {
  const modes = [
    parse(),
    parse(['--mode', 'development', '--evidence', '$EVIDENCE'], {
      DEVELOPMENT_SUPABASE_URL: DEVELOPMENT_URL,
      ALLOW_DEVELOPMENT_CLOUD_READS: '1',
    }),
    parse(['--mode', 'production-readiness', '--evidence', '$EVIDENCE'], productionEnv()),
  ]
  const forbidden = /(?:db\s+push|project-ref|functions?\s+deploy|pages\s+deploy|canary|apply-benefit-directory-seed|database_url|psql_bin)/i
  for (const options of modes) {
    for (const releaseStep of buildReleasePlan(options).steps) {
      const serialized = [releaseStep.name, releaseStep.command, ...(releaseStep.args ?? []), ...Object.keys(releaseStep.environment ?? {})].join(' ')
      assert.doesNotMatch(serialized, forbidden, `${options.mode}: ${releaseStep.name}`)
    }
  }
  assert.deepEqual(buildReleasePlan(modes[2]).steps.map(step => step.name), [...DATA_ATLAS_STEP_NAMES, ...PRODUCTION_BUILD_BINDING_STEP_NAMES, 'validate-production-readiness-evidence'])
})

test('local release plan executes real benefits browser acceptance against the built site', () => {
  const workspace = {
    root: '/private/run-1',
    siteA: '/private/run-1/site-a',
    siteB: '/private/run-1/site-b',
    manifests: '/private/run-1/manifests',
  }
  const step = buildReleasePlan(parse(), workspace).steps.find(
    ({ name }) => name === 'test-benefits-browser',
  )
  assert.deepEqual(step, {
    name: 'test-benefits-browser',
    command: 'node',
    args: [
      'scripts/check-benefits-browser.mjs',
      '/private/run-1/site-a/community',
    ],
    environment: {},
  })
})

test('browser preflight prefers an explicit executable and rejects an invalid explicit path', () => {
  const state = fixture()
  try {
    const explicit = path.join(state.root, 'explicit-chromium')
    const fallback = path.join(state.root, 'chromium')
    writeFileSync(explicit, '#!/bin/sh\n')
    writeFileSync(fallback, '#!/bin/sh\n')
    chmodSync(explicit, 0o700)
    chmodSync(fallback, 0o700)
    assert.equal(
      resolveBrowserExecutable({ BENEFITS_CHROMIUM: explicit, PATH: state.root }),
      realpathSync(explicit),
    )
    chmodSync(explicit, 0o600)
    assert.throws(
      () => resolveBrowserExecutable({ BENEFITS_CHROMIUM: explicit, PATH: state.root }),
      /BENEFITS_CHROMIUM.*executable/i,
    )
  } finally {
    state.close()
  }
})

test('browser preflight discovers a supported PATH executable or fails clearly', () => {
  const state = fixture()
  try {
    const chromium = path.join(state.root, 'chromium')
    writeFileSync(chromium, '#!/bin/sh\n')
    chmodSync(chromium, 0o700)
    assert.equal(resolveBrowserExecutable({ PATH: state.root }), realpathSync(chromium))
    unlinkSync(chromium)
    assert.throws(
      () => resolveBrowserExecutable({ PATH: state.root }),
      /supported Chromium executable.*BENEFITS_CHROMIUM/i,
    )
  } finally {
    state.close()
  }
})

test('child environment uses an exact safe allowlist and only the absolute browser override', () => {
  const sentinel = 'must-not-reach-a-child'
  const hostile = {
    PATH: '/safe/bin', HOME: '/safe/home', USER: 'operator', LOGNAME: 'operator',
    TMPDIR: '/safe/tmp', LANG: 'C.UTF-8', TZ: 'UTC', TERM: 'dumb', CI: '1',
    XDG_RUNTIME_DIR: '/safe/run', DOCKER_CONTEXT: 'rootless',
    SUPABASE_URL: sentinel, supabase_service_role_key: 'too-short',
    DATABASE_URL: sentinel, Postgres_URL: sentinel, PGHOST: sentinel,
    libpq_service: sentinel, APP_DATABASE_PASSWORD: sentinel,
    vite_public_value: sentinel, NEXT_PUBLIC_VALUE: sentinel,
    Public_VALUE: sentinel, react_app_value: sentinel,
    NODE_OPTIONS: sentinel, Bash_Env: sentinel, ENV: sentinel, CDPATH: sentinel,
    GIT_CONFIG_COUNT: sentinel, npm_config_registry: sentinel,
    NPM_CONFIG_TOKEN: sentinel, HTTPS_PROXY: sentinel, github_token: sentinel,
  }
  const browser = '/trusted/bin/chromium'
  const child = buildChildEnvironment(hostile, { BENEFITS_CHROMIUM: browser }, 'test-benefits-browser')
  assert.deepEqual(child, {
    PATH: '/safe/bin', HOME: '/safe/home', USER: 'operator', LOGNAME: 'operator',
    TMPDIR: '/safe/tmp', LANG: 'C.UTF-8', TZ: 'UTC', TERM: 'dumb', CI: '1',
    XDG_RUNTIME_DIR: '/safe/run', DOCKER_CONTEXT: 'rootless', BENEFITS_CHROMIUM: browser,
  })
  assert.equal(Object.values(child).includes(sentinel), false)
  assert.throws(() => buildChildEnvironment(hostile, { DATABASE_URL: '/absolute/but-forbidden' }), /step environment.*DATABASE_URL/i)
  assert.throws(
    () => buildChildEnvironment(hostile, { BENEFITS_CHROMIUM: browser }, 'frontend-check'),
    /only.*test-benefits-browser/i,
  )
  assert.throws(
    () => buildChildEnvironment(hostile, { BENEFITS_CHROMIUM: 'relative/chromium' }, 'test-benefits-browser'),
    /absolute.*BENEFITS_CHROMIUM|BENEFITS_CHROMIUM.*absolute/i,
  )
  const roots = JSON.stringify(['/private/review-a', '/private/review-b'])
  const credentials = {
    SUPABASE_SERVICE_ROLE_KEY: 'must-not-pass',
    DATABASE_URL: 'must-not-pass',
    GITHUB_TOKEN: 'must-not-pass',
  }
  const source = buildChildEnvironment(
    { PATH: '/safe/bin', DATA_ATLAS_REVIEW_ROOTS_JSON: roots, ...credentials },
    {},
    'verify-data-atlas-source-decisions',
  )
  assert.deepEqual(source, { PATH: '/safe/bin', DATA_ATLAS_REVIEW_ROOTS_JSON: roots })
  assert.deepEqual(buildChildEnvironment(
    { PATH: '/safe/bin', DATA_ATLAS_REVIEW_ROOTS_JSON: roots, ...credentials },
    {},
    'verify-data-atlas-seo',
  ), { PATH: '/safe/bin' })
  assert.throws(
    () => buildChildEnvironment({ PATH: '/safe/bin' }, {}, 'verify-data-atlas-source-decisions'),
    /exactly one.*DATA_ATLAS_REVIEW_ROOT/i,
  )
  assert.throws(
    () => buildChildEnvironment({ DATA_ATLAS_REVIEW_ROOT: '/one', DATA_ATLAS_REVIEW_ROOTS_JSON: roots }, {}, 'verify-data-atlas-source-decisions'),
    /exactly one.*DATA_ATLAS_REVIEW_ROOT/i,
  )
  for (const invalid of [null, 7, '', 'x'.repeat(65_537), '/private/root\nleak', '/private/root\0leak']) {
    assert.throws(
      () => buildChildEnvironment({ DATA_ATLAS_REVIEW_ROOT: invalid }, {}, 'verify-data-atlas-source-decisions'),
      /custody environment|DATA_ATLAS_REVIEW_ROOT/i,
    )
  }
})

test('release workspaces are private, isolated, and cleanup removes only its owner run', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'release-workspace-parent-'))
  try {
    const first = await createReleaseWorkspace(root)
    const second = await createReleaseWorkspace(root)
    assert.notEqual(first.root, second.root)
    assert.match(path.basename(first.root), new RegExp(first.runId))
    assert.equal(statSync(first.root).mode & 0o777, 0o700)
    assert.equal(statSync(second.root).mode & 0o777, 0o700)
    assert.deepEqual(JSON.parse(readFileSync(first.marker, 'utf8')), { runId: first.runId })
    assert.equal(statSync(first.marker).mode & 0o777, 0o600)
    assert.equal(first.identity.realpath, realpathSync(first.root))
    assert.equal(first.identity.dev, lstatSync(first.root).dev)
    assert.equal(first.identity.ino, lstatSync(first.root).ino)
    writeFileSync(path.join(second.root, 'owned-by-second'), 'keep')
    await cleanupReleaseWorkspace(first, root)
    assert.equal(lstatSync(path.join(second.root, 'owned-by-second')).isFile(), true)
    assert.throws(() => lstatSync(first.root), /ENOENT/)
    await cleanupReleaseWorkspace(second, root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('release workspace cleanup refuses a replacement inode with a copied marker', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'release-workspace-replacement-'))
  try {
    const workspace = await createReleaseWorkspace(root)
    const displaced = `${workspace.root}.displaced`
    renameSync(workspace.root, displaced)
    mkdirSync(workspace.root, { mode: 0o700 })
    writeFileSync(workspace.marker, JSON.stringify({ runId: workspace.runId }), { mode: 0o600 })
    await assert.rejects(cleanupReleaseWorkspace(workspace, root), /identity|inode|owned/i)
    assert.equal(lstatSync(workspace.root).isDirectory(), true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('release workspace cleanup never follows a replacement symlink', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'release-workspace-symlink-'))
  try {
    const workspace = await createReleaseWorkspace(root)
    const displaced = `${workspace.root}.displaced`
    const victim = path.join(root, 'victim')
    renameSync(workspace.root, displaced)
    mkdirSync(victim)
    writeFileSync(path.join(victim, 'sentinel'), 'keep')
    symlinkSync(victim, workspace.root)
    await assert.rejects(cleanupReleaseWorkspace(workspace, root), /symlink|owned|identity/i)
    assert.equal(readFileSync(path.join(victim, 'sentinel'), 'utf8'), 'keep')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('release workspace cleanup refuses a wrong ownership marker', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'release-workspace-marker-'))
  try {
    const workspace = await createReleaseWorkspace(root)
    writeFileSync(workspace.marker, JSON.stringify({ runId: randomUUID() }), { mode: 0o600 })
    await assert.rejects(cleanupReleaseWorkspace(workspace, root), /marker|owned/i)
    assert.equal(lstatSync(workspace.root).isDirectory(), true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('release workspace cleanup revalidates the quarantined inode after a rename race', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'release-workspace-race-'))
  try {
    const workspace = await createReleaseWorkspace(root)
    let replacement
    await assert.rejects(
      cleanupReleaseWorkspace(workspace, root, {
        afterQuarantine(quarantine) {
          replacement = `${quarantine}.replacement`
          renameSync(quarantine, replacement)
          mkdirSync(quarantine, { mode: 0o700 })
          writeFileSync(path.join(quarantine, path.basename(workspace.marker)), JSON.stringify({ runId: workspace.runId }), { mode: 0o600 })
        },
      }),
      /identity|inode|owned/i,
    )
    assert.equal(lstatSync(replacement).isDirectory(), true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('release workspace creation errors use descriptor-bound cleanup', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'release-workspace-create-error-'))
  const victim = path.join(root, 'victim')
  let workspaceRoot
  try {
    mkdirSync(victim)
    writeFileSync(path.join(victim, 'sentinel'), 'keep')
    await assert.rejects(
      createReleaseWorkspace(root, randomUUID(), {
        afterMarkerCreated(createdRoot) {
          workspaceRoot = createdRoot
          mkdirSync(path.join(createdRoot, 'nested'))
          writeFileSync(path.join(createdRoot, 'nested', 'owned'), 'delete')
          symlinkSync(victim, path.join(createdRoot, 'linked-victim'))
          throw new Error('injected creation failure')
        },
      }),
      /injected creation failure/i,
    )
    assert.throws(() => lstatSync(workspaceRoot), /ENOENT/)
    assert.equal(readFileSync(path.join(victim, 'sentinel'), 'utf8'), 'keep')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('release workspace cleanup preserves a nonempty late quarantine replacement', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'release-workspace-late-race-'))
  try {
    const workspace = await createReleaseWorkspace(root)
    writeFileSync(path.join(workspace.root, 'owned'), 'delete')
    let quarantine
    let displaced
    await assert.rejects(
      cleanupReleaseWorkspace(workspace, root, {
        afterWorkspaceValidation(validatedQuarantine) {
          quarantine = validatedQuarantine
          displaced = `${quarantine}.owned`
          renameSync(quarantine, displaced)
          mkdirSync(quarantine, { mode: 0o700 })
          writeFileSync(path.join(quarantine, 'sentinel'), 'keep')
        },
      }),
      /identity|inode|changed/i,
    )
    assert.equal(readFileSync(path.join(quarantine, 'sentinel'), 'utf8'), 'keep')
    assert.throws(() => lstatSync(path.join(displaced, 'owned')), /ENOENT/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('release workspace cleanup never follows a symlink child', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'release-workspace-child-symlink-'))
  try {
    const workspace = await createReleaseWorkspace(root)
    const victim = path.join(root, 'victim')
    mkdirSync(victim)
    writeFileSync(path.join(victim, 'sentinel'), 'keep')
    symlinkSync(victim, path.join(workspace.root, 'linked-victim'))
    await cleanupReleaseWorkspace(workspace, root)
    assert.equal(readFileSync(path.join(victim, 'sentinel'), 'utf8'), 'keep')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('release workspace cleanup preserves a replaced child tree', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'release-workspace-child-race-'))
  try {
    const workspace = await createReleaseWorkspace(root)
    const childRoot = path.join(workspace.root, 'child')
    mkdirSync(childRoot)
    writeFileSync(path.join(childRoot, 'owned'), 'delete')
    let child
    let displaced
    await assert.rejects(
      cleanupReleaseWorkspace(workspace, root, {
        afterDirectoryValidation(entry) {
          if (entry.name !== 'child') return
          child = entry.path
          displaced = `${entry.path}.owned`
          renameSync(entry.path, displaced)
          mkdirSync(entry.path)
          writeFileSync(path.join(entry.path, 'sentinel'), 'keep')
        },
      }),
      /identity|inode|changed/i,
    )
    assert.equal(readFileSync(path.join(child, 'sentinel'), 'utf8'), 'keep')
    assert.throws(() => lstatSync(path.join(displaced, 'owned')), /ENOENT/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('release workspace cleanup fails closed without a safe descriptor namespace', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'release-workspace-unsupported-'))
  try {
    const workspace = await createReleaseWorkspace(root)
    writeFileSync(path.join(workspace.root, 'sentinel'), 'keep')
    await assert.rejects(
      cleanupReleaseWorkspace(workspace, root, { platform: 'darwin' }),
      /Linux|descriptor namespace|unsupported/i,
    )
    assert.equal(readFileSync(path.join(workspace.root, 'sentinel'), 'utf8'), 'keep')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('release execution passes the preflight-resolved browser path explicitly', async () => {
  const state = executionFixture()
  try {
    const browser = path.join(state.root, 'resolved-chromium')
    const seen = []
    state.dependencies.plan = passingPlan('local', state.evidence, [
      'repository-preflight',
      'test-benefits-browser',
    ])
    state.dependencies.executablePreflight = async () =>
      new Map([
        ['node', process.execPath],
        ['npm', process.execPath],
        ['BENEFITS_CHROMIUM', browser],
      ])
    state.dependencies.runner = async (releaseStep) => {
      seen.push(releaseStep)
      return { code: 0, stdout: '', stderr: '' }
    }
    await runReleaseGate(state.options, state.dependencies)
    const browserStep = seen.find(({ name }) => name === 'test-benefits-browser')
    assert.equal(browserStep.environment.BENEFITS_CHROMIUM, browser)
  } finally {
    state.close()
  }
})

test('every default-runner spawn including cleanup receives the sandbox and preflight-fixed command', async () => {
  const sentinel = 'hostile-parent-secret'
  const browser = '/trusted/bin/chromium'
  const roots = JSON.stringify(['/private/a', '/private/b', '/private/c', '/private/d', '/private/e'])
  const parentEnvironment = { PATH: '/redirect-after-preflight', HOME: '/safe/home', LANG: 'C.UTF-8', DATA_ATLAS_REVIEW_ROOTS_JSON: roots, DATABASE_URL: sentinel, PgPassword: sentinel, VITE_SECRET: sentinel, NODE_OPTIONS: sentinel, GIT_SSH_COMMAND: sentinel, npm_config_token: sentinel }
  const calls = []
  const spawnImplementation = (command, args, options) => {
    calls.push({ command, args, options })
    const child = new EventEmitter()
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    child.kill = () => true
    setImmediate(() => child.emit('close', 0, null))
    return child
  }
  const steps = [
    { name: 'verify-data-atlas-source-decisions', command: '/trusted/bin/node', args: ['sources'], environment: {} },
    { name: 'check-benefit-seed-generation', command: '/trusted/bin/node', args: ['seed'], environment: {} },
    { name: 'start-local-supabase', command: '/trusted/bin/docker', args: [], environment: {} },
    ...['test-benefit-title-upgrade', 'test-benefit-seed-importer', 'test-opendart-benefit-importer', 'test-operator-benefit-importer', 'test-database', 'frontend-check'].map(name => ({ name, command: '/trusted/bin/npm', args: [name], environment: {} })),
    { name: 'test-benefits-browser', command: '/trusted/bin/node', args: ['browser'], environment: { BENEFITS_CHROMIUM: browser } },
    { name: 'cleanup-local-supabase', command: '/trusted/bin/npm', args: ['run', 'db:stop'], environment: {} },
  ]
  for (const step of steps) await runReleaseCommand(step, { repoRoot: '/tmp', parentEnvironment, spawnImplementation })
  assert.deepEqual(calls.map(call => call.command), steps.map(step => step.command))
  for (const call of calls) {
    assert.equal(Object.values(call.options.env).includes(sentinel), false)
    assert.equal(call.options.env.PATH, '/redirect-after-preflight')
    assert.equal(call.options.shell, false)
  }
  assert.equal(calls[0].options.env.DATA_ATLAS_REVIEW_ROOTS_JSON, roots)
  assert.equal(calls.slice(1).some(call => Object.hasOwn(call.options.env, 'DATA_ATLAS_REVIEW_ROOTS_JSON')), false)
  assert.equal(calls.find(call => call.args[0] === 'browser').options.env.BENEFITS_CHROMIUM, browser)
  assert.ok(calls.at(-1).args.includes('db:stop'))
})

test('development plan runs the exhaustive local core before hosted probes and its Task 16 sentinel', () => {
  const options = parse(
    ['--mode', 'development', '--evidence', '$EVIDENCE'],
    { DEVELOPMENT_SUPABASE_URL: DEVELOPMENT_URL, ALLOW_DEVELOPMENT_CLOUD_READS: '1' },
  )
  const names = buildReleasePlan(options).steps.map(({ name }) => name)
  assert.deepEqual(names, [
    ...DATA_ATLAS_STEP_NAMES,
    ...LOCAL_STEP_NAMES.slice(0, -1),
    'development-read-only-health',
    'development-integration',
  ])
  assert.equal(names.includes('local-e2e'), false)
  assert.ok(names.indexOf('development-read-only-health') > names.indexOf('verify-site-reproducibility'))
})

test('accepts only the three release modes', () => {
  for (const mode of ['local', 'development', 'production-readiness']) {
    const env = mode === 'development'
      ? { DEVELOPMENT_SUPABASE_URL: DEVELOPMENT_URL, ALLOW_DEVELOPMENT_CLOUD_READS: '1' }
      : mode === 'production-readiness'
        ? productionEnv()
        : {}
    assert.equal(parse(['--mode', mode, '--evidence', '$EVIDENCE'], env).mode, mode)
  }
  assert.throws(() => parse(['--mode', 'production', '--evidence', '$EVIDENCE']), /unsupported release mode/i)
  assert.throws(() => parse(['--mode', '', '--evidence', '$EVIDENCE']), /unsupported release mode/i)
})

test('requires the exact Node version derived from the package engine', () => {
  assert.equal(parse([], {}, { nodeVersion: '24.15.0' }).requiredNodeVersion, '24.15.0')
  for (const nodeVersion of ['23.15.0', '24.14.9', '24.15.1', '24.16.0']) {
    assert.throws(() => parse([], {}, { nodeVersion }), /requires Node 24\.15\.0 exactly/i)
  }
  assert.throws(
    () => parse([], {}, { packageJson: { engines: { node: '>=24' } } }),
    /exact pinned Node engine/i,
  )
})

test('rejects privileged Supabase credential variables and secret-key patterns without echoing values', () => {
  for (const name of [
    'SUPABASE_SERVICE_ROLE_KEY',
    'SUPABASE_SERVICE_KEY',
    'SUPABASE_DB_PASSWORD',
    'SUPABASE_ACCESS_TOKEN',
    'MY_SUPABASE_SECRET_KEY',
  ]) {
    const secret = 'sb_secret_do-not-print-this'
    assert.throws(
      () => parse([], { [name]: secret }),
      (error) => /privileged Supabase credential/i.test(error.message) && !error.message.includes(secret),
    )
  }
  assert.throws(
    () => parse([], { UNRELATED_INPUT: 'sb_secret_do-not-print-this' }),
    /secret Supabase key/i,
  )
})

test('requires evidence to resolve outside the repository and rejects symlinks', () => {
  const state = fixture()
  try {
    assert.throws(
      () => parseReleaseOptions(['--site-root', state.siteRoot, '--evidence', path.join(state.repoRoot, 'release.json')], {}, state.context),
      /outside the repository/i,
    )
    const target = path.join(path.dirname(state.evidence), 'target.json')
    symlinkSync(target, state.evidence)
    assert.throws(
      () => parseReleaseOptions(['--site-root', state.siteRoot, '--evidence', state.evidence], {}, state.context),
      /must not be a symlink/i,
    )
  } finally {
    state.close()
  }
})

test('rejects existing evidence targets that are not regular files', () => {
  const state = fixture()
  try {
    mkdirSync(state.evidence)
    assert.throws(
      () => parseReleaseOptions(['--site-root', state.siteRoot, '--evidence', state.evidence], {}, state.context),
      /must be a regular file/i,
    )
    if (process.platform === 'linux') {
      assert.throws(
        () => parseReleaseOptions(['--site-root', state.siteRoot, '--evidence', '/dev/null'], {}, state.context),
        /must be a regular file/i,
      )
    }
  } finally {
    state.close()
  }
})

test('output preflight rejects a target whose parent is not writable when access checks are available', () => {
  const state = fixture()
  try {
    const parent = path.dirname(state.evidence)
    assert.throws(
      () => parseReleaseOptions(['--site-root', state.siteRoot, '--evidence', state.evidence], {}, {
        ...state.context,
        accessSync(candidate) {
          if (candidate === parent) throw Object.assign(new Error('permission denied'), { code: 'EACCES' })
        },
      }),
      /evidence output parent.*writable/i,
    )
  } finally {
    state.close()
  }
})

test('output publication replaces swapped symlink and hardlink entries without mutating their targets', async () => {
  for (const alias of ['symlink', 'hardlink']) {
    const state = fixture()
    try {
      const victim = path.join(state.root, `${alias}-victim.json`)
      const victimContents = `private-${alias}-target\n`
      writeFileSync(victim, victimContents)
      writeFileSync(state.evidence, 'stale-success\n')
      parseReleaseOptions(['--site-root', state.siteRoot, '--evidence', state.evidence], {}, state.context)
      unlinkSync(state.evidence)
      if (alias === 'symlink') symlinkSync(victim, state.evidence)
      else linkSync(victim, state.evidence)

      const { writeFile, rename, rm } = await import('node:fs/promises')
      await atomicReplaceBytes(state.evidence, Buffer.from('replacement\n'), { writeFile, rename, rm })

      assert.equal(readFileSync(victim, 'utf8'), victimContents, alias)
      assert.equal(lstatSync(state.evidence).isSymbolicLink(), false, alias)
      assert.notEqual(statSync(state.evidence).ino, statSync(victim).ino, alias)
      assert.equal(readFileSync(state.evidence, 'utf8'), 'replacement\n', alias)
    } finally {
      state.close()
    }
  }
})

test('production readiness binds validation and bounded read to the originally opened input object', async () => {
  const state = executionFixture('production-readiness')
  try {
    const realV3 = setupRealV3Fixture(state)
    const revision = realV3.head
    const common = { schemaVersion: 1, status: 'passed', revision, finishedAt: '2026-10-02T12:00:00.000Z' }
    writeFileSync(state.readinessEvidence.local, JSON.stringify({ ...common, type: 'local-e2e', mode: 'local' }))
    writeFileSync(state.readinessEvidence.development, JSON.stringify({
      ...common,
      type: 'development-cloud-integration',
      mode: 'development',
      projectFingerprint: projectFingerprint(DEVELOPMENT_URL),
    }))
    writeFileSync(state.readinessEvidence.backup, JSON.stringify({
      ...common,
      type: 'production-backup',
      mode: 'production-readiness',
      projectFingerprint: projectFingerprint(PRODUCTION_URL),
      backupChecksum: 'b'.repeat(64),
    }))
    const options = parseReleaseOptions(
      ['--mode', 'production-readiness', '--site-root', state.siteRoot, '--evidence', state.options.evidencePath],
      {
        ...productionEnv(),
        LOCAL_E2E_EVIDENCE_PATH: state.readinessEvidence.local,
        DEVELOPMENT_CLOUD_INTEGRATION_EVIDENCE_PATH: state.readinessEvidence.development,
        PRODUCTION_BACKUP_EVIDENCE_PATH: state.readinessEvidence.backup,
        OPERATOR_PRIORITY_HANDOFF_ROOT: path.dirname(path.dirname(state.readinessEvidence.v3)),
        OPERATOR_BENEFIT_V3_RELEASE_DESCRIPTOR_PATH: state.readinessEvidence.v3,
        OPERATOR_BENEFIT_V3_RELEASE_DESCRIPTOR_SHA256: createHash('sha256').update(readFileSync(state.readinessEvidence.v3)).digest('hex'),
      },
      state.context,
    )
    const substituted = path.join(state.root, 'substituted-private-input.json')
    writeFileSync(substituted, '{"private":"must-not-be-read"}\n')
    unlinkSync(state.readinessEvidence.local)
    symlinkSync(substituted, state.readinessEvidence.local)

    state.dependencies.clock = () => new Date('2026-10-03T00:00:00.000Z')
    const evidence = await runReleaseGate(options, state.dependencies)
    assert.equal(evidence.status, 'passed')
    assert.equal(JSON.stringify(evidence).includes('must-not-be-read'), false)
  } finally {
    state.close()
  }
})

test('production readiness rejects multiply-linked input evidence', () => {
  const state = fixture()
  try {
    const alias = path.join(path.dirname(state.evidence), 'local-hardlink.json')
    linkSync(state.readinessEvidence.local, alias)
    assert.throws(
      () => parseReleaseOptions(
        ['--mode', 'production-readiness', '--site-root', state.siteRoot, '--evidence', state.evidence],
        {
          ...productionEnv(),
          LOCAL_E2E_EVIDENCE_PATH: state.readinessEvidence.local,
          DEVELOPMENT_CLOUD_INTEGRATION_EVIDENCE_PATH: state.readinessEvidence.development,
          PRODUCTION_BACKUP_EVIDENCE_PATH: state.readinessEvidence.backup,
        OPERATOR_PRIORITY_HANDOFF_ROOT: path.dirname(path.dirname(state.readinessEvidence.v3)),
        OPERATOR_BENEFIT_V3_RELEASE_DESCRIPTOR_PATH: state.readinessEvidence.v3,
        OPERATOR_BENEFIT_V3_RELEASE_DESCRIPTOR_SHA256: createHash('sha256').update(readFileSync(state.readinessEvidence.v3)).digest('hex'),
        },
        state.context,
      ),
      /single link/i,
    )
  } finally {
    state.close()
  }
})

test('development requires an exact hosted HTTPS URL and explicit cloud-read opt-in', () => {
  assert.throws(
    () => parse(['--mode', 'development', '--evidence', '$EVIDENCE']),
    /DEVELOPMENT_SUPABASE_URL/i,
  )
  assert.throws(
    () => parse(['--mode', 'development', '--evidence', '$EVIDENCE'], { DEVELOPMENT_SUPABASE_URL: DEVELOPMENT_URL }),
    /ALLOW_DEVELOPMENT_CLOUD_READS=1/i,
  )
  for (const url of [
    `http://${DEVELOPMENT_REF}.supabase.co`,
    'https://supabase.co',
    `https://${DEVELOPMENT_REF}.supabase.co/path`,
    `https://${DEVELOPMENT_REF}.supabase.co?query=1`,
    `https://${DEVELOPMENT_REF}.supabase.co:443`,
    'https://example.com',
  ]) {
    assert.throws(
      () => parse(
        ['--mode', 'development', '--evidence', '$EVIDENCE'],
        { DEVELOPMENT_SUPABASE_URL: url, ALLOW_DEVELOPMENT_CLOUD_READS: '1' },
      ),
      /https:\/\/<project-ref>\.supabase\.co/i,
    )
  }
  const options = parse(
    ['--mode', 'development', '--evidence', '$EVIDENCE'],
    { DEVELOPMENT_SUPABASE_URL: DEVELOPMENT_URL, ALLOW_DEVELOPMENT_CLOUD_READS: '1' },
  )
  assert.equal(options.projectFingerprint, projectFingerprint(DEVELOPMENT_URL))
  assert.equal('developmentUrl' in options, false, 'returned options must not retain a hosted URL')
})

test('development rejects a production project alias by URL or fingerprint', () => {
  const common = { DEVELOPMENT_SUPABASE_URL: DEVELOPMENT_URL, ALLOW_DEVELOPMENT_CLOUD_READS: '1' }
  assert.throws(
    () => parse(
      ['--mode', 'development', '--evidence', '$EVIDENCE'],
      { ...common, PRODUCTION_SUPABASE_URL: DEVELOPMENT_URL },
    ),
    /must differ from production/i,
  )
  assert.throws(
    () => parse(
      ['--mode', 'development', '--evidence', '$EVIDENCE'],
      { ...common, PRODUCTION_PROJECT_FINGERPRINT: projectFingerprint(DEVELOPMENT_URL) },
    ),
    /must differ from production/i,
  )
})

test('production readiness requires opt-in and distinct canonical project fingerprints', () => {
  const fingerprints = {
    DEVELOPMENT_PROJECT_FINGERPRINT: projectFingerprint(DEVELOPMENT_URL),
    PRODUCTION_PROJECT_FINGERPRINT: projectFingerprint(PRODUCTION_URL),
  }
  assert.throws(
    () => parse(['--mode', 'production-readiness', '--evidence', '$EVIDENCE'], fingerprints),
    /ALLOW_PRODUCTION_READINESS=1/i,
  )
  assert.throws(
    () => parse(
      ['--mode', 'production-readiness', '--evidence', '$EVIDENCE'],
      productionEnv({
        PRODUCTION_PROJECT_FINGERPRINT: fingerprints.DEVELOPMENT_PROJECT_FINGERPRINT,
      }),
    ),
    /must be distinct/i,
  )
  assert.throws(
    () => parse(
      ['--mode', 'production-readiness', '--evidence', '$EVIDENCE'],
      productionEnv({ DEVELOPMENT_PROJECT_FINGERPRINT: 'not-a-digest' }),
    ),
    /SHA-256 fingerprint/i,
  )
})

test('production readiness rejects URL and explicit fingerprint disagreements before identity comparison', () => {
  assert.throws(
    () => parse(
      ['--mode', 'production-readiness', '--evidence', '$EVIDENCE'],
      productionEnv({
        DEVELOPMENT_SUPABASE_URL: DEVELOPMENT_URL,
        DEVELOPMENT_PROJECT_FINGERPRINT: projectFingerprint(PRODUCTION_URL),
      }),
    ),
    /DEVELOPMENT_PROJECT_FINGERPRINT must match DEVELOPMENT_SUPABASE_URL/i,
  )
  assert.throws(
    () => parse(
      ['--mode', 'production-readiness', '--evidence', '$EVIDENCE'],
      productionEnv({
        DEVELOPMENT_SUPABASE_URL: DEVELOPMENT_URL,
        DEVELOPMENT_PROJECT_FINGERPRINT: projectFingerprint(DEVELOPMENT_URL),
        PRODUCTION_SUPABASE_URL: DEVELOPMENT_URL,
      }),
    ),
    /PRODUCTION_PROJECT_FINGERPRINT must match PRODUCTION_SUPABASE_URL/i,
  )
})

test('production readiness requires all three external evidence paths with actionable names', () => {
  for (const name of [
    'LOCAL_E2E_EVIDENCE_PATH',
    'DEVELOPMENT_CLOUD_INTEGRATION_EVIDENCE_PATH',
    'PRODUCTION_BACKUP_EVIDENCE_PATH',
  ]) {
    assert.throws(
      () => parse(
        ['--mode', 'production-readiness', '--evidence', '$EVIDENCE'],
        productionEnv({ [name]: undefined }),
      ),
      new RegExp(`missing production-readiness evidence.*${name}`, 'i'),
    )
  }
})

test('production readiness evidence inputs must be external regular non-symlink files', () => {
  const state = fixture()
  try {
    const base = {
      ...productionEnv(),
      LOCAL_E2E_EVIDENCE_PATH: state.readinessEvidence.local,
      DEVELOPMENT_CLOUD_INTEGRATION_EVIDENCE_PATH: state.readinessEvidence.development,
      PRODUCTION_BACKUP_EVIDENCE_PATH: state.readinessEvidence.backup,
    }
    const symlink = path.join(path.dirname(state.evidence), 'local-symlink.json')
    symlinkSync(state.readinessEvidence.local, symlink)
    for (const invalid of [
      symlink,
      state.repoRoot,
      path.join(state.repoRoot, 'inside.json'),
      path.join(path.dirname(state.evidence), 'missing.json'),
    ]) {
      if (invalid.endsWith('inside.json')) writeFileSync(invalid, '{}\n')
      assert.throws(
        () => parseReleaseOptions(
          ['--mode', 'production-readiness', '--site-root', state.siteRoot, '--evidence', state.evidence],
          { ...base, LOCAL_E2E_EVIDENCE_PATH: invalid },
          state.context,
        ),
        /LOCAL_E2E_EVIDENCE_PATH.*(?:regular file|symlink|outside|exist)/i,
      )
    }
  } finally {
    state.close()
  }
})

test('production readiness plan runs every Data Atlas stage before internal readiness validation', () => {
  const plan = buildReleasePlan(parse(
    ['--mode', 'production-readiness', '--evidence', '$EVIDENCE'],
    productionEnv(),
  ))
  assert.deepEqual(plan.steps.map(step => step.name), [...DATA_ATLAS_STEP_NAMES, ...PRODUCTION_BUILD_BINDING_STEP_NAMES, 'validate-production-readiness-evidence'])
})

test('project fingerprint hashes only the lowercase canonical Supabase project ref', () => {
  const expected = createHash('sha256').update(DEVELOPMENT_REF).digest('hex')
  assert.equal(projectFingerprint(DEVELOPMENT_URL), expected)
  assert.equal(projectFingerprint(`https://${DEVELOPMENT_REF.toUpperCase()}.supabase.co/`), expected)
  assert.doesNotMatch(projectFingerprint(DEVELOPMENT_URL), /supabase|https|\./)
  assert.throws(() => projectFingerprint('https://example.com'), /Supabase project URL/i)
})

test('local mode rejects hosted URLs and credentials rather than ignoring them', () => {
  for (const name of [
    'SUPABASE_URL',
    'SUPABASE_PUBLISHABLE_KEY',
    'VITE_SUPABASE_URL',
    'VITE_SUPABASE_PUBLISHABLE_KEY',
    'DEVELOPMENT_SUPABASE_URL',
    'PRODUCTION_SUPABASE_URL',
    'DEVELOPMENT_PROJECT_FINGERPRINT',
    'PRODUCTION_PROJECT_FINGERPRINT',
  ]) {
    assert.throws(() => parse([], { [name]: 'configured' }), /local mode rejects hosted/i)
  }
})

test('plans use recursively frozen fixed argv arrays and contain no deploying or write-capable command', () => {
  const modeEnvironments = {
    local: {},
    development: { DEVELOPMENT_SUPABASE_URL: DEVELOPMENT_URL, ALLOW_DEVELOPMENT_CLOUD_READS: '1' },
    'production-readiness': productionEnv(),
  }
  for (const [mode, env] of Object.entries(modeEnvironments)) {
    const plan = buildReleasePlan(parse(['--mode', mode, '--evidence', '$EVIDENCE'], env))
    assert.ok(Object.isFrozen(plan))
    assert.ok(Object.isFrozen(plan.steps))
    for (const step of plan.steps) {
      if (step.kind === 'internal') {
        assert.deepEqual(Object.keys(step).sort(), ['kind', 'name'])
        assert.equal(step.name, 'validate-production-readiness-evidence')
        assert.equal('command' in step, false)
        assert.equal('args' in step, false)
        assert.equal('environment' in step, false)
        assert.ok(Object.isFrozen(step))
        continue
      }
      assert.deepEqual(Object.keys(step).sort(), step.timeoutMs === undefined ? ['args', 'command', 'environment', 'name'] : ['args', 'command', 'environment', 'name', 'timeoutMs'])
      assert.equal(typeof step.command, 'string')
      assert.ok(Array.isArray(step.args))
      assert.equal(step.args.every((arg) => typeof arg === 'string'), true)
      assert.ok(Object.isFrozen(step))
      assert.ok(Object.isFrozen(step.args))
      assert.ok(Object.isFrozen(step.environment))
      const rendered = [step.command, ...step.args].join(' ')
      assert.doesNotMatch(rendered, /supabase db push|supabase functions deploy|git push|gh workflow run/i)
      assert.doesNotMatch(rendered, /(?:^|\s)(?:POST|PUT|PATCH|DELETE)(?:\s|$)/i)
      assert.doesNotMatch(rendered, /[;&|`$<>]/, 'plan must not contain shell interpolation syntax')
    }
    assert.throws(() => plan.steps.push({}), TypeError)
  }
})

function executionFixture(mode = 'local') {
  const state = fixture()
  for (const directory of ['assets', 'data', 'pages']) mkdirSync(path.join(state.siteRoot, directory))
  for (let index = 0; index < 17; index += 1) {
    const directory = ['assets', 'data', 'pages'][index % 3]
    writeFileSync(path.join(state.siteRoot, directory, `file-${String(index).padStart(2, '0')}.txt`), `release fixture ${index}\n`)
  }
  const writes = new Map()
  const renames = []
  let milliseconds = 0
  let runnerImplementation
  const dependencies = {
    revision: '7212072813f97d8c21266f5ec72a2b2bb6754967',
    clock: () => new Date(Date.UTC(2026, 9, 3, 0, 0, 0, milliseconds++)),
    filesystem: {
      open: async (file, flags) => {
        if (Object.values(state.readinessEvidence).includes(file) && dependencies.filesystem.readFile !== readFileAsync) {
          const bytes = Buffer.from(await dependencies.filesystem.readFile(file))
          let offset = 0
          return {
            stat: async () => ({ isFile: () => true, size: bytes.length }),
            read: async (buffer, start, length) => {
              const bytesRead = bytes.copy(buffer, start, offset, offset + length)
              offset += bytesRead
              return { bytesRead, buffer }
            },
            close: async () => {},
          }
        }
        return openFile(file, flags)
      },
      readFile: readFileAsync,
      writeFile: async (file, contents) => writes.set(file, contents),
      rename: async (from, to) => {
        renames.push([from, to])
        writes.set(to, writes.get(from))
        writes.delete(from)
      },
      rm: async () => {},
    },
    executablePreflight: async plan => new Map([
      ...plan.steps.filter(step => step.command).map(step => [step.command, step.command]),
      ['BENEFITS_CHROMIUM', process.execPath],
    ]),
  }
  Object.defineProperty(dependencies, 'runner', {
    configurable: true,
    enumerable: true,
    get: () => async (step, ...args) => {
      if (step.name === 'build-site-a' || step.name === 'build-site-b') {
        rmSync(step.args[0], { recursive: true, force: true })
        cpSync(state.siteRoot, step.args[0], { recursive: true })
      }
      if (step.name === 'verify-site-reproducibility') {
        mkdirSync(step.args[2], { recursive: true })
        const manifest = ['assets', 'data', 'pages'].flatMap(directory =>
          Array.from({ length: 17 }, (_, index) => ({ directory, index }))
            .filter(({ index }) => ['assets', 'data', 'pages'][index % 3] === directory)
            .map(({ index }) => {
              const relative = `${directory}/file-${String(index).padStart(2, '0')}.txt`
              const bytes = readFileSync(path.join(step.args[0], relative))
              return `${createHash('sha256').update(bytes).digest('hex')}  ./${relative}`
            }))
          .join('\n') + '\n'
        writeFileSync(path.join(step.args[2], 'build-1.sha256'), manifest)
        writeFileSync(path.join(step.args[2], 'build-2.sha256'), manifest)
      }
      if (step.fixtureDatabaseCount !== undefined) return passingResult(step.name)
      const useFocusedImplementation = runnerImplementation &&
        (dependencies.fixturePlanNames?.has(step.name) || step.name === 'cleanup-local-supabase')
      let result = useFocusedImplementation
        ? await runnerImplementation(step, ...args)
        : passingResult(step.name)
      const report = dataAtlasReport(step.name)
      if (report && result?.code === 0 && (!result.stdout?.trim() || result.stdout.trim() === JSON.stringify(report))) {
        const snapshot = await import('./verify-data-atlas-performance.mjs').then(module => module.siteSnapshotForRelease(state.siteRoot))
        result = passingResult(step.name, {
          ...result,
          stdout: `${JSON.stringify(dataAtlasReport(step.name, step.name === 'verify-data-atlas-source-decisions' ? {} : {
            siteSha256: snapshot.siteSha256,
            fileCount: snapshot.fileCount,
            directoryCount: snapshot.directoryCount,
          }))}\n`,
        })
      }
      return result
    },
    set: implementation => { runnerImplementation = implementation },
  })
  const options = {
    mode,
    evidencePath: state.evidence,
    siteRoot: state.siteRoot,
    ...(mode === 'development' ? { projectFingerprint: projectFingerprint(DEVELOPMENT_URL) } : {}),
    ...(mode === 'production-readiness'
      ? {
          developmentProjectFingerprint: projectFingerprint(DEVELOPMENT_URL),
          productionProjectFingerprint: projectFingerprint(PRODUCTION_URL),
          localE2eEvidencePath: state.readinessEvidence.local,
          developmentCloudIntegrationEvidencePath: state.readinessEvidence.development,
          productionBackupEvidencePath: state.readinessEvidence.backup,
          v3ReleaseDescriptorPath: state.readinessEvidence.v3,
          v3ReleaseDescriptorSha256: createHash('sha256').update(readFileSync(state.readinessEvidence.v3)).digest('hex'),
          v3ReleaseDescriptor: V3_RELEASE_EVIDENCE,
          repoRoot: state.repoRoot,
        }
      : {}),
  }
  return {
    ...state,
    options,
    dependencies,
    writes,
    renames,
    evidence: () => JSON.parse(writes.get(state.evidence)),
  }
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
  return JSON.stringify(value)
}

function setupRealV3Fixture(state) {
  const runGit = args => {
    const result = spawnSync('/usr/bin/git', args, { cwd: state.repoRoot, encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    return result.stdout.trim()
  }
  mkdirSync(path.join(state.repoRoot, 'scripts'), { recursive: true })
  const revisionSha256 = createHash('sha256').update('[]\n').digest('hex')
  writeFileSync(path.join(state.repoRoot, 'scripts/verify-operator-benefit-v3-release.py'), `import json,sys\nhead=sys.argv[sys.argv.index('--head')+1]\nprint(json.dumps({'schema':'operator-benefit-v3-release-verification/v1','head':head,'selected_count':235,'adjudicated_count':235,'candidate_count':0,'revision_count':0,'revision_sha256':'${revisionSha256}'},sort_keys=True,separators=(',',':')))\n`)
  runGit(['init', '-q'])
  runGit(['config', 'user.email', 'release-gate@example.invalid'])
  runGit(['config', 'user.name', 'Release Gate Test'])
  runGit(['add', 'scripts/verify-operator-benefit-v3-release.py'])
  runGit(['commit', '-qm', 'fixture'])
  const head = runGit(['rev-parse', 'HEAD'])
  const workspaceRoot = path.join(state.root, 'v3-workspace')
  const handoffRoot = path.join(state.root, 'v3-handoff')
  const releaseRoot = path.join(handoffRoot, 'release')
  mkdirSync(workspaceRoot, { mode: 0o700 })
  mkdirSync(releaseRoot, { recursive: true, mode: 0o700 })
  chmodSync(handoffRoot, 0o700)
  chmodSync(releaseRoot, 0o700)
  const proof = { schema: 'operator-benefit-v3-public-revision-proof/v1', head, revisions: [] }
  const leaves = {}
  for (const name of ['rpc', 'dom']) {
    const proofPath = path.join(handoffRoot, `${name}.json`)
    const bytes = Buffer.from(`${canonicalJson(proof)}\n`)
    writeFileSync(proofPath, bytes, { mode: 0o600 })
    chmodSync(proofPath, 0o600)
    leaves[name] = { path: proofPath, sha256: createHash('sha256').update(bytes).digest('hex') }
  }
  const descriptor = {
    schema: 'operator-benefit-v3-release-execution/v1', workspace_root: workspaceRoot, handoff_root: handoffRoot,
    inputs_sha256: '1'.repeat(64), head, rpc: leaves.rpc, dom: leaves.dom,
  }
  const descriptorPath = path.join(releaseRoot, 'descriptor.json')
  const descriptorBytes = Buffer.from(`${canonicalJson(descriptor)}\n`)
  writeFileSync(descriptorPath, descriptorBytes, { mode: 0o600 })
  chmodSync(descriptorPath, 0o600)
  state.readinessEvidence.v3 = descriptorPath
  state.dependencies.revision = head
  Object.assign(state.options, {
    v3ReleaseDescriptorPath: descriptorPath,
    v3ReleaseDescriptorSha256: createHash('sha256').update(descriptorBytes).digest('hex'),
    v3ReleaseDescriptor: descriptor,
    repoRoot: state.repoRoot,
  })
  return { head, descriptor, descriptorPath, descriptorSha256: state.options.v3ReleaseDescriptorSha256, handoffRoot }
}

function compactPlan(mode, evidencePath, names) {
  const evidenceDirectory =
    typeof evidencePath === 'string' ? path.dirname(evidencePath) : '/private'
  const workspaceRoot = path.join(evidenceDirectory, 'private-release-workspace')
  return {
    mode,
    evidencePath,
    workspace: {
      root: workspaceRoot,
      siteA: path.join(workspaceRoot, 'site-a'),
      siteB: path.join(workspaceRoot, 'site-b'),
      manifests: path.join(workspaceRoot, 'manifests'),
    },
    steps: names.map((name) => ({ name, command: 'node', args: [`${name}.mjs`], environment: {} })),
  }
}

function passingPlan(mode, evidencePath, names) {
  const plan = compactPlan(mode, evidencePath, [
    ...names,
    ...MANDATORY_DATABASE_COUNTS.map(({ name }) => name).filter((name) => !names.includes(name)),
  ])
  for (const step of plan.steps) {
    if (!names.includes(step.name)) {
      step.fixtureDatabaseCount = MANDATORY_DATABASE_COUNTS.find(({ name }) => name === step.name).count
    }
  }
  return plan
}

function passingResult(name, overrides = {}) {
  const count = MANDATORY_DATABASE_COUNTS.find((item) => item.name === name)?.count
  const atlas = dataAtlasReport(name)
  const stdout = atlas ? `${JSON.stringify(atlas)}\n` : count === undefined ? '' : `Tests=${count}\n`
  return {
    code: 0,
    stdout,
    stderr: '',
    ...(['test-benefit-title-upgrade', 'test-benefit-seed-importer', 'test-opendart-benefit-importer', 'test-operator-benefit-importer'].includes(name)
      ? { orderedTranscript: transcript([{ stream: 'stdout', chunk: stdout }]) }
      : {}),
    ...overrides,
  }
}

function dataAtlasReport(name, overrides = {}) {
  const binding = { status: 'passed', siteSha256: 'a'.repeat(64), fileCount: 17, directoryCount: 3 }
  const service = 'certifications'
  const datasetVersion = 'v1'
  const reports = {
    'verify-data-atlas-source-decisions': { status: 'passed', registrySha256: 'c'.repeat(64), sourceCount: 1, approvedCount: 1 },
    'verify-data-atlas-immutable-artifacts': { ...binding, services: [{ service, datasetVersion, pointerSha256: 'd'.repeat(64), manifestSha256: 'e'.repeat(64), verifierReceiptSha256: 'f'.repeat(64), pageReceiptsSha256: '1'.repeat(64), pages: 1, records: 1 }] },
    'verify-data-atlas-active-pages': { ...binding, services: [{ service, datasetVersion, pages: 1 }], pages: 1 },
    'verify-data-atlas-seo': { ...binding, services: 1, pages: 1, indexable: 1 },
    'verify-data-atlas-privacy': { ...binding, checkedFiles: 17 },
    'verify-data-atlas-performance': { ...binding, services: 1, versions: 1, budgets: { searchIndexGzipBytes: 307200, resultShardGzipBytes: 204800, detailRecordGzipBytes: 153600, hubJavaScriptGzipBytes: 102400, initialInteractionMs: 3000, searchLatencyMs: 500, peakHeapBytes: 134217728 }, gzip: { searchIndexes: [10], resultShards: [10], detailRecords: [10], hubJavaScript: [10] }, browser: { profile: { name: 'data-atlas-low-end-mobile-4g-v1', viewport: { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }, cpuThrottlingRate: 4, network: { latencyMs: 150, downloadBytesPerSecond: 200000, uploadBytesPerSecond: 93750, connectionType: 'cellular4g' }, cacheWarmup: 'initial certifications search before measured query', route: '/data/', searchRoute: '/data/certifications/' }, samples: { initialInteractionMs: 1200, searchLatencyMs: 120, peakHeapBytes: 8388608, sampledPeakHeapBytes: 8388608, heapSampleIntervalMs: 5, artifactRequestPaths: ['data-artifacts/certifications/v1/index.json'] } } },
    'scan-data-atlas-secrets': { ...binding, checkedFiles: 17 },
  }
  return reports[name] ? { ...reports[name], ...overrides } : null
}

function completeDataAtlasChecks(revision = '7212072813f97d8c21266f5ec72a2b2bb6754967') {
  return {
    provenance: { status: 'passed', revision, payloadSha256: 'a'.repeat(64), payloadFileCount: 17, payloadDirectoryCount: 3, manifestSha256: 'a'.repeat(64) },
    sourceDecisions: dataAtlasReport('verify-data-atlas-source-decisions'),
    immutableArtifacts: dataAtlasReport('verify-data-atlas-immutable-artifacts'),
    activePages: dataAtlasReport('verify-data-atlas-active-pages'),
    seo: dataAtlasReport('verify-data-atlas-seo'),
    privacy: dataAtlasReport('verify-data-atlas-privacy'),
    performance: dataAtlasReport('verify-data-atlas-performance'),
    secrets: dataAtlasReport('scan-data-atlas-secrets'),
  }
}

function transcript(events, overrides = {}) {
  return {
    events,
    bytes: events.reduce((total, event) => total + Buffer.byteLength(event.chunk), 0),
    truncated: false,
    ...overrides,
  }
}

test('every site check binds release evidence to the same selected site bytes', async () => {
  const state = executionFixture('local')
  try {
    const siteSteps = DATA_ATLAS_STEP_NAMES
    state.options.siteRoot = state.siteRoot
    state.dependencies.plan = passingPlan('local', state.evidence, DATA_ATLAS_STEP_NAMES)
    const { siteSha256 } = await import('./verify-data-atlas-performance.mjs').then(module => module.siteSnapshotForRelease(state.siteRoot))
    state.dependencies.runner = async step => siteSteps.includes(step.name)
      ? passingResult(step.name, { stdout: `${JSON.stringify(dataAtlasReport(step.name, step.name === 'verify-data-atlas-source-decisions' ? {} : { siteSha256 }))}\n` })
      : passingResult(step.name)
    const evidence = await runReleaseGate(state.options, state.dependencies)
    assert.deepEqual(evidence.dataAtlasArtifact, { sha256: siteSha256, fileCount: 17, directoryCount: 3 })
    assert.equal(JSON.stringify(evidence).includes(state.siteRoot), false)
  } finally { state.close() }
})

test('Data Atlas release fails when sequential site checks observe different bytes', async () => {
  const state = executionFixture('local')
  try {
    const siteSteps = DATA_ATLAS_STEP_NAMES
    state.options.siteRoot = state.siteRoot
    state.dependencies.plan = passingPlan('local', state.evidence, siteSteps)
    state.dependencies.runner = async step => siteSteps.includes(step.name)
      ? passingResult(step.name, { stdout: `${JSON.stringify(dataAtlasReport(step.name, {
          siteSha256: step.name === 'verify-data-atlas-seo' ? 'b'.repeat(64) : 'a'.repeat(64),
        }))}\n` })
      : passingResult(step.name)
    await assert.rejects(runReleaseGate(state.options, state.dependencies), /site artifact changed between Data Atlas checks|exact artifact binding/i)
  } finally { state.close() }
})

test('Data Atlas evidence preserves strict bounded stage reports and rejects schema or binding mutation', async () => {
  const state = executionFixture('local')
  try {
    const plan = passingPlan('local', state.evidence, DATA_ATLAS_STEP_NAMES)
    state.dependencies.plan = plan
    const evidence = await runReleaseGate(state.options, state.dependencies)
    assert.deepEqual(Object.keys(evidence.dataAtlasChecks).sort(), ['activePages', 'immutableArtifacts', 'performance', 'privacy', 'provenance', 'secrets', 'seo', 'sourceDecisions'])
    const mutations = [
      value => { value.dataAtlasChecks = null },
      value => { delete value.dataAtlasChecks.seo.pages },
      value => { value.dataAtlasChecks.privacy.extra = true },
      value => { value.dataAtlasChecks.immutableArtifacts.services[0].manifestSha256 = 'bad' },
      value => { value.dataAtlasChecks.secrets.siteSha256 = '9'.repeat(64) },
      value => { value.dataAtlasChecks.performance.browser.samples.searchLatencyMs = 501 },
      value => { value.dataAtlasChecks.sourceDecisions.registrySha256 = 'A'.repeat(64) },

    ]
    for (const mutate of mutations) {
      const changed = structuredClone(evidence)
      mutate(changed)
      assert.throws(() => validateEvidence(changed), /Data Atlas/i)
    }
  } finally { state.close() }
})

function expectedDatabaseEvidence(first = []) {
  const all = [...first, ...MANDATORY_DATABASE_COUNTS.filter(({ name }) => !first.some(item => item.name === name))]
  const order = buildReleasePlan({ mode: 'local', siteRoot: '/fixture' }).steps.map(step => step.name)
  const steps = all.sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name))
  return { steps, total: steps.reduce((total, { count }) => total + count, 0) }
}

function readinessInputs(state, overrides = {}) {
  const common = {
    schemaVersion: 1,
    status: 'passed',
    revision: state.dependencies.revision,
    finishedAt: '2026-10-02T12:00:00.000Z',
  }
  return {
    [state.readinessEvidence.v3]: state.options.v3ReleaseDescriptor ?? V3_RELEASE_EVIDENCE,
    [state.readinessEvidence.local]: {
      ...common,
      type: 'local-e2e',
      mode: 'local',
      ...overrides.local,
    },
    [state.readinessEvidence.development]: {
      ...common,
      type: 'development-cloud-integration',
      mode: 'development',
      projectFingerprint: state.options.developmentProjectFingerprint,
      ...overrides.development,
    },
    [state.readinessEvidence.backup]: {
      ...common,
      type: 'production-backup',
      mode: 'production-readiness',
      projectFingerprint: state.options.productionProjectFingerprint,
      backupChecksum: 'b'.repeat(64),
      ...overrides.backup,
    },
  }
}

test('production readiness cannot replace the repository-owned V3 authority verifier', async () => {
  const state = executionFixture('production-readiness')
  try {
    const inputs = readinessInputs(state)
    let injectedCalled = false
    state.dependencies.verifyV3Descriptor = async () => { injectedCalled = true }
    state.dependencies.filesystem.readFile = async file => JSON.stringify(inputs[file])
    await assert.rejects(runReleaseGate(state.options, state.dependencies), /operator benefit v3 release/i)
    assert.equal(injectedCalled, false)
  } finally { state.close() }
})

test('production readiness validates external evidence offline without runner or fetch', async () => {
  const state = executionFixture('production-readiness')
  try {
    setupRealV3Fixture(state)
    const inputs = readinessInputs(state)
    const reads = []
    state.dependencies.filesystem.readFile = async (file) => {
      reads.push(file)
      return JSON.stringify(inputs[file])
    }
    state.dependencies.runner = async step => passingResult(step.name)
    state.dependencies.fetch = async () => { throw new Error('fetch must not be called') }

    const evidence = await runReleaseGate(state.options, state.dependencies)

    assert.equal(evidence.status, 'passed')
    assert.equal(evidence.developmentProjectFingerprint, state.options.developmentProjectFingerprint)
    assert.equal(evidence.productionProjectFingerprint, state.options.productionProjectFingerprint)
    assert.deepEqual(evidence.readinessEvidence, {
      localE2e: {
        revision: state.dependencies.revision,
        finishedAt: '2026-10-02T12:00:00.000Z',
      },
      developmentIntegration: {
        revision: state.dependencies.revision,
        finishedAt: '2026-10-02T12:00:00.000Z',
        projectFingerprint: state.options.developmentProjectFingerprint,
      },
      productionBackup: {
        revision: state.dependencies.revision,
        finishedAt: '2026-10-02T12:00:00.000Z',
        projectFingerprint: state.options.productionProjectFingerprint,
        backupChecksum: 'b'.repeat(64),
      },
    })
    assert.deepEqual(evidence.steps.map(({ name }) => name), [...DATA_ATLAS_STEP_NAMES, ...PRODUCTION_BUILD_BINDING_STEP_NAMES, 'validate-production-readiness-evidence'])
    assert.deepEqual(reads, [
      state.readinessEvidence.local,
      state.readinessEvidence.development,
      state.readinessEvidence.backup,
      state.readinessEvidence.v3,
    ])
    const serialized = JSON.stringify(evidence)
    assert.equal(serialized.includes('local-e2e'), false)
    assert.equal(serialized.includes('development-cloud-integration'), false)
    assert.equal(serialized.includes('production-backup'), false)
  } finally {
    state.close()
  }
})

test('production readiness rejects malformed, failed, stale, future, revision-mismatched, and misbound evidence', async () => {
  const cases = [
    ['exact schema', { local: { extra: 'input-private-value' } }, /exact keys/i],
    ['schema version', { local: { schemaVersion: 2 } }, /schemaVersion.*1/i],
    ['type', { local: { type: 'other' } }, /type/i],
    ['mode', { local: { mode: 'development' } }, /mode.*local/i],
    ['successful status', { local: { status: 'failed' } }, /status.*passed/i],
    ['UTC finishedAt', { local: { finishedAt: '2026-10-02 12:00:00' } }, /UTC.*finishedAt|finishedAt.*UTC/i],
    ['calendar-valid finishedAt', { local: { finishedAt: '2026-02-30T12:00:00.000Z' } }, /UTC.*finishedAt|finishedAt.*UTC/i],
    ['freshness', { local: { finishedAt: '2026-10-01T23:59:59.000Z' } }, /24 hours/i],
    ['future finishedAt', { local: { finishedAt: '2026-10-03T00:00:01.000Z' } }, /future/i],
    ['revision', { local: { revision: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' } }, /revision.*current/i],
    ['development fingerprint', { development: { projectFingerprint: projectFingerprint(PRODUCTION_URL) } }, /development.*fingerprint/i],
    ['production fingerprint', { backup: { projectFingerprint: projectFingerprint(DEVELOPMENT_URL) } }, /production.*fingerprint/i],
    ['production backup checksum', { backup: { backupChecksum: 'not-a-checksum' } }, /backup.*checksum.*SHA-256/i],
  ]
  for (const [label, overrides, expected] of cases) {
    const state = executionFixture('production-readiness')
    try {
      const inputs = readinessInputs(state, overrides)
      state.dependencies.clock = () => new Date('2026-10-03T00:00:00.000Z')
      state.dependencies.filesystem.readFile = async (file) => JSON.stringify(inputs[file])
      state.dependencies.runner = async step => passingResult(step.name)
      state.dependencies.fetch = async () => { throw new Error('fetch must not be called') }
      await assert.rejects(runReleaseGate(state.options, state.dependencies), expected, label)
      assert.equal(state.evidence().status, 'failed', label)
      assert.equal(state.evidence().failure.step, 'validate-production-readiness-evidence', label)
      assert.equal(state.evidence().failure.kind, 'evidence', label)
      assert.equal(JSON.stringify(state.evidence()).includes('input-private-value'), false, label)
    } finally {
      state.close()
    }
  }
})

test('production readiness rejects a missing backup checksum', async () => {
  const state = executionFixture('production-readiness')
  try {
    const inputs = readinessInputs(state)
    delete inputs[state.readinessEvidence.backup].backupChecksum
    state.dependencies.clock = () => new Date('2026-10-03T00:00:00.000Z')
    state.dependencies.filesystem.readFile = async (file) => JSON.stringify(inputs[file])
    await assert.rejects(runReleaseGate(state.options, state.dependencies), /production backup.*exact keys|backup.*checksum/i)
    assert.equal(state.evidence().status, 'failed')
    assert.equal(state.evidence().readinessEvidence, null)
  } finally {
    state.close()
  }
})

test('production readiness publishes actionable failed evidence for unreadable or invalid JSON inputs', async () => {
  for (const scenario of ['unreadable', 'invalid-json']) {
    const state = executionFixture('production-readiness')
    try {
      const inputs = readinessInputs(state)
      state.dependencies.clock = () => new Date('2026-10-03T00:00:00.000Z')
      state.dependencies.filesystem.readFile = async (file) => {
        if (file === state.readinessEvidence.local) {
          if (scenario === 'unreadable') throw new Error('input-private-read-error')
          return '{ input-private-invalid-json'
        }
        return JSON.stringify(inputs[file])
      }
      await assert.rejects(
        runReleaseGate(state.options, state.dependencies),
        scenario === 'unreadable' ? /local E2E.*approved path/i : /local E2E.*valid JSON/i,
      )
      const evidence = state.evidence()
      assert.equal(evidence.status, 'failed')
      assert.equal(evidence.failure.kind, 'evidence')
      assert.equal(JSON.stringify(evidence).includes('input-private'), false)
    } finally {
      state.close()
    }
  }
})

test('executes steps serially in exact order', async () => {
  const state = executionFixture()
  try {
    const events = []
    let active = 0
    state.dependencies.plan = passingPlan('local', state.evidence, ['verify-benefit-claims-release', 'verify-operator-benefit-release', 'check-benefit-seed-generation'])
    state.dependencies.runner = async ({ name }) => {
      assert.equal(active, 0, 'a later step started before the prior step completed')
      active += 1
      events.push(`start:${name}`)
      await Promise.resolve()
      events.push(`finish:${name}`)
      active -= 1
      return { code: 0 }
    }
    await runReleaseGate(state.options, state.dependencies)
    assert.deepEqual(events, [
      'start:verify-benefit-claims-release', 'finish:verify-benefit-claims-release',
      'start:verify-operator-benefit-release', 'finish:verify-operator-benefit-release',
      'start:check-benefit-seed-generation', 'finish:check-benefit-seed-generation',
      'start:cleanup-local-supabase', 'finish:cleanup-local-supabase',
    ])
  } finally {
    state.close()
  }
})

test('repository preflight rejects dirty state and performs executable discovery before later checks', async () => {
  for (const dirty of [false, true]) {
    const state = executionFixture()
    try {
      const calls = []
      state.dependencies.plan = {
        ...passingPlan('local', state.options.evidencePath, ['repository-preflight', 'verify-benefit-claims-release']),
        steps: [
          { name: 'repository-preflight', command: 'git', args: ['status', '--porcelain'], environment: {} },
          { name: 'verify-benefit-claims-release', command: 'node', args: ['later.mjs'], environment: {} },
          ...passingPlan('local', state.options.evidencePath, []).steps,
        ],
      }
      state.dependencies.runner = async ({ name }) => {
        calls.push(name)
        return { code: 0, stdout: name === 'repository-preflight' && dirty ? ' M tracked-file\n' : '' }
      }
      state.dependencies.executablePreflight = async () => calls.push('executable-preflight')
      if (dirty) await assert.rejects(runReleaseGate(state.options, state.dependencies), /clean Git working tree/i)
      else await runReleaseGate(state.options, state.dependencies)
      assert.deepEqual(calls, dirty
        ? ['repository-preflight', 'cleanup-local-supabase']
        : ['repository-preflight', 'executable-preflight', 'verify-benefit-claims-release', 'cleanup-local-supabase'])
    } finally {
      state.close()
    }
  }
})

test('default executable preflight rejects a missing plan command before later checks', () => {
  const state = fixture()
  try {
    const plan = { steps: [{ name: 'missing', command: './scripts/does-not-exist' }] }
    assert.throws(() => defaultExecutablePreflight(plan, state.repoRoot), /required release executable.*does-not-exist/i)
  } finally { state.close() }
})

test('default preflight resolves immutable absolute executable identities and pins Node to process.execPath', () => {
  const state = fixture()
  try {
    const firstBin = path.join(state.root, 'first-bin')
    const secondBin = path.join(state.root, 'second-bin')
    for (const directory of [firstBin, secondBin]) {
      mkdirSync(directory)
      for (const command of ['git', 'tool', 'npm']) {
        const executable = path.join(directory, command)
        writeFileSync(executable, '#!/bin/sh\nexit 0\n')
        chmodSync(executable, 0o700)
      }
    }
    const plan = { steps: ['git', 'node', 'tool'].map(command => ({ command })) }
    const resolved = defaultExecutablePreflight(plan, state.repoRoot, { PATH: firstBin })
    assert.equal(resolved.get('git'), path.join(firstBin, 'git'))
    assert.equal(resolved.get('node'), process.execPath)
    assert.equal(resolved.get('tool'), path.join(firstBin, 'tool'))
    assert.equal(resolved.get('npm'), path.join(firstBin, 'npm'))
    const later = defaultExecutablePreflight(plan, state.repoRoot, { PATH: secondBin })
    assert.equal(resolved.get('tool'), path.join(firstBin, 'tool'))
    assert.equal(later.get('tool'), path.join(secondBin, 'tool'))
  } finally { state.close() }
})

test('first command failure prevents later checks and preserves the original failure through cleanup', async () => {
  const state = executionFixture()
  try {
    const calls = []
    state.dependencies.plan = passingPlan('local', state.evidence, ['verify-benefit-claims-release', 'verify-operator-benefit-release', 'check-benefit-seed-generation'])
    state.dependencies.runner = async ({ name }) => {
      calls.push(name)
      if (name === 'verify-operator-benefit-release') return { code: 7, stderr: 'sensitive diagnostic' }
      if (name === 'cleanup-local-supabase') return { code: 9, stderr: 'cleanup diagnostic' }
      return { code: 0 }
    }
    await assert.rejects(runReleaseGate(state.options, state.dependencies), /verify-operator-benefit-release.*exit code 7/i)
    assert.deepEqual(calls, ['verify-benefit-claims-release', 'verify-operator-benefit-release', 'cleanup-local-supabase'])
    assert.equal(state.evidence().status, 'failed')
    assert.equal(state.evidence().failure.step, 'verify-operator-benefit-release')
  } finally {
    state.close()
  }
})

test('cleanup runs after success, command failure, sentinel failure, and signal abort', async () => {
  for (const scenario of ['success', 'command', 'sentinel', 'signal']) {
    const state = executionFixture()
    try {
      const calls = []
      const controller = new AbortController()
      state.dependencies.signal = controller.signal
      state.dependencies.plan = passingPlan('local', state.evidence, ['verify-benefit-claims-release', 'local-e2e'])
      state.dependencies.runner = async ({ name }) => {
        calls.push(name)
        if (scenario === 'command' && name === 'verify-benefit-claims-release') return { code: 2 }
        if (scenario === 'sentinel' && name === 'local-e2e') return { code: 1 }
        if (scenario === 'signal' && name === 'verify-benefit-claims-release') controller.abort('SIGTERM')
        return { code: 0 }
      }
      if (scenario === 'success') await runReleaseGate(state.options, state.dependencies)
      else await assert.rejects(runReleaseGate(state.options, state.dependencies))
      assert.equal(calls.at(-1), 'cleanup-local-supabase', scenario)
    } finally {
      state.close()
    }
  }
})

test('CLI signal handlers abort through cleanup, preserve the first signal, and remove listeners', async () => {
  const releaseGate = await import('./release-gate.mjs')
  assert.equal(typeof releaseGate.runReleaseGateWithSignals, 'function')

  for (const firstSignal of ['SIGINT', 'SIGTERM']) {
    const state = executionFixture()
    try {
      const handlers = new Map()
      const removed = []
      const signalTarget = {
        on(signal, handler) {
          assert.equal(handlers.has(signal), false)
          handlers.set(signal, handler)
        },
        removeListener(signal, handler) {
          assert.equal(handlers.get(signal), handler)
          removed.push(signal)
          handlers.delete(signal)
        },
      }
      const calls = []
      state.dependencies.fixturePlanNames = new Set(['verify-benefit-claims-release'])
      state.dependencies.runner = async ({ name }) => {
        calls.push(name)
        if (name === 'verify-benefit-claims-release') {
          handlers.get(firstSignal)()
          handlers.get(firstSignal === 'SIGINT' ? 'SIGTERM' : 'SIGINT')()
        }
        if (name === 'cleanup-local-supabase') return { code: 9 }
        return { code: 0 }
      }

      await assert.rejects(
        instrumentedRunReleaseGateWithSignalsCore(state.options, state.dependencies, signalTarget),
        new RegExp(`aborted by ${firstSignal}.*cleanup`, 'i'),
      )
      assert.deepEqual(calls, ['verify-benefit-claims-release', 'cleanup-local-supabase'])
      assert.deepEqual(removed.sort(), ['SIGINT', 'SIGTERM'])
      assert.equal(handlers.size, 0)
      assert.equal(state.evidence().failure.kind, 'signal')
      assert.match(state.evidence().failure.message, new RegExp(firstSignal))
    } finally {
      state.close()
    }
  }
})

test('default runner bounds TERM-to-KILL for an uncooperative process tree before cleanup', async () => {
  const state = fixture()
  const originalPath = process.env.PATH
  const originalMarker = process.env.RELEASE_GATE_CLEANUP_MARKER
  let pid
  let descendantPid
  const isRunning = () => {
    if (!pid) return false
    try {
      process.kill(pid, 0)
      if (process.platform === 'linux') {
        const status = readFileSync(`/proc/${pid}/stat`, 'utf8')
        if (/^\d+ \(.+\) Z /.test(status)) return false
      }
      return true
    } catch (error) {
      if (error?.code === 'ESRCH' || error?.code === 'ENOENT') return false
      throw error
    }
  }
  try {
    const bin = path.join(state.root, 'bin')
    const marker = path.join(state.root, 'cleanup-ran')
    descendantPid = path.join(state.root, 'descendant.pid')
    mkdirSync(bin)
    const npm = path.join(bin, 'npm')
    writeFileSync(npm, `#!/bin/sh\nprintf cleaned > "${marker}"\n`)
    chmodSync(npm, 0o700)
    process.env.PATH = `${bin}${path.delimiter}${originalPath}`
    process.env.RELEASE_GATE_CLEANUP_MARKER = marker
    const descendant = `
      process.on('SIGTERM', () => {})
      setTimeout(() => process.exit(0), 1600)
      setInterval(() => {}, 100)
    `
    const parent = `
      const { spawn } = require('node:child_process')
      const { writeFileSync } = require('node:fs')
      process.on('SIGTERM', () => {})
      const child = spawn(process.execPath, ['-e', ${JSON.stringify(descendant)}], { stdio: 'ignore' })
      writeFileSync(${JSON.stringify(descendantPid)}, String(child.pid))
      setTimeout(() => process.exit(0), 1600)
      setInterval(() => {}, 100)
    `
    const controller = new AbortController()
    let started
    const gate = runReleaseCommand(
      { name: 'uncooperative', command: process.execPath, args: ['-e', parent], environment: {} },
      { repoRoot: state.repoRoot, signal: controller.signal, killGraceMs: 100 },
    ).then(result => {
      assert.equal(result.signal, 'SIGKILL')
      return undefined
    }, error => error)
    let readinessError
    const readinessDeadline = Date.now() + 2_000
    while (!pid && Date.now() < readinessDeadline) {
      try {
        const contents = readFileSync(descendantPid, 'utf8').trim()
        if (/^[1-9]\d*$/.test(contents)) {
          const candidate = Number(contents)
          if (Number.isSafeInteger(candidate)) {
            pid = candidate
            if (isRunning()) {
              started = Date.now()
              controller.abort('SIGTERM')
              break
            }
            pid = undefined
          }
        }
      } catch (error) {
        if (error?.code !== 'ENOENT' && error?.code !== 'ESRCH') throw error
      }
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    if (!pid) {
      controller.abort('SIGTERM')
      readinessError = new Error('timed out waiting for a valid live descendant PID')
    }
    const gateError = await gate
    if (readinessError) throw readinessError
    if (gateError) throw gateError
    const elapsed = Date.now() - started
    assert.ok(elapsed < 800, `abort took ${elapsed}ms`)
    const cleanup = await runReleaseCommand({ name: 'cleanup-local-supabase', command: npm, args: [], environment: {} }, { repoRoot: state.repoRoot })
    assert.equal(cleanup.code, 0)
    assert.equal(readFileSync(marker, 'utf8'), 'cleaned')
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
  } finally {
    if (!pid && descendantPid) {
      try { pid = Number(readFileSync(descendantPid, 'utf8')) } catch (error) { if (error?.code !== 'ENOENT') throw error }
    }
    if (isRunning()) {
      try { process.kill(pid, 'SIGKILL') } catch (error) { if (error?.code !== 'ESRCH') throw error }
    }
    if (originalPath === undefined) delete process.env.PATH
    else process.env.PATH = originalPath
    if (originalMarker === undefined) delete process.env.RELEASE_GATE_CLEANUP_MARKER
    else process.env.RELEASE_GATE_CLEANUP_MARKER = originalMarker
    state.close()
  }
})

test('default runner escalates the process group after its leader exits on TERM', { skip: process.platform === 'win32' }, async () => {
  const state = fixture()
  const originalPath = process.env.PATH
  const originalMarker = process.env.RELEASE_GATE_CLEANUP_MARKER
  let pid
  let abortWhenReady
  let descendantPid
  const isRunning = () => {
    if (!pid) return false
    try {
      process.kill(pid, 0)
      if (process.platform === 'linux') {
        const status = readFileSync(`/proc/${pid}/stat`, 'utf8')
        if (/^\d+ \(.+\) Z /.test(status)) return false
      }
      return true
    } catch (error) {
      if (error?.code === 'ESRCH' || error?.code === 'ENOENT') return false
      throw error
    }
  }
  try {
    const bin = path.join(state.root, 'bin')
    const marker = path.join(state.root, 'cleanup-ran')
    descendantPid = path.join(state.root, 'descendant.pid')
    mkdirSync(bin)
    const npm = path.join(bin, 'npm')
    writeFileSync(npm, `#!/bin/sh\nprintf cleaned > "${marker}"\n`)
    chmodSync(npm, 0o700)
    process.env.PATH = `${bin}${path.delimiter}${originalPath}`
    process.env.RELEASE_GATE_CLEANUP_MARKER = marker
    const descendant = `
      process.on('SIGTERM', () => {})
      process.send('ready')
      setInterval(() => {}, 100)
    `
    const leader = `
      const { spawn } = require('node:child_process')
      const { writeFileSync } = require('node:fs')
      process.on('SIGTERM', () => process.exit(0))
      const child = spawn(process.execPath, ['-e', ${JSON.stringify(descendant)}], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] })
      child.once('message', () => writeFileSync(${JSON.stringify(descendantPid)}, String(child.pid)))
      setInterval(() => {}, 100)
    `
    const controller = new AbortController()
    abortWhenReady = setInterval(() => {
      try {
        readFileSync(descendantPid)
        clearInterval(abortWhenReady)
        controller.abort('SIGTERM')
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error
      }
    }, 10)
    const result = await runReleaseCommand(
      { name: 'exiting-leader', command: process.execPath, args: ['-e', leader], environment: {} },
      { repoRoot: state.repoRoot, signal: controller.signal, killGraceMs: 100 },
    )
    assert.equal(result.code, 0)
    const cleanup = await runReleaseCommand({ name: 'cleanup-local-supabase', command: npm, args: [], environment: {} }, { repoRoot: state.repoRoot })
    assert.equal(cleanup.code, 0)
    assert.equal(readFileSync(marker, 'utf8'), 'cleaned')
    pid = Number(readFileSync(descendantPid, 'utf8'))
    const deadline = Date.now() + 2_000
    while (isRunning() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(isRunning(), false, `descendant ${pid} survived process-group escalation`)
  } finally {
    clearInterval(abortWhenReady)
    if (!pid && descendantPid) {
      try { pid = Number(readFileSync(descendantPid, 'utf8')) } catch (error) { if (error?.code !== 'ENOENT') throw error }
    }
    if (isRunning()) {
      try { process.kill(pid, 'SIGKILL') } catch (error) { if (error?.code !== 'ESRCH') throw error }
    }
    if (originalPath === undefined) delete process.env.PATH
    else process.env.PATH = originalPath
    if (originalMarker === undefined) delete process.env.RELEASE_GATE_CLEANUP_MARKER
    else process.env.RELEASE_GATE_CLEANUP_MARKER = originalMarker
    state.close()
  }
})

test('cleanup failure changes success to failure without hiding an original failure', async () => {
  for (const failMain of [false, true]) {
    const state = executionFixture()
    try {
      state.dependencies.plan = passingPlan('local', state.evidence, ['verify-benefit-claims-release'])
      state.dependencies.runner = async ({ name }) => ({
        code: name === 'cleanup-local-supabase' ? 8 : failMain ? 3 : 0,
      })
      await assert.rejects(
        runReleaseGate(state.options, state.dependencies),
        failMain ? /verify-benefit-claims-release.*exit code 3.*cleanup.*exit code 8/is : /cleanup.*exit code 8/i,
      )
      assert.equal(state.evidence().failure.step, failMain ? 'verify-benefit-claims-release' : 'cleanup-local-supabase')
    } finally {
      state.close()
    }
  }
})

test('cleanup targets only this repository local Supabase project', async () => {
  const state = executionFixture()
  try {
    const calls = []
    state.dependencies.plan = passingPlan('local', state.evidence, [])
    state.dependencies.runner = async (step) => {
      calls.push(step)
      return { code: 0 }
    }
    await runReleaseGate(state.options, state.dependencies)
    const cleanup = calls.at(-1)
    assert.deepEqual(cleanup, {
      name: 'cleanup-local-supabase',
      command: 'npm',
      args: ['--prefix', 'community-app', 'run', 'db:stop', '--', '--project-id', 'developer-joon-community-design'],
      environment: {},
    })
    assert.doesNotMatch(cleanup.args.join(' '), /--all/)
  } finally {
    state.close()
  }
})

test('local and development modes reach their intentional Task 16 sentinels', async () => {
  for (const [mode, sentinel] of [
    ['local', 'scripts/community-e2e-sentinel.mjs'],
    ['development', 'scripts/development-integration-sentinel.mjs'],
  ]) {
    const state = executionFixture(mode)
    try {
      const names = mode === 'local' ? ['before', 'local-e2e'] : ['before', 'development-read-only-health', 'development-integration']
      state.dependencies.plan = compactPlan(mode, state.evidence, names)
      state.dependencies.plan.steps.at(-1).args[0] = sentinel
      state.dependencies.developmentUrl = DEVELOPMENT_URL
      state.dependencies.fetch = async () => ({ ok: true, status: 200, text: async () => '' })
      state.dependencies.runner = async (step) => ({ code: step.args[0] === sentinel ? 1 : 0 })
      await assert.rejects(runReleaseGate(state.options, state.dependencies), new RegExp(path.basename(sentinel)))
      assert.equal(state.evidence().failure.step, names.at(-1))
    } finally {
      state.close()
    }
  }
})

test('development uses explicit read-only probes and never falls back to another URL', async () => {
  const state = executionFixture('development')
  try {
    const requests = []
    state.dependencies.plan = passingPlan('development', state.evidence, ['development-read-only-health', 'development-integration'])
    state.dependencies.plan.steps.find(({ name }) => name === 'development-integration').args[0] = 'scripts/development-integration-sentinel.mjs'
    state.dependencies.developmentUrl = DEVELOPMENT_URL
    state.dependencies.fetch = async (url, init) => {
      requests.push({ url, init })
      return { ok: true, status: 200, text: async () => '' }
    }
    state.dependencies.runner = async ({ name }) => ({ code: name === 'development-integration' ? 1 : 0 })
    await assert.rejects(runReleaseGate(state.options, state.dependencies), /development-integration-sentinel\.mjs/i)
    assert.ok(requests.length >= 2)
    for (const request of requests) {
      assert.match(request.url, new RegExp(`^${DEVELOPMENT_URL.replaceAll('.', '\\.')}`))
      assert.ok(['GET', 'HEAD'].includes(request.init.method) || (
        request.init.method === 'POST' && /\/rest\/v1\/rpc\//.test(request.url) && request.init.headers?.apikey
      ))
    }
  } finally {
    state.close()
  }
})

test('development 5xx, timeout, and paused-project responses fail with resume guidance and no fallback', async () => {
  for (const response of [
    async () => ({ ok: false, status: 503, text: async () => '' }),
    async () => { throw Object.assign(new Error('timed out'), { name: 'AbortError' }) },
    async () => ({ ok: false, status: 404, text: async () => 'Project is paused' }),
  ]) {
    const state = executionFixture('development')
    try {
      const urls = []
      state.dependencies.plan = passingPlan('development', state.evidence, ['development-read-only-health', 'development-integration'])
      state.dependencies.developmentUrl = DEVELOPMENT_URL
      state.dependencies.fetch = async (...args) => {
        urls.push(args[0])
        return response(...args)
      }
      await assert.rejects(runReleaseGate(state.options, state.dependencies), /resume.*development.*project/i)
      assert.ok(urls.every((url) => url.startsWith(DEVELOPMENT_URL)))
      assert.ok(urls.every((url) => !url.includes(PRODUCTION_REF)))
    } finally {
      state.close()
    }
  }
})

function validEvidenceFixture() {
  const stepNames = [
    ...buildReleasePlan({ mode: 'local', siteRoot: '/fixture', evidencePath: '/evidence' }).steps.map(({ name }) => name),
    'cleanup-local-supabase',
  ]
  return {
    schemaVersion: 3,
    runId: '123e4567-e89b-42d3-a456-426614174000',
    revision: '7212072813f97d8c21266f5ec72a2b2bb6754967',
    mode: 'local',
    status: 'passed',
    startedAt: '2026-10-03T00:00:00.000Z',
    finishedAt: '2026-10-03T00:00:01.000Z',
    durationMs: 1000,
    developmentProjectFingerprint: null,
    productionProjectFingerprint: null,
    artifactManifest: { sha256: 'a'.repeat(64), fileCount: 2 },
    dataAtlasArtifact: { sha256: 'a'.repeat(64), fileCount: 17, directoryCount: 3 },
    dataAtlasChecks: completeDataAtlasChecks(),
    databaseTests: { steps: MANDATORY_DATABASE_COUNTS, total: MANDATORY_DATABASE_TOTAL },
    readinessEvidence: null,
    steps: stepNames.map(name => ({ name, status: 'passed', startedAt: '2026-10-03T00:00:00.000Z', finishedAt: '2026-10-03T00:00:01.000Z', durationMs: 1000 })),
    failure: null,
  }
}

test('passed evidence requires the exact canonical plan and cannot be minted by an exported publisher', async () => {
  const releaseGate = await import('./release-gate.mjs')
  assert.equal('publishEvidence' in releaseGate, false)
  const changed = validEvidenceFixture()
  changed.steps = [{ name: 'check', status: 'passed', startedAt: changed.startedAt, finishedAt: changed.finishedAt, durationMs: 1000 }]
  assert.throws(() => validateEvidence(changed), /canonical.*step sequence/i)
})

test('Data Atlas plan has exactly the seven required stages in order', () => {
  const names = buildReleasePlan({ mode: 'local', siteRoot: '/fixture', evidencePath: '/evidence' }).steps.map(({ name }) => name)
  assert.deepEqual(names.slice(0, DATA_ATLAS_STEP_NAMES.length), DATA_ATLAS_STEP_NAMES)
  assert.equal(names.includes('verify-data-atlas-provenance'), false)
})

test('validateEvidence reconciles Data Atlas stages', () => {
  const valid = validEvidenceFixture()
  assert.deepEqual(validateEvidence(valid), valid)
  const multiple = structuredClone(valid)
  const checks = multiple.dataAtlasChecks
  checks.immutableArtifacts.services.push({ ...checks.immutableArtifacts.services[0], service: 'apartments', datasetVersion: 'v2', pages: 2 })
  checks.activePages.services.unshift({ service: 'apartments', datasetVersion: 'v2', pages: 2 })
  checks.activePages.pages = 3
  checks.seo.services = 2
  checks.seo.pages = 3
  checks.performance.services = 2
  checks.performance.versions = 2
  assert.doesNotThrow(() => validateEvidence(multiple))
  for (const mutate of [
      value => { value.dataAtlasChecks.provenance.payloadSha256 = 'b'.repeat(64) },
      value => { value.dataAtlasChecks.provenance.payloadFileCount = 16 },
      value => { value.dataAtlasChecks.activePages.services[0].service = 'apartments' },
      value => { value.dataAtlasChecks.activePages.services[0].datasetVersion = 'v2' },
      value => { value.dataAtlasChecks.activePages.services[0].pages = 2; value.dataAtlasChecks.activePages.pages = 2; value.dataAtlasChecks.seo.pages = 2 },
      value => { value.dataAtlasChecks.seo.services = 2 },
      value => { value.dataAtlasChecks.seo.pages = 2 },
      value => { value.dataAtlasChecks.seo.indexable = 2 },
      value => { value.dataAtlasChecks.performance.services = 2; value.dataAtlasChecks.performance.versions = 2 },
      value => { value.dataAtlasChecks.performance.versions = 2 },
      value => { value.dataAtlasChecks.privacy.checkedFiles = 16 },
      value => { value.dataAtlasChecks.secrets.checkedFiles = 16 },
  ]) {
    const changed = structuredClone(valid)
    mutate(changed)
    assert.throws(() => validateEvidence(changed), /Data Atlas/i)
  }
})

test('evidence schema rejects missing, unknown, and malformed keys', () => {
  const valid = validEvidenceFixture()
  assert.deepEqual(validateEvidence(valid), valid)
  for (const invalid of [
    { ...valid, unknown: true },
    Object.fromEntries(Object.entries(valid).filter(([key]) => key !== 'revision')),
    { ...valid, steps: [{ ...valid.steps[0], stdout: 'forbidden' }] },
    { ...valid, artifactManifest: { ...valid.artifactManifest, path: '/tmp/private' } },
    { ...valid, artifactManifest: { sha256: 'bad', fileCount: 0 } },
    { ...valid, databaseTests: { steps: [{ name: 'test-database', count: Number.MAX_SAFE_INTEGER + 1 }], total: 0 } },
    { ...valid, databaseTests: { steps: [{ name: 'test-database', count: 7 }], total: 8 } },
    { ...valid, status: 'failed', failure: null },
  ]) assert.throws(() => validateEvidence(invalid), /evidence|Data Atlas/i)
})

test('evidence has revision, mode, UTC timing, step durations, artifact and database metadata, and project fingerprint only', async () => {
  const state = executionFixture('development')
  try {
    state.dependencies.plan = passingPlan('development', state.evidence, ['check'])
    state.dependencies.developmentUrl = DEVELOPMENT_URL
    state.dependencies.fetch = async () => ({ ok: true, status: 200, text: async () => '' })
    await runReleaseGate(state.options, state.dependencies)
    const evidence = state.evidence()
    assert.deepEqual(Object.keys(evidence).sort(), [
      'artifactManifest', 'dataAtlasArtifact', 'dataAtlasChecks', 'databaseTests', 'developmentProjectFingerprint', 'durationMs', 'failure', 'finishedAt', 'mode',
      'productionProjectFingerprint', 'readinessEvidence', 'revision', 'runId', 'schemaVersion', 'startedAt', 'status', 'steps',
    ])
    assert.equal(evidence.revision, state.dependencies.revision)
    assert.equal(evidence.mode, 'development')
    assert.equal(evidence.developmentProjectFingerprint, state.options.projectFingerprint)
    assert.equal(evidence.productionProjectFingerprint, null)
    assert.ok(evidence.startedAt.endsWith('Z') && evidence.finishedAt.endsWith('Z'))
    assert.ok(evidence.steps.every((step) => Number.isInteger(step.durationMs)))
    assert.equal(evidence.artifactManifest.fileCount, 17)
    assert.deepEqual(evidence.databaseTests, { steps: MANDATORY_DATABASE_COUNTS, total: MANDATORY_DATABASE_TOTAL })
    assert.equal(evidence.readinessEvidence, null)
  } finally {
    state.close()
  }
})

test('evidence excludes diagnostics, URLs, bodies, credentials, Markdown, and user data', async () => {
  const state = executionFixture('development')
  try {
    const forbidden = [
      DEVELOPMENT_URL,
      'stdout-private-user@example.com',
      'stderr-private-user@example.com',
      'eyJhbGciOiJIUzI1NiJ9.payload.signature',
      'sb_publishable_do-not-store',
      '# markdown heading',
    ]
    state.dependencies.plan = passingPlan('development', state.evidence, ['broken'])
    state.dependencies.runner = async ({ name }) => name === 'broken'
      ? { code: 1, stdout: forbidden.join(' '), stderr: forbidden.join(' ') }
      : { code: 0 }
    await assert.rejects(runReleaseGate(state.options, state.dependencies))
    const serialized = JSON.stringify(state.evidence())
    for (const value of forbidden) assert.equal(serialized.includes(value), false, value)
    assert.doesNotMatch(serialized, /stdout|stderr|environment|request|response|body|jwt|key/i)
  } finally {
    state.close()
  }
})

test('partial evidence writes remove their temporary sibling and preserve the sanitized write failure', async () => {
  const state = executionFixture()
  try {
    let temporary
    const removed = []
    state.dependencies.filesystem.writeFile = async (file, contents) => {
      temporary = file
      state.writes.set(file, `${contents.slice(0, 16)}\"status\":\"passed\"`)
      throw new Error('private original write failure')
    }
    state.dependencies.filesystem.rm = async (file) => {
      removed.push(file)
      state.writes.delete(file)
      throw new Error('private cleanup failure')
    }

    await assert.rejects(
      runReleaseGate(state.options, state.dependencies),
      (error) => {
        assert.equal(error.stepName, 'invalidate-release-evidence')
        assert.equal(error.kind, 'evidence')
        assert.match(error.message, /could not invalidate: write an evidence tombstone failed/i)
        assert.doesNotMatch(error.message, /private|cleanup/i)
        return true
      },
    )
    assert.match(path.basename(temporary), /^\.release\.json\..+\.tmp$/)
    assert.deepEqual(removed, [temporary])
    assert.equal(state.writes.has(temporary), false)
    assert.equal(state.writes.has(state.options.evidencePath), false)
    assert.equal(state.renames.length, 0)
  } finally {
    state.close()
  }
})

test('evidence is written to a temporary sibling and atomically renamed', async () => {
  const state = executionFixture()
  try {
    const writePaths = []
    const baseWrite = state.dependencies.filesystem.writeFile
    state.dependencies.filesystem.writeFile = async (file, contents) => {
      writePaths.push(file)
      return baseWrite(file, contents)
    }
    state.dependencies.plan = passingPlan('local', state.evidence, [])
    await runReleaseGate(state.options, state.dependencies)
    assert.equal(state.renames.length, 2)
    assert.deepEqual(writePaths, state.renames.map(([temporary]) => temporary))
    assert.equal(writePaths.includes(state.options.evidencePath), false)
    for (const [temporary, target] of state.renames) {
      assert.equal(path.dirname(temporary), path.dirname(target))
      assert.equal(target, state.options.evidencePath)
      assert.notEqual(temporary, target)
      assert.match(path.basename(temporary), /^\.release\.json\..+\.tmp$/)
    }
    assert.notEqual(state.renames[0][0], state.renames[1][0])
    assert.equal(state.evidence().status, 'passed')
    assert.doesNotThrow(() => validateEvidence(state.evidence()))
  } finally {
    state.close()
  }
})

test('failure evidence is unambiguously not successful release proof', async () => {
  const state = executionFixture()
  try {
    state.dependencies.plan = passingPlan('local', state.evidence, ['verify-benefit-claims-release'])
    state.dependencies.runner = async ({ name }) => ({ code: name === 'verify-benefit-claims-release' ? 1 : 0 })
    await assert.rejects(runReleaseGate(state.options, state.dependencies))
    const evidence = state.evidence()
    assert.equal(evidence.status, 'failed')
    assert.deepEqual(Object.keys(evidence.failure).sort(), ['kind', 'message', 'step'])
    assert.equal(evidence.steps.some((step) => step.status === 'failed'), true)
    assert.equal(evidence.failure.step, 'verify-benefit-claims-release')
    assert.equal('releaseProof' in evidence, false)
  } finally {
    state.close()
  }
})

test('Task 16 sentinels are actionable and exit non-zero', async () => {
  for (const file of ['community-e2e-sentinel.mjs', 'development-integration-sentinel.mjs']) {
    const result = await runChild(process.execPath, [path.join(import.meta.dirname, file)], { encoding: 'utf8' })
    assert.notEqual(result.status, 0)
    assert.match(`${result.stdout}${result.stderr}`, /Task 16/i)
    assert.match(`${result.stdout}${result.stderr}`, /replace.*sentinel|implement/i)
  }
})

test('option parsing is pure with respect to argv, env, and context inputs', () => {
  const state = fixture()
  try {
    const argv = ['--site-root', state.siteRoot, '--evidence', state.evidence]
    const env = {}
    const context = { ...state.context }
    const snapshots = [structuredClone(argv), structuredClone(env), { ...context }]
    parseReleaseOptions(argv, env, context)
    assert.deepEqual(argv, snapshots[0])
    assert.deepEqual(env, snapshots[1])
    assert.deepEqual(context, snapshots[2])
  } finally {
    state.close()
  }
})

test('binds passed reproducibility evidence to identical manifest bytes and exact file count', () => {
  const manifest = Buffer.from(`${'a'.repeat(64)}  ./assets/app.js\n${'b'.repeat(64)}  ./index.html\n`)
  assert.deepEqual(parseReproducibilityManifests(manifest, manifest), {
    sha256: createHash('sha256').update(manifest).digest('hex'), fileCount: 2,
  })
})

test('fails closed when passed reproducibility manifests are missing, mismatched, or empty', async () => {
  for (const scenario of ['missing', 'mismatched', 'empty']) {
    const state = executionFixture()
    try {
      const originalOpen = state.dependencies.filesystem.open
      state.dependencies.filesystem.open = async (file, flags) => {
        if (!file.endsWith('.sha256')) return originalOpen(file, flags)
        if (scenario === 'missing') throw new Error('missing private path')
        const bytes = Buffer.from(scenario === 'empty' ? '' : file.endsWith('build-1.sha256') ? 'aaa' : 'bbb')
        let offset = 0
        return {
          stat: async () => ({ isFile: () => true, size: bytes.length }),
          read: async (buffer, start, length) => { const bytesRead = bytes.copy(buffer, start, offset, offset + length); offset += bytesRead; return { bytesRead, buffer } },
          close: async () => {},
        }
      }
      await assert.rejects(runReleaseGate(state.options, state.dependencies), /manifest/i, scenario)
      assert.equal(state.evidence().status, 'failed', scenario)
      assert.equal(state.evidence().artifactManifest, null, scenario)
    } finally { state.close() }
  }
})

test('readiness inputs and reproducibility manifests enforce bounded reads through opened file handles', async () => {
  const cases = [
    ['readiness', 64 * 1024],
    ['manifest', 1024 * 1024],
  ]
  for (const [kind, limit] of cases) {
    for (const scenario of ['declared', 'growing']) {
      const state = executionFixture(kind === 'readiness' ? 'production-readiness' : 'local')
      try {
        const secret = `private-${kind}-${scenario}@example.com`
        let bytesRead = 0
        let closed = false
        state.dependencies.plan = kind === 'readiness'
          ? compactPlan('production-readiness', state.evidence, ['validate-production-readiness-evidence'])
          : passingPlan('local', state.evidence, ['verify-site-reproducibility'])
        state.dependencies.plan.steps[0].kind = kind === 'readiness' ? 'internal' : undefined
        state.dependencies.filesystem.readFile = async () => { throw new Error(`${secret} unbounded read`) }
        const originalOpen = state.dependencies.filesystem.open
        state.dependencies.filesystem.open = async (file, flags) => {
          if (kind === 'readiness' && !Object.values(state.readinessEvidence).includes(file)) return originalOpen(file, flags)
          return {
          stat: async () => ({ isFile: () => true, size: scenario === 'declared' ? limit + 1 : 1 }),
          read: async (buffer, offset, length) => {
            const count = Math.min(length, 32 * 1024)
            buffer.fill(0x61, offset, offset + count)
            bytesRead += count
            return { bytesRead: count, buffer }
          },
          close: async () => { closed = true },
        }
        }

        await assert.rejects(runReleaseGate(state.options, state.dependencies), /evidence|manifest/i)

        const maximumRead = (limit + 1) * (kind === 'manifest' ? 2 : 1)
        assert.ok(bytesRead <= maximumRead, `${kind}/${scenario} read ${bytesRead} bytes`)
        assert.equal(closed, true, `${kind}/${scenario}`)
        assert.equal(JSON.stringify(state.evidence()).includes(secret), false, `${kind}/${scenario}`)
      } finally {
        state.close()
      }
    }
  }
})

test('reproducibility manifests require canonical sha256sum records, safe unique paths, and C ordering', async () => {
  const digestA = 'a'.repeat(64)
  const digestB = 'b'.repeat(64)
  const cases = {
    'short digest': `aaa  ./index.html\n`,
    'single separator': `${digestA} ./index.html\n`,
    'absolute path': `${digestA}  /etc/passwd\n`,
    'parent traversal': `${digestA}  ./assets/../secret\n`,
    'duplicate path': `${digestA}  ./index.html\n${digestB}  ./index.html\n`,
    'unsorted path': `${digestA}  ./z.html\n${digestB}  ./a.html\n`,
  }
  for (const [scenario, manifest] of Object.entries(cases)) {
    assert.throws(() => validateManifestBytes(Buffer.from(manifest)), /manifest/i, scenario)
  }
})

test('database helpers may omit summaries, stderr summaries are counted, and the real plan continues past storage upgrade', async () => {
  const state = executionFixture()
  try {
    const calls = []
    const rawDetail = 'private-storage-upgrade-detail@example.com'
    state.dependencies.plan = passingPlan('local', state.evidence, [
      'test-storage-upgrade',
      'test-public-listing-upgrade',
      'test-database',
      'lint-database',
    ])
    state.dependencies.runner = async ({ name }) => {
      calls.push(name)
      if (name === 'test-storage-upgrade') return { code: 0, stdout: `ok - upgraded\n${rawDetail}\n`, stderr: '' }
      if (name === 'test-public-listing-upgrade') return { code: 0, stdout: '', stderr: 'ok 1\nTests=3\n' }
      if (name === 'test-database') return { code: 0, stdout: '', stderr: '1..7\nTests=7\n' }
      return { code: 0, stdout: '', stderr: '' }
    }

    const evidence = await runReleaseGate(state.options, state.dependencies)

    assert.deepEqual(calls, [
      'test-storage-upgrade',
      'test-public-listing-upgrade',
      'test-database',
      'lint-database',
      'cleanup-local-supabase',
    ])
    assert.deepEqual(evidence.databaseTests, expectedDatabaseEvidence([
      { name: 'test-public-listing-upgrade', count: 3 },
      { name: 'test-database', count: 7 },
    ]))
    assert.equal(JSON.stringify(evidence).includes(rawDetail), false)
  } finally {
    state.close()
  }
})

test('new benefit database suites clean up explicitly before their final standalone positive count', () => {
  const contracts = [
    [
      path.join(import.meta.dirname, '../supabase/tests/benefit_title_upgrade.sh'),
      'benefit title upgrade, lock race, invalid-title rollback, and canonical collision rollback fixtures passed',
      4,
    ],
    [
      path.join(import.meta.dirname, '../supabase/tests/benefit_seed_importer_integration.sh'),
      'benefit seed importer integration PASS: trigger rewrites rolled back; schema, dry-run, receipt, late-failure, apply, replay verified',
      7,
    ],
    [
      path.join(import.meta.dirname, '../supabase/tests/opendart_benefit_importer_integration.sh'),
      'OpenDART importer integration PASS: dry-run, apply, replay, collision, rollback, preservation',
      1,
    ],
  ]
  for (const [file, successProse, count] of contracts) {
    const source = readFileSync(file, 'utf8')
    const lines = source.split('\n')
    const nonemptyLines = lines.filter(line => line.trim() !== '')
    const cleanupStart = lines.indexOf('cleanup() {')
    const fallbackTrap = lines.findIndex(line => /^trap .* EXIT$/.test(line))
    const cleanupLines = lines.slice(cleanupStart, fallbackTrap)
    const successLine = lines.indexOf(`printf '${successProse}\\n'`)
    const explicitCleanup = lines.lastIndexOf('cleanup 0')
    const summaryLine = lines.indexOf(`printf 'Tests=${count}\\n'`)
    const requiresPostCleanupSuccess = file.endsWith('opendart_benefit_importer_integration.sh')

    assert.ok(cleanupStart >= 0 && fallbackTrap > cleanupStart, file)
    assert.equal(cleanupLines.filter(line => line.trim() === 'trap - EXIT INT TERM').length, 1, file)
    assert.equal(cleanupLines.some(line => /^\s*exit(?:\s|$)/.test(line)), false, file)
    assert.ok(cleanupLines.some(line => line.trim() === 'if (( original_status != 0 )); then return "$original_status"; fi'), file)
    assert.ok(cleanupLines.some(line => line.trim() === 'return "$cleanup_status"'), file)
    assert.ok(explicitCleanup >= 0, file)
    assert.ok(requiresPostCleanupSuccess ? explicitCleanup < successLine : successLine < explicitCleanup, file)
    assert.ok(successLine < summaryLine, file)
    assert.equal(lines[explicitCleanup + 1], 'cleanup_status=$?', file)
    assert.equal(lines[explicitCleanup + 2], 'set -e', file)
    assert.equal(lines[explicitCleanup + 3], 'if (( cleanup_status != 0 )); then exit "$cleanup_status"; fi', file)
    assert.equal(lines.slice(explicitCleanup + 1, summaryLine).some(line => /^trap .* EXIT$/.test(line)), false, file)
    assert.equal((source.match(/^printf 'Tests=\d+\\n'$/gm) ?? []).length, 1, file)
    assert.equal(nonemptyLines.at(-1), `printf 'Tests=${count}\\n'`, file)
  }
})

test('OpenDART importer cleanup failure cannot publish a positive count', async () => {
  const file = path.join(import.meta.dirname, '../supabase/tests/opendart_benefit_importer_integration.sh')
  const source = readFileSync(file, 'utf8')
  const bodyStart = source.indexOf('python3 - "$root/source.zip"')
  const cleanupStart = source.lastIndexOf('set +e\ncleanup 0')
  assert.ok(bodyStart > 0 && cleanupStart > bodyStart)
  const harness = `${source.slice(0, bodyStart)}started=1\n${source.slice(cleanupStart)}`
    .replace('cli="$repo/community-app/node_modules/.bin/supabase"', 'cli="${CLEANUP_CLI:?}"')
  const root = mkdtempSync(path.join(tmpdir(), 'opendart-cleanup-contract-'))
  try {
    const script = path.join(root, 'contract.sh')
    const cli = path.join(root, 'supabase')
    writeFileSync(script, harness, { mode: 0o700 })
    writeFileSync(cli, '#!/usr/bin/env bash\n[[ "$1" != stop ]]\n', { mode: 0o700 })
    const result = await runChild('bash', [script], { encoding: 'utf8', env: { ...process.env, CLEANUP_CLI: cli } })
    assert.notEqual(result.status, 0)
    assert.doesNotMatch(result.stdout, /OpenDART importer integration PASS:/)
    assert.doesNotMatch(result.stdout, /^Tests=1$/m)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('OpenDART importer cleanup streams child output to null and continues after failure', async () => {
  const file = path.join(import.meta.dirname, '../supabase/tests/opendart_benefit_importer_integration.sh')
  const source = readFileSync(file, 'utf8')
  const bodyStart = source.indexOf('python3 - "$root/source.zip"')
  const cleanupStart = source.lastIndexOf('set +e\ncleanup 0')
  assert.ok(bodyStart > 0 && cleanupStart > bodyStart)
  const harness = `${source.slice(0, bodyStart)}started=1\n${source.slice(cleanupStart)}`
    .replace('cli="$repo/community-app/node_modules/.bin/supabase"', 'cli="${CLEANUP_CLI:?}"')
  const root = mkdtempSync(path.join(tmpdir(), 'opendart-cleanup-streaming-'))
  try {
    const bin = path.join(root, 'bin')
    mkdirSync(bin)
    const script = path.join(root, 'contract.sh')
    const cli = path.join(bin, 'supabase')
    const fakeRm = path.join(bin, 'rm')
    const trace = path.join(root, 'trace')
    writeFileSync(script, harness, { mode: 0o700 })
    writeFileSync(cli, `#!/usr/bin/env bash
printf '%s\\n' "$*" >>"$CLEANUP_TRACE"
if [[ "$1 $2" == 'db reset' ]]; then
  python3 - <<'PY'
import sys
sentinel = 'SENTINEL-CLEANUP-SECRET https://user:password@example.invalid/private\\n'
for stream in (sys.stdout, sys.stderr):
    stream.write(sentinel)
    stream.write('x' * (2 * 1024 * 1024))
    stream.flush()
PY
  exit 9
fi
exit 0
`, { mode: 0o700 })
    writeFileSync(fakeRm, `#!/usr/bin/env bash
printf 'temporary-cleanup %s\\n' "$*" >>"$CLEANUP_TRACE"
exec /bin/rm "$@"
`, { mode: 0o700 })
    const result = await runChild('bash', [script], {
      encoding: 'utf8', timeout: 15_000,
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, CLEANUP_CLI: cli, CLEANUP_TRACE: trace },
    })
    assert.equal(result.error, undefined)
    assert.notEqual(result.status, 0)
    const output = `${result.stdout}\n${result.stderr}`
    assert.match(output, /database cleanup failed/)
    assert.doesNotMatch(output, /SENTINEL-CLEANUP-SECRET|example\.invalid|password|x{100}/)
    assert.doesNotMatch(result.stdout, /OpenDART importer integration PASS:|^Tests=1$/m)
    const attempts = readFileSync(trace, 'utf8')
    assert.match(attempts, /db reset --local --no-seed/)
    assert.match(attempts, /^stop$/m)
    assert.match(attempts, /temporary-cleanup/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

function canonicalThrough(stepName) {
  const steps = buildReleasePlan({ mode: 'local', siteRoot: '/fixture' }).steps.map(step => step.name)
  return [...steps.slice(0, steps.indexOf(stepName) + 1), 'cleanup-local-supabase']
}

function databaseBefore(stepName) {
  const order = buildReleasePlan({ mode: 'local', siteRoot: '/fixture' }).steps.map(step => step.name)
  const steps = MANDATORY_DATABASE_COUNTS.filter(item => order.indexOf(item.name) < order.indexOf(stepName))
  return steps.length ? { steps, total: steps.reduce((sum, item) => sum + item.count, 0) } : null
}

test('mandatory database suites reject missing, zero, and duplicate summaries and accept real success output shapes', async () => {
  const realSuccess = {
    'test-benefit-title-upgrade': 'upgrade fixture passed\nlock race passed\ninvalid-title rollback passed\ncanonical collision rollback passed\nTests=4\n',
    'test-benefit-seed-importer': 'trigger rewrites rolled back\nschema, dry-run, receipt, late-failure, apply, replay verified\nTests=7\n',
    'test-opendart-benefit-importer': 'OpenDART importer integration PASS\nTests=1\n',
    'test-operator-benefit-importer': 'Tests=42\n',
    'test-database': CANONICAL_PROVE_OUTPUT,
  }
  for (const suite of ['test-benefit-title-upgrade', 'test-benefit-seed-importer', 'test-opendart-benefit-importer', 'test-operator-benefit-importer']) {
    for (const [label, output] of [
      ['missing', realSuccess[suite].replace(/^Tests=.*\n$/m, '')],
      ['zero', realSuccess[suite].replace(/^Tests=.*$/m, 'Tests=0')],
      ['duplicate', `${realSuccess[suite]}Tests=${MANDATORY_DATABASE_COUNTS.find(item => item.name === suite).count}\n`],
    ]) {
      const state = executionFixture()
      try {
        state.dependencies.plan = compactPlan('local', state.evidence, [suite, 'never'])
        state.dependencies.runner = async ({ name }) => {
          const stdout = name === suite ? output : ''
          return {
            code: 0,
            stdout,
            orderedTranscript: name === suite
              ? transcript(stdout ? [{ stream: 'stdout', chunk: stdout }] : [])
              : undefined,
          }
        }
        await assert.rejects(runReleaseGate(state.options, state.dependencies), new RegExp(`${suite}.*(?:Tests|summary|positive|duplicate)`, 'i'), `${suite}/${label}`)
        assert.deepEqual(state.evidence().databaseTests, databaseBefore(state.evidence().failure.step), `${suite}/${label}`)
      } finally {
        state.close()
      }
    }
  }

  const state = executionFixture()
  try {
    state.dependencies.plan = passingPlan('local', state.evidence, MANDATORY_DATABASE_COUNTS.map(({ name }) => name))
    state.dependencies.runner = async ({ name }) => {
      const stdout = realSuccess[name] ?? ''
      return {
        code: 0,
        stdout,
        ...(['test-benefit-title-upgrade', 'test-benefit-seed-importer', 'test-opendart-benefit-importer', 'test-operator-benefit-importer'].includes(name)
          ? { orderedTranscript: transcript([{ stream: 'stdout', chunk: stdout }]) }
          : {}),
      }
    }
    const evidence = await runReleaseGate(state.options, state.dependencies)
    assert.deepEqual(evidence.databaseTests, {
      steps: MANDATORY_DATABASE_COUNTS,
      total: MANDATORY_DATABASE_TOTAL,
    })
  } finally {
    state.close()
  }
})

test('mandatory standalone database summaries reject later nonempty output in their own captured stream', async () => {
  for (const stream of ['stdout', 'stderr']) {
    const state = executionFixture()
    try {
      const suite = 'test-benefit-title-upgrade'
      const output = 'upgrade fixture passed\nTests=4\nPOST_SUMMARY_OUTPUT\n'
      state.dependencies.plan = passingPlan('local', state.evidence, [suite, 'never'])
      state.dependencies.runner = async ({ name }) => ({
        code: 0,
        stdout: name === suite && stream === 'stdout' ? output : '',
        stderr: name === suite && stream === 'stderr' ? output : '',
        orderedTranscript: name === suite ? transcript([{ stream, chunk: output }]) : undefined,
      })

      await assert.rejects(
        runReleaseGate(state.options, state.dependencies),
        new RegExp(`${suite}.*(?:final|summary|Tests)`, 'i'),
        stream,
      )
      const evidence = state.evidence()
      assert.equal(evidence.status, 'failed', stream)
      assert.equal(evidence.databaseTests, null, stream)
    } finally {
      state.close()
    }
  }
})

test('mandatory standalone suites fail closed without a production-shaped ordered transcript', async () => {
  const state = executionFixture()
  try {
    const suite = 'test-benefit-title-upgrade'
    state.dependencies.plan = passingPlan('local', state.evidence, [suite])
    state.dependencies.runner = async ({ name }) => ({
      code: 0,
      stdout: name === suite ? 'upgrade fixture passed\nTests=4\n' : '',
      stderr: '',
    })
    await assert.rejects(runReleaseGate(state.options, state.dependencies), /ordered transcript/i)
    assert.deepEqual(state.evidence().databaseTests, databaseBefore(state.evidence().failure.step))
  } finally {
    state.close()
  }
})

test('mandatory standalone summary is the unique final stdout line in ordered cross-stream output', async () => {
  for (const [label, events, accepted] of [
    ['diagnostic before summary', [
      { stream: 'stderr', chunk: 'tool diagnostic\n' },
      { stream: 'stdout', chunk: 'upgrade fixture passed\nTests=4\n' },
    ], true],
    ['stderr summary', [{ stream: 'stderr', chunk: 'Tests=4\n' }], false],
    ['stderr after summary', [
      { stream: 'stdout', chunk: 'Tests=4\n' },
      { stream: 'stderr', chunk: 'late diagnostic\n' },
    ], false],
    ['stdout bytes after summary', [{ stream: 'stdout', chunk: 'Tests=4\nlate output' }], false],
  ]) {
    const state = executionFixture()
    try {
      const suite = 'test-benefit-title-upgrade'
      const stdout = events.filter(event => event.stream === 'stdout').map(event => event.chunk).join('')
      const stderr = events.filter(event => event.stream === 'stderr').map(event => event.chunk).join('')
      state.dependencies.plan = passingPlan('local', state.evidence, [suite])
      state.dependencies.runner = async ({ name }) => name === suite
        ? { code: 0, stdout, stderr, orderedTranscript: transcript(events) }
        : passingResult(name)
      if (accepted) {
        const evidence = await runReleaseGate(state.options, state.dependencies)
        assert.deepEqual(evidence.databaseTests, expectedDatabaseEvidence([{ name: suite, count: 4 }]))
      } else {
        await assert.rejects(runReleaseGate(state.options, state.dependencies), /summary|stdout|final|ordered transcript/i, label)
        assert.deepEqual(state.evidence().databaseTests, databaseBefore(state.evidence().failure.step), label)
      }
    } finally {
      state.close()
    }
  }
})

test('operator importer protocol rejects stderr, unterminated, out-of-order, malformed, and truncated summaries', async () => {
  const suite = 'test-operator-benefit-importer'
  const cases = [
    ['stderr', { stdout: '', stderr: 'Tests=42\n', orderedTranscript: transcript([{ stream: 'stderr', chunk: 'Tests=42\n' }]) }],
    ['pre-summary stderr', { stdout: 'Tests=42\n', stderr: 'private diagnostic\n', orderedTranscript: transcript([{ stream: 'stderr', chunk: 'private diagnostic\n' }, { stream: 'stdout', chunk: 'Tests=42\n' }]) }],
    ['missing', { stdout: '', stderr: '', orderedTranscript: transcript([]) }],
    ['duplicate', { stdout: 'Tests=42\nTests=42\n', stderr: '', orderedTranscript: transcript([{ stream: 'stdout', chunk: 'Tests=42\nTests=42\n' }]) }],
    ['zero', { stdout: 'Tests=0\n', stderr: '', orderedTranscript: transcript([{ stream: 'stdout', chunk: 'Tests=0\n' }]) }],
    ['conflicting', { stdout: 'Tests=42\nTests=43\n', stderr: '', orderedTranscript: transcript([{ stream: 'stdout', chunk: 'Tests=42\nTests=43\n' }]) }],
    ['unterminated', { stdout: 'Tests=42', stderr: '', orderedTranscript: transcript([{ stream: 'stdout', chunk: 'Tests=42' }]) }],
    ['out-of-order', { stdout: 'Tests=42\nlate\n', stderr: '', orderedTranscript: transcript([{ stream: 'stdout', chunk: 'Tests=42\n' }, { stream: 'stdout', chunk: 'late\n' }]) }],
    ['malformed', { stdout: 'Tests=forty-two\n', stderr: '', orderedTranscript: transcript([{ stream: 'stdout', chunk: 'Tests=forty-two\n' }]) }],
    ['truncated', { stdout: 'Tests=42\n', stderr: '', streamMetadata: { stdout: { bytes: 20_000, truncated: true } }, orderedTranscript: transcript([{ stream: 'stdout', chunk: 'Tests=42\n' }]) }],
  ]
  for (const [label, result] of cases) {
    const state = executionFixture()
    try {
      state.dependencies.plan = passingPlan('local', state.evidence, [suite])
      state.dependencies.runner = async ({ name }) => name === suite ? { code: 0, ...result } : passingResult(name)
      await assert.rejects(runReleaseGate(state.options, state.dependencies), /Tests|summary|stdout|stderr|protocol|final|truncated|ordered transcript/i, label)
      assert.deepEqual(state.evidence().databaseTests, databaseBefore(state.evidence().failure.step), label)
    } finally {
      state.close()
    }
  }
})

test('mandatory ordered transcript rejects combined output over its cap before accepting a final summary', async () => {
  const state = executionFixture()
  try {
    const suite = 'test-benefit-title-upgrade'
    const stderr = `${'e'.repeat(9_000)}\n`
    const stdout = `${'o'.repeat(9_000)}\nTests=4\n`
    const events = [
      { stream: 'stderr', chunk: stderr },
      { stream: 'stdout', chunk: stdout },
    ]
    state.dependencies.plan = passingPlan('local', state.evidence, [suite])
    state.dependencies.runner = async ({ name }) => name === suite
      ? { code: 0, stdout, stderr, orderedTranscript: transcript(events) }
      : passingResult(name)
    await assert.rejects(runReleaseGate(state.options, state.dependencies), /ordered transcript.*(?:limit|exceeded|incomplete)/i)
    assert.deepEqual(state.evidence().databaseTests, databaseBefore(state.evidence().failure.step))
  } finally {
    state.close()
  }
})

test('passed local and development evidence requires each mandatory database count exactly once', () => {
  const base = {
    schemaVersion: 3,
    runId: '123e4567-e89b-42d3-a456-426614174000',
    revision: '7212072813f97d8c21266f5ec72a2b2bb6754967',
    mode: 'local',
    status: 'passed',
    startedAt: '2026-10-03T00:00:00.000Z',
    finishedAt: '2026-10-03T00:00:01.000Z',
    durationMs: 1000,
    developmentProjectFingerprint: null,
    productionProjectFingerprint: null,
    artifactManifest: { sha256: 'a'.repeat(64), fileCount: 2 },
    dataAtlasArtifact: { sha256: 'a'.repeat(64), fileCount: 17, directoryCount: 3 },
    dataAtlasChecks: completeDataAtlasChecks(),
    databaseTests: { steps: MANDATORY_DATABASE_COUNTS, total: MANDATORY_DATABASE_TOTAL },
    readinessEvidence: null,
    steps: validEvidenceFixture().steps,
    failure: null,
  }
  assert.doesNotThrow(() => validateEvidence(base))
  assert.doesNotThrow(() => validateEvidence({
    ...base,
    databaseTests: {
      steps: [...MANDATORY_DATABASE_COUNTS, { name: 'test-storage-upgrade', count: 0 }],
      total: MANDATORY_DATABASE_TOTAL,
    },
  }))
  for (const databaseTests of [
    null,
    { steps: MANDATORY_DATABASE_COUNTS.slice(1), total: 1154 },
    { steps: [...MANDATORY_DATABASE_COUNTS, MANDATORY_DATABASE_COUNTS[0]], total: 1162 },
    { steps: MANDATORY_DATABASE_COUNTS.map(item => item.name === 'test-benefit-title-upgrade' ? { ...item, count: 0 } : item), total: 1154 },
    { steps: [...MANDATORY_DATABASE_COUNTS, { name: 'test-storage-upgrade', count: 1 }, { name: 'test-storage-upgrade', count: 1 }], total: 1160 },
  ]) assert.throws(() => validateEvidence({ ...base, databaseTests }), /database/i)

  const production = {
    ...base,
    mode: 'production-readiness',
    developmentProjectFingerprint: 'a'.repeat(64),
    productionProjectFingerprint: 'b'.repeat(64),
    databaseTests: null,
    steps: buildReleasePlan({ mode: 'production-readiness', siteRoot: '/fixture', evidencePath: '/evidence' }).steps.map(({ name }) => ({ name, status: 'passed', startedAt: base.startedAt, finishedAt: base.finishedAt, durationMs: 1000 })),
    readinessEvidence: {
      localE2e: { revision: base.revision, finishedAt: base.finishedAt },
      developmentIntegration: { revision: base.revision, finishedAt: base.finishedAt, projectFingerprint: 'a'.repeat(64) },
      productionBackup: { revision: base.revision, finishedAt: base.finishedAt, projectFingerprint: 'b'.repeat(64), backupChecksum: 'c'.repeat(64) },
    },
  }
  assert.doesNotThrow(() => validateEvidence(production))
})

test('canonical test-database accepts the real prove aggregate summary', async () => {
  const state = executionFixture()
  try {
    const proveOutput = [
      'All tests successful.',
      'Files=13, Tests=1146,  9 wallclock secs ( 0.18 usr  0.04 sys +  0.21 cusr  0.11 csys =  0.54 CPU)',
      'Result: PASS',
      '',
    ].join('\n')
    state.dependencies.plan = passingPlan('local', state.evidence, ['test-database'])
    state.dependencies.runner = async ({ name }) => ({
      code: 0,
      stdout: name === 'test-database' ? proveOutput : '',
      stderr: '',
    })

    const evidence = await runReleaseGate(state.options, state.dependencies)

    assert.deepEqual(evidence.databaseTests, expectedDatabaseEvidence([{ name: 'test-database', count: 1146 }]))
    assert.equal(JSON.stringify(evidence).includes('All tests successful'), false)
  } finally {
    state.close()
  }
})

const RUNNER_OUTPUT_LIMIT = 16 * 1024
const CANONICAL_PROVE_OUTPUT = [
  'All tests successful.',
  'Files=13, Tests=1146,  9 wallclock secs ( 0.18 usr  0.04 sys +  0.21 cusr  0.11 csys =  0.54 CPU)',
  'Result: PASS',
  '',
].join('\n')

test('default runner rejects a failure hidden before truncated stdout or stderr', async () => {
  for (const stream of ['stdout', 'stderr']) {
    const rawSecret = `private-truncated-${stream}@example.com`
    const spawnImplementation = () => {
      const child = new EventEmitter()
      child.stdout = new EventEmitter()
      child.stderr = new EventEmitter()
      child.kill = () => true
      setImmediate(() => {
        for (const chunk of [`Result: FAIL\n${rawSecret}\n`, 'x'.repeat(RUNNER_OUTPUT_LIMIT), `\n${CANONICAL_PROVE_OUTPUT}`]) child[stream].emit('data', Buffer.from(chunk))
        child.emit('close', 0, null)
      })
      return child
    }
    const result = await runReleaseCommand({ name: 'test-database', command: 'node', args: [], environment: {} }, { repoRoot: '/tmp', spawnImplementation })
    assert.equal(result.streamMetadata[stream].truncated, true)
    assert.throws(() => databaseTestCount('test-database', result), error => /truncated|incomplete/i.test(error.message) && !error.message.includes(rawSecret), stream)
  }
})

test('default runner preserves chunk-split summaries and rejects any later cross-stream byte', async () => {
  for (const [label, emit, accepted] of [
    ['split', child => { child.stdout.emit('data', Buffer.from('Tests=')); child.stdout.emit('data', Buffer.from('4\n')) }, true],
    ['later stderr', child => { child.stdout.emit('data', Buffer.from('Tests=4\n')); child.stderr.emit('data', Buffer.from('late diagnostic\n')) }, false],
  ]) {
    const spawnImplementation = () => {
      const child = new EventEmitter()
      child.stdout = new EventEmitter()
      child.stderr = new EventEmitter()
      child.kill = () => true
      setImmediate(() => { emit(child); child.emit('close', 0, null) })
      return child
    }
    const result = await runReleaseCommand({ name: 'test-benefit-title-upgrade', command: 'node', args: [], environment: {} }, { repoRoot: '/tmp', spawnImplementation })
    if (accepted) assert.equal(databaseTestCount('test-benefit-title-upgrade', result), 4, label)
    else assert.throws(() => databaseTestCount('test-benefit-title-upgrade', result), /final|summary|ordered transcript/i, label)
  }
})

test('database protocol rejects explicit per-stream truncation metadata, including optional helpers', async () => {
  for (const [stepName, stream] of [
    ['test-database', 'stdout'],
    ['test-database', 'stderr'],
    ['test-storage-upgrade', 'stdout'],
    ['test-storage-upgrade', 'stderr'],
  ]) {
    const state = executionFixture()
    try {
      const rawSecret = `private-explicit-${stepName}-${stream}@example.com`
      state.dependencies.plan = passingPlan('local', state.evidence, [stepName])
      state.dependencies.runner = async ({ name }) => {
        if (name !== stepName) return { code: 0, stdout: '', stderr: '' }
        const output = stepName === 'test-database' ? CANONICAL_PROVE_OUTPUT : `optional helper detail\n${rawSecret}\n`
        return {
          code: 0,
          stdout: stream === 'stdout' ? output : '',
          stderr: stream === 'stderr' ? output : '',
          streamMetadata: {
            stdout: { bytes: stream === 'stdout' ? Buffer.byteLength(output) + 1 : 0, truncated: stream === 'stdout' },
            stderr: { bytes: stream === 'stderr' ? Buffer.byteLength(output) + 1 : 0, truncated: stream === 'stderr' },
          },
        }
      }

      await assert.rejects(
        runReleaseGate(state.options, state.dependencies),
        (error) => new RegExp(`${stepName}.*(truncated|incomplete)`, 'i').test(error.message)
          && !error.message.includes(rawSecret),
        `${stepName} ${stream}`,
      )
      assert.deepEqual(state.evidence().databaseTests, databaseBefore(state.evidence().failure.step), `${stepName} ${stream}`)
      assert.equal(JSON.stringify(state.evidence()).includes(rawSecret), false, `${stepName} ${stream}`)
    } finally {
      state.close()
    }
  }
})

test('database protocol accepts exactly 16 KiB but rejects oversized injected output', async () => {
  const exact = `${'x'.repeat(RUNNER_OUTPUT_LIMIT - Buffer.byteLength('\nTests=7\n'))}\nTests=7\n`
  assert.equal(Buffer.byteLength(exact), RUNNER_OUTPUT_LIMIT)

  const accepted = executionFixture()
  try {
    accepted.dependencies.plan = passingPlan('local', accepted.evidence, ['test-database'])
    accepted.dependencies.runner = async () => ({ code: 0, stdout: exact, stderr: '' })
    const evidence = await runReleaseGate(accepted.options, accepted.dependencies)
    assert.deepEqual(evidence.databaseTests, expectedDatabaseEvidence([{ name: 'test-database', count: 7 }]))
  } finally {
    accepted.close()
  }

  const oversized = executionFixture()
  try {
    const rawSecret = 'private-oversized-database-output@example.com'
    oversized.dependencies.plan = passingPlan('local', oversized.evidence, ['test-database'])
    oversized.dependencies.runner = async () => ({
      code: 0,
      stdout: `Result: FAIL\n${rawSecret}\n${'x'.repeat(RUNNER_OUTPUT_LIMIT)}\n${CANONICAL_PROVE_OUTPUT}`,
      stderr: '',
    })
    await assert.rejects(
      runReleaseGate(oversized.options, oversized.dependencies),
      (error) => /test-database.*(truncated|incomplete|limit)/i.test(error.message)
        && !error.message.includes(rawSecret),
    )
    assert.equal(JSON.stringify(oversized.evidence()).includes(rawSecret), false)
  } finally {
    oversized.close()
  }
})

test('database protocol rejects ANSI and control-decorated failure markers without disclosure', async () => {
  const attacks = [
    '\x1b[31mResult: FAIL\x1b[0m',
    '\x1b[31mnot ok 1 - assertion failed\x1b[0m',
    'Result: FAIL\r\x1b[Kdiagnostic',
  ]
  for (const [index, attack] of attacks.entries()) {
    const state = executionFixture()
    try {
      const rawSecret = `private-control-attack-${index}@example.com`
      const stream = index === 1 ? 'stderr' : 'stdout'
      state.dependencies.plan = passingPlan('local', state.evidence, ['test-database'])
      state.dependencies.runner = async ({ name }) => ({
        code: 0,
        stdout: name === 'test-database' && stream === 'stdout'
          ? `${attack}\n${rawSecret}\n${CANONICAL_PROVE_OUTPUT}`
          : '',
        stderr: name === 'test-database' && stream === 'stderr'
          ? `${attack}\n${rawSecret}\n${CANONICAL_PROVE_OUTPUT}`
          : '',
      })

      await assert.rejects(
        runReleaseGate(state.options, state.dependencies),
        (error) => /test-database.*(control|protocol|corrupt)/i.test(error.message)
          && !error.message.includes(rawSecret)
          && !error.message.includes(attack),
        `attack ${index}`,
      )
      assert.deepEqual(state.evidence().databaseTests, databaseBefore(state.evidence().failure.step), `attack ${index}`)
      assert.equal(JSON.stringify(state.evidence()).includes(rawSecret), false, `attack ${index}`)
    } finally {
      state.close()
    }
  }
})

test('optional database helpers cannot bypass control validation when omitting a summary', async () => {
  const state = executionFixture()
  try {
    const rawSecret = 'private-helper-control@example.com'
    state.dependencies.plan = passingPlan('local', state.evidence, ['test-storage-upgrade'])
    state.dependencies.runner = async ({ name }) => ({
      code: 0,
      stdout: name === 'test-storage-upgrade' ? `helper detail\x1b[2K\n${rawSecret}\n` : '',
      stderr: '',
    })
    await assert.rejects(
      runReleaseGate(state.options, state.dependencies),
      (error) => /test-storage-upgrade.*(control|protocol|corrupt)/i.test(error.message)
        && !error.message.includes(rawSecret),
    )
    assert.deepEqual(state.evidence().databaseTests, databaseBefore(state.evidence().failure.step))
    assert.equal(JSON.stringify(state.evidence()).includes(rawSecret), false)
  } finally {
    state.close()
  }
})

test('database protocol rejects bare CR and invisible Unicode format or separator attacks in either stream', async () => {
  const attacks = [
    'Result: FAIL\roverwritten',
    'not ok 1 - failed\roverwritten',
    'Res\u200bult: FAIL',
    'not\u200b ok 1 - failed',
    'Result: FAIL\u2028overwritten',
    'Result: FAIL\u2029overwritten',
    'Result: FAIL\ufeffoverwritten',
    'Result: FAIL\u2066overwritten',
    'Result: FAIL\u202eoverwritten',
  ]
  for (const [index, attack] of attacks.entries()) {
    for (const stream of ['stdout', 'stderr']) {
      const state = executionFixture()
      try {
        const rawSecret = `private-invisible-${index}-${stream}@example.com`
        const output = `${attack}\n${rawSecret}\n${CANONICAL_PROVE_OUTPUT}`
        state.dependencies.plan = passingPlan('local', state.evidence, ['test-database'])
        state.dependencies.runner = async ({ name }) => ({
          code: 0,
          stdout: name === 'test-database' && stream === 'stdout' ? output : '',
          stderr: name === 'test-database' && stream === 'stderr' ? output : '',
        })

        await assert.rejects(
          runReleaseGate(state.options, state.dependencies),
          (error) => /test-database.*(control|protocol|corrupt)/i.test(error.message)
            && !error.message.includes(rawSecret)
            && !error.message.includes(attack),
          `${index} ${stream}`,
        )
        assert.deepEqual(state.evidence().databaseTests, databaseBefore(state.evidence().failure.step), `${index} ${stream}`)
        const serialized = JSON.stringify(state.evidence())
        assert.equal(serialized.includes(rawSecret), false, `${index} ${stream}`)
        assert.equal(serialized.includes(attack), false, `${index} ${stream}`)
      } finally {
        state.close()
      }
    }
  }
})

test('optional database helpers reject invisible Unicode without a summary', async () => {
  for (const [stream, attack] of [
    ['stdout', 'helper\ufeffdetail'],
    ['stderr', 'helper\u2067detail'],
  ]) {
    const state = executionFixture()
    try {
      const rawSecret = `private-helper-invisible-${stream}@example.com`
      state.dependencies.plan = passingPlan('local', state.evidence, ['test-storage-upgrade'])
      state.dependencies.runner = async ({ name }) => ({
        code: 0,
        stdout: name === 'test-storage-upgrade' && stream === 'stdout' ? `${attack}\n${rawSecret}\n` : '',
        stderr: name === 'test-storage-upgrade' && stream === 'stderr' ? `${attack}\n${rawSecret}\n` : '',
      })
      await assert.rejects(
        runReleaseGate(state.options, state.dependencies),
        (error) => /test-storage-upgrade.*(control|protocol|corrupt)/i.test(error.message)
          && !error.message.includes(rawSecret)
          && !error.message.includes(attack),
        stream,
      )
      assert.deepEqual(state.evidence().databaseTests, databaseBefore(state.evidence().failure.step), stream)
      const serialized = JSON.stringify(state.evidence())
      assert.equal(serialized.includes(rawSecret), false, stream)
      assert.equal(serialized.includes(attack), false, stream)
    } finally {
      state.close()
    }
  }
})

test('realistic 1.8 KiB Supabase prove output with CRLF and tabs remains accepted', async () => {
  const state = executionFixture()
  try {
    const tapLines = Array.from({ length: 40 }, (_, index) => `ok ${index + 1} - public.database_case_${index + 1}\t${'.'.repeat(8)}`)
    const output = [
      'community-app/supabase/tests/database.test.sql ..',
      'visible Unicode diagnostic: café 데이터',
      ...tapLines,
      'All tests successful.',
      'Files=13, Tests=1146,  9 wallclock secs ( 0.18 usr  0.04 sys +  0.21 cusr  0.11 csys =  0.54 CPU)',
      'Result: PASS',
      '',
    ].join('\r\n')
    assert.ok(Buffer.byteLength(output) >= 1_800 && Buffer.byteLength(output) < 2_000)
    state.dependencies.plan = passingPlan('local', state.evidence, ['test-database'])
    state.dependencies.runner = async () => ({ code: 0, stdout: output, stderr: '' })

    const evidence = await runReleaseGate(state.options, state.dependencies)

    assert.deepEqual(evidence.databaseTests, expectedDatabaseEvidence([{ name: 'test-database', count: 1146 }]))
  } finally {
    state.close()
  }
})

test('test-database rejects a canonical prove PASS mixed with failure or ambiguous result markers', async () => {
  const prove = [
    'All tests successful.',
    'Files=13, Tests=1146,  9 wallclock secs ( 0.18 usr  0.04 sys +  0.21 cusr  0.11 csys =  0.54 CPU)',
    'Result: PASS',
  ].join('\n')
  for (const [label, output] of [
    ['mixed result failure', `${prove}\nResult: FAIL\n`],
    ['TAP failure', `not ok 1 - database assertion failed\n${prove}\n`],
    ['prove failure summary', `Failed 1/13 test programs. 1/1146 subtests failed.\n${prove}\n`],
    ['duplicate terminal result', `${prove}\nResult: PASS\n`],
  ]) {
    const state = executionFixture()
    try {
      const rawSecret = `private-${label.replaceAll(' ', '-')}@example.com`
      state.dependencies.plan = passingPlan('local', state.evidence, ['test-database'])
      state.dependencies.runner = async ({ name }) => ({
        code: 0,
        stdout: name === 'test-database' ? `${output}${rawSecret}\n` : '',
        stderr: '',
      })

      await assert.rejects(
        runReleaseGate(state.options, state.dependencies),
        (error) => /test-database.*(prove|failure|result|summary)/i.test(error.message)
          && !error.message.includes(rawSecret),
        label,
      )
      assert.deepEqual(state.evidence().databaseTests, databaseBefore(state.evidence().failure.step), label)
      assert.equal(JSON.stringify(state.evidence()).includes(rawSecret), false, label)
    } finally {
      state.close()
    }
  }
})

test('test-database never synthesizes a prove PASS block across stdout and stderr', async () => {
  const state = executionFixture()
  try {
    const rawSecret = 'private-cross-stream-summary@example.com'
    state.dependencies.plan = passingPlan('local', state.evidence, ['test-database'])
    state.dependencies.runner = async ({ name }) => ({
      code: 0,
      stdout: name === 'test-database'
        ? 'All tests successful.\nFiles=13, Tests=1146,  9 wallclock secs ( 0.18 usr  0.04 sys +  0.21 cusr  0.11 csys =  0.54 CPU)'
        : '',
      stderr: name === 'test-database' ? `Result: PASS\n${rawSecret}\n` : '',
    })

    await assert.rejects(
      runReleaseGate(state.options, state.dependencies),
      (error) => /test-database.*(prove|summary)/i.test(error.message) && !error.message.includes(rawSecret),
    )
    assert.deepEqual(state.evidence().databaseTests, databaseBefore(state.evidence().failure.step))
    assert.equal(JSON.stringify(state.evidence()).includes(rawSecret), false)
  } finally {
    state.close()
  }
})

test('standalone database summaries cannot override prove failure markers', async () => {
  const state = executionFixture()
  try {
    const rawSecret = 'private-standalone-failure@example.com'
    state.dependencies.plan = passingPlan('local', state.evidence, ['test-database'])
    state.dependencies.runner = async ({ name }) => ({
      code: 0,
      stdout: name === 'test-database' ? `Tests=7\nResult: FAIL\n${rawSecret}\n` : '',
      stderr: '',
    })

    await assert.rejects(
      runReleaseGate(state.options, state.dependencies),
      (error) => /test-database.*(failure|result|prove)/i.test(error.message) && !error.message.includes(rawSecret),
    )
    assert.deepEqual(state.evidence().databaseTests, databaseBefore(state.evidence().failure.step))
    assert.equal(JSON.stringify(state.evidence()).includes(rawSecret), false)
  } finally {
    state.close()
  }
})

test('ordinary prose containing failure words does not override a standalone database summary', async () => {
  const state = executionFixture()
  try {
    state.dependencies.plan = passingPlan('local', state.evidence, ['test-database'])
    state.dependencies.runner = async ({ name }) => ({
      code: 0,
      stdout: name === 'test-database'
        ? 'This diagnostic is not ok to publish verbatim.\nA prior report Failed 1/13 checks.\nTests=7\n'
        : '',
      stderr: '',
    })

    const evidence = await runReleaseGate(state.options, state.dependencies)

    assert.deepEqual(evidence.databaseTests, expectedDatabaseEvidence([{ name: 'test-database', count: 7 }]))
  } finally {
    state.close()
  }
})

test('prove summaries fail closed when malformed or unsafe', async () => {
  const timing = '  9 wallclock secs ( 0.18 usr  0.04 sys +  0.21 cusr  0.11 csys =  0.54 CPU)'
  for (const [label, summary, expected] of [
    ['malformed test count', `Files=13, Tests=1.5,${timing}`, /valid prove.*summary/i],
    ['non-positive file count', `Files=0, Tests=7,${timing}`, /valid prove.*summary/i],
    ['unsafe test count', `Files=13, Tests=${Number.MAX_SAFE_INTEGER + 1},${timing}`, /safe integer/i],
    ['missing pass result', `Files=13, Tests=7,${timing}\nResult: FAIL`, /valid prove.*summary/i],
  ]) {
    const state = executionFixture()
    try {
      const rawSecret = `private-${label.replaceAll(' ', '-')}@example.com`
      state.dependencies.plan = passingPlan('local', state.evidence, ['test-database'])
      state.dependencies.runner = async ({ name }) => ({
        code: 0,
        stdout: name === 'test-database'
          ? `All tests successful.\n${summary}\n${summary.includes('\n') ? '' : 'Result: PASS\n'}${rawSecret}\n`
          : '',
      })

      await assert.rejects(
        runReleaseGate(state.options, state.dependencies),
        (error) => expected.test(error.message) && !error.message.includes(rawSecret),
        label,
      )
      assert.equal(JSON.stringify(state.evidence()).includes(rawSecret), false, label)
      assert.deepEqual(state.evidence().databaseTests, databaseBefore(state.evidence().failure.step), label)
    } finally {
      state.close()
    }
  }
})

test('mandatory database summaries reject conflicting and identical duplicates', async () => {
  const prove = [
    'All tests successful.',
    'Files=2, Tests=7,  1 wallclock secs ( 0.01 usr  0.02 sys +  0.03 cusr  0.04 csys =  0.10 CPU)',
    'Result: PASS',
  ].join('\n')

  const conflict = executionFixture()
  try {
    conflict.dependencies.plan = passingPlan('local', conflict.evidence, ['test-database'])
    conflict.dependencies.runner = async ({ name }) => ({
      code: 0,
      stdout: name === 'test-database' ? `Tests=8\n${prove}\n` : '',
    })
    await assert.rejects(runReleaseGate(conflict.options, conflict.dependencies), /exactly one Tests=<integer> summary/i)
    assert.deepEqual(conflict.evidence().databaseTests, databaseBefore('test-database'))
  } finally {
    conflict.close()
  }

  const duplicate = executionFixture()
  try {
    duplicate.dependencies.plan = passingPlan('local', duplicate.evidence, ['test-database'])
    duplicate.dependencies.runner = async ({ name }) => ({
      code: 0,
      stdout: name === 'test-database' ? `${prove}\n${prove}\n` : '',
    })
    await assert.rejects(runReleaseGate(duplicate.options, duplicate.dependencies), /exactly one Tests=<integer> summary/i)
    assert.deepEqual(duplicate.evidence().databaseTests, databaseBefore('test-database'))
  } finally {
    duplicate.close()
  }
})

test('embedded prove-like user output is not treated as a database summary or retained', async () => {
  const state = executionFixture()
  try {
    const rawOutput = 'private user text: Files=13, Tests=1146,  9 wallclock secs ( 0.18 usr  0.04 sys +  0.21 cusr  0.11 csys =  0.54 CPU)'
    state.dependencies.plan = passingPlan('local', state.evidence, ['test-database'])
    state.dependencies.runner = async ({ name }) => ({
      code: 0,
      stdout: name === 'test-database' ? `${rawOutput}\nResult: PASS\n` : '',
    })

    await assert.rejects(
      runReleaseGate(state.options, state.dependencies),
      (error) => /must emit a Tests=<integer> summary/i.test(error.message) && !error.message.includes(rawOutput),
    )
    assert.equal(JSON.stringify(state.evidence()).includes(rawOutput), false)
    assert.deepEqual(state.evidence().databaseTests, databaseBefore(state.evidence().failure.step))
  } finally {
    state.close()
  }
})

test('database helper summaries fail closed when explicitly malformed or unsafe', async () => {
  for (const [summary, expected] of [
    ['Tests=1.5\n', /Tests=/i],
    [`Tests=${Number.MAX_SAFE_INTEGER + 1}\n`, /safe integer/i],
  ]) {
    const state = executionFixture()
    try {
      state.dependencies.plan = passingPlan('local', state.evidence, ['test-storage-upgrade', 'never'])
      state.dependencies.runner = async ({ name }) => ({
        code: 0,
        stdout: name === 'test-storage-upgrade' ? summary : '',
        stderr: '',
      })
      await assert.rejects(runReleaseGate(state.options, state.dependencies), expected)
      assert.deepEqual(state.evidence().databaseTests, databaseBefore(state.evidence().failure.step))
      assert.deepEqual(state.evidence().steps.map(({ name }) => name), canonicalThrough('test-storage-upgrade'))
    } finally {
      state.close()
    }
  }
})

test('database test counts are null before tests and malformed or unsafe summaries fail closed', async () => {
  for (const [stdout, expected] of [
    ['', /Tests=/i],
    ['Tests=1.5\n', /Tests=/i],
    [`Tests=${Number.MAX_SAFE_INTEGER + 1}\n`, /safe integer/i],
  ]) {
    const state = executionFixture()
    try {
      state.dependencies.plan = passingPlan('local', state.evidence, ['before', 'test-database'])
      state.dependencies.runner = async ({ name }) => ({ code: 0, stdout: name === 'test-database' ? stdout : '' })
      await assert.rejects(runReleaseGate(state.options, state.dependencies), expected)
      assert.deepEqual(state.evidence().databaseTests, databaseBefore(state.evidence().failure.step))
    } finally {
      state.close()
    }
  }
  const state = executionFixture()
  try {
    state.dependencies.plan = passingPlan('local', state.evidence, ['verify-benefit-claims-release', 'test-database'])
    state.dependencies.runner = async ({ name }) => ({ code: name === 'verify-benefit-claims-release' ? 1 : 0, stdout: 'Tests=99\n' })
    await assert.rejects(runReleaseGate(state.options, state.dependencies))
    assert.deepEqual(state.evidence().databaseTests, databaseBefore(state.evidence().failure.step))
  } finally {
    state.close()
  }
})

test('canonical test-database zero count fails the gate and evidence schema', async () => {
  const state = executionFixture()
  try {
    state.dependencies.plan = passingPlan('local', state.evidence, ['test-database', 'never'])
    state.dependencies.runner = async ({ name }) => ({
      code: 0,
      stdout: name === 'test-database' ? 'Tests=0\n' : '',
    })

    await assert.rejects(runReleaseGate(state.options, state.dependencies), /test-database.*greater than zero/i)

    assert.deepEqual(state.evidence().steps.map(({ name }) => name), canonicalThrough('test-database'))
    const invalid = {
      ...validEvidenceFixture(),
      databaseTests: { steps: [{ name: 'test-database', count: 0 }], total: 0 },
    }
    assert.throws(() => validateEvidence(invalid), /database.*greater than zero/i)
  } finally {
    state.close()
  }
})

test('development body timeout uses resume guidance without fallback or body persistence', async () => {
  const state = executionFixture('development')
  try {
    const bodySecret = 'body-private-user@example.com'
    const urls = []
    const controller = new AbortController()
    let bodyRead = false
    const started = Date.now()
    state.dependencies.plan = passingPlan('development', state.evidence, ['development-read-only-health'])
    state.dependencies.developmentUrl = DEVELOPMENT_URL
    state.dependencies.probeSignal = () => controller.signal
    state.dependencies.fetch = async (url) => {
      urls.push(url)
      return {
        ok: true,
        status: 200,
        text: async () => {
          bodyRead = true
          queueMicrotask(() => controller.abort(new Error(bodySecret)))
          return new Promise(() => {})
        },
      }
    }
    await assert.rejects(runReleaseGate(state.options, state.dependencies), /resume.*development.*project/i)
    assert.equal(bodyRead, true)
    assert.ok(Date.now() - started < 500, 'injected body timeout must finish promptly')
    assert.deepEqual(urls, [`${DEVELOPMENT_URL}/auth/v1/health`])
    assert.equal(JSON.stringify(state.evidence()).includes(bodySecret), false)
  } finally {
    state.close()
  }
})

test('development probes reject declared and streamed oversized bodies without reading or retaining secrets', async () => {
  for (const scenario of ['declared', 'missing-length', 'lying-length']) {
    const state = executionFixture('development')
    try {
      const secret = `private-${scenario}@example.com`
      let textCalled = false
      let cancelled = false
      const body = new ReadableStream({
        pull(controller) { controller.enqueue(Buffer.alloc(40 * 1024, 'a')) },
        cancel() { cancelled = true },
      })
      state.dependencies.plan = passingPlan('development', state.evidence, ['development-read-only-health'])
      state.dependencies.developmentUrl = DEVELOPMENT_URL
      state.dependencies.fetch = async () => ({
        ok: true,
        status: 200,
        headers: new Headers(scenario === 'declared'
          ? { 'content-length': String(65 * 1024), 'x-private': secret }
          : scenario === 'lying-length' ? { 'content-length': '1' } : {}),
        body,
        text: async () => { textCalled = true; return secret },
      })

      await assert.rejects(runReleaseGate(state.options, state.dependencies), /resume.*development.*project/i)

      assert.equal(textCalled, false, scenario)
      assert.equal(cancelled, scenario !== 'declared', scenario)
      assert.equal(JSON.stringify(state.evidence()).includes(secret), false, scenario)
    } finally {
      state.close()
    }
  }
})

test('tombstones stale success before removal and runs no steps when removal fails', async () => {
  const state = executionFixture()
  try {
    const calls = []
    const staleSuccess = JSON.stringify({ status: 'passed', stale: true })
    state.writes.set(state.options.evidencePath, staleSuccess)
    state.dependencies.plan = passingPlan('local', state.options.evidencePath, ['never'])
    state.dependencies.filesystem.rm = async (file) => {
      if (file === state.options.evidencePath) throw new Error('cannot invalidate output')
    }
    state.dependencies.runner = async ({ name }) => {
      calls.push(name)
      return { code: 0 }
    }
    await assert.rejects(runReleaseGate(state.options, state.dependencies), /invalidate.*evidence/i)
    assert.deepEqual(calls, [])
    const remaining = state.writes.get(state.options.evidencePath)
    assert.notEqual(remaining, staleSuccess)
    assert.equal(/"status"\s*:\s*"passed"/.test(remaining), false)
    assert.throws(() => validateEvidence(JSON.parse(remaining)), /evidence/i)
  } finally {
    state.close()
  }
})

test('runs no steps and removes only the temporary sibling when stale evidence cannot be tombstoned', async () => {
  const state = executionFixture()
  try {
    const calls = []
    const removals = []
    const staleSuccess = JSON.stringify({ status: 'passed', stale: true })
    state.writes.set(state.options.evidencePath, staleSuccess)
    state.dependencies.plan = passingPlan('local', state.options.evidencePath, ['never'])
    state.dependencies.filesystem.writeFile = async (file) => {
      if (file === state.options.evidencePath) throw new Error('target is not writable')
      throw new Error('unexpected publication write')
    }
    state.dependencies.filesystem.rm = async (file) => removals.push(file)
    state.dependencies.runner = async ({ name }) => {
      calls.push(name)
      return { code: 0 }
    }

    await assert.rejects(runReleaseGate(state.options, state.dependencies), /invalidate.*write.*evidence/i)

    assert.deepEqual(calls, [])
    assert.equal(removals.length, 1)
    assert.match(path.basename(removals[0]), /^\.release\.json\..+\.tmp$/)
    assert.notEqual(removals[0], state.options.evidencePath)
    assert.equal(state.writes.get(state.options.evidencePath), staleSuccess)
  } finally {
    state.close()
  }
})

test('publication write or rename failure cannot leave pre-existing success evidence visible', async () => {
  for (const scenario of ['write', 'rename']) {
    const state = executionFixture()
    try {
      const secret = `private-${scenario}@example.com`
      state.writes.set(state.options.evidencePath, JSON.stringify({ status: 'passed', stale: true, secret }))
      state.dependencies.plan = passingPlan('local', state.options.evidencePath, [])
      const baseWrite = state.dependencies.filesystem.writeFile
      const baseRename = state.dependencies.filesystem.rename
      let writes = 0
      let renames = 0
      state.dependencies.filesystem.rm = async (file) => state.writes.delete(file)
      state.dependencies.filesystem.writeFile = async (file, contents) => {
        writes += 1
        if (scenario === 'write' && writes === 2) throw new Error('publication write failed')
        return baseWrite(file, contents)
      }
      state.dependencies.filesystem.rename = async (from, to) => {
        renames += 1
        if (scenario === 'rename' && renames === 2) throw new Error('publication rename failed')
        return baseRename(from, to)
      }
      await assert.rejects(runReleaseGate(state.options, state.dependencies), new RegExp(`publication ${scenario} failed`))
      assert.equal(writes, 2, scenario)
      assert.equal(renames, scenario === 'write' ? 1 : 2, scenario)
      assert.equal(state.writes.has(state.options.evidencePath), false, scenario)
      assert.equal([...state.writes.values()].some((contents) => /"status"\s*:\s*"passed"/.test(contents)), false, scenario)
      assert.equal([...state.writes.values()].some((contents) => contents.includes(secret)), false, scenario)
    } finally {
      state.close()
    }
  }
})

test('production readiness never invalidates an input evidence path selected as output', async () => {
  const state = executionFixture('production-readiness')
  try {
    const removals = []
    state.options.evidencePath = state.options.localE2eEvidencePath
    state.dependencies.filesystem.rm = async (file) => removals.push(file)
    await assert.rejects(runReleaseGate(state.options, state.dependencies), /output evidence.*differ.*input evidence/i)
    assert.deepEqual(removals, [])
  } finally {
    state.close()
  }
})

test('default runner suppresses raw child stdout and stderr from terminal and evidence', async () => {
  const childOutput = [
    'sb_secret_do-not-print',
    'eyJhbGciOiJIUzI1NiJ9.payload.signature',
    'https://abcdefghijklmnopqrst.supabase.co',
    'private-user@example.com',
  ].join(' ')
  const program = `
    import { EventEmitter } from 'node:events'
    import { runReleaseCommand } from './scripts/release-gate.mjs'
    const spawnImplementation = () => {
      const child = new EventEmitter()
      child.stdout = new EventEmitter()
      child.stderr = new EventEmitter()
      child.kill = () => true
      setImmediate(() => {
        child.stdout.emit('data', Buffer.from(${JSON.stringify(childOutput)}))
        child.stderr.emit('data', Buffer.from(${JSON.stringify(childOutput)}))
        child.emit('close', 0, null)
      })
      return child
    }
    const result = await runReleaseCommand({ name: 'check', command: 'node', args: [], environment: {} }, { repoRoot: '/tmp', spawnImplementation })
    console.log(JSON.stringify({ code: result.code }))
  `
  const result = await runChild(process.execPath, ['--input-type=module', '--eval', program], { cwd: path.resolve(import.meta.dirname, '..') })
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout), { code: 0 })
  const state = executionFixture()
  try {
    state.dependencies.plan = passingPlan('local', state.evidence, ['verify-benefit-claims-release'])
    state.dependencies.runner = async () => ({ code: 0, stdout: childOutput, stderr: childOutput })
    const evidence = await runReleaseGate(state.options, state.dependencies)
    for (const secret of childOutput.split(' ')) {
      assert.equal(result.stdout.includes(secret), false, secret)
      assert.equal(result.stderr.includes(secret), false, secret)
      assert.equal(JSON.stringify(evidence).includes(secret), false, secret)
    }
  } finally { state.close() }
})

test('package release entry invokes the root gate and rejects repository evidence before execution', async () => {
  const repoRoot = path.resolve(import.meta.dirname, '..')
  const repositoryEvidence = path.join(repoRoot, '.release-evidence-must-not-exist.json')
  const externalSite = mkdtempSync(path.join(tmpdir(), 'release-entry-site-'))
  rmSync(repositoryEvidence, { force: true })

  try {
    const result = await runChild('npm', [
      '--prefix',
      'community-app',
      'run',
      'release:check',
      '--',
      '--mode',
      'local',
      '--site-root',
      externalSite,
      '--evidence',
      repositoryEvidence,
    ], {
      cwd: repoRoot,
      encoding: 'utf8',
      timeout: 10_000,
      killSignal: 'SIGKILL',
      env: {
        ...process.env,
        VITE_SUPABASE_URL: 'https://package-entry-safety-blocker.supabase.co',
      },
    })

    assert.equal(result.error, undefined)
    assert.notEqual(result.status, 0)
    assert.match(`${result.stdout}${result.stderr}`, /evidence.*outside.*repository/i)
    assert.equal(lstatSync(repositoryEvidence, { throwIfNoEntry: false }), undefined)
  } finally {
    rmSync(repositoryEvidence, { force: true })
    rmSync(externalSite, { recursive: true, force: true })
  }
})

test('public release gates reject unvalidated direct options without workspace residue', async () => {
  const releaseGate = await import('./release-gate.mjs')
  const scratchRoot = mkdtempSync(path.join(tmpdir(), 'release-public-options-'))
  const previousTmpdir = process.env.TMPDIR
  process.env.TMPDIR = scratchRoot
  try {
    for (const run of [releaseGate.runReleaseGate, releaseGate.runReleaseGateWithSignals]) {
      await assert.rejects(run({ mode: 'invalid-mode' }), /unsupported release mode/i)
      await assert.rejects(run({
        mode: 'local',
        evidencePath: path.join(scratchRoot, 'evidence.json'),
        requiredNodeVersion: process.versions.node,
        siteRoot: scratchRoot,
        parseReleaseOptionsSentinel: true,
      }), /exact keys/i)
      assert.deepEqual(
        readdirSync(scratchRoot).filter(name => name.startsWith('breadlab-community-release-')),
        [],
      )
    }
  } finally {
    if (previousTmpdir === undefined) delete process.env.TMPDIR
    else process.env.TMPDIR = previousTmpdir
    rmSync(scratchRoot, { recursive: true, force: true })
  }
})

test('direct production options bind the V3 descriptor to the trusted handoff leaf before mutation', async () => {
  const state = fixture()
  const scratchRoot = mkdtempSync(path.join(state.root, 'release-direct-v3-'))
  const environmentNames = [
    'ALLOW_PRODUCTION_READINESS',
    'DEVELOPMENT_PROJECT_FINGERPRINT',
    'DEVELOPMENT_SUPABASE_URL',
    'LOCAL_E2E_EVIDENCE_PATH',
    'OPERATOR_BENEFIT_V3_RELEASE_DESCRIPTOR_PATH',
    'OPERATOR_BENEFIT_V3_RELEASE_DESCRIPTOR_SHA256',
    'OPERATOR_PRIORITY_HANDOFF_ROOT',
    'PRODUCTION_BACKUP_EVIDENCE_PATH',
    'PRODUCTION_PROJECT_FINGERPRINT',
    'PRODUCTION_SUPABASE_URL',
    'DEVELOPMENT_CLOUD_INTEGRATION_EVIDENCE_PATH',
    'TMPDIR',
  ]
  const previousEnvironment = Object.fromEntries(environmentNames.map(name => [name, process.env[name]]))
  try {
    const trustedHandoffRoot = path.join(state.root, 'trusted-handoff')
    const trustedReleaseRoot = path.join(trustedHandoffRoot, 'release')
    mkdirSync(trustedReleaseRoot, { recursive: true, mode: 0o700 })
    chmodSync(trustedHandoffRoot, 0o700)
    chmodSync(trustedReleaseRoot, 0o700)
    const descriptorBytes = readFileSync(state.readinessEvidence.v3)
    const descriptorSha256 = createHash('sha256').update(descriptorBytes).digest('hex')
    const options = {
      mode: 'production-readiness',
      evidencePath: state.evidence,
      requiredNodeVersion: state.context.nodeVersion,
      siteRoot: state.siteRoot,
      developmentProjectFingerprint: projectFingerprint(DEVELOPMENT_URL),
      productionProjectFingerprint: projectFingerprint(PRODUCTION_URL),
      localE2eEvidencePath: state.readinessEvidence.local,
      developmentCloudIntegrationEvidencePath: state.readinessEvidence.development,
      productionBackupEvidencePath: state.readinessEvidence.backup,
      v3ReleaseDescriptorPath: state.readinessEvidence.v3,
      v3ReleaseDescriptorSha256: descriptorSha256,
      v3ReleaseDescriptor: V3_RELEASE_EVIDENCE,
      repoRoot: state.repoRoot,
    }
    const context = {
      ...state.context,
      env: {
        ...productionEnv(),
        LOCAL_E2E_EVIDENCE_PATH: state.readinessEvidence.local,
        DEVELOPMENT_CLOUD_INTEGRATION_EVIDENCE_PATH: state.readinessEvidence.development,
        PRODUCTION_BACKUP_EVIDENCE_PATH: state.readinessEvidence.backup,
        OPERATOR_PRIORITY_HANDOFF_ROOT: trustedHandoffRoot,
        OPERATOR_BENEFIT_V3_RELEASE_DESCRIPTOR_PATH: state.readinessEvidence.v3,
        OPERATOR_BENEFIT_V3_RELEASE_DESCRIPTOR_SHA256: descriptorSha256,
      },
    }

    assert.throws(() => validateReleaseOptions(options, context), /fixed handoff leaf/i)
    assert.equal(lstatSync(state.evidence, { throwIfNoEntry: false }), undefined)
    assert.deepEqual(
      readdirSync(scratchRoot).filter(name => name.startsWith('breadlab-community-release-')),
      [],
    )

    Object.assign(process.env, {
      ALLOW_PRODUCTION_READINESS: '1',
      DEVELOPMENT_PROJECT_FINGERPRINT: projectFingerprint(DEVELOPMENT_URL),
      DEVELOPMENT_SUPABASE_URL: DEVELOPMENT_URL,
      DEVELOPMENT_CLOUD_INTEGRATION_EVIDENCE_PATH: state.readinessEvidence.development,
      LOCAL_E2E_EVIDENCE_PATH: state.readinessEvidence.local,
      OPERATOR_BENEFIT_V3_RELEASE_DESCRIPTOR_PATH: state.readinessEvidence.v3,
      OPERATOR_BENEFIT_V3_RELEASE_DESCRIPTOR_SHA256: descriptorSha256,
      OPERATOR_PRIORITY_HANDOFF_ROOT: trustedHandoffRoot,
      PRODUCTION_BACKUP_EVIDENCE_PATH: state.readinessEvidence.backup,
      PRODUCTION_PROJECT_FINGERPRINT: projectFingerprint(PRODUCTION_URL),
      PRODUCTION_SUPABASE_URL: PRODUCTION_URL,
      TMPDIR: scratchRoot,
    })
    const publicOptions = {
      ...options,
      requiredNodeVersion: process.versions.node,
      repoRoot: path.resolve(import.meta.dirname, '..'),
    }
    const releaseGate = await import('./release-gate.mjs')
    for (const run of [releaseGate.runReleaseGate, releaseGate.runReleaseGateWithSignals]) {
      await assert.rejects(run(publicOptions), /fixed handoff leaf/i)
      assert.equal(lstatSync(state.evidence, { throwIfNoEntry: false }), undefined)
      assert.deepEqual(
        readdirSync(scratchRoot).filter(name => name.startsWith('breadlab-community-release-')),
        [],
      )
    }

    const trustedDescriptorPath = path.join(trustedReleaseRoot, 'descriptor.json')
    writeFileSync(trustedDescriptorPath, descriptorBytes, { mode: 0o600 })
    chmodSync(trustedDescriptorPath, 0o600)
    const validated = validateReleaseOptions({
      ...options,
      v3ReleaseDescriptorPath: trustedDescriptorPath,
    }, {
      ...context,
      env: {
        ...context.env,
        OPERATOR_BENEFIT_V3_RELEASE_DESCRIPTOR_PATH: trustedDescriptorPath,
      },
    })
    assert.equal(validated.v3ReleaseDescriptorPath, trustedDescriptorPath)
    assert.equal(lstatSync(state.evidence, { throwIfNoEntry: false }), undefined)
  } finally {
    for (const [name, value] of Object.entries(previousEnvironment)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    state.close()
  }
})

test('release core cleans its exact owned workspace when plan construction fails', async () => {
  const state = executionFixture()
  const scratchRoot = mkdtempSync(path.join(state.root, 'release-plan-failure-'))
  try {
    state.dependencies.scratchRoot = scratchRoot
    let builds = 0
    state.dependencies.buildPlan = (...args) => {
      builds += 1
      if (builds === 2) throw new Error('injected plan construction failure')
      return buildReleasePlan(...args)
    }
    await assert.rejects(
      instrumentedRunReleaseGateCore(state.options, state.dependencies),
      /injected plan construction failure/,
    )
    assert.deepEqual(
      readdirSync(scratchRoot).filter(name => name.startsWith('breadlab-community-release-')),
      [],
    )
    assert.deepEqual(JSON.parse(state.writes.get(state.options.evidencePath)), {
      schemaVersion: 0,
      status: 'invalidated',
    })
  } finally { state.close() }
})

test('exported release gate rejects caller-controlled plans that omit mandatory stages', async () => {
  const releaseGate = await import('./release-gate.mjs')
  await assert.rejects(
    releaseGate.runReleaseGate({}, { plan: passingPlan('local', '/external/evidence', []) }),
    /does not accept.*caller-controlled dependencies/i,
  )
})

test('exported release gate does not accept injected provenance or site snapshots', async () => {
  const releaseGate = await import('./release-gate.mjs')
  let invoked = false
  const injected = {
    runner: async () => { invoked = true },
    executablePreflight: async () => { invoked = true },
    filesystem: {},
    clock: () => new Date(0),
    revision: 'a'.repeat(40),
    repoRoot: '/caller/repository',
    verifyDataAtlasProvenance: async () => { invoked = true },
    siteSnapshot: async () => { invoked = true },
    verifier: async () => { invoked = true },
  }
  await assert.rejects(
    releaseGate.runReleaseGate({}, injected),
    /does not accept.*caller-controlled dependencies/i,
  )
  await assert.rejects(
    releaseGate.runReleaseGateWithSignals({}, injected, new EventEmitter()),
    /does not accept.*caller-controlled dependencies/i,
  )
  assert.equal(invoked, false)
})
