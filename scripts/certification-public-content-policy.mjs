const MAX_SCAN_VALUES = 1_000_000
const MAX_SCAN_STRING_LENGTH = 32 * 1024 * 1024
const MAX_SENTINELS = 256
const MAX_SENTINEL_LENGTH = 4096

const CREDENTIAL_NAMES = new Set([
  'apikey', 'apiaccesskey', 'apisecretkey', 'servicekey', 'serviceaccesskey', 'servicesecretkey', 'accesskey', 'secretkey', 'awsaccesskeyid', 'awssecretaccesskey',
  'awssessiontoken', 'authorization', 'password', 'passwd', 'token', 'accesstoken',
  'refreshtoken', 'clientsecret', 'privatekey', 'credential', 'credentials',
])
const URL_CREDENTIAL_NAMES = new Set([
  ...CREDENTIAL_NAMES, 'signature', 'sig', 'xamzsignature', 'xamzcredential', 'signedtoken',
])
const LOCAL_PATH = /(?:^|[\s"'=(])(?:file:\/\/\/(?:[A-Za-z]:\/)?|~[\\/]|[A-Za-z]:[\\/]|\\\\[^\\\s]+[\\/]|\/(?:home|users|root|tmp|var\/tmp|private\/tmp|etc|usr|opt|mnt|srv|run\/user)(?:[\\/]|$))/iu
const PRIVATE_EVIDENCE = /(?:^|[^\p{L}\p{N}])(?:custody|decision[\s._-]*path|raw[\s._-]*(?:response|source)(?:[\s._-]*(?:capture|payload|body|file))?|source[\s._-]*decision[\s._-]*set|private[\s._-]*(?:evidence|receipt))(?:$|[^\p{L}\p{N}])/iu
const PRIVATE_KEY_BLOCK = /-----BEGIN(?: [A-Z0-9]+)* PRIVATE KEY-----/iu
const BEARER = /(?:^|[^\p{L}\p{N}])bearer[\s:=]+[A-Za-z0-9._~+/=-]{4,}/iu
const AWS_NAME = /(?:^|[^A-Za-z0-9])AWS[\s._-]*(?:ACCESS[\s._-]*KEY[\s._-]*ID|SECRET[\s._-]*ACCESS[\s._-]*KEY|SESSION[\s._-]*TOKEN)(?:$|[^A-Za-z0-9])/iu
const UNSAFE_UNICODE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069\uFEFF]/u
const URL = /https?:\/\/[^\s"'<>]+/giu
const ASSIGNMENT = /([A-Za-z][A-Za-z0-9_.\- ]{1,63})\s*[:=]\s*([^\s,;<>"']+)/gu
const PUBLIC_PATHS = new Set([
  'manifest.json', 'search-index.json', 'schemas/certification-v1.schema.json', 'schemas/certification-staged-metadata-v1.schema.json', 'schemas/certification-general-calendar-v1.schema.json', 'calendar/general-2026.json',
  'verification/candidate-v1.json', 'verification/certification.json', 'verification/receipt.json', 'verification/lineage-receipt.json',
])
const SHARD_PATH = /^shards\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.json$/u
const PAGE_PATH = /^pages\/(?:certifications\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}\/index|[A-Za-z0-9][A-Za-z0-9._-]{0,127})\.html$/u

export class CertificationPublicContentError extends Error {
  constructor() { super('certification-public-content-policy-violation'); this.name = 'CertificationPublicContentError' }
}
const fail = () => { throw new CertificationPublicContentError() }
const normalizedName = value => value.normalize('NFKC').toLowerCase().replace(/[\s._:-]+/gu, '')

function scanUrl(value) {
  URL.lastIndex = 0
  for (const match of value.matchAll(URL)) {
    let parsed
    try { parsed = new globalThis.URL(match[0].replace(/[),.;]+$/u, '')) } catch { continue }
    for (const [key] of parsed.searchParams) if (URL_CREDENTIAL_NAMES.has(normalizedName(key))) fail()
    const fragment = parsed.hash.slice(1)
    if (fragment) {
      const parameters = new URLSearchParams(fragment)
      for (const [key] of parameters) if (URL_CREDENTIAL_NAMES.has(normalizedName(key))) fail()
      ASSIGNMENT.lastIndex = 0
      for (const assignment of fragment.matchAll(ASSIGNMENT)) if (URL_CREDENTIAL_NAMES.has(normalizedName(assignment[1]))) fail()
    }
    if (parsed.username || parsed.password) fail()
  }
}

function scanString(value, sentinels) {
  if (value.length > MAX_SCAN_STRING_LENGTH) fail()
  const scanView = value.normalize('NFKC')
  if (UNSAFE_UNICODE.test(value) || UNSAFE_UNICODE.test(scanView) || CREDENTIAL_NAMES.has(normalizedName(scanView.trim())) || LOCAL_PATH.test(scanView) || PRIVATE_EVIDENCE.test(scanView) || PRIVATE_KEY_BLOCK.test(scanView) || BEARER.test(scanView) || AWS_NAME.test(scanView)) fail()
  ASSIGNMENT.lastIndex = 0
  for (const match of scanView.matchAll(ASSIGNMENT)) if (CREDENTIAL_NAMES.has(normalizedName(match[1]))) fail()
  scanUrl(scanView)
  for (const sentinel of sentinels) if (value.includes(sentinel)) fail()
}

function safeSentinels(values) {
  if (!Array.isArray(values) || values.length > MAX_SENTINELS) fail()
  return values.filter(value => typeof value === 'string' && value.length >= 4 && value.length <= MAX_SENTINEL_LENGTH)
}

function scanGraph(root, sentinels) {
  const pending = [root]
  let visited = 0
  while (pending.length) {
    if (++visited > MAX_SCAN_VALUES) fail()
    const value = pending.pop()
    if (typeof value === 'string') { scanString(value, sentinels); continue }
    if (Array.isArray(value)) { for (const item of value) pending.push(item); continue }
    if (value && typeof value === 'object') {
      for (const [key, item] of Object.entries(value)) {
        scanString(key, sentinels)
        if (CREDENTIAL_NAMES.has(normalizedName(key)) || normalizedName(key) === 'decisionpath') fail()
        pending.push(item)
      }
    }
  }
}

function scanBytes(files, sentinels) {
  if (files === undefined) return
  const entries = files instanceof Map ? files.entries() : files
  for (const [relative, bytes] of entries) {
    scanString(relative, sentinels)
    let text
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { fail() }
    scanString(text, sentinels)
  }
}

function allowedPublicPath(relative) {
  return PUBLIC_PATHS.has(relative) || SHARD_PATH.test(relative) || PAGE_PATH.test(relative)
}

function assertPublicInventory(candidate, files) {
  for (const pin of candidate.files ?? []) if (!allowedPublicPath(pin.path)) fail()
  if (files !== undefined) for (const [relative] of files instanceof Map ? files : files) if (!allowedPublicPath(relative)) fail()
}

/**
 * Certification-only bounded public artifact policy.
 * NFKC compatibility normalization is scan-only; original public bytes are unchanged.
 * Recognizes credential transport, private pipeline evidence and local paths;
 * it does not claim to detect arbitrary secrets.
 */
export function assertCertificationPublicContent({ candidate, graph, files, sentinels = [] }) {
  if (candidate?.service !== 'certifications') return
  const additive = safeSentinels(sentinels)
  assertPublicInventory(candidate, files)
  scanGraph(candidate, additive)
  if (graph !== undefined) scanGraph(graph, additive)
  scanBytes(files, additive)
}
