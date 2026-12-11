#!/usr/bin/env node

import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  LOW_END_MOBILE_PROFILE,
  PERFORMANCE_BUDGETS,
  evaluateBrowserSamples,
  scanDataAtlasSecrets,
  siteSnapshotForRelease,
  verifyDataAtlasActivePages,
  verifyDataAtlasPerformance as verifyDataAtlasPerformanceProduction,
  verifyDataAtlasPerformanceSemantics,
  verifyDataAtlasPrivacy,
} from './verify-data-atlas-performance.mjs'

const browserSamples = async () => ({ initialInteractionMs: 1200, searchLatencyMs: 120, peakHeapBytes: 8 * 1024 * 1024, sampledPeakHeapBytes: 8 * 1024 * 1024, heapSampleIntervalMs: 10, artifactRequestPaths: ['data-artifacts/certifications/v1/index.json'] })
const verifyDataAtlasPerformance = (...args) => args.length === 1
  ? verifyDataAtlasPerformanceSemantics(args[0], browserSamples)
  : verifyDataAtlasPerformanceProduction(...args)

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'atlas-performance-'))
  const version = path.join(root, 'data-artifacts/certifications/v1')
  await mkdir(path.join(root, 'data'), { recursive: true })
  await mkdir(path.join(root, 'assets'), { recursive: true })
  await mkdir(version, { recursive: true })
  await writeFile(path.join(root, 'data/index.html'), '<!doctype html><script type="module" src="/assets/data-hub.js"></script>')
  await writeFile(path.join(root, 'assets/data-hub.js'), 'export const atlas = true\n')
  await writeFile(path.join(version, 'index.json'), JSON.stringify({ records: [{ id: 'a', shard: 'shard.json' }] }))
  await writeFile(path.join(version, 'shard.json'), JSON.stringify({ records: [{ id: 'a', label: 'A' }] }))
  await writeFile(path.join(version, 'detail.json'), JSON.stringify({ id: 'a', value: 1 }))
  await writeFile(path.join(version, 'manifest.json'), JSON.stringify({
    service: 'certifications', datasetVersion: 'v1', pages: [], files: [
      { path: 'index.json', schemaVersion: 'search-index-v1' },
      { path: 'shard.json', schemaVersion: 'shard-v1' },
      { path: 'detail.json', schemaVersion: 'certification-v1' },
    ],
  }))
  await writeFile(path.join(root, 'data-artifacts/certifications/active.json'), JSON.stringify({
    service: 'certifications', current: { datasetVersion: 'v1', manifestUrl: '/data-artifacts/certifications/v1/manifest.json', manifestSha256: '0'.repeat(64) }, previous: null,
  }))
  return { root, version, close: () => rm(root, { recursive: true, force: true }) }
}

test('measures fixed gzip, heap, and latency budgets from one final site root', async () => {
  const state = await fixture()
  try {
    const result = await verifyDataAtlasPerformance(state.root)
    assert.equal(result.services, 1)
    assert.equal(result.versions, 1)
    assert.equal(result.status, 'passed')
    assert.match(result.siteSha256, /^[a-f0-9]{64}$/)
    assert.ok(result.fileCount >= 7)
    assert.equal(result.budgets.searchIndexGzipBytes, 300 * 1024)
    assert.equal(result.budgets.resultShardGzipBytes, 200 * 1024)
    assert.equal(result.budgets.detailRecordGzipBytes, 150 * 1024)
    assert.equal(result.budgets.hubJavaScriptGzipBytes, 100 * 1024)
    assert.equal(result.budgets.peakHeapBytes, 128 * 1024 * 1024)
    assert.equal(result.budgets.searchLatencyMs, 500)
    assert.equal(result.budgets.initialInteractionMs, 3000)
    assert.equal(result.browser.profile.name, 'data-atlas-low-end-mobile-4g-v1')
    assert.equal(result.browser.samples.searchLatencyMs, 120)
  } finally { await state.close() }
})

