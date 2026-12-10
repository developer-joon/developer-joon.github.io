import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  closeSync,
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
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
const sha = hash
const rel = requestRelative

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
    join(dir, 'elsewhere'),
  ]) mkdirSync(path, { recursive: true, mode: 0o700 })
  for (const path of [root, join(root, 'snapshots'), join(root, 'decisions')]) chmodSync(path, 0o700)
  for (const name of ['data-atlas-source-review.mjs', 'verify-data-atlas-sources.mjs']) {
    copyFileSync(join(original, 'scripts', name), join(mini, 'scripts', name))
  }
  const cli = join(mini, 'scripts/data-atlas-source-review.mjs')
  const verifier = join(mini, 'scripts/verify-data-atlas-sources.mjs')
  const registry = join(mini, registryRelative)
  const snapshot = join(root, 'snapshots', `${id}.bin`)
  const terms = join(root, 'snapshots', 'terms.bin')
  const request = join(mini, requestRelative(id))
  const decision = join(root, 'decisions', `${id}.json`)
  writeFileSync(snapshot, 'official snapshot', { mode: 0o600 })
  writeFileSync(terms, 'official terms', { mode: 0o600 })
  chmodSync(snapshot, 0o600)
  chmodSync(terms, 0o600)
  writeFileSync(registry, JSON.stringify({ schemaVersion: 'source-registry-v1', sources: [source(id)] }, null, 2) + '\n')
  const env = {
    ...process.env,
    DATA_ATLAS_REVIEW_ROOT: root,
    DATA_ATLAS_REVIEW_ROOTS_JSON: '',
    DATA_ATLAS_IMPLEMENTER_ACTOR: 'implementer-a',
    DATA_ATLAS_REVIEW_RULE_VERSION: 'rule-v1',
  }
  const initArgsValue = initArgs({ id, snapshot })
  return { dir, mini, root, id, cli, verifier, registry, snapshot, terms, request, decision, env, initArgs: initArgsValue }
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
      bodySha256: hash(readFileSync(f.terms)),
    },
    attribution: 'Example Agency',
    notes: null,
    ...overrides,
  }
}

function sealArgs(f, decision = { path: f.decision }) {
  return [
    'seal', '--request', requestRelative(f.id),
    '--decision', decision.path,
    '--decision-sha256', hash(readFileSync(decision.path)),
    '--registry', registryRelative,
  ]
}

function run(f, args, cwd = f.dir, command = f.cli) {
  return spawnSync(process.execPath, [command, ...args], {
    cwd,
    env: f.env,
    encoding: 'utf8',
    timeout: 15_000,
  })
}

function initialize(f, observedAt) {
  const result = run(f, initArgs(f, observedAt))
  assert.equal(result.status, 0, result.stderr)
}

function init(f) {
  const result = run(f, f.initArgs, join(f.dir, 'elsewhere'))
  assert.equal(result.status, 0, result.stderr)
  return JSON.parse(readFileSync(f.request))
}

function makeDecision(f, overrides = {}) {
  const value = decisionValue(f, overrides)
  const path = f.decision
  writeFileSync(path, JSON.stringify(value))
  return { path, value }
}

function inventory(paths) {
  return paths.map(path => existsSync(path)
    ? [path, lstatSync(path).mode, lstatSync(path).isFile()
      ? sha(readFileSync(path))
      : lstatSync(path).isSymbolicLink() ? 'symlink' : 'other']
    : [path, 'missing'])
}

function safeFailure(result, f, name) {
  assert.notEqual(result.status, 0, name)
  assert.match(result.stderr, /^(?:data-atlas-source-review: (?:operation-failed|lock-unavailable)\n)$/)
  for (const secret of ['SENTINEL', 'secret-value', f.dir, f.mini, f.root]) {
    assert.equal(result.stderr.includes(secret), false, `${name}: stderr leaked ${secret}`)
  }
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
    const failedVerify = run(f, [registryRelative], f.dir, f.verifier)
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
      })), { mode: 0o600 })
      chmodSync(f.decision, 0o600)
      const sealed = run(f, sealArgs(f))
      assert.equal(sealed.status, 0, sealed.stderr)
      const verified = run(f, [registryRelative], f.dir, f.verifier)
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

