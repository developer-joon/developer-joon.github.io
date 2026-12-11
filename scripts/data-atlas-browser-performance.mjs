#!/usr/bin/env node

import { spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { access, mkdtemp, open, readFile, realpath, rm, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createCdpClient, waitForWebSocketOpen } from './browser-smoke-cdp.mjs'

const TIMEOUT_MS = 30_000
const POLL_MS = 25

function fail(message) { throw new Error(`Data Atlas browser performance failed: ${message}`) }

async function executable(candidate) {
  try { const value = await stat(candidate); await access(candidate, constants.X_OK); return value.isFile() } catch { return false }
}

export async function resolveDataAtlasBrowser(env = process.env) {
  const explicit = env.BENEFITS_CHROMIUM
  const commands = ['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable']
  const candidates = explicit ? [path.resolve(explicit)] : [
    '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
    ...commands.flatMap(command => (env.PATH ?? '').split(path.delimiter).filter(Boolean).map(directory => path.join(directory, command))),
  ]
  for (const candidate of candidates) if (await executable(candidate)) return realpath(candidate)
  fail('no supported Chromium executable is available')
}

function mime(target) {
  return ({ '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.woff2': 'font/woff2' })[path.extname(target).toLowerCase()] ?? 'application/octet-stream'
}

async function serveSite(siteRoot) {
  const root = await realpath(siteRoot)
  const rootHandle = await open(root, constants.O_RDONLY | (constants.O_DIRECTORY ?? 0) | (constants.O_NOFOLLOW ?? 0))
  const openFile = async parts => {
    const handles = []
    let parent = rootHandle
    try {
      for (const part of parts.slice(0, -1)) {
        const handle = await open(`/proc/self/fd/${parent.fd}/${part}`, constants.O_RDONLY | (constants.O_DIRECTORY ?? 0) | (constants.O_NOFOLLOW ?? 0))
        handles.push(handle)
        parent = handle
      }
      return await open(`/proc/self/fd/${parent.fd}/${parts.at(-1)}`, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
    } finally {
      await Promise.all(handles.map(handle => handle.close()))
    }
  }
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1')
      if (request.method !== 'GET' || url.origin !== 'http://127.0.0.1' || url.username || url.password || url.search || url.hash) throw Error('invalid request')
      let decoded
      try { decoded = decodeURIComponent(url.pathname) } catch { throw Error('invalid path') }
      if (decoded.includes('\\') || decoded.includes('\0')) throw Error('invalid path')
      const parts = decoded.split('/').filter(Boolean)
      if (parts.some(part => part === '.' || part === '..')) throw Error('invalid path')
      if (decoded.endsWith('/')) parts.push('index.html')
      if (parts.length === 0) throw Error('invalid path')
      const handle = await openFile(parts)
      try {
        const opened = await handle.stat()
        if (!opened.isFile() || opened.size > 32 * 1024 * 1024) throw Error('invalid file')
        const bytes = await handle.readFile()
        const final = await handle.stat()
        if (bytes.length !== opened.size || final.dev !== opened.dev || final.ino !== opened.ino || final.size !== opened.size) throw Error('file changed')
        response.writeHead(200, { 'content-type': mime(parts.at(-1)), 'content-length': bytes.length, 'cache-control': 'public, max-age=3600' })
        response.end(bytes)
      } finally { await handle.close() }
    } catch {
      response.writeHead(404, { 'content-type': 'text/plain', 'content-length': 9 })
      response.end('not found')
    }
  })
  try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  } catch (error) {
    await rootHandle.close()
    throw error
  }
  const address = server.address()
  if (!address || typeof address === 'string') fail('loopback server did not bind')
  return {
    origin: `http://127.0.0.1:${address.port}`,
    async close() {
      try { await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())) }
      finally { await rootHandle.close() }
    },
  }
}

async function waitForFile(target, child, timeout = TIMEOUT_MS) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (child.exitCode !== null) fail('Chromium exited before CDP became ready')
    try { return await readFile(target, 'utf8') } catch {}
    await new Promise(resolve => setTimeout(resolve, POLL_MS))
  }
  fail('Chromium CDP endpoint timed out')
}

async function waitForExpression(send, expression, timeout = TIMEOUT_MS) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) fail('browser expression failed')
    if (result.result?.value) return result.result.value
    await new Promise(resolve => setTimeout(resolve, POLL_MS))
  }
  fail('browser readiness timed out')
}

