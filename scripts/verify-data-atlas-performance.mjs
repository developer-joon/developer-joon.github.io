#!/usr/bin/env node

import { gzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, opendir, readFile, readdir, realpath } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

export const PERFORMANCE_BUDGETS = Object.freeze({
  searchIndexGzipBytes: 300 * 1024,
  resultShardGzipBytes: 200 * 1024,
  detailRecordGzipBytes: 150 * 1024,
  hubJavaScriptGzipBytes: 100 * 1024,
  initialInteractionMs: 3_000,
  searchLatencyMs: 500,
  peakHeapBytes: 128 * 1024 * 1024,
})

export const LOW_END_MOBILE_PROFILE = Object.freeze({
  name: 'data-atlas-low-end-mobile-4g-v1',
  viewport: Object.freeze({ width: 390, height: 844, deviceScaleFactor: 1, mobile: true }),
  cpuThrottlingRate: 4,
  network: Object.freeze({ latencyMs: 150, downloadBytesPerSecond: 200_000, uploadBytesPerSecond: 93_750, connectionType: 'cellular4g' }),
  cacheWarmup: 'initial certifications search before measured query',
  route: '/data/',
  searchRoute: '/data/certifications/',
})

const LIMITS = Object.freeze({ files: 20_000, entries: 30_000, depth: 32, fileBytes: 32 * 1024 * 1024, totalBytes: 512 * 1024 * 1024 })
const SERVICES = new Set(['company-employment', 'certifications', 'apartments', 'support-programs', 'medical-costs'])
const ROUTE_COMPONENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u
const TEXT_EXTENSIONS = new Set(['.html', '.js', '.mjs', '.css', '.json', '.xml', '.txt', '.map'])

function fail(message) { throw new Error(`Data Atlas performance verification failed: ${message}`) }
function privacyFail() { throw new Error('Data Atlas privacy verification failed: public artifact violates the static privacy boundary') }
function secretFail() { throw new Error('Data Atlas secret scan failed: sensitive public bytes detected') }

async function canonicalRoot(root) {
  if (typeof root !== 'string' || !path.isAbsolute(root) || path.normalize(root) !== root) fail('site root must be canonical and absolute')
  let resolved
  try { resolved = await realpath(root) } catch { fail('site root is unavailable') }
  if (resolved !== root) fail('site root must be one resolved root without aliases')
  const stat = await lstat(root)
  if (stat.isSymbolicLink() || !stat.isDirectory()) fail('site root must be a real directory')
  return root
}

async function inventory(root) {
  const files = []
  const directories = []
  let entries = 0
  let totalBytes = 0
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const same = (left, right) => left.dev === right.dev && left.ino === right.ino && left.mode === right.mode
  const namespace = handle => `/proc/self/fd/${handle.fd}`
  async function walk(handle, relative, depth) {
    if (depth > LIMITS.depth) fail('unsafe site artifact')
    const openedDirectory = await handle.stat()
    const children = await readdir(namespace(handle), { encoding: 'buffer' })
    children.sort(Buffer.compare)
    for (const rawName of children) {
      if (++entries > LIMITS.entries) fail('site inventory exceeds bounded limits')
      let name
      try { name = decoder.decode(rawName) } catch { fail('unsafe site artifact') }
      if (!name || name === '.' || name === '..' || name.includes('/') || name.includes('\\') || /[\u0000-\u001f\u007f]/u.test(name) || !Buffer.from(name, 'utf8').equals(rawName)) fail('unsafe site artifact')
      const childRelative = relative ? `${relative}/${name}` : name
      const descriptorPath = Buffer.concat([Buffer.from(`${namespace(handle)}/`), rawName])
      const observed = await lstat(descriptorPath)
      if (observed.isSymbolicLink()) fail('unsafe site artifact')
      let child
      try { child = await open(descriptorPath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (observed.isDirectory() ? (constants.O_DIRECTORY ?? 0) : 0)) } catch { fail('unsafe site artifact') }
      try {
        const pinned = await child.stat()
        if (!same(observed, pinned)) fail('site artifact changed during verification')
        if (pinned.isDirectory()) {
          directories.push(childRelative)
          await walk(child, childRelative, depth + 1)
        } else if (pinned.isFile() && pinned.nlink === 1) {
          if (pinned.size > LIMITS.fileBytes) fail('site file exceeds byte limit')
          totalBytes += pinned.size
          if (totalBytes > LIMITS.totalBytes || files.length >= LIMITS.files) fail('site inventory exceeds bounded limits')
          const bytes = await child.readFile()
          const final = await child.stat()
          if (!same(pinned, final) || final.size !== pinned.size || bytes.length !== pinned.size) fail('site artifact changed during verification')
          files.push({ relative: childRelative, absolute: path.join(root, ...childRelative.split('/')), size: pinned.size, bytes })
        } else fail('unsafe site artifact')
      } finally { await child.close() }
    }
    if (!same(openedDirectory, await handle.stat())) fail('site artifact changed during verification')
  }
  if (process.platform !== 'linux') fail('secure site inventory requires Linux descriptor paths')
  const rootHandle = await open(root, constants.O_RDONLY | (constants.O_DIRECTORY ?? 0) | (constants.O_NOFOLLOW ?? 0))
  try { await walk(rootHandle, '', 0) } finally { await rootHandle.close() }
  Object.defineProperty(files, 'directories', { value: directories, enumerable: false })
  return files
}

