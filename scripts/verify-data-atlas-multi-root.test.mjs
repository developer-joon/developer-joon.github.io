import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync, copyFileSync, linkSync, lstatSync, mkdtempSync, mkdirSync, readFileSync,
  readdirSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const original = resolve(import.meta.dirname, '..')
const REGISTRY = 'data/data-atlas/sources.json'
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

function researchSource(id) {
  return {
    sourceId: id,
    service: 'company-employment',
    officialDatasetId: `dataset-${id}`,
    provider: 'Agency',
    canonicalDocumentUrl: `https://data.example.go.kr/${id}`,
    endpoints: [{
      url: `https://api.example.go.kr/${id}`,
      credentialEnv: null,
      maxRequestsPerMinute: 60,
      maxPageSize: 100,
    }],
    collection: { pagination: 'page', closure: 'total-count', retryableStatuses: [429, 500] },
    license: {
      type: 'terms',
      termsUrl: 'https://data.example.go.kr/terms',
      attribution: 'Agency',
      rawRetentionDays: 30,
      correctionUrl: null,
    },
    status: 'research',
    reviewSeal: null,
  }
}

function privateRoot(parent, name) {
  const root = join(parent, name)
  mkdirSync(join(root, 'snapshots'), { recursive: true, mode: 0o700 })
  mkdirSync(join(root, 'decisions'), { mode: 0o700 })
  for (const path of [root, join(root, 'snapshots'), join(root, 'decisions')]) chmodSync(path, 0o700)
  return root
}

function fixture() {
  const dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'atlas-multi-'))
  const mini = join(dir, 'mini')
  const roots = [privateRoot(dir, 'authority-a'), privateRoot(dir, 'authority-b')]
  mkdirSync(join(mini, 'scripts'), { recursive: true })
  mkdirSync(join(mini, 'data/data-atlas/source-reviews'), { recursive: true })
  mkdirSync(join(dir, 'elsewhere'))
  for (const name of ['data-atlas-source-review.mjs', 'verify-data-atlas-sources.mjs']) {
    copyFileSync(join(original, 'scripts', name), join(mini, 'scripts', name))
  }
  copyFileSync(
    join(original, 'data/data-atlas/source-registry.schema.json'),
    join(mini, 'data/data-atlas/source-registry.schema.json'),
  )

  const sources = []
  const records = {}
  for (const [id, root, suffix] of [
    ['sealed-a', roots[0], 'a'],
    ['sealed-b', roots[1], 'b'],
  ]) {
    const snapshot = join(root, 'snapshots', `${id}.bin`)
    const terms = join(root, 'snapshots', `terms-${suffix}.bin`)
    const request = join(mini, `data/data-atlas/source-reviews/${id}.request.json`)
    const decision = join(root, 'decisions', `${id}.json`)
    writeFileSync(snapshot, `snapshot-${suffix}`, { mode: 0o600 })
    writeFileSync(terms, `terms-${suffix}`, { mode: 0o600 })
    chmodSync(snapshot, 0o600)
    chmodSync(terms, 0o600)
    const requestValue = {
      schemaVersion: 'source-review-request-v1',
      sourceId: id,
      locator: `https://data.example.go.kr/${id}`,
      snapshotSha256: sha256(readFileSync(snapshot)),
      observedAt: '2026-01-01T00:00:00Z',
      implementerActor: 'implementer',
      reviewRuleVersion: 'r1',
      status: 'draft',
    }
    writeFileSync(request, `${JSON.stringify(requestValue, null, 2)}\n`)
    const decisionValue = {
      schemaVersion: 'source-review-decision-v1',
      sourceId: id,
      requestSha256: sha256(readFileSync(request)),
      snapshotSha256: requestValue.snapshotSha256,
      reviewerActor: 'reviewer',
      decidedAt: '2026-01-02T00:00:00Z',
      reviewRuleVersion: 'r1',
      status: 'approved',
      permissions: {
        storeRaw: true, quote: false, summarize: true,
        normalize: true, derive: true, redistribute: true,
      },
      terms: {
        url: 'https://data.example.go.kr/terms',
        observedAt: '2026-01-01T00:00:00Z',
        bodySha256: sha256(readFileSync(terms)),
      },
      attribution: 'Agency',
      notes: null,
    }
    writeFileSync(decision, JSON.stringify(decisionValue), { mode: 0o600 })
    chmodSync(decision, 0o600)
    const source = researchSource(id)
    source.status = 'approved'
    source.reviewSeal = {
      requestPath: `data/data-atlas/source-reviews/${id}.request.json`,
      requestSha256: decisionValue.requestSha256,
      snapshotSha256: decisionValue.snapshotSha256,
      decisionSha256: sha256(readFileSync(decision)),
      reviewerActor: decisionValue.reviewerActor,
      decidedAt: decisionValue.decidedAt,
      reviewRuleVersion: decisionValue.reviewRuleVersion,
      permissions: decisionValue.permissions,
      terms: decisionValue.terms,
      attribution: decisionValue.attribution,
      notes: decisionValue.notes,
    }
    sources.push(source)
    records[id] = { root, snapshot, terms, request, decision }
  }
  sources.push(researchSource('unsealed-research'))
  sources.sort((left, right) => left.sourceId.localeCompare(right.sourceId))
  const registry = join(mini, REGISTRY)
  writeFileSync(registry, `${JSON.stringify({ schemaVersion: 'source-registry-v1', sources }, null, 2)}\n`)
  const env = {
    ...process.env,
    DATA_ATLAS_REVIEW_ROOT: '',
    DATA_ATLAS_REVIEW_ROOTS_JSON: JSON.stringify(roots),
  }
  return {
    dir, mini, roots, records, registry, env,
    verifyCli: join(mini, 'scripts/verify-data-atlas-sources.mjs'),
  }
}

