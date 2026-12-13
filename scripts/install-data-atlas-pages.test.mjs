#!/usr/bin/env node

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmod, cp, mkdir, mkdtemp, open, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { buildCandidate, canonical, createPublisherFixture, json, sha } from './fixtures/data-atlas-publisher/fixture.mjs'
import { publish } from './publish-data-atlas-artifact.mjs'
import { canonicalJsonBytes, verifyDataAtlasActivePointer } from './verify-data-atlas-artifacts.mjs'
import * as installerModule from './install-data-atlas-pages.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const installer = path.join(repoRoot, 'scripts/install-data-atlas-pages.mjs')
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
test('maps company employment canonical pages to the public benefits route', () => {
  assert.deepEqual(installerModule.routeFor('pages/benefits/company/KR-BIZ-9000000001/index.html', 'company-employment'),
    ['benefits', 'company', 'KR-BIZ-9000000001'])
})

const sitemapBase = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.sitemaps.org/schemas/sitemap/0.9 http://www.sitemaps.org/schemas/sitemap/0.9/sitemap.xsd" xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>https://www.breadlab.ai/</loc><lastmod>2026-12-01T21:25:05+00:00</lastmod></url>\n</urlset>\n'

async function rebuildCandidate(f, candidate, {
  pagePath = 'pages/certifications/alpha/index.html', releaseState = 'available', recordState = 'in_scope',
  html = null, secondPagePath = null,
} = {}) {
  const oldPage = path.join(candidate.candidate, 'pages/a.html')
  const newPage = path.join(candidate.candidate, ...pagePath.split('/'))
  await mkdir(path.dirname(newPage), { recursive: true })
  await rename(oldPage, newPage)
  if (html !== null) await writeFile(newPage, html)
  await rm(path.join(candidate.candidate, 'pages'), { recursive: false }).catch(() => {})
  const shardPath = path.join(candidate.candidate, 'shards/a.json')
  const shard = JSON.parse(await readFile(shardPath, 'utf8'))
  shard.records[0].recordState = recordState
  if (secondPagePath) {
    const secondRecord = structuredClone(shard.records[0])
    secondRecord.id = 'synthetic-record-b'
    secondRecord.qualificationId = 'SYNTHETIC-B'
    secondRecord.name = 'Synthetic second fixture'
    shard.records.push(secondRecord)
    const secondHtml = Buffer.from('<!doctype html><html><body>Synthetic second fixture.</body></html>')
    const secondTarget = path.join(candidate.candidate, ...secondPagePath.split('/'))
    await mkdir(path.dirname(secondTarget), { recursive: true })
    await writeFile(secondTarget, secondHtml)
    const indexPath = path.join(candidate.candidate, 'search-index.json')
    const index = JSON.parse(await readFile(indexPath, 'utf8'))
    index.records.push({ id: secondRecord.id, shard: 'shards/a.json', label: secondRecord.name, searchTokens: ['synthetic'] })
    await writeFile(indexPath, json(index))
  }
  await writeFile(shardPath, json(shard))
  const manifestPath = path.join(candidate.candidate, 'manifest.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  manifest.releaseState = releaseState
  manifest.recordCount = shard.records.length
  manifest.pages[0].path = pagePath
  manifest.pages[0].recordSha256 = digest(canonicalJsonBytes(shard.records[0]))
  const originalPageDescriptor = manifest.files.find(file => file.path === 'pages/a.html')
  originalPageDescriptor.path = pagePath
  if (secondPagePath) {
    const bytes = await readFile(path.join(candidate.candidate, ...secondPagePath.split('/')))
    manifest.files.push({ ...originalPageDescriptor, path: secondPagePath, sha256: sha(bytes), byteCount: bytes.length })
    manifest.pages.push({ path: secondPagePath, datasetVersion: manifest.datasetVersion, recordId: shard.records[1].id, recordSha256: digest(canonicalJsonBytes(shard.records[1])), htmlSha256: sha(bytes) })
  }
  for (const descriptor of manifest.files) {
    if (descriptor.path === 'verification/certification.json') continue
    const bytes = await readFile(path.join(candidate.candidate, ...descriptor.path.split('/')))
    descriptor.sha256 = sha(bytes)
    descriptor.byteCount = bytes.length
    if (descriptor.schemaVersion === 'shard-v1' || descriptor.schemaVersion === 'search-index-v1') descriptor.recordCount = shard.records.length
  }
  manifest.files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
  manifest.pages.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
  for (const page of manifest.pages) page.htmlSha256 = manifest.files.find(file => file.path === page.path).sha256
  const projectionPath = path.join(candidate.candidate, 'verification/certification.json')
  const projection = JSON.parse(await readFile(projectionPath, 'utf8'))
  projection.records = shard.records.length
  projection.pages = manifest.pages.length
  projection.sourceDecisionSetSha256 = sha(await readFile(candidate.decisionSetPath))
  projection.sourceRegistrySha256 = sha(await readFile(f.registryPath))
  projection.publicInventory = manifest.files
    .filter(file => file.path !== 'verification/certification.json')
    .map(({ path: filePath, sha256, byteCount }) => ({ path: filePath, sha256, byteCount }))
  const projectionBytes = canonical(projection)
  await writeFile(projectionPath, projectionBytes)
  const projectionDescriptor = manifest.files.find(file => file.path === 'verification/certification.json')
  projectionDescriptor.sha256 = sha(projectionBytes)
  projectionDescriptor.byteCount = projectionBytes.length
  projectionDescriptor.recordCount = 0
  const manifestBytes = canonical(manifest)
  await writeFile(manifestPath, manifestBytes)
  const receiptPath = path.join(candidate.candidate, 'verification/receipt.json')
  const receipt = JSON.parse(await readFile(receiptPath, 'utf8'))
  receipt.manifestSha256 = sha(manifestBytes)
  receipt.totals.files = manifest.files.length
  receipt.totals.pages = manifest.pages.length
  receipt.totals.records = shard.records.length
  receipt.totals.bytes = manifest.files.reduce((total, file) => total + file.byteCount, 0)
  const receiptBytes = canonical(receipt)
  await writeFile(receiptPath, receiptBytes)
  const descriptor = JSON.parse(await readFile(candidate.candidatePath, 'utf8'))
  descriptor.sources = manifest.sources
  descriptor.sourceDecisionSetSha256 = projection.sourceDecisionSetSha256
  descriptor.manifestSha256 = sha(manifestBytes)
  descriptor.verifierReceiptSha256 = sha(receiptBytes)
  descriptor.files = []
  for (const file of manifest.files) descriptor.files.push({ path: file.path, sha256: file.sha256 })
  descriptor.files.push({ path: 'manifest.json', sha256: sha(manifestBytes) }, { path: 'verification/receipt.json', sha256: sha(receiptBytes) })
  descriptor.files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
  await writeFile(candidate.candidatePath, canonical(descriptor))
}

async function candidateFixture(options = {}) {
  const f = await createPublisherFixture()
  const candidate = await buildCandidate(f, 'v1')
  await rebuildCandidate(f, candidate, options)
  return { f, candidate }
}

async function fixture(options = {}) {
  const { embedAuthority = true, ...candidateOptions } = options
  const { f, candidate } = await candidateFixture(candidateOptions)
  const receiptOut = path.join(f.receipts, 'v1.json')
  await publish(['--candidate', candidate.candidate, '--public-root', f.publicRoot, '--source-registry', f.registryPath, '--decision-set', candidate.decisionSetPath, '--receipt-out', receiptOut])
  const site = path.join(f.root, 'site')
  await mkdir(site)
  await rename(f.publicRoot, path.join(site, 'data-artifacts'))
  const publishedServiceRoot = path.join(site, 'data-artifacts/certifications')
  if (embedAuthority) {
    await cp(candidate.decisionSetPath, path.join(publishedServiceRoot, 'source-decision-set.json'))
    await cp(f.registryPath, path.join(publishedServiceRoot, 'source-registry.json'))
  }
  await writeFile(path.join(site, 'sitemap.xml'), sitemapBase)
  return { ...f, site, candidate, run(env = {}) {
    return spawnSync(process.execPath, [installer, '--site-root', site, '--source-registry', f.registryPath], { cwd: repoRoot, encoding: 'utf8', env: { ...process.env, ...env } })
  } }
}

async function repinPublished(f, mutate, { rebindProjection = true } = {}) {
  const root = path.join(f.site, 'data-artifacts/certifications/v1')
  const manifestPath = path.join(root, 'manifest.json')
  const candidatePath = path.join(root, 'verification/candidate-v1.json')
  const receiptPath = path.join(root, 'verification/receipt.json')
  const projectionPath = path.join(root, 'verification/certification.json')
  const activePath = path.join(f.site, 'data-artifacts/certifications/active.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  const candidate = JSON.parse(await readFile(candidatePath, 'utf8'))
  const projection = JSON.parse(await readFile(projectionPath, 'utf8'))
  await mutate({ root, manifest, candidate, projection })
  const projectionDescriptor = manifest.files.find(file => file.path === 'verification/certification.json')
  if (rebindProjection && projectionDescriptor) {
    projection.records = manifest.recordCount
    projection.pages = manifest.pages.length
    projection.publicInventory = manifest.files
      .filter(file => file.path !== 'verification/certification.json')
      .map(({ path: filePath, sha256, byteCount }) => ({ path: filePath, sha256, byteCount }))
    const projectionBytes = canonical(projection)
    await writeFile(projectionPath, projectionBytes)
    projectionDescriptor.sha256 = sha(projectionBytes)
    projectionDescriptor.byteCount = projectionBytes.length
    projectionDescriptor.recordCount = 0
  }
  manifest.files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
  const manifestBytes = canonical(manifest); await writeFile(manifestPath, manifestBytes)
  const receipt = JSON.parse(await readFile(receiptPath, 'utf8'))
  receipt.manifestSha256 = sha(manifestBytes)
  receipt.totals.files = manifest.files.length
  receipt.totals.pages = manifest.pages.length
  receipt.totals.records = manifest.recordCount
  receipt.totals.bytes = manifest.files.reduce((total, file) => total + file.byteCount, 0)
  const receiptBytes = canonical(receipt); await writeFile(receiptPath, receiptBytes)
  candidate.manifestSha256 = sha(manifestBytes)
  candidate.verifierReceiptSha256 = sha(receiptBytes)
  candidate.files = manifest.files.map(file => ({ path: file.path, sha256: file.sha256 }))
  candidate.files.push({ path: 'manifest.json', sha256: sha(manifestBytes) }, { path: 'verification/receipt.json', sha256: sha(receiptBytes) })
  candidate.files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
  await writeFile(candidatePath, canonical(candidate))
  const active = JSON.parse(await readFile(activePath, 'utf8'))
  active.current.manifestSha256 = sha(manifestBytes)
  await writeFile(activePath, canonical(active))
}

async function verifiedServiceInput(f) {
  const serviceRoot = path.join(f.site, 'data-artifacts/certifications')
  const verified = await verifyDataAtlasActivePointer(serviceRoot, {
    decisionSetPath: f.candidate.decisionSetPath,
    sourceRegistryPath: f.registryPath,
  })
  const context = verified.current
  context.root = path.join(serviceRoot, verified.pointer.current.datasetVersion)
  return {
    siteRoot: f.site,
    service: 'certifications',
    context,
    registry: JSON.parse(await readFile(f.registryPath, 'utf8')),
    sitemapBytes: await readFile(path.join(f.site, 'sitemap.xml')),
  }
}

function sitemapSizedForMergedOutput(targetBytes) {
  const url = 'https://www.breadlab.ai/data/certifications/alpha/'
  const node = `  <url><loc>${url}</loc></url>`
  const root = '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
  const fixed = Buffer.byteLength(`${root}<!----></urlset>`)
  const initialSize = targetBytes - Buffer.byteLength(node) - 2
  assert.ok(initialSize >= fixed)
  return Buffer.from(`${root}<!--${'a'.repeat(initialSize - fixed)}--></urlset>`)
}

test('verified certification projection is metadata and cannot contribute record-like IDs or routes', async t => {
  const f = await fixture(); t.after(() => f.cleanup())
  const input = await verifiedServiceInput(f)
  const projectionPath = path.join(input.context.root, 'verification/certification.json')
  const projectionBytes = await readFile(projectionPath)
  const verifiedPlans = installerModule.buildInstallPlan(input)
  assert.deepEqual(verifiedPlans.map(plan => [plan.record.id, plan.routeText]), [['synthetic-record-a', 'certifications/alpha']])
  const nonCertificationInput = structuredClone(input)
  nonCertificationInput.service = 'apartments'
  nonCertificationInput.context.manifest.service = 'apartments'
  assert.throws(() => installerModule.buildInstallPlan(nonCertificationInput), /installation-failed/)
  await writeFile(projectionPath, canonical({ id: 'projection-must-not-be-a-record', path: 'pages/certifications/injected/index.html' }))
  try {
    const plans = installerModule.buildInstallPlan(input)
    assert.deepEqual(plans.map(plan => [plan.record.id, plan.routeText]), [['synthetic-record-a', 'certifications/alpha']])
  } finally { await writeFile(projectionPath, projectionBytes) }
  const result = f.run()
  assert.equal(result.status, 0, result.stderr)
  assert.equal(await readFile(path.join(f.site, 'data/certifications/alpha/index.html'), 'utf8'), await readFile(path.join(f.site, 'data-artifacts/certifications/v1/pages/certifications/alpha/index.html'), 'utf8'))
  const sitemap = await readFile(path.join(f.site, 'sitemap.xml'), 'utf8')
  assert.match(sitemap, /<loc>https:\/\/www\.breadlab\.ai\/data\/certifications\/alpha\/<\/loc>/)
  assert.ok(sitemap.indexOf('https://www.breadlab.ai/') < sitemap.indexOf('/data/certifications/alpha/'))
})

test('installs the real publication shape without public copies of private authority files', async t => {
  const f = await fixture({ embedAuthority: false }); t.after(() => f.cleanup())
  const result = f.run()
  assert.equal(result.status, 0, result.stderr)
  assert.equal(await readFile(path.join(f.site, 'data/certifications/alpha/index.html'), 'utf8'), await readFile(path.join(f.site, 'data-artifacts/certifications/v1/pages/certifications/alpha/index.html'), 'utf8'))
  await assert.rejects(stat(path.join(f.site, 'data-artifacts/certifications/source-decision-set.json')))
  await assert.rejects(stat(path.join(f.site, 'data-artifacts/certifications/source-registry.json')))
})

test('installs the tracked production certification artifact with its calendar metadata member', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'atlas-install-production-')); t.after(() => rm(root, { recursive: true, force: true }))
  const site = path.join(root, 'site')
  await mkdir(path.join(site, 'data-artifacts'), { recursive: true })
  await cp(path.join(repoRoot, 'community-app/public/data-artifacts/certifications'), path.join(site, 'data-artifacts/certifications'), { recursive: true })
  await writeFile(path.join(site, 'sitemap.xml'), sitemapBase)
  const result = spawnSync(process.execPath, [installer, '--site-root', site, '--source-registry', path.join(repoRoot, 'data/data-atlas/sources.json')], { cwd: repoRoot, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  await assert.rejects(stat(path.join(site, 'data/certifications/calendar/index.html')))
  assert.equal((await readdir(path.join(site, 'data/certifications'))).length, 513)
  const sitemap = await readFile(path.join(site, 'sitemap.xml'), 'utf8')
  assert.equal((sitemap.match(/<loc>https:\/\/www\.breadlab\.ai\/data\/certifications\/hrdkorea-/g) ?? []).length, 513)
})

test('is an exact no-op when data-artifacts is absent', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'atlas-install-empty-')); t.after(() => rm(root, { recursive: true, force: true }))
  const sitemap = path.join(root, 'sitemap.xml'); await writeFile(sitemap, sitemapBase)
  const registry = path.join(root, 'registry.json'); await writeFile(registry, '{not read')
  const before = await readFile(sitemap)
  const result = spawnSync(process.execPath, [installer, '--site-root', root, '--source-registry', registry], { cwd: repoRoot, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(await readFile(sitemap), before)
})

