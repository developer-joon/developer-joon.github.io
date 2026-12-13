#!/usr/bin/env node

import { constants, closeSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readSync, readdirSync, realpathSync, renameSync, rmdirSync, unlinkSync, writeSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { canonicalJsonBytes, verifyDataAtlasActivePointerForAssembly } from './verify-data-atlas-artifacts.mjs'
import { boundedRead, validateRegistry } from './data-atlas-source-review.mjs'

const ORIGIN = 'https://www.breadlab.ai'
const SERVICES = new Set(['company-employment', 'certifications', 'apartments', 'support-programs', 'medical-costs'])
const COMPONENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const MAX_HTML = 4 * 1024 * 1024
const MAX_SITEMAP = 20 * 1024 * 1024
const MAX_PAGES = 10_000
const MAX_AGGREGATE_HTML = 256 * 1024 * 1024
const MAX_SITEMAP_START_TAG = 1024
const MAX_SITEMAP_XML_NAME = 128
const MAX_SITEMAP_ATTRIBUTE_VALUE = 256
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const fail = details => {
  const error = new Error('installation-failed')
  if (details) Object.assign(error, details)
  throw error
}

export function assertPageCountWithinLimit(count) { if (!Number.isInteger(count) || count < 0 || count > MAX_PAGES) fail() }
export function addAggregateHtmlBytes(total, size) {
  const next = total + size
  if (!Number.isSafeInteger(next) || next > MAX_AGGREGATE_HTML) fail()
  return next
}

function args(argv) {
  if (argv.length !== 4) fail()
  const values = {}
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i], value = argv[i + 1]
    if (!['--site-root', '--source-registry'].includes(flag) || !value || Object.hasOwn(values, flag)) fail()
    values[flag] = value
  }
  if (!path.isAbsolute(values['--site-root']) || path.resolve(values['--site-root']) !== values['--site-root']) fail()
  const registry = values['--source-registry']
  if (registry.includes('\\') || registry.includes('\0') || (!path.isAbsolute(registry) && (path.normalize(registry) !== registry || registry.split(path.sep).some(part => !part || part === '.' || part === '..')))) fail()
  if (path.isAbsolute(registry) && path.resolve(registry) !== registry) fail()
  return { siteRoot: values['--site-root'], registryPath: path.resolve(registry) }
}

function realDirectory(target) {
  const parsed = path.parse(target)
  let current = parsed.root
  for (const part of target.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part)
    const stat = lstatSync(current)
    if (stat.isSymbolicLink() || !stat.isDirectory()) fail()
  }
}

function realRegularFile(target) {
  const parsed = path.parse(target)
  const parts = target.slice(parsed.root.length).split(path.sep).filter(Boolean)
  let current = parsed.root
  if (!lstatSync(current).isDirectory()) fail()
  for (let index = 0; index < parts.length; index++) {
    current = path.join(current, parts[index])
    const stat = lstatSync(current)
    if (stat.isSymbolicLink() || (index === parts.length - 1 ? !stat.isFile() : !stat.isDirectory())) fail()
  }
  if (realpathSync(target) !== target) fail()
}

function missingOrStat(target) {
  try { return lstatSync(target) } catch (error) { if (error.code === 'ENOENT') return null; throw error }
}

function readRegular(target, cap) {
  const before = missingOrStat(target)
  if (!before || before.isSymbolicLink() || !before.isFile() || before.size > cap) fail()
  const fd = openSync(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.size !== before.size || stat.dev !== before.dev || stat.ino !== before.ino) fail()
    const bytes = Buffer.alloc(stat.size)
    let offset = 0
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, offset)
      if (count <= 0) fail()
      offset += count
    }
    return bytes
  } finally { closeSync(fd) }
}

function parseJson(bytes) {
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) } catch { fail() }
}

function decodeXml(value) {
  if (/&(?!(?:amp|lt|gt|quot|apos);)/.test(value)) fail()
  return value.replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&apos;', "'")
}