function verify(fixture) {
  return spawnSync(process.execPath, [fixture.verifyCli, REGISTRY], {
    cwd: join(fixture.dir, 'elsewhere'),
    env: fixture.env,
    encoding: 'utf8',
    timeout: 15000,
  })
}

function expectFailure(result, fixture, label) {
  assert.notEqual(result.status, 0, label)
  assert.equal(result.stderr, 'data-atlas-source-verifier: verification-failed\n', label)
  for (const secret of [fixture.dir, ...fixture.roots, 'secret-value']) {
    assert.equal(result.stderr.includes(secret), false, label)
  }
}

function withFixture(callback) {
  const value = fixture()
  try { callback(value) } finally { rmSync(value.dir, { recursive: true, force: true }) }
}

test('two custody roots verify sealed sources and ignore research entries without writes', () => withFixture(f => {
  const before = readFileSync(f.registry)
  const result = verify(f)
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(readFileSync(f.registry), before)
  assert.equal(readdirSync(f.roots[0]).sort().join(','), 'decisions,snapshots')
  assert.equal(readdirSync(f.roots[1]).sort().join(','), 'decisions,snapshots')
}))

test('custody root selection fails closed for missing split duplicate and ambiguous env inputs', () => {
  const cases = [
    ['missing root', f => { f.env.DATA_ATLAS_REVIEW_ROOTS_JSON = JSON.stringify([...f.roots, join(f.dir, 'missing')]) }],
    ['split source files', f => {
      const record = f.records['sealed-a']
      const moved = join(f.roots[1], 'snapshots', 'sealed-a.bin')
      writeFileSync(moved, readFileSync(record.snapshot)); rmSync(record.snapshot)
    }],
    ['duplicate source files', f => {
      const record = f.records['sealed-a']
      copyFileSync(record.snapshot, join(f.roots[1], 'snapshots', 'sealed-a.bin'))
      copyFileSync(record.decision, join(f.roots[1], 'decisions', 'sealed-a.json'))
    }],
    ['both envs', f => { f.env.DATA_ATLAS_REVIEW_ROOT = f.roots[0] }],
    ['malformed JSON', f => { f.env.DATA_ATLAS_REVIEW_ROOTS_JSON = '["secret-value"' }],
    ['not an array', f => { f.env.DATA_ATLAS_REVIEW_ROOTS_JSON = '{}' }],
    ['empty roots', f => { f.env.DATA_ATLAS_REVIEW_ROOTS_JSON = '[]' }],
    ['duplicate roots', f => { f.env.DATA_ATLAS_REVIEW_ROOTS_JSON = JSON.stringify([f.roots[0], f.roots[0]]) }],
    ['relative root', f => { f.env.DATA_ATLAS_REVIEW_ROOTS_JSON = JSON.stringify(['relative', f.roots[1]]) }],
    ['too many roots', f => { f.env.DATA_ATLAS_REVIEW_ROOTS_JSON = JSON.stringify(Array.from({ length: 65 }, (_, index) => join(f.dir, `r-${index}`))) }],
  ]
  for (const [label, mutate] of cases) withFixture(f => {
    mutate(f)
    expectFailure(verify(f), f, label)
  })
})

