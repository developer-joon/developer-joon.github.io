#!/usr/bin/env node

import assert from 'node:assert/strict'
import { lstat, mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { prune, resolveLimits } from './prune-data-atlas-versions.mjs'

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'prune-data-atlas-versions.mjs')

async function fixture(versions = ['v1', 'v2', 'v3', 'v4', 'v5', 'v6'], pointers = ['v5', 'v4']) {
  const parent = await mkdtemp(path.join(tmpdir(), 'data-atlas-prune-'))
  const root = path.join(parent, 'apartments')
  await mkdir(root, { mode: 0o700 })
  for (const [index, item] of versions.entries()) {
    const version = typeof item === 'string' ? item : item.version
    const generatedAt = typeof item === 'string' ? `2026-12-${String(index + 1).padStart(2, '0')}T00:00:00Z` : item.generatedAt
    await mkdir(path.join(root, version), { mode: 0o755 })
    await mkdir(path.join(root, version, 'nested'))
    await writeFile(path.join(root, version, 'nested', 'payload.json'), '{}\n')
    await writeFile(path.join(root, version, 'manifest.json'), JSON.stringify({
      schemaVersion: 'manifest-v1', service: 'apartments', datasetVersion: version, generatedAt,
      sourceObservedAt: null, sources: ['kapt-apartment-basic-information-api'], scopeText: 'Test artifact.',
      coverage: [], exclusions: [], freshnessPolicy: { staleAfterDays: 35, expireAfterDays: 70 },
      releaseState: 'available', freshnessState: 'fresh', recordCount: 0, schemaSha256: 'c'.repeat(64),
      generatorVersion: 'test-v1', generatorCommit: 'd'.repeat(64), previousDatasetVersion: null,
      files: [], pages: [],
    }))
  }
  await writeFile(path.join(root, 'active.json'), JSON.stringify({
    schemaVersion: 'active-pointer-v1', service: 'apartments', generatedAt: '2026-12-11T00:00:00Z',
    current: {
      datasetVersion: pointers[0],
      manifestUrl: `/data-artifacts/apartments/${pointers[0]}/manifest.json`,
      manifestSha256: 'a'.repeat(64),
    },
    previous: pointers[1] === null ? null : {
      datasetVersion: pointers[1],
      manifestUrl: `/data-artifacts/apartments/${pointers[1]}/manifest.json`,
      manifestSha256: 'b'.repeat(64),
    },
  }))
  return { parent, root }
}

function run(root, ...extra) {
  return spawnSync(process.execPath, [script, '--artifact-root', root, ...extra], { encoding: 'utf8' })
}

async function names(root) {
  return (await readdir(root)).sort()
}

async function selectCurrent(root, version) {
  const target = path.join(root, 'active.json')
  const value = JSON.parse(await readFile(target, 'utf8'))
  value.current = {
    datasetVersion: version,
    manifestUrl: `/data-artifacts/apartments/${version}/manifest.json`,
    manifestSha256: 'e'.repeat(64),
  }
  await writeFile(target, JSON.stringify(value))
}

async function withFixture(fn, ...args) {
  const ctx = await fixture(...args)
  try { await fn(ctx) } finally { await rm(ctx.parent, { recursive: true, force: true }) }
}

test('latest three uses manifest chronology across run-id width boundaries', async () => {
  const versions = [998, 999, 1000, 1001, 1002].map((runId, index) => ({
    version: `run-${runId}`,
    generatedAt: `2026-12-${String(index + 1).padStart(2, '0')}T00:00:00Z`,
  }))
  await withFixture(async ({ root }) => {
    const result = run(root)
    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(JSON.parse(result.stdout).delete, ['run-998', 'run-999'])
    assert.deepEqual(JSON.parse(result.stdout).preserve, ['run-1000', 'run-1001', 'run-1002'])
  }, versions, ['run-1002', 'run-1001'])
})

test('dry-run deterministically preserves current, previous, and latest three without mutation', async () => {
  await withFixture(async ({ root }) => {
    const result = run(root)
    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(JSON.parse(result.stdout), {
      protocol: 'data-atlas-pruner/v1',
      status: 'succeeded',
      apply: false,
      delete: ['v1', 'v2', 'v3'],
      preserve: ['v4', 'v5', 'v6'],
      completed: [],
      result: 'planned',
    })
    assert.deepEqual(await names(root), ['active.json', 'v1', 'v2', 'v3', 'v4', 'v5', 'v6'])
  })
})

