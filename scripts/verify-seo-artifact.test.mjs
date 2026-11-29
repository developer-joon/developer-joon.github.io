#!/usr/bin/env node

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const verifier = path.join(repoRoot, 'scripts/verify-seo-artifact.mjs')
const origin = 'https://www.breadlab.ai'
const authorName = '김준우(리아&서아파파)'
const aboutUrl = `${origin}/about`
const personId = `${aboutUrl}#person`
const routes = [
  { route: '/', file: 'index.html', canonical: `${origin}/`, kind: 'home' },
  { route: '/about', file: 'about.html', canonical: aboutUrl, kind: 'about' },
  { route: '/guides/', file: 'guides/index.html', canonical: `${origin}/guides/`, kind: 'guide' },
  { route: '/guides/ai-agent-operations/', file: 'guides/ai-agent-operations/index.html', canonical: `${origin}/guides/ai-agent-operations/`, kind: 'guide' },
  { route: '/guides/development-infrastructure/', file: 'guides/development-infrastructure/index.html', canonical: `${origin}/guides/development-infrastructure/`, kind: 'guide' },
  { route: '/guides/security-response/', file: 'guides/security-response/index.html', canonical: `${origin}/guides/security-response/`, kind: 'guide' },
  { route: '/guides/work-benefits/', file: 'guides/work-benefits/index.html', canonical: `${origin}/guides/work-benefits/`, kind: 'guide' },
  { route: '/guides/revenue-products/', file: 'guides/revenue-products/index.html', canonical: `${origin}/guides/revenue-products/`, kind: 'guide' },
  { route: '/blog/agentcore-hooks-fail-closed', file: 'blog/agentcore-hooks-fail-closed.html', canonical: `${origin}/blog/agentcore-hooks-fail-closed`, kind: 'post' },
  { route: '/blog/nginx-http2-active-path-patch-verification', file: 'blog/nginx-http2-active-path-patch-verification.html', canonical: `${origin}/blog/nginx-http2-active-path-patch-verification`, kind: 'post' },
  { route: '/blog/xen-orchestra-breach-recovery', file: 'blog/xen-orchestra-breach-recovery.html', canonical: `${origin}/blog/xen-orchestra-breach-recovery`, kind: 'post' },
  { route: '/blog/short-term-parental-leave-guide', file: 'blog/short-term-parental-leave-guide.html', canonical: `${origin}/blog/short-term-parental-leave-guide`, kind: 'post' },
  { route: '/blog/kkorinote-first-app-revenue-experiment', file: 'blog/kkorinote-first-app-revenue-experiment.html', canonical: `${origin}/blog/kkorinote-first-app-revenue-experiment`, kind: 'post' },
]

function graphFor(entry) {
  if (entry.kind === 'home') return {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebSite', '@id': `${origin}/#website`, url: entry.canonical, publisher: { '@id': `${origin}/#organization` } },
      { '@type': 'Organization', '@id': `${origin}/#organization`, name: 'Bread Lab', url: `${origin}/` },
    ],
  }
  if (entry.kind === 'about') return {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'ProfilePage', '@id': `${aboutUrl}#profile`, url: aboutUrl, mainEntity: { '@id': personId } },
      { '@type': 'Person', '@id': personId, name: authorName, url: aboutUrl },
    ],
  }
  if (entry.kind === 'post') return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BlogPosting',
        '@id': `${entry.canonical}#article`,
        url: entry.canonical,
        mainEntityOfPage: { '@type': 'WebPage', '@id': entry.canonical },
        datePublished: '2026-11-28T00:00:00+09:00',
        author: { '@type': 'Person', '@id': personId, url: aboutUrl, name: authorName },
        publisher: { '@type': 'Organization', '@id': `${origin}/#organization`, name: 'Bread Lab', url: `${origin}/` },
      },
      {
        '@type': 'BreadcrumbList',
        '@id': `${entry.canonical}#breadcrumb`,
        itemListElement: [
          { '@type': 'ListItem', position: 1, item: `${origin}/` },
          { '@type': 'ListItem', position: 2, item: `${origin}/blog/` },
          { '@type': 'ListItem', position: 3, item: entry.canonical },
        ],
      },
    ],
  }
  return null
}