function isAsciiLetter(code) { return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) }
function isXmlNameStart(character) {
  const code = character?.charCodeAt(0) ?? -1
  return isAsciiLetter(code) || code === 58 || code === 95
}
function isXmlNameCharacter(character) {
  const code = character?.charCodeAt(0) ?? -1
  return isAsciiLetter(code) || (code >= 48 && code <= 57) || code === 45 || code === 46 || code === 58 || code === 95
}
function isXmlWhitespace(character) { return character === '\t' || character === '\n' || character === '\r' || character === ' ' }

function boundedPosition(position) {
  if (position > MAX_SITEMAP_START_TAG) fail({ code: 'SITEMAP_START_TAG_LIMIT' })
}

function scanXmlName(source, position) {
  if (!isXmlNameStart(source[position])) fail()
  const start = position++
  while (isXmlNameCharacter(source[position])) {
    position++
    if (position - start > MAX_SITEMAP_XML_NAME) fail({ code: 'SITEMAP_XML_NAME_LIMIT' })
    boundedPosition(position)
  }
  return position
}

export function parseSitemapStartTag(source, { root = false } = {}) {
  let position = 0
  while (isXmlWhitespace(source[position])) { position++; boundedPosition(position) }
  const nameStart = position
  position = scanXmlName(source, position)
  const name = source.slice(nameStart, position)
  const attributeLimit = root && name === 'urlset' ? 3 : 0
  const attributes = new Map()
  let selfClosing = false
  while (position < source.length) {
    while (isXmlWhitespace(source[position])) { position++; boundedPosition(position) }
    if (position === source.length) break
    if (source[position] === '/' && position === source.length - 1) { selfClosing = true; break }
    const attributeStart = position
    position = scanXmlName(source, position)
    const attribute = source.slice(attributeStart, position)
    const attributeCount = attributes.size + 1
    if (attributeCount > attributeLimit) fail({
      code: 'SITEMAP_ATTRIBUTE_LIMIT', attributeCount, attributeLimit,
    })
    if (attributes.has(attribute)) fail()
    while (isXmlWhitespace(source[position])) { position++; boundedPosition(position) }
    if (source[position++] !== '=') fail()
    boundedPosition(position)
    while (isXmlWhitespace(source[position])) { position++; boundedPosition(position) }
    const quote = source[position]
    if (quote !== '"' && quote !== "'") fail()
    const start = ++position
    while (position < source.length && source[position] !== quote) {
      position++
      if (position - start > MAX_SITEMAP_ATTRIBUTE_VALUE) fail({ code: 'SITEMAP_ATTRIBUTE_VALUE_LIMIT' })
      boundedPosition(position)
    }
    if (position === source.length || source.slice(start, position).includes('<')) fail()
    attributes.set(attribute, decodeXml(source.slice(start, position))); position++
    boundedPosition(position)
  }
  return { name, attributes, selfClosing }
}