test('installs truthful pages but omits unavailable or out-of-scope records from sitemap', async t => {
  for (const options of [{ releaseState: 'unavailable' }, { recordState: 'out_of_scope' }]) {
    const f = await fixture(options); t.after(() => f.cleanup())
    const result = f.run()
    assert.equal(result.status, 0, result.stderr)
    await stat(path.join(f.site, 'data/certifications/alpha/index.html'))
    assert.doesNotMatch(await readFile(path.join(f.site, 'sitemap.xml'), 'utf8'), /data\/certifications\/alpha/)
  }
})

test('rejects a registry that no longer matches the published certification authority', async t => {
  const f = await fixture(); t.after(() => f.cleanup())
  const registry = JSON.parse(await readFile(f.registryPath, 'utf8'))
  registry.sources[0].reviewSeal.permissions.redistribute = false
  await writeFile(f.registryPath, json(registry))
  const result = f.run()
  assert.notEqual(result.status, 0)
  await assert.rejects(stat(path.join(f.site, 'data/certifications/alpha/index.html')))
  assert.equal(await readFile(path.join(f.site, 'sitemap.xml'), 'utf8'), sitemapBase)
})

for (const pagePath of [
  'pages/certifications/index.html',
  'pages/other/alpha/index.html',
  'pages/certifications/alpha/page.html',
]) {
  test(`certification public-content preflight rejects unsafe route ${JSON.stringify(pagePath)} before publication or install`, async t => {
    const { f, candidate } = await candidateFixture({ pagePath }); t.after(() => f.cleanup())
    await assert.rejects(
      publish(['--candidate', candidate.candidate, '--public-root', f.publicRoot, '--source-registry', f.registryPath, '--decision-set', candidate.decisionSetPath, '--receipt-out', path.join(f.receipts, 'rejected.json')]),
      error => error?.name === 'CertificationPublicContentError',
    )
    assert.deepEqual(await readdir(f.serviceRoot), [])
    await assert.rejects(stat(path.join(f.root, 'site')))
  })
}

