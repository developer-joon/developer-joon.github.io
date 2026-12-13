#!/usr/bin/env node

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import * as seoVerifier from './verify-data-atlas-seo.mjs'
import {
  QUERY_ROBOTS_SCRIPT,
  classifyIndexablePolicyOnly,
  verifyDataAtlasSeo,
  verifyDataAtlasSitemap,
  verifyDetailDocument,
  verifyExactDetailInventory,
} from './verify-data-atlas-seo.mjs'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const canonical = 'https://www.breadlab.ai/data/certifications/alpha/'
const source = {
  sourceId: 'official-source', service: 'certifications', status: 'approved', provider: 'Official Agency',
  officialDatasetId: 'official-certifications', canonicalDocumentUrl: 'https://official.go.kr/data',
  license: { attribution: 'Official Agency data' },
  reviewSeal: { permissions: { normalize: true, redistribute: true } },
}
const manifest = {
  service: 'certifications', datasetVersion: 'test-v1', releaseState: 'available', freshnessState: 'fresh',
  sourceObservedAt: '2026-12-01T00:00:00Z', sources: ['official-source'],
  scopeText: 'Test fixture scope: national certification fee only.', exclusions: ['No eligibility advice'],
}
const record = {
  id: 'test-record-alpha', recordState: 'in_scope', sourceRefs: ['official-source'],
  sourceObservedAt: '2026-12-01T00:00:00Z', name: 'Synthetic test certification',
  fees: [{ stage: 'written', amount: { status: 'reported_value', value: 12500, unit: 'KRW', sourceRefs: ['official-source'] } }],
}

