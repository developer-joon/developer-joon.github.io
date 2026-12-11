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
const generatedHeadElements = new Set(['title', 'link', 'meta', 'script', 'style'])
const rawInertElements = new Set(['iframe', 'noembed', 'noframes', 'noscript', 'style', 'textarea', 'xmp'])
const inertElements = new Set(['select', 'template'])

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
  let phase = 'beforeHtml'
  let position = html.startsWith('\uFEFF') ? 1 : 0
  let doctypeCount = 0
  let parseError = null

  try {
    while (position < html.length) {
      const start = html.indexOf('<', position)
      const textEnd = start === -1 ? html.length : start
      const text = html.slice(position, textEnd)
      if (phase === 'inHead' && /[^\t\n\f\r ]/.test(text)) {
        throw new Error('unsupported ordinary text in generated head')
      }
      if (!['inHead', 'inBody'].includes(phase) && /[^\t\n\f\r ]/.test(text)) {
        throw new Error('ordinary text is not allowed outside the html document body')
      }
      if (start === -1) { position = html.length; break }
      if (html.startsWith('<!--', start)) {
        const standardEnd = html.indexOf('-->', start + 4)
        const alternateEnd = html.indexOf('--!>', start + 4)
        if (alternateEnd !== -1 && (standardEnd === -1 || alternateEnd <= standardEnd)) {
          throw new Error('unsupported HTML comment ending')
        }
        if (standardEnd === -1) throw new Error('unclosed HTML comment')
        position = standardEnd + 3
        continue
      }
      const end = findTagEnd(html, start + 1)
      if (end === -1) throw new Error('unclosed HTML tag')
      const tagSource = html.slice(start + 1, end)
      if (/^!doctype\s+html\s*$/i.test(tagSource)) {
        if (phase !== 'beforeHtml') throw new Error('doctype is allowed only before the html root')
        doctypeCount += 1
        if (doctypeCount > 1) throw new Error('expected at most one doctype before the html root')
        position = end + 1
        continue
      }
      if (tagSource.startsWith('!') || tagSource.startsWith('?')) throw new Error('unsupported HTML declaration')
      if (tagSource.startsWith('/')) {
        const match = /^\/\s*([A-Za-z0-9:-]+)\s*$/.exec(tagSource)
        if (!match) throw new Error('malformed closing tag')
        const name = match[1].toLowerCase()
        if (phase === 'inHead' && name !== 'head') {
          throw new Error(`unsupported closing element </${name}> in generated head`)
        }
        if (inertStack.length > 0) {
          if (inertStack.at(-1) === name) inertStack.pop()
          position = end + 1
          continue
        }
        if (name === 'head') {
          if (phase !== 'inHead') throw new Error('unexpected head closing tag')
          phase = 'beforeBody'
        } else if (name === 'body') {
          if (phase !== 'inBody') throw new Error('unexpected body closing tag')
          phase = 'beforeHtmlClose'
        } else if (name === 'html') {
          if (phase !== 'beforeHtmlClose') throw new Error('html root closed before head and body were closed in order')
          phase = 'afterHtml'
        } else if (!['inHead', 'inBody'].includes(phase)) {
          throw new Error(`element </${name}> is not allowed outside the html root content`)
        }
        position = end + 1
        continue
      }

      const tag = parseStartTag(tagSource)
      if (!tag) throw new Error('malformed start tag after raw <')
      if (phase === 'inHead' && !generatedHeadElements.has(tag.name)) {
        throw new Error(`unsupported element <${tag.name}> in generated head`)
      }
      const inert = inertStack.length > 0
      if (tag.name === 'plaintext') throw new Error('unsupported plaintext element')
      if (!inert && tag.name === 'frameset') throw new Error('unsupported frameset body replacement')
      if (!inert && ['html', 'head', 'body'].includes(tag.name)) {
        if (tag.selfClosing) throw new Error(`${tag.name} must have an explicit closing tag`)
        if (tag.name === 'html' && phase === 'beforeHtml') phase = 'beforeHead'
        else if (tag.name === 'head' && phase === 'beforeHead') phase = 'inHead'
        else if (tag.name === 'body' && phase === 'beforeBody') phase = 'inBody'
        else throw new Error(`duplicate or unexpected ${tag.name} element in ${phase}`)
        position = end + 1
        continue
      }
      if (!inert && !['inHead', 'inBody'].includes(phase)) {
        throw new Error(`element <${tag.name}> is not allowed outside the html root content`)
      }
      if (inertElements.has(tag.name)) {
        if (!tag.selfClosing) inertStack.push(tag.name)
        position = end + 1
        continue
      }
      if (rawInertElements.has(tag.name)) {
        const closing = findRawClosing(html, lower, end + 1, tag.name)
        if (!closing) throw new Error(`unclosed ${tag.name}`)
        position = closing.end
        continue
      }
      if (tag.name === 'title') {
        const closing = findRawClosing(html, lower, end + 1, 'title')
        if (!closing) throw new Error('unclosed title')
        if (!inert) {
          if (phase !== 'inHead') throw new Error('title metadata must be in head')
          titles.push(html.slice(end + 1, closing.start).trim())
        }
        position = closing.end
        continue
      }
      if (tag.name === 'script') {
        const closing = findRawClosing(html, lower, end + 1, 'script')
        if (!closing) throw new Error('unclosed script')
        if (!inert && (tag.attributes.get('type') ?? '').trim().toLowerCase() === 'application/ld+json') {
          jsonLd.push(html.slice(end + 1, closing.start))
        }
        position = closing.end
        continue
      }
      if (tag.name === 'link' && !inert) {
        const rel = (tag.attributes.get('rel') ?? '').toLowerCase().split(/[\t\n\f\r ]+/).filter(Boolean)
        if (rel.includes('canonical')) {
          if (phase !== 'inHead') throw new Error('canonical metadata must be in head')
          canonicals.push(tag.attributes.get('href'))
        }
      }
      position = end + 1
    }
    if (phase !== 'afterHtml') throw new Error(`unclosed or incomplete html document at ${phase}`)
  } catch (error) {
    parseError = error.message
  }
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
  if (data['@context'] !== 'https://schema.org') fail(`${entry.file} JSON-LD @context must be exactly https://schema.org`)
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
    const organizationId = `${ORIGIN}/#organization`
    if (website?.['@id'] !== `${ORIGIN}/#website`) fail(`${entry.file} WebSite.@id must be exactly ${ORIGIN}/#website`)
    if (website?.url !== entry.canonical) fail(`${entry.file} WebSite.url must match canonical ${entry.canonical}`)
    if (website?.name !== PUBLISHER_NAME) fail(`${entry.file} WebSite.name must be exactly ${PUBLISHER_NAME}`)
    if (website?.publisher?.['@id'] !== organizationId) fail(`${entry.file} WebSite.publisher @id must be exactly ${organizationId}`)
    if (organization?.['@id'] !== organizationId) fail(`${entry.file} Organization.@id must be exactly ${organizationId}`)
    if (organization?.name !== PUBLISHER_NAME) fail(`${entry.file} Organization.name must be exactly ${PUBLISHER_NAME}`)
    if (organization?.url !== `${ORIGIN}/`) fail(`${entry.file} Organization.url must be exactly ${ORIGIN}/`)
  } else if (entry.kind === 'about') {
    const profile = exactlyOneByType(graph, 'ProfilePage')
    const person = exactlyOneByType(graph, 'Person')
    if (profile?.['@id'] !== `${ABOUT_URL}#profile`) fail(`${entry.file} ProfilePage.@id must be exactly ${ABOUT_URL}#profile`)
    if (profile?.url !== entry.canonical) fail(`${entry.file} ProfilePage.url must match canonical ${entry.canonical}`)
    if (profile?.mainEntity?.['@id'] !== PERSON_ID) fail(`${entry.file} ProfilePage.mainEntity @id must be exactly ${PERSON_ID}`)
    if (person?.['@id'] !== PERSON_ID) fail(`${entry.file} Person.@id must be exactly ${PERSON_ID}`)
    if (person?.name !== AUTHOR_NAME) fail(`${entry.file} Person.name must be exactly ${AUTHOR_NAME}`)
    if (person?.url !== ABOUT_URL) fail(`${entry.file} Person.url must be exactly ${ABOUT_URL}`)
  } else if (entry.kind === 'post') {
    const posting = exactlyOneByType(graph, 'BlogPosting')
    const breadcrumb = exactlyOneByType(graph, 'BreadcrumbList')
    if (posting?.['@id'] !== `${entry.canonical}#article`) fail(`${entry.file} BlogPosting.@id must be exactly ${entry.canonical}#article`)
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
    const publisher = posting?.publisher
    if (publisher?.['@type'] !== 'Organization') fail(`${entry.file} BlogPosting.publisher @type must be Organization`)
    if (publisher?.['@id'] !== `${ORIGIN}/#organization`) fail(`${entry.file} BlogPosting.publisher @id must be exactly ${ORIGIN}/#organization`)
    if (publisher?.name !== PUBLISHER_NAME) fail(`${entry.file} BlogPosting.publisher name must be exactly ${PUBLISHER_NAME}`)
    if (publisher?.url !== `${ORIGIN}/`) fail(`${entry.file} BlogPosting.publisher url must be exactly ${ORIGIN}/`)
    if (breadcrumb?.['@id'] !== `${entry.canonical}#breadcrumb`) fail(`${entry.file} BreadcrumbList.@id must be exactly ${entry.canonical}#breadcrumb`)
    const items = breadcrumb?.itemListElement
    const finalItem = Array.isArray(items) ? items.at(-1)?.item : undefined
    if (finalItem !== entry.canonical) fail(`${entry.file} breadcrumb final item must match canonical ${entry.canonical}`)
  }
  return graph.length
}

