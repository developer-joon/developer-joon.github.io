#!/usr/bin/env node

import { createHash } from 'node:crypto'
import { constants, closeSync, fstatSync, fsyncSync, lstatSync, openSync, unlinkSync } from 'node:fs'
import { lstat, open, readdir, realpath, rmdir, unlink } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { activePointerSchema, manifestSchema } from '../community-app/src/dataAtlas/contracts.ts'

const VERSION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const MAX_VERSIONS = 100
const MAX_POINTER_BYTES = 2 * 1024 * 1024
const MAX_MANIFEST_BYTES = 2 * 1024 * 1024
const PRODUCTION_LIMITS = Object.freeze({
  maxEntries: 10_000,
  maxFiles: 10_000,
  maxBytes: 256 * 1024 * 1024,
})

function fail() { throw new Error('prune-failed') }
function compare(left, right) { return left < right ? -1 : left > right ? 1 : 0 }
function digest(bytes) { return createHash('sha256').update(bytes).digest('hex') }

function lockIdentity(fd) {
  const stat = fstatSync(fd)
  if (!stat.isFile()) fail()
  return [stat.dev, stat.ino]
}

function sameIdentity(target, identity) {
  try {
    const stat = lstatSync(target)
    return !stat.isSymbolicLink() && stat.isFile() && stat.dev === identity[0] && stat.ino === identity[1]
  } catch { return false }
}

function acquireLock(root) {
  const target = path.join(root, '.publish.lock')
  let fd
  try {
    fd = openSync(target, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600)
    return { target, fd, identity: lockIdentity(fd) }
  } catch {
    if (fd !== undefined) try { closeSync(fd) } catch {}
    fail()
  }
}

function cleanupLock(lock) {
  if (!lock) return
  try { closeSync(lock.fd) } catch {}
  if (sameIdentity(lock.target, lock.identity)) {
    try { unlinkSync(lock.target) } catch {}
    try {
      const fd = openSync(path.dirname(lock.target), constants.O_RDONLY)
      try { fsyncSync(fd) } finally { closeSync(fd) }
    } catch {}
  }
}

function installSignals(lock) {
  const handlers = new Map()
  const restore = () => {
    for (const [signal, handler] of handlers) process.removeListener(signal, handler)
  }
  for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
    const handler = () => {
      cleanupLock(lock)
      restore()
      process.exit(code)
    }
    handlers.set(signal, handler)
    process.on(signal, handler)
  }
  return restore
}

export function resolveLimits(overrides = {}) {
  if (overrides === null || typeof overrides !== 'object' || Array.isArray(overrides)) fail()
  const allowed = new Set(Object.keys(PRODUCTION_LIMITS))
  if (Object.keys(overrides).some(key => !allowed.has(key))) fail()
  const limits = {}
  for (const [key, maximum] of Object.entries(PRODUCTION_LIMITS)) {
    const value = overrides[key] ?? maximum
    if (!Number.isSafeInteger(value) || value < 1 || value > maximum) fail()
    limits[key] = value
  }
  return limits
}

function parseArgs(argv) {
  let artifactRoot = null
  let apply = false
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--apply' && !apply) {
      apply = true
    } else if (argument === '--artifact-root' && artifactRoot === null && argv[index + 1] !== undefined) {
      artifactRoot = argv[++index]
    } else {
      fail()
    }
  }
  if (artifactRoot === null) fail()
  return { artifactRoot, apply }
}

async function validateRoot(supplied) {
  if (typeof supplied !== 'string' || !path.isAbsolute(supplied) || supplied.includes('\0') || supplied.includes('\\')) fail()
  const resolved = path.resolve(supplied)
  if (resolved !== supplied || resolved === path.parse(resolved).root) fail()
  let canonical
  try { canonical = await realpath(resolved) } catch { fail() }
  if (canonical !== resolved) fail()
  const stat = await lstat(resolved)
  if (!stat.isDirectory() || stat.isSymbolicLink()) fail()
  return { root: resolved, identity: [stat.dev, stat.ino] }
}

