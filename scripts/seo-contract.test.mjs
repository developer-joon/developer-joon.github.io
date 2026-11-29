#!/usr/bin/env node

import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const execFileAsync = promisify(execFile)

async function source(relativePath) {
  return readFile(path.join(repoRoot, relativePath), 'utf8')
}

function withoutFencedMarkdown(text) {
  const lines = text.replaceAll('\r\n', '\n').replaceAll('\r', '\n').split('\n')
  let fence = null
  return lines.map(line => {
    if (fence) {
      const closing = new RegExp(`^ {0,3}${fence.character}{${fence.length},}[ \\t]*$`)
      if (closing.test(line)) fence = null
      return ''
    }
    const opening = /^ {0,3}(`{3,}|~{3,})/.exec(line)
    if (!opening) return line
    fence = { character: opening[1][0], length: opening[1].length }
    return ''
  }).join('\n')
}

// Bounded source-contract sanitizer: remove only known regions that cannot
// satisfy visible-content contracts on this repository's Jekyll stack.
function liquidControlSource(text) {
  let sanitized = text.replace(/<!--[\s\S]*?-->/g, '')
  for (const block of ['comment', 'raw', 'capture']) {
    sanitized = sanitized.replace(new RegExp(`{%[-]?\\s*${block}\\b[\\s\\S]*?{%[-]?\\s*end${block}\\s*[-]?%}`, 'gi'), '')
  }
  return withoutFencedMarkdown(sanitized)
}

function sanitizeContractSource(text) {
  return liquidControlSource(text).replace(/{%[-]?\s*assign\b[\s\S]*?[-]?%}/gi, '')
}

function layoutContractSource(text) {
  return sanitizeContractSource(text)
}

function executableJsonLdSource(text) {
  const sanitized = sanitizeContractSource(text)
  return [...sanitized.matchAll(/<script\b(?=[^>]*\btype\s*=\s*["']application\/ld\+json["'])[^>]*>([\s\S]*?)<\/script\s*>/gi)]
    .map(match => match[1])
    .join('\n')
}

function withoutYamlComments(text) {
  return text.split(/\r?\n/).map(line => {
    let quote = null
    for (let index = 0; index < line.length; index += 1) {
      const character = line[index]
      if (quote) {
        if (character === quote && (quote === "'" || line[index - 1] !== '\\')) quote = null
      } else if (character === "'" || character === '"') {
        quote = character
      } else if (character === '#' && (index === 0 || /\s/.test(line[index - 1]))) {
        return line.slice(0, index).trimEnd()
      }
    }
    return line.trimEnd()
  }).join('\n')
}

function yamlScalar(value) {
  const trimmed = value.trim()
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

function topLevelBlocks(yaml, key) {
  const lines = yaml.split('\n')
  const starts = lines.flatMap((line, index) => line === `${key}:` ? [index] : [])
  return starts.map(start => {
    const endOffset = lines.slice(start + 1).findIndex(line => /^\S/.test(line))
    const end = endOffset === -1 ? lines.length : start + 1 + endOffset
    return lines.slice(start, end)
  })
}

function directMappingValues(block, key) {
  const childLines = block.slice(1).filter(line => line.trim() !== '')
  const indents = childLines.map(line => /^\s*/.exec(line)[0].length).filter(indent => indent > 0)
  const directIndent = Math.min(...indents)
  const expression = new RegExp(`^ {${directIndent}}${key}:\\s*(.*)$`)
  return childLines.flatMap(line => {
    const match = expression.exec(line)
    return match ? [yamlScalar(match[1])] : []
  })
}

function scssRule(sourceText, selector) {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const opening = new RegExp(`^${escapedSelector}[ \\t]*\\{`, 'm').exec(sourceText)
  assert.ok(opening, `css/style.scss must define a standalone ${selector} rule`)

  const bodyStart = sourceText.indexOf('{', opening.index) + 1
  let depth = 1
  for (let index = bodyStart; index < sourceText.length; index += 1) {
    if (sourceText[index] === '{') depth += 1
    if (sourceText[index] === '}') depth -= 1
    if (depth === 0) return sourceText.slice(bodyStart, index)
  }
  assert.fail(`css/style.scss must close the ${selector} rule`)
}

function hexRgb(hex, label) {
  const match = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex)
  assert.ok(match, `${label} must be a six-digit hex color`)
  return match.slice(1).map(channel => Number.parseInt(channel, 16) / 255)
}

function relativeLuminance(hex, label) {
  return hexRgb(hex, label)
    .map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
    .reduce((total, channel, index) => total + channel * [0.2126, 0.7152, 0.0722][index], 0)
}

function contrastRatio(foreground, background) {
  const luminances = [relativeLuminance(foreground, 'foreground'), relativeLuminance(background, 'background')]
    .sort((left, right) => right - left)
  return (luminances[0] + 0.05) / (luminances[1] + 0.05)
}

async function temporaryRepository() {
  assert.ok(process.env.TMPDIR, 'TMPDIR must point to the Hermes scratch directory')
  const root = await mkdtemp(path.join(process.env.TMPDIR, 'seo-audit-contract-'))
  await mkdir(path.join(root, '_posts'))
  return root
}

function completePost(title) {
  return [
    '---',
    `title: ${title}`,
    'date: 2026-01-01',
    'description: fixture',
    'categories: [fixture]',
    'tags: [fixture]',
    'author: Fixture Author',
    'last_modified_at: 2026-01-02',
    'featured_image: /fixture.jpg',
    '---',
    'body',
  ].join('\n')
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

function topLevelScalar(yaml, field, relativePath) {
  const values = [...yaml.matchAll(new RegExp(`^${field}:\\s*(.+?)\\s*$`, 'gm'))]
  assert.equal(values.length, 1, `${relativePath} must define exactly one top-level ${field}`)
  return yamlScalar(values[0][1])
}

function postTimestamp(yaml, relativePath) {
  const value = topLevelScalar(yaml, 'date', relativePath)
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?(?:\s*(Z|[+-]\d{2}:?\d{2}))?$/.exec(value)
  assert.ok(match, `${relativePath} must use a supported exact top-level date: ${value}`)

  const [, year, month, day, hour = '00', minute = '00', second = '00', zone] = match
  const parts = [year, month, day, hour, minute, second].map(Number)
  const localTimestamp = Date.UTC(parts[0], parts[1] - 1, parts[2], parts[3], parts[4], parts[5])
  const normalized = new Date(localTimestamp)
  assert.deepEqual(
    [normalized.getUTCFullYear(), normalized.getUTCMonth() + 1, normalized.getUTCDate(), normalized.getUTCHours(), normalized.getUTCMinutes(), normalized.getUTCSeconds()],
    parts,
    `${relativePath} must define a valid calendar date: ${value}`,
  )

  if (!zone || zone === 'Z') return localTimestamp
  const zoneMatch = /^([+-])(\d{2}):?(\d{2})$/.exec(zone)
  const offsetHours = Number(zoneMatch[2])
  const offsetMinutes = Number(zoneMatch[3])
  assert.ok(offsetHours <= 23 && offsetMinutes <= 59, `${relativePath} must define a valid timezone offset: ${value}`)
  const offset = (offsetHours * 60 + offsetMinutes) * 60_000
  return zoneMatch[1] === '+' ? localTimestamp - offset : localTimestamp + offset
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

test('audit treats a trailing YAML comment after an empty inline value as missing', async () => {
  const { parseFrontMatter, summarizePosts } = await import('./audit-blog-seo.mjs')
  const commentedEmptySource = '---\nauthor: # intentionally empty\n---\nbody'
  const commentedEmpty = parseFrontMatter(commentedEmptySource, '_posts/commented-empty.md')
  assert.deepEqual(summarizePosts([{ path: '_posts/commented-empty.md', source: commentedEmptySource }]).missingPaths.author, ['_posts/commented-empty.md'])
  assert.equal(commentedEmpty.author, '')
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

test('audit summary orders punctuation, ASCII case, and non-ASCII paths by UTF-16 code units', async () => {
  const { summarizePosts } = await import('./audit-blog-seo.mjs')
  const paths = ['_posts/é.md', '_posts/a.md', '_posts/한.md', '_posts/Z.md', '_posts/[draft].md', '_posts/A.md', '_posts/-first.md']
  const result = summarizePosts(paths.map(postPath => ({ path: postPath, source: '---\ntitle: fixture\n---\nbody' })))
  const expected = ['_posts/-first.md', '_posts/A.md', '_posts/Z.md', '_posts/[draft].md', '_posts/a.md', '_posts/é.md', '_posts/한.md']
  for (const field of ['date', 'description', 'categories', 'tags', 'author', 'last_modified_at', 'featured_image']) {
    assert.deepEqual(result.missingPaths[field], expected)
  }
})

test('audit CLI is byte-deterministic and excludes dot-prefixed post files', async () => {
  const root = await temporaryRepository()
  try {
    await writeFile(path.join(root, '_posts/z.md'), completePost('Z'))
    await writeFile(path.join(root, '_posts/.ignored.md'), '---\ntitle: must not be parsed')
    await writeFile(path.join(root, '_posts/a.markdown'), completePost('A'))

    const command = [path.join(repoRoot, 'scripts/audit-blog-seo.mjs'), root]
    const first = await execFileAsync(process.execPath, command, { encoding: 'utf8' })
    const second = await execFileAsync(process.execPath, command, { encoding: 'utf8' })

    assert.equal(first.stderr, '')
    assert.equal(second.stderr, '')
    assert.equal(second.stdout, first.stdout, 'repeated audit output must be byte-identical')
    const report = JSON.parse(first.stdout)
    assert.equal(report.totalPosts, 2, 'dot-prefixed posts must be excluded from the audit')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('audit CLI exits nonzero for malformed unclosed front matter', async () => {
  const root = await temporaryRepository()
  try {
    await writeFile(path.join(root, '_posts/broken.md'), '---\ntitle: Broken\nbody')
    await assert.rejects(
      execFileAsync(process.execPath, [path.join(repoRoot, 'scripts/audit-blog-seo.mjs'), root], { encoding: 'utf8' }),
      error => error.code !== 0 && /closed front matter fence/i.test(error.stderr),
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('audit CLI orders discovered punctuation, ASCII case, and non-ASCII names by UTF-16 code units', async () => {
  const root = await temporaryRepository()
  const names = ['é.md', 'a.md', '한.md', 'Z.md', '[draft].md', 'A.md', '-first.md']
  try {
    await Promise.all(names.map(name => writeFile(path.join(root, '_posts', name), '---\ntitle: fixture\n---\nbody')))
    const { stdout } = await execFileAsync(process.execPath, [path.join(repoRoot, 'scripts/audit-blog-seo.mjs'), root], { encoding: 'utf8' })
    assert.deepEqual(JSON.parse(stdout).missingPaths.author, [
      '_posts/-first.md',
      '_posts/A.md',
      '_posts/Z.md',
      '_posts/[draft].md',
      '_posts/a.md',
      '_posts/é.md',
      '_posts/한.md',
    ])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('sanitizeContractSource removes bounded inert decoys but preserves visible source', () => {
  const sourceText = [
    'visible identity and [guide](/guides/visible/)',
    '<!-- HTML_DECOY -->',
    '{% comment %}LIQUID_COMMENT_DECOY{% endcomment %}',
    '{% raw %}LIQUID_RAW_DECOY{% endraw %}',
    '```html',
    'FENCED_BACKTICK_DECOY',
    '```',
    '~~~liquid',
    'FENCED_TILDE_DECOY',
    '~~~',
    '{% capture hidden %}CAPTURE_DECOY{% endcapture %}',
    '{% assign hidden = "ASSIGN_DECOY" %}',
  ].join('\n')
  const sanitized = sanitizeContractSource(sourceText)
  assert.match(sanitized, /visible identity and \[guide\]\(\/guides\/visible\/\)/)
  for (const decoy of ['HTML_DECOY', 'LIQUID_COMMENT_DECOY', 'LIQUID_RAW_DECOY', 'FENCED_BACKTICK_DECOY', 'FENCED_TILDE_DECOY', 'CAPTURE_DECOY', 'ASSIGN_DECOY']) {
    assert.doesNotMatch(sanitized, new RegExp(decoy))
  }
})

test('layout contract input removes inert decoys and retains executable include and trust UI', () => {
  const sourceText = [
    '{%- comment -%}COMMENT_DECOY{%- endcomment -%}',
    '{% raw %}RAW_DECOY{% endraw %}',
    '{% capture hidden %}CAPTURE_DECOY{% endcapture %}',
    '{% assign hidden = "ASSIGN_DECOY" %}',
    '```liquid',
    'FENCED_DECOY',
    '```',
    '{% include structured-data.html %}',
    '<div class="post-byline">{{ page.author }}</div>',
    '<aside class="author-card"><a href="/about/">About</a></aside>',
    '<nav class="related-guide">Guide</nav>',
  ].join('\n')

  for (const layout of ['default', 'post']) {
    const sanitized = layoutContractSource(sourceText)
    assert.match(sanitized, /{%\s*include\s+structured-data\.html\s*%}/, `${layout} layout input must retain the executable include`)
    assert.match(sanitized, /class="post-byline"/, `${layout} layout input must retain visible trust UI`)
    for (const decoy of ['COMMENT_DECOY', 'RAW_DECOY', 'CAPTURE_DECOY', 'ASSIGN_DECOY', 'FENCED_DECOY']) {
      assert.doesNotMatch(sanitized, new RegExp(decoy), `${layout} layout input must strip ${decoy}`)
    }
  }
})

test('executableJsonLdSource ignores schema names outside executable JSON-LD script bodies', () => {
  const extracted = executableJsonLdSource([
    'WebSite in arbitrary prose',
    '{% assign hidden = \'"@type": "Organization"\' %}',
    '<!-- <script type="application/ld+json">{"@type": "Person"}</script> -->',
    '<script type="application/ld+json">{"@type": "BlogPosting"}</script>',
  ].join('\n'))
  assert.equal(extracted, '{"@type": "BlogPosting"}')
})

test('config defines one exact publisher, author identity, and post default author', async () => {
  const config = withoutYamlComments(await source('_config.yml'))
  const publisherBlocks = topLevelBlocks(config, 'publisher')
  assert.equal(publisherBlocks.length, 1, '_config.yml must define exactly one top-level publisher')
  assert.deepEqual(directMappingValues(publisherBlocks[0], 'name'), ['Bread Lab'], 'publisher name must be exactly Bread Lab')

  const authorBlocks = topLevelBlocks(config, 'author')
  assert.equal(authorBlocks.length, 1, '_config.yml must define exactly one top-level author metadata block')
  assert.deepEqual(directMappingValues(authorBlocks[0], 'name'), ['김준우(리아&서아파파)'], 'author name must use the approved identity')

  const defaultsBlocks = topLevelBlocks(config, 'defaults')
  assert.equal(defaultsBlocks.length, 1, '_config.yml must define one top-level defaults block')
  const defaults = defaultsBlocks[0].join('\n')
  const items = defaults.split(/(?=^  - scope:\s*$)/m).filter(item => /^  - scope:\s*$/m.test(item))
  const postItems = items.filter(item => /^ {6}path:\s*(?:["']{2})?\s*$/m.test(item) && /^ {6}type:\s*["']?posts["']?\s*$/m.test(item))
  assert.equal(postItems.length, 1, '_config.yml must define exactly one root posts default scope')
  const valuesIndex = postItems[0].search(/^ {4}values:\s*$/m)
  assert.notEqual(valuesIndex, -1, 'post defaults must define values')
  const values = postItems[0].slice(valuesIndex)
  const authors = [...values.matchAll(/^ {6}author:\s*(.*?)\s*$/gm)].map(match => yamlScalar(match[1]))
  assert.deepEqual(authors, ['김준우(리아&서아파파)'], 'post defaults author must use the exact approved identity')
})

test('default layout invokes the page-type structured-data include', async () => {
  const layout = layoutContractSource(await source('_layouts/default.html'))
  try {
    await access(path.join(repoRoot, '_includes/structured-data.html'))
  } catch (error) {
    assert.fail(`missing required structured-data include _includes/structured-data.html: ${error.code}`)
  }
  assert.match(layout, /{%\s*include\s+structured-data\.html\s*%}/, '_layouts/default.html must render structured-data.html')
  const include = executableJsonLdSource(await source('_includes/structured-data.html'))
  for (const pageType of ['WebSite', 'Organization', 'ProfilePage', 'Person', 'BlogPosting', 'BreadcrumbList']) {
    assert.match(include, new RegExp(`"@type"\\s*:\\s*"${pageType}"`), `_includes/structured-data.html must emit ${pageType} as a JSON-LD @type`)
  }
  assert.match(include, /\|\s*jsonify\b/, 'structured data must JSON-encode dynamic values with jsonify')
})

test('every dynamic JSON-LD interpolation uses script-safe JSON encoding', async () => {
  const include = executableJsonLdSource(await source('_includes/structured-data.html'))
  const interpolations = [...include.matchAll(/{{([\s\S]*?)}}/g)].map(match => match[1].trim())
  assert.ok(interpolations.length > 20, 'contract must inspect every dynamic JSON-LD interpolation')
  for (const interpolation of interpolations) {
    assert.match(
      interpolation,
      /\|\s*jsonify\b\s*\|\s*replace:\s*['"]<['"]\s*,\s*['"]\\u003c['"]\s*$/,
      `JSON-LD interpolation must JSON-encode then escape < for the HTML script parser: {{ ${interpolation} }}`,
    )
  }
})

test('every page.title HTML sink is context-escaped', async () => {
  const layouts = {
    '_layouts/default.html': {
      '<title> text': [/<title>[\s\S]*?<\/title>/g, 2],
      'twitter:title content attribute': [/<meta\s+name="twitter:title"\s+content="[^\n]*">/g, 2],
      'og:title content attribute': [/<meta\s+property="og:title"\s+content="[^\n]*"\s*\/>/g, 2],
      'data-page-title attribute': [/<div\s+class="page__content"\s+data-page-title="[^\n]*">/g, 2],
    },
    '_layouts/post.html': {
      'visible h1 text': [/<h1>[\s\S]*?<\/h1>/g, 1],
    },
  }

  for (const [relativePath, sinks] of Object.entries(layouts)) {
    const layout = layoutContractSource(await source(relativePath))
    const allTitleInterpolations = [...layout.matchAll(/{{\s*page\.title\b([\s\S]*?)}}/g)]
    const expectedTotal = Object.values(sinks).reduce((total, [, count]) => total + count, 0)
    assert.equal(allTitleInterpolations.length, expectedTotal, `${relativePath} page.title sink inventory changed`)
    for (const interpolation of allTitleInterpolations) {
      assert.match(interpolation[1], /\|\s*escape\s*$/, `${relativePath} page.title must be HTML-escaped: ${interpolation[0]}`)
    }
    for (const [sinkName, [expression, expectedCount]] of Object.entries(sinks)) {
      const regions = [...layout.matchAll(expression)].map(match => match[0])
      assert.equal(regions.length, 1, `${relativePath} must contain exactly one ${sinkName} region`)
      const titleInterpolations = [...regions[0].matchAll(/{{\s*page\.title\b([\s\S]*?)}}/g)]
      assert.equal(titleInterpolations.length, expectedCount, `${relativePath} ${sinkName} must contain ${expectedCount} escaped page.title branches`)
      for (const interpolation of titleInterpolations) {
        assert.match(interpolation[1], /\|\s*escape\s*$/, `${relativePath} ${sinkName} must HTML-escape page.title`)
      }
    }
  }
})

test('post layout renders trust metadata, conditional review date, author card, and related guide', async () => {
  const layout = layoutContractSource(await source('_layouts/post.html'))
  assert.match(layout, /class=["'][^"']*post-byline/, 'post layout must render a visible byline')
  assert.match(layout, /page\.author/, 'post byline must render page.author')
  assert.match(layout, /page\.(?:categories|category)/, 'post byline must render categories')
  assert.match(layout, /page\.tags/, 'post byline must render tags')
  assert.match(layout, /{%\s*if\s+page\.last_modified_at\s*%}[\s\S]*?최종 (?:검토|수정)[\s\S]*?{%\s*endif\s*%}/, 'last_modified_at must be visible only inside its Liquid condition')
  assert.match(layout, /class=["'][^"']*author-card/, 'post layout must render an author card')
  assert.match(layout, /href=["'][^"']*\/about\/?["']/, 'author card must link to About')
  assert.match(layout, /class=["'][^"']*related-guide/, 'post layout must render a related guide')
})

test('post layout context-escapes visible metadata and the generated related-guide URL', async () => {
  const layout = layoutContractSource(await source('_layouts/post.html'))
  assert.match(layout, /작성자\s*{{\s*page\.author\s*\|\s*escape\s*}}/, 'visible byline author must be HTML-escaped')
  assert.match(layout, /분류\s*{{\s*category\s*\|\s*escape\s*}}/, 'visible category text must be HTML-escaped')
  assert.match(layout, /#{{\s*tag\s*\|\s*escape\s*}}/, 'visible tag text must be HTML-escaped')
  assert.match(
    layout,
    /href=["']{{\s*page\.related_guide\s*\|\s*relative_url\s*\|\s*escape\s*}}["']/,
    'related-guide href must generate a site URL then HTML-attribute escape it',
  )
})

test('related guide validates the raw value against the exact internal guide prefix before URL generation', async () => {
  const layout = liquidControlSource(await source('_layouts/post.html'))
  assert.match(
    layout,
    /{%\s*assign\s+related_guide_prefix\s*=\s*page\.related_guide\s*\|\s*slice:\s*0,\s*8\s*%}[\s\S]*?{%\s*if\s+related_guide_prefix\s*==\s*["']\/guides\/["']\s*%}[\s\S]*?page\.related_guide\s*\|\s*relative_url\s*\|\s*escape/,
    'related_guide must pass an exact raw /guides/ prefix gate before relative_url is applied',
  )
})

test('post author card exposes the fixed biography only for the configured author', async () => {
  const layout = layoutContractSource(await source('_layouts/post.html'))
  const identityBranch = /{%\s*if\s+page\.author\s*==\s*site\.author\.name\s*%}([\s\S]*?){%\s*else\s*%}([\s\S]*?){%\s*endif\s*%}/.exec(layout)
  assert.ok(identityBranch, 'author card must branch on exact equality with site.author.name')
  assert.match(identityBranch[1], /class=["'][^"']*author-card/, 'configured author branch must render the author card')
  assert.match(identityBranch[1], /개발, 자동화, 인프라 운영과 수익모델 실험/, 'configured author branch must contain the fixed biography')
  assert.match(identityBranch[1], /href=["']\/about\/?["']/, 'configured author branch must link to About')
  assert.match(identityBranch[2], /class=["'][^"']*author-card/, 'override branch must render a neutral author card')
  assert.match(identityBranch[2], /{{\s*page\.author\s*\|\s*escape\s*}}/, 'override branch must show only the escaped override name')
  assert.doesNotMatch(identityBranch[2], /개발, 자동화, 인프라 운영과 수익모델 실험|href=["']\/about\/?["']/, 'override branch must not claim the configured author biography or About identity')
})

test('related guide uses navigation only after the internal route gate passes', async () => {
  const layout = liquidControlSource(await source('_layouts/post.html'))
  assert.match(
    layout,
    /{%\s*if\s+related_guide_prefix\s*==\s*["']\/guides\/["']\s*%}[\s\S]*?<nav\s+class=["'][^"']*related-guide[^"']*["'][\s\S]*?<a\b[\s\S]*?{%\s*else\s*%}[\s\S]*?<aside\s+class=["'][^"']*related-guide[^"']*["'][\s\S]*?{%\s*endif\s*%}/,
    'absent or invalid related-guide values must fall back to a non-navigation aside',
  )
})

test('About states the human author, bounded AI role, and review/correction policy', async () => {
  const about = sanitizeContractSource(await source('_pages/about.md'))
  for (const expectation of [/김준우\(리아&서아파파\)/, /AI[^\n]*(?:보조|지원|도움)/, /사람[^\n]*(?:검토|확인|책임)/, /(?:정정|수정)[^\n]*(?:원칙|정책|제보)/]) {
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

test('blog index introduces the evidence-first scope and links five exact topic cards', async () => {
  const blog = sanitizeContractSource(await source('blog/index.html'))
  assert.match(blog, /근거[^\n]*(?:검증|운영)|(?:검증|운영)[^\n]*근거/, 'blog index must describe Bread Lab as evidence-first')
  assert.match(blog, /Bread Lab/, 'blog index must identify Bread Lab')
  for (const [, route, title] of guides) {
    const escapedRoute = route.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const escapedTitle = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    assert.match(blog, new RegExp(`<a\\b[^>]*href=["']${escapedRoute}["'][^>]*>[\\s\\S]*?${escapedTitle}[\\s\\S]*?<\\/a>`), `blog index must link the ${title} card to ${route}`)
  }
  const cardLinks = [...blog.matchAll(/<a\b[^>]*class=["'][^"']*topic-card[^"']*["'][^>]*href=["']([^"']+)["']/g)].map(match => match[1])
  assert.deepEqual(cardLinks, guides.map(([, route]) => route), 'blog index must expose exactly five repository-owned topic cards')
})

test('guides index exposes one semantic list of all five topic lanes', async () => {
  const relativePath = '_pages/guides.md'
  const text = await source(relativePath)
  const metadata = frontMatter(text, relativePath)
  assert.match(metadata, /^permalink:\s*["']?\/guides\/["']?\s*$/m, `${relativePath} must use /guides/`)
  assertTopLevelField(metadata, 'title', relativePath)
  assertTopLevelField(metadata, 'description', relativePath)

  const renderedSource = sanitizeContractSource(text)
  assert.match(renderedSource, /<ul\b[^>]*class=["'][^"']*topic-grid--guides[^"']*["'][^>]*>/, `${relativePath} must use a semantic list wrapper`)
  const topicItems = [...renderedSource.matchAll(/<li\b[^>]*class=["'][^"']*topic-grid__item[^"']*["'][^>]*>[\s\S]*?<\/li>/g)]
  assert.equal(topicItems.length, guides.length, `${relativePath} must expose exactly five semantic topic items`)
  for (const [, route, title] of guides) {
    const escapedRoute = route.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const escapedTitle = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const links = [...renderedSource.matchAll(new RegExp(`<a\\b[^>]*href=["']${escapedRoute}["'][^>]*>[\\s\\S]*?${escapedTitle}[\\s\\S]*?<\\/a>`, 'g'))]
    assert.equal(links.length, 1, `${relativePath} must list ${title} exactly once`)
  }
})

test('topic text colors retain WCAG AA contrast on site card backgrounds', async () => {
  const styles = await source('css/style.scss')
  const settings = withoutYamlComments(await source('_data/settings.yml'))
  const setting = key => {
    const matches = [...settings.matchAll(new RegExp(`^\\s{2}${key}:\\s*["']?(#[\\da-fA-F]{6})["']?\\s*$`, 'gm'))]
    assert.equal(matches.length, 1, `_data/settings.yml must define exactly one ${key}`)
    return matches[0][1]
  }

  assert.match(styles, /^\$topic-card-eyebrow-color:\s*#1f6f9f;\s*$/m, 'topic eyebrows must use the deliberate darker accent')
  assert.match(scssRule(styles, '.topic-navigation__eyebrow'), /color:\s*\$topic-card-eyebrow-color;/, 'the darker accent must remain scoped to topic navigation eyebrows')
  assert.match(scssRule(styles, '.topic-card__eyebrow'), /color:\s*\$topic-card-eyebrow-color;/, 'the darker accent must remain scoped to topic card eyebrows')
  assert.match(scssRule(styles, '.topic-card'), /color:\s*\$text-dark-color;/, 'topic card descriptive text must use the dark text token')
  assert.match(scssRule(styles, '.topic-card strong'), /color:\s*\$text-dark-color;/, 'topic card titles must retain strong dark text')
  assert.equal(setting('accent_color').toLowerCase(), '#3498db', 'the global accent theme must remain unchanged')

  const foregrounds = [
    ['topic eyebrow', '#1f6f9f'],
    ['topic card description', setting('text_dark_color')],
  ]
  const backgrounds = [
    ['card', setting('background_color')],
    ['alternate section', setting('background_alt_color')],
  ]
  for (const [foregroundLabel, foreground] of foregrounds) {
    for (const [backgroundLabel, background] of backgrounds) {
      const ratio = contrastRatio(foreground, background)
      assert.ok(ratio >= 4.5, `${foregroundLabel} ${foreground} must have WCAG AA contrast on ${backgroundLabel} ${background}; received ${ratio.toFixed(2)}:1`)
    }
  }
})

test('topic hubs use distinct source-backed posts and reserve latest for the newest selected timestamp', async () => {
  const postNames = (await readdir(path.join(repoRoot, '_posts')))
    .filter(name => !name.startsWith('.') && /^\d{4}-\d{2}-\d{2}-.+\.(?:md|markdown)$/.test(name))
  const postsByRoute = new Map()
  for (const name of postNames) {
    const relativePath = `_posts/${name}`
    const metadata = frontMatter(await source(relativePath), relativePath)
    const route = `/blog/${name.replace(/^\d{4}-\d{2}-\d{2}-/, '').replace(/\.(?:md|markdown)$/, '')}`
    postsByRoute.set(route, {
      relativePath,
      title: topLevelScalar(metadata, 'title', relativePath),
      timestamp: postTimestamp(metadata, relativePath),
    })
  }

  for (const [relativePath] of guides) {
    const text = sanitizeContractSource(await source(relativePath))
    const links = [...text.matchAll(/\[([^\]\n]+)\]\((\/blog\/[^)\s]+)\)/g)]
      .map(([, label, route]) => ({ label, route }))
    const routes = links.map(link => link.route)
    assert.ok(new Set(routes).size >= 2, `${relativePath} must link at least two distinct posts`)
    assert.equal(new Set(routes).size, routes.length, `${relativePath} must not repeat a post route`)
    for (const { label, route } of links) {
      assert.match(route, /^\/blog\/[^/#?]+$/, `${relativePath} must use the exact filename-derived /blog/:slug route`)
      const post = postsByRoute.get(route)
      assert.ok(post, `${relativePath} links missing post source route ${route}`)
      assert.equal(label, post.title, `${relativePath} must label ${route} with the exact title from ${post.relativePath}`)
    }

    const latestSection = /^##\s+최신 글\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/m.exec(text)
    assert.ok(latestSection, `${relativePath} must contain the 최신 글 section`)
    const latestLinks = [...latestSection[1].matchAll(/\[([^\]\n]+)\]\((\/blog\/[^)\s]+)\)/g)]
      .map(([, label, route]) => ({ label, route }))
    assert.equal(latestLinks.length, 1, `${relativePath} 최신 글 must contain exactly one selected post link`)
    const newestTimestamp = Math.max(...links.map(link => postsByRoute.get(link.route).timestamp))
    assert.equal(
      postsByRoute.get(latestLinks[0].route).timestamp,
      newestTimestamp,
      `${relativePath} 최신 글 must be the newest selected post by exact top-level date`,
    )
  }
})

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
    const renderedSource = sanitizeContractSource(text)
    for (const heading of ['범위', '처음 읽을 글', '핵심 가이드', '최신 글', '관련 태그']) assertSection(renderedSource, heading, relativePath)
    assert.match(renderedSource, /(?:\[[^\]]+\]\((?:https?:\/\/|\/)[^)]+\)|href=["'](?:https?:\/\/|\/)[^"']+["'])/, `${relativePath} must contain a visible navigation link`)
  }
})

const representativePosts = [
  ['_posts/2026-11-28-agentcore-hooks-fail-closed.md', '/guides/ai-agent-operations/', 4],
  ['_posts/2026-11-28-nginx-http2-active-path-patch-verification.md', '/guides/development-infrastructure/', 3],
  ['_posts/2026-11-28-xen-orchestra-breach-recovery.md', '/guides/security-response/', 3],
  ['_posts/2026-11-28-short-term-parental-leave-guide.md', '/guides/work-benefits/', 4],
  ['_posts/2026-10-17-kkorinote-first-app-revenue-experiment.md', '/guides/revenue-products/', 6],
]

function postBody(rawPost, relativePath) {
  const normalized = rawPost.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n').replaceAll('\r', '\n')
  assert.ok(normalized.startsWith('---\n'), `${relativePath} must start with front matter`)
  const frontMatterEnd = normalized.indexOf('\n---\n', 4)
  assert.notEqual(frontMatterEnd, -1, `${relativePath} must close front matter`)
  return normalized.slice(frontMatterEnd + '\n---\n'.length)
}

function assertAnswerFirstBlock(rawPost, relativePath, guide) {
  const body = postBody(rawPost, relativePath)
  const lines = body.split('\n')
  const nextContentLine = start => {
    let index = start
    while (index < lines.length && lines[index].trim() === '') index += 1
    return index
  }
  const nextH2 = start => lines.findIndex((line, index) => index >= start && /^##\s/.test(line))
  const nonemptyProse = section => section.some(line => line.trim() !== '' && !/^\s*(?:[-*]|\d+\.)\s/.test(line) && !/^\s*{%/.test(line))

  const imageIndex = nextContentLine(0)
  assert.match(lines[imageIndex] ?? '', /^!\[[^\]\n]*\]\([^\s)]+(?:\s+"[^"\n]*")?\)\s*$/, `${relativePath} must begin with one lead Markdown image`)

  const coreIndex = nextContentLine(imageIndex + 1)
  assert.equal(lines[coreIndex], '## 핵심 답변', `${relativePath} answer-first block must begin immediately after the lead image`)

  const scopeIndex = nextH2(coreIndex + 1)
  assert.ok(scopeIndex > coreIndex, `${relativePath} 핵심 답변 must be followed by a scope or fact boundary heading`)
  assert.ok(
    ['## 적용 범위', '## 사실 경계', '## 적용 범위와 사실 경계'].includes(lines[scopeIndex]),
    `${relativePath} must use an exact allowed scope or fact boundary heading after 핵심 답변`,
  )
  const coreProse = lines.slice(coreIndex + 1, scopeIndex)
  assert.ok(nonemptyProse(coreProse), `${relativePath} 핵심 답변 must contain nonempty prose`)
  const escapedGuide = guide.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  assert.match(
    coreProse.join('\n'),
    new RegExp(`\\[[^\\]\\n]+\\]\\(${escapedGuide}\\)`),
    `${relativePath} 핵심 답변 prose must contain the exact guide Markdown link ${guide}`,
  )

  const actionIndex = nextH2(scopeIndex + 1)
  assert.equal(lines[actionIndex], '## 지금 해야 할 일', `${relativePath} scope or fact boundary prose must be followed by exact ## 지금 해야 할 일`)
  const scopeProse = lines.slice(scopeIndex + 1, actionIndex)
  assert.ok(nonemptyProse(scopeProse), `${relativePath} scope or fact boundary must contain nonempty prose`)

  let actionLine = nextContentLine(actionIndex + 1)
  let actionCount = 0
  let finalActionLine = -1
  while (actionLine < lines.length && /^(?:[-*]|\d+\.)\s+\S/.test(lines[actionLine])) {
    actionCount += 1
    finalActionLine = actionLine
    actionLine = nextContentLine(actionLine + 1)
  }
  assert.ok(actionCount >= 3 && actionCount <= 5, `${relativePath} 지금 해야 할 일 must contain 3-5 top-level actions`)
  const answerBlock = lines.slice(coreIndex, finalActionLine + 1).join('\n')
  assert.doesNotMatch(
    answerBlock,
    /{%|%}|{{|}}/,
    `${relativePath} answer-first block must be repository-authored plain Markdown without Liquid tokens`,
  )
  assert.ok(actionLine < lines.length, `${relativePath} answer-first block must end before the original body boundary`)

  const headingCount = heading => [...body.matchAll(new RegExp(`^${heading}$`, 'gm'))].length
  assert.equal(headingCount('## 핵심 답변'), 1, `${relativePath} must contain exactly one 핵심 답변 section`)
  assert.equal(headingCount('## (?:적용 범위|사실 경계|적용 범위와 사실 경계)'), 1, `${relativePath} must contain exactly one scope or fact boundary section`)
  assert.equal(headingCount('## 지금 해야 할 일'), 1, `${relativePath} must contain exactly one 지금 해야 할 일 section`)
}

function openingAnswerBlock(rawPost) {
  const start = rawPost.indexOf('## 핵심 답변')
  const actionStart = rawPost.indexOf('## 지금 해야 할 일', start)
  assert.notEqual(start, -1, 'mutation fixture must contain 핵심 답변')
  assert.notEqual(actionStart, -1, 'mutation fixture must contain 지금 해야 할 일')

  const actionTail = rawPost.slice(actionStart).split('\n')
  let line = 1
  while (line < actionTail.length && actionTail[line].trim() === '') line += 1
  while (line < actionTail.length && /^(?:[-*]|\d+\.)\s+\S/.test(actionTail[line])) line += 1
  const end = actionStart + actionTail.slice(0, line).join('\n').length + 1
  return {
    prefix: rawPost.slice(0, start),
    block: rawPost.slice(start, end),
    suffix: rawPost.slice(end),
  }
}

test('one fixed representative post per lane is answer-first and links its guide', async () => {
  assert.equal(representativePosts.length, 5, 'the answer-first contract must cover exactly five fixed posts')
  assert.equal(new Set(representativePosts.map(([relativePath]) => relativePath)).size, 5, 'representative post paths must be unique')

  for (const [relativePath, guide, sourceCount] of representativePosts) {
    const rawPost = await source(relativePath)
    const post = sanitizeContractSource(rawPost)
    const metadata = frontMatter(rawPost, relativePath)
    const headingCount = heading => [...post.matchAll(new RegExp(`^##\\s+${heading}\\s*$`, 'gm'))].length

    assertAnswerFirstBlock(rawPost, relativePath, guide)
    assert.doesNotMatch(metadata, /^last_modified_at\s*:/m, `${relativePath} must not fabricate last_modified_at`)
    assert.equal(headingCount('Sources'), 1, `${relativePath} must preserve exactly one Sources section`)
    const sources = [...post.matchAll(/^\[(\d+)\]\s+https?:\/\/\S+\s*$/gm)].map(match => Number(match[1]))
    assert.deepEqual(sources, Array.from({ length: sourceCount }, (_, index) => index + 1), `${relativePath} must preserve its numbered Sources continuity`)
  }

  const [fixturePath, fixtureGuide] = representativePosts[0]
  const fixture = await source(fixturePath)
  const { prefix, block, suffix } = openingAnswerBlock(fixture)
  const sourcesIndex = suffix.indexOf('## Sources')
  assert.notEqual(sourcesIndex, -1, 'mutation fixture must preserve Sources')

  const lateBlock = `${prefix}${suffix.slice(0, sourcesIndex)}${block}${suffix.slice(sourcesIndex)}`
  assert.throws(() => assertAnswerFirstBlock(lateBlock, 'late answer-first mutation', fixtureGuide), /lead image|immediately/i)

  const inertBlock = `${prefix}{% if false %}\n${block}{% endif %}\n${suffix}`
  assert.throws(() => assertAnswerFirstBlock(inertBlock, 'inert answer-first mutation', fixtureGuide), /lead image|immediately|visible/i)

  const inertCoreProse = `${prefix}${block.replace(
    /(^## 핵심 답변\n\n)([\s\S]*?)(\n\n^## (?:적용 범위|사실 경계|적용 범위와 사실 경계)$)/m,
    '$1{% if false %}\n$2\n{% endif %}$3',
  )}${suffix}`
  const inertScopeProse = `${prefix}${block.replace(
    /(^## (?:적용 범위|사실 경계|적용 범위와 사실 경계)\n\n)([\s\S]*?)(\n\n^## 지금 해야 할 일$)/m,
    '$1{% if false %}\n$2\n{% endif %}$3',
  )}${suffix}`
  const inertActions = `${prefix}${block.replace(
    /^((?:[-*]|\d+\.)\s+)(.+)$/gm,
    '$1{% if false %}$2{% endif %}',
  )}${suffix}`
  const liquidOutput = `${prefix}${block.replace('## 핵심 답변\n\n', '## 핵심 답변\n\n{{ site.title }} ')}${suffix}`
  const liquidMutationCases = [
    ['inert core prose mutation', inertCoreProse],
    ['inert scope prose mutation', inertScopeProse],
    ['inert actions mutation', inertActions],
    ['Liquid output mutation', liquidOutput],
  ]
  const unexpectedlyAcceptedLiquidMutations = liquidMutationCases.flatMap(([label, mutatedPost]) => {
    try {
      assertAnswerFirstBlock(mutatedPost, label, fixtureGuide)
      return [label]
    } catch {
      return []
    }
  })
  assert.deepEqual(
    unexpectedlyAcceptedLiquidMutations,
    [],
    'answer-first contract must reject every Liquid-inert content mutation',
  )
  for (const [label, mutatedPost] of liquidMutationCases) {
    assert.throws(() => assertAnswerFirstBlock(mutatedPost, label, fixtureGuide), /Liquid|plain Markdown/i)
  }

  const guideExpression = new RegExp(`\\[[^\\]\\n]+\\]\\(${fixtureGuide.replaceAll('/', '\\/')}\\)`)
  const guideLink = guideExpression.exec(block)?.[0]
  assert.ok(guideLink, 'mutation fixture must link its guide in the opening block')
  const displacedGuide = `${prefix}${block.replace(guideLink, '관련 운영 가이드')}${guideLink}\n${suffix}`
  assert.throws(() => assertAnswerFirstBlock(displacedGuide, 'displaced guide mutation', fixtureGuide), /핵심 답변|guide/i)

  const actionLines = block.split('\n').filter(line => /^(?:[-*]|\d+\.)\s+\S/.test(line))
  assert.ok(actionLines.length >= 4, 'mutation fixture must provide four actions')
  const threeActionBlock = block.replace(`${actionLines.at(-1)}\n`, '')
  const threeActionFixture = `${prefix}${threeActionBlock}${suffix}`
  assert.doesNotThrow(() => assertAnswerFirstBlock(threeActionFixture, 'three-action fixture', fixtureGuide))
  const nestedAction = threeActionFixture.replace(actionLines[0], `  ${actionLines[0]}`)
  assert.throws(() => assertAnswerFirstBlock(nestedAction, 'nested action mutation', fixtureGuide), /3-5 top-level actions/)
})

test('pagination sources opt out of jekyll-sitemap', async () => {
  const config = (await source('_config.yml')).replace(/^\s*#.*$/gm, '')
  assert.match(
    config,
    /-\s+scope:\s*\n\s+path:\s*["']?blog\/page["']?\s*\n\s+values:\s*\n\s+sitemap:\s*false\s*(?:\n|$)/,
    '_config.yml must set sitemap: false for the blog/page pagination path',
  )
})

const indexNowModulePath = path.join(repoRoot, 'scripts/indexnow.mjs')
const validIndexNowInput = {
  host: 'www.breadlab.ai',
  key: '0123456789abcdef0123456789abcdef',
  keyLocation: 'https://www.breadlab.ai/0123456789abcdef0123456789abcdef.txt',
  urlList: ['https://www.breadlab.ai/blog/fixture'],
}

async function assertIndexNowRejectsBeforeFetch(overrides, expectedError) {
  let fetchCalls = 0
  const fetch = async () => { fetchCalls += 1; throw new Error('network must not run') }
  try {
    const { submitIndexNow } = await import(pathToFileURL(indexNowModulePath))
    assert.equal(typeof submitIndexNow, 'function', 'scripts/indexnow.mjs must export submitIndexNow')
    await assert.rejects(submitIndexNow({ ...validIndexNowInput, ...overrides, fetch }), expectedError)
  } finally {
    assert.equal(fetchCalls, 0, 'invalid IndexNow input must fail before fetch')
  }
}

test('IndexNow module exists', async () => {
  try {
    await access(indexNowModulePath)
  } catch (error) {
    assert.fail(`missing required IndexNow module scripts/indexnow.mjs: ${error.code}`)
  }
})

const invalidIndexNowCases = [
  ['missing key', { key: '' }, /key/i],
  ['missing keyLocation', { keyLocation: '' }, /keyLocation|key location/i],
  ['HTTP URL', { urlList: ['http://www.breadlab.ai/blog/fixture'] }, /https/i],
  ['foreign host', { host: 'evil.example' }, /host/i],
  ['foreign URL authority', { urlList: ['https://evil.example/blog/fixture'] }, /host|authority/i],
  ['credential-bearing URL', { urlList: ['https://user:pass@www.breadlab.ai/blog/fixture'] }, /credential|username|password|url/i],
  ['URL fragment', { urlList: ['https://www.breadlab.ai/blog/fixture#section'] }, /fragment|hash|url/i],
  ['empty URL list', { urlList: [] }, /urlList|url list|empty/i],
  ['oversized URL list', { urlList: Array.from({ length: 10_001 }, (_, index) => `https://www.breadlab.ai/blog/${index}`) }, /urlList|url list|10.?000|limit|too many/i],
]

for (const [label, overrides, expectedError] of invalidIndexNowCases) {
  test(`IndexNow rejects ${label} before fetch`, async () => {
    await assertIndexNowRejectsBeforeFetch(overrides, expectedError)
  })
}
