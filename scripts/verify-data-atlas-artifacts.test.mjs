#!/usr/bin/env node

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

const here = import.meta.dirname
const fixtureRoot = path.join(here, 'fixtures/data-atlas-artifacts')
const sha = value => createHash('sha256').update(value).digest('hex')
const json = value => Buffer.from(`${JSON.stringify(value)}\n`)
const generatedAt = '2026-12-05T01:02:03Z'

async function put(root, relative, bytes) {
  const target = path.join(root, relative)
  await mkdir(path.dirname(target), { recursive: true })
  await writeFile(target, bytes)
}

async function buildFixture() {
  const parent = await mkdtemp(path.join(os.tmpdir(), 'data-atlas-artifact-test-'))
  const root = path.join(parent, 'synthetic-2026.1')
  await mkdir(root)
  const payloads = new Map()
  for (const relative of ['shards/a.json', 'search-index.json', 'pages/a.html']) {
    payloads.set(relative, await readFile(path.join(fixtureRoot, relative)))
  }
  payloads.set('schemas/certification-v1.schema.json', await readFile(path.join(fixtureRoot, 'certification-v1.schema.json')))
  for (const [relative, bytes] of payloads) await put(root, relative, bytes)
  const shard = JSON.parse(payloads.get('shards/a.json'))
  const recordBytes = Buffer.from(JSON.stringify(shard.records[0]))
  const files = [...payloads].map(([relative, bytes]) => ({
    path: relative,
    sha256: sha(bytes),
    byteCount: bytes.length,
    recordCount: relative === 'shards/a.json' || relative === 'search-index.json' ? 1 : 0,
    schemaVersion: relative === 'shards/a.json' ? 'shard-v1' : relative === 'search-index.json' ? 'search-index-v1' : relative.endsWith('.html') ? 'page-html-v1' : 'json-schema-v1',
  })).sort((a, b) => a.path.localeCompare(b.path, 'en'))
  const manifest = {
    schemaVersion: 'manifest-v1', service: 'certifications', datasetVersion: 'synthetic-2026.1', generatedAt,
    sourceObservedAt: null, sources: ['synthetic-source'], scopeText: 'Synthetic contract fixture only', coverage: ['synthetic'], exclusions: [],
    freshnessPolicy: { staleAfterDays: 30, expireAfterDays: 90 }, releaseState: 'available', freshnessState: 'fresh', recordCount: 1,
    schemaSha256: sha(payloads.get('schemas/certification-v1.schema.json')), generatorVersion: 'test-1', generatorCommit: 'a'.repeat(64), previousDatasetVersion: null,
    files, pages: [{ path: 'pages/a.html', datasetVersion: 'synthetic-2026.1', recordId: 'synthetic-record-a', recordSha256: sha(recordBytes), htmlSha256: sha(payloads.get('pages/a.html')) }],
  }
  const manifestBytes = json(manifest)
  await put(root, 'manifest.json', manifestBytes)
  const receipt = {
    schemaVersion: 'verifier-receipt-v1', service: 'certifications', datasetVersion: 'synthetic-2026.1', manifestSha256: sha(manifestBytes),
    verifiedAt: generatedAt, verifierVersion: 'data-atlas-artifact-verifier-v1', status: 'verified',
    totals: { files: files.length, pages: 1, records: 1, bytes: [...payloads.values()].reduce((sum, bytes) => sum + bytes.length, 0) },
    performance: { durationMs: 0, peakMemoryBytes: 0 },
  }
  const receiptBytes = json(receipt)
  await put(root, 'verification/receipt.json', receiptBytes)
  const decisionSet = json({ schemaVersion: 'source-decision-set-v1', service: 'certifications', generatedAt, entries: [{ sourceId: 'synthetic-source', decisionPath: 'decisions/synthetic.json', decisionSha256: 'b'.repeat(64) }] })
  await put(parent, 'source-decision-set.json', decisionSet)
  const inventory = []
  async function walk(relative = '') {
    for (const entry of await readdir(path.join(root, relative), { withFileTypes: true })) {
      const child = relative ? `${relative}/${entry.name}` : entry.name
      if (entry.isDirectory()) await walk(child)
      else inventory.push({ path: child, sha256: sha(await readFile(path.join(root, child))) })
    }
  }
  await walk()
  inventory.sort((a, b) => a.path.localeCompare(b.path, 'en'))
  const candidate = {
    schemaVersion: 'candidate-v1', service: 'certifications', datasetVersion: 'synthetic-2026.1', generatedAt, sources: ['synthetic-source'],
    sourceDecisionSetSha256: sha(decisionSet), manifestPath: 'manifest.json', manifestSha256: sha(manifestBytes),
    verifierReceiptPath: 'verification/receipt.json', verifierReceiptSha256: sha(receiptBytes), files: inventory,
  }
  await put(parent, 'candidate-v1.json', json(candidate))
  return { parent, root, manifest, receipt, candidate }
}