test('bounds sitemap attributes at the supported shape before attribute-map growth', () => {
  const rootFlood = `urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" a="1" b="2" c="3"${' ignored="x"'.repeat(10_000)}`
  assert.throws(
    () => installerModule.parseSitemapStartTag(rootFlood, { root: true }),
    error => {
      assert.equal(error.message, 'installation-failed')
      assert.equal(error.code, 'SITEMAP_ATTRIBUTE_LIMIT')
      assert.equal(error.attributeCount, 4)
      assert.equal(error.attributeLimit, 3)
      return true
    },
  )
  assert.throws(
    () => installerModule.parseSitemapStartTag('url id="first" id2="never-reached"'),
    error => {
      assert.equal(error.code, 'SITEMAP_ATTRIBUTE_LIMIT')
      assert.equal(error.attributeCount, 1)
      assert.equal(error.attributeLimit, 0)
      return true
    },
  )
})

test('CLI rejects a one-million-attribute sitemap without changing output', async t => {
  const f = await fixture(); t.after(() => f.cleanup())
  const sitemapPath = path.join(f.site, 'sitemap.xml')
  const sitemap = await open(sitemapPath, 'w')
  try {
    await sitemap.write('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"')
    for (let start = 0; start < 1_000_000; start += 10_000) {
      let attributes = ''
      for (let index = start; index < start + 10_000; index++) attributes += ` a${index}=""`
      await sitemap.write(attributes)
    }
    await sitemap.write('></urlset>')
  } finally { await sitemap.close() }
  assert.ok((await stat(sitemapPath)).size < 20 * 1024 * 1024)
  const beforeDigest = digest(await readFile(sitemapPath))
  const result = f.run()
  assert.notEqual(result.status, 0)
  assert.equal(result.stderr, 'data-atlas-page-installer: installation-failed\n')
  assert.equal(digest(await readFile(sitemapPath)), beforeDigest)
  await assert.rejects(stat(path.join(f.site, 'data/certifications/alpha/index.html')))
})