function sitemapLocations(xml) {
  if (Buffer.byteLength(xml) > MAX_SITEMAP || /<!DOCTYPE|<!ENTITY/i.test(xml)) fail()
  const fields = ['loc', 'lastmod', 'changefreq', 'priority']
  const stack = [], locations = [], seen = new Set()
  let rootSeen = false, rootClosed = false, rootCloseOffset = -1, currentUrl = null, field = null
  let position = 0, tokens = 0, firstNonWhitespaceSeen = false
  const text = raw => {
    const decoded = decodeXml(raw)
    if (field) field.text += decoded
    else if (decoded.trim()) fail()
  }
  while (position < xml.length) {
    const start = xml.indexOf('<', position)
    const rawText = xml.slice(position, start < 0 ? xml.length : start)
    text(rawText)
    if (rawText.trim()) firstNonWhitespaceSeen = true
    if (start < 0) break
    if (++tokens > 200_000) fail()
    if (xml.startsWith('<!--', start)) {
      const end = xml.indexOf('-->', start + 4)
      if (end < 0 || xml.slice(start + 4, end).includes('--')) fail()
      firstNonWhitespaceSeen = true; position = end + 3; continue
    }
    if (xml.startsWith('<?', start)) {
      const end = xml.indexOf('?>', start + 2); if (end < 0) fail()
      const body = xml.slice(start + 2, end)
      const target = /^([A-Za-z_:][A-Za-z0-9_.:-]*)(?:[\t\n\r ]|$)/.exec(body)?.[1]
      if (!target) fail()
      if (target.toLowerCase() === 'xml') {
        if (target !== 'xml' || firstNonWhitespaceSeen || rootSeen || stack.length || !/^xml[\t\n\r ]+version=(?:"1\.0"|'1\.0')(?:[\t\n\r ]+encoding=(?:"UTF-8"|'UTF-8'))?[\t\n\r ]*$/.test(body)) fail()
      }
      firstNonWhitespaceSeen = true; position = end + 2; continue
    }
    firstNonWhitespaceSeen = true
    if (xml.startsWith('<!', start)) fail()
    const end = xml.indexOf('>', start + 1); if (end < 0) fail()
    const token = xml.slice(start + 1, end)
    const closing = /^\/\s*([A-Za-z_:][A-Za-z0-9_.:-]*)\s*$/.exec(token)
    if (closing) {
      const name = closing[1]
      if (stack.pop() !== name) fail()
      if (fields.includes(name)) {
        const value = field?.text.trim()
        if (!value) fail()
        if (name === 'loc') currentUrl.location = value
        field = null
      } else if (name === 'url') {
        if (!currentUrl || !currentUrl.location || currentUrl.lastField < 0 || seen.has(currentUrl.location)) fail()
        let parsed; try { parsed = new URL(currentUrl.location) } catch { fail() }
        if (!['http:', 'https:'].includes(parsed.protocol)) fail()
        seen.add(currentUrl.location); locations.push(currentUrl.location); currentUrl = null
      } else if (name === 'urlset') {
        if (rootClosed) fail()
        rootClosed = true; rootCloseOffset = start
      }
    } else {
      const opening = parseSitemapStartTag(token, { root: stack.length === 0 })
      const name = opening.name, parent = stack.at(-1)
      if (!stack.length) {
        const minimalRoot = opening.attributes.size === 1
        const jekyllRoot = opening.attributes.size === 3 &&
          opening.attributes.get('xmlns:xsi') === 'http://www.w3.org/2001/XMLSchema-instance' &&
          opening.attributes.get('xsi:schemaLocation') === 'http://www.sitemaps.org/schemas/sitemap/0.9 http://www.sitemaps.org/schemas/sitemap/0.9/sitemap.xsd'
        if (rootSeen || rootClosed || name !== 'urlset' || opening.selfClosing ||
            opening.attributes.get('xmlns') !== 'http://www.sitemaps.org/schemas/sitemap/0.9' || (!minimalRoot && !jekyllRoot)) fail()
        rootSeen = true
      } else if (stack.length === 1) {
        if (parent !== 'urlset' || name !== 'url' || opening.selfClosing || opening.attributes.size) fail()
        currentUrl = { location: '', lastField: -1 }
      } else if (stack.length === 2) {
        const fieldIndex = fields.indexOf(name)
        if (parent !== 'url' || fieldIndex < 0 || opening.selfClosing || opening.attributes.size || fieldIndex <= currentUrl.lastField || (currentUrl.lastField < 0 && fieldIndex !== 0)) fail()
        currentUrl.lastField = fieldIndex; field = { text: '' }
      } else fail()
      stack.push(name)
    }
    position = end + 1
  }
  if (stack.length || !rootSeen || !rootClosed || currentUrl || field) fail()
  return { locations, rootCloseOffset }
}

