import { spawn } from 'node:child_process'
import path from 'node:path'

const SIGNAL_EXIT = Object.freeze({ SIGINT: 130, SIGTERM: 143 })

function positiveInteger(value, label) {
  if (!Number.isSafeInteger(value) || value < 1) throw Error(`${label} must be a positive integer`)
  return value
}

function appendTail(current, chunk, maximum) {
  if (chunk.length >= maximum) return Buffer.from(chunk.subarray(chunk.length - maximum))
  if (current.length + chunk.length <= maximum) return Buffer.concat([current, chunk], current.length + chunk.length)
  const keep = maximum - chunk.length
  return Buffer.concat([current.subarray(current.length - keep), chunk], maximum)
}

function redact(value, sensitiveValues, maximum) {
  let text = Buffer.isBuffer(value) ? value.toString('utf8') : String(value ?? '')
  for (const secret of sensitiveValues) if (typeof secret === 'string' && secret) text = text.replaceAll(secret, '<redacted>')
  text = text.replaceAll(/postgres(?:ql)?:\/\/[^\s]+/giu, 'postgresql://<redacted>')
  return text.slice(-maximum)
}

const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds))
async function waitUntil(check, maximumMs) {
  const deadline = Date.now() + maximumMs
  do {
    if (check()) return true
    await delay(Math.min(10, Math.max(1, deadline - Date.now())))
  } while (Date.now() < deadline)
  return check()
}

