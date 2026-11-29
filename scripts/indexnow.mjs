#!/usr/bin/env node

import { fileURLToPath } from 'node:url'

const CANONICAL_HOST = 'www.breadlab.ai'
const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow'
const MAX_URLS = 10_000
const REQUEST_TIMEOUT_MS = 10_000
const KEY_PATTERN = /^[A-Za-z0-9-]{8,128}$/

function fail(message) {
  throw new TypeError(message)
}

function parseHttpsUrl(value, label) {
  if (typeof value !== 'string' || value.length === 0) fail(`${label} must be an absolute HTTPS URL`)
  let parsed
  try {
    parsed = new URL(value)
  } catch {
    fail(`${label} must be an absolute HTTPS URL`)
  }
  if (parsed.protocol !== 'https:') fail(`${label} must use HTTPS`)
  if (parsed.hostname !== CANONICAL_HOST) fail(`${label} must use the canonical host`)
  if (parsed.port !== '') fail(`${label} must use the default HTTPS port`)
  if (parsed.username !== '' || parsed.password !== '') fail(`${label} must not contain credentials`)
  return parsed
}

function validateSubmission(options) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    fail('IndexNow options are required')
  }

  const { host, key, keyLocation, urlList, endpoint, fetch: fetchImpl, signal } = options
  if (host !== CANONICAL_HOST) fail(`host must be exactly ${CANONICAL_HOST}`)
  if (typeof key !== 'string' || !KEY_PATTERN.test(key)) {
    fail('key must be 8-128 ASCII letters, digits, or hyphens')
  }

  const parsedKeyLocation = parseHttpsUrl(keyLocation, 'keyLocation')
  if (parsedKeyLocation.search !== '') fail('keyLocation must not contain a query')
  if (parsedKeyLocation.hash !== '') fail('keyLocation must not contain a fragment')
  if (parsedKeyLocation.pathname !== `/${key}.txt`) {
    fail('keyLocation must point to the exact key file')
  }

  if (!Array.isArray(urlList)) fail('urlList must be an array')
  const urlCount = urlList.length
  if (!Number.isInteger(urlCount) || urlCount < 1) fail('urlList must contain at least one URL')
  if (urlCount > MAX_URLS) fail('urlList must not exceed 10,000 URLs')

  const urlSnapshot = new Array(urlCount)
  for (let index = 0; index < urlCount; index += 1) {
    urlSnapshot[index] = urlList[index]
  }
  Object.freeze(urlSnapshot)

  const canonicalUrls = new Set()
  for (const value of urlSnapshot) {
    const parsed = parseHttpsUrl(value, 'URL in urlList')
    if (parsed.search !== '') fail('URL in urlList must not contain a query')
    if (parsed.hash !== '') fail('URL in urlList must not contain a fragment')
    const canonical = parsed.href
    if (canonicalUrls.has(canonical)) fail('urlList must not contain duplicate canonical URLs')
    canonicalUrls.add(canonical)
  }

  if (endpoint !== undefined && endpoint !== INDEXNOW_ENDPOINT) {
    fail('endpoint must be the fixed production IndexNow endpoint')
  }
  if (fetchImpl !== undefined && typeof fetchImpl !== 'function') fail('fetch must be a function')
  if (signal !== undefined && !(signal instanceof AbortSignal)) fail('signal must be an AbortSignal')

  return {
    payload: { host, key, keyLocation, urlList: urlSnapshot },
    fetchImpl: fetchImpl ?? globalThis.fetch,
    signal,
  }
}

function requestSignal(callerSignal) {
  const timeoutSignal = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  return callerSignal === undefined
    ? timeoutSignal
    : AbortSignal.any([callerSignal, timeoutSignal])
}

export async function submitIndexNow(options) {
  const validated = validateSubmission(options)
  if (typeof validated.fetchImpl !== 'function') fail('fetch is unavailable')

  let response
  try {
    response = await validated.fetchImpl(INDEXNOW_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(validated.payload),
      signal: requestSignal(validated.signal),
    })
  } catch {
    throw new Error('IndexNow request failed')
  }

  const status = response?.status
  if (status !== 200 && status !== 202) {
    const safeStatus = Number.isInteger(status) && status >= 100 && status <= 999
      ? String(status)
      : 'unknown'
    throw new Error(`IndexNow request rejected with status ${safeStatus}`)
  }
  return { status }
}

function parseArguments(argv) {
  let mode
  const urlList = []
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--dry-run' || argument === '--submit') {
      const nextMode = argument.slice(2)
      if (mode !== undefined) fail('choose exactly one of --dry-run or --submit')
      mode = nextMode
      continue
    }
    if (argument === '--url') {
      const value = argv[index + 1]
      if (value === undefined || value.startsWith('--')) fail('--url requires an explicit URL value')
      urlList.push(value)
      index += 1
      continue
    }
    fail('unknown argument')
  }
  if (mode === undefined) fail('choose exactly one of --dry-run or --submit')
  if (urlList.length === 0) fail('at least one --url is required')
  return { mode, urlList }
}

function redactedKeyLocation() {
  return `https://${CANONICAL_HOST}/[REDACTED].txt`
}

export async function runCli({
  argv = process.argv.slice(2),
  env = process.env,
  fetch: fetchImpl = globalThis.fetch,
  stdout = process.stdout,
  stderr = process.stderr,
} = {}) {
  try {
    const { mode, urlList } = parseArguments(argv)
    const options = {
      host: CANONICAL_HOST,
      key: env.INDEXNOW_KEY,
      keyLocation: env.INDEXNOW_KEY_LOCATION,
      urlList,
      fetch: fetchImpl,
    }

    if (mode === 'dry-run') {
      validateSubmission(options)
      stdout.write([
        'IndexNow DRY RUN (no request sent)',
        `Host: ${CANONICAL_HOST}`,
        `Key location: ${redactedKeyLocation()}`,
        `URL count: ${urlList.length}`,
        ...urlList.map(url => `- ${url}`),
        '',
      ].join('\n'))
      return 0
    }

    const result = await submitIndexNow(options)
    stdout.write(`IndexNow submission accepted (status ${result.status}, URL count: ${urlList.length})\n`)
    return 0
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown error'
    stderr.write(`IndexNow error: ${message}\n`)
    return 1
  }
}

const isMain = process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]
if (isMain) {
  process.exitCode = await runCli()
}