export function routeFor(pagePath, service) {
  if (typeof pagePath !== 'string' || pagePath.includes('%') || pagePath.includes('\\') || /[\u0000-\u001f\u007f]/.test(pagePath) || pagePath.includes('//')) fail()
  const parts = pagePath.split('/')
  const companyRoute = service === 'company-employment' && parts.length === 5 && parts[0] === 'pages' && parts[1] === 'benefits' && parts[2] === 'company' && parts[4] === 'index.html'
  if (companyRoute) {
    if (!COMPONENT.test(parts[3]) || parts[3] === '.' || parts[3] === '..') fail()
    return ['benefits', 'company', parts[3]]
  }
  if (parts.length < 4 || parts[0] !== 'pages' || parts[1] !== service || parts.at(-1) !== 'index.html') fail()
  const route = parts.slice(1, -1)
  if (route.length < 2 || route.some(part => !COMPONENT.test(part) || part === '.' || part === '..')) fail()
  return route
}

const RECORD_SCHEMA_VERSIONS = new Set([
  'company-employment-v1', 'certification-v1', 'certification-staged-metadata-v1',
  'apartment-cost-v1', 'support-program-v1', 'medical-cost-v1',
])

function recordsFor(context) {
  const records = new Map()
  for (const descriptor of context.manifest.files) {
    if (descriptor.schemaVersion !== 'shard-v1' && !RECORD_SCHEMA_VERSIONS.has(descriptor.schemaVersion)) continue
    const bytes = readRegular(path.join(context.root, ...descriptor.path.split('/')), 32 * 1024 * 1024)
    const value = parseJson(bytes)
    const list = descriptor.schemaVersion === 'shard-v1' ? value.records : [value]
    if (!Array.isArray(list)) fail()
    for (const record of list) {
      if (!record || typeof record.id !== 'string' || records.has(record.id)) fail()
      records.set(record.id, record)
    }
  }
  return records
}

function approved(manifest, registry) {
  const sources = new Map(registry.sources.map(source => [source.sourceId, source]))
  return manifest.sources.every(id => {
    const source = sources.get(id)
    return source && source.service === manifest.service && source.status === 'approved' && source.reviewSeal && source.reviewSeal.permissions.normalize === true && source.reviewSeal.permissions.redistribute === true
  })
}

function assertCertificationAuthorityBinding(context, service, registry, registryBytes) {
  if (service !== 'certifications') return
  const projection = context.certificationProjection
  if (!projection || projection.sourceRegistrySha256 !== digest(registryBytes)) fail()
  const sources = new Map(registry.sources.map(source => [source.sourceId, source]))
  if (sources.size !== registry.sources.length || projection.decisions.length !== context.manifest.sources.length) fail()
  for (let index = 0; index < context.manifest.sources.length; index++) {
    const sourceId = context.manifest.sources[index]
    const source = sources.get(sourceId)
    const decision = projection.decisions[index]
    if (!source || source.service !== service || source.status !== 'approved' ||
        source.reviewSeal?.permissions?.normalize !== true || source.reviewSeal?.permissions?.redistribute !== true ||
        decision?.sourceId !== sourceId || decision.decisionSha256 !== source.reviewSeal.decisionSha256) fail()
  }
}

export function assertNoPlannedDestinationOverlap(destinations) {
  const ordered = [...destinations].sort((left, right) => left < right ? -1 : left > right ? 1 : 0)
  for (let index = 1; index < ordered.length; index++) {
    const relative = path.relative(ordered[index - 1], ordered[index])
    if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) fail()
  }
}

function preflightParents(siteRoot, destination) {
  const relative = path.relative(siteRoot, path.dirname(destination))
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) fail()
  let current = siteRoot
  for (const part of relative.split(path.sep)) {
    current = path.join(current, part)
    const stat = missingOrStat(current)
    if (!stat) return
    if (stat.isSymbolicLink() || !stat.isDirectory()) fail()
  }
}

function ensureParents(siteRoot, destination, ownedDirs) {
  const relative = path.relative(siteRoot, path.dirname(destination))
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) fail()
  let current = siteRoot
  for (const part of relative.split(path.sep)) {
    current = path.join(current, part)
    const stat = missingOrStat(current)
    if (stat) { if (stat.isSymbolicLink() || !stat.isDirectory()) fail() }
    else { mkdirSync(current, 0o755); ownedDirs.push(current) }
  }
}

