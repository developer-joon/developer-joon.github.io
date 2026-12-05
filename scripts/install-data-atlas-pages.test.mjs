#!/usr/bin/env node

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmod, cp, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { buildCandidate, createPublisherFixture, json, sha } from './fixtures/data-atlas-publisher/fixture.mjs'
import { publish } from './publish-data-atlas-artifact.mjs'
import { canonicalJsonBytes } from './verify-data-atlas-artifacts.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const installer = path.join(repoRoot, 'scripts/install-data-atlas-pages.mjs')
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const sitemapBase = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>https://www.breadlab.ai/</loc></url>\n</urlset>\n'

async function rebuildCandidate(candidate, { pagePath = 'pages/certifications/alpha/index.html', releaseState = 'available', recordState = 'in_scope' } = {}) {
  const oldPage = path.join(candidate.candidate, 'pages/a.html')
  const newPage = path.join(candidate.candidate, ...pagePath.split('/'))
  await mkdir(path.dirname(newPage), { recursive: true })
  await rename(oldPage, newPage)
  await rm(path.join(candidate.candidate, 'pages'), { recursive: false }).catch(() => {})
  const shardPath = path.join(candidate.candidate, 'shards/a.json')
  const shard = JSON.parse(await readFile(shardPath, 'utf8'))
  shard.records[0].recordState = recordState
  await writeFile(shardPath, json(shard))
  const manifestPath = path.join(candidate.candidate, 'manifest.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  manifest.releaseState = releaseState
  manifest.pages[0].path = pagePath
  manifest.pages[0].recordSha256 = digest(canonicalJsonBytes(shard.records[0]))
  for (const descriptor of manifest.files) {
    if (descriptor.path === 'pages/a.html') descriptor.path = pagePath
    const bytes = await readFile(path.join(candidate.candidate, ...descriptor.path.split('/')))
    descriptor.sha256 = sha(bytes)
    descriptor.byteCount = bytes.length
  }
  manifest.files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
  manifest.pages[0].htmlSha256 = manifest.files.find(file => file.path === pagePath).sha256
  const manifestBytes = json(manifest)
  await writeFile(manifestPath, manifestBytes)
  const receiptPath = path.join(candidate.candidate, 'verification/receipt.json')
  const receipt = JSON.parse(await readFile(receiptPath, 'utf8'))
  receipt.manifestSha256 = sha(manifestBytes)
  receipt.totals.bytes = (await Promise.all(manifest.files.map(async file => (await stat(path.join(candidate.candidate, ...file.path.split('/')))).size))).reduce((a, b) => a + b, 0)
  const receiptBytes = json(receipt)
  await writeFile(receiptPath, receiptBytes)
  const descriptor = JSON.parse(await readFile(candidate.candidatePath, 'utf8'))
  descriptor.manifestSha256 = sha(manifestBytes)
  descriptor.verifierReceiptSha256 = sha(receiptBytes)
  descriptor.files = []
  for (const file of manifest.files) descriptor.files.push({ path: file.path, sha256: file.sha256 })
  descriptor.files.push({ path: 'manifest.json', sha256: sha(manifestBytes) }, { path: 'verification/receipt.json', sha256: sha(receiptBytes) })
  descriptor.files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
  await writeFile(candidate.candidatePath, json(descriptor))
}

async function fixture(options = {}) {
  const f = await createPublisherFixture()
  const candidate = await buildCandidate(f, 'v1')
  await rebuildCandidate(candidate, options)
  const receiptOut = path.join(f.receipts, 'v1.json')
  await publish(['--candidate', candidate.candidate, '--public-root', f.publicRoot, '--source-registry', f.registryPath, '--decision-set', candidate.decisionSetPath, '--receipt-out', receiptOut])
  const site = path.join(f.root, 'site')
  await mkdir(site)
  await rename(f.publicRoot, path.join(site, 'data-artifacts'))
  await writeFile(path.join(site, 'sitemap.xml'), sitemapBase)
  return { ...f, site, candidate, run(env = {}) {
    return spawnSync(process.execPath, [installer, '--site-root', site, '--source-registry', f.registryPath], { cwd: repoRoot, encoding: 'utf8', env: { ...process.env, ...env } })
  } }
}

test('installs the active current detail page and appends its eligible canonical URL', async t => {
  const f = await fixture(); t.after(() => f.cleanup())
  const result = f.run()
  assert.equal(result.status, 0, result.stderr)
  assert.equal(await readFile(path.join(f.site, 'data/certifications/alpha/index.html'), 'utf8'), await readFile(path.join(f.site, 'data-artifacts/certifications/v1/pages/certifications/alpha/index.html'), 'utf8'))
  const sitemap = await readFile(path.join(f.site, 'sitemap.xml'), 'utf8')
  assert.match(sitemap, /<loc>https:\/\/www\.breadlab\.ai\/data\/certifications\/alpha\/<\/loc>/)
  assert.ok(sitemap.indexOf('https://www.breadlab.ai/') < sitemap.indexOf('/data/certifications/alpha/'))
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

test('requires every exact source to be same-service approved with normalize and redistribute for sitemap eligibility', async t => {
  const f = await fixture(); t.after(() => f.cleanup())
  const registry = JSON.parse(await readFile(f.registryPath, 'utf8'))
  registry.sources[0].reviewSeal.permissions.redistribute = false
  await writeFile(f.registryPath, json(registry))
  const result = f.run()
  assert.equal(result.status, 0, result.stderr)
  await stat(path.join(f.site, 'data/certifications/alpha/index.html'))
  assert.equal(await readFile(path.join(f.site, 'sitemap.xml'), 'utf8'), sitemapBase)
})

for (const pagePath of [
  'pages/certifications/index.html',
  'pages/other/alpha/index.html',
  'pages/certifications/alpha/page.html',
]) {
  test(`rejects unsafe page route ${JSON.stringify(pagePath)} without partial output`, async t => {
    const f = await fixture({ pagePath }); t.after(() => f.cleanup())
    const before = await readFile(path.join(f.site, 'sitemap.xml'))
    const result = f.run()
    assert.notEqual(result.status, 0)
    assert.deepEqual(await readFile(path.join(f.site, 'sitemap.xml')), before)
    await assert.rejects(stat(path.join(f.site, 'data/certifications/alpha/index.html')))
  })
}

test('rejects malformed or duplicate sitemap locations and leaves pages uninstalled', async t => {
  for (const xml of [
    '<!DOCTYPE urlset><urlset></urlset>',
    '<urlset bad=unquoted></urlset>',
    '<urlset xmlns="urn:a" xmlns="urn:b"></urlset>',
    '<urlset><url><loc>https://www.breadlab.ai/&copy;</loc></url></urlset>',
    '<urlset><url><loc>https://www.breadlab.ai/</loc></url><url><loc>https://www.breadlab.ai/</loc></url></urlset>',
  ]) {
    const f = await fixture(); t.after(() => f.cleanup()); await writeFile(path.join(f.site, 'sitemap.xml'), xml)
    const result = f.run()
    assert.notEqual(result.status, 0)
    assert.equal(await readFile(path.join(f.site, 'sitemap.xml'), 'utf8'), xml)
    await assert.rejects(stat(path.join(f.site, 'data/certifications/alpha/index.html')))
  }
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

test('fresh rerun is deterministic while an existing mismatch is a collision', async t => {
  const f = await fixture(); t.after(() => f.cleanup())
  assert.equal(f.run().status, 0)
  const sitemap = await readFile(path.join(f.site, 'sitemap.xml'))
  assert.equal(f.run().status, 0)
  assert.deepEqual(await readFile(path.join(f.site, 'sitemap.xml')), sitemap)
  await writeFile(path.join(f.site, 'data/certifications/alpha/index.html'), 'changed')
  assert.notEqual(f.run().status, 0)
})