function escape(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')
}
function html({ robots = 'index,follow', canonicalUrl = canonical, h1 = 'Synthetic test certification', core = '12500 KRW', observed = record.sourceObservedAt, sourceUrl = source.canonicalDocumentUrl, attribution = source.license.attribution, scope = `${manifest.scopeText} No eligibility advice`, script = QUERY_ROBOTS_SCRIPT } = {}) {
  return Buffer.from(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Test detail</title><link rel="canonical" href="${escape(canonicalUrl)}"><meta name="robots" content="${robots}"><script data-data-atlas-robots-policy>${script}</script></head><body><main><h1>${escape(h1)}</h1><p data-atlas-core-value="12500" data-unit="KRW">${escape(core)}</p><time data-atlas-observed-at="${escape(observed)}">${escape(observed)}</time><p data-atlas-source="official-source"><a href="${escape(sourceUrl)}">${escape(attribution)}</a></p><p data-atlas-scope>${escape(scope)}</p></main></body></html>`)
}
function input(overrides = {}) {
  const htmlBytes = overrides.htmlBytes ?? html()
  return {
    htmlBytes, route: '/data/certifications/alpha/', canonical, service: 'certifications', manifest, record,
    page: { path: 'pages/certifications/alpha/index.html', datasetVersion: 'test-v1', recordId: record.id, recordSha256: 'a'.repeat(64), htmlSha256: sha(htmlBytes) },
    descriptor: { path: 'pages/certifications/alpha/index.html', sha256: sha(htmlBytes), byteCount: htmlBytes.length, schemaVersion: 'page-html-v1' },
    sources: new Map([[source.sourceId, source]]), indexable: true, verifiedRecordSha256: 'a'.repeat(64),
    ...overrides,
  }
}
function verifiedInput(htmlBytes) {
  return input({
    htmlBytes,
    page: { ...input().page, htmlSha256: sha(htmlBytes) },
    descriptor: { ...input().descriptor, sha256: sha(htmlBytes), byteCount: htmlBytes.length },
  })
}

const policySources = value => new Map([[value.sourceId, structuredClone(value)]])

test('browser robots policy preserves anchors and noindexes query or private/auth state without navigation', () => {
  const execute = ({ pathname = '/data/certifications/T100/', search = '', hash = '' }) => {
    const meta = { content: 'index,follow' }
    const location = { pathname, search, hash }
    const document = { querySelector: () => meta, createElement: () => ({}), head: { append: () => assert.fail('existing robots meta must be reused') } }
    runInNewContext(QUERY_ROBOTS_SCRIPT, { location, document })
    return { content: meta.content, location }
  }
  assert.equal(execute({ hash: '#fees' }).content, 'index,follow')
  for (const state of [{ search: '?page=2' }, { pathname: '/data/Private/item/' }, { hash: '#AUTH=callback' }]) {
    const before = structuredClone(state), result = execute(state)
    assert.equal(result.content, 'noindex,nofollow')
    assert.deepEqual(state, before)
  }
})
const validPolicy = () => classifyIndexablePolicyOnly({ manifest, record, sources: policySources(source) })

test('classifies only active, fresh, in-scope, independently redistributable records with actual values', () => {
  assert.equal(validPolicy(), true)
  for (const mutate of [
    value => { value.manifest.releaseState = 'unavailable' },
    value => { value.manifest.freshnessState = 'expired' },
    value => { value.record.recordState = 'not_collected' },
    value => { value.record.fees = [] },
    value => { value.source.status = 'blocked' },
    value => { value.source.reviewSeal.permissions.redistribute = false },
    value => { value.source.reviewSeal.permissions.normalize = false },
  ]) {
    const value = { manifest: structuredClone(manifest), record: structuredClone(record), source: structuredClone(source) }
    mutate(value)
    assert.equal(classifyIndexablePolicyOnly({ manifest: value.manifest, record: value.record, sources: policySources(value.source) }), false)
  }
})

test('production policy refuses synthetic, support-program, and medical-cost indexing', () => {
  const synthetic = structuredClone(source); synthetic.provider = 'Synthetic test agency'
  assert.equal(classifyIndexablePolicyOnly({ manifest, record, sources: policySources(synthetic) }), false)
  for (const service of ['support-programs', 'medical-costs']) {
    assert.equal(classifyIndexablePolicyOnly({ manifest: { ...manifest, service }, record, sources: policySources({ ...source, service }) }), false)
  }
})

test('accepts an exact indexable detail document bound to its receipt and manifest', () => {
  assert.doesNotThrow(() => verifyDetailDocument(input()))
})

for (const [label, mutate, expected] of [
  ['missing H1', bytes => Buffer.from(bytes.toString().replace(/<h1>[\s\S]*?<\/h1>/, '')), /exactly one.*h1/i],
  ['duplicate H1', bytes => Buffer.from(bytes.toString().replace('</h1>', '</h1><h1>decoy</h1>')), /exactly one.*h1/i],
  ['missing core value', bytes => Buffer.from(bytes.toString().replace(/<p data-atlas-core-value[\s\S]*?<\/p>/, '')), /core value/i],
  ['missing observed date', bytes => Buffer.from(bytes.toString().replace(/<time[\s\S]*?<\/time>/, '')), /observed date/i],
  ['missing source', bytes => Buffer.from(bytes.toString().replace(/<p data-atlas-source[\s\S]*?<\/p>/, '')), /source attribution/i],
  ['unsafe source URL', bytes => Buffer.from(bytes.toString().replace(source.canonicalDocumentUrl, 'javascript:alert(1)')), /https/i],
  ['missing scope', bytes => Buffer.from(bytes.toString().replace(/<p data-atlas-scope>[\s\S]*?<\/p>/, '')), /scope/i],
  ['duplicate canonical', bytes => Buffer.from(bytes.toString().replace('</head>', `<link rel="canonical" href="${canonical}"></head>`)), /exactly one canonical/i],
  ['stale canonical with body decoy', bytes => Buffer.from(bytes.toString().replace(`href="${canonical}"`, 'href="https://www.breadlab.ai/stale/"').replace('</main>', `<p>${canonical}</p></main>`)), /canonical mismatch/i],
  ['executable injection', bytes => Buffer.from(bytes.toString().replace('Synthetic test certification', '<img src=x onerror=alert(1)>')), /unsupported|unsafe|malformed|quoted/i],
  ['event handler injection', bytes => Buffer.from(bytes.toString().replace('<main>', '<main onclick="alert(1)">')), /unsafe attribute/i],
  ['wrong query policy', bytes => Buffer.from(bytes.toString().replace(QUERY_ROBOTS_SCRIPT, 'location.search=""')), /query.*robots policy/i],
]) {
  test(`rejects detail mutation: ${label}`, () => {
    const htmlBytes = mutate(html())
    assert.throws(() => verifyDetailDocument(input({ htmlBytes, page: { ...input().page, htmlSha256: sha(htmlBytes) }, descriptor: { ...input().descriptor, sha256: sha(htmlBytes), byteCount: htmlBytes.length } })), expected)
  })
}

test('ignores canonical decoys in comments, body, and inert templates', () => {
  const htmlBytes = Buffer.from(html().toString().replace(`href="${canonical}"`, 'href="https://www.breadlab.ai/stale/"').replace('<main>', `<main><!-- <link rel="canonical" href="${canonical}"> --><template><link rel="canonical" href="${canonical}"></template><p>${canonical}</p>`))
  assert.throws(() => verifyDetailDocument(verifiedInput(htmlBytes)), /canonical mismatch/i)
})

test('does not treat a policy script after an ordinary inert descendant as executable', () => {
  const executable = `<script data-data-atlas-robots-policy>${QUERY_ROBOTS_SCRIPT}</script>`
  const htmlBytes = Buffer.from(html().toString().replace(executable, `<template><p>inert</p>${executable}</template>`))
  assert.throws(() => verifyDetailDocument(verifiedInput(htmlBytes)), /query.*robots policy|unsafe executable script/i)
})

test('keeps canonical, robots, and script decoys inert after multiple ordinary descendants', () => {
  const controls = `<link rel="canonical" href="${canonical}"><meta name="robots" content="index,follow"><script data-data-atlas-robots-policy>${QUERY_ROBOTS_SCRIPT}</script>`
  const decoys = `<template><section><p><strong>inert</strong></p></section>${controls}</template>`
  const htmlBytes = Buffer.from(html().toString().replace(controls, decoys))
  assert.throws(() => verifyDetailDocument(verifiedInput(htmlBytes)), /canonical|robots policy/i)
})

test('retains the outer inert depth after a nested template closes', () => {
  const executable = `<script data-data-atlas-robots-policy>${QUERY_ROBOTS_SCRIPT}</script>`
  const decoy = `<template><template><p>nested inert</p></template>${executable}</template>`
  const htmlBytes = Buffer.from(html().toString().replace(executable, decoy))
  assert.throws(() => verifyDetailDocument(verifiedInput(htmlBytes)), /query.*robots policy|unsafe executable script/i)
})

test('accepts one executable policy while ignoring template decoys', () => {
  const executable = `<script data-data-atlas-robots-policy>${QUERY_ROBOTS_SCRIPT}</script>`
  const decoys = `<template><section><p><strong>inert</strong></p></section><link rel="canonical" href="https://www.breadlab.ai/decoy/"><meta name="robots" content="noindex,follow"><script data-data-atlas-robots-policy>decoy</script></template>`
  const htmlBytes = Buffer.from(html().toString().replace(executable, `${decoys}${executable}`))
  assert.doesNotThrow(() => verifyDetailDocument(verifiedInput(htmlBytes)))
})

test('fails closed on a misordered template closure', () => {
  const htmlBytes = Buffer.from(html().toString().replace('<main>', '<main><template><p>inert</template></p>'))
  assert.throws(() => verifyDetailDocument(verifiedInput(htmlBytes)), /mismatched closing tag/i)
})

test('requires noindex for non-indexable pages and index for eligible pages', () => {
  const noindex = html({ robots: 'noindex,follow' })
  assert.doesNotThrow(() => verifyDetailDocument(input({ htmlBytes: noindex, indexable: false, page: { ...input().page, htmlSha256: sha(noindex) }, descriptor: { ...input().descriptor, sha256: sha(noindex), byteCount: noindex.length } })))
  assert.throws(() => verifyDetailDocument(input({ indexable: false })), /robots/i)
  const wronglyHidden = html({ robots: 'noindex,follow' })
  assert.throws(() => verifyDetailDocument(input({ htmlBytes: wronglyHidden, page: { ...input().page, htmlSha256: sha(wronglyHidden) }, descriptor: { ...input().descriptor, sha256: sha(wronglyHidden), byteCount: wronglyHidden.length } })), /robots/i)
})

test('rejects page receipt record, dataset, hash, HTML, and descriptor mismatches', () => {
  for (const mutate of [
    value => { value.page.recordId = 'other' }, value => { value.page.datasetVersion = 'other' },
    value => { value.page.recordSha256 = 'b'.repeat(64) }, value => { value.page.htmlSha256 = 'b'.repeat(64) },
    value => { value.descriptor.sha256 = 'b'.repeat(64) }, value => { value.descriptor.byteCount++ },
  ]) { const value = input(); mutate(value); assert.throws(() => verifyDetailDocument(value), /binding|hash|receipt|descriptor/i) }
})

test('sitemap oracle compares semantic sets and rejects missing, extra, duplicate, query, auth, and private detail URLs', () => {
  const base = url => `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${url.map(value => `<url><loc>${value.replaceAll('&', '&amp;')}</loc><lastmod>2026-12-01</lastmod><changefreq>monthly</changefreq><priority>0.7</priority></url>`).join('')}</urlset>`
  assert.doesNotThrow(() => verifyDataAtlasSitemap(base([canonical, 'https://www.breadlab.ai/data/', 'https://www.breadlab.ai/benefits/company/']), { expectedUrls: new Set([canonical]), detailPrefixes: ['/data/', '/benefits/company/'] }))
  for (const urls of [[], [canonical, canonical], [canonical, 'https://www.breadlab.ai/data/certifications/extra/'], [canonical + '?q=x'], ['https://www.breadlab.ai/data/auth/callback/'], ['https://www.breadlab.ai/benefits/company/private/']]) {
    assert.throws(() => verifyDataAtlasSitemap(base(urls), { expectedUrls: new Set([canonical]), detailPrefixes: ['/data/', '/benefits/company/'] }), /sitemap/i)
  }
})

test('explicit verifier refuses absent Data Atlas output rather than certifying it', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'atlas-seo-test-')); t.after(() => rm(root, { recursive: true, force: true }))
  await writeFile(path.join(root, 'sitemap.xml'), '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>')
  await assert.rejects(verifyDataAtlasSeo(root), /data-artifacts/i)
})

test('explicit verifier rejects a symlink authority before traversal', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'atlas-seo-bounds-')); t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(path.join(root, 'real'))
  await symlink(path.join(root, 'real'), path.join(root, 'data-artifacts'))
  await assert.rejects(verifyDataAtlasSeo(root), /symlink|regular directory/i)
})

test('assembled-site verification uses the tracked sealed registry without private custody mounts', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'atlas-seo-custody-')); t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(path.join(root, 'data-artifacts/apartments'), { recursive: true })
  const priorSingle = process.env.DATA_ATLAS_REVIEW_ROOT, priorMany = process.env.DATA_ATLAS_REVIEW_ROOTS_JSON
  delete process.env.DATA_ATLAS_REVIEW_ROOT; delete process.env.DATA_ATLAS_REVIEW_ROOTS_JSON
  try { await assert.rejects(verifyDataAtlasSeo(root), /active pointer is missing/i) }
  finally {
    if (priorSingle === undefined) delete process.env.DATA_ATLAS_REVIEW_ROOT; else process.env.DATA_ATLAS_REVIEW_ROOT = priorSingle
    if (priorMany === undefined) delete process.env.DATA_ATLAS_REVIEW_ROOTS_JSON; else process.env.DATA_ATLAS_REVIEW_ROOTS_JSON = priorMany
  }
})

test('production exports no authority mint and verifier rejects every caller authority option', async t => {
  assert.equal(Object.hasOwn(seoVerifier, 'createSyntheticSourceAuthorityForTests'), false)
  assert.equal(Object.hasOwn(seoVerifier, 'classifyIndexable'), false)
  assert.equal(classifyIndexablePolicyOnly({ manifest, record, sources: policySources(source), testAuthorityMarker: {} }), false)
  const root = await mkdtemp(path.join(os.tmpdir(), 'atlas-seo-no-caller-authority-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(path.join(root, 'data-artifacts/apartments'), { recursive: true })
  const inventedRegistry = { schemaVersion: 'source-registry-v1', sources: [{
    ...structuredClone(source), sourceId: 'invented-approved-source', service: 'apartments',
  }] }
  await assert.rejects(
    verifyDataAtlasSeo(root, {
      allowTestFixtures: true,
      syntheticAuthority: { registry: inventedRegistry, sources: new Map(inventedRegistry.sources.map(value => [value.sourceId, value])) },
    }),
    /caller options|unexpected options/i,
  )
  await writeFile(path.join(root, 'data-artifacts/apartments/source-registry.json'), JSON.stringify(inventedRegistry))
  const priorSingle = process.env.DATA_ATLAS_REVIEW_ROOT, priorMany = process.env.DATA_ATLAS_REVIEW_ROOTS_JSON
  delete process.env.DATA_ATLAS_REVIEW_ROOT; delete process.env.DATA_ATLAS_REVIEW_ROOTS_JSON
  try { await assert.rejects(verifyDataAtlasSeo(root), /active pointer is missing/i) }
  finally {
    if (priorSingle === undefined) delete process.env.DATA_ATLAS_REVIEW_ROOT; else process.env.DATA_ATLAS_REVIEW_ROOT = priorSingle
    if (priorMany === undefined) delete process.env.DATA_ATLAS_REVIEW_ROOTS_JSON; else process.env.DATA_ATLAS_REVIEW_ROOTS_JSON = priorMany
  }
})

test('detail parser rejects oversized HTML before parsing', () => {
  const htmlBytes = Buffer.alloc(4 * 1024 * 1024 + 1, 0x61)
  assert.throws(() => verifyDetailDocument(input({ htmlBytes })), /byte bounds/i)
})

test('bounded detail inventory rejects missing, extra, symlink, special, and deep entries', { skip: process.platform === 'win32' }, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'atlas-seo-inventory-')); t.after(() => rm(root, { recursive: true, force: true }))
  const expected = path.join(root, 'alpha/index.html')
  await mkdir(path.dirname(expected), { recursive: true }); await writeFile(expected, 'fixture')
  await assert.doesNotReject(verifyExactDetailInventory(root, new Set([expected])))
  const serviceIndex = path.join(root, 'index.html'); await writeFile(serviceIndex, 'service landing')
  await assert.rejects(verifyExactDetailInventory(root, new Set([expected])), /extra file/i)
  await assert.doesNotReject(verifyExactDetailInventory(root, new Set([expected]), { allowRootIndex: true }))
  await rm(serviceIndex)
  await assert.rejects(verifyExactDetailInventory(root, new Set()), /extra file/i)
  await rm(expected); await assert.rejects(verifyExactDetailInventory(root, new Set([expected])), /missing/i)
  await symlink('missing', expected); await assert.rejects(verifyExactDetailInventory(root, new Set([expected])), /symlink/i)
  await rm(expected); const fifo = path.join(root, 'alpha/fifo');
  const { spawnSync } = await import('node:child_process'); assert.equal(spawnSync('mkfifo', [fifo]).status, 0)
  await assert.rejects(verifyExactDetailInventory(root, new Set()), /special/i); await rm(fifo)
  let deep = root; for (let index = 0; index < 18; index++) { deep = path.join(deep, `d${index}`); await mkdir(deep) }
  await assert.rejects(verifyExactDetailInventory(root, new Set()), /depth bound/i)
})