test('rejects sitemap XML outside the exact supported grammar and leaves pages uninstalled', async t => {
  for (const xml of [
    '<!DOCTYPE urlset><urlset></urlset>',
    '<urlset bad=unquoted></urlset>',
    '<urlset xmlns="urn:a" xmlns="urn:b"></urlset>',
    '<urlset></urlset>',
    '<urlset xmlns="urn:wrong"></urlset>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" extra="no"></urlset>',
    '<s:urlset xmlns:s="http://www.sitemaps.org/schemas/sitemap/0.9"></s:urlset>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url id="x"><loc>https://www.breadlab.ai/</loc></url></urlset>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc id="x">https://www.breadlab.ai/</loc></url></urlset>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><lastmod>2026-01-01</lastmod><loc>https://www.breadlab.ai/</loc></url></urlset>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://www.breadlab.ai/</loc><lastmod>2026-01-01</lastmod><lastmod>2026-01-02</lastmod></url></urlset>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://www.breadlab.ai/</loc><changefreq> </changefreq></url></urlset>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://www.breadlab.ai/</loc><priority>1</priority><changefreq>daily</changefreq></url></urlset>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc><b>https://www.breadlab.ai/</b></loc></url></urlset>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://www.breadlab.ai/&copy;</loc></url></urlset>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://www.breadlab.ai/</loc></url><url><loc>https://www.breadlab.ai/</loc></url></urlset>',
    '<!--before--><?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><?xml version="1.0"?></urlset>',
  ]) {
    const f = await fixture(); t.after(() => f.cleanup()); await writeFile(path.join(f.site, 'sitemap.xml'), xml)
    const result = f.run()
    assert.notEqual(result.status, 0)
    assert.equal(await readFile(path.join(f.site, 'sitemap.xml'), 'utf8'), xml)
    await assert.rejects(stat(path.join(f.site, 'data/certifications/alpha/index.html')))
  }
})