test('pointer references outside latest three are also preserved', async () => {
  await withFixture(async ({ root }) => {
    const result = run(root)
    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(JSON.parse(result.stdout), {
      protocol: 'data-atlas-pruner/v1',
      status: 'succeeded',
      apply: false,
      delete: ['v3'],
      preserve: ['v1', 'v2', 'v4', 'v5', 'v6'],
      completed: [],
      result: 'planned',
    })
  }, ['v1', 'v2', 'v3', 'v4', 'v5', 'v6'], ['v1', 'v2'])
})

test('apply deletes exactly the planned immutable directories and is idempotent', async () => {
  await withFixture(async ({ root }) => {
    const first = run(root, '--apply')
    assert.equal(first.status, 0, first.stderr)
    assert.deepEqual(JSON.parse(first.stdout).delete, ['v1', 'v2', 'v3'])
    assert.deepEqual(await names(root), ['active.json', 'v4', 'v5', 'v6'])
    const second = run(root, '--apply')
    assert.equal(second.status, 0, second.stderr)
    assert.deepEqual(JSON.parse(second.stdout), {
      protocol: 'data-atlas-pruner/v1', status: 'succeeded', apply: true,
      delete: [], preserve: ['v4', 'v5', 'v6'], completed: [], result: 'complete',
    })
    assert.deepEqual(await names(root), ['active.json', 'v4', 'v5', 'v6'])
  })
})

