import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import {
  closeSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const original = resolve(import.meta.dirname, '..')
const registryRelative = 'data/data-atlas/sources.json'
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const requestRelative = id => `data/data-atlas/source-reviews/${id}.request.json`

function source(id, locator = 'https://data.example.go.kr/document') {
  return {
    sourceId: id,
    service: 'company-employment',
    officialDatasetId: 'official-1',
    provider: 'Example Agency',
    canonicalDocumentUrl: locator,
    endpoints: [{
      url: 'https://api.example.go.kr/v1/data',
      credentialEnv: null,
      maxRequestsPerMinute: 60,
      maxPageSize: 100,
    }],
    collection: {
      pagination: 'page',
      closure: 'total-count',
      retryableStatuses: [429, 500],
    },
    license: {
      type: 'official-terms',
      termsUrl: 'https://data.example.go.kr/terms',
      attribution: 'Example Agency',
      rawRetentionDays: 30,
      correctionUrl: null,
    },
    status: 'research',
    reviewSeal: null,
  }
}

function fixture(id = 'quality-source') {
  const dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'atlas-quality-'))
  const mini = join(dir, 'mini')
  const root = join(dir, 'authority')
  for (const path of [
    join(mini, 'scripts'),
    join(mini, 'data/data-atlas/source-reviews'),
    join(root, 'snapshots'),
    join(root, 'decisions'),
  ]) mkdirSync(path, { recursive: true })
  for (const name of ['data-atlas-source-review.mjs', 'verify-data-atlas-sources.mjs']) {
    copyFileSync(join(original, 'scripts', name), join(mini, 'scripts', name))
  }
  const cli = join(mini, 'scripts/data-atlas-source-review.mjs')
  const verifier = join(mini, 'scripts/verify-data-atlas-sources.mjs')
  const registry = join(mini, registryRelative)
  const snapshot = join(root, 'snapshots', `${id}.bin`)
  const request = join(mini, requestRelative(id))
  const decision = join(root, 'decisions', `${id}.json`)
  writeFileSync(snapshot, 'official snapshot')
  writeFileSync(registry, JSON.stringify({ schemaVersion: 'source-registry-v1', sources: [source(id)] }, null, 2) + '\n')
  const env = {
    ...process.env,
    DATA_ATLAS_REVIEW_ROOT: root,
    DATA_ATLAS_IMPLEMENTER_ACTOR: 'implementer-a',
    DATA_ATLAS_REVIEW_RULE_VERSION: 'rule-v1',
  }
  return { dir, mini, root, id, cli, verifier, registry, snapshot, request, decision, env }
}

function initArgs(f, observedAt = '2026-01-01T00:00:00Z') {
  return [
    'init', '--source', f.id,
    '--locator', 'https://data.example.go.kr/document',
    '--snapshot', f.snapshot,
    '--request', requestRelative(f.id),
    '--observed-at', observedAt,
  ]
}

function decisionValue(f, overrides = {}) {
  return {
    schemaVersion: 'source-review-decision-v1',
    sourceId: f.id,
    requestSha256: hash(readFileSync(f.request)),
    snapshotSha256: hash(readFileSync(f.snapshot)),
    reviewerActor: 'reviewer-b',
    decidedAt: '2026-01-02T00:00:00Z',
    reviewRuleVersion: 'rule-v1',
    status: 'approved',
    permissions: {
      storeRaw: true,
      quote: true,
      summarize: true,
      normalize: true,
      derive: false,
      redistribute: false,
    },
    terms: {
      url: 'https://data.example.go.kr/terms',
      observedAt: '2026-01-01T12:00:00Z',
      bodySha256: 'a'.repeat(64),
    },
    attribution: 'Example Agency',
    notes: null,
    ...overrides,
  }
}

function sealArgs(f) {
  return [
    'seal', '--request', requestRelative(f.id),
    '--decision', f.decision,
    '--decision-sha256', hash(readFileSync(f.decision)),
    '--registry', registryRelative,
  ]
}

function run(f, args, command = f.cli) {
  return spawnSync(process.execPath, [command, ...args], {
    cwd: f.dir,
    env: f.env,
    encoding: 'utf8',
    timeout: 15_000,
  })
}

function initialize(f, observedAt) {
  const result = run(f, initArgs(f, observedAt))
  assert.equal(result.status, 0, result.stderr)
}