function writeFileDurable(destination, bytes, ownedFiles) {
  const temp = path.join(path.dirname(destination), `.atlas-${randomBytes(12).toString('hex')}.tmp`)
  let fd
  try {
    fd = openSync(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o644)
    let offset = 0
    while (offset < bytes.length) {
      if (process.env.DATA_ATLAS_INSTALL_FAULT === 'page-write') fail()
      const count = writeSync(fd, bytes, offset, bytes.length - offset, offset)
      if (count <= 0) fail()
      offset += count
    }
    fsyncSync(fd); closeSync(fd); fd = undefined
    renameSync(temp, destination); ownedFiles.push(destination)
    const parent = openSync(path.dirname(destination), constants.O_RDONLY); try { fsyncSync(parent) } finally { closeSync(parent) }
  } finally {
    if (fd !== undefined) try { closeSync(fd) } catch {}
    try { unlinkSync(temp) } catch {}
  }
}

function atomicSitemap(target, bytes) {
  const temp = path.join(path.dirname(target), `.sitemap-${randomBytes(12).toString('hex')}.tmp`)
  let fd
  try {
    fd = openSync(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o644)
    let offset = 0
    while (offset < bytes.length) { const count = writeSync(fd, bytes, offset, bytes.length - offset, offset); if (count <= 0) fail(); offset += count }
    fsyncSync(fd); closeSync(fd); fd = undefined
    if (process.env.DATA_ATLAS_INSTALL_FAULT === 'sitemap-rename') fail()
    renameSync(temp, target)
    const parent = openSync(path.dirname(target), constants.O_RDONLY)
    try { fsyncSync(parent) } catch { /* rename is the sitemap commit boundary */ } finally { closeSync(parent) }
  } finally {
    if (fd !== undefined) try { closeSync(fd) } catch {}
    try { unlinkSync(temp) } catch {}
  }
}

function mergeSitemap(bytes, urls) {
  const xml = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  const parsed = sitemapLocations(xml)
  const existing = new Set(parsed.locations)
  const additions = [...new Set(urls)].filter(url => !existing.has(url)).sort()
  if (!additions.length) return bytes
  const nodes = additions.map(url => `  <url><loc>${url.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')}</loc></url>`).join('\n')
  const merged = Buffer.from(`${xml.slice(0, parsed.rootCloseOffset)}\n${nodes}\n${xml.slice(parsed.rootCloseOffset)}`)
  if (merged.length > MAX_SITEMAP) fail()
  sitemapLocations(new TextDecoder('utf-8', { fatal: true }).decode(merged))
  return merged
}

function rollback(files, dirs) {
  for (const file of [...files].reverse()) try { unlinkSync(file) } catch {}
  for (const dir of [...dirs].reverse()) try { rmdirSync(dir) } catch {}
}