function heapBytes(profile) {
  let total = 0
  const pending = [profile?.head]
  while (pending.length) {
    const node = pending.pop()
    if (!node) continue
    total += Number(node.selfSize ?? 0)
    pending.push(...(node.children ?? []))
  }
  return total
}

export function createRequestAudit(origin, sessionId, routing) {
  let invalidReason, started = false
  const requests = []
  const sessions = new Set([sessionId])
  return {
    attachSession(attachedSessionId) {
      if (typeof attachedSessionId !== 'string' || attachedSessionId.length === 0) invalidReason ??= 'unknown target session was attached'
      else sessions.add(attachedSessionId)
    },
    detachSession(detachedSessionId) { sessions.delete(detachedSessionId) },
    start() { started = true },
    observe(message) {
      if (message.method !== 'Network.requestWillBeSent') return
      if (!sessions.has(message.sessionId)) { invalidReason ??= 'unknown target session produced network activity'; return }
      let url
      try { url = new URL(message.params.request.url) } catch { invalidReason ??= 'external or invalid request was attempted'; return }
      if (url.origin !== origin || url.username || url.password) { invalidReason ??= 'external or invalid request was attempted'; return }
      if (!started) return
      const relative = url.pathname.slice(1)
      if (url.pathname.startsWith('/data-artifacts/')) {
        if (url.search || url.hash || url.pathname !== `/${relative}` || !routing.allowedPaths.includes(relative)) {
          invalidReason ??= 'unlisted same-origin artifact request was attempted'
          return
        }
        requests.push(relative)
      }
    },
    finish() {
      if (invalidReason) fail(invalidReason)
      if (requests.length < 1 || requests.length > 2 || !requests.includes(routing.indexPath)) fail('certification request routing contract failed')
      return [...requests]
    },
  }
}