test('site inventory digest is deterministic for distinct Unicode filenames', async () => {
  const left = await fixture()
  const right = await fixture()
  try {
    await writeFile(path.join(left.root, 'é.txt'), 'composed')
    await writeFile(path.join(left.root, 'é.txt'), 'decomposed')
    await writeFile(path.join(right.root, 'é.txt'), 'decomposed')
    await writeFile(path.join(right.root, 'é.txt'), 'composed')
    const [leftResult, rightResult] = await Promise.all([
      verifyDataAtlasPerformance(left.root),
      verifyDataAtlasPerformance(right.root),
    ])
    assert.equal(leftResult.siteSha256, rightResult.siteSha256)
  } finally {
    await left.close()
    await right.close()
  }
})

test('site inventory binds every empty descendant directory and its exact UTF-8 type record', async () => {
  const state = await fixture()
  try {
    const before = await siteSnapshotForRelease(state.root)
    await mkdir(path.join(state.root, 'empty/child'), { recursive: true })
    const after = await siteSnapshotForRelease(state.root)
    assert.notEqual(after.siteSha256, before.siteSha256)
    assert.equal(after.fileCount, before.fileCount)
    assert.equal(after.directoryCount, before.directoryCount + 2)
  } finally { await state.close() }
})

test('changing an unrelated repository-style _site cannot affect the selected external artifact', async () => {
  const selected = await fixture()
  const unrelated = await mkdtemp(path.join(os.tmpdir(), 'unrelated-_site-'))
  try {
    const before = await siteSnapshotForRelease(selected.root)
    await writeFile(path.join(unrelated, 'stale.html'), 'stale repository artifact')
    const after = await siteSnapshotForRelease(selected.root)
    assert.deepEqual(after, before)
  } finally { await selected.close(); await rm(unrelated, { recursive: true, force: true }) }
})

test('bounded browser samples enforce the documented low-end mobile budgets', () => {
  const samples = { initialInteractionMs: 2999, searchLatencyMs: 499, peakHeapBytes: 128 * 1024 * 1024, sampledPeakHeapBytes: 128 * 1024 * 1024, heapSampleIntervalMs: 10, artifactRequestPaths: ['data-artifacts/certifications/v1/index.json'] }
  assert.deepEqual(evaluateBrowserSamples(samples), { profile: LOW_END_MOBILE_PROFILE, samples })
  for (const [field, value] of [
    ['initialInteractionMs', 3000.01],
    ['searchLatencyMs', 500.01],
    ['peakHeapBytes', 128 * 1024 * 1024 + 1],
  ]) assert.throws(() => evaluateBrowserSamples({ ...samples, [field]: value }), /budget exceeded/i)
})

test('fails closed when files are added during verification', async () => {
  const state = await fixture()
  let sequence = 0
  const mutations = setInterval(() => {
    void writeFile(path.join(state.root, `mutation-${sequence++}.txt`), 'changed').catch(() => {})
  }, 1)
  try {
    await assert.rejects(verifyDataAtlasPerformance(state.root), /site artifact changed during verification/i)
  } finally {
    clearInterval(mutations)
    await state.close()
  }
})

test('fails closed on gzip overflow, unsafe entries, aliases, and caller threshold bypass', async () => {
  const state = await fixture()
  try {
    await writeFile(path.join(state.version, 'index.json'), randomBytes(PERFORMANCE_BUDGETS.searchIndexGzipBytes + 4096))
    await assert.rejects(verifyDataAtlasPerformance(state.root), /search index gzip budget exceeded/i)
    await assert.rejects(verifyDataAtlasPerformance(state.root, { searchIndexGzipBytes: Infinity }), /caller options are forbidden/i)
    await symlink(path.join(state.root, 'assets/data-hub.js'), path.join(state.root, 'assets/alias.js'))
    await assert.rejects(verifyDataAtlasPerformance(state.root), /unsafe site artifact/i)
  } finally { await state.close() }
})

test('fails closed on hub traversal outside the selected site root', async () => {
  const state = await fixture()
  try {
    await writeFile(path.join(path.dirname(state.root), 'outside.js'), 'export const outside = true\n')
    await writeFile(path.join(state.root, 'data/index.html'), '<script src="/../../outside.js"></script>')
    await assert.rejects(verifyDataAtlasPerformance(state.root), /hub script.*unsafe/i)
  } finally {
    await rm(path.join(path.dirname(state.root), 'outside.js'), { force: true })
    await state.close()
  }
})