async function boundedRead(file, label = 'site file') {
  const stat = await lstat(file)
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > LIMITS.fileBytes) fail(`${label} is unsafe`)
  const bytes = await readFile(file)
  if (bytes.length !== stat.size) fail(`${label} changed during verification`)
  return bytes
}

async function siteInventoryDigest(files) {
  const inventoryHash = createHash('sha256')
  for (const relativePath of [...(files.directories ?? [])].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)))) {
    const relative = Buffer.from(relativePath, 'utf8')
    const header = Buffer.alloc(13)
    header.writeUInt8(1, 0)
    header.writeUInt32BE(relative.length, 1)
    header.writeBigUInt64BE(0n, 5)
    inventoryHash.update(header).update(relative).update(createHash('sha256').update(Buffer.alloc(0)).digest())
  }
  for (const file of files) {
    const bytes = file.bytes
    const relative = Buffer.from(file.relative, 'utf8')
    const header = Buffer.alloc(13)
    header.writeUInt8(2, 0)
    header.writeUInt32BE(relative.length, 1)
    header.writeBigUInt64BE(BigInt(bytes.length), 5)
    inventoryHash.update(header).update(relative).update(createHash('sha256').update(bytes).digest())
  }
  return inventoryHash.digest('hex')
}

async function siteSnapshot(root) {
  const files = await inventory(await canonicalRoot(root))
  return { siteSha256: await siteInventoryDigest(files), fileCount: files.length, directoryCount: files.directories.length }
}

export async function siteSnapshotForRelease(root) { return siteSnapshot(root) }

export async function sitePayloadSnapshotForProvenance(root, marker = '.data-atlas-build-provenance.json') {
  const files = await inventory(await canonicalRoot(root))
  const payload = files.filter(file => file.relative !== marker)
  Object.defineProperty(payload, 'directories', { value: files.directories, enumerable: false })
  return { siteSha256: await siteInventoryDigest(payload), fileCount: payload.length, directoryCount: payload.directories.length }
}

export function evaluateBrowserSamples(samples) {
  const keys = ['initialInteractionMs', 'searchLatencyMs', 'peakHeapBytes', 'sampledPeakHeapBytes', 'heapSampleIntervalMs', 'artifactRequestPaths']
  if (!samples || Object.keys(samples).sort().join(',') !== [...keys].sort().join(',')
    || keys.filter(key => key !== 'artifactRequestPaths').some(key => typeof samples[key] !== 'number' || !Number.isFinite(samples[key]) || samples[key] < 0)
    || samples.heapSampleIntervalMs <= 0 || samples.heapSampleIntervalMs > 10 || !Array.isArray(samples.artifactRequestPaths) || samples.artifactRequestPaths.length < 1 || samples.artifactRequestPaths.length > 2 || samples.artifactRequestPaths.some(value => !safeManifestPath(value))) fail('browser samples are invalid')
  if (samples.initialInteractionMs > PERFORMANCE_BUDGETS.initialInteractionMs) fail('initial interaction latency budget exceeded')
  if (samples.searchLatencyMs > PERFORMANCE_BUDGETS.searchLatencyMs) fail('search latency budget exceeded')
  if (Math.max(samples.peakHeapBytes, samples.sampledPeakHeapBytes) > PERFORMANCE_BUDGETS.peakHeapBytes) fail('peak heap budget exceeded')
  return { profile: LOW_END_MOBILE_PROFILE, samples }
}