function residue(f) {
  return readdirSync(join(f.mini, 'data/data-atlas'))
    .filter(name => name.endsWith('.lock') || name.endsWith('.tmp'))
}

function clean(f) {
  rmSync(f.dir, { recursive: true, force: true })
}

async function importFixtureModule(f, tag) {
  return import(`${pathToFileURL(f.cli).href}?${tag}=${Date.now()}`)
}

function withFixtureEnvironment(f, operation) {
  const saved = { ...process.env }
  Object.assign(process.env, f.env)
  try {
    return operation()
  } finally {
    for (const key of Object.keys(process.env)) {
      if (!Object.hasOwn(saved, key)) delete process.env[key]
    }
    Object.assign(process.env, saved)
  }
}

function halfThenZeroWriter() {
  let calls = 0
  return (_fd, _bytes, _offset, length) => {
    calls += 1
    return calls === 1 ? Math.max(1, Math.floor(length / 2)) : 0
  }
}

test('short request write fails before init publication and preserves the primary failure', async () => {
  const f = fixture('short-init')
  try {
    const module = await importFixtureModule(f, 'shortInit')
    const args = {
      command: 'init',
      source: f.id,
      locator: 'https://data.example.go.kr/document',
      snapshot: f.snapshot,
      request: requestRelative(f.id),
      'observed-at': '2026-01-01T00:00:00Z',
    }
    assert.throws(
      () => withFixtureEnvironment(f, () => module.init(args, {
        publishRequest: (path, bytes) => module.atomicNoReplace(path, bytes, {
          write: halfThenZeroWriter(),
          close: fd => { closeSync(fd); throw new Error('secondary close failure') },
        }),
      })),
      /write made no progress/,
    )
    assert.equal(existsSync(f.request), false)
    assert.deepEqual(residue(f), [])
  } finally {
    clean(f)
  }
})

test('short registry write cannot publish truncation and preserves exact old bytes', async () => {
  const f = fixture('short-registry')
  try {
    initialize(f)
    writeFileSync(f.decision, JSON.stringify(decisionValue(f)))
    const before = readFileSync(f.registry)
    const module = await importFixtureModule(f, 'shortRegistry')
    const args = {
      command: 'seal',
      request: requestRelative(f.id),
      decision: f.decision,
      'decision-sha256': hash(readFileSync(f.decision)),
      registry: registryRelative,
    }
    await assert.rejects(
      withFixtureEnvironment(f, () => module.seal(args, {
        publishRegistry: (path, bytes, ownership) => module.atomicReplace(path, bytes, {
          write: halfThenZeroWriter(),
          close: fd => { closeSync(fd); throw new Error('secondary close failure') },
        }, ownership),
      })),
      /write made no progress/,
    )
    assert.deepEqual(readFileSync(f.registry), before)
    assert.equal(JSON.parse(readFileSync(f.registry)).sources[0].status, 'research')
    assert.deepEqual(residue(f), [])
  } finally {
    clean(f)
  }
})

test('chronology rejects future terms and terms before request at every retained boundary', async () => {
  const f = fixture('chronology')
  try {
    initialize(f)
    const module = await importFixtureModule(f, 'chronology')
    const future = decisionValue(f, {
      terms: { ...decisionValue(f).terms, observedAt: '2099-01-01T00:00:00Z' },
    })
    assert.throws(() => module.validateDecision(future), /chronology/)

    const beforeRequest = decisionValue(f, {
      terms: { ...decisionValue(f).terms, observedAt: '2025-12-31T23:59:59Z' },
    })
    writeFileSync(f.decision, JSON.stringify(beforeRequest))
    const failedSeal = run(f, sealArgs(f))
    assert.notEqual(failedSeal.status, 0)
    assert.equal(JSON.parse(readFileSync(f.registry)).sources[0].status, 'research')

    const registry = JSON.parse(readFileSync(f.registry))
    registry.sources[0].status = 'approved'
    registry.sources[0].reviewSeal = {
      requestPath: requestRelative(f.id),
      requestSha256: hash(readFileSync(f.request)),
      snapshotSha256: hash(readFileSync(f.snapshot)),
      decisionSha256: hash(readFileSync(f.decision)),
      reviewerActor: beforeRequest.reviewerActor,
      decidedAt: beforeRequest.decidedAt,
      reviewRuleVersion: beforeRequest.reviewRuleVersion,
      permissions: beforeRequest.permissions,
      terms: beforeRequest.terms,
      attribution: beforeRequest.attribution,
      notes: beforeRequest.notes,
    }
    writeFileSync(f.registry, JSON.stringify(registry, null, 2) + '\n')
    const failedVerify = run(f, [registryRelative], f.verifier)
    assert.notEqual(failedVerify.status, 0)
  } finally {
    clean(f)
  }
})