function decodeXmlText(value) {
  const withoutPredefined = value.replace(/&(amp|lt|gt|quot|apos);/g, '')
  if (withoutPredefined.includes('&')) throw new Error('unknown or malformed XML entity')
  return value
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
}

function parseXmlStartTag(source) {
  let position = 0
  while (/[\t\n\r ]/.test(source[position] ?? '')) position += 1
  const nameMatch = /^[A-Za-z_:][A-Za-z0-9_.:-]*/.exec(source.slice(position))
  if (!nameMatch) throw new Error('malformed XML start tag')
  const name = nameMatch[0]
  position += name.length
  const attributes = new Set()
  let selfClosing = false
  while (position < source.length) {
    while (/[\t\n\r ]/.test(source[position] ?? '')) position += 1
    if (position === source.length) break
    if (source[position] === '/' && position === source.length - 1) {
      selfClosing = true
      break
    }
    const attributeMatch = /^[A-Za-z_:][A-Za-z0-9_.:-]*/.exec(source.slice(position))
    if (!attributeMatch) throw new Error('malformed XML attribute')
    const attribute = attributeMatch[0]
    if (attributes.has(attribute)) throw new Error(`duplicate XML attribute ${attribute}`)
    attributes.add(attribute)
    position += attribute.length
    while (/[\t\n\r ]/.test(source[position] ?? '')) position += 1
    if (source[position] !== '=') throw new Error(`XML attribute ${attribute} is missing =`)
    position += 1
    while (/[\t\n\r ]/.test(source[position] ?? '')) position += 1
    const quote = source[position]
    if (quote !== '"' && quote !== "'") throw new Error(`XML attribute ${attribute} must be quoted`)
    const valueStart = ++position
    while (position < source.length && source[position] !== quote) position += 1
    if (position === source.length) throw new Error(`unclosed XML attribute ${attribute}`)
    const value = source.slice(valueStart, position)
    if (value.includes('<')) throw new Error(`XML attribute ${attribute} contains <`)
    decodeXmlText(value)
    position += 1
  }
  return { name, selfClosing }
}

