#!/usr/bin/env node

import { constants } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'

const ORIGIN = 'https://www.breadlab.ai'
const ABOUT_URL = `${ORIGIN}/about`
const PERSON_ID = `${ABOUT_URL}#person`
const AUTHOR_NAME = '김준우(리아&서아파파)'
const PUBLISHER_NAME = 'Bread Lab'
const MAX_HTML_BYTES = 2 * 1024 * 1024
const MAX_SITEMAP_BYTES = 10 * 1024 * 1024
const EXPECTED_GRAPH_ENTITIES = 14

const ROUTES = [
  { route: '/', file: 'index.html', canonical: `${ORIGIN}/`, kind: 'home', types: ['WebSite', 'Organization'] },
  { route: '/about', file: 'about.html', canonical: ABOUT_URL, kind: 'about', types: ['ProfilePage', 'Person'] },
  { route: '/guides/', file: 'guides/index.html', canonical: `${ORIGIN}/guides/`, kind: 'guide', types: [] },
  { route: '/guides/ai-agent-operations/', file: 'guides/ai-agent-operations/index.html', canonical: `${ORIGIN}/guides/ai-agent-operations/`, kind: 'guide', types: [] },
  { route: '/guides/development-infrastructure/', file: 'guides/development-infrastructure/index.html', canonical: `${ORIGIN}/guides/development-infrastructure/`, kind: 'guide', types: [] },
  { route: '/guides/security-response/', file: 'guides/security-response/index.html', canonical: `${ORIGIN}/guides/security-response/`, kind: 'guide', types: [] },
  { route: '/guides/work-benefits/', file: 'guides/work-benefits/index.html', canonical: `${ORIGIN}/guides/work-benefits/`, kind: 'guide', types: [] },
  { route: '/guides/revenue-products/', file: 'guides/revenue-products/index.html', canonical: `${ORIGIN}/guides/revenue-products/`, kind: 'guide', types: [] },
  { route: '/blog/agentcore-hooks-fail-closed', file: 'blog/agentcore-hooks-fail-closed.html', canonical: `${ORIGIN}/blog/agentcore-hooks-fail-closed`, kind: 'post', types: ['BlogPosting', 'BreadcrumbList'] },
  { route: '/blog/nginx-http2-active-path-patch-verification', file: 'blog/nginx-http2-active-path-patch-verification.html', canonical: `${ORIGIN}/blog/nginx-http2-active-path-patch-verification`, kind: 'post', types: ['BlogPosting', 'BreadcrumbList'] },
  { route: '/blog/xen-orchestra-breach-recovery', file: 'blog/xen-orchestra-breach-recovery.html', canonical: `${ORIGIN}/blog/xen-orchestra-breach-recovery`, kind: 'post', types: ['BlogPosting', 'BreadcrumbList'] },
  { route: '/blog/short-term-parental-leave-guide', file: 'blog/short-term-parental-leave-guide.html', canonical: `${ORIGIN}/blog/short-term-parental-leave-guide`, kind: 'post', types: ['BlogPosting', 'BreadcrumbList'] },
  { route: '/blog/kkorinote-first-app-revenue-experiment', file: 'blog/kkorinote-first-app-revenue-experiment.html', canonical: `${ORIGIN}/blog/kkorinote-first-app-revenue-experiment`, kind: 'post', types: ['BlogPosting', 'BreadcrumbList'] },
]

const errors = []
const fail = message => errors.push(message)
const htmlSpace = /[\t\n\f\r ]/
const rawInertElements = new Set(['iframe', 'noembed', 'noframes', 'noscript', 'style', 'textarea', 'xmp'])
const inertElements = new Set(['frameset', 'select', 'template'])

function findTagEnd(source, start) {
  let quote = null
  for (let index = start; index < source.length; index += 1) {
    const character = source[index]
    if (quote) {
      if (character === quote) quote = null
    } else if (character === '"' || character === "'") {
      quote = character
    } else if (character === '>') {
      return index
    }
  }
  return -1
}