test('terms evidence inventory rejects changed duplicate symlink special oversized excessive and surprising entries', () => {
  const cases = [
    ['changed terms', f => writeFileSync(f.records['sealed-a'].terms, 'changed')],
    ['duplicate terms match', f => copyFileSync(f.records['sealed-a'].terms, join(f.roots[0], 'snapshots', 'duplicate.bin'))],
    ['terms symlink', f => {
      const terms = f.records['sealed-a'].terms
      const target = join(f.dir, 'outside-terms')
      writeFileSync(target, readFileSync(terms)); rmSync(terms); symlinkSync(target, terms)
    }],
    ['terms special file', f => {
      const terms = f.records['sealed-a'].terms
      rmSync(terms); execFileSync('mkfifo', [terms])
    }],
    ['oversized file', f => writeFileSync(join(f.roots[0], 'snapshots', 'oversized.bin'), Buffer.alloc(16 * 1024 * 1024 + 1))],
    ['aggregate oversized', f => {
      for (let index = 0; index < 5; index += 1) writeFileSync(join(f.roots[0], 'snapshots', `aggregate-${index}.bin`), Buffer.alloc(14 * 1024 * 1024, index))
    }],
    ['too many entries', f => {
      for (let index = 0; index < 255; index += 1) writeFileSync(join(f.roots[0], 'snapshots', `extra-${index}.bin`), 'x')
    }],
    ['recursive directory', f => mkdirSync(join(f.roots[0], 'snapshots', 'nested'))],
    ['hidden surprise', f => writeFileSync(join(f.roots[0], 'snapshots', '.hidden'), 'x')],
    ['public source snapshot', f => chmodSync(f.records['sealed-a'].snapshot, 0o644)],
    ['public terms snapshot', f => chmodSync(f.records['sealed-a'].terms, 0o644)],
    ['hardlinked source snapshot', f => linkSync(f.records['sealed-a'].snapshot, join(f.dir, 'outside-source-link'))],
    ['hardlinked terms snapshot', f => linkSync(f.records['sealed-a'].terms, join(f.dir, 'outside-terms-link'))],
    ['public custody directory', f => chmodSync(f.roots[0], 0o755)],
  ]
  for (const [label, mutate] of cases) withFixture(f => {
    mutate(f)
    expectFailure(verify(f), f, label)
  })
})

test('decision inventory rejects hidden nested extra linked special public oversized and excessive entries', () => {
  const cases = [
    ['hidden decision', f => writeFileSync(join(f.roots[0], 'decisions', '.hidden.json'), '{}')],
    ['nested decision', f => mkdirSync(join(f.roots[0], 'decisions', 'nested'))],
    ['unreferenced decision', f => writeFileSync(join(f.roots[0], 'decisions', 'extra.json'), '{}')],
    ['decision symlink', f => {
      const target = join(f.dir, 'outside-decision')
      writeFileSync(target, '{}'); symlinkSync(target, join(f.roots[0], 'decisions', 'extra.json'))
    }],
    ['decision hard link', f => linkSync(f.records['sealed-a'].decision, join(f.dir, 'decision-hardlink.json'))],
    ['decision special file', f => execFileSync('mkfifo', [join(f.roots[0], 'decisions', 'extra.json')])],
    ['public decision', f => chmodSync(f.records['sealed-a'].decision, 0o644)],
    ['oversized decision', f => writeFileSync(f.records['sealed-a'].decision, Buffer.alloc(65537), { mode: 0o600 })],
    ['too many decisions', f => {
      for (let index = 0; index < 64; index += 1) {
        writeFileSync(join(f.roots[0], 'decisions', `extra-${index}.json`), '{}', { mode: 0o600 })
      }
    }],
  ]
  for (const [label, mutate] of cases) withFixture(f => {
    mutate(f)
    expectFailure(verify(f), f, label)
  })
})

test('single-root environment remains backward compatible with retained terms evidence', () => withFixture(f => {
  const sealedB = JSON.parse(readFileSync(f.registry))
  sealedB.sources = sealedB.sources.filter(source => source.sourceId === 'sealed-a' || source.status === 'research')
  writeFileSync(f.registry, `${JSON.stringify(sealedB, null, 2)}\n`)
  delete f.env.DATA_ATLAS_REVIEW_ROOTS_JSON
  f.env.DATA_ATLAS_REVIEW_ROOT = f.roots[0]
  const result = verify(f)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(lstatSync(f.records['sealed-a'].terms).isFile(), true)
}))
