#!/usr/bin/env node

import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { chmodSync, linkSync, lstatSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import {
  buildChildEnvironment,
  buildReleasePlan,
  cleanupReleaseWorkspace,
  createReleaseWorkspace,
  parseReleaseOptions,
  projectFingerprint,
  resolveBrowserExecutable,
  runReleaseGate,
  validateEvidence,
  validateSelectedV3Release,
  validateV3ReleaseEvidence,
} from './release-gate.mjs'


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

function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), 'release-gate-test-'))
  const repoRoot = path.join(root, 'repo')
  const evidenceRoot = path.join(root, 'evidence')
  mkdirSync(repoRoot)
  mkdirSync(evidenceRoot)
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
    return parseReleaseOptions(
      argv.length === 0 ? ['--evidence', state.evidence] : argv.map((value) => value === '$EVIDENCE' ? state.evidence : value),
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
  assert.deepEqual(buildReleasePlan(options).steps.map(({ name }) => name), LOCAL_STEP_NAMES)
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

test('community package release entry forwards dynamically to root evidence validation', () => {
  const repoRoot = path.resolve(import.meta.dirname, '..')
  const packageJson = JSON.parse(readFileSync(path.join(repoRoot, 'community-app/package.json'), 'utf8'))
  assert.equal(packageJson.scripts['release:check'], 'node ../scripts/release-gate.mjs')
  const result = spawnSync('npm', ['--prefix', 'community-app', 'run', 'release:check'], {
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
  assert.deepEqual(buildReleasePlan(modes[2]).steps, [
    { name: 'validate-production-readiness-evidence', kind: 'internal' },
  ])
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
  const state = executionFixture()
  try {
    const sentinel = 'hostile-parent-secret'
    const browser = '/trusted/bin/chromium'
    const parentEnvironment = {
      PATH: '/preflight/bin', HOME: '/safe/home', LANG: 'C.UTF-8',
      DATABASE_URL: sentinel, PgPassword: sentinel, VITE_SECRET: sentinel,
      NODE_OPTIONS: sentinel, GIT_SSH_COMMAND: sentinel, npm_config_token: sentinel,
    }
    const names = [
      'check-benefit-seed-generation', 'start-local-supabase',
      'test-benefit-title-upgrade', 'test-benefit-seed-importer', 'test-opendart-benefit-importer', 'test-operator-benefit-importer', 'test-database',
      'frontend-check', 'test-benefits-browser',
    ]
    state.dependencies.plan = compactPlan('local', state.evidence, names)
    const commands = {
      'check-benefit-seed-generation': 'node',
      'start-local-supabase': 'docker',
      'test-benefit-title-upgrade': 'npm',
      'test-benefit-seed-importer': 'npm',
      'test-opendart-benefit-importer': 'npm',
      'test-operator-benefit-importer': 'npm',
      'test-database': 'npm',
      'frontend-check': 'npm',
      'test-benefits-browser': 'node',
    }
    for (const releaseStep of state.dependencies.plan.steps) releaseStep.command = commands[releaseStep.name]
    const calls = []
    delete state.dependencies.runner
    state.dependencies.parentEnvironment = parentEnvironment
    state.dependencies.executablePreflight = async () => {
      parentEnvironment.PATH = '/redirect-after-preflight'
      return new Map([
        ['node', '/trusted/bin/node'], ['npm', '/trusted/bin/npm'],
        ['docker', '/trusted/bin/docker'], ['BENEFITS_CHROMIUM', browser],
      ])
    }
    state.dependencies.spawn = (command, args, options) => {
      calls.push({ command, args, options })
      const child = new EventEmitter()
      child.stdout = new EventEmitter()
      child.stderr = new EventEmitter()
      child.kill = () => true
      setImmediate(() => {
        const stepName = args[0]?.replace(/\.mjs$/, '')
        const count = MANDATORY_DATABASE_COUNTS.find(item => item.name === stepName)?.count
        if (count !== undefined) child.stdout.emit('data', Buffer.from(`Tests=${count}\n`))
        child.emit('close', 0, null)
      })
      return child
    }

    await runReleaseGate(state.options, state.dependencies)

    assert.equal(calls.length, names.length + 1)
    assert.deepEqual(calls.map(call => call.command), [
      '/trusted/bin/node', '/trusted/bin/docker', '/trusted/bin/npm', '/trusted/bin/npm',
      '/trusted/bin/npm', '/trusted/bin/npm', '/trusted/bin/npm', '/trusted/bin/npm', '/trusted/bin/node', '/trusted/bin/npm',
    ])
    for (const call of calls) {
      assert.equal(Object.values(call.options.env).includes(sentinel), false)
      assert.equal(call.options.env.PATH, '/redirect-after-preflight')
      assert.equal(call.options.shell, false)
    }
    assert.equal(calls.find(call => call.args[0] === 'test-benefits-browser.mjs').options.env.BENEFITS_CHROMIUM, browser)
    assert.equal(calls.at(-1).args.includes('db:stop'), true)
  } finally {
    state.close()
  }
})

test('development plan runs the exhaustive local core before hosted probes and its Task 16 sentinel', () => {
  const options = parse(
    ['--mode', 'development', '--evidence', '$EVIDENCE'],
    { DEVELOPMENT_SUPABASE_URL: DEVELOPMENT_URL, ALLOW_DEVELOPMENT_CLOUD_READS: '1' },
  )
  const names = buildReleasePlan(options).steps.map(({ name }) => name)
  assert.deepEqual(names, [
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
      () => parseReleaseOptions(['--evidence', path.join(state.repoRoot, 'release.json')], {}, state.context),
      /outside the repository/i,
    )
    const target = path.join(path.dirname(state.evidence), 'target.json')
    symlinkSync(target, state.evidence)
    assert.throws(
      () => parseReleaseOptions(['--evidence', state.evidence], {}, state.context),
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
      () => parseReleaseOptions(['--evidence', state.evidence], {}, state.context),
      /must be a regular file/i,
    )
    if (process.platform === 'linux') {
      assert.throws(
        () => parseReleaseOptions(['--evidence', '/dev/null'], {}, state.context),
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
      () => parseReleaseOptions(['--evidence', state.evidence], {}, {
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
      const options = parseReleaseOptions(['--evidence', state.evidence], {}, state.context)
      unlinkSync(state.evidence)
      if (alias === 'symlink') symlinkSync(victim, state.evidence)
      else linkSync(victim, state.evidence)

      await runReleaseGate(options, {
        revision: '7212072813f97d8c21266f5ec72a2b2bb6754967',
        plan: passingPlan('local', options.evidencePath, []),
        runner: async ({ name }) => passingResult(name),
      })

      assert.equal(readFileSync(victim, 'utf8'), victimContents, alias)
      assert.equal(lstatSync(state.evidence).isSymbolicLink(), false, alias)
      assert.notEqual(statSync(state.evidence).ino, statSync(victim).ino, alias)
      assert.equal(JSON.parse(readFileSync(state.evidence, 'utf8')).status, 'passed', alias)
    } finally {
      state.close()
    }
  }
})

test('production readiness binds validation and bounded read to the originally opened input object', async () => {
  const state = fixture()
  try {
    const revision = '7212072813f97d8c21266f5ec72a2b2bb6754967'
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
      ['--mode', 'production-readiness', '--evidence', state.evidence],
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

    const evidence = await runReleaseGate(options, {
      revision,
      clock: () => new Date('2026-10-03T00:00:00.000Z'),
      verifyV3Descriptor: () => ({kind:'test-v3-artifact-verification'}),
    })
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
        ['--mode', 'production-readiness', '--evidence', state.evidence],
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
          ['--mode', 'production-readiness', '--evidence', state.evidence],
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

test('production readiness plan is one internal validation step with no command', () => {
  const plan = buildReleasePlan(parse(
    ['--mode', 'production-readiness', '--evidence', '$EVIDENCE'],
    productionEnv(),
  ))
  assert.deepEqual(plan.steps, [{ name: 'validate-production-readiness-evidence', kind: 'internal' }])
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
      assert.deepEqual(Object.keys(step).sort(), ['args', 'command', 'environment', 'name'])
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
  const writes = new Map()
  const renames = []
  let milliseconds = 0
  let runnerImplementation = async ({ name }) => passingResult(name)
  const dependencies = {
    revision: '7212072813f97d8c21266f5ec72a2b2bb6754967',
    clock: () => new Date(Date.UTC(2026, 9, 3, 0, 0, 0, milliseconds++)),
    filesystem: {
      writeFile: async (file, contents) => writes.set(file, contents),
      rename: async (from, to) => {
        renames.push([from, to])
        writes.set(to, writes.get(from))
        writes.delete(from)
      },
      rm: async () => {},
    },
    verifyV3Descriptor: () => ({kind:'test-v3-artifact-verification'}),
  }
  Object.defineProperty(dependencies, 'runner', {
    configurable: true,
    enumerable: true,
    get: () => async (step, ...args) => step.fixtureDatabaseCount === undefined
      ? runnerImplementation(step, ...args)
      : passingResult(step.name),
    set: implementation => { runnerImplementation = implementation },
  })
  const options = {
    mode,
    evidencePath: state.evidence,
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
  const stdout = count === undefined ? '' : `Tests=${count}\n`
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

function transcript(events, overrides = {}) {
  return {
    events,
    bytes: events.reduce((total, event) => total + Buffer.byteLength(event.chunk), 0),
    truncated: false,
    ...overrides,
  }
}

function expectedDatabaseEvidence(first = []) {
  const steps = [
    ...first,
    ...MANDATORY_DATABASE_COUNTS.filter(({ name }) => !first.some(item => item.name === name)),
  ]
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
    [state.readinessEvidence.v3]: V3_RELEASE_EVIDENCE,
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

test('production readiness validates external evidence offline without runner or fetch', async () => {
  const state = executionFixture('production-readiness')
  try {
    const inputs = readinessInputs(state)
    const reads = []
    state.dependencies.filesystem.readFile = async (file) => {
      reads.push(file)
      return JSON.stringify(inputs[file])
    }
    state.dependencies.runner = async () => { throw new Error('runner must not be called') }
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
    assert.deepEqual(evidence.steps.map(({ name }) => name), ['validate-production-readiness-evidence'])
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
      state.dependencies.runner = async () => { throw new Error('runner must not be called') }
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
    state.dependencies.plan = passingPlan('local', state.evidence, ['first', 'second', 'third'])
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
      'start:first', 'finish:first',
      'start:second', 'finish:second',
      'start:third', 'finish:third',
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
        ...passingPlan('local', state.options.evidencePath, ['repository-preflight', 'later']),
        steps: [
          { name: 'repository-preflight', command: 'git', args: ['status', '--porcelain'], environment: {} },
          { name: 'later', command: 'node', args: ['later.mjs'], environment: {} },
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
        : ['repository-preflight', 'executable-preflight', 'later', 'cleanup-local-supabase'])
    } finally {
      state.close()
    }
  }
})

test('default executable preflight rejects a missing plan command before later checks', async () => {
  const state = executionFixture()
  try {
    const calls = []
    state.dependencies.repoRoot = state.repoRoot
    state.dependencies.plan = {
      ...passingPlan('local', state.options.evidencePath, ['repository-preflight', 'later']),
      steps: [
        { name: 'repository-preflight', command: 'git', args: ['status', '--porcelain'], environment: {} },
        { name: 'later', command: './scripts/does-not-exist', args: [], environment: {} },
      ],
    }
    state.dependencies.runner = async ({ name }) => {
      calls.push(name)
      return { code: 0, stdout: '' }
    }
    await assert.rejects(runReleaseGate(state.options, state.dependencies), /required release executable.*does-not-exist/i)
    assert.deepEqual(calls, ['repository-preflight', 'cleanup-local-supabase'])
    assert.equal(state.evidence().failure.step, 'repository-preflight')
    assert.equal(state.evidence().failure.kind, 'preflight')
  } finally {
    state.close()
  }
})

test('default preflight resolves immutable absolute executable identities and pins Node to process.execPath', async () => {
  const state = executionFixture()
  const originalPath = process.env.PATH
  try {
    const firstBin = path.join(state.root, 'first-bin')
    const secondBin = path.join(state.root, 'second-bin')
    mkdirSync(firstBin)
    mkdirSync(secondBin)
    for (const directory of [firstBin, secondBin]) {
      for (const command of ['git', 'tool', 'npm']) {
        const executable = path.join(directory, command)
        writeFileSync(executable, '#!/bin/sh\nexit 0\n')
        chmodSync(executable, 0o700)
      }
    }
    process.env.PATH = `${firstBin}${path.delimiter}${originalPath}`
    const spawned = []
    const fakeSpawn = (command, args) => {
      spawned.push(command)
      const child = new EventEmitter()
      child.pid = 123456789
      child.stdout = new EventEmitter()
      child.stderr = new EventEmitter()
      child.kill = () => true
      queueMicrotask(() => {
        if (spawned.length === 2) process.env.PATH = `${secondBin}${path.delimiter}${originalPath}`
        const count = MANDATORY_DATABASE_COUNTS.find(({ name }) => args?.[0] === `${name}.mjs`)?.count
        if (count !== undefined) child.stdout.emit('data', Buffer.from(`Tests=${count}\n`))
        child.emit('close', 0, null)
      })
      return child
    }
    state.dependencies.repoRoot = state.repoRoot
    delete state.dependencies.runner
    state.dependencies.spawn = fakeSpawn
    state.dependencies.plan = {
      ...passingPlan('local', state.evidence, []),
      steps: [
        { name: 'repository-preflight', command: 'git', args: ['status', '--porcelain'], environment: {} },
        { name: 'node-check', command: 'node', args: ['check.mjs'], environment: {} },
        { name: 'tool-check', command: 'tool', args: [], environment: {} },
        ...passingPlan('local', state.evidence, []).steps,
      ],
    }

    await runReleaseGate(state.options, state.dependencies)

    assert.deepEqual(spawned, [
      path.join(firstBin, 'git'),
      process.execPath,
      path.join(firstBin, 'tool'),
      process.execPath,
      process.execPath,
      process.execPath,
      process.execPath,
      process.execPath,
      path.join(firstBin, 'npm'),
    ])
  } finally {
    if (originalPath === undefined) delete process.env.PATH
    else process.env.PATH = originalPath
    state.close()
  }
})

test('first command failure prevents later checks and preserves the original failure through cleanup', async () => {
  const state = executionFixture()
  try {
    const calls = []
    state.dependencies.plan = passingPlan('local', state.evidence, ['first', 'broken', 'never'])
    state.dependencies.runner = async ({ name }) => {
      calls.push(name)
      if (name === 'broken') return { code: 7, stderr: 'sensitive diagnostic' }
      if (name === 'cleanup-local-supabase') return { code: 9, stderr: 'cleanup diagnostic' }
      return { code: 0 }
    }
    await assert.rejects(runReleaseGate(state.options, state.dependencies), /broken.*exit code 7/i)
    assert.deepEqual(calls, ['first', 'broken', 'cleanup-local-supabase'])
    assert.equal(state.evidence().status, 'failed')
    assert.equal(state.evidence().failure.step, 'broken')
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
      state.dependencies.plan = passingPlan('local', state.evidence, ['check', 'local-e2e'])
      state.dependencies.runner = async ({ name }) => {
        calls.push(name)
        if (scenario === 'command' && name === 'check') return { code: 2 }
        if (scenario === 'sentinel' && name === 'local-e2e') return { code: 1 }
        if (scenario === 'signal' && name === 'check') controller.abort('SIGTERM')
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
      state.dependencies.plan = passingPlan('local', state.evidence, ['check', 'never'])
      state.dependencies.runner = async ({ name }) => {
        calls.push(name)
        if (name === 'check') {
          handlers.get(firstSignal)()
          handlers.get(firstSignal === 'SIGINT' ? 'SIGTERM' : 'SIGINT')()
        }
        if (name === 'cleanup-local-supabase') return { code: 9 }
        return { code: 0 }
      }

      await assert.rejects(
        releaseGate.runReleaseGateWithSignals(state.options, state.dependencies, signalTarget),
        new RegExp(`aborted by ${firstSignal}.*cleanup`, 'i'),
      )
      assert.deepEqual(calls, ['check', 'cleanup-local-supabase'])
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
    const gate = assert.rejects(runReleaseGate(
      { mode: 'local', evidencePath: state.evidence },
      {
        revision: '7212072813f97d8c21266f5ec72a2b2bb6754967',
        repoRoot: state.repoRoot,
        signal: controller.signal,
        killGraceMs: 100,
        executablePreflight: async () => {},
        plan: {
          mode: 'local',
          evidencePath: state.evidence,
          steps: [{ name: 'uncooperative', command: process.execPath, args: ['-e', parent], environment: {} }],
        },
      },
    ), /aborted by SIGTERM/i).then(
      () => undefined,
      (error) => error,
    )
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
    await assert.rejects(runReleaseGate(
      { mode: 'local', evidencePath: state.evidence },
      {
        revision: '7212072813f97d8c21266f5ec72a2b2bb6754967',
        repoRoot: state.repoRoot,
        signal: controller.signal,
        killGraceMs: 100,
        executablePreflight: async () => {},
        plan: {
          mode: 'local',
          evidencePath: state.evidence,
          steps: [{ name: 'exiting-leader', command: process.execPath, args: ['-e', leader], environment: {} }],
        },
      },
    ), /aborted by SIGTERM/i)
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
      state.dependencies.plan = passingPlan('local', state.evidence, ['check'])
      state.dependencies.runner = async ({ name }) => ({
        code: name === 'cleanup-local-supabase' ? 8 : failMain ? 3 : 0,
      })
      await assert.rejects(
        runReleaseGate(state.options, state.dependencies),
        failMain ? /check.*exit code 3.*cleanup.*exit code 8/is : /cleanup.*exit code 8/i,
      )
      assert.equal(state.evidence().failure.step, failMain ? 'check' : 'cleanup-local-supabase')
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

test('evidence schema rejects missing, unknown, and malformed keys', () => {
  const valid = {
    schemaVersion: 2,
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
    databaseTests: { steps: MANDATORY_DATABASE_COUNTS, total: MANDATORY_DATABASE_TOTAL },
    readinessEvidence: null,
    steps: [{ name: 'check', status: 'passed', startedAt: '2026-10-03T00:00:00.000Z', finishedAt: '2026-10-03T00:00:01.000Z', durationMs: 1000 }],
    failure: null,
  }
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
  ]) assert.throws(() => validateEvidence(invalid), /evidence/i)
})

test('evidence has revision, mode, UTC timing, step durations, artifact and database metadata, and project fingerprint only', async () => {
  const state = executionFixture('development')
  try {
    state.dependencies.plan = passingPlan('development', state.evidence, ['check'])
    await runReleaseGate(state.options, state.dependencies)
    const evidence = state.evidence()
    assert.deepEqual(Object.keys(evidence).sort(), [
      'artifactManifest', 'databaseTests', 'developmentProjectFingerprint', 'durationMs', 'failure', 'finishedAt', 'mode',
      'productionProjectFingerprint', 'readinessEvidence', 'revision', 'runId', 'schemaVersion', 'startedAt', 'status', 'steps',
    ])
    assert.equal(evidence.revision, state.dependencies.revision)
    assert.equal(evidence.mode, 'development')
    assert.equal(evidence.developmentProjectFingerprint, state.options.projectFingerprint)
    assert.equal(evidence.productionProjectFingerprint, null)
    assert.ok(evidence.startedAt.endsWith('Z') && evidence.finishedAt.endsWith('Z'))
    assert.ok(evidence.steps.every((step) => Number.isInteger(step.durationMs)))
    assert.equal(evidence.artifactManifest, null)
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
    state.dependencies.plan = passingPlan('local', state.evidence, ['broken'])
    state.dependencies.runner = async ({ name }) => ({ code: name === 'broken' ? 1 : 0 })
    await assert.rejects(runReleaseGate(state.options, state.dependencies))
    const evidence = state.evidence()
    assert.equal(evidence.status, 'failed')
    assert.deepEqual(Object.keys(evidence.failure).sort(), ['kind', 'message', 'step'])
    assert.equal(evidence.steps.some((step) => step.status === 'failed'), true)
    assert.equal(evidence.failure.step, 'broken')
    assert.equal('releaseProof' in evidence, false)
  } finally {
    state.close()
  }
})

test('Task 16 sentinels are actionable and exit non-zero', () => {
  for (const file of ['community-e2e-sentinel.mjs', 'development-integration-sentinel.mjs']) {
    const result = spawnSync(process.execPath, [path.join(import.meta.dirname, file)], { encoding: 'utf8' })
    assert.notEqual(result.status, 0)
    assert.match(`${result.stdout}${result.stderr}`, /Task 16/i)
    assert.match(`${result.stdout}${result.stderr}`, /replace.*sentinel|implement/i)
  }
})

test('option parsing is pure with respect to argv, env, and context inputs', () => {
  const state = fixture()
  try {
    const argv = ['--evidence', state.evidence]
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

test('binds passed reproducibility evidence to identical manifest bytes and exact file count', async () => {
  const state = executionFixture()
  try {
    const manifest = `${'a'.repeat(64)}  ./assets/app.js\n${'b'.repeat(64)}  ./index.html\n`
    const reads = []
    state.dependencies.plan = passingPlan('local', state.evidence, ['test-database', 'verify-site-reproducibility'])
    const manifestPaths = [
      path.join(state.dependencies.plan.workspace.manifests, 'build-1.sha256'),
      path.join(state.dependencies.plan.workspace.manifests, 'build-2.sha256'),
    ]
    state.dependencies.runner = async ({ name }) => ({
      code: 0,
      stdout: name === 'test-database' ? 'runner detail\nprivate-user@example.com\nTests=7\n' : '',
    })
    state.dependencies.filesystem.readFile = async (file) => {
      reads.push(file)
      if (manifestPaths.includes(file)) return Buffer.from(manifest)
      throw new Error('unexpected read')
    }
    const evidence = await runReleaseGate(state.options, state.dependencies)
    assert.deepEqual(reads, manifestPaths)
    assert.deepEqual(evidence.artifactManifest, {
      sha256: createHash('sha256').update(Buffer.from(manifest)).digest('hex'),
      fileCount: 2,
    })
    assert.deepEqual(evidence.databaseTests, expectedDatabaseEvidence([{ name: 'test-database', count: 7 }]))
    const serialized = JSON.stringify(evidence)
    assert.equal(serialized.includes('build-1.sha256'), false)
    assert.equal(serialized.includes('index.html'), false)
    assert.equal(serialized.includes('private-user@example.com'), false)
  } finally {
    state.close()
  }
})

test('fails closed when passed reproducibility manifests are missing, mismatched, or empty', async () => {
  for (const scenario of ['missing', 'mismatched', 'empty']) {
    const state = executionFixture()
    try {
      state.dependencies.plan = passingPlan('local', state.evidence, ['verify-site-reproducibility'])
      state.dependencies.filesystem.readFile = async (file) => {
        if (scenario === 'missing' && file.endsWith('build-2.sha256')) throw new Error('missing private path')
        if (scenario === 'empty') return Buffer.from('')
        return Buffer.from(file.endsWith('build-1.sha256') ? 'aaa  ./one\n' : 'bbb  ./two\n')
      }
      await assert.rejects(runReleaseGate(state.options, state.dependencies), /manifest/i, scenario)
      assert.equal(state.evidence().status, 'failed', scenario)
      assert.equal(state.evidence().artifactManifest, null, scenario)
    } finally {
      state.close()
    }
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
        state.dependencies.filesystem.open = async () => ({
          stat: async () => ({ isFile: () => true, size: scenario === 'declared' ? limit + 1 : 1 }),
          read: async (buffer, offset, length) => {
            const count = Math.min(length, 32 * 1024)
            buffer.fill(0x61, offset, offset + count)
            bytesRead += count
            return { bytesRead: count, buffer }
          },
          close: async () => { closed = true },
        })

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
    const state = executionFixture()
    try {
      state.dependencies.plan = passingPlan('local', state.evidence, ['verify-site-reproducibility'])
      state.dependencies.filesystem.readFile = async () => Buffer.from(manifest)

      await assert.rejects(runReleaseGate(state.options, state.dependencies), /manifest/i, scenario)

      assert.equal(state.evidence().artifactManifest, null, scenario)
    } finally {
      state.close()
    }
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
      'after-database',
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
      'after-database',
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

test('OpenDART importer cleanup failure cannot publish a positive count', () => {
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
    const result = spawnSync('bash', [script], { encoding: 'utf8', env: { ...process.env, CLEANUP_CLI: cli } })
    assert.notEqual(result.status, 0)
    assert.doesNotMatch(result.stdout, /OpenDART importer integration PASS:/)
    assert.doesNotMatch(result.stdout, /^Tests=1$/m)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('OpenDART importer cleanup streams child output to null and continues after failure', () => {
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
    const result = spawnSync('bash', [script], {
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
        assert.equal(state.evidence().databaseTests, null, `${suite}/${label}`)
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
    assert.equal(state.evidence().databaseTests, null)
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
        assert.equal(state.evidence().databaseTests, null, label)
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
      assert.equal(state.evidence().databaseTests, null, label)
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
    assert.equal(state.evidence().databaseTests, null)
  } finally {
    state.close()
  }
})

test('passed local and development evidence requires each mandatory database count exactly once', () => {
  const base = {
    schemaVersion: 2,
    runId: '123e4567-e89b-42d3-a456-426614174000',
    revision: '7212072813f97d8c21266f5ec72a2b2bb6754967',
    mode: 'local',
    status: 'passed',
    startedAt: '2026-10-03T00:00:00.000Z',
    finishedAt: '2026-10-03T00:00:01.000Z',
    durationMs: 1000,
    developmentProjectFingerprint: null,
    productionProjectFingerprint: null,
    artifactManifest: null,
    databaseTests: { steps: MANDATORY_DATABASE_COUNTS, total: MANDATORY_DATABASE_TOTAL },
    readinessEvidence: null,
    steps: [],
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
    const state = executionFixture()
    try {
      const rawSecret = `private-truncated-${stream}@example.com`
      const chunks = [
        `Result: FAIL\n${rawSecret}\n`,
        'x'.repeat(RUNNER_OUTPUT_LIMIT),
        `\n${CANONICAL_PROVE_OUTPUT}`,
      ]
      state.dependencies.plan = passingPlan('local', state.evidence, ['test-database'])
      delete state.dependencies.runner
      state.dependencies.executablePreflight = async () => undefined
      state.dependencies.spawn = (_command, args) => {
        const child = new EventEmitter()
        child.stdout = new EventEmitter()
        child.stderr = new EventEmitter()
        child.kill = () => true
        setImmediate(() => {
          if (args[0] === 'test-database.mjs') {
            for (const chunk of chunks) child[stream].emit('data', Buffer.from(chunk))
          }
          child.emit('close', 0, null)
        })
        return child
      }

      await assert.rejects(
        runReleaseGate(state.options, state.dependencies),
        (error) => /test-database.*(truncated|incomplete)/i.test(error.message)
          && !error.message.includes(rawSecret),
        stream,
      )
      assert.equal(state.evidence().databaseTests, null, stream)
      assert.equal(JSON.stringify(state.evidence()).includes(rawSecret), false, stream)
    } finally {
      state.close()
    }
  }
})

test('default runner preserves chunk-split summaries and rejects any later cross-stream byte', async () => {
  for (const [label, emitTitle, accepted] of [
    ['split', child => {
      child.stdout.emit('data', Buffer.from('Tests='))
      child.stdout.emit('data', Buffer.from('4\n'))
    }, true],
    ['later stderr', child => {
      child.stdout.emit('data', Buffer.from('Tests=4\n'))
      child.stderr.emit('data', Buffer.from('late diagnostic\n'))
    }, false],
  ]) {
    const state = executionFixture()
    try {
      state.dependencies.plan = passingPlan('local', state.evidence, ['test-benefit-title-upgrade'])
      delete state.dependencies.runner
      state.dependencies.executablePreflight = async () => new Map([['node', process.execPath], ['npm', process.execPath]])
      state.dependencies.spawn = (_command, args) => {
        const child = new EventEmitter()
        child.stdout = new EventEmitter()
        child.stderr = new EventEmitter()
        child.kill = () => true
        setImmediate(() => {
          const name = args[0]?.replace(/\.mjs$/, '')
          if (name === 'test-benefit-title-upgrade') emitTitle(child)
          else {
            const count = MANDATORY_DATABASE_COUNTS.find(item => item.name === name)?.count
            if (count !== undefined) child.stdout.emit('data', Buffer.from(`Tests=${count}\n`))
          }
          child.emit('close', 0, null)
        })
        return child
      }
      if (accepted) {
        const evidence = await runReleaseGate(state.options, state.dependencies)
        assert.deepEqual(evidence.databaseTests, expectedDatabaseEvidence([{ name: 'test-benefit-title-upgrade', count: 4 }]))
      } else {
        await assert.rejects(runReleaseGate(state.options, state.dependencies), /final|summary|ordered transcript/i, label)
      }
    } finally {
      state.close()
    }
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
      assert.equal(state.evidence().databaseTests, null, `${stepName} ${stream}`)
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
      assert.equal(state.evidence().databaseTests, null, `attack ${index}`)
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
    assert.equal(state.evidence().databaseTests, null)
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
        assert.equal(state.evidence().databaseTests, null, `${index} ${stream}`)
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
      assert.equal(state.evidence().databaseTests, null, stream)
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
      assert.equal(state.evidence().databaseTests, null, label)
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
    assert.equal(state.evidence().databaseTests, null)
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
    assert.equal(state.evidence().databaseTests, null)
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
      assert.equal(state.evidence().databaseTests, null, label)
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
    assert.equal(conflict.evidence().databaseTests, null)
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
    assert.equal(duplicate.evidence().databaseTests, null)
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
    assert.equal(state.evidence().databaseTests, null)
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
      assert.equal(state.evidence().databaseTests, null)
      assert.deepEqual(state.evidence().steps.map(({ name }) => name), ['test-storage-upgrade', 'cleanup-local-supabase'])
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
      assert.equal(state.evidence().databaseTests, null)
    } finally {
      state.close()
    }
  }
  const state = executionFixture()
  try {
    state.dependencies.plan = passingPlan('local', state.evidence, ['broken', 'test-database'])
    state.dependencies.runner = async ({ name }) => ({ code: name === 'broken' ? 1 : 0, stdout: 'Tests=99\n' })
    await assert.rejects(runReleaseGate(state.options, state.dependencies))
    assert.equal(state.evidence().databaseTests, null)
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

    assert.deepEqual(state.evidence().steps.map(({ name }) => name), ['test-database', 'cleanup-local-supabase'])
    const invalid = {
      ...state.evidence(),
      status: 'passed',
      failure: null,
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

test('default runner suppresses raw child stdout and stderr from terminal and evidence', () => {
  const childOutput = [
    'sb_secret_do-not-print',
    'eyJhbGciOiJIUzI1NiJ9.payload.signature',
    'https://abcdefghijklmnopqrst.supabase.co',
    'private-user@example.com',
  ].join(' ')
  const program = `
    import { EventEmitter } from 'node:events'
    import { runReleaseGate } from './scripts/release-gate.mjs'
    const writes = new Map()
    const evidencePath = '/tmp/release-gate-secret-output-test.json'
    const fakeSpawn = (_command, args) => {
      const child = new EventEmitter()
      child.stdout = new EventEmitter()
      child.stderr = new EventEmitter()
      child.kill = () => true
      setImmediate(() => {
        const counts = {
          'test-benefit-title-upgrade.mjs': 4,
          'test-benefit-seed-importer.mjs': 7,
          'test-opendart-benefit-importer.mjs': 1,
          'test-operator-benefit-importer.mjs': 42,
          'test-database.mjs': 1146,
        }
        const summary = counts[args?.[0]] === undefined ? '' : '\\nTests=' + counts[args[0]] + '\\n'
        if (args?.[0] !== 'test-operator-benefit-importer.mjs') {
          child.stderr.emit('data', Buffer.from(${JSON.stringify(childOutput)}))
        }
        child.stdout.emit('data', Buffer.from(${JSON.stringify(childOutput)} + summary))
        child.emit('close', 0, null)
      })
      return child
    }
    const evidence = await runReleaseGate(
      { mode: 'local', evidencePath },
      {
        revision: '7212072813f97d8c21266f5ec72a2b2bb6754967',
        plan: {
          mode: 'local',
          evidencePath,
          steps: [
            { name: 'check', command: 'node', args: ['check.mjs'], environment: {} },
            { name: 'test-benefit-title-upgrade', command: 'node', args: ['test-benefit-title-upgrade.mjs'], environment: {} },
            { name: 'test-benefit-seed-importer', command: 'node', args: ['test-benefit-seed-importer.mjs'], environment: {} },
            { name: 'test-opendart-benefit-importer', command: 'node', args: ['test-opendart-benefit-importer.mjs'], environment: {} },
            { name: 'test-operator-benefit-importer', command: 'node', args: ['test-operator-benefit-importer.mjs'], environment: {} },
            { name: 'test-database', command: 'node', args: ['test-database.mjs'], environment: {} },
          ],
        },
        spawn: fakeSpawn,
        filesystem: {
          writeFile: async (file, contents) => writes.set(file, contents),
          rename: async (from, to) => { writes.set(to, writes.get(from)); writes.delete(from) },
          rm: async (file) => writes.delete(file),
        },
      },
    )
    console.log(JSON.stringify(evidence))
  `
  const result = spawnSync(process.execPath, ['--input-type=module', '--eval', program], {
    cwd: path.resolve(import.meta.dirname, '..'),
    encoding: 'utf8',
  })
  assert.equal(result.status, 0, result.stderr)
  const evidence = JSON.parse(result.stdout)
  for (const secret of childOutput.split(' ')) {
    assert.equal(result.stdout.includes(secret), false, secret)
    assert.equal(result.stderr.includes(secret), false, secret)
    assert.equal(JSON.stringify(evidence).includes(secret), false, secret)
  }
})

test('package release entry invokes the root gate and rejects repository evidence before execution', () => {
  const repoRoot = path.resolve(import.meta.dirname, '..')
  const repositoryEvidence = path.join(repoRoot, '.release-evidence-must-not-exist.json')
  rmSync(repositoryEvidence, { force: true })

  try {
    const result = spawnSync('npm', [
      '--prefix',
      'community-app',
      'run',
      'release:check',
      '--',
      '--mode',
      'local',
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
  }
})