export async function runBoundedProcess({
  executable, args = [], env = {}, cwd, stdin = 'ignore', timeoutMs, termGraceMs = 1000,
  pipeDrainMs = 250, stdoutLimitBytes, stderrLimitBytes, combinedLimitBytes,
  diagnosticBytes = 12_000, sensitiveValues = [], label = 'child process',
  readinessText, readinessTimeoutMs,
}) {
  if (typeof executable !== 'string' || !path.isAbsolute(executable)) throw Error('bounded process executable must be absolute')
  if (cwd !== undefined && (typeof cwd !== 'string' || !path.isAbsolute(cwd))) throw Error('bounded process cwd must be absolute')
  if (!Array.isArray(args) || args.some(value => typeof value !== 'string')) throw Error('bounded process arguments invalid')
  if (!env || typeof env !== 'object' || Array.isArray(env) || Object.values(env).some(value => typeof value !== 'string')) throw Error('bounded process environment invalid')
  if (stdin !== 'ignore') throw Error('bounded process stdin must be explicitly ignored')
  for (const [name, value] of Object.entries({ timeoutMs, termGraceMs, pipeDrainMs, stdoutLimitBytes, stderrLimitBytes, combinedLimitBytes, diagnosticBytes })) positiveInteger(value, name)
  if (readinessText !== undefined && (typeof readinessText !== 'string' || readinessText.length === 0 || /[\r\n]/u.test(readinessText))) throw Error('bounded process readiness text invalid')
  if (readinessText !== undefined) positiveInteger(readinessTimeoutMs, 'readinessTimeoutMs')
  if (combinedLimitBytes < Math.max(stdoutLimitBytes, stderrLimitBytes)) throw Error('combined output limit is impractical')

  const child = spawn(executable, args, { cwd, env, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] })
  const processGroupId = child.pid
  let stdout = Buffer.alloc(0), stderr = Buffer.alloc(0), orderedOutput = Buffer.alloc(0), stdoutBytes = 0, stderrBytes = 0
  let reason = null, parentSignal = null, termTimer = null, timeoutTimer = null, readinessTimer = null, cleanupDeadlineTimer = null, spawnError = null, terminationStarted = false
  let resolveCleanupDeadline
  const cleanupDeadline = new Promise(resolve => { resolveCleanupDeadline = resolve })
  let ready = readinessText === undefined
  let directExited = false
  const readinessPending = { stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) }
  let stdoutEnded = false, stderrEnded = false, groupIdentityLost = false, signalFailure = false

  // Scope is cooperating children and accidental replacement. ESRCH permanently
  // retires this invocation's PGID authority so a recycled group is never signalled.
  const groupAlive = () => {
    if (!processGroupId || groupIdentityLost) return false
    if (process.platform === 'win32') return child.exitCode === null && child.signalCode === null
    try { process.kill(-processGroupId, 0); return true } catch (error) {
      if (error.code === 'ESRCH') { groupIdentityLost = true; return false }
      if (error.code === 'EPERM') return true
      throw error
    }
  }
  const killGroup = signal => {
    if (!processGroupId || groupIdentityLost) return
    try { process.kill(process.platform === 'win32' ? processGroupId : -processGroupId, signal) } catch (error) {
      if (error.code === 'ESRCH') groupIdentityLost = true
      else { signalFailure = true; throw error }
    }
  }
  const terminate = (why, signal = null) => {
    if (terminationStarted) return
    terminationStarted = true; reason = why; parentSignal = signal
    try { killGroup('SIGTERM') } catch { /* final quiescence check fails closed */ }
    termTimer = setTimeout(() => { try { killGroup('SIGKILL') } catch { /* final check */ } }, termGraceMs)
    cleanupDeadlineTimer = setTimeout(() => resolveCleanupDeadline({ cleanupDeadline: true }), termGraceMs + pipeDrainMs)
  }
  const consume = (stream, chunk) => {
    orderedOutput = appendTail(orderedOutput, chunk, diagnosticBytes)
    if (stream === 'stdout') { stdoutBytes += chunk.length; stdout = appendTail(stdout, chunk, diagnosticBytes) } else { stderrBytes += chunk.length; stderr = appendTail(stderr, chunk, diagnosticBytes) }
    if (!terminationStarted && stdoutBytes > stdoutLimitBytes) terminate(`stdout byte limit ${stdoutLimitBytes} exceeded`)
    else if (!terminationStarted && stderrBytes > stderrLimitBytes) terminate(`stderr byte limit ${stderrLimitBytes} exceeded`)
    else if (!terminationStarted && stdoutBytes + stderrBytes > combinedLimitBytes) terminate(`combined output byte limit ${combinedLimitBytes} exceeded`)
    if (!ready && !directExited) {
      let pending = Buffer.concat([readinessPending[stream], chunk])
      let newline
      while (!ready && (newline = pending.indexOf(0x0a)) !== -1) {
        let line = pending.subarray(0, newline)
        pending = pending.subarray(newline + 1)
        if (line.at(-1) === 0x0d) line = line.subarray(0, -1)
        if (line.toString('utf8') === readinessText) {
          ready = true
          clearTimeout(readinessTimer)
          timeoutTimer = setTimeout(() => terminate(`timed out after ${timeoutMs}ms`), timeoutMs)
        }
      }
      readinessPending[stream] = pending
    }
  }
  child.stdout.on('data', chunk => consume('stdout', chunk))
  child.stderr.on('data', chunk => consume('stderr', chunk))
  child.stdout.once('end', () => { stdoutEnded = true })
  child.stderr.once('end', () => { stderrEnded = true })
  child.stdout.once('close', () => { stdoutEnded = true })
  child.stderr.once('close', () => { stderrEnded = true })
  child.once('error', error => { spawnError = error })
  const handlers = new Map()
  for (const signal of Object.keys(SIGNAL_EXIT)) {
    const handler = () => { process.exitCode = SIGNAL_EXIT[signal]; terminate(`interrupted by ${signal}`, signal) }
    handlers.set(signal, handler); process.once(signal, handler)
  }
  if (ready) timeoutTimer = setTimeout(() => terminate(`timed out after ${timeoutMs}ms`), timeoutMs)
  else readinessTimer = setTimeout(() => terminate(`readiness timed out after ${readinessTimeoutMs}ms`), readinessTimeoutMs)

  try {
    // Node emits exit only after waitpid has reaped the direct child. A descendant
    // retaining a pipe or process group cannot satisfy the separate final checks.
    const directExit = new Promise(resolve => {
      let settled = false
      const finish = (code, signal) => { if (!settled) { settled = true; directExited = true; resolve({ code, signal, readyAtExit: ready }) } }
      child.once('exit', (code, signal) => finish(code, signal))
      child.once('error', () => finish(null, null))
    })
    const result = await Promise.race([directExit, cleanupDeadline])
    if (result.cleanupDeadline) {
      const error = Error(`${label} cleanup_residue`)
      error.code = 'PROCESS_CLEANUP_RESIDUE'
      error.cleanupSafe = false
      throw error
    }
    clearTimeout(cleanupDeadlineTimer)
    clearTimeout(timeoutTimer); clearTimeout(readinessTimer)

    if (!terminationStarted) {
      const clean = await waitUntil(() => stdoutEnded && stderrEnded && !groupAlive(), pipeDrainMs)
      if (!clean) terminate('lingering_process_group')
    }
    if (terminationStarted) {
      const terminated = await waitUntil(() => !groupAlive(), termGraceMs)
      if (!terminated) { try { killGroup('SIGKILL') } catch { /* final check */ } }
    }
    const quiescent = await waitUntil(() => !signalFailure && !groupAlive() && stdoutEnded && stderrEnded, pipeDrainMs)
    if (termTimer !== null) clearTimeout(termTimer)
    if (!quiescent) {
      const error = Error(`${label} cleanup_residue`)
      error.code = 'PROCESS_CLEANUP_RESIDUE'
      error.cleanupSafe = false
      throw error
    }

    const detail = redact(orderedOutput, sensitiveValues, diagnosticBytes).trim()
    if (spawnError) throw Error(`${label} failed to start: ${redact(spawnError.message, sensitiveValues, diagnosticBytes)}`)
    if (reason !== null) {
      const error = Error(`${label} ${reason}${detail ? `: ${detail}` : ''}`)
      if (reason === 'lingering_process_group') error.code = reason
      error.cleanupSafe = true
      throw error
    }
    if (result.code !== 0) {
      const error = Error(`${label} failed exit ${result.code ?? `signal ${result.signal ?? 'unknown'}`}${detail ? `: ${detail}` : ''}`)
      error.cleanupSafe = true
      throw error
    }
    if (readinessText !== undefined && !result.readyAtExit) {
      const error = Error(`${label} exited before required readiness event`)
      error.code = 'PROCESS_READINESS_MISSING'
      error.cleanupSafe = true
      throw error
    }
    return { code: result.code, signal: result.signal, stdout: stdout.toString('utf8'), stderr: stderr.toString('utf8'), orderedOutput: orderedOutput.toString('utf8'), stdoutBytes, stderrBytes, quiescent: true }
  } finally {
    clearTimeout(timeoutTimer); clearTimeout(readinessTimer); clearTimeout(cleanupDeadlineTimer); if (termTimer !== null) clearTimeout(termTimer)
    for (const [signal, handler] of handlers) process.removeListener(signal, handler)
    child.stdout.destroy(); child.stderr.destroy()
    if (parentSignal !== null) process.exitCode = SIGNAL_EXIT[parentSignal]
  }
}