async function withStableSiteBinding(root, operation) {
  const before = await siteSnapshot(root)
  const result = await operation()
  const after = await siteSnapshot(root)
  if (before.siteSha256 !== after.siteSha256 || before.fileCount !== after.fileCount || before.directoryCount !== after.directoryCount) fail('site artifact changed during verification')
  return { ...result, ...after }
}

function parseJson(bytes, label) {
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) } catch { fail(`${label} is malformed`) }
}

function assertGzip(bytes, budget, label) {
  const compressed = gzipSync(bytes, { level: 9 }).length
  if (compressed > budget) fail(`${label} gzip budget exceeded`)
  return compressed
}

function safeManifestPath(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 512 && !value.includes('\\') && !value.includes('\0')
    && path.posix.normalize(value) === value && !value.startsWith('/') && !value.split('/').some(part => part === '.' || part === '..' || !part)
}

function routeForPage(pagePath, service) {
  if (!safeManifestPath(pagePath)) fail('manifest page inventory is invalid')
  const parts = pagePath.split('/')
  if (service === 'company-employment' && parts.length === 5 && parts[0] === 'pages' && parts[1] === 'benefits' && parts[2] === 'company' && parts[4] === 'index.html') {
    if (!ROUTE_COMPONENT.test(parts[3])) fail('manifest page inventory is invalid')
    return ['benefits', 'company', parts[3]]
  }
  if (parts.length < 4 || parts[0] !== 'pages' || parts[1] !== service || parts.at(-1) !== 'index.html') fail('manifest page inventory is invalid')
  const route = parts.slice(1, -1)
  if (route.some(part => !ROUTE_COMPONENT.test(part))) fail('manifest page inventory is invalid')
  return route
}

async function activeManifests(root) {
  const authority = path.join(root, 'data-artifacts')
  const authorityStat = await lstat(authority).catch(() => null)
  if (!authorityStat?.isDirectory() || authorityStat.isSymbolicLink()) fail('data-artifacts authority is missing')
  const serviceEntries = []
  for await (const entry of await opendir(authority)) serviceEntries.push(entry)
  serviceEntries.sort((a, b) => a.name.localeCompare(b.name, 'en'))
  if (serviceEntries.length < 1 || serviceEntries.length > SERVICES.size) fail('service cardinality is invalid')
  const results = []
  for (const entry of serviceEntries) {
    if (!SERVICES.has(entry.name) || !entry.isDirectory() || entry.isSymbolicLink()) fail('service inventory is unsafe')
    const serviceRoot = path.join(authority, entry.name)
    const pointer = parseJson(await boundedRead(path.join(serviceRoot, 'active.json'), 'active pointer'), 'active pointer')
    const version = pointer?.current?.datasetVersion
    if (pointer?.service !== entry.name || typeof version !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,127}$/u.test(version)) fail('active pointer binding is invalid')
    const versionRoot = path.join(serviceRoot, version)
    const manifest = parseJson(await boundedRead(path.join(versionRoot, 'manifest.json'), 'manifest'), 'manifest')
    if (manifest?.service !== entry.name || manifest?.datasetVersion !== version || !Array.isArray(manifest.files) || manifest.files.length > LIMITS.files) fail('manifest binding is invalid')
    results.push({ service: entry.name, versionRoot, manifest })
  }
  return results
}

function resolvePublicModule(source, importer = 'data/index.html') {
  if (typeof source !== 'string' || source.length === 0 || source.includes('%') || source.includes('?') || source.includes('#') || source.includes('\\') || source.startsWith('//') || /^[A-Za-z][A-Za-z0-9+.-]*:/u.test(source)) fail('hub script URL is unsafe')
  const relative = source.startsWith('/')
    ? path.posix.normalize(source.slice(1))
    : path.posix.normalize(path.posix.join(path.posix.dirname(importer), source))
  if (!safeManifestPath(relative) || !['.js', '.mjs'].includes(path.posix.extname(relative))) fail('hub script URL is unsafe')
  return relative
}