function htmlFor(entry, { decoys = false } = {}) {
  const graph = graphFor(entry)
  const jsonLd = graph ? `<script type="application/ld+json">${JSON.stringify(graph)}</script>` : ''
  const inert = decoys ? [
    '<!-- <title>decoy</title><link rel="canonical" href="https://evil.example/"><script type="application/ld+json">bad</script> -->',
    '<template><title>decoy</title><link rel="canonical" href="https://evil.example/"><script type="application/ld+json">bad</script></template>',
    '<select><option><title>decoy</title><link rel="canonical" href="https://evil.example/"><script type="application/ld+json">bad</script></option></select>',
    '<frameset><title>decoy</title><link rel="canonical" href="https://evil.example/"><script type="application/ld+json">bad</script></frameset>',
    '<textarea><title>decoy</title><link rel="canonical" href="https://evil.example/"><script type="application/ld+json">bad</script></textarea>',
    '<p>&lt;title&gt;plain text&lt;/title&gt; <span>application/ld+json</span></p>',
  ].join('') : ''
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${entry.route} title</title><link rel="canonical" href="${entry.canonical}">${jsonLd}</head><body>${inert}<main>fixture</main></body></html>`
}

async function fixture(options = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'seo-artifact-'))
  for (const entry of routes) {
    const target = path.join(root, entry.file)
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(target, htmlFor(entry, options))
  }
  const locations = routes.map(entry => `<url><loc>${entry.canonical}</loc></url>`).join('')
  await writeFile(path.join(root, 'sitemap.xml'), `<?xml version="1.0"?><urlset>${locations}</urlset>`)
  return root
}

function run(root, args = [root]) {
  return spawnSync(process.execPath, [verifier, ...args], { cwd: repoRoot, encoding: 'utf8' })
}

async function withFixture(action, options) {
  const root = await fixture(options)
  try { await action(root) } finally { await rm(root, { recursive: true, force: true }) }
}

async function mutateFile(root, relativePath, transform) {
  const target = path.join(root, relativePath)
  const { readFile } = await import('node:fs/promises')
  await writeFile(target, transform(await readFile(target, 'utf8')))
}

async function rejectsMutation(label, relativePath, transform, expected) {
  await withFixture(async root => {
    await mutateFile(root, relativePath, transform)
    const result = run(root)
    assert.notEqual(result.status, 0, `${label} unexpectedly passed\n${result.stdout}`)
    assert.match(result.stderr, expected)
  })
}

test('accepts the complete fixed SEO artifact matrix and ignores inert decoys', async () => {
  await withFixture(async root => {
    const result = run(root)
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /Verified SEO artifact: 13 routes, 7 JSON-LD documents, 14 graph entities/)
  }, { decoys: true })
})

test('requires an explicit site root argument', () => {
  const result = run(undefined, [])
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /usage: node scripts\/verify-seo-artifact\.mjs <siteRoot>/i)
})

test('rejects a missing exact route artifact', async () => withFixture(async root => {
  await rm(path.join(root, 'about.html'))
  const result = run(root)
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /missing route artifact: about\.html/)
}))

test('rejects duplicate or stale canonical despite expected-string decoys', async () => rejectsMutation(
  'duplicate canonical', 'about.html',
  html => html.replace('</head>', '<link rel="canonical" href="https://stale.example/about"></head>').replace('<body>', '<body><!-- https://www.breadlab.ai/about --><p>https://www.breadlab.ai/about</p>'),
  /about\.html.*exactly one head canonical.*found 2/i,
))

test('rejects a stale canonical hidden by comment, body, and template decoys', async () => rejectsMutation(
  'stale canonical', 'about.html',
  html => html.replace(`href="${aboutUrl}"`, 'href="https://stale.example/about"').replace('<body>', `<body><!-- <link rel="canonical" href="${aboutUrl}"> --><template><link rel="canonical" href="${aboutUrl}"></template><p>${aboutUrl}</p>`),
  /about\.html.*canonical.*expected.*https:\/\/www\.breadlab\.ai\/about/i,
))

test('rejects malformed executable JSON-LD', async () => rejectsMutation(
  'malformed JSON-LD', 'index.html',
  html => html.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, '<script type="application/ld+json">{broken</script>'),
  /index\.html.*JSON-LD.*valid JSON/i,
))

test('rejects duplicate executable JSON-LD', async () => rejectsMutation(
  'duplicate JSON-LD', 'index.html',
  html => html.replace('</head>', '<script type="application/ld+json">{"@graph":[]}</script></head>'),
  /index\.html.*exactly 1 executable JSON-LD.*found 2/i,
))

test('rejects wrong JSON-LD graph type', async () => rejectsMutation(
  'wrong graph type', 'index.html', html => html.replace('"WebSite"', '"WebPage"'),
  /index\.html.*graph types.*WebSite.*Organization/i,
))

test('rejects wrong JSON-LD graph cardinality', async () => rejectsMutation(
  'wrong graph cardinality', 'about.html', html => html.replace(/,"@graph":\[/, ',"@graph":[{"@type":"Person"},'),
  /about\.html.*graph.*exactly 2 entities/i,
))

test('rejects missing post author identity', async () => rejectsMutation(
  'missing author', routes[8].file, html => html.replace(/,"author":\{[^}]+\}/, ''),
  /author.*object/i,
))

test('rejects wrong post author identity', async () => rejectsMutation(
  'wrong author identity', routes[8].file, html => html.replace(personId, `${aboutUrl}#other`),
  /author @id.*https:\/\/www\.breadlab\.ai\/about#person/i,
))