test('hub JavaScript budget includes relative entries and their static import graph', async () => {
  const state = await fixture()
  try {
    const oversized = `export default ${JSON.stringify(randomBytes(PERFORMANCE_BUDGETS.hubJavaScriptGzipBytes + 4096).toString('base64'))}\n`
    await writeFile(path.join(state.root, 'data/index.html'), '<script type="module" src="../assets/data-hub.js"></script>')
    await writeFile(path.join(state.root, 'assets/data-hub.js'), "import './chunk.js'\n")
    await writeFile(path.join(state.root, 'assets/chunk.js'), oversized)
    await assert.rejects(verifyDataAtlasPerformance(state.root), /hub JavaScript gzip budget exceeded/i)
    await writeFile(path.join(state.root, 'data/index.html'), '<script type=module src=/assets/data-hub.js></script>')
    await assert.rejects(verifyDataAtlasPerformance(state.root), /hub script.*unsafe/i)
  } finally { await state.close() }
})

test('privacy and secret scans are bounded, read-only, and disclose no raw path', async () => {
  const state = await fixture()
  try {
    const before = await verifyDataAtlasPerformance(state.root)
    assert.equal((await verifyDataAtlasPrivacy(state.root)).status, 'passed')
    assert.equal((await scanDataAtlasSecrets(state.root)).status, 'passed')
    await writeFile(path.join(state.root, 'assets/query.js'), 'export const query = location.search\n')
    await writeFile(path.join(state.root, 'assets/transport.js'), 'navigator.sendBeacon("https://analytics.example/collect", "x")\n')
    await writeFile(path.join(state.root, 'assets/data-hub.js'), "import './query.js'; import './transport.js'\n")
    await assert.rejects(verifyDataAtlasPrivacy(state.root), /privacy verification failed/i)
    await rm(path.join(state.root, 'assets/query.js'))
    await rm(path.join(state.root, 'assets/transport.js'))
    await writeFile(path.join(state.root, 'assets/data-hub.js'), "fetch('https://analytics.example/collect?q=' + location.search)\n")
    await assert.rejects(verifyDataAtlasPrivacy(state.root), error => {
      assert.match(error.message, /privacy verification failed/i)
      assert.equal(error.message.includes(state.root), false)
      return true
    })
    await writeFile(path.join(state.root, 'assets/data-hub.js'), 'export const atlas = true\n')
    await writeFile(path.join(state.root, 'assets/classic.js'), "const endpoint = 'https://analytics.example/collect'; fetch(endpoint + location.search)\n")
    await writeFile(path.join(state.root, 'data/index.html'), '<script src="/assets/classic.js"></script>')
    await assert.rejects(verifyDataAtlasPrivacy(state.root), /privacy verification failed/i)
    await writeFile(path.join(state.root, 'data/index.html'), '<script type="module" src="/assets/data-hub.js"></script>')
    await writeFile(path.join(state.root, 'assets/data-hub.js'), "const pixel = new Image(); pixel.src = 'https://analytics.example/collect?' + location.search\n")
    await assert.rejects(verifyDataAtlasPrivacy(state.root), /privacy verification failed/i)
    await writeFile(path.join(state.root, 'assets/data-hub.js'), "const endpoint = 'https:' + '//analytics.example/collect'; fetch(endpoint + location.search)\n")
    await assert.rejects(verifyDataAtlasPrivacy(state.root), /privacy verification failed/i)
    await writeFile(path.join(state.root, 'assets/data-hub.js'), 'SUPABASE_SERVICE_ROLE_KEY=real-looking-secret-value\n')
    await assert.rejects(scanDataAtlasSecrets(state.root), error => {
      assert.match(error.message, /secret scan failed/i)
      assert.equal(error.message.includes(state.root), false)
      return true
    })
    await writeFile(path.join(state.root, 'assets/data-hub.js'), 'export const atlas = true\n')
    const extensionless = path.join(state.root, 'extensionless')
    await writeFile(extensionless, Buffer.concat([
      Buffer.from([0xff]), Buffer.from('sb_secret_public_leak_12345678'),
    ]))
    await assert.rejects(scanDataAtlasSecrets(state.root), /secret scan failed/i)
    await rm(extensionless)
    await writeFile(path.join(state.root, 'quoted.json'), JSON.stringify({ SUPABASE_SERVICE_ROLE_KEY: 'real-looking-secret-value' }))
    await assert.rejects(scanDataAtlasSecrets(state.root), /secret scan failed/i)
    await rm(path.join(state.root, 'quoted.json'))
    await writeFile(path.join(state.root, 'utf16.bin'), Buffer.concat([
      Buffer.from('NTS_SERVICE_KEY=real-looking-secret-value', 'utf16le'),
      Buffer.from([0xff]),
    ]))
    await assert.rejects(scanDataAtlasSecrets(state.root), /secret scan failed/i)
    assert.equal(before.status, 'passed')
  } finally { await state.close() }
})

