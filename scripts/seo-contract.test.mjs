#!/usr/bin/env node

import assert from 'node:assert/strict'
import { access, readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

async function source(relativePath) {
  return readFile(path.join(repoRoot, relativePath), 'utf8')
}

function withoutComments(text) {
  return text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/{%\s*comment\s*%}[\s\S]*?{%\s*endcomment\s*%}/g, '')
}

function frontMatter(text, relativePath) {
  const normalized = text.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n')
  assert.ok(normalized.startsWith('---\n'), `${relativePath} must start with front matter`)
  const end = normalized.indexOf('\n---\n', 4)
  assert.notEqual(end, -1, `${relativePath} must close front matter`)
  return normalized.slice(4, end)
}

function assertTopLevelField(yaml, field, relativePath) {
  assert.match(yaml, new RegExp(`^${field}:\\s*\\S.+$`, 'm'), `${relativePath} must define ${field}`)
}

function assertSection(text, heading, relativePath) {
  assert.match(text, new RegExp(`^##\\s+${heading}\\s*$`, 'm'), `${relativePath} must contain the ${heading} section`)
}

test('audit parser rejects unclosed front matter and preserves explicit top-level keys', async () => {
  const { parseFrontMatter } = await import('./audit-blog-seo.mjs')
  assert.throws(
    () => parseFrontMatter('---\ntitle: Broken\nbody', '_posts/broken.md'),
    /_posts\/broken\.md.*closed front matter fence/i,
  )
  const parsed = parseFrontMatter([
    '---',
    'title: "A: safe title"',
    'author: 김준우',
    'tags: [seo, audit]',
    'nested:',
    '  author: decoy',
    '---',
    'body',
  ].join('\n'), '_posts/good.md')
  assert.equal(parsed.title, '"A: safe title"')
  assert.equal(parsed.author, '김준우')
  assert.equal(parsed.tags, '[seo, audit]')
})

test('audit summary reports every field and sorts missing paths deterministically', async () => {
  const { summarizePosts } = await import('./audit-blog-seo.mjs')
  const result = summarizePosts([
    {
      path: '_posts/z.md',
      source: '---\ntitle: Z\ndate: 2026-01-01\ndescription: z\ncategories: [z]\ntags: []\nauthor:\n---\nz',
    },
    {
      path: '_posts/a.md',
      source: '---\ntitle: A\ndate: 2026-01-01\ndescription: a\ncategories: [a]\ntags: [a]\nauthor: Kim\nlast_modified_at: 2026-01-02\nfeatured_image: /a.jpg\n---\na',
    },
  ])
  assert.deepEqual(result, {
    totalPosts: 2,
    missing: {
      date: 0,
      description: 0,
      categories: 0,
      tags: 1,
      author: 1,
      last_modified_at: 1,
      featured_image: 1,
    },
    missingPaths: {
      date: [],
      description: [],
      categories: [],
      tags: ['_posts/z.md'],
      author: ['_posts/z.md'],
      last_modified_at: ['_posts/z.md'],
      featured_image: ['_posts/z.md'],
    },
  })
})