test('uses the parsed root closing token when a legal trailing node contains a closing-tag literal', async t => {
  const f = await fixture(); t.after(() => f.cleanup())
  const trailing = '<!-- preserve literal </urlset> --><?post-build preserve?>\n'
  const xml = `${sitemapBase.trimEnd()}${trailing}`
  await writeFile(path.join(f.site, 'sitemap.xml'), xml)
  const result = f.run()
  assert.equal(result.status, 0, result.stderr)
  const merged = await readFile(path.join(f.site, 'sitemap.xml'), 'utf8')
  assert.ok(merged.indexOf('/data/certifications/alpha/') < merged.indexOf('</urlset>'))
  assert.equal(merged.slice(merged.indexOf('</urlset>') + '</urlset>'.length), trailing)
})

test('rejects destination symlink and preserves its target and sitemap', async t => {
  const f = await fixture(); t.after(() => f.cleanup())
  const outside = path.join(f.root, 'outside'); await mkdir(outside)
  await mkdir(path.join(f.site, 'data'))
  await (await import('node:fs/promises')).symlink(outside, path.join(f.site, 'data/certifications'))
  const result = f.run()
  assert.notEqual(result.status, 0)
  assert.deepEqual(await (await import('node:fs/promises')).readdir(outside), [])
  assert.equal(await readFile(path.join(f.site, 'sitemap.xml'), 'utf8'), sitemapBase)
})

test('rolls back service pages and leaves sitemap byte-identical when sitemap commit fails', async t => {
  const f = await fixture(); t.after(() => f.cleanup())
  const before = await readFile(path.join(f.site, 'sitemap.xml'))
  const result = f.run({ DATA_ATLAS_INSTALL_FAULT: 'sitemap-rename' })
  assert.notEqual(result.status, 0)
  assert.deepEqual(await readFile(path.join(f.site, 'sitemap.xml')), before)
  await assert.rejects(stat(path.join(f.site, 'data/certifications/alpha/index.html')))
  await assert.rejects(stat(path.join(f.site, 'data')))
})

test('keeps an earlier committed service when a later service transaction fails', async t => {
  const f = await fixture(); t.after(() => f.cleanup())
  const first = await verifiedServiceInput(f)
  await installerModule.installDataAtlasService(first)
  const firstPagePath = path.join(f.site, 'data/certifications/alpha/index.html')
  const committedPage = await readFile(firstPagePath)
  const committedSitemap = await readFile(path.join(f.site, 'sitemap.xml'))

  const context = structuredClone(first.context)
  const oldPagePath = context.manifest.pages[0].path
  const nextPagePath = 'pages/apartments/alpha/index.html'
  context.manifest.service = 'apartments'
  context.manifest.pages[0].path = nextPagePath
  context.manifest.files.find(file => file.path === oldPagePath).path = nextPagePath
  const nextSource = path.join(context.root, ...nextPagePath.split('/'))
  await mkdir(path.dirname(nextSource), { recursive: true })
  await cp(path.join(context.root, ...oldPagePath.split('/')), nextSource)
  const registry = structuredClone(first.registry)
  for (const source of registry.sources) source.service = 'apartments'
  assert.match(committedSitemap.toString('utf8'), /data\/certifications\/alpha/)
  const secondPlans = installerModule.buildInstallPlan({ siteRoot: f.site, service: 'apartments', context })
  assert.deepEqual(secondPlans.map(plan => [plan.record?.recordState ?? null, plan.routeText]), [['in_scope', 'apartments/alpha']])
  const previousFault = process.env.DATA_ATLAS_INSTALL_FAULT
  process.env.DATA_ATLAS_INSTALL_FAULT = 'sitemap-rename'
  try {
    await assert.rejects(installerModule.installDataAtlasService({
      siteRoot: f.site, service: 'apartments', context, registry, sitemapBytes: committedSitemap,
    }), /installation-failed/)
  } finally {
    if (previousFault === undefined) delete process.env.DATA_ATLAS_INSTALL_FAULT
    else process.env.DATA_ATLAS_INSTALL_FAULT = previousFault
  }
  assert.deepEqual(await readFile(firstPagePath), committedPage)
  assert.deepEqual(await readFile(path.join(f.site, 'sitemap.xml')), committedSitemap)
  await assert.rejects(stat(path.join(f.site, 'data/apartments')))
})

test('rejects a merged sitemap above 20 MiB before any page or sitemap commit', async t => {
  const f = await fixture(); t.after(() => f.cleanup())
  const sitemapPath = path.join(f.site, 'sitemap.xml')
  const before = sitemapSizedForMergedOutput(20 * 1024 * 1024 + 1)
  await writeFile(sitemapPath, before)
  const result = f.run()
  assert.notEqual(result.status, 0)
  assert.deepEqual(await readFile(sitemapPath), before)
  await assert.rejects(stat(path.join(f.site, 'data')))
  assert.deepEqual((await readdir(f.site)).filter(name => name.includes('.tmp')), [])
})

test('allows a merged sitemap exactly at 20 MiB', async t => {
  const f = await fixture(); t.after(() => f.cleanup())
  const sitemapPath = path.join(f.site, 'sitemap.xml')
  await writeFile(sitemapPath, sitemapSizedForMergedOutput(20 * 1024 * 1024))
  const result = f.run()
  assert.equal(result.status, 0, result.stderr)
  assert.equal((await readFile(sitemapPath)).length, 20 * 1024 * 1024)
  await stat(path.join(f.site, 'data/certifications/alpha/index.html'))
})

