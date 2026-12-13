#!/usr/bin/env node

import { constants } from 'node:fs'
import { createHash } from 'node:crypto'
import { lstat, open, readdir } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { DATA_ATLAS_ORIGIN, DATA_ATLAS_ROBOTS_POLICY_SCRIPT } from './data-atlas-seo-policy.mjs'


const ORIGIN = DATA_ATLAS_ORIGIN
const MAX_HTML_BYTES = 4 * 1024 * 1024
const MAX_SITEMAP_BYTES = 20 * 1024 * 1024
const MAX_SERVICES = 5
const MAX_PAGES = 10_000
const MAX_TOKENS = 100_000
const MAX_DEPTH = 32
const MAX_ATTRIBUTES = 32
const MAX_ATTRIBUTE_BYTES = 8 * 1024
const SERVICES = new Set(['company-employment', 'certifications', 'apartments', 'support-programs', 'medical-costs'])
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const fail = message => { throw new Error(`Data Atlas SEO verification failed: ${message}`) }

function authorityFromRegistry(registry, registryBytes) {
  const sources = new Map(registry.sources.map(source => [source.sourceId, source]))
  if (sources.size !== registry.sources.length) fail('source registry has duplicate identities')
  return Object.freeze({ registry, registryBytes, sources })
}

// Query strings and auth/private state are noindex. Ordinary fragments remain navigable.
export const QUERY_ROBOTS_SCRIPT = DATA_ATLAS_ROBOTS_POLICY_SCRIPT

function isSynthetic(value) { return /(?:^|[^a-z])(?:synthetic|fixture|example\.com)(?:[^a-z]|$)/i.test(String(value ?? '')) }
function isExternalProvenanceReference(value) {
  return exactHttps(value) || /^identity-ledger-sha256:[a-f0-9]{64}$/.test(value)
}
function coreValues(record) {
  const values = []
  if (record?.schemaVersion === 'certification-staged-metadata-v1' && typeof record.name === 'string' && record.name.trim()) {
    values.push({ value: record.name, unit: '' })
  }
  const pending = [{ value: record, depth: 0 }]
  let seen = 0
  while (pending.length) {
    const { value, depth } = pending.pop()
    if (++seen > 100_000 || depth > MAX_DEPTH) fail('record exceeds structural bounds')
    if (Array.isArray(value)) { for (const item of value) pending.push({ value: item, depth: depth + 1 }); continue }
    if (!value || typeof value !== 'object') continue
    if ((value.status === 'reported_value' || value.status === 'reported_zero') && ((typeof value.value === 'number' && Number.isFinite(value.value)) || (typeof value.value === 'string' && /^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value.value)))) {
      values.push({ value: String(value.value), unit: value.unit == null ? '' : String(value.unit) })
    }
    for (const child of Object.values(value)) pending.push({ value: child, depth: depth + 1 })
  }
  return values
}

// Pure eligibility policy only. Source authority is established exclusively by verifyDataAtlasSeo.
export function classifyIndexablePolicyOnly(facts) {
  if (!facts || Object.keys(facts).length !== 3 || !['manifest', 'record', 'sources'].every(key => Object.hasOwn(facts, key))) return false
  const { manifest, record, sources } = facts
  if (!(sources instanceof Map)) return false
  const certificationMetadata = record?.schemaVersion === 'certification-staged-metadata-v1'
  if (!manifest || !record || manifest.releaseState !== 'available' || manifest.freshnessState === 'expired' ||
      (record.recordState !== 'in_scope' && !certificationMetadata)) return false
  if (manifest.service === 'support-programs' || manifest.service === 'medical-costs' || coreValues(record).length === 0) return false
  const ids = new Set(manifest.sources ?? [])
  for (const reference of record.sourceRefs ?? []) {
    if (sources.has(reference)) ids.add(reference)
    else if (!isExternalProvenanceReference(reference)) return false
  }
  if (ids.size === 0) return false
  for (const id of ids) {
    const source = sources.get(id)
    const permissions = source?.reviewSeal?.permissions
    if (!source || source.service !== manifest.service || source.status !== 'approved' || permissions?.normalize !== true || permissions?.redistribute !== true) return false
    if ([id, source.provider, source.canonicalDocumentUrl, source.officialDatasetId].some(isSynthetic)) return false
  }
  return true
}