const MAX_SITEMAP_ELEMENTS = 50_000
const MAX_SITEMAP_URLS = 10_000
const MAX_SITEMAP_TOKENS = 200_000
const SITEMAP_FIELD_LIMITS = new Map([
  ['loc', 8 * 1024],
  ['lastmod', 1024],
  ['changefreq', 1024],
  ['priority', 1024],
])

function parseSitemapLocations(xml) {
  const locations = []
  const seen = new Set()
  const stack = []
  let currentUrl = null
  let currentField = null
  let rootSeen = false
  let rootClosed = false
  let elementCount = 0
  let urlCount = 0
  let tokenCount = 0
  let position = 0

  const countToken = () => {
    tokenCount += 1
    if (tokenCount > MAX_SITEMAP_TOKENS) throw new Error(`sitemap exceeds maximum processing token count ${MAX_SITEMAP_TOKENS}`)
  }
  const acceptText = raw => {
    if (raw === '') return
    countToken()
    const decoded = decodeXmlText(raw)
    if (currentField) {
      const limit = SITEMAP_FIELD_LIMITS.get(currentField.name)
      if (currentField.text.length + decoded.length > limit) {
        throw new Error(`${currentField.name} exceeds maximum text length ${limit}`)
      }
      currentField.text += decoded
    } else if (decoded.trim() !== '') {
      if (stack.length === 0) throw new Error('text is not allowed outside the urlset root')
      if (stack.length === 1) throw new Error('urlset may contain only direct url children')
      throw new Error('url may contain only standard direct children')
    }
  }
  const closeField = () => {
    if (currentField.name === 'loc') {
      currentUrl.locCount += 1
      currentUrl.location = currentField.text.trim()
    }
    currentField = null
  }
  const closeUrl = () => {
    if (currentUrl.locCount !== 1) throw new Error(`url must contain exactly one direct loc (found ${currentUrl.locCount})`)
    if (currentUrl.location === '') throw new Error('loc must contain nonempty text')
    if (seen.has(currentUrl.location)) throw new Error(`duplicate sitemap location: ${currentUrl.location}`)
    seen.add(currentUrl.location)
    locations.push(currentUrl.location)
    currentUrl = null
  }

  while (position < xml.length) {
    const start = xml.indexOf('<', position)
    const textEnd = start === -1 ? xml.length : start
    acceptText(xml.slice(position, textEnd))
    if (start === -1) break
    if (xml.startsWith('<!--', start)) {
      countToken()
      const end = xml.indexOf('-->', start + 4)
      if (end === -1) throw new Error('unclosed XML comment')
      position = end + 3
      continue
    }
    if (xml.startsWith('<?', start)) {
      countToken()
      const end = xml.indexOf('?>', start + 2)
      if (end === -1) throw new Error('unclosed XML declaration')
      position = end + 2
      continue
    }
    if (xml.startsWith('<!', start)) throw new Error('unsupported XML declaration')
    countToken()
    const end = findTagEnd(xml, start + 1)
    if (end === -1) throw new Error('unclosed XML tag')
    const source = xml.slice(start + 1, end)
    if (source.startsWith('/')) {
      const closing = /^\/\s*([A-Za-z_:][A-Za-z0-9_.:-]*)\s*$/.exec(source)
      if (!closing) throw new Error('malformed XML closing tag')
      if (stack.length === 0) throw new Error(`unexpected closing tag ${closing[1]}`)
      const open = stack.at(-1)
      if (open !== closing[1]) throw new Error(`mismatched XML tags: expected </${open}>, found </${closing[1]}>`)
      stack.pop()
      if (SITEMAP_FIELD_LIMITS.has(open)) closeField()
      else if (open === 'url') closeUrl()
      else if (open === 'urlset') rootClosed = true
    } else {
      elementCount += 1
      if (elementCount > MAX_SITEMAP_ELEMENTS) throw new Error(`sitemap exceeds maximum element count ${MAX_SITEMAP_ELEMENTS}`)
      const tag = parseXmlStartTag(source)
      const parent = stack.at(-1)
      if (stack.length === 0) {
        if (rootSeen || rootClosed || tag.name !== 'urlset') {
          throw new Error(`sitemap must contain exactly one urlset root (unexpected ${tag.name})`)
        }
        rootSeen = true
      } else if (stack.length === 1 && parent === 'urlset') {
        if (tag.name !== 'url') throw new Error(`urlset may contain only direct url children; unexpected ${tag.name}`)
        urlCount += 1
        if (urlCount > MAX_SITEMAP_URLS) throw new Error(`sitemap exceeds maximum URL count ${MAX_SITEMAP_URLS}`)
        currentUrl = { locCount: 0, location: '' }
      } else if (stack.length === 2 && parent === 'url') {
        if (!SITEMAP_FIELD_LIMITS.has(tag.name)) throw new Error(`url may contain only standard direct children; unexpected ${tag.name}`)
        currentField = { name: tag.name, text: '' }
      } else {
        throw new Error(`${parent} must contain text only`)
      }

      if (tag.selfClosing) {
        if (SITEMAP_FIELD_LIMITS.has(tag.name)) closeField()
        else if (tag.name === 'url') closeUrl()
        else if (tag.name === 'urlset') rootClosed = true
      } else {
        stack.push(tag.name)
      }
    }
    position = end + 1
  }
  if (stack.length !== 0) throw new Error(`unclosed XML element ${stack.at(-1)}`)
  if (!rootSeen || !rootClosed) throw new Error(`sitemap must contain exactly one urlset root (found ${rootSeen ? 1 : 0})`)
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
  let dataAtlasStatus = 'Data Atlas output absent; not certified'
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
      let locations
      try { locations = parseSitemapLocations(sitemap) } catch (error) { fail(`sitemap.xml cannot be parsed: ${error.message}`) }
      if (locations) {
        const locationCounts = new Map()
        for (const location of locations) locationCounts.set(location, (locationCounts.get(location) ?? 0) + 1)
        for (const entry of ROUTES) {
          const count = locationCounts.get(entry.canonical) ?? 0
          if (count !== 1) fail(`sitemap.xml must contain exact route once: ${entry.canonical} (found ${count})`)
        }
        for (const location of locations) {
          if (isPagination(location)) fail(`sitemap.xml must not contain blog pagination URL: ${location}`)
        }
      }
    }

    const dataAtlasRoot = path.join(root, 'data-artifacts')
    let dataAtlasEntry = null
    try { dataAtlasEntry = await lstat(dataAtlasRoot) } catch (error) { if (error.code !== 'ENOENT') fail(`cannot inspect Data Atlas authority: ${error.message}`) }
    if (dataAtlasEntry) {
      try {
        const { verifyDataAtlasSeo } = await import('./verify-data-atlas-seo.mjs')
        const result = await verifyDataAtlasSeo(root)
        dataAtlasStatus = `Data Atlas certified: ${result.services} services, ${result.pages} detail pages, ${result.indexable} indexable`
      } catch (error) {
        fail(error.message)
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
  console.log(`Verified SEO artifact: ${ROUTES.length} routes, ${jsonDocuments} JSON-LD documents, ${graphEntities} graph entities in ${root}\n${dataAtlasStatus}`)
}

await main()