function parseStartTag(source) {
  let index = 0
  while (htmlSpace.test(source[index] ?? '')) index += 1
  const nameStart = index
  while (/[A-Za-z0-9:-]/.test(source[index] ?? '')) index += 1
  if (index === nameStart) return null
  const name = source.slice(nameStart, index).toLowerCase()
  const attributes = new Map()
  let selfClosing = false
  while (index < source.length) {
    while (htmlSpace.test(source[index] ?? '')) index += 1
    if (index === source.length) break
    if (source[index] === '/' && index === source.length - 1) {
      selfClosing = true
      break
    }
    const start = index
    while (index < source.length && !htmlSpace.test(source[index]) && !['/', '=', '"', "'", '<', '>'].includes(source[index])) index += 1
    if (index === start) return null
    const key = source.slice(start, index).toLowerCase()
    if (attributes.has(key)) return null
    while (htmlSpace.test(source[index] ?? '')) index += 1
    let value = null
    if (source[index] === '=') {
      index += 1
      while (htmlSpace.test(source[index] ?? '')) index += 1
      const quote = source[index]
      if (quote === '"' || quote === "'") {
        const valueStart = ++index
        while (index < source.length && source[index] !== quote) index += 1
        if (index === source.length) return null
        value = source.slice(valueStart, index)
        index += 1
      } else {
        const valueStart = index
        while (index < source.length && !htmlSpace.test(source[index])) index += 1
        value = source.slice(valueStart, index)
        if (!value || /["'<=`]/.test(value)) return null
      }
    }
    attributes.set(key, value)
  }
  return { name, attributes, selfClosing }
}

function findRawClosing(html, lower, from, name) {
  const prefix = `</${name}`
  let position = from
  while (position < html.length) {
    const start = lower.indexOf(prefix, position)
    if (start === -1) return null
    const boundary = html[start + prefix.length]
    if (boundary === '>' || htmlSpace.test(boundary ?? '')) {
      const end = findTagEnd(html, start + prefix.length)
      if (end === -1) return null
      if (/[^\t\n\f\r ]/.test(html.slice(start + prefix.length, end))) return null
      return { start, end: end + 1 }
    }
    position = start + prefix.length
  }
  return null
}

function scanHtml(html) {
  const lower = html.toLowerCase()
  const titles = []
  const canonicals = []
  const jsonLd = []
  const inertStack = []
  let inHead = false
  let headCount = 0
  let position = 0
  let parseError = null

  while (position < html.length) {
    const start = html.indexOf('<', position)
    if (start === -1) break
    if (html.startsWith('<!--', start)) {
      const end = html.indexOf('-->', start + 4)
      if (end === -1) { parseError = 'unclosed HTML comment'; break }
      position = end + 3
      continue
    }
    if (html.startsWith('<!', start) || html.startsWith('<?', start)) {
      const end = findTagEnd(html, start + 2)
      if (end === -1) { parseError = 'unclosed declaration'; break }
      position = end + 1
      continue
    }
    const end = findTagEnd(html, start + 1)
    if (end === -1) { parseError = 'unclosed HTML tag'; break }
    let tagSource = html.slice(start + 1, end)
    if (tagSource.startsWith('/')) {
      const match = /^\/\s*([A-Za-z0-9:-]+)\s*$/.exec(tagSource)
      if (!match) { parseError = 'malformed closing tag'; position = end + 1; continue }
      const name = match[1].toLowerCase()
      if (name === 'head' && inertStack.length === 0) inHead = false
      if (inertElements.has(name) && inertStack.at(-1) === name) inertStack.pop()
      position = end + 1
      continue
    }
    const tag = parseStartTag(tagSource)
    if (!tag) { parseError = 'malformed start tag'; position = end + 1; continue }
    if (inertElements.has(tag.name)) {
      if (!tag.selfClosing) inertStack.push(tag.name)
      position = end + 1
      continue
    }
    const inert = inertStack.length > 0
    if (tag.name === 'head' && !inert) {
      headCount += 1
      inHead = true
      position = end + 1
      continue
    }
    if (rawInertElements.has(tag.name)) {
      const closing = findRawClosing(html, lower, end + 1, tag.name)
      if (!closing) { parseError = `unclosed ${tag.name}`; break }
      position = closing.end
      continue
    }
    if (tag.name === 'title') {
      const closing = findRawClosing(html, lower, end + 1, 'title')
      if (!closing) { parseError = 'unclosed title'; break }
      if (!inert && inHead) titles.push(html.slice(end + 1, closing.start).trim())
      position = closing.end
      continue
    }
    if (tag.name === 'script') {
      const closing = findRawClosing(html, lower, end + 1, 'script')
      if (!closing) { parseError = 'unclosed script'; break }
      if (!inert && (tag.attributes.get('type') ?? '').trim().toLowerCase() === 'application/ld+json') {
        jsonLd.push(html.slice(end + 1, closing.start))
      }
      position = closing.end
      continue
    }
    if (tag.name === 'link' && !inert && inHead) {
      const rel = (tag.attributes.get('rel') ?? '').toLowerCase().split(/[\t\n\f\r ]+/).filter(Boolean)
      if (rel.includes('canonical')) canonicals.push(tag.attributes.get('href'))
    }
    position = end + 1
  }
  if (headCount !== 1) parseError ??= `expected one document head, found ${headCount}`
  return { titles, canonicals, jsonLd, parseError }
}

async function assertDirectoryChain(root, relativePath) {
  const parts = relativePath.split('/').slice(0, -1)
  let current = root
  for (const part of parts) {
    current = path.join(current, part)
    const entry = await lstat(current)
    if (!entry.isDirectory() || entry.isSymbolicLink()) throw new Error(`parent path is not a regular directory: ${part}`)
  }
}

async function readBoundedFile(root, relativePath, maximumBytes) {
  await assertDirectoryChain(root, relativePath)
  const target = path.join(root, relativePath)
  let preliminary
  try {
    preliminary = await lstat(target)
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error(`missing route artifact: ${relativePath}`)
    throw new Error(`${relativePath} must be a regular non-symlink file`)
  }
  if (!preliminary.isFile() || preliminary.isSymbolicLink()) {
    throw new Error(`${relativePath} must be a regular non-symlink file`)
  }
  let handle
  try {
    handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error(`missing route artifact: ${relativePath}`)
    throw new Error(`${relativePath} must be a regular non-symlink file`)
  }
  try {
    const stat = await handle.stat()
    if (!stat.isFile()) throw new Error(`${relativePath} must be a regular non-symlink file`)
    if (stat.size > maximumBytes) throw new Error(`${relativePath} exceeds maximum size ${maximumBytes} bytes`)
    const buffer = Buffer.alloc(stat.size + 1)
    let total = 0
    while (total < buffer.length) {
      const { bytesRead } = await handle.read(buffer, total, buffer.length - total, null)
      if (bytesRead === 0) break
      total += bytesRead
    }
    if (total > maximumBytes) throw new Error(`${relativePath} exceeds maximum size ${maximumBytes} bytes`)
    return buffer.subarray(0, total).toString('utf8')
  } finally {
    await handle.close()
  }
}

function exactlyOneByType(graph, type) {
  const matches = graph.filter(entity => entity && typeof entity === 'object' && !Array.isArray(entity) && entity['@type'] === type)
  return matches.length === 1 ? matches[0] : null
}

function assertGraph(entry, document) {
  const expectedCount = entry.types.length === 0 ? 0 : 1
  if (document.jsonLd.length !== expectedCount) {
    fail(`${entry.file} must contain exactly ${expectedCount} executable JSON-LD script${expectedCount === 1 ? '' : 's'} (found ${document.jsonLd.length})`)
    return 0
  }
  if (expectedCount === 0) return 0
  let data
  try {
    data = JSON.parse(document.jsonLd[0])
  } catch (error) {
    fail(`${entry.file} JSON-LD must be valid JSON: ${error.message}`)
    return 0
  }
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data['@graph'])) {
    fail(`${entry.file} JSON-LD must contain an @graph array`)
    return 0
  }
  const graph = data['@graph']
  if (graph.length !== entry.types.length) fail(`${entry.file} JSON-LD graph must contain exactly ${entry.types.length} entities (found ${graph.length})`)
  const actualTypes = graph.map(entity => entity?.['@type'])
  if (actualTypes.length !== entry.types.length || !entry.types.every(type => actualTypes.filter(actual => actual === type).length === 1)) {
    fail(`${entry.file} JSON-LD graph types must be exactly ${entry.types.join(' + ')}`)
    return graph.length
  }

  if (entry.kind === 'home') {
    const website = exactlyOneByType(graph, 'WebSite')
    const organization = exactlyOneByType(graph, 'Organization')
    if (organization?.name !== PUBLISHER_NAME) fail(`${entry.file} Organization.name must be exactly ${PUBLISHER_NAME}`)
    if (website?.publisher?.['@id'] !== organization?.['@id']) fail(`${entry.file} WebSite.publisher must reference the Bread Lab Organization`)
  } else if (entry.kind === 'about') {
    const person = exactlyOneByType(graph, 'Person')
    if (person?.name !== AUTHOR_NAME) fail(`${entry.file} Person.name must be exactly ${AUTHOR_NAME}`)
    if (person?.url !== ABOUT_URL) fail(`${entry.file} Person.url must be exactly ${ABOUT_URL}`)
  } else if (entry.kind === 'post') {
    const posting = exactlyOneByType(graph, 'BlogPosting')
    const breadcrumb = exactlyOneByType(graph, 'BreadcrumbList')
    if (posting?.url !== entry.canonical) fail(`${entry.file} BlogPosting.url must match canonical ${entry.canonical}`)
    if (posting?.mainEntityOfPage?.['@id'] !== entry.canonical) fail(`${entry.file} BlogPosting.mainEntityOfPage @id must match canonical ${entry.canonical}`)
    if (typeof posting?.datePublished !== 'string' || posting.datePublished.trim() === '') fail(`${entry.file} BlogPosting.datePublished must exist`)
    if (Object.hasOwn(posting ?? {}, 'dateModified')) fail(`${entry.file} BlogPosting.dateModified must be absent`)
    if (!posting?.author || typeof posting.author !== 'object' || Array.isArray(posting.author)) {
      fail(`${entry.file} BlogPosting.author must be an object`)
    } else {
      if (posting.author['@type'] !== 'Person') fail(`${entry.file} BlogPosting.author @type must be Person`)
      if (posting.author.name !== AUTHOR_NAME) fail(`${entry.file} BlogPosting.author name must be exactly ${AUTHOR_NAME}`)
      if (posting.author['@id'] !== PERSON_ID) fail(`${entry.file} BlogPosting.author @id must be exactly ${PERSON_ID}`)
      if (posting.author.url !== ABOUT_URL) fail(`${entry.file} BlogPosting.author url must be exactly ${ABOUT_URL}`)
    }
    if (posting?.publisher?.name !== PUBLISHER_NAME) fail(`${entry.file} BlogPosting.publisher name must be exactly ${PUBLISHER_NAME}`)
    const items = breadcrumb?.itemListElement
    const finalItem = Array.isArray(items) ? items.at(-1)?.item : undefined
    if (finalItem !== entry.canonical) fail(`${entry.file} breadcrumb final item must match canonical ${entry.canonical}`)
  }
  return graph.length
}