async function loadVerifier() { return import('./verify-data-atlas-artifacts.mjs') }

async function withFixture(run) {
  const fixture = await buildFixture()
  try { return await run(fixture) } finally { await rm(fixture.parent, { recursive: true, force: true }) }
}

async function mutateJson(file, mutate) {
  const value = JSON.parse(await readFile(file, 'utf8'))
  mutate(value)
  await writeFile(file, json(value))
}

async function repinArtifact(parent, root) {
  const manifestBytes = await readFile(path.join(root, 'manifest.json'))
  const receiptPath = path.join(root, 'verification/receipt.json')
  const receipt = JSON.parse(await readFile(receiptPath, 'utf8'))
  receipt.manifestSha256 = sha(manifestBytes)
  try {
    const manifest = JSON.parse(manifestBytes)
    receipt.totals = {
      files: manifest.files.length,
      pages: manifest.pages.length,
      records: manifest.recordCount,
      bytes: manifest.files.reduce((sum, file) => sum + file.byteCount, 0),
    }
  } catch { /* malformed-manifest tests keep the existing derived totals */ }
  await writeFile(receiptPath, json(receipt))
  const receiptBytes = await readFile(receiptPath)
  await mutateJson(path.join(parent, 'candidate-v1.json'), candidate => {
    candidate.manifestSha256 = sha(manifestBytes)
    candidate.verifierReceiptSha256 = sha(receiptBytes)
    candidate.files.find(file => file.path === 'manifest.json').sha256 = sha(manifestBytes)
    candidate.files.find(file => file.path === 'verification/receipt.json').sha256 = sha(receiptBytes)
  })
}

async function repinPublicFile(parent, root, relative, { serviceSchema = false } = {}) {
  const bytes = await readFile(path.join(root, relative))
  await mutateJson(path.join(root, 'manifest.json'), manifest => {
    const descriptor = manifest.files.find(file => file.path === relative)
    descriptor.sha256 = sha(bytes)
    descriptor.byteCount = bytes.length
    if (serviceSchema) manifest.schemaSha256 = sha(bytes)
  })
  await mutateJson(path.join(parent, 'candidate-v1.json'), candidate => {
    candidate.files.find(file => file.path === relative).sha256 = sha(bytes)
  })
  await repinArtifact(parent, root)
}

test('verifies an exact immutable artifact and returns its deterministic receipt without writing', async () => withFixture(async ({ root, receipt }) => {
  const before = await snapshot(root)
  const { verifyDataAtlasArtifact } = await loadVerifier()
  assert.deepEqual(await verifyDataAtlasArtifact(root), receipt)
  assert.deepEqual(await snapshot(root), before)
}))