test('chronology accepts equal boundaries and normal request/terms/decision order', () => {
  for (const [id, observedAt, termsAt, decidedAt] of [
    ['chronology-equal', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'],
    ['chronology-normal', '2026-01-01T00:00:00Z', '2026-01-01T12:00:00Z', '2026-01-02T00:00:00Z'],
  ]) {
    const f = fixture(id)
    try {
      initialize(f, observedAt)
      writeFileSync(f.decision, JSON.stringify(decisionValue(f, {
        decidedAt,
        terms: { ...decisionValue(f).terms, observedAt: termsAt },
      })))
      const sealed = run(f, sealArgs(f))
      assert.equal(sealed.status, 0, sealed.stderr)
      const verified = run(f, [registryRelative], f.verifier)
      assert.equal(verified.status, 0, verified.stderr)
    } finally {
      clean(f)
    }
  }
})

async function waitFor(predicate, deadlineMs, label) {
  const deadline = Date.now() + deadlineMs
  while (Date.now() < deadline) {
    if (predicate()) return
    await new Promise(resolvePromise => setTimeout(resolvePromise, 10))
  }
  throw new Error(`deadline waiting for ${label}`)
}

function childExit(child) {
  return new Promise((resolvePromise, reject) => {
    child.once('error', reject)
    child.once('exit', (code, signal) => resolvePromise({ code, signal }))
  })
}

async function boundedExit(child, exitPromise, deadlineMs = 3_000) {
  let timer
  try {
    return await Promise.race([
      exitPromise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('child exit deadline exceeded')), deadlineMs)
      }),
    ])
  } catch (error) {
    child.kill('SIGTERM')
    await Promise.race([
      exitPromise,
      new Promise(resolvePromise => setTimeout(resolvePromise, 250)),
    ])
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    await exitPromise
    throw error
  } finally {
    clearTimeout(timer)
  }
}