test('active pages must be exact bytes from the selected immutable version', async () => {
  const state = await fixture()
  try {
    const pagePath = 'pages/certifications/a/index.html'
    const pageBytes = Buffer.from('<!doctype html><h1>A</h1>')
    await mkdir(path.join(state.version, 'pages/certifications/a'), { recursive: true })
    await mkdir(path.join(state.root, 'data/certifications/a'), { recursive: true })
    await writeFile(path.join(state.version, pagePath), pageBytes)
    await writeFile(path.join(state.root, 'data/certifications/a/index.html'), pageBytes)
    const manifestPath = path.join(state.version, 'manifest.json')
    const { readFile } = await import('node:fs/promises')
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    manifest.pages = [{ path: pagePath }]
    manifest.files.push({ path: pagePath, schemaVersion: 'page-html-v1' })
    await writeFile(manifestPath, JSON.stringify(manifest))
    assert.deepEqual(await verifyDataAtlasActivePages(state.root), { status: 'passed', services: [{ service: 'certifications', datasetVersion: 'v1', pages: 1 }], pages: 1 })
    await writeFile(path.join(state.root, 'data/certifications/a/index.html'), '<h1>stale</h1>')
    await assert.rejects(verifyDataAtlasActivePages(state.root), /active page bytes/i)
    manifest.pages = [{ path: 'pages/certifications/a?/index.html' }]
    await writeFile(manifestPath, JSON.stringify(manifest))
    await assert.rejects(verifyDataAtlasActivePages(state.root), /page inventory is invalid/i)
  } finally { await state.close() }
})

test('real Chromium performance integration is available behind an explicit environment gate', { skip: !process.env.DATA_ATLAS_REAL_BROWSER_SITE }, async () => {
  const result = await verifyDataAtlasPerformanceProduction(path.resolve(process.env.DATA_ATLAS_REAL_BROWSER_SITE))
  assert.equal(result.status, 'passed')
})

test('browser receipt requires bounded continuous heap samples and selected artifact requests', () => {
  const samples = { initialInteractionMs: 1, searchLatencyMs: 1, peakHeapBytes: 100, sampledPeakHeapBytes: 100, heapSampleIntervalMs: 10, artifactRequestPaths: ['data-artifacts/certifications/v1/index.json'] }
  assert.deepEqual(evaluateBrowserSamples(samples).samples, samples)
  assert.throws(() => evaluateBrowserSamples({ ...samples, heapSampleIntervalMs: 11 }), /invalid/i)
  assert.throws(() => evaluateBrowserSamples({ ...samples, sampledPeakHeapBytes: PERFORMANCE_BUDGETS.peakHeapBytes + 1 }), /budget exceeded/i)
  assert.throws(() => evaluateBrowserSamples({ ...samples, artifactRequestPaths: ['https://example.com/index.json'] }), /invalid/i)
  assert.throws(() => evaluateBrowserSamples({ ...samples, artifactRequestPaths: [] }), /invalid/i)
})