async function snapshot(root) {
  const result = []
  async function walk(relative = '') {
    for (const entry of (await readdir(path.join(root, relative), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      const child = relative ? `${relative}/${entry.name}` : entry.name
      if (entry.isDirectory()) await walk(child)
      else result.push([child, sha(await readFile(path.join(root, child)))])
    }
  }
  await walk(); return result
}

for (const [name, mutate, pattern] of [
  ['missing file', ({ root }) => rm(path.join(root, 'pages/a.html')), /inventory|missing/],
  ['extra file', ({ root }) => put(root, 'extra.json', '{}'), /inventory|undeclared/],
  ['file hash', ({ root }) => writeFile(path.join(root, 'pages/a.html'), 'changed'), /hash|byte/],
  ['file byte count', async ({ root, parent }) => { await mutateJson(path.join(root, 'manifest.json'), m => { m.files.find(f => f.path === 'pages/a.html').byteCount++ }); await repinArtifact(parent, root) }, /byte count/],
  ['declared record count', async ({ root, parent }) => { await mutateJson(path.join(root, 'manifest.json'), m => { m.files.find(f => f.path === 'shards/a.json').recordCount = 0 }); await repinArtifact(parent, root) }, /record count/],
  ['schema hash', async ({ root, parent }) => { await mutateJson(path.join(root, 'manifest.json'), m => { m.schemaSha256 = 'c'.repeat(64) }); await repinArtifact(parent, root) }, /schema digest/],
  ['page record hash', async ({ root, parent }) => { await mutateJson(path.join(root, 'manifest.json'), m => { m.pages[0].recordSha256 = 'c'.repeat(64) }); await repinArtifact(parent, root) }, /page record/],
  ['page html hash', async ({ root, parent }) => { await mutateJson(path.join(root, 'manifest.json'), m => { m.pages[0].htmlSha256 = 'c'.repeat(64) }); await repinArtifact(parent, root) }, /page record|HTML/],
  ['unknown manifest major', async ({ root, parent }) => { await mutateJson(path.join(root, 'manifest.json'), m => { m.schemaVersion = 'manifest-v2' }); await repinArtifact(parent, root) }, /manifest.*schema v1/],
  ['source decision pin', ({ parent }) => writeFile(path.join(parent, 'source-decision-set.json'), '{}'), /source decision/],
  ['candidate pin', ({ parent }) => mutateJson(path.join(parent, 'candidate-v1.json'), c => { c.sourceDecisionSetSha256 = 'c'.repeat(64) }), /source decision/],
]) test(`rejects ${name}`, async () => withFixture(async fixture => {
  await mutate(fixture)
  const { verifyDataAtlasArtifact } = await loadVerifier()
  await assert.rejects(verifyDataAtlasArtifact(fixture.root), pattern)
}))

test('rejects a substituted service schema even when every mutable digest is repinned', async () => withFixture(async fixture => {
  await writeFile(path.join(fixture.root, 'schemas/certification-v1.schema.json'), '{}\n')
  await repinPublicFile(fixture.parent, fixture.root, 'schemas/certification-v1.schema.json', { serviceSchema: true })
  const { verifyDataAtlasArtifact } = await loadVerifier()
  await assert.rejects(verifyDataAtlasArtifact(fixture.root), /checked service schema/)
}))

test('rejects a search index record bound to the wrong declared shard', async () => withFixture(async fixture => {
  await mutateJson(path.join(fixture.root, 'search-index.json'), index => { index.records[0].shard = 'shards/z.json' })
  await repinPublicFile(fixture.parent, fixture.root, 'search-index.json')
  const { verifyDataAtlasArtifact } = await loadVerifier()
  await assert.rejects(verifyDataAtlasArtifact(fixture.root), /search index.*shard|record.*shard/)
}))

test('rejects symlinks, special files, noncanonical roots and traversal declarations', { skip: process.platform === 'win32' }, async () => {
  await withFixture(async fixture => {
    await rm(path.join(fixture.root, 'pages/a.html'))
    await symlink(path.join(fixture.parent, 'source-decision-set.json'), path.join(fixture.root, 'pages/a.html'))
    const { verifyDataAtlasArtifact } = await loadVerifier()
    await assert.rejects(verifyDataAtlasArtifact(fixture.root), /symbolic link/)
  })
  await withFixture(async fixture => {
    const fifo = path.join(fixture.root, 'special.fifo')
    assert.equal(spawnSync('mkfifo', [fifo]).status, 0)
    const { verifyDataAtlasArtifact } = await loadVerifier()
    await assert.rejects(verifyDataAtlasArtifact(fixture.root), /special|regular file/)
  })
  const { verifyDataAtlasArtifact } = await loadVerifier()
  await assert.rejects(verifyDataAtlasArtifact('../relative'), /absolute|canonical/)
  await withFixture(async fixture => {
    const raw = await readFile(path.join(fixture.root, 'manifest.json'), 'utf8')
    await writeFile(path.join(fixture.root, 'manifest.json'), raw.replace('"pages/a.html"', '"../a.html"'))
    await repinArtifact(fixture.parent, fixture.root)
    await assert.rejects(verifyDataAtlasArtifact(fixture.root), /manifest|path/)
  })
})

test('rejects duplicate-key and unknown-major JSON without echoing content or private paths', async () => withFixture(async fixture => {
  const { verifyDataAtlasArtifact } = await loadVerifier()
  await writeFile(path.join(fixture.root, 'manifest.json'), '{"schemaVersion":"manifest-v1","schemaVersion":"manifest-v2","secret":"DO_NOT_ECHO"}')
  await repinArtifact(fixture.parent, fixture.root)
  await assert.rejects(verifyDataAtlasArtifact(fixture.root), error => {
    assert.match(error.message, /duplicate JSON key/)
    assert.doesNotMatch(error.message, /DO_NOT_ECHO/)
    assert.doesNotMatch(error.message, new RegExp(fixture.parent.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    return true
  })
}))

test('CLI emits only the verified JSON receipt on stdout and sanitized failure on stderr', async () => withFixture(async ({ root, receipt }) => {
  const success = spawnSync(process.execPath, ['scripts/verify-data-atlas-artifacts.mjs', root], { cwd: path.resolve(here, '..'), encoding: 'utf8' })
  assert.equal(success.status, 0, success.stderr)
  assert.deepEqual(JSON.parse(success.stdout), receipt)
  const failure = spawnSync(process.execPath, ['scripts/verify-data-atlas-artifacts.mjs', `${root}/missing`], { cwd: path.resolve(here, '..'), encoding: 'utf8' })
  assert.equal(failure.status, 1)
  assert.match(failure.stderr, /^Data Atlas artifact verification failed: /)
  assert.doesNotMatch(failure.stderr, new RegExp(root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
}))