function decodeEntities(text) {
  if (/&(?!(?:#\d+|#x[0-9a-fA-F]+|amp|lt|gt|quot|apos);)/.test(text)) fail('unknown or unescaped HTML entity')
  return text.replace(/&(?:#(\d+)|#x([0-9a-fA-F]+)|(amp|lt|gt|quot|apos));/g, (whole, decimal, hex, named) => {
    if (named) return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[named]
    const code = Number.parseInt(decimal ?? hex, hex ? 16 : 10)
    if (!Number.isInteger(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) fail('invalid HTML entity')
    return String.fromCodePoint(code)
  })
}

function parseAttributes(source) {
  const attributes = new Map()
  let position = 0
  while (/\s/.test(source[position] ?? '')) position++
  const name = /^[A-Za-z][A-Za-z0-9:-]*/.exec(source.slice(position))?.[0]?.toLowerCase()
  if (!name) fail('malformed HTML start tag')
  position += name.length
  let selfClosing = false
  while (position < source.length) {
    while (/\s/.test(source[position] ?? '')) position++
    if (position === source.length) break
    if (source[position] === '/' && position === source.length - 1) { selfClosing = true; break }
    const key = /^[A-Za-z_:][A-Za-z0-9_.:-]*/.exec(source.slice(position))?.[0]?.toLowerCase()
    if (!key) fail('malformed HTML attribute')
    position += key.length
    if (attributes.has(key) || attributes.size >= MAX_ATTRIBUTES) fail('duplicate or excessive HTML attributes')
    if (key.startsWith('on') || ['style', 'srcdoc'].includes(key)) fail(`unsafe attribute ${key}`)
    while (/\s/.test(source[position] ?? '')) position++
    let value = null
    if (source[position] === '=') {
      position++; while (/\s/.test(source[position] ?? '')) position++
      const quote = source[position]
      if (quote !== '"' && quote !== "'") fail('HTML attributes must be quoted')
      const end = source.indexOf(quote, position + 1)
      if (end < 0) fail('unclosed HTML attribute')
      const raw = source.slice(position + 1, end)
      if (Buffer.byteLength(raw) > MAX_ATTRIBUTE_BYTES || raw.includes('<')) fail('unsafe or oversized HTML attribute')
      value = decodeEntities(raw); position = end + 1
    }
    attributes.set(key, value)
  }
  return { name, attributes, selfClosing }
}

const allowedAttributes = new Map(Object.entries({
  html: ['lang'], head: [], meta: ['charset', 'name', 'content'], link: ['rel', 'href'], title: [], body: [], main: [],
  section: ['aria-labelledby', 'data-atlas-scope'], h1: ['id'], h2: ['id'], h3: ['id'], p: ['data-atlas-core-value', 'data-unit', 'data-atlas-source', 'data-atlas-scope'],
  time: ['data-atlas-observed-at'], a: ['href'], dl: [], dt: [], dd: ['data-atlas-core-value', 'data-unit'], ul: [], li: ['data-atlas-core-value', 'data-unit'],
  span: ['data-atlas-core-value', 'data-unit'], strong: [], table: [], thead: [], tbody: [], tr: [], th: [], td: ['data-atlas-core-value', 'data-unit'],
  aside: ['data-atlas-scope'], script: ['data-data-atlas-robots-policy'], template: [],
}).map(([name, attributes]) => [name, new Set(attributes)]))
const allowedTags = new Set(allowedAttributes.keys())
const voidTags = new Set(['meta', 'link'])
function parseDetailHtml(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0 || bytes.length > MAX_HTML_BYTES) fail('detail HTML exceeds byte bounds')
  let html
  try { html = new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { fail('detail HTML must be UTF-8') }
  const stack = [], frames = []
  const result = { canonicals: [], robots: [], titles: 0, h1: [], cores: [], dates: [], sources: [], scopes: [], policyScripts: [] }
  let position = 0, tokens = 0, phase = 'before', inertDepth = 0
  const addText = raw => {
    if (!raw) return
    const value = decodeEntities(raw)
    for (const frame of frames) frame.text += value
    if (!['head', 'body'].includes(phase) && value.trim()) fail('text outside document')
  }
  const closeFrame = name => {
    const frame = frames.pop()
    if (!frame || frame.name !== name || stack.pop() !== name) fail(`mismatched closing tag ${name}`)
    if (frame.opensInertTemplate) {
      if (inertDepth <= 0) fail('template inert depth underflow')
      inertDepth--
    }
    if (frame.inert) return
    const text = frame.text.trim()
    if (name === 'h1') result.h1.push(text)
    if (frame.attributes.has('data-atlas-core-value')) result.cores.push({ value: frame.attributes.get('data-atlas-core-value'), unit: frame.attributes.get('data-unit') ?? '', text })
    if (frame.attributes.has('data-atlas-observed-at')) result.dates.push({ value: frame.attributes.get('data-atlas-observed-at'), text })
    if (frame.attributes.has('data-atlas-source')) result.sources.push({ id: frame.attributes.get('data-atlas-source'), href: frame.href, text })
    if (frame.attributes.has('data-atlas-scope')) result.scopes.push(text)
    if (name === 'script') result.policyScripts.push({ attributes: frame.attributes, text: frame.rawText })
  }
  while (position < html.length) {
    const start = html.indexOf('<', position)
    if (start < 0) { addText(html.slice(position)); break }
    addText(html.slice(position, start))
    if (++tokens > MAX_TOKENS) fail('detail HTML exceeds token bound')
    if (html.startsWith('<!--', start)) {
      const end = html.indexOf('-->', start + 4); if (end < 0 || html.slice(start + 4, end).includes('--')) fail('malformed HTML comment')
      position = end + 3; continue
    }
    const end = (() => { let quote = null; for (let i = start + 1; i < html.length; i++) { const c = html[i]; if (quote ? c === quote : c === '"' || c === "'") quote = quote ? null : c; else if (c === '>') return i } return -1 })()
    if (end < 0) fail('unclosed HTML tag')
    const token = html.slice(start + 1, end)
    if (/^!doctype\s+html\s*$/i.test(token)) { if (phase !== 'before') fail('misplaced doctype'); position = end + 1; continue }
    if (token.startsWith('/') ) {
      const name = /^\/\s*([A-Za-z][A-Za-z0-9:-]*)\s*$/.exec(token)?.[1]?.toLowerCase()
      if (!name) fail('malformed closing tag')
      if (name === 'head') { if (phase !== 'head') fail('misplaced head close'); phase = 'between' }
      else if (name === 'body') { if (phase !== 'body') fail('misplaced body close'); phase = 'afterBody' }
      else if (name === 'html') { if (phase !== 'afterBody') fail('misplaced html close'); phase = 'after' }
      closeFrame(name); position = end + 1; continue
    }
    if (token.startsWith('!') || token.startsWith('?')) fail('unsupported HTML declaration')
    const tag = parseAttributes(token)
    if (!allowedTags.has(tag.name)) fail(`unsupported element <${tag.name}>`)
    const tagAttributes = allowedAttributes.get(tag.name)
    for (const attribute of tag.attributes.keys()) if (!tagAttributes.has(attribute)) fail(`unsupported attribute ${attribute} on <${tag.name}>`)
    const inert = inertDepth > 0 || tag.name === 'template'
    if (tag.name === 'html') { if (phase !== 'before') fail('duplicate html root'); phase = 'beforeHead' }
    else if (tag.name === 'head') { if (phase !== 'beforeHead') fail('duplicate or misplaced head'); phase = 'head' }
    else if (tag.name === 'body') { if (phase !== 'between') fail('duplicate or misplaced body'); phase = 'body' }
    else if (!inert && !['head', 'body'].includes(phase)) fail(`element outside head or body: ${tag.name}`)
    if (!inert && phase === 'head' && !['html', 'head'].includes(tag.name)) {
      if (!['meta', 'link', 'title', 'script'].includes(tag.name)) fail(`unsupported element <${tag.name}> in head`)
      if (tag.name === 'link' && (tag.attributes.get('rel') ?? '').split(/\s+/).map(v => v.toLowerCase()).includes('canonical')) result.canonicals.push(tag.attributes.get('href'))
      if (tag.name === 'meta' && (tag.attributes.get('name') ?? '').toLowerCase() === 'robots') result.robots.push(tag.attributes.get('content'))
      if (tag.name === 'title') result.titles++
    }
    const frame = { name: tag.name, attributes: tag.attributes, text: '', rawText: '', href: null, inert, opensInertTemplate: tag.name === 'template' }
    if (tag.name === 'a' && !inert) {
      const href = tag.attributes.get('href')
      if (typeof href !== 'string' || !href.startsWith('https://')) fail('detail source links must use HTTPS')
      frame.href = href
      for (const parent of frames) if (parent.attributes.has('data-atlas-source')) parent.href = href
    }
    if (tag.name === 'script') {
      if (tag.attributes.size !== 1 || !tag.attributes.has('data-data-atlas-robots-policy') || (!inert && phase !== 'head')) fail('unsafe executable script')
      const close = html.toLowerCase().indexOf('</script>', end + 1); if (close < 0) fail('unclosed script')
      frame.rawText = html.slice(end + 1, close)
      frames.push(frame); stack.push(tag.name); closeFrame('script'); position = close + 9; continue
    }
    if (!tag.selfClosing && !voidTags.has(tag.name)) {
      if (stack.length >= MAX_DEPTH) fail('detail HTML exceeds depth bound')
      frames.push(frame); stack.push(tag.name); if (frame.opensInertTemplate) inertDepth++
    } else if (!voidTags.has(tag.name)) fail('unexpected self-closing element')
    position = end + 1
  }
  if (stack.length || phase !== 'after') fail('incomplete HTML document')
  return result
}

function exactHttps(value) { try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password && url.href === value } catch { return false } }
export function verifyDetailDocument({ htmlBytes, route, canonical, service, manifest, record, page, descriptor, sources, indexable, verifiedRecordSha256 = page.recordSha256 }) {
  if (canonical !== `${ORIGIN}${route}` || !route.startsWith('/') || route.includes('?') || route.includes('#')) fail('canonical route binding mismatch')
  if (manifest.service !== service || page.datasetVersion !== manifest.datasetVersion || page.recordId !== record.id || page.path !== descriptor.path || descriptor.schemaVersion !== 'page-html-v1') fail('page receipt or manifest binding mismatch')
  if (page.recordSha256 !== verifiedRecordSha256) fail('page receipt record hash mismatch')
  if (page.htmlSha256 !== sha(htmlBytes) || descriptor.sha256 !== sha(htmlBytes) || descriptor.byteCount !== htmlBytes.length) fail('page receipt HTML or descriptor hash binding mismatch')
  const document = parseDetailHtml(htmlBytes)
  if (document.titles !== 1) fail('detail must contain exactly one title')
  if (document.canonicals.length !== 1) fail('detail must contain exactly one canonical in head')
  if (document.canonicals[0] !== canonical) fail('detail canonical mismatch')
  if (document.robots.length !== 1 || document.robots[0] !== (indexable ? 'index,follow' : 'noindex,follow')) fail('detail robots policy mismatch')
  if (document.h1.length !== 1 || !document.h1[0]) fail('detail must contain exactly one nonempty H1')
  const values = coreValues(record)
  if (indexable && (values.length === 0 || !values.some(expected => document.cores.some(actual => actual.value === expected.value && actual.unit === expected.unit && actual.text.includes(expected.value))))) fail('detail is missing an actual core value')
  const observed = record.sourceObservedAt ?? manifest.sourceObservedAt
  if (!observed || !document.dates.some(date => date.value === observed && date.text.includes(observed))) fail('detail is missing the exact source observed date')
  const ids = new Set((record.sourceRefs ?? []).filter(id => sources.has(id)))
  for (const id of ids) {
    const source = sources.get(id), url = source?.canonicalDocumentUrl, attribution = source?.license?.attribution ?? source?.reviewSeal?.attribution
    if (!source || !exactHttps(url) || typeof attribution !== 'string' || !document.sources.some(actual => actual.id === id && actual.href === url && actual.text.includes(attribution))) fail(`detail is missing source attribution or official HTTPS source for ${id}`)
  }
  const scopeParts = [manifest.scopeText, ...(manifest.exclusions ?? [])]
  if (!scopeParts.every(part => typeof part === 'string' && document.scopes.some(text => text.includes(part)))) fail('detail is missing bounded scope or limitations text')
  if (document.policyScripts.length !== 1 || document.policyScripts[0].text !== QUERY_ROBOTS_SCRIPT) fail('detail query/auth/hash robots policy is missing or altered')
}

function parseSitemap(xml) {
  if (Buffer.byteLength(xml) > MAX_SITEMAP_BYTES || /<!DOCTYPE|<!ENTITY/i.test(xml)) fail('sitemap exceeds bounds or contains declarations')
  const locations = [], stack = [], fields = new Set(['loc', 'lastmod', 'changefreq', 'priority'])
  let position = 0, tokens = 0, text = '', currentFields = null
  while (position < xml.length) {
    const start = xml.indexOf('<', position)
    const raw = xml.slice(position, start < 0 ? xml.length : start)
    if (fields.has(stack.at(-1))) {
      text += decodeEntities(raw)
      if (text.length > 8192) fail('sitemap field exceeds text bound')
    } else if (raw.trim()) fail('sitemap text outside a standard field')
    if (start < 0) break
    if (++tokens > MAX_TOKENS) fail('sitemap token bound exceeded')
    if (xml.startsWith('<?', start)) { const end = xml.indexOf('?>', start + 2); if (end < 0) fail('malformed sitemap declaration'); position = end + 2; continue }
    if (xml.startsWith('<!--', start)) { const end = xml.indexOf('-->', start + 4); if (end < 0) fail('malformed sitemap comment'); position = end + 3; continue }
    const end = xml.indexOf('>', start + 1); if (end < 0) fail('unclosed sitemap tag')
    const token = xml.slice(start + 1, end)
    if (token.startsWith('/')) {
      const name = /^\/\s*([A-Za-z]+)\s*$/.exec(token)?.[1]
      if (!name || stack.pop() !== name) fail('malformed sitemap structure')
      if (fields.has(name)) {
        const value = text.trim(); if (!value) fail('empty sitemap field')
        if (name === 'loc') locations.push(value)
        text = ''
      } else if (name === 'url') {
        if (!currentFields || !currentFields.has('loc')) fail('sitemap URL lacks loc')
        currentFields = null
      }
    } else {
      const parsed = parseAttributes(token), parent = stack.at(-1)
      const valid = parsed.name === 'urlset' ? stack.length === 0
        : parsed.name === 'url' ? parent === 'urlset'
          : fields.has(parsed.name) && parent === 'url'
      if (parsed.selfClosing || !valid) fail('malformed sitemap structure')
      if (parsed.name !== 'urlset' && parsed.attributes.size) fail('sitemap child attributes are forbidden')
      if (parsed.name === 'url') currentFields = new Set()
      if (fields.has(parsed.name)) {
        if (!currentFields || currentFields.has(parsed.name)) fail('duplicate sitemap URL field')
        currentFields.add(parsed.name); text = ''
      }
      stack.push(parsed.name)
    }
    position = end + 1
  }
  if (stack.length || currentFields) fail('unclosed sitemap structure')
  return locations
}

export function verifyDataAtlasSitemap(xml, { expectedUrls, detailPrefixes }) {
  const locations = parseSitemap(xml), seen = new Set()
  for (const location of locations) {
    if (seen.has(location)) fail(`sitemap duplicate URL ${location}`); seen.add(location)
    let url; try { url = new URL(location) } catch { fail('sitemap contains invalid URL') }
    if (url.origin !== ORIGIN) continue
    const relevant = detailPrefixes.some(prefix => url.pathname.startsWith(prefix) && url.pathname !== prefix)
    if (relevant && (url.search || url.hash || /(?:^|\/)(?:auth|callback|private|state)(?:\/|$)/i.test(url.pathname))) fail(`sitemap contains query/auth/private detail URL ${location}`)
  }
  const actual = new Set([...seen].filter(location => { try { const url = new URL(location); return url.origin === ORIGIN && detailPrefixes.some(prefix => url.pathname.startsWith(prefix) && url.pathname !== prefix) } catch { return false } }))
  if (actual.size !== expectedUrls.size || [...expectedUrls].some(url => !actual.has(url))) fail(`sitemap detail set mismatch; expected ${expectedUrls.size}, found ${actual.size}`)
}

async function safeRead(target, max, label) {
  const stat = await lstat(target).catch(() => fail(`${label} is missing`))
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > max) fail(`${label} must be a bounded regular file`)
  const handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try { const bytes = await handle.readFile(); if (bytes.length !== stat.size || bytes.length > max) fail(`${label} changed or exceeds bounds`); return bytes } finally { await handle.close() }
}
async function realDirectory(target, label) { const stat = await lstat(target).catch(() => fail(`${label} is missing`)); if (!stat.isDirectory() || stat.isSymbolicLink()) fail(`${label} must be a regular directory without symlink`) }

export async function verifyExactDetailInventory(base, expected, { allowRootIndex = false } = {}) {
  await realDirectory(base, 'installed detail root')
  const found = new Set(), pending = [{ directory: base, depth: 0 }]
  let entries = 0
  while (pending.length) {
    const { directory, depth } = pending.pop()
    if (depth > 16) fail('installed detail inventory exceeds depth bound')
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (++entries > MAX_PAGES * 4) fail('installed detail inventory exceeds cardinality bound')
      const target = path.join(directory, entry.name), relative = path.relative(base, target).split(path.sep).join('/')
      const stat = await lstat(target)
      if (stat.isSymbolicLink()) fail('installed detail inventory contains a symlink')
      if (stat.isDirectory()) pending.push({ directory: target, depth: depth + 1 })
      else if (stat.isFile()) {
        if (allowRootIndex && relative === 'index.html') continue
        if (!expected.has(target) || found.has(target)) fail(`installed detail inventory has an extra file: ${relative}`)
        found.add(target)
      } else fail('installed detail inventory contains a special entry')
    }
  }
  if (found.size !== expected.size || [...expected].some(target => !found.has(target))) fail('installed detail inventory is missing a manifest detail page')
}

export async function verifyDataAtlasSeo(siteRoot) {
  if (arguments.length !== 1) fail('caller options are forbidden')
  const root = path.resolve(siteRoot), artifactsRoot = path.join(root, 'data-artifacts')
  await realDirectory(root, 'site root'); await realDirectory(artifactsRoot, 'data-artifacts authority')
  const entries = await readdir(artifactsRoot, { withFileTypes: true })
  if (entries.length === 0 || entries.length > MAX_SERVICES) fail('data-artifacts service cardinality is invalid')
  const [{ verifyDataAtlasActivePointerForAssembly }, { routeFor }, sourceReview] = await Promise.all([
    import('./verify-data-atlas-artifacts.mjs'), import('./install-data-atlas-pages.mjs'), import('./data-atlas-source-review.mjs'),
  ])
  let authority
  try {
    const registryBytes = sourceReview.boundedRead(path.join(sourceReview.REPO_ROOT, sourceReview.REGISTRY_REL), 1024 * 1024, sourceReview.REPO_ROOT)
    const registry = sourceReview.validateRegistry(JSON.parse(registryBytes))
    authority = authorityFromRegistry(registry, registryBytes)
  } catch { fail('tracked source registry is absent or invalid') }
  const expectedUrls = new Set(), identities = new Set()
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!SERVICES.has(entry.name) || !entry.isDirectory() || entry.isSymbolicLink()) fail('data-artifacts contains an unknown or unsafe service')
    const serviceRoot = path.join(artifactsRoot, entry.name)
    const sources = authority.sources
    const verified = await verifyDataAtlasActivePointerForAssembly(serviceRoot)
    const context = verified.current, manifest = context.manifest
    if (!Array.isArray(manifest.sources) || manifest.sources.length === 0 || manifest.sources.some(id => authority.sources.get(id)?.service !== entry.name)) fail('manifest source set is not bound to external authority')
    if (context.certificationProjection) {
      if (context.certificationProjection.sourceRegistrySha256 !== sha(authority.registryBytes)) fail('artifact source registry pin does not match tracked authority')
      const decisions = context.certificationProjection.decisions
      if (decisions.length !== manifest.sources.length || decisions.some((decision, index) => decision.sourceId !== manifest.sources[index] || authority.sources.get(decision.sourceId)?.reviewSeal?.decisionSha256 !== decision.decisionSha256)) fail('artifact decision pins do not match tracked authority')
    }
    if (manifest.pages.length > MAX_PAGES) fail('page cardinality exceeds limit')
    const expectedInstalled = new Set()
    for (const page of manifest.pages) {
      const identity = `${entry.name}\0${page.recordId}`; if (identities.has(identity)) fail('duplicate detail identity'); identities.add(identity)
      const descriptor = manifest.files.find(file => file.path === page.path && file.schemaVersion === 'page-html-v1')
      const record = context.records?.get(page.recordId)
      if (!descriptor || !record) fail('manifest page lacks exact descriptor or record authority')
      if (!Array.isArray(record.sourceRefs) || record.sourceRefs.some(reference => authority.sources.has(reference) ? authority.sources.get(reference).service !== entry.name : !isExternalProvenanceReference(reference))) fail('record source set is not bound to external authority')
      const parts = routeFor(page.path, entry.name), publicBenefits = entry.name === 'company-employment' && parts[0] === 'benefits'
      const route = `/${publicBenefits ? '' : 'data/'}${parts.join('/')}/`, canonical = `${ORIGIN}${route}`
      const installed = path.join(root, ...(publicBenefits ? [] : ['data']), ...parts, 'index.html')
      expectedInstalled.add(installed)
      const htmlBytes = await safeRead(installed, MAX_HTML_BYTES, `installed detail ${route}`)
      const indexable = classifyIndexablePolicyOnly({ manifest, record, sources: authority.sources })
      verifyDetailDocument({ htmlBytes, route, canonical, service: entry.name, manifest, record, page, descriptor, sources, indexable })
      if (indexable) expectedUrls.add(canonical)
    }
    const detailRoot = entry.name === 'company-employment' ? path.join(root, 'benefits/company') : path.join(root, 'data', entry.name)
    await verifyExactDetailInventory(detailRoot, expectedInstalled, { allowRootIndex: entry.name === 'company-employment' })
  }
  const sitemap = new TextDecoder('utf-8', { fatal: true }).decode(await safeRead(path.join(root, 'sitemap.xml'), MAX_SITEMAP_BYTES, 'sitemap'))
  verifyDataAtlasSitemap(sitemap, { expectedUrls, detailPrefixes: ['/data/', '/benefits/company/'] })
  return { services: entries.length, pages: identities.size, indexable: expectedUrls.size }
}

async function main() {
  if (process.argv.length !== 3) { process.stderr.write('Usage: node scripts/verify-data-atlas-seo.mjs <siteRoot>\n'); process.exitCode = 2; return }
  try { const result = await verifyDataAtlasSeo(process.argv[2]); process.stdout.write(`Verified Data Atlas SEO: ${result.services} services, ${result.pages} detail pages, ${result.indexable} indexable\n`) }
  catch (error) { process.stderr.write(`${error.message}\n`); process.exitCode = 1 }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main()