test('production service install rejects ancestor-overlapping page destinations before materialization', async t => {
  const f = await fixture(); t.after(() => f.cleanup())
  const input = await verifiedServiceInput(f)
  const originalPage = input.context.manifest.pages[0]
  const originalDescriptor = input.context.manifest.files.find(file => file.path === originalPage.path)
  const secondRecord = structuredClone(JSON.parse(await readFile(path.join(input.context.root, 'shards/a.json'), 'utf8')).records[0])
  secondRecord.id = 'synthetic-record-b'
  secondRecord.qualificationId = 'SYNTHETIC-B'
  secondRecord.name = 'Synthetic second fixture'
  const secondPath = 'pages/certifications/alpha/index.html/index.html'
  input.context.manifest.pages.push({
    ...structuredClone(originalPage), path: secondPath, recordId: secondRecord.id,
    recordSha256: digest(canonicalJsonBytes(secondRecord)),
  })
  input.context.manifest.files.push({ ...structuredClone(originalDescriptor), path: secondPath })
  input.context.receipt.totals.pages = input.context.manifest.pages.length
  input.context.receipt.totals.files = input.context.manifest.files.length
  input.context.receipt.totals.bytes += originalDescriptor.byteCount
  const before = Buffer.from(input.sitemapBytes)
  await assert.rejects(installerModule.installDataAtlasService(input), /installation-failed/)
  assert.deepEqual(await readFile(path.join(f.site, 'sitemap.xml')), before)
  await assert.rejects(stat(path.join(f.site, 'data')))
})

test('production service install rejects 10,001 pages before materialization', async t => {
  const f = await fixture(); t.after(() => f.cleanup())
  const input = await verifiedServiceInput(f)
  const page = input.context.manifest.pages[0]
  const descriptor = input.context.manifest.files.find(file => file.path === page.path)
  input.context.manifest.pages = Array.from({ length: 10_001 }, (_, index) => ({
    ...page, path: `pages/certifications/page-${index}/index.html`, recordId: `record-${index}`,
  }))
  input.context.manifest.files = input.context.manifest.files.filter(file => file.schemaVersion !== 'page-html-v1')
  input.context.manifest.files.push(...input.context.manifest.pages.map(item => ({ ...descriptor, path: item.path })))
  input.context.receipt.totals.pages = input.context.manifest.pages.length
  input.context.receipt.totals.files = input.context.manifest.files.length
  const before = Buffer.from(input.sitemapBytes)
  await assert.rejects(installerModule.installDataAtlasService(input), /installation-failed/)
  assert.deepEqual(await readFile(path.join(f.site, 'sitemap.xml')), before)
  await assert.rejects(stat(path.join(f.site, 'data')))
})

test('production service install rejects declared page HTML aggregate above 256 MiB before reads or materialization', async t => {
  const f = await fixture(); t.after(() => f.cleanup())
  const input = await verifiedServiceInput(f)
  const page = input.context.manifest.pages[0]
  const descriptor = input.context.manifest.files.find(file => file.path === page.path)
  input.context.manifest.pages = Array.from({ length: 65 }, (_, index) => ({
    ...page, path: `pages/certifications/page-${index}/index.html`, recordId: `record-${index}`,
  }))
  input.context.manifest.files = input.context.manifest.files.filter(file => file.schemaVersion !== 'page-html-v1')
  input.context.manifest.files.push(...input.context.manifest.pages.map(item => ({
    ...descriptor, path: item.path, byteCount: 4 * 1024 * 1024,
  })))
  input.context.receipt.totals.pages = input.context.manifest.pages.length
  input.context.receipt.totals.files = input.context.manifest.files.length
  input.context.receipt.totals.bytes = input.context.manifest.files.reduce((total, file) => total + file.byteCount, 0)
  const before = Buffer.from(input.sitemapBytes)
  await assert.rejects(installerModule.installDataAtlasService(input), /installation-failed/)
  assert.deepEqual(await readFile(path.join(f.site, 'sitemap.xml')), before)
  await assert.rejects(stat(path.join(f.site, 'data')))
})

test('production install planner reasserts verified page, record, and HTML bindings', async t => {
  const cases = [
    ['page-dataset', input => { input.context.manifest.pages[0].datasetVersion = 'other' }],
    ['record-sha', input => { input.context.manifest.pages[0].recordSha256 = '0'.repeat(64) }],
    ['html-sha', input => { input.context.manifest.pages[0].htmlSha256 = '0'.repeat(64) }],
    ['duplicate-page', input => {
      input.context.manifest.pages.push(structuredClone(input.context.manifest.pages[0]))
      input.context.receipt.totals.pages = 2
    }],
    ['missing-page', input => {
      input.context.manifest.pages = []
      input.context.receipt.totals.pages = 0
    }],
    ['duplicate-record', input => {
      const page = input.context.manifest.pages[0]
      const descriptor = input.context.manifest.files.find(file => file.path === page.path)
      const secondPath = 'pages/certifications/beta/index.html'
      input.context.manifest.pages.push({ ...structuredClone(page), path: secondPath })
      input.context.manifest.files.push({ ...structuredClone(descriptor), path: secondPath })
      input.context.receipt.totals.pages = 2
      input.context.receipt.totals.files += 1
      input.context.receipt.totals.bytes += descriptor.byteCount
    }],
    ['missing-record', input => { input.context.manifest.pages[0].recordId = 'missing-record' }],
  ]
  for (const [label, mutate] of cases) {
    const f = await fixture(); t.after(() => f.cleanup())
    const input = await verifiedServiceInput(f)
    mutate(input)
    assert.throws(() => installerModule.buildInstallPlan(input), /installation-failed/, label)
    await assert.rejects(stat(path.join(f.site, 'data')), undefined, label)
  }
})

