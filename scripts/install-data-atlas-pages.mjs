#!/usr/bin/env node

import { constants, closeSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readSync, readdirSync, renameSync, rmdirSync, unlinkSync, writeSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { canonicalJsonBytes, verifyDataAtlasActivePointer } from './verify-data-atlas-artifacts.mjs'
import { boundedRead, validateRegistry } from './data-atlas-source-review.mjs'

const ORIGIN = 'https://www.breadlab.ai'
const SERVICES = new Set(['company-employment', 'certifications', 'apartments', 'support-programs', 'medical-costs'])
const COMPONENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const MAX_HTML = 4 * 1024 * 1024
const MAX_SITEMAP = 20 * 1024 * 1024
const MAX_PAGES = 10_000
const MAX_AGGREGATE_HTML = 256 * 1024 * 1024
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const fail = () => { throw new Error('installation-failed') }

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

function parseStartTag(source) {
  let position = 0
  while (/[\t\n\r ]/.test(source[position] ?? '')) position++
  const nameMatch = /^[A-Za-z_:][A-Za-z0-9_.:-]*/.exec(source.slice(position))
  if (!nameMatch) fail()
  const name = nameMatch[0]
  position += name.length
  const attributes = new Set()
  let selfClosing = false
  while (position < source.length) {
    while (/[\t\n\r ]/.test(source[position] ?? '')) position++
    if (position === source.length) break
    if (source[position] === '/' && position === source.length - 1) { selfClosing = true; break }
    const attributeMatch = /^[A-Za-z_:][A-Za-z0-9_.:-]*/.exec(source.slice(position))
    if (!attributeMatch || attributes.has(attributeMatch[0])) fail()
    attributes.add(attributeMatch[0]); position += attributeMatch[0].length
    while (/[\t\n\r ]/.test(source[position] ?? '')) position++
    if (source[position++] !== '=') fail()
    while (/[\t\n\r ]/.test(source[position] ?? '')) position++
    const quote = source[position]
    if (quote !== '"' && quote !== "'") fail()
    const start = ++position
    while (position < source.length && source[position] !== quote) position++
    if (position === source.length || source.slice(start, position).includes('<')) fail()
    decodeXml(source.slice(start, position)); position++
  }
  return { name, selfClosing }
}

function sitemapLocations(xml) {
  if (Buffer.byteLength(xml) > MAX_SITEMAP || /<!DOCTYPE|<!ENTITY/i.test(xml)) fail()
  const stack = [], locations = [], seen = new Set()
  let rootSeen = false, rootClosed = false, currentUrl = null, field = null, position = 0, tokens = 0
  const text = raw => {
    const decoded = decodeXml(raw)
    if (field) field.text += decoded
    else if (decoded.trim()) fail()
  }
  while (position < xml.length) {
    const start = xml.indexOf('<', position)
    text(xml.slice(position, start < 0 ? xml.length : start))
    if (start < 0) break
    if (++tokens > 200_000) fail()
    if (xml.startsWith('<!--', start)) {
      const end = xml.indexOf('-->', start + 4); if (end < 0 || xml.slice(start + 4, end).includes('--')) fail(); position = end + 3; continue
    }
    if (xml.startsWith('<?', start)) {
      const end = xml.indexOf('?>', start + 2); if (end < 0) fail(); position = end + 2; continue
    }
    if (xml.startsWith('<!', start)) fail()
    const end = xml.indexOf('>', start + 1); if (end < 0) fail()
    const token = xml.slice(start + 1, end)
    const closing = /^\/\s*([A-Za-z_:][A-Za-z0-9_.:-]*)\s*$/.exec(token)
    if (closing) {
      const name = closing[1]
      if (stack.pop() !== name) fail()
      if (name === 'loc') { currentUrl.count++; currentUrl.location = field.text.trim(); field = null }
      else if (['lastmod', 'changefreq', 'priority'].includes(name)) field = null
      else if (name === 'url') {
        if (currentUrl.count !== 1 || !currentUrl.location || seen.has(currentUrl.location)) fail()
        let parsed; try { parsed = new URL(currentUrl.location) } catch { fail() }
        if (!['http:', 'https:'].includes(parsed.protocol)) fail()
        seen.add(currentUrl.location); locations.push(currentUrl.location); currentUrl = null
      } else if (name === 'urlset') rootClosed = true
    } else {
      const opening = parseStartTag(token)
      const name = opening.name, parent = stack.at(-1)
      if (!stack.length) { if (rootSeen || name !== 'urlset') fail(); rootSeen = true }
      else if (stack.length === 1) { if (parent !== 'urlset' || name !== 'url') fail(); currentUrl = { count: 0, location: '' } }
      else if (stack.length === 2) { if (parent !== 'url' || !['loc', 'lastmod', 'changefreq', 'priority'].includes(name)) fail(); field = { text: '' } }
      else fail()
      if (opening.selfClosing) {
        if (name === 'url' || name === 'urlset') fail()
        if (name === 'loc') { currentUrl.count++; currentUrl.location = '' }
        field = null
      } else stack.push(name)
    }
    position = end + 1
  }
  if (stack.length || !rootSeen || !rootClosed) fail()
  return locations
}

export function routeFor(pagePath, service) {
  if (typeof pagePath !== 'string' || pagePath.includes('%') || pagePath.includes('\\') || /[\u0000-\u001f\u007f]/.test(pagePath) || pagePath.includes('//')) fail()
  const parts = pagePath.split('/')
  if (parts.length < 4 || parts[0] !== 'pages' || parts[1] !== service || parts.at(-1) !== 'index.html') fail()
  const route = parts.slice(1, -1)
  if (route.length < 2 || route.some(part => !COMPONENT.test(part) || part === '.' || part === '..')) fail()
  return route
}

function recordsFor(context) {
  const records = new Map()
  for (const descriptor of context.manifest.files) {
    if (descriptor.schemaVersion !== 'shard-v1' && !descriptor.schemaVersion.endsWith('-v1')) continue
    if (['search-index-v1', 'page-html-v1', 'json-schema-v1'].includes(descriptor.schemaVersion)) continue
    const bytes = readRegular(path.join(context.root, ...descriptor.path.split('/')), 32 * 1024 * 1024)
    const value = parseJson(bytes)
    const list = descriptor.schemaVersion === 'shard-v1' ? value.records : [value]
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
  const existing = new Set(sitemapLocations(xml))
  const additions = [...new Set(urls)].filter(url => !existing.has(url)).sort()
  if (!additions.length) return bytes
  const close = xml.lastIndexOf('</urlset>')
  if (close < 0) fail()
  const nodes = additions.map(url => `  <url><loc>${url.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')}</loc></url>`).join('\n')
  const merged = Buffer.from(`${xml.slice(0, close).replace(/\s*$/, '')}\n${nodes}\n${xml.slice(close)}`)
  if (merged.length > MAX_SITEMAP) fail()
  return merged
}

function rollback(files, dirs) {
  for (const file of [...files].reverse()) try { unlinkSync(file) } catch {}
  for (const dir of [...dirs].reverse()) try { rmdirSync(dir) } catch {}
}

function buildServicePlan(siteRoot, service, context) {
  const manifest = context.manifest
  assertPageCountWithinLimit(manifest.pages.length)
  const pageDescriptors = new Map()
  for (const descriptor of manifest.files) {
    if (descriptor.schemaVersion !== 'page-html-v1') continue
    if (pageDescriptors.has(descriptor.path)) fail()
    pageDescriptors.set(descriptor.path, descriptor)
  }
  const plans = [], destinations = new Set(), routes = new Set()
  let aggregate = 0
  for (const page of manifest.pages) {
    const descriptor = pageDescriptors.get(page.path)
    if (!descriptor || !Number.isInteger(descriptor.byteCount) || descriptor.byteCount < 0 || descriptor.byteCount > MAX_HTML) fail()
    aggregate = addAggregateHtmlBytes(aggregate, descriptor.byteCount)
    const route = routeFor(page.path, service)
    const routeText = route.join('/')
    const destination = path.join(siteRoot, 'data', ...route, 'index.html')
    const relative = path.relative(siteRoot, destination)
    if (relative.startsWith('..') || path.isAbsolute(relative) || destination === path.join(siteRoot, 'data/index.html') || destinations.has(destination) || routes.has(routeText)) fail()
    destinations.add(destination); routes.add(routeText)
    plans.push({ page, descriptor, routeText, destination, source: path.join(context.root, ...page.path.split('/')) })
  }
  assertNoPlannedDestinationOverlap(destinations)
  for (const plan of plans) {
    preflightParents(siteRoot, plan.destination)
    if (missingOrStat(plan.destination)) fail()
  }
  return plans
}

export async function installDataAtlasService({ siteRoot, service, context, registry, sitemapBytes }) {
  const manifest = context.manifest
  const plans = buildServicePlan(siteRoot, service, context)
  const records = recordsFor(context)
  for (const plan of plans) {
    const html = readRegular(plan.source, MAX_HTML)
    const record = records.get(plan.page.recordId)
    if (html.length !== plan.descriptor.byteCount || !record || plan.page.datasetVersion !== manifest.datasetVersion || digest(html) !== plan.page.htmlSha256 || digest(canonicalJsonBytes(record)) !== plan.page.recordSha256) fail()
    plan.html = html; plan.record = record; plan.url = `${ORIGIN}/data/${plan.routeText}/`
  }
  const canList = manifest.releaseState === 'available' && approved(manifest, registry)
  const urls = canList ? plans.filter(plan => plan.record.recordState === 'in_scope').map(plan => plan.url) : []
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
  const registry = validateRegistry(parseJson(boundedRead(options.registryPath, 1024 * 1024)))
  const sitemapPath = path.join(options.siteRoot, 'sitemap.xml')
  let sitemapBytes = readRegular(sitemapPath, MAX_SITEMAP)
  sitemapLocations(new TextDecoder('utf-8', { fatal: true }).decode(sitemapBytes))
  const entries = readdirSync(artifactsRoot, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
  for (const entry of entries) {
    if (!SERVICES.has(entry.name) || entry.isSymbolicLink() || !entry.isDirectory()) fail()
    const serviceRoot = path.join(artifactsRoot, entry.name)
    const verified = await verifyDataAtlasActivePointer(serviceRoot)
    const context = verified.current
    context.root = path.join(serviceRoot, verified.pointer.current.datasetVersion)
    sitemapBytes = await installDataAtlasService({ siteRoot: options.siteRoot, service: entry.name, context, registry, sitemapBytes })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { await install() } catch { process.stderr.write('data-atlas-page-installer: installation-failed\n'); process.exitCode = 1 }
}
