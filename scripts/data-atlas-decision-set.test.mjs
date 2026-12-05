#!/usr/bin/env node

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

const cli = path.join(import.meta.dirname, 'data-atlas-decision-set.mjs')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const now = '2026-12-05T01:02:03.000Z'
const decision = sourceId => ({
  schemaVersion: 'source-review-decision-v1', sourceId,
  requestSha256: 'a'.repeat(64), snapshotSha256: 'b'.repeat(64), reviewerActor: 'synthetic-reviewer',
  decidedAt: '2026-12-05T00:00:00Z', reviewRuleVersion: 'synthetic-v1', status: 'approved',
  permissions: { storeRaw: false, quote: false, summarize: true, normalize: true, derive: false, redistribute: true },
  terms: { url: 'https://synthetic.example.com/terms', observedAt: '2026-12-04T00:00:00Z', bodySha256: 'c'.repeat(64) },
  attribution: 'Synthetic test fixture only', notes: null,
})
const bytes = value => Buffer.from(`${JSON.stringify(value)}\n`)

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'atlas-decisions-'))
  const decisions = path.join(root, 'decisions')
  const out = path.join(root, 'out')
  await mkdir(decisions, { mode: 0o700 }); await mkdir(out, { mode: 0o700 })
  const entries = []
  for (const id of ['source-b', 'source-a']) {
    const content = bytes(decision(id)); const file = path.join(decisions, `${id}.json`)
    await writeFile(file, content, { mode: 0o600 }); entries.push({ id, file, pin: sha(content) })
  }
  return { root, decisions, out, entries }
}
function run(f, args = [], env = {}) {
  const entries = f.entries.flatMap(entry => ['--entry', `${entry.id}=${entry.file}:${entry.pin}`])
  return spawnSync(process.execPath, [cli, '--service', 'certifications', ...entries, '--output', path.join(f.out, 'set.json'), ...args], {
    encoding: 'utf8', env: { ...process.env, DATA_ATLAS_NOW: now, ...env },
  })
}
async function withFixture(fn) { const f = await fixture(); try { await fn(f) } finally { await rm(f.root, { recursive: true, force: true }) } }

await test('writes a sorted pin-only canonical decision set without replacing output', async () => withFixture(async f => {
  const result = run(f)
  assert.equal(result.status, 0, result.stderr)
  const raw = await readFile(path.join(f.out, 'set.json'), 'utf8')
  const value = JSON.parse(raw)
  assert.equal(raw.endsWith('\n'), true)
  assert.equal(value.generatedAt, now)
  assert.deepEqual(value.entries.map(entry => entry.sourceId), ['source-a', 'source-b'])
  assert.deepEqual(Object.keys(value.entries[0]), ['decisionPath', 'decisionSha256', 'sourceId'])
  assert.equal(value.entries[0].decisionPath, f.entries[1].file)
  const second = run(f)
  assert.notEqual(second.status, 0)
  assert.equal(await readFile(path.join(f.out, 'set.json'), 'utf8'), raw)
}))

await test('validates generatedAt with the production RFC3339 contract before writing', async () => withFixture(async f => {
  for (const value of ['0', '2026-02-30T00:00:00Z', '2026-12-05T01:02:03+24:00']) {
    const result = run(f, [], { DATA_ATLAS_NOW: value })
    assert.notEqual(result.status, 0, value)
    await assert.rejects(readFile(path.join(f.out, 'set.json')), { code: 'ENOENT' })
  }
  for (const value of ['0000-01-01T00:00:00Z', '9999-12-31T23:59:59.999Z', '2026-12-05T01:02:03+09:00']) {
    const output = path.join(f.out, 'set.json')
    const result = run(f, [], { DATA_ATLAS_NOW: value })
    assert.equal(result.status, 0, `${value}: ${result.stderr}`)
    assert.equal(JSON.parse(await readFile(output, 'utf8')).generatedAt, value)
    await rm(output)
  }
}))

for (const [name, mutate] of [
  ['pin mismatch', async f => { f.entries[0].pin = 'd'.repeat(64) }],
  ['source mismatch', async f => { f.entries[0].id = 'other-source' }],
  ['unapproved decision', async f => { const value = decision('source-b'); value.status = 'blocked'; const content = bytes(value); await writeFile(f.entries[0].file, content); f.entries[0].pin = sha(content) }],
  ['duplicate source', async f => { f.entries[0].id = f.entries[1].id }],
  ['symlink decision', async f => { const target = f.entries[0].file; const real = `${target}.real`; await writeFile(real, await readFile(target)); await rm(target); await symlink(real, target) }],
]) await test(`rejects ${name} with a fixed diagnostic and no output`, async () => withFixture(async f => {
  await mutate(f)
  const result = run(f)
  assert.notEqual(result.status, 0)
  assert.equal(result.stderr, 'data-atlas-decision-set: operation-failed\n')
  assert.equal(result.stderr.includes(f.root), false)
  await assert.rejects(readFile(path.join(f.out, 'set.json')), { code: 'ENOENT' })
}))

await test('rejects relative decision and output paths before writing', async () => withFixture(async f => {
  const entry = f.entries[0]
  for (const argv of [
    ['--service','certifications','--entry',`${entry.id}=relative.json:${entry.pin}`,'--output',path.join(f.out,'set.json')],
    ['--service','certifications','--entry',`${entry.id}=${entry.file}:${entry.pin}`,'--output','relative.json'],
  ]) {
    const result = spawnSync(process.execPath, [cli, ...argv], { encoding: 'utf8' })
    assert.notEqual(result.status, 0); assert.equal(result.stderr, 'data-atlas-decision-set: operation-failed\n')
  }
}))
