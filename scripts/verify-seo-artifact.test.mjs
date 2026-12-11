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
      { '@type': 'WebSite', '@id': `${origin}/#website`, url: entry.canonical, name: 'Bread Lab', publisher: { '@id': `${origin}/#organization` } },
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
    assert.match(result.stdout, /Data Atlas output absent; not certified/i)
  }, { decoys: true })
})

test('runs the Data Atlas gate when a data-artifacts authority is present', async () => withFixture(async root => {
  await mkdir(path.join(root, 'data-artifacts'))
  const result = run(root)
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /Data Atlas SEO verification failed|service cardinality/i)
}))

for (const [label, relativePath, transform, expected] of [
  ['plaintext before the document', 'index.html', html => `<plaintext>${html}`, /unsupported plaintext/i],
  ['plaintext in the body before metadata-shaped text', 'index.html', html => html.replace('<main>fixture</main>', '<plaintext><title>stale</title><link rel="canonical" href="https://evil.example/">'), /unsupported plaintext/i],
  ['head before html', 'about.html', html => html.replace('<html lang="ko"><head>', '<head></head><html lang="ko"><head>'), /head.*before.*html|expected.*html/i],
  ['head after body', 'about.html', html => html.replace('</body>', '</body><head></head>'), /head.*after.*body|expected.*html/i],
  ['duplicate html', 'about.html', html => html.replace('<html lang="ko">', '<html lang="ko"><html>'), /duplicate|unexpected.*html/i],
  ['duplicate head', 'about.html', html => html.replace('</head>', '</head><head></head>'), /duplicate|unexpected.*head/i],
  ['duplicate body', 'about.html', html => html.replace('</body>', '</body><body></body>'), /duplicate|unexpected.*body/i],
  ['unclosed html', 'about.html', html => html.replace('</html>', ''), /unclosed.*html/i],
  ['unclosed head', 'about.html', html => html.replace('</head>', ''), /body.*head|unclosed.*head/i],
  ['misordered body and head close', 'about.html', html => html.replace('</head><body>', '<body></head>'), /body.*head|mismatched|unexpected/i],
  ['text before root', 'about.html', html => `ordinary text${html}`, /text.*outside.*html/i],
  ['element before root', 'about.html', html => `<div></div>${html}`, /element.*outside.*html|expected.*html/i],
  ['text after root', 'about.html', html => `${html}ordinary text`, /text.*outside.*html/i],
  ['element after root', 'about.html', html => `${html}<div></div>`, /element.*outside.*html|after.*html/i],
  ['canonical after body begins', 'about.html', html => html.replace('<body>', `<body><link rel="canonical" href="${aboutUrl}">`), /canonical.*head|metadata.*body/i],
  ['title after body begins', 'about.html', html => html.replace('<body>', '<body><title>stale</title>'), /title.*head|metadata.*body/i],
  ['div head breakout around real metadata', 'about.html', html => html.replace('<title>', '<div id="head-break"><title>').replace('</head>', '</div></head>'), /unsupported element <div> in generated head/i],
  ['paragraph head breakout', 'about.html', html => html.replace('<title>', '<p><title>'), /unsupported element <p> in generated head/i],
  ['body-starting ordinary element in head', 'about.html', html => html.replace('<title>', '<main><title>'), /unsupported element <main> in generated head/i],
  ['ordinary text in head', 'about.html', html => html.replace('<title>', 'body text<title>'), /unsupported ordinary text in generated head/i],
  ['unexpected standalone closing tag in head', 'about.html', html => html.replace('<title>', '</div><title>'), /unsupported closing element <\/div> in generated head/i],
  ['frameset replacing body', 'about.html', html => html.replace('<body><main>fixture</main></body>', '<frameset></frameset>'), /unsupported frameset/i],
  ['malformed raw less-than', 'about.html', html => html.replace('fixture', 'fixture < prose'), /malformed.*tag|raw.*</i],
]) {
  test(`rejects generated HTML boundary mutation: ${label}`, async () => rejectsMutation(label, relativePath, transform, expected))
}