test('apply emits bounded NDJSON partial-progress evidence when a later version changes', async () => {
  await withFixture(async ({ root }) => {
    const lines = []
    await assert.rejects(
      prune(['--artifact-root', root, '--apply'], {
        write: line => lines.push(line),
        beforeDeleteVersion: async version => {
          if (version === 'v2') await writeFile(path.join(root, version, 'foreign.txt'), 'operator state')
        },
      }),
      /prune-failed/,
    )
    assert.deepEqual(lines.map(JSON.parse), [{
      protocol: 'data-atlas-pruner/v1', status: 'failed', apply: true,
      delete: ['v1', 'v2', 'v3'], preserve: ['v4', 'v5', 'v6'], completed: ['v1'],
      failedVersion: 'v2', result: 'partial-indeterminate',
    }])
    assert.equal(await lstat(path.join(root, 'v1')).catch(() => null), null)
    assert.equal(await readFile(path.join(root, 'v2', 'foreign.txt'), 'utf8'), 'operator state')
    assert.doesNotMatch(lines.join(''), new RegExp(root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    await assert.rejects(lstat(path.join(root, '.publish.lock')), { code: 'ENOENT' })
  })
})

test('apply stops before deleting a version selected by a changed active pointer', async () => {
  await withFixture(async ({ root }) => {
    const lines = []
    await assert.rejects(prune(['--artifact-root', root, '--apply'], {
      write: line => lines.push(line),
      beforeDeleteVersion: async version => {
        if (version === 'v1') await selectCurrent(root, 'v1')
      },
    }), /prune-failed/)
    assert.deepEqual(lines.map(JSON.parse), [{
      protocol: 'data-atlas-pruner/v1', status: 'failed', apply: true,
      delete: ['v1', 'v2', 'v3'], preserve: ['v4', 'v5', 'v6'], completed: [],
      failedVersion: 'v1', result: 'partial-indeterminate',
    }])
    assert.equal((await lstat(path.join(root, 'v1'))).isDirectory(), true)
    assert.equal(JSON.parse(await readFile(path.join(root, 'active.json'))).current.datasetVersion, 'v1')
    await assert.rejects(lstat(path.join(root, '.publish.lock')), { code: 'ENOENT' })
  })
})

test('apply reports exact progress and preserves a later candidate selected by a changed pointer', async () => {
  await withFixture(async ({ root }) => {
    const lines = []
    await assert.rejects(prune(['--artifact-root', root, '--apply'], {
      write: line => lines.push(line),
      beforeDeleteVersion: async version => {
        if (version === 'v2') await selectCurrent(root, 'v2')
      },
    }), /prune-failed/)
    assert.deepEqual(lines.map(JSON.parse)[0].completed, ['v1'])
    assert.equal(lines.map(JSON.parse)[0].failedVersion, 'v2')
    await assert.rejects(lstat(path.join(root, 'v1')), { code: 'ENOENT' })
    assert.equal((await lstat(path.join(root, 'v2'))).isDirectory(), true)
    assert.equal(JSON.parse(await readFile(path.join(root, 'active.json'))).current.datasetVersion, 'v2')
  })
})

test('foreign publication lock blocks pruning without mutation and remains unchanged', async () => {
  await withFixture(async ({ root }) => {
    const lock = path.join(root, '.publish.lock')
    await writeFile(lock, 'foreign-lock-bytes', { mode: 0o600 })
    const before = await lstat(lock)
    const result = run(root, '--apply')
    assert.notEqual(result.status, 0)
    const after = await lstat(lock)
    assert.deepEqual([after.dev, after.ino, await readFile(lock, 'utf8')], [before.dev, before.ino, 'foreign-lock-bytes'])
    assert.equal((await lstat(path.join(root, 'v1'))).isDirectory(), true)
  })
})

test('owned publication lock uses the shared protocol and blocks a concurrent pruner', async () => {
  await withFixture(async ({ root }) => {
    let inspected = false
    await prune(['--artifact-root', root], {
      write: () => {},
      beforeInspect: async () => {
        inspected = true
        const lock = path.join(root, '.publish.lock')
        const stat = await lstat(lock)
        assert.equal(stat.isFile(), true)
        assert.equal(stat.mode & 0o777, 0o600)
        const blocked = run(root, '--apply')
        assert.notEqual(blocked.status, 0)
        assert.equal((await lstat(path.join(root, 'v1'))).isDirectory(), true)
      },
    })
    assert.equal(inspected, true)
    await assert.rejects(lstat(path.join(root, '.publish.lock')), { code: 'ENOENT' })
  })
})

test('SIGTERM removes only the owned publication lock', async () => {
  await withFixture(async ({ root }) => {
    const child = spawn(process.execPath, [script, '--artifact-root', root, '--apply'], {
      env: { ...process.env, DATA_ATLAS_PRUNER_HOLD_LOCK_MS: '5000' },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const lock = path.join(root, '.publish.lock')
    let observed = false
    for (let attempt = 0; attempt < 100; attempt += 1) {
      try { await lstat(lock); observed = true; break } catch {}
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    assert.equal(observed, true)
    child.kill('SIGTERM')
    const [code, signal] = await new Promise(resolve => child.once('exit', (...args) => resolve(args)))
    assert.equal(signal, null)
    assert.equal(code, 143)
    await assert.rejects(lstat(lock), { code: 'ENOENT' })
    assert.equal((await lstat(path.join(root, 'v1'))).isDirectory(), true)
  })
})

for (const [label, mutate] of [
  ['malformed pointer', async root => writeFile(path.join(root, 'active.json'), '{')],
  ['unknown root file', async root => writeFile(path.join(root, 'notes.txt'), 'no')],
  ['version symlink', async root => { await rm(path.join(root, 'v2'), { recursive: true }); await symlink(path.join(root, 'v1'), path.join(root, 'v2')) }],
  ['descendant symlink', async root => symlink(path.join(root, 'v2', 'nested', 'payload.json'), path.join(root, 'v1', 'nested', 'link'))],
  ['malformed version name', async root => mkdir(path.join(root, '..bad'))],
  ['missing root manifest', async root => rm(path.join(root, 'v2', 'manifest.json'))],
  ['malformed root manifest', async root => writeFile(path.join(root, 'v2', 'manifest.json'), '{')],
  ['manifest service mismatch', async root => {
    const target = path.join(root, 'v2', 'manifest.json')
    const value = JSON.parse(await readFile(target, 'utf8'))
    await writeFile(target, JSON.stringify({ ...value, service: 'certifications' }))
  }],
  ['manifest version mismatch', async root => {
    const target = path.join(root, 'v2', 'manifest.json')
    const value = JSON.parse(await readFile(target, 'utf8'))
    await writeFile(target, JSON.stringify({ ...value, datasetVersion: 'v3' }))
  }],
]) {
  test(`fails closed on ${label} without mutation`, async () => {
    await withFixture(async ({ root }) => {
      await mutate(root)
      const before = await names(root)
      const result = run(root, '--apply')
      assert.notEqual(result.status, 0)
      assert.match(result.stderr, /data-atlas-pruner: prune-failed/)
      assert.deepEqual(await names(root), before)
      assert.equal((await lstat(path.join(root, 'v1'))).isDirectory(), true)
    })
  })
}

for (const [label, mutate] of [
  ['minimal pointer with an extra property', value => ({
    schemaVersion: value.schemaVersion,
    current: { datasetVersion: value.current.datasetVersion },
    previous: null,
    unexpected: true,
  })],
  ['wrong service and path binding', value => ({ ...value, service: 'certifications' })],
  ['malformed generatedAt', value => ({ ...value, generatedAt: '2026-12-11' })],
  ['malformed manifest hash', value => ({
    ...value,
    current: { ...value.current, manifestSha256: 'ABC' },
  })],
]) {
  test(`rejects production-invalid active pointer: ${label} before mutation`, async () => {
    await withFixture(async ({ root }) => {
      const target = path.join(root, 'active.json')
      const value = JSON.parse(await readFile(target, 'utf8'))
      await writeFile(target, JSON.stringify(mutate(value)))
      const before = await names(root)
      const result = run(root, '--apply')
      assert.notEqual(result.status, 0)
      assert.match(result.stderr, /data-atlas-pruner: prune-failed/)
      assert.deepEqual(await names(root), before)
      assert.equal((await lstat(path.join(root, 'v1'))).isDirectory(), true)
    })
  })
}

test('rejects lexical and symlinked out-of-root ambiguity', async () => {
  await withFixture(async ({ parent, root }) => {
    assert.notEqual(run(`${root}/../${path.basename(root)}`).status, 0)
    const alias = path.join(parent, 'alias')
    await symlink(root, alias)
    assert.notEqual(run(alias).status, 0)
  })
})

test('fails closed when the bounded version inventory is exceeded', async () => {
  const versions = Array.from({ length: 101 }, (_, index) => `v${String(index).padStart(3, '0')}`)
  await withFixture(async ({ root }) => {
    const result = run(root, '--apply')
    assert.notEqual(result.status, 0)
    assert.equal((await names(root)).length, 102)
  }, versions, [versions.at(-1), versions.at(-2)])
})

test('aggregate file and byte limits are enforced across retained and removable versions', async () => {
  assert.deepEqual(resolveLimits({ maxEntries: 9, maxFiles: 6, maxBytes: 12 }), {
    maxEntries: 9, maxFiles: 6, maxBytes: 12,
  })
  assert.throws(() => resolveLimits({ maxEntries: 10_001 }), /prune-failed/)
  await withFixture(async ({ root }) => {
    const versions = ['v1', 'v2', 'v3', 'v4', 'v5', 'v6']
    const fixtureBytes = (await Promise.all(versions.flatMap(version => [
      readFile(path.join(root, version, 'manifest.json')),
      readFile(path.join(root, version, 'nested/payload.json')),
    ]))).reduce((total, bytes) => total + bytes.length, 0)
    const near = await prune(['--artifact-root', root], {
      limits: { maxEntries: 24, maxFiles: 12, maxBytes: fixtureBytes }, write: () => {},
    })
    assert.equal(near.status, 'succeeded')
    await writeFile(path.join(root, 'v6', 'nested', 'extra'), '')
    await assert.rejects(prune(['--artifact-root', root], {
      limits: { maxEntries: 25, maxFiles: 12, maxBytes: fixtureBytes }, write: () => {},
    }), /prune-failed/)
  })
  await withFixture(async ({ root }) => {
    const versions = ['v1', 'v2', 'v3', 'v4', 'v5', 'v6']
    const fixtureBytes = (await Promise.all(versions.flatMap(version => [
      readFile(path.join(root, version, 'manifest.json')),
      readFile(path.join(root, version, 'nested/payload.json')),
    ]))).reduce((total, bytes) => total + bytes.length, 0)
    await writeFile(path.join(root, 'v6', 'nested', 'extra'), '1234567890123')
    await assert.rejects(prune(['--artifact-root', root], {
      limits: { maxEntries: 25, maxFiles: 13, maxBytes: fixtureBytes + 12 }, write: () => {},
    }), /prune-failed/)
  })
})

test('rejects unknown or duplicate arguments', async () => {
  await withFixture(async ({ root }) => {
    assert.notEqual(run(root, '--force').status, 0)
    assert.notEqual(spawnSync(process.execPath, [script, '--artifact-root', root, '--artifact-root', root], { encoding: 'utf8' }).status, 0)
  })
})