test('request routing rejects every off-origin URL and counts actual selected artifact requests', async () => {
  const { createRequestAudit } = await import('./data-atlas-browser-performance.mjs')
  const audit = createRequestAudit('http://127.0.0.1:1234', 's', { indexPath: 'data-artifacts/certifications/v1/index.json', allowedPaths: ['data-artifacts/certifications/v1/index.json'] })
  audit.start()
  audit.observe({ sessionId: 's', method: 'Network.requestWillBeSent', params: { request: { url: 'http://127.0.0.1:1234/data-artifacts/certifications/v1/index.json' }, type: 'Fetch' } })
  assert.deepEqual(audit.finish(), ['data-artifacts/certifications/v1/index.json'])
  audit.observe({ sessionId: 's', method: 'Network.requestWillBeSent', params: { request: { url: 'https://example.com/pixel' }, type: 'Image' } })
  assert.throws(() => audit.finish(), /external/i)
})

test('request routing rejects every unlisted same-origin artifact request regardless of request type', async () => {
  const { createRequestAudit } = await import('./data-atlas-browser-performance.mjs')
  const origin = 'http://127.0.0.1:1234'
  const allowed = 'data-artifacts/certifications/v1/index.json'
  const audit = createRequestAudit(origin, 's', { indexPath: allowed, allowedPaths: [allowed] })
  audit.start()
  for (const [relative, type] of [[allowed, 'Fetch'], ['data-artifacts/certifications/v1/unlisted-a.json', 'Document'], ['data-artifacts/certifications/v1/unlisted-b.json', 'XHR'], ['data-artifacts/certifications/v1/unlisted-c.json', 'Image']]) {
    audit.observe({ sessionId: 's', method: 'Network.requestWillBeSent', params: { request: { url: `${origin}/${relative}` }, type } })
  }
  assert.throws(() => audit.finish(), /unlisted.*artifact|routing contract/i)
})

test('worker requests are audited across attached sessions and enforce exact origin and the two-read cap', async () => {
  const { createRequestAudit } = await import('./data-atlas-browser-performance.mjs')
  const origin = 'http://127.0.0.1:1234'
  const allowed = 'data-artifacts/certifications/v1/index.json'
  for (const scenario of ['off-origin', 'over-cap']) {
    const audit = createRequestAudit(origin, 'page-session', { indexPath: allowed, allowedPaths: [allowed] })
    audit.attachSession('worker-session')
    audit.start()
    const observations = scenario === 'off-origin'
      ? [['page-session', `${origin}/${allowed}`], ['worker-session', 'https://example.com/worker.json']]
      : [['page-session', `${origin}/${allowed}`], ['worker-session', `${origin}/${allowed}`], ['worker-session', `${origin}/${allowed}`]]
    for (const [sessionId, url] of observations) audit.observe({ sessionId, method: 'Network.requestWillBeSent', params: { request: { url }, type: 'Fetch' } })
    assert.throws(() => audit.finish(), scenario === 'off-origin' ? /external/i : /routing contract/i)
  }
})

test('network activity from an unknown attached target fails closed', async () => {
  const { createRequestAudit } = await import('./data-atlas-browser-performance.mjs')
  const audit = createRequestAudit('http://127.0.0.1:1234', 'page-session', { indexPath: 'data-artifacts/certifications/v1/index.json', allowedPaths: ['data-artifacts/certifications/v1/index.json'] })
  audit.start()
  audit.observe({ sessionId: 'unknown-session', method: 'Network.requestWillBeSent', params: { request: { url: 'http://127.0.0.1:1234/data-artifacts/certifications/v1/index.json' }, type: 'Fetch' } })
  assert.throws(() => audit.finish(), /unknown.*session|target/i)
})

test('static routing rejects browser paths outside the selected manifest', async () => {
  const state = await fixture()
  try {
    await assert.rejects(verifyDataAtlasPerformanceSemantics(state.root, async () => ({ ...await browserSamples(), artifactRequestPaths: ['data-artifacts/certifications/v1/other.json'] })), /routing contract/i)
  } finally { await state.close() }
})