test('freezes installer page-count and aggregate HTML byte ceilings', () => {
  assert.doesNotThrow(() => installerModule.assertPageCountWithinLimit(10_000))
  assert.throws(() => installerModule.assertPageCountWithinLimit(10_001), /installation-failed/)
  assert.equal(installerModule.addAggregateHtmlBytes(256 * 1024 * 1024 - 1, 1), 256 * 1024 * 1024)
  assert.throws(() => installerModule.addAggregateHtmlBytes(256 * 1024 * 1024, 1), /installation-failed/)
})

test('rejects component-aware planned destination ancestor overlap before materialization', () => {
  const root = path.join(path.parse(repoRoot).root, 'site')
  const parent = path.join(root, 'data/certifications/alpha/index.html')
  const child = path.join(parent, 'index.html')
  assert.throws(() => installerModule.assertNoPlannedDestinationOverlap([parent, child]), /installation-failed/)
  assert.doesNotThrow(() => installerModule.assertNoPlannedDestinationOverlap([
    path.join(root, 'data/certifications/alpha/index.html'),
    path.join(root, 'data/certifications/alphabet/index.html'),
  ]))
})

test('installer route guard independently rejects traversal, percent, backslash, wrong-service, and non-index shapes', () => {
  for (const pagePath of [
    'pages/certifications/../index.html',
    'pages/certifications/%2e%2e/index.html',
    'pages/certifications/alpha\\index.html',
    'pages/other/alpha/index.html',
    'pages/certifications/alpha/page.html',
  ]) assert.throws(() => installerModule.routeFor(pagePath, 'certifications'), /installation-failed/, pagePath)
})

test('rejects every existing destination kind, including byte-identical files', async t => {
  for (const kind of ['file', 'directory', 'symlink']) {
    const f = await fixture(); t.after(() => f.cleanup())
    const target = path.join(f.site, 'data/certifications/alpha/index.html')
    await mkdir(path.dirname(target), { recursive: true })
    if (kind === 'file') await writeFile(target, await readFile(path.join(f.site, 'data-artifacts/certifications/v1/pages/certifications/alpha/index.html')))
    else if (kind === 'directory') await mkdir(target)
    else {
      const outside = path.join(f.root, 'outside-page'); await writeFile(outside, 'outside')
      await (await import('node:fs/promises')).symlink(outside, target)
    }
    const before = await readFile(path.join(f.site, 'sitemap.xml'))
    assert.notEqual(f.run().status, 0, kind)
    assert.deepEqual(await readFile(path.join(f.site, 'sitemap.xml')), before, kind)
  }
})

test('source approval, service, permission, and decision mutations fail before page installation', async t => {
  const mutations = [
    ['research', source => { source.status = 'research'; source.reviewSeal = null }],
    ['blocked', source => { source.status = 'blocked' }],
    ['wrong-service', source => { source.service = 'apartments' }],
    ['normalize-denied', source => { source.reviewSeal.permissions.normalize = false }],
    ['redistribute-denied', source => { source.reviewSeal.permissions.redistribute = false }],
    ['decision-resealed', source => { source.reviewSeal.decisionSha256 = 'f'.repeat(64) }],
  ]
  for (const [label, mutate] of mutations) {
    const f = await fixture(); t.after(() => f.cleanup())
    const registry = JSON.parse(await readFile(f.registryPath, 'utf8')); mutate(registry.sources[0])
    await writeFile(f.registryPath, json(registry))
    const result = f.run()
    assert.notEqual(result.status, 0, label)
    await assert.rejects(stat(path.join(f.site, 'data/certifications/alpha/index.html')), undefined, label)
    assert.equal(await readFile(path.join(f.site, 'sitemap.xml'), 'utf8'), sitemapBase, label)
  }
})

test('fails closed when required sitemap or registry artifacts are absent', async t => {
  for (const missing of ['sitemap', 'registry']) {
    const f = await fixture(); t.after(() => f.cleanup())
    await rm(missing === 'sitemap' ? path.join(f.site, 'sitemap.xml') : f.registryPath)
    assert.notEqual(f.run().status, 0, missing)
    await assert.rejects(stat(path.join(f.site, 'data')))
  }
})

test('rejects registry paths with an ancestor symlink or proc cwd alias', async t => {
  const f = await fixture(); t.after(() => f.cleanup())
  const realParent = path.join(f.root, 'registry-real/inner')
  await mkdir(realParent, { recursive: true })
  const realRegistry = path.join(realParent, 'registry.json')
  await cp(f.registryPath, realRegistry)
  const alias = path.join(f.root, 'registry-alias')
  await (await import('node:fs/promises')).symlink(path.dirname(realParent), alias)
  const paths = [
    path.join(alias, 'inner/registry.json'),
    '/proc/self/cwd/data/data-atlas/sources.json',
  ]
  for (const registryPath of paths) {
    const result = spawnSync(process.execPath, [installer, '--site-root', f.site, '--source-registry', registryPath], { cwd: repoRoot, encoding: 'utf8' })
    assert.notEqual(result.status, 0, registryPath)
    await assert.rejects(stat(path.join(f.site, 'data')), undefined, registryPath)
    assert.equal(await readFile(path.join(f.site, 'sitemap.xml'), 'utf8'), sitemapBase, registryPath)
  }
})