test('rejects fabricated dateModified', async () => rejectsMutation(
  'fabricated modified date', routes[8].file, html => html.replace('"datePublished":', '"dateModified":"2026-11-29T00:00:00+09:00","datePublished":'),
  /dateModified must be absent/i,
))

test('rejects post JSON-LD canonical mismatch', async () => rejectsMutation(
  'post canonical mismatch', routes[8].file, html => html.replace(`"url":"${routes[8].canonical}"`, '"url":"https://www.breadlab.ai/blog/wrong"'),
  /BlogPosting\.url.*canonical/i,
))

test('rejects breadcrumb final-item mismatch', async () => rejectsMutation(
  'breadcrumb mismatch', routes[8].file, html => html.replace(`"position":3,"item":"${routes[8].canonical}"`, '"position":3,"item":"https://www.breadlab.ai/blog/wrong"'),
  /breadcrumb final item.*canonical/i,
))

test('rejects missing title', async () => rejectsMutation(
  'missing title', 'guides/index.html', html => html.replace(/<title>[^<]*<\/title>/, ''),
  /guides\/index\.html.*exactly one nonempty head title.*found 0/i,
))

test('rejects duplicate title', async () => rejectsMutation(
  'duplicate title', 'guides/index.html', html => html.replace('</head>', '<title>duplicate</title></head>'),
  /guides\/index\.html.*exactly one nonempty head title.*found 2/i,
))

test('rejects exact queryless blog pagination loc but ignores comment and plain-text decoys', async () => withFixture(async root => {
  await mutateFile(root, 'sitemap.xml', xml => xml.replace('</urlset>', '<!-- <loc>https://www.breadlab.ai/blog/page8/</loc> --><note>&lt;loc&gt;https://www.breadlab.ai/blog/page9/&lt;/loc&gt;</note><url><loc>https://www.breadlab.ai/blog/page2/</loc></url></urlset>'))
  const result = run(root)
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /sitemap\.xml.*blog pagination URL.*page2/i)
  assert.doesNotMatch(result.stderr, /page8|page9/)
}))

test('rejects a route symlink', async () => withFixture(async root => {
  await rm(path.join(root, 'about.html'))
  await symlink('index.html', path.join(root, 'about.html'))
  const result = run(root)
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /about\.html.*regular non-symlink file/i)
}))

test('rejects a special route file', { skip: process.platform === 'win32' }, async () => withFixture(async root => {
  await rm(path.join(root, 'about.html'))
  const fifo = spawnSync('mkfifo', [path.join(root, 'about.html')], { encoding: 'utf8' })
  assert.equal(fifo.status, 0, fifo.stderr)
  const result = run(root)
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /about\.html.*regular non-symlink file/i)
}))

test('rejects an oversized route artifact before parsing', async () => withFixture(async root => {
  await writeFile(path.join(root, 'about.html'), Buffer.alloc(2 * 1024 * 1024 + 1, 0x61))
  const result = run(root)
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /about\.html.*maximum size.*2097152 bytes/i)
}))