function hubScripts(html, importer = 'data/index.html', strict = true) {
  const tags = [...html.matchAll(/<script\b[^>]*>/giu)].map(match => match[0])
  if ((strict && tags.length < 1) || tags.length > 64) fail('hub script cardinality exceeds limit')
  const modules = []
  for (const tag of tags) {
    const type = /\btype\s*=\s*(["'])([^"']+)\1/iu.exec(tag)?.[2]
    const source = /\bsrc\s*=\s*(["'])([^"']+)\1/iu.exec(tag)?.[2]
    if (!strict) {
      if (source) modules.push(resolvePublicModule(source, importer))
      continue
    }
    if (type !== 'module' || !source) fail('hub script URL is unsafe')
    modules.push(resolvePublicModule(source, importer))
  }
  return modules
}

async function hubModuleGraph(root, html, importer = 'data/index.html', strict = true) {
  const pending = hubScripts(html, importer, strict)
  const modules = new Map()
  while (pending.length > 0) {
    const relative = pending.shift()
    if (modules.has(relative)) continue
    if (modules.size >= 256) fail('hub script cardinality exceeds limit')
    const absolute = path.join(root, ...relative.split('/'))
    if (!absolute.startsWith(`${root}${path.sep}`)) fail('hub script URL is unsafe')
    const bytes = await boundedRead(absolute, 'hub JavaScript')
    let text
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { fail('hub JavaScript is malformed') }
    modules.set(relative, bytes)
    const imports = [
      ...text.matchAll(/(?:import|export)\s+(?:[^"']*?\s+from\s*)?["']([^"']+)["']/gu),
      ...text.matchAll(/\bimport\s*\(\s*["']([^"']+)["']\s*\)/gu),
    ]
    for (const match of imports) pending.push(resolvePublicModule(match[1], relative))
  }
  return modules
}

export async function verifyDataAtlasPerformanceSemantics(siteRoot, measureBrowser) {
  if (arguments.length !== 2 || typeof measureBrowser !== 'function') fail('browser adapter is invalid')
  const root = await canonicalRoot(siteRoot)
  const siteFiles = await inventory(root)
  const initialSiteSha256 = await siteInventoryDigest(siteFiles)
  const manifests = await activeManifests(root)
  const gzip = { searchIndexes: [], resultShards: [], detailRecords: [], hubJavaScript: [] }
  for (const { versionRoot, manifest } of manifests) {
    for (const descriptor of manifest.files) {
      if (!safeManifestPath(descriptor?.path) || typeof descriptor.schemaVersion !== 'string') fail('manifest file descriptor is invalid')
      const bytes = await boundedRead(path.join(versionRoot, ...descriptor.path.split('/')), 'manifest file')
      if (descriptor.schemaVersion === 'search-index-v1') {
        gzip.searchIndexes.push(assertGzip(bytes, PERFORMANCE_BUDGETS.searchIndexGzipBytes, 'search index'))
        parseJson(bytes, 'search index')
      } else if (descriptor.schemaVersion === 'shard-v1') {
        gzip.resultShards.push(assertGzip(bytes, PERFORMANCE_BUDGETS.resultShardGzipBytes, 'result shard'))
      } else if (!['page-html-v1', 'json-schema-v1', 'certification-verification-projection-v1'].includes(descriptor.schemaVersion)) {
        gzip.detailRecords.push(assertGzip(bytes, PERFORMANCE_BUDGETS.detailRecordGzipBytes, 'detail record'))
      }

    }
  }
  const hub = new TextDecoder('utf-8', { fatal: true }).decode(await boundedRead(path.join(root, 'data/index.html'), 'Data Atlas hub'))
  let hubGzipBytes = 0
  const hubModules = await hubModuleGraph(root, hub)
  if (hubModules.size < 1) fail('hub script cardinality is invalid')
  for (const bytes of hubModules.values()) {
    const compressed = gzipSync(bytes, { level: 9 }).length
    gzip.hubJavaScript.push(compressed)
    hubGzipBytes += compressed
    if (hubGzipBytes > PERFORMANCE_BUDGETS.hubJavaScriptGzipBytes) fail('hub JavaScript gzip budget exceeded')
  }
  const certification = manifests.find(item => item.service === 'certifications')
  if (!certification) fail('certification routing contract is missing')
  const prefix = `data-artifacts/certifications/${certification.manifest.datasetVersion}/`
  const indexes = certification.manifest.files.filter(item => item.schemaVersion === 'search-index-v1').map(item => prefix + item.path)
  const allowed = certification.manifest.files.filter(item => ['search-index-v1', 'shard-v1'].includes(item.schemaVersion)).map(item => prefix + item.path)
  if (indexes.length !== 1 || new Set(allowed).size !== allowed.length) fail('certification routing contract is invalid')
  const browser = evaluateBrowserSamples(await measureBrowser(root, LOW_END_MOBILE_PROFILE, { indexPath: indexes[0], allowedPaths: allowed }))
  if (!browser.samples.artifactRequestPaths.includes(indexes[0]) || browser.samples.artifactRequestPaths.some(item => !allowed.includes(item))) fail('certification routing contract is invalid')
  const finalFiles = await inventory(root)
  const siteSha256 = await siteInventoryDigest(finalFiles)
  if (siteSha256 !== initialSiteSha256 || finalFiles.length !== siteFiles.length || finalFiles.directories.length !== siteFiles.directories.length) fail('site artifact changed during verification')
  return { status: 'passed', siteSha256, fileCount: finalFiles.length, directoryCount: finalFiles.directories.length, services: manifests.length, versions: manifests.length, budgets: PERFORMANCE_BUDGETS, gzip, browser }
}

export async function verifyDataAtlasPerformance(siteRoot) {
  if (arguments.length !== 1) fail('caller options are forbidden')
  const { measureDataAtlasInBrowser } = await import('./data-atlas-browser-performance.mjs')
  return verifyDataAtlasPerformanceSemantics(siteRoot, measureDataAtlasInBrowser)
}

export async function verifyDataAtlasPrivacy(siteRoot) {
  if (arguments.length !== 1) privacyFail()
  const root = await canonicalRoot(siteRoot)
  const files = await inventory(root)
  const selected = files
  const moduleBytes = new Map()
  const texts = []
  for (const file of selected) {
    if (!TEXT_EXTENSIONS.has(path.extname(file.relative).toLowerCase())) continue
    const bytes = file.bytes
    let text
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { privacyFail() }
    texts.push(text)
    if (path.extname(file.relative).toLowerCase() === '.html') {
      for (const [relative, scriptBytes] of await hubModuleGraph(root, text, file.relative, false)) moduleBytes.set(relative, scriptBytes)
    }
  }
  for (const bytes of moduleBytes.values()) {
    try { texts.push(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) } catch { privacyFail() }
  }
  let sensitive = false
  let externalTransport = false
  for (const text of texts) {
    sensitive ||= /(?:location\.(?:search|hash)|URLSearchParams|query|region|provider(?:Id|-id)|item(?:Id|-id))/iu.test(text)
    const hasExternalUrl = /https?:\/\//iu.test(text)
    const hasTransportSink = /(?:sendBeacon|fetch|WebSocket|XMLHttpRequest|EventSource|new\s+Image|\.src\s*=|<img\b[^>]*\bsrc\s*=)/iu.test(text)
    const hasUnsafeDynamicTransport = /(?:sendBeacon|WebSocket|XMLHttpRequest|EventSource|new\s+Image|\.src\s*=)|\bfetch\s*\(\s*(?!["'](?:\/(?!\/)|\.{1,2}\/))/iu.test(text)
    externalTransport ||= hasUnsafeDynamicTransport || (hasExternalUrl && hasTransportSink)
    if (sensitive && externalTransport) privacyFail()
  }
  return { status: 'passed', checkedFiles: files.length }
}

export async function scanDataAtlasSecrets(siteRoot) {
  if (arguments.length !== 1) secretFail()
  const files = await inventory(await canonicalRoot(siteRoot))
  const pattern = /["']?(?:SUPABASE_SERVICE_ROLE_KEY|NTS_SERVICE_KEY|BUSINESS_NUMBER_HMAC_SECRET)["']?\s*[:=]\s*["']?[A-Za-z0-9._~+\/-]{8,}|\bsb_secret_[A-Za-z0-9_-]{8,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/iu
  for (const file of files) {
    const bytes = file.bytes
    const views = [bytes.toString('latin1'), bytes.toString('utf8')]
    for (const offset of [0, 1]) {
      const length = bytes.length - offset - ((bytes.length - offset) % 2)
      if (length < 2) continue
      const aligned = bytes.subarray(offset, offset + length)
      views.push(aligned.toString('utf16le'))
      views.push(Buffer.from(aligned).swap16().toString('utf16le'))
    }
    if (views.some(view => pattern.test(view))) secretFail()
  }
  return { status: 'passed', checkedFiles: files.length }
}

async function verifyArtifacts(siteRoot) {
  const root = await canonicalRoot(siteRoot)
  await inventory(root)
  const authority = path.join(root, 'data-artifacts')
  const entries = []
  for await (const entry of await opendir(authority)) entries.push(entry)
  const { verifyDataAtlasActivePointer } = await import('./verify-data-atlas-artifacts.mjs')
  const services = []
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
    if (!SERVICES.has(entry.name) || !entry.isDirectory() || entry.isSymbolicLink()) fail('service inventory is unsafe')
    const verified = await verifyDataAtlasActivePointer(path.join(authority, entry.name))
    services.push({
      service: entry.name,
      datasetVersion: verified.pointer.current.datasetVersion,
      pointerSha256: createHash('sha256').update(verified.pointerBytes).digest('hex'),
      manifestSha256: verified.pointer.current.manifestSha256,
      verifierReceiptSha256: verified.current.candidate.verifierReceiptSha256,
      pageReceiptsSha256: createHash('sha256').update(JSON.stringify(verified.current.manifest.pages)).digest('hex'),
      pages: verified.current.manifest.pages.length,
      records: verified.current.manifest.recordCount,
    })
  }
  if (services.length < 1) fail('service cardinality is invalid')
  return { status: 'passed', services }
}

export async function verifyDataAtlasActivePages(siteRoot) {
  if (arguments.length !== 1) fail('caller options are forbidden')
  const root = await canonicalRoot(siteRoot)
  await inventory(root)
  const manifests = await activeManifests(root)
  let pages = 0
  const servicePages = []
  for (const { service, versionRoot, manifest } of manifests) {
    if (!Array.isArray(manifest.pages) || manifest.pages.length > LIMITS.files) fail('manifest page inventory is invalid')
    let count = 0
    for (const page of manifest.pages) {
      if (!safeManifestPath(page?.path)) fail('manifest page inventory is invalid')
      const parts = routeForPage(page.path, service)
      const publicBenefits = service === 'company-employment' && parts[0] === 'benefits'
      const installed = path.join(root, ...(publicBenefits ? [] : ['data']), ...parts, 'index.html')
      const [artifactBytes, installedBytes] = await Promise.all([
        boundedRead(path.join(versionRoot, ...page.path.split('/')), 'artifact page'),
        boundedRead(installed, 'active page'),
      ])
      if (!artifactBytes.equals(installedBytes)) fail('active page bytes do not match the immutable artifact')
      pages += 1
      count += 1
    }
    servicePages.push({ service, datasetVersion: manifest.datasetVersion, pages: count })
  }
  return { status: 'passed', services: servicePages, pages }
}

async function main() {
  const argv = process.argv.slice(2)
  let operation = 'performance', root
  if (argv.length === 1) [root] = argv
  else if (argv.length === 2 && ['--artifacts', '--active-pages', '--seo', '--privacy', '--secrets'].includes(argv[0])) [operation, root] = [argv[0].slice(2), argv[1]]
  else { process.stderr.write('Usage: node scripts/verify-data-atlas-performance.mjs [--artifacts|--active-pages|--seo|--privacy|--secrets] <absolute-site-root>\n'); process.exitCode = 2; return }
  try {
    const result = await withStableSiteBinding(root, async () => {
      if (operation === 'artifacts') return verifyArtifacts(root)
      if (operation === 'active-pages') return verifyDataAtlasActivePages(root)
      if (operation === 'seo') {
        const { verifyDataAtlasSeo } = await import('./verify-data-atlas-seo.mjs')
        return { status: 'passed', ...await verifyDataAtlasSeo(root) }
      }
      if (operation === 'privacy') return verifyDataAtlasPrivacy(root)
      if (operation === 'secrets') return scanDataAtlasSecrets(root)
      return verifyDataAtlasPerformance(root)
    })
    process.stdout.write(`${JSON.stringify(result)}\n`)
  } catch (error) {
    const message = /^Data Atlas (?:performance verification|privacy verification|secret scan) failed:/u.test(error?.message ?? '') ? error.message : 'Data Atlas performance verification failed: verification failed'
    process.stderr.write(`${message}\n`)
    process.exitCode = 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main()