function parseSitemapLocations(xml) {
  const locations = []
  let position = 0
  while (position < xml.length) {
    const start = xml.indexOf('<', position)
    if (start === -1) break
    if (xml.startsWith('<!--', start)) {
      const end = xml.indexOf('-->', start + 4)
      if (end === -1) throw new Error('unclosed XML comment')
      position = end + 3
      continue
    }
    if (xml.startsWith('<?', start)) {
      const end = xml.indexOf('?>', start + 2)
      if (end === -1) throw new Error('unclosed XML declaration')
      position = end + 2
      continue
    }
    const end = findTagEnd(xml, start + 1)
    if (end === -1) throw new Error('unclosed XML tag')
    const source = xml.slice(start + 1, end)
    const tag = /^\s*([A-Za-z_:][A-Za-z0-9_.:-]*)\s*$/.exec(source)
    if (tag && tag[1].toLowerCase() === 'loc') {
      const closePattern = /<\/loc\s*>/ig
      closePattern.lastIndex = end + 1
      const close = closePattern.exec(xml)
      if (!close) throw new Error('unclosed loc element')
      const value = xml.slice(end + 1, close.index)
      if (value.includes('<')) throw new Error('loc element must contain text only')
      locations.push(value.trim().replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&apos;', "'"))
      position = closePattern.lastIndex
      continue
    }
    position = end + 1
  }
  return locations
}

function isPagination(location) {
  try {
    const url = new URL(location)
    return url.search === '' && url.hash === '' && /^\/blog\/page(?:[2-9]|[1-9][0-9]+)\/$/.test(url.pathname)
  } catch {
    return false
  }
}

async function main() {
  if (process.argv.length !== 3 || !process.argv[2]) {
    console.error('Usage: node scripts/verify-seo-artifact.mjs <siteRoot>')
    process.exitCode = 2
    return
  }
  const root = path.resolve(process.argv[2])
  try {
    const rootStat = await lstat(root)
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw new Error('site root must be a regular non-symlink directory')
  } catch (error) {
    fail(`invalid site root ${root}: ${error.message}`)
  }

  let jsonDocuments = 0
  let graphEntities = 0
  if (errors.length === 0) {
    for (const entry of ROUTES) {
      let html
      try {
        html = await readBoundedFile(root, entry.file, MAX_HTML_BYTES)
      } catch (error) {
        fail(error.message)
        continue
      }
      const document = scanHtml(html)
      if (document.parseError) fail(`${entry.file} is not valid generated HTML for SEO scanning: ${document.parseError}`)
      if (document.titles.length !== 1 || document.titles[0] === '') {
        fail(`${entry.file} must contain exactly one nonempty head title (found ${document.titles.length})`)
      }
      if (document.canonicals.length !== 1) {
        fail(`${entry.file} must contain exactly one head canonical link (found ${document.canonicals.length})`)
      } else if (document.canonicals[0] !== entry.canonical) {
        fail(`${entry.file} canonical is ${JSON.stringify(document.canonicals[0])}; expected ${entry.canonical}`)
      }
      if (document.jsonLd.length === 1) jsonDocuments += 1
      graphEntities += assertGraph(entry, document)
    }

    let sitemap
    try {
      sitemap = await readBoundedFile(root, 'sitemap.xml', MAX_SITEMAP_BYTES)
    } catch (error) {
      fail(error.message.replace('missing route artifact:', 'missing sitemap artifact:'))
    }
    if (sitemap !== undefined) {
      let locations = []
      try { locations = parseSitemapLocations(sitemap) } catch (error) { fail(`sitemap.xml cannot be parsed: ${error.message}`) }
      const locationSet = new Set(locations)
      for (const entry of ROUTES) {
        if (!locationSet.has(entry.canonical)) fail(`sitemap.xml is missing exact route: ${entry.canonical}`)
      }
      for (const location of locations) {
        if (isPagination(location)) fail(`sitemap.xml must not contain blog pagination URL: ${location}`)
      }
    }
  }

  if (errors.length > 0) {
    console.error(`SEO artifact verification failed with ${errors.length} error(s):`)
    for (const error of errors) console.error(`- ${error}`)
    process.exitCode = 1
    return
  }
  if (graphEntities !== EXPECTED_GRAPH_ENTITIES) {
    console.error(`SEO artifact verification failed with 1 error(s):\n- expected ${EXPECTED_GRAPH_ENTITIES} total graph entities, found ${graphEntities}`)
    process.exitCode = 1
    return
  }
  console.log(`Verified SEO artifact: ${ROUTES.length} routes, ${jsonDocuments} JSON-LD documents, ${graphEntities} graph entities in ${root}`)
}

await main()