function spawnAcquisitionSignalSeal(f, signal) {
  const script = `
    const { seal } = await import(${JSON.stringify(pathToFileURL(f.cli).href)});
    const args = JSON.parse(process.argv[1]);
    const signal = process.argv[2];
    await seal(args, { onLockAcquired: () => {
      if (process.listenerCount(signal) === 0) throw new Error('signal handler missing at lock acquisition');
      process.kill(process.pid, signal);
      return new Promise(() => setInterval(() => {}, 1_000));
    }});
  `
  const args = {
    command: 'seal',
    request: requestRelative(f.id),
    decision: f.decision,
    'decision-sha256': hash(readFileSync(f.decision)),
    registry: registryRelative,
  }
  const child = spawn(process.execPath, ['--input-type=module', '--eval', script, JSON.stringify(args), signal], {
    cwd: f.dir,
    env: f.env,
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  return { child, exit: childExit(child) }
}

test('signal handlers cover the instant after exclusive lock acquisition', async () => {
  for (const signal of ['SIGINT', 'SIGTERM']) {
    const f = fixture(`acquisition-signal-${signal.toLowerCase()}`)
    let running
    try {
      initialize(f)
      writeFileSync(f.decision, JSON.stringify(decisionValue(f)))
      const before = readFileSync(f.registry)
      running = spawnAcquisitionSignalSeal(f, signal)
      const result = await boundedExit(running.child, running.exit)
      assert.equal(result.signal, null)
      assert.equal(result.code, signal === 'SIGINT' ? 130 : 143)
      assert.deepEqual(readFileSync(f.registry), before)
      assert.deepEqual(residue(f), [])
    } finally {
      if (running && running.child.exitCode === null && running.child.signalCode === null) {
        running.child.kill('SIGKILL')
        await running.exit
      }
      clean(f)
    }
  }
})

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

test('init exact output, cwd independence, no replace, and atomic cleanup',()=>{const f=fixture();try{const beforeRegistry=readFileSync(f.registry),q=init(f),bytes=readFileSync(f.request);assert.deepEqual(q,{schemaVersion:'source-review-request-v1',sourceId:f.id,locator:'https://data.example.go.kr/document',snapshotSha256:sha(readFileSync(f.snapshot)),observedAt:'2026-01-01T00:00:00Z',implementerActor:'implementer-a',reviewRuleVersion:'rule-v1',status:'draft'});const r=run(f,f.initArgs);safeFailure(r,f,'existing request');assert.deepEqual(readFileSync(f.request),bytes);assert.deepEqual(readFileSync(f.registry),beforeRegistry);assert.equal(readdirSync(join(f.root,'decisions')).length,0);assert.deepEqual(residue(f),[])}finally{clean(f)}})

test('init executable mutation matrix preserves repository and authority',()=>{const cases=[
 ['missing env',f=>delete f.env.DATA_ATLAS_REVIEW_ROOT],['bad root env',f=>f.env.DATA_ATLAS_REVIEW_ROOT='relative'],['missing actor',f=>delete f.env.DATA_ATLAS_IMPLEMENTER_ACTOR],['bad actor',f=>f.env.DATA_ATLAS_IMPLEMENTER_ACTOR=' actor'],['bad rule',f=>f.env.DATA_ATLAS_REVIEW_RULE_VERSION='bad rule'],['bad time',f=>f.initArgs[f.initArgs.indexOf('--observed-at')+1]='2026-02-30T00:00:00Z'],['bad url',f=>f.initArgs[f.initArgs.indexOf('--locator')+1]='https://user:SENTINEL@example.com/x'],['request fixed path',f=>f.initArgs[f.initArgs.indexOf('--request')+1]='other.json'],['request traversal',f=>f.initArgs[f.initArgs.indexOf('--request')+1]='data/data-atlas/source-reviews/../x.request.json'],['snapshot fixed path',f=>f.initArgs[f.initArgs.indexOf('--snapshot')+1]=join(f.root,'snapshots','x.bin')],['snapshot missing',f=>rmSync(f.snapshot)],['snapshot oversize',f=>writeFileSync(f.snapshot,Buffer.alloc(16777217))],['snapshot symlink leaf',f=>{rmSync(f.snapshot);writeFileSync(join(f.dir,'SENTINEL'),'x');symlinkSync(join(f.dir,'SENTINEL'),f.snapshot)}],['snapshot directory',f=>{rmSync(f.snapshot);mkdirSync(f.snapshot)}],['snapshot fifo',f=>{rmSync(f.snapshot);execFileSync('mkfifo',[f.snapshot])}],['snapshot parent alias',f=>{const p=join(f.root,'snapshots'),real=join(f.root,'real-snapshots');rmSync(p,{recursive:true});mkdirSync(real);writeFileSync(join(real,`${f.id}.bin`),'x');symlinkSync(real,p)}],['request parent alias',f=>{const p=join(f.mini,'data/data-atlas/source-reviews'),real=join(f.mini,'real-reviews');rmSync(p,{recursive:true});mkdirSync(real);symlinkSync(real,p)}],['data parent alias',f=>{const p=join(f.mini,'data'),real=join(f.dir,'real-data');rmSync(p,{recursive:true});mkdirSync(join(real,'data-atlas/source-reviews'),{recursive:true});symlinkSync(real,p)}],
 ];for(const [name,mutate] of cases){const f=fixture(`init-${name.replaceAll(' ','-')}`);try{mutate(f);const before=inventory([f.snapshot,f.registry,join(f.root,'decisions')]),r=run(f,f.initArgs);safeFailure(r,f,name);assert.equal(existsSync(f.request),false,name);assert.deepEqual(inventory([f.snapshot,f.registry,join(f.root,'decisions')]),before,name);assert.deepEqual(residue(f),[],name)}finally{clean(f)}}})

test('seal approved and blocked projection uses exact registry and preserves retained authority',()=>{for(const status of ['approved','blocked']){const f=fixture(`seal-${status}`);try{init(f);const d=makeDecision(f,{status}),beforeBytes=[f.request,d.path,f.snapshot].map(p=>readFileSync(p)),r=run(f,sealArgs(f,d),join(f.dir,'elsewhere'));assert.equal(r.status,0,r.stderr);const entry=JSON.parse(readFileSync(f.registry)).sources[0],expected={requestPath:`data/data-atlas/source-reviews/seal-${status}.request.json`,requestSha256:sha(beforeBytes[0]),snapshotSha256:sha(beforeBytes[2]),decisionSha256:sha(beforeBytes[1]),reviewerActor:'reviewer-b',decidedAt:'2026-01-02T00:00:00Z',reviewRuleVersion:'rule-v1',permissions:{storeRaw:true,quote:true,summarize:true,normalize:true,derive:false,redistribute:false},terms:{url:'https://data.example.go.kr/terms',observedAt:'2026-01-01T12:00:00Z',bodySha256:sha(readFileSync(f.terms))},attribution:'Example Agency',notes:null};assert.equal(entry.status,status);assert.deepEqual(entry.reviewSeal,expected);assert.deepEqual(Object.keys(entry.reviewSeal).sort(),['attribution','decidedAt','decisionSha256','notes','permissions','requestPath','requestSha256','reviewRuleVersion','reviewerActor','snapshotSha256','terms']);assert.deepEqual(Object.keys(entry.reviewSeal.permissions).sort(),['derive','normalize','quote','redistribute','storeRaw','summarize']);assert.deepEqual(Object.keys(entry.reviewSeal.terms).sort(),['bodySha256','observedAt','url']);const forbiddenKeys=/^(?:decisionPath|reviewRoot|implementerActor|locator|endpoint|secret|credential|decision|content|bytes)$/i,forbiddenValues=new Set([f.root,d.path,f.snapshot,'implementer-a','https://data.example.go.kr/document','https://api.example.go.kr/v1/data','EXAMPLE_API_KEY',beforeBytes[1].toString('utf8')]);(function inspect(value){if(!value||typeof value!=='object')return;for(const [key,child] of Object.entries(value)){assert.doesNotMatch(key,forbiddenKeys);if(typeof child==='string')for(const forbidden of forbiddenValues)assert.notEqual(child,forbidden);inspect(child)}})(entry.reviewSeal);assert.deepEqual([f.request,d.path,f.snapshot].map(p=>readFileSync(p)),beforeBytes);assert.deepEqual(residue(f),[])}finally{clean(f)}}})

test('seal executable mutation matrix preserves exact bytes and leaves no owned residue',()=>{const mutateJson=(p,fn)=>{const v=JSON.parse(readFileSync(p));fn(v);writeFileSync(p,JSON.stringify(v))};const cases=[
 ['absolute registry',(f,d,a)=>a[a.indexOf('--registry')+1]=f.registry],['registry traversal',(f,d,a)=>a[a.indexOf('--registry')+1]='data/data-atlas/../data-atlas/sources.json'],['missing decision',(f,d)=>rmSync(d.path)],['omitted pin',(f,d,a)=>a.splice(a.indexOf('--decision-sha256'),2)],['wrong pin',(f,d,a)=>a[a.indexOf('--decision-sha256')+1]='0'.repeat(64)],['request mismatch',(f,d)=>mutateJson(d.path,v=>v.requestSha256='0'.repeat(64))],['snapshot mismatch',(f,d)=>mutateJson(d.path,v=>v.snapshotSha256='0'.repeat(64))],['source mismatch',(f,d)=>mutateJson(d.path,v=>v.sourceId='other')],['rule mismatch',(f,d)=>mutateJson(d.path,v=>v.reviewRuleVersion='other')],['same actor',(f,d)=>mutateJson(d.path,v=>v.reviewerActor='implementer-a')],['chronology',(f,d)=>mutateJson(d.path,v=>v.decidedAt='2025-01-01T00:00:00Z')],['decision extra',(f,d)=>mutateJson(d.path,v=>v.SENTINEL='secret-value')],['decision malformed',(f,d)=>writeFileSync(d.path,'{"SENTINEL":"secret-value"')],['decision oversize',(f,d)=>writeFileSync(d.path,Buffer.alloc(65537))],['decision symlink',(f,d)=>{const p=join(f.dir,'outside-decision');writeFileSync(p,readFileSync(d.path));rmSync(d.path);symlinkSync(p,d.path)}],['decision directory',(f,d)=>{rmSync(d.path);mkdirSync(d.path)}],['decision fifo',(f,d)=>{rmSync(d.path);execFileSync('mkfifo',[d.path])}],['snapshot changed',f=>writeFileSync(f.snapshot,'changed')],['snapshot symlink',f=>{const p=join(f.dir,'outside-snapshot');writeFileSync(p,'x');rmSync(f.snapshot);symlinkSync(p,f.snapshot)}],['request malformed',f=>writeFileSync(f.request,'{"SENTINEL":"secret-value"')],['request oversize',f=>writeFileSync(f.request,Buffer.alloc(32769))],['request symlink',f=>{const p=join(f.dir,'outside-request');writeFileSync(p,readFileSync(f.request));rmSync(f.request);symlinkSync(p,f.request)}],['registry malformed',f=>writeFileSync(f.registry,'{"SENTINEL":"secret-value"')],['registry oversize',f=>writeFileSync(f.registry,Buffer.alloc(1048577))],['registry symlink',f=>{const p=join(f.dir,'outside-registry');writeFileSync(p,readFileSync(f.registry));rmSync(f.registry);symlinkSync(p,f.registry)}],['missing source',f=>writeFileSync(f.registry,JSON.stringify({schemaVersion:'source-registry-v1',sources:[]}))],['duplicate source',f=>mutateJson(f.registry,v=>v.sources.push(structuredClone(v.sources[0])))],['nonresearch replay',f=>mutateJson(f.registry,v=>{v.sources[0].status='blocked';v.sources[0].reviewSeal={}})],['locator mismatch',f=>mutateJson(f.registry,v=>v.sources[0].canonicalDocumentUrl='https://other.example.com/x')],['credential value',f=>mutateJson(f.registry,v=>v.sources[0].endpoints[0].credentialEnv='secret-value')],['endpoint duplicate',f=>mutateJson(f.registry,v=>v.sources[0].endpoints.push(structuredClone(v.sources[0].endpoints[0])))],['endpoint unsorted',f=>mutateJson(f.registry,v=>v.sources[0].endpoints.unshift({...v.sources[0].endpoints[0],url:'https://z.example.com/x'}))],['retry duplicate',f=>mutateJson(f.registry,v=>v.sources[0].collection.retryableStatuses=[429,429])],['retry unsorted',f=>mutateJson(f.registry,v=>v.sources[0].collection.retryableStatuses=[500,429])],
 ];for(const [name,mutate] of cases){const f=fixture(`mut-${name.replaceAll(' ','-')}`);try{init(f);const d=makeDecision(f);let args=sealArgs(f,d);mutate(f,d,args);if(existsSync(d.path)&&lstatSync(d.path).isFile()&&name!=='wrong pin'&&name!=='omitted pin')args[args.indexOf('--decision-sha256')+1]=sha(readFileSync(d.path));const tracked=[f.request,d.path,f.snapshot,f.registry],before=inventory(tracked),registryBefore=readFileSync(f.registry),r=run(f,args);safeFailure(r,f,name);assert.deepEqual(inventory(tracked),before,name);assert.deepEqual(readFileSync(f.registry),registryBefore,name);assert.deepEqual(residue(f),[],name)}finally{clean(f)}}})

test('foreign lock survives byte-for-byte and two child seals yield one transition',async()=>{const f=fixture('locking');try{init(f);const d=makeDecision(f),args=sealArgs(f,d),lock=f.registry+'.lock',sentinel=Buffer.from('SENTINEL foreign lock bytes');writeFileSync(lock,sentinel);let r=run(f,args);safeFailure(r,f,'foreign lock');assert.deepEqual(readFileSync(lock),sentinel);rmSync(lock);const children=[spawn(process.execPath,[f.cli,...args],{cwd:f.dir,env:f.env,stdio:['ignore','pipe','pipe']}),spawn(process.execPath,[f.cli,...args],{cwd:join(f.dir,'elsewhere'),env:f.env,stdio:['ignore','pipe','pipe']})];const exits=children.map(c=>{let stderr='';c.stderr.setEncoding('utf8');c.stderr.on('data',x=>stderr+=x);return boundedExit(c,childExit(c),5000).then(({code})=>[code,stderr])}),statuses=await Promise.all(exits);assert.deepEqual(statuses.map(x=>x[0]).sort(),[0,1]);assert.equal(JSON.parse(readFileSync(f.registry)).sources[0].status,'approved');assert.deepEqual(residue(f),[])}finally{clean(f)}})

test('publication dependency failure preserves old registry and cleans owned lock/temp',async()=>{const f=fixture('publish-failure');try{init(f);const d=makeDecision(f),before=readFileSync(f.registry),mod=await import(`${new URL(`file://${f.cli}`)}?failure=${Date.now()}`),a={command:'seal',request:rel(f.id),decision:d.path,'decision-sha256':sha(readFileSync(d.path)),registry:'data/data-atlas/sources.json'};assert.equal(typeof mod.seal,'function');const old={...process.env};Object.assign(process.env,f.env);try{await assert.rejects(mod.seal(a,{publishRegistry:()=>{throw Error('SENTINEL injected write failure')}}))}finally{process.env=old}assert.deepEqual(readFileSync(f.registry),before);assert.deepEqual(residue(f),[])}finally{clean(f)}})