test('config defines one publisher and a default explicit post author', async () => {
  const config = (await source('_config.yml')).replace(/^\s*#.*$/gm, '')
  assert.match(config, /^publisher:\s*\n(?:^[ \t]+\S.*\n?)+/m, '_config.yml must define publisher metadata')
  assert.match(config, /^author:\s*\n(?:^[ \t]+\S.*\n?)+/m, '_config.yml must define author metadata')
  assert.match(
    config,
    /-\s+scope:\s*\n\s+path:\s*["']?["']?\s*\n\s+type:\s*["']?posts["']?\s*\n\s+values:\s*\n(?:(?!\n\s*-\s+scope:)[\s\S])*?\n\s+author:\s*["']?김준우["']?\s*(?:\n|$)/,
    '_config.yml post defaults must define the explicit author 김준우',
  )
})

test('default layout invokes the page-type structured-data include', async () => {
  const layout = withoutComments(await source('_layouts/default.html'))
  try {
    await access(path.join(repoRoot, '_includes/structured-data.html'))
  } catch (error) {
    assert.fail(`missing required structured-data include _includes/structured-data.html: ${error.code}`)
  }
  assert.match(layout, /{%\s*include\s+structured-data\.html\s*%}/, '_layouts/default.html must render structured-data.html')
  const include = withoutComments(await source('_includes/structured-data.html'))
  for (const pageType of ['WebSite', 'Organization', 'ProfilePage', 'Person', 'BlogPosting', 'BreadcrumbList']) {
    assert.ok(include.includes(pageType), `_includes/structured-data.html must implement ${pageType}`)
  }
  assert.match(include, /\|\s*jsonify\b/, 'structured data must JSON-encode dynamic values with jsonify')
})

test('post layout renders trust metadata, conditional review date, author card, and related guide', async () => {
  const layout = withoutComments(await source('_layouts/post.html'))
  assert.match(layout, /class=["'][^"']*post-byline/, 'post layout must render a visible byline')
  assert.match(layout, /page\.author/, 'post byline must render page.author')
  assert.match(layout, /page\.(?:categories|category)/, 'post byline must render categories')
  assert.match(layout, /page\.tags/, 'post byline must render tags')
  assert.match(layout, /{%\s*if\s+page\.last_modified_at\s*%}[\s\S]*?최종 (?:검토|수정)[\s\S]*?{%\s*endif\s*%}/, 'last_modified_at must be visible only inside its Liquid condition')
  assert.match(layout, /class=["'][^"']*author-card/, 'post layout must render an author card')
  assert.match(layout, /href=["'][^"']*\/about\/?["']/, 'author card must link to About')
  assert.match(layout, /class=["'][^"']*related-guide/, 'post layout must render a related guide')
})

test('About states the human author, bounded AI role, and review/correction policy', async () => {
  const about = await source('_pages/about.md')
  for (const expectation of [/김준우/, /AI[^\n]*(?:보조|지원|도움)/, /사람[^\n]*(?:검토|확인|책임)/, /(?:정정|수정)[^\n]*(?:원칙|정책|제보)/]) {
    assert.match(about, expectation, `_pages/about.md must satisfy ${expectation}`)
  }
})

const guides = [
  ['_pages/guide-ai-agent-operations.md', '/guides/ai-agent-operations/', 'AI 에이전트 운영과 보안'],
  ['_pages/guide-development-infrastructure.md', '/guides/development-infrastructure/', '개발·인프라 운영'],
  ['_pages/guide-security-response.md', '/guides/security-response/', '보안 대응과 검증'],
  ['_pages/guide-work-benefits.md', '/guides/work-benefits/', '일·채용·기업 복지'],
  ['_pages/guide-revenue-products.md', '/guides/revenue-products/', '수익실험과 제품 운영'],
]

test('five topic guide sources define stable routes and useful navigation sections', async () => {
  for (const [relativePath, permalink, title] of guides) {
    let text
    try {
      text = await source(relativePath)
    } catch (error) {
      assert.fail(`missing required guide source ${relativePath}: ${error.code}`)
    }
    const metadata = frontMatter(text, relativePath)
    assert.match(metadata, new RegExp(`^title:\\s*["']?${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']?\\s*$`, 'm'), `${relativePath} must use its topic title`)
    assert.match(metadata, new RegExp(`^permalink:\\s*["']?${permalink.replaceAll('/', '\\/')}["']?\\s*$`, 'm'), `${relativePath} must use ${permalink}`)
    assertTopLevelField(metadata, 'description', relativePath)
    for (const heading of ['범위', '처음 읽을 글', '핵심 가이드', '최신 글', '관련 태그']) assertSection(text, heading, relativePath)
  }
})

const representativePosts = [
  ['_posts/2026-11-28-agentcore-hooks-fail-closed.md', '/guides/ai-agent-operations/'],
  ['_posts/2026-11-28-nginx-http2-active-path-patch-verification.md', '/guides/development-infrastructure/'],
  ['_posts/2026-11-28-xen-orchestra-breach-recovery.md', '/guides/security-response/'],
  ['_posts/2026-11-28-short-term-parental-leave-guide.md', '/guides/work-benefits/'],
  ['_posts/2026-10-17-kkorinote-first-app-revenue-experiment.md', '/guides/revenue-products/'],
]

test('one fixed representative post per lane is answer-first and links its guide', async () => {
  for (const [relativePath, guide] of representativePosts) {
    const post = await source(relativePath)
    assertSection(post, '핵심 답변', relativePath)
    assert.match(post, /^##\s+(?:적용 범위|사실 경계|적용 범위와 사실 경계)\s*$/m, `${relativePath} must state its scope or fact boundary`)
    assertSection(post, '지금 해야 할 일', relativePath)
    assert.match(post, new RegExp(`\\([^)]*${guide.replaceAll('/', '\\/')}[^)]*\\)`), `${relativePath} must link ${guide}`)
  }
})

test('pagination sources opt out of jekyll-sitemap', async () => {
  const config = (await source('_config.yml')).replace(/^\s*#.*$/gm, '')
  assert.match(
    config,
    /-\s+scope:\s*\n\s+path:\s*["']?blog\/page["']?\s*\n\s+values:\s*\n\s+sitemap:\s*false\s*(?:\n|$)/,
    '_config.yml must set sitemap: false for the blog/page pagination path',
  )
})

test('IndexNow module exists and rejects unsafe submissions before fetch', async () => {
  const modulePath = path.join(repoRoot, 'scripts/indexnow.mjs')
  try {
    await access(modulePath)
  } catch (error) {
    assert.fail(`missing required IndexNow module scripts/indexnow.mjs: ${error.code}`)
  }
  const { submitIndexNow } = await import(pathToFileURL(modulePath))
  assert.equal(typeof submitIndexNow, 'function', 'scripts/indexnow.mjs must export submitIndexNow')
  let fetchCalls = 0
  const fetch = async () => { fetchCalls += 1; throw new Error('network must not run') }
  await assert.rejects(
    submitIndexNow({ host: 'www.breadlab.ai', key: '', keyLocation: '', urlList: ['http://evil.example/post'], fetch }),
    /key|https|host/i,
  )
  assert.equal(fetchCalls, 0, 'invalid IndexNow input must fail before fetch')
})