async function readPointer(root) {
  const target = path.join(root, 'active.json')
  let stat
  try { stat = await lstat(target) } catch { fail() }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_POINTER_BYTES) fail()
  const handle = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  let bytes
  try {
    const opened = await handle.stat()
    if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino || opened.size !== stat.size) fail()
    bytes = await handle.readFile()
  } finally {
    await handle.close()
  }
  let value
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) } catch { fail() }
  const parsed = activePointerSchema.safeParse(value)
  if (!parsed.success || parsed.data.service !== path.basename(root)) fail()
  const current = parsed.data.current.datasetVersion
  const previous = parsed.data.previous === null ? null : parsed.data.previous.datasetVersion
  return {
    pointers: new Set(previous === null ? [current] : [current, previous]),
    bytes,
    digest: digest(bytes),
  }
}

async function readManifest(root, version) {
  const target = path.join(root, version, 'manifest.json')
  let stat
  try { stat = await lstat(target) } catch { fail() }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_MANIFEST_BYTES) fail()
  const handle = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  let bytes
  try {
    const opened = await handle.stat()
    if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino || opened.size !== stat.size) fail()
    bytes = await handle.readFile()
  } finally {
    await handle.close()
  }
  let value
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) } catch { fail() }
  const parsed = manifestSchema.safeParse(value)
  if (!parsed.success || parsed.data.service !== path.basename(root) || parsed.data.datasetVersion !== version) fail()
  const generatedAt = Date.parse(parsed.data.generatedAt)
  if (!Number.isFinite(generatedAt)) fail()
  return { version, generatedAt }
}

function consumeBudget(budget, stat, limits) {
  budget.entries += 1
  if (stat.isFile()) {
    budget.files += 1
    budget.bytes += stat.size
  }
  if (budget.entries > limits.maxEntries || budget.files > limits.maxFiles || budget.bytes > limits.maxBytes) fail()
}

async function inventoryTree(root, version, { retain, budget, limits }) {
  const versionRoot = path.join(root, version)
  const pending = [{ target: versionRoot, relative: '' }]
  const entries = retain ? [] : null
  while (pending.length) {
    const item = pending.pop()
    const stat = await lstat(item.target)
    if (stat.isSymbolicLink()) fail()
    consumeBudget(budget, stat, limits)
    if (stat.isDirectory()) {
      if (retain) entries.push({ ...item, type: 'directory', identity: [stat.dev, stat.ino] })
      const names = await readdir(item.target)
      if (names.length > limits.maxEntries - budget.entries) fail()
      names.sort(compare).reverse()
      for (const name of names) {
        if (!name || name === '.' || name === '..' || name.includes('/') || name.includes('\\')) fail()
        pending.push({
          target: path.join(item.target, name),
          relative: item.relative ? `${item.relative}/${name}` : name,
        })
      }
    } else if (stat.isFile()) {
      if (retain) entries.push({ ...item, type: 'file', identity: [stat.dev, stat.ino], size: stat.size })
    } else {
      fail()
    }
  }
  return entries
}