function spawnPausedSeal(f) {
  const script = `
    const { seal } = await import(${JSON.stringify(pathToFileURL(f.cli).href)});
    const args = JSON.parse(process.argv[1]);
    await seal(args, { afterLock: () => new Promise(() => setInterval(() => {}, 1_000)) });
  `
  const args = {
    command: 'seal',
    request: requestRelative(f.id),
    decision: f.decision,
    'decision-sha256': hash(readFileSync(f.decision)),
    registry: registryRelative,
  }
  const child = spawn(process.execPath, ['--input-type=module', '--eval', script, JSON.stringify(args)], {
    cwd: f.dir,
    env: f.env,
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  return { child, exit: childExit(child) }
}

test('SIGINT and SIGTERM clean only owned precommit state and the next seal succeeds', async () => {
  for (const signal of ['SIGINT', 'SIGTERM']) {
    const f = fixture(`signal-${signal.toLowerCase()}`)
    let running
    try {
      initialize(f)
      writeFileSync(f.decision, JSON.stringify(decisionValue(f)))
      const before = readFileSync(f.registry)
      running = spawnPausedSeal(f)
      await waitFor(() => existsSync(`${f.registry}.lock`), 2_000, 'owned seal lock')
      running.child.kill(signal)
      const result = await boundedExit(running.child, running.exit)
      assert.equal(result.signal, null)
      assert.equal(result.code, signal === 'SIGINT' ? 130 : 143)
      assert.deepEqual(readFileSync(f.registry), before)
      assert.deepEqual(residue(f), [])
      const next = run(f, sealArgs(f))
      assert.equal(next.status, 0, next.stderr)
    } finally {
      if (running && running.child.exitCode === null && running.child.signalCode === null) {
        running.child.kill('SIGKILL')
        await running.exit
      }
      clean(f)
    }
  }
})

test('signal cleanup never removes a foreign lock inode replacement', async () => {
  const f = fixture('signal-foreign-lock')
  let running
  try {
    initialize(f)
    writeFileSync(f.decision, JSON.stringify(decisionValue(f)))
    running = spawnPausedSeal(f)
    const lock = `${f.registry}.lock`
    await waitFor(() => existsSync(lock), 2_000, 'owned seal lock')
    unlinkSync(lock)
    const foreign = Buffer.from('foreign replacement lock')
    writeFileSync(lock, foreign)
    const foreignIdentity = lstatSync(lock)
    running.child.kill('SIGTERM')
    const result = await boundedExit(running.child, running.exit)
    assert.equal(result.code, 143)
    assert.deepEqual(readFileSync(lock), foreign)
    const afterIdentity = lstatSync(lock)
    assert.equal(afterIdentity.dev, foreignIdentity.dev)
    assert.equal(afterIdentity.ino, foreignIdentity.ino)
    rmSync(lock)
    const next = run(f, sealArgs(f))
    assert.equal(next.status, 0, next.stderr)
  } finally {
    if (running && running.child.exitCode === null && running.child.signalCode === null) {
      running.child.kill('SIGKILL')
      await running.exit
    }
    clean(f)
  }
})

function spawnPausedCommittedSeal(f) {
  const script = `
    const { seal } = await import(${JSON.stringify(pathToFileURL(f.cli).href)});
    const args = JSON.parse(process.argv[1]);
    await seal(args, { afterCommit: () => new Promise(() => setInterval(() => {}, 1_000)) });
  `
  const args = {
    command: 'seal',
    request: requestRelative(f.id),
    decision: f.decision,
    'decision-sha256': hash(readFileSync(f.decision)),
    registry: registryRelative,
  }
  const child = spawn(process.execPath, ['--input-type=module', '--eval', script, JSON.stringify(args)], {
    cwd: f.dir,
    env: f.env,
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  return { child, exit: childExit(child) }
}

test('signal after durable commit preserves the canonical registry and releases the lock', async () => {
  const f = fixture('signal-postcommit')
  let running
  try {
    initialize(f)
    writeFileSync(f.decision, JSON.stringify(decisionValue(f)))
    running = spawnPausedCommittedSeal(f)
    await waitFor(
      () => existsSync(`${f.registry}.lock`) && JSON.parse(readFileSync(f.registry)).sources[0].status === 'approved',
      2_000,
      'durable committed registry',
    )
    running.child.kill('SIGTERM')
    const result = await boundedExit(running.child, running.exit)
    assert.equal(result.code, 143)
    assert.equal(JSON.parse(readFileSync(f.registry)).sources[0].status, 'approved')
    assert.deepEqual(residue(f), [])
  } finally {
    if (running && running.child.exitCode === null && running.child.signalCode === null) {
      running.child.kill('SIGKILL')
      await running.exit
    }
    clean(f)
  }
})

test('runtime HTTPS URL grammar is identical to checked schema acceptance', async () => {
  const module = await import(`${pathToFileURL(join(original, 'scripts/data-atlas-source-review.mjs')).href}?urlParity=${Date.now()}`)
  const schema = JSON.parse(readFileSync(join(original, 'data/data-atlas/source-registry.schema.json')))
  assert.equal(schema.$defs.url.pattern, module.HTTPS_URL_PATTERN)
  assert.match(schema.$comment, /chronology.*runtime/i)

  const zod = createRequire(join(original, 'community-app/package.json'))('zod')
  const compiled = zod.fromJSONSchema(schema)
  const corpus = [
    ['https://valid.example.com/path', true],
    ['https://valid.example.com/한국어', true],
    ['https://under_score.example.com/path', false],
    ['https://localhost/path', false],
    ['https://127.0.0.1/path', false],
    ['https://[::1]/path', false],
    ['https://user:password@example.com/path', false],
    ['https://example.com./path', false],
    ['https://singlelabel/path', false],
  ]
  for (const [candidate, expected] of corpus) {
    const value = { schemaVersion: 'source-registry-v1', sources: [source('url-source', candidate)] }
    assert.equal(module.isHttpsUrl(candidate), expected, `runtime ${candidate}`)
    assert.equal(compiled.safeParse(value).success, expected, `schema ${candidate}`)
  }
})