test('allows one leading BOM plus comments and whitespace around the explicit document', async () => withFixture(async root => {
  await mutateFile(root, 'about.html', html => `\uFEFF \n<!-- before -->${html}<!-- after -->\n`)
  const result = run(root)
  assert.equal(result.status, 0, result.stderr)
}))

test('rejects alternate HTML comment endings before collecting metadata', async () => rejectsMutation(
  'alternate HTML comment ending', 'about.html',
  html => html.replace(
    `<link rel="canonical" href="${aboutUrl}">`,
    `<!-- scanner-hidden --!><link rel="canonical" href="https://evil.example/about"><!-- --><link rel="canonical" href="${aboutUrl}">`,
  ),
  /about\.html.*unsupported HTML comment ending/i,
))

test('rejects metadata-shaped decoys when the real head metadata is stale', async () => rejectsMutation(
  'stale metadata with decoys', 'about.html',
  html => html
    .replace(`href="${aboutUrl}"`, 'href="https://stale.example/about"')
    .replace('</body>', `<template><link rel="canonical" href="${aboutUrl}"><title>decoy</title></template><!-- <link rel="canonical" href="${aboutUrl}"> --></body>`),
  /about\.html.*canonical.*expected/i,
))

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

for (const [label, transform, expected] of [
  ['wrong context', html => html.replace('"@context":"https://schema.org"', '"@context":"http://schema.org"'), /@context must be exactly https:\/\/schema\.org/i],
  ['missing website id', html => html.replace(`"@id":"${origin}/#website",`, ''), /WebSite\.@id.*#website/i],
  ['wrong website URL', html => html.replace(`"url":"${origin}/"`, '"url":"https://www.breadlab.ai/home"'), /WebSite\.url.*canonical/i],
  ['wrong website name', html => html.replace('"name":"Bread Lab"', '"name":"Other"'), /WebSite\.name.*Bread Lab/i],
  ['wrong website publisher id', html => html.replace(`"publisher":{"@id":"${origin}/#organization"}`, '"publisher":{"@id":"https://www.breadlab.ai/#other"}'), /WebSite\.publisher.*#organization/i],
  ['missing organization id', html => html.replace(`"@id":"${origin}/#organization","name":"Bread Lab"`, '"name":"Bread Lab"'), /Organization\.@id.*#organization/i],
  ['wrong organization URL', html => html.replace(`"name":"Bread Lab","url":"${origin}/"`, '"name":"Bread Lab","url":"https://www.breadlab.ai/about"'), /Organization\.url.*https:\/\/www\.breadlab\.ai\//i],
]) {
  test(`rejects home identity mutation: ${label}`, async () => rejectsMutation(label, 'index.html', transform, expected))
}

for (const [label, transform, expected] of [
  ['wrong profile id', html => html.replace(`${aboutUrl}#profile`, `${aboutUrl}#other`), /ProfilePage\.@id.*#profile/i],
  ['wrong profile URL', html => html.replace(`"url":"${aboutUrl}"`, '"url":"https://www.breadlab.ai/about/other"'), /ProfilePage\.url.*canonical/i],
  ['wrong main entity', html => html.replace(`"mainEntity":{"@id":"${personId}"}`, '"mainEntity":{"@id":"https://www.breadlab.ai/about#other"}'), /ProfilePage\.mainEntity.*#person/i],
  ['missing person id', html => html.replace(`"@id":"${personId}","name"`, '"name"'), /Person\.@id.*#person/i],
  ['wrong person name', html => html.replace(`"name":"${authorName}"`, '"name":"Other"'), /Person\.name.*김준우/i],
  ['wrong person URL', html => html.replace(`"name":"${authorName}","url":"${aboutUrl}"`, `"name":"${authorName}","url":"${origin}/"`), /Person\.url.*about/i],
]) {
  test(`rejects About identity mutation: ${label}`, async () => rejectsMutation(label, 'about.html', transform, expected))
}

for (const [label, transform, expected] of [
  ['wrong article id', (html, entry) => html.replace(`${entry.canonical}#article`, `${entry.canonical}#other`), /BlogPosting\.@id.*#article/i],
  ['wrong main entity', (html, entry) => html.replace(`"mainEntityOfPage":{"@type":"WebPage","@id":"${entry.canonical}"}`, `"mainEntityOfPage":{"@type":"WebPage","@id":"${origin}/wrong"}`), /mainEntityOfPage.*canonical/i],
  ['wrong publisher type', html => html.replace('"publisher":{"@type":"Organization"', '"publisher":{"@type":"Person"'), /publisher @type.*Organization/i],
  ['wrong publisher id', html => html.replace(`"publisher":{"@type":"Organization","@id":"${origin}/#organization"`, `"publisher":{"@type":"Organization","@id":"${origin}/#other"`), /publisher @id.*#organization/i],
  ['wrong publisher URL', html => html.replace(`"name":"Bread Lab","url":"${origin}/"`, `"name":"Bread Lab","url":"${origin}/wrong"`), /publisher url.*https:\/\/www\.breadlab\.ai\//i],
  ['wrong breadcrumb id', (html, entry) => html.replace(`${entry.canonical}#breadcrumb`, `${entry.canonical}#other`), /BreadcrumbList\.@id.*#breadcrumb/i],
]) {
  test(`rejects post identity mutation: ${label}`, async () => {
    const entry = routes[8]
    await rejectsMutation(label, entry.file, html => transform(html, entry), expected)
  })
}

for (const [label, relativePath, transform, expected] of [
  ['reported home identity bundle', 'index.html', html => html
    .replace(`"@id":"${origin}/#website",`, '')
    .replace(`"@id":"${origin}/#organization","name":"Bread Lab"`, '"name":"Bread Lab"')
    .replace(`"name":"Bread Lab","url":"${origin}/"`, `"name":"Bread Lab","url":"${origin}/wrong"`), /WebSite\.@id|Organization\.@id|Organization\.url/i],
  ['reported About identity bundle', 'about.html', html => html
    .replace(`${aboutUrl}#profile`, `${aboutUrl}#wrong`)
    .replace(`"url":"${aboutUrl}"`, `"url":"${origin}/wrong"`)
    .replace(`"mainEntity":{"@id":"${personId}"}`, `"mainEntity":{"@id":"${origin}/wrong#person"}`), /ProfilePage\.@id|ProfilePage\.url|ProfilePage\.mainEntity/i],
  ['reported post identity bundle', routes[8].file, html => html
    .replace(`${routes[8].canonical}#article`, `${routes[8].canonical}#wrong`)
    .replace(`${routes[8].canonical}#breadcrumb`, `${routes[8].canonical}#wrong`)
    .replace('"publisher":{"@type":"Organization"', '"publisher":{"@type":"Person"'), /BlogPosting\.@id|BreadcrumbList\.@id|publisher @type/i],
]) {
  test(`rejects ${label} with identity-specific failures`, async () => rejectsMutation(label, relativePath, transform, expected))
}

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
  await mutateFile(root, 'sitemap.xml', xml => xml.replace('</urlset>', '<!-- <loc>https://www.breadlab.ai/blog/page8/</loc> --><url><loc>https://www.breadlab.ai/blog/page2/</loc><lastmod>&lt;loc&gt;https://www.breadlab.ai/blog/page9/&lt;/loc&gt;</lastmod></url></urlset>'))
  const result = run(root)
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /sitemap\.xml.*blog pagination URL.*page2/i)
  assert.doesNotMatch(result.stderr, /page8|page9/)
}))

for (const [label, transform, expected] of [
  ['loc outside url', xml => xml.replace(`<url><loc>${routes[0].canonical}</loc></url>`, `<note><loc>${routes[0].canonical}</loc></note>`), /urlset.*direct url children|unexpected.*note/i],
  ['duplicate route loc', xml => xml.replace('</urlset>', `<url><loc>${routes[1].canonical}</loc></url></urlset>`), /duplicate.*location.*https:\/\/www\.breadlab\.ai\/about/i],
  ['URL without loc', xml => xml.replace(`<url><loc>${routes[0].canonical}</loc></url>`, '<url><lastmod>2026-11-29</lastmod></url>'), /url.*exactly one direct loc.*found 0/i],
  ['URL with multiple locs', xml => xml.replace(`<url><loc>${routes[0].canonical}</loc></url>`, `<url><loc>${routes[0].canonical}</loc><loc>${routes[1].canonical}</loc></url>`), /url.*exactly one direct loc.*found 2/i],
  ['nested loc decoy', xml => xml.replace(`<url><loc>${routes[0].canonical}</loc></url>`, `<url><note><loc>${routes[0].canonical}</loc></note></url>`), /url.*standard direct children|unexpected.*note/i],
  ['comment-only loc', xml => xml.replace(`<url><loc>${routes[0].canonical}</loc></url>`, `<url><!-- <loc>${routes[0].canonical}</loc> --></url>`), /url.*exactly one direct loc.*found 0/i],
  ['unbalanced structure', xml => xml.replace('</url></urlset>', '</urlset>'), /mismatched|unclosed/i],
  ['unknown entity', xml => xml.replace(routes[0].canonical, `${origin}/?x=&copy;`), /unknown or malformed XML entity/i],
  ['numeric entity', xml => xml.replace(routes[0].canonical, `${origin}/?x=&#47;`), /unknown or malformed XML entity/i],
  ['malformed entity', xml => xml.replace(routes[0].canonical, `${origin}/?x=&amp`), /unknown or malformed XML entity/i],
]) {
  test(`rejects malformed sitemap structure: ${label}`, async () => withFixture(async root => {
    await mutateFile(root, 'sitemap.xml', transform)
    const result = run(root)
    assert.notEqual(result.status, 0, `${label} unexpectedly passed`)
    assert.match(result.stderr, expected)
  }))
}

test('accepts sitemap root attributes, standard URL siblings, declarations, comments, and predefined entities', async () => withFixture(async root => {
  await mutateFile(root, 'sitemap.xml', xml => xml
    .replace('<urlset>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">')
    .replace('<url><loc>https://www.breadlab.ai/</loc></url>', '<!-- generated --><url><loc>https://www.breadlab.ai/?a=1&amp;b=2</loc><lastmod>2026-11-29</lastmod><changefreq>daily</changefreq><priority>1.0</priority></url>')
    .replace('<url><loc>https://www.breadlab.ai/guides/</loc></url>', '<url><loc>https://www.breadlab.ai/</loc></url><url><loc>https://www.breadlab.ai/guides/</loc></url>'))
  const result = run(root)
  assert.equal(result.status, 0, result.stderr)
}))

test('rejects sitemap element floods at a fixed parser ceiling', async () => withFixture(async root => {
  const flood = '<lastmod/>'.repeat(50_000)
  await writeFile(path.join(root, 'sitemap.xml'), `<urlset><url><loc>https://example.test/</loc>${flood}</url></urlset>`)
  const result = run(root)
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /maximum element count.*50000/i)
}))

test('rejects sitemap URL floods at a fixed parser ceiling', async () => withFixture(async root => {
  const flood = Array.from({ length: 10_001 }, (_, index) => `<url><loc>https://example.test/${index}</loc></url>`).join('')
  await writeFile(path.join(root, 'sitemap.xml'), `<urlset>${flood}</urlset>`)
  const result = run(root)
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /maximum URL count.*10000/i)
}))

for (const [label, field, content, expected] of [
  ['oversized loc', 'loc', 'x'.repeat(8 * 1024 + 1), /loc.*maximum text length.*8192/i],
  ['oversized lastmod', 'lastmod', 'x'.repeat(1024 + 1), /lastmod.*maximum text length.*1024/i],
]) {
  test(`rejects sitemap ${label} before unbounded accumulation`, async () => withFixture(async root => {
    await mutateFile(root, 'sitemap.xml', xml => xml.replace(
      `<loc>${routes[0].canonical}</loc>`,
      field === 'loc' ? `<loc>${content}</loc>` : `<loc>${routes[0].canonical}</loc><${field}>${content}</${field}>`,
    ))
    const result = run(root)
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, expected)
  }))
}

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