export function buildInstallPlan({ siteRoot, service, context }) {
  const manifest = context.manifest
  assertPageCountWithinLimit(manifest.pages.length)
  const pageDescriptors = new Map()
  for (const descriptor of manifest.files) {
    if (descriptor.schemaVersion !== 'page-html-v1') continue
    if (pageDescriptors.has(descriptor.path)) fail()
    pageDescriptors.set(descriptor.path, descriptor)
  }
  if (pageDescriptors.size !== manifest.pages.length) fail()
  const records = recordsFor(context, service)
  const plans = [], destinations = new Set(), routes = new Set(), recordIds = new Set()
  let aggregate = 0
  for (const page of manifest.pages) {
    const descriptor = pageDescriptors.get(page.path)
    const record = records.get(page.recordId)
    if (!descriptor || !Number.isInteger(descriptor.byteCount) || descriptor.byteCount < 0 || descriptor.byteCount > MAX_HTML ||
        page.datasetVersion !== manifest.datasetVersion || !record || recordIds.has(page.recordId) ||
        digest(canonicalJsonBytes(record)) !== page.recordSha256) fail()
    recordIds.add(page.recordId)
    aggregate = addAggregateHtmlBytes(aggregate, descriptor.byteCount)
    const route = routeFor(page.path, service)
    const routeText = route.join('/')
    const publicBenefitsRoute = service === 'company-employment' && route[0] === 'benefits' && route[1] === 'company'
    const destination = path.join(siteRoot, ...(publicBenefitsRoute ? [] : ['data']), ...route, 'index.html')
    const relative = path.relative(siteRoot, destination)
    if (relative.startsWith('..') || path.isAbsolute(relative) || destination === path.join(siteRoot, 'data/index.html') || destinations.has(destination) || routes.has(routeText)) fail()
    destinations.add(destination); routes.add(routeText)
    plans.push({ page, descriptor, record, routeText, publicBenefitsRoute, destination, source: path.join(context.root, ...page.path.split('/')) })
  }
  assertNoPlannedDestinationOverlap(destinations)
  for (const plan of plans) {
    preflightParents(siteRoot, plan.destination)
    if (missingOrStat(plan.destination)) fail()
  }
  for (const plan of plans) {
    const html = readRegular(plan.source, MAX_HTML)
    if (html.length !== plan.descriptor.byteCount || digest(html) !== plan.page.htmlSha256) fail()
    plan.html = html; plan.url = `${ORIGIN}/${plan.publicBenefitsRoute ? '' : 'data/'}${plan.routeText}/`
  }
  return plans
}

export async function installDataAtlasService({ siteRoot, service, context, registry, sitemapBytes }) {
  const manifest = context.manifest
  const plans = buildInstallPlan({ siteRoot, service, context })
  const canList = manifest.releaseState === 'available' && approved(manifest, registry)
  const urls = canList ? plans.filter(plan => plan.record.recordState === 'in_scope' ||
    (service === 'certifications' && plan.record.schemaVersion === 'certification-staged-metadata-v1')).map(plan => plan.url) : []
  const nextSitemap = mergeSitemap(sitemapBytes, urls)
  const ownedFiles = [], ownedDirs = []
  try {
    for (const plan of plans) { ensureParents(siteRoot, plan.destination, ownedDirs); writeFileDurable(plan.destination, plan.html, ownedFiles) }
    if (!nextSitemap.equals(sitemapBytes)) atomicSitemap(path.join(siteRoot, 'sitemap.xml'), nextSitemap)
    return nextSitemap
  } catch (error) { rollback(ownedFiles, ownedDirs); throw error }
}

export async function install(argv = process.argv.slice(2)) {
  const options = args(argv)
  realDirectory(options.siteRoot)
  const artifactsRoot = path.join(options.siteRoot, 'data-artifacts')
  const artifactsStat = missingOrStat(artifactsRoot)
  if (!artifactsStat) return
  if (artifactsStat.isSymbolicLink() || !artifactsStat.isDirectory()) fail()
  realRegularFile(options.registryPath)
  const registryBytes = boundedRead(options.registryPath, 1024 * 1024)
  const registry = validateRegistry(parseJson(registryBytes))
  const sitemapPath = path.join(options.siteRoot, 'sitemap.xml')
  let sitemapBytes = readRegular(sitemapPath, MAX_SITEMAP)
  sitemapLocations(new TextDecoder('utf-8', { fatal: true }).decode(sitemapBytes))
  const entries = readdirSync(artifactsRoot, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
  for (const entry of entries) {
    if (!SERVICES.has(entry.name) || entry.isSymbolicLink() || !entry.isDirectory()) fail()
    const serviceRoot = path.join(artifactsRoot, entry.name)
    const verified = await verifyDataAtlasActivePointerForAssembly(serviceRoot)
    const context = verified.current
    context.root = path.join(serviceRoot, verified.pointer.current.datasetVersion)
    assertCertificationAuthorityBinding(context, entry.name, registry, registryBytes)
    sitemapBytes = await installDataAtlasService({ siteRoot: options.siteRoot, service: entry.name, context, registry, sitemapBytes })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { await install() } catch { process.stderr.write('data-atlas-page-installer: installation-failed\n'); process.exitCode = 1 }
}