async function inspect(root, limits, lock) {
  const pointer = await readPointer(root)
  const rootEntries = await readdir(root, { withFileTypes: true })
  const versions = []
  for (const entry of rootEntries) {
    const target = path.join(root, entry.name)
    const stat = await lstat(target)
    if (entry.name === '.publish.lock') {
      if (!sameIdentity(target, lock.identity) || !stat.isFile() || stat.isSymbolicLink()) fail()
      continue
    }
    if (entry.name === 'active.json') {
      if (!stat.isFile() || stat.isSymbolicLink()) fail()
      continue
    }
    if (!VERSION.test(entry.name) || !stat.isDirectory() || stat.isSymbolicLink()) fail()
    versions.push(entry.name)
  }
  versions.sort(compare)
  if (versions.length > MAX_VERSIONS || [...pointer.pointers].some(version => !versions.includes(version))) fail()
  const chronology = []
  for (const version of versions) chronology.push(await readManifest(root, version))
  chronology.sort((left, right) => left.generatedAt - right.generatedAt || compare(left.version, right.version))
  const preserveSet = new Set([...chronology.slice(-3).map(item => item.version), ...pointer.pointers])
  const preserve = versions.filter(version => preserveSet.has(version))
  const remove = versions.filter(version => !preserveSet.has(version))
  const removeSet = new Set(remove)
  const inventories = new Map()
  const budget = { entries: 0, files: 0, bytes: 0 }
  for (const version of versions) {
    const inventory = await inventoryTree(root, version, { retain: removeSet.has(version), budget, limits })
    if (inventory !== null) inventories.set(version, inventory)
  }
  return { preserve, remove, inventories, pointer }
}

async function assertPointerUnchanged(root, expected) {
  const current = await readPointer(root)
  if (current.digest !== expected.digest || !current.bytes.equals(expected.bytes)) fail()
}

async function assertIdentity(target, expected, type) {
  const stat = await lstat(target)
  if (stat.isSymbolicLink() || stat.dev !== expected[0] || stat.ino !== expected[1]
      || (type === 'directory' ? !stat.isDirectory() : !stat.isFile())) fail()
}

async function deleteInventory(entries) {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]
    await assertIdentity(entry.target, entry.identity, entry.type)
    if (entry.type === 'file') await unlink(entry.target)
    else await rmdir(entry.target)
  }
}

function emit(write, value) {
  write(JSON.stringify(value))
}

export async function prune(argv = process.argv.slice(2), options = {}) {
  const args = parseArgs(argv)
  const limits = resolveLimits(options.limits)
  const write = options.write ?? (line => process.stdout.write(`${line}\n`))
  const beforeDeleteVersion = options.beforeDeleteVersion ?? (async () => {})
  const beforeInspect = options.beforeInspect ?? (async () => {})
  if (typeof write !== 'function' || typeof beforeDeleteVersion !== 'function' || typeof beforeInspect !== 'function') fail()
  const { root, identity } = await validateRoot(args.artifactRoot)
  const lock = acquireLock(root)
  const restoreSignals = installSignals(lock)
  try {
    await assertIdentity(root, identity, 'directory')
    await beforeInspect()
    const hold = Number(process.env.DATA_ATLAS_PRUNER_HOLD_LOCK_MS ?? 0)
    if (Number.isFinite(hold) && hold > 0) await new Promise(resolve => setTimeout(resolve, Math.min(hold, 5000)))
    const plan = await inspect(root, limits, lock)
    await assertIdentity(root, identity, 'directory')
    const completed = []
    if (args.apply) {
      for (const version of plan.remove) {
        try {
          await beforeDeleteVersion(version)
          await assertIdentity(root, identity, 'directory')
          await assertPointerUnchanged(root, plan.pointer)
          await assertIdentity(root, identity, 'directory')
          if (!sameIdentity(lock.target, lock.identity)) fail()
          await deleteInventory(plan.inventories.get(version))
          completed.push(version)
        } catch {
          const evidence = {
            protocol: 'data-atlas-pruner/v1', status: 'failed', apply: true,
            delete: plan.remove, preserve: plan.preserve, completed,
            failedVersion: version, result: 'partial-indeterminate',
          }
          emit(write, evidence)
          fail()
        }
      }
    }
    const result = {
      protocol: 'data-atlas-pruner/v1', status: 'succeeded', apply: args.apply,
      delete: plan.remove, preserve: plan.preserve, completed,
      result: args.apply ? 'complete' : 'planned',
    }
    emit(write, result)
    return result
  } finally {
    restoreSignals()
    cleanupLock(lock)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { await prune() } catch { process.stderr.write('data-atlas-pruner: prune-failed\n'); process.exitCode = 1 }
}