export async function measureDataAtlasInBrowser(siteRoot, profile, routing) {
  let server
  let userData
  let child
  let socket
  let client
  let browserContextId
  const attachedSessions = new Map()
  try {
    server = await serveSite(siteRoot)
    userData = await mkdtemp(path.join(process.env.TMPDIR || tmpdir(), 'data-atlas-chromium-'))
    const browser = await resolveDataAtlasBrowser()
    child = spawn(browser, [
      '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--disable-background-networking',
      '--disable-component-update', '--disable-default-apps', '--disable-extensions', '--disable-sync', '--metrics-recording-only',
      '--no-first-run', '--no-proxy-server', '--host-resolver-rules=MAP * 0.0.0.0, EXCLUDE 127.0.0.1',
      '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', `--user-data-dir=${userData}`, 'about:blank',
    ], { stdio: 'ignore', shell: false })
    const active = (await waitForFile(path.join(userData, 'DevToolsActivePort'), child)).trim().split('\n')
    if (!/^\d+$/.test(active[0] ?? '') || !active[1]?.startsWith('/')) fail('invalid Chromium CDP endpoint')
    socket = new WebSocket(`ws://127.0.0.1:${active[0]}${active[1]}`)
    await waitForWebSocketOpen(socket, 5_000)
    let audit, sessionId, targetId, interceptionFailure, targetFailure
    const relevantTargets = new Map()
    const setupTasks = new Set()
    const relevantTypes = new Set(['page', 'iframe', 'worker', 'shared_worker', 'service_worker'])
    const trackTask = promise => {
      setupTasks.add(promise)
      promise.catch(error => { targetFailure ??= error }).finally(() => setupTasks.delete(promise))
    }
    const drainTasks = async () => { while (setupTasks.size > 0) await Promise.all([...setupTasks]) }
    const exactOrigin = value => {
      try { const url = new URL(value); return url.origin === server.origin && !url.username && !url.password } catch { return false }
    }
    const configureSession = (attachedSessionId, targetInfo) => {
      const parentSession = targetInfo.targetId === targetId ? null : attachedSessions.get(attachedSessionId)?.parentSession
      const rootTarget = !parentSession && targetInfo.type === 'page' && (!targetId || targetInfo.targetId === targetId)
      if (rootTarget) targetId ??= targetInfo.targetId
      const validLineage = rootTarget || (parentSession && attachedSessions.has(parentSession))
        || (targetInfo.openerId && relevantTargets.get(targetInfo.openerId)?.attached)
        || (['service_worker', 'shared_worker'].includes(targetInfo.type) && exactOrigin(targetInfo.url))
      if (targetInfo.browserContextId !== browserContextId || !relevantTypes.has(targetInfo.type) || !validLineage) {
        targetFailure ??= Error('unknown or unrelated target attached to the measured browser context')
        return
      }
      audit?.attachSession(attachedSessionId)
      relevantTargets.set(targetInfo.targetId, { attached: true, type: targetInfo.type })
      trackTask((async () => {
        await client.send('Network.enable', {}, attachedSessionId)
        await client.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] }, attachedSessionId)
        await client.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, attachedSessionId)
        if (targetInfo.targetId !== targetId) await client.send('Runtime.runIfWaitingForDebugger', {}, attachedSessionId)
      })())
    }
    client = createCdpClient(socket, { commandTimeoutMs: 10_000, onEvent(message) {
      if (message.method === 'Target.targetCreated' || message.method === 'Target.targetInfoChanged') {
        const info = message.params.targetInfo
        if (info?.browserContextId === browserContextId && relevantTypes.has(info.type)) {
          const existing = relevantTargets.get(info.targetId)
          relevantTargets.set(info.targetId, { attached: existing?.attached ?? [...attachedSessions.values()].some(session => session.targetId === info.targetId), type: info.type })
        }
      } else if (message.method === 'Target.targetDestroyed') {
        relevantTargets.delete(message.params.targetId)
      } else if (message.method === 'Target.attachedToTarget') {
        const info = message.params.targetInfo
        if (info?.browserContextId === browserContextId) {
          attachedSessions.set(message.params.sessionId, { targetId: info.targetId, parentSession: message.sessionId ?? null })
          configureSession(message.params.sessionId, info)
        } else {
          void (async () => {
            try { await client.send('Runtime.runIfWaitingForDebugger', {}, message.params.sessionId) } catch {}
            try { await client.send('Target.detachFromTarget', { sessionId: message.params.sessionId }) } catch {}
          })()
        }
      } else if (message.method === 'Target.detachedFromTarget') {
        attachedSessions.delete(message.params.sessionId)
        audit?.detachSession(message.params.sessionId)
      }

      audit?.observe(message)
      if (message.method === 'Fetch.requestPaused') {
        const known = attachedSessions.has(message.sessionId)
        const allowed = known && exactOrigin(message.params.request.url)
        if (!known) targetFailure ??= Error('unknown target session produced intercepted network activity')
        if (!allowed) interceptionFailure = true
        trackTask(client.send(allowed ? 'Fetch.continueRequest' : 'Fetch.failRequest', allowed ? { requestId: message.params.requestId } : { requestId: message.params.requestId, errorReason: 'BlockedByClient' }, message.sessionId))
      }
    } })
    ;({ browserContextId } = await client.send('Target.createBrowserContext'))
    await client.send('Target.setDiscoverTargets', { discover: true })
    await client.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true })
    ;({ targetId } = await client.send('Target.createTarget', { url: 'about:blank', browserContextId }))
    const attachDeadline = Date.now() + 10_000
    while (!sessionId && Date.now() < attachDeadline) {
      sessionId = [...attachedSessions].find(([, target]) => target.targetId === targetId)?.[0]
      if (!sessionId) await new Promise(resolve => setTimeout(resolve, POLL_MS))
    }
    if (!sessionId) fail('measured page target was not attached')
    audit = createRequestAudit(server.origin, sessionId, routing)
    await drainTasks()
    if (targetFailure) throw targetFailure
    const send = (method, params = {}) => client.send(method, params, sessionId)
    await send('Page.enable')
    await send('Runtime.enable')

    await send('Performance.enable')
    await send('HeapProfiler.enable')
    await send('HeapProfiler.startSampling', { samplingInterval: 32768 })
    await send('Emulation.setDeviceMetricsOverride', profile.viewport)
    await send('Emulation.setCPUThrottlingRate', { rate: profile.cpuThrottlingRate })
    await send('Emulation.setHardwareConcurrencyOverride', { hardwareConcurrency: 4 })
    await send('Network.emulateNetworkConditions', {
      offline: false, latency: profile.network.latencyMs, downloadThroughput: profile.network.downloadBytesPerSecond,
      uploadThroughput: profile.network.uploadBytesPerSecond, connectionType: profile.network.connectionType,
    })

    let sampledPeakHeapBytes = 0, heapSampleIntervalMs = 0, lastSample, polling = true, pollingError
    const poll = (async () => {
      try {
        while (polling) {
          const now = performance.now()
          if (lastSample !== undefined) heapSampleIntervalMs = Math.max(heapSampleIntervalMs, now - lastSample)
          lastSample = now
          const metrics = await send('Performance.getMetrics')
          const value = metrics.metrics?.find(item => item.name === 'JSHeapUsedSize')?.value
          if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) fail('heap sampling failed')
          sampledPeakHeapBytes = Math.max(sampledPeakHeapBytes, value)
          if (polling) await new Promise(resolve => setTimeout(resolve, 1))
        }
      } catch (error) { pollingError = error }
    })()
    try {
      const initialStarted = performance.now()
      await send('Page.navigate', { url: `${server.origin}/data/` })
      await waitForExpression(send, `document.readyState === 'complete' && !!document.querySelector('#data-atlas-title')`)
      const initialInteractionMs = performance.now() - initialStarted
      await send('Runtime.evaluate', { expression: `location.href=${JSON.stringify(`${server.origin}/data/certifications/`)}` })
      await waitForExpression(send, `document.readyState === 'complete' && !!document.querySelector('#certification-query') && document.querySelector('[role="status"]')?.textContent.length > 0`)
      const beforeSearch = await send('Runtime.evaluate', { expression: `({value:document.querySelector('#certification-query').value,status:document.querySelector('[role="status"]').textContent})`, returnByValue: true })
      if (beforeSearch.exceptionDetails || typeof beforeSearch.result?.value?.status !== 'string') fail('search baseline could not be observed')
      audit.start()
      const searchStarted = performance.now()
      await send('Runtime.evaluate', { expression: `(async () => { const input=document.querySelector('#certification-query'); const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; setter.call(input,'__data_atlas_release_probe__'); input.dispatchEvent(new Event('input',{bubbles:true})); await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame); const status=document.querySelector('[role="status"]'); window.__atlasMutations=0; new MutationObserver(() => { window.__atlasMutations++ }).observe(status,{childList:true,characterData:true,subtree:true}); input.form.querySelector('button[type="submit"]').click(); return true })()`, awaitPromise: true })
      await waitForExpression(send, `document.querySelector('#certification-query')?.value === '__data_atlas_release_probe__' && window.__atlasMutations > 0 && document.querySelector('[role="status"]')?.textContent !== ${JSON.stringify(beforeSearch.result.value.status)} && document.querySelector('[role="status"]')?.textContent.includes('검색 결과 0건')`)
      const searchLatencyMs = performance.now() - searchStarted
      polling = false
      await poll
      if (pollingError || heapSampleIntervalMs <= 0 || heapSampleIntervalMs > 10) fail('heap sampling failed or exceeded interval')
      const sampled = await send('HeapProfiler.stopSampling')
      const peakHeapBytes = Math.max(sampledPeakHeapBytes, heapBytes(sampled.profile))
      await drainTasks()
      if (targetFailure || [...relevantTargets.values()].some(target => !target.attached)) fail('unknown or unattached relevant target activity was observed')
      if (interceptionFailure) fail('external or invalid request was attempted')
      const artifactRequestPaths = audit.finish()
      client.assertHealthy()
      return { initialInteractionMs, searchLatencyMs, peakHeapBytes, sampledPeakHeapBytes, heapSampleIntervalMs, artifactRequestPaths }
    } finally { polling = false; await poll }
  } finally {
    if (client) {
      try { await client.send('Target.setAutoAttach', { autoAttach: false, waitForDebuggerOnStart: false, flatten: true }) } catch {}
      for (const attachedSessionId of [...attachedSessions.keys()].reverse()) {
        try { await client.send('Target.detachFromTarget', { sessionId: attachedSessionId }) } catch {}
      }
      if (browserContextId) {
        try { await client.send('Target.disposeBrowserContext', { browserContextId }) } catch {}
      }
    }
    try { client?.dispose() } catch {}
    try { socket?.close() } catch {}
    if (child?.exitCode === null) child.kill('SIGTERM')
    if (child) await Promise.race([new Promise(resolve => child.once('close', resolve)), new Promise(resolve => setTimeout(resolve, 2_000))])
    if (child?.exitCode === null) {
      child.kill('SIGKILL')
      await new Promise(resolve => child.once('close', resolve))
    }
    await server?.close().catch(() => {})
    if (userData) await rm(userData, { recursive: true, force: true })
  }
}