test('direct CLI mutations reach installer bindings while projection inventory mutations fail verifier-closed', async t => {
  const cases = [
    ['dataset-version', ({ manifest }) => { manifest.pages[0].datasetVersion = 'v2' }],
    ['record-hash', ({ manifest }) => { manifest.pages[0].recordSha256 = '0'.repeat(64) }],
    ['html-hash', ({ manifest }) => { manifest.pages[0].htmlSha256 = '0'.repeat(64) }],
    ['missing-page-receipt', ({ manifest }) => { manifest.pages = [] }],
    ['duplicate-route', ({ manifest }) => { manifest.pages.push(structuredClone(manifest.pages[0])) }],
    ['duplicate-record', ({ manifest }) => { manifest.pages.push({ ...structuredClone(manifest.pages[0]), path: 'pages/certifications/beta/index.html' }) }],
    ['source-exact-mismatch', ({ manifest, candidate }) => { manifest.sources = ['other-source']; candidate.sources = ['other-source'] }],
  ]
  for (const [label, mutate] of cases) {
    const f = await fixture(); t.after(() => f.cleanup())
    await repinPublished(f, mutate)
    const before = await readFile(path.join(f.site, 'sitemap.xml'))
    const result = f.run()
    assert.notEqual(result.status, 0, label)
    assert.deepEqual(await readFile(path.join(f.site, 'sitemap.xml')), before, label)
  }

  const projectionCases = [
    ['missing', async ({ root, manifest }) => {
      manifest.files = manifest.files.filter(file => file.path !== 'verification/certification.json')
      await rm(path.join(root, 'verification/certification.json'))
    }, false],
    ['renamed', async ({ root, manifest }) => {
      const descriptor = manifest.files.find(file => file.path === 'verification/certification.json')
      descriptor.path = 'verification/certification-renamed.json'
      await rename(path.join(root, 'verification/certification.json'), path.join(root, descriptor.path))
    }, false],
    ['wrong-schema', async ({ manifest }) => {
      manifest.files.find(file => file.path === 'verification/certification.json').schemaVersion = 'json-schema-v1'
    }, false],
    ['unknown-verification-metadata', async ({ root, manifest }) => {
      const bytes = canonical({ schemaVersion: 'unknown-verification-v1', id: 'must-not-be-ignored' })
      await writeFile(path.join(root, 'verification/unknown.json'), bytes)
      manifest.files.push({ path: 'verification/unknown.json', sha256: sha(bytes), byteCount: bytes.length, recordCount: 0, schemaVersion: 'unknown-verification-v1' })
    }, true],
  ]
  for (const [label, mutate, rebindProjection] of projectionCases) {
    const f = await fixture(); t.after(() => f.cleanup())
    await repinPublished(f, mutate, { rebindProjection })
    const serviceRoot = path.join(f.site, 'data-artifacts/certifications')
    await assert.rejects(verifyDataAtlasActivePointer(serviceRoot, {
      decisionSetPath: f.candidate.decisionSetPath,
      sourceRegistryPath: f.registryPath,
    }), undefined, label)
    assert.notEqual(f.run().status, 0, label)
    await assert.rejects(stat(path.join(f.site, 'data')), undefined, label)
  }
})

test('rejects symlink and special-file artifact sources through the CLI', async t => {
  for (const kind of ['symlink', 'fifo']) {
    const f = await fixture(); t.after(() => f.cleanup())
    const source = path.join(f.site, 'data-artifacts/certifications/v1/pages/certifications/alpha/index.html')
    await rm(source)
    if (kind === 'symlink') await (await import('node:fs/promises')).symlink(path.join(f.root, 'missing'), source)
    else spawnSync('mkfifo', [source])
    assert.notEqual(f.run().status, 0, kind)
    await assert.rejects(stat(path.join(f.site, 'data')))
  }
})

test('rejects HTML above 4 MiB through the CLI before destination materialization', async t => {
  const f = await fixture({ html: Buffer.alloc(4 * 1024 * 1024 + 1, 0x61) }); t.after(() => f.cleanup())
  assert.notEqual(f.run().status, 0)
  await assert.rejects(stat(path.join(f.site, 'data')))
})

test('page-write and second-page sitemap faults roll back every created page and directory', async t => {
  for (const fault of ['page-write', 'sitemap-rename']) {
    const f = await fixture({ secondPagePath: 'pages/certifications/beta/index.html' }); t.after(() => f.cleanup())
    const before = await readFile(path.join(f.site, 'sitemap.xml'))
    const result = f.run({ DATA_ATLAS_INSTALL_FAULT: fault })
    assert.notEqual(result.status, 0, fault)
    assert.deepEqual(await readFile(path.join(f.site, 'sitemap.xml')), before, fault)
    await assert.rejects(stat(path.join(f.site, 'data')), undefined, fault)
  }
})

test('installed pages do not expose custody, candidate, or raw-source metadata', async t => {
  const f = await fixture(); t.after(() => f.cleanup())
  assert.equal(f.run().status, 0)
  const page = await readFile(path.join(f.site, 'data/certifications/alpha/index.html'), 'utf8')
  assert.doesNotMatch(page, /custody|candidate-v1|sourcePayload|rawRetention|reviewerActor|decisionSha256/i)
})

test('fresh installs are deterministic while rerunning the same target collision-fails without mutation', async t => {
  const first = await fixture(); t.after(() => first.cleanup())
  const second = await fixture(); t.after(() => second.cleanup())
  assert.equal(first.run().status, 0)
  assert.equal(second.run().status, 0)
  const firstPage = await readFile(path.join(first.site, 'data/certifications/alpha/index.html'))
  const firstSitemap = await readFile(path.join(first.site, 'sitemap.xml'))
  assert.deepEqual(await readFile(path.join(second.site, 'data/certifications/alpha/index.html')), firstPage)
  assert.deepEqual(await readFile(path.join(second.site, 'sitemap.xml')), firstSitemap)
  assert.notEqual(first.run().status, 0)
  assert.deepEqual(await readFile(path.join(first.site, 'data/certifications/alpha/index.html')), firstPage)
  assert.deepEqual(await readFile(path.join(first.site, 'sitemap.xml')), firstSitemap)
})
