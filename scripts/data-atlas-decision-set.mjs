#!/usr/bin/env node

import { constants, closeSync, fstatSync, fsyncSync, linkSync, lstatSync, openSync, readSync, realpathSync, unlinkSync, writeSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { sourceDecisionSetSchema } from '../community-app/src/dataAtlas/contracts.ts'
import { validateDecision } from './data-atlas-source-review.mjs'

const SERVICES = new Set(['company-employment', 'certifications', 'apartments', 'support-programs', 'medical-costs'])
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const SHA = /^[a-f0-9]{64}$/
const MAX_DECISION = 64 * 1024
const MAX_ENTRIES = 64
const digest = value => createHash('sha256').update(value).digest('hex')
const canonical = value => Buffer.from(`${JSON.stringify(sortValue(value))}\n`)
function sortValue(value) {
  if (Array.isArray(value)) return value.map(sortValue)
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, sortValue(value[key])]))
  return value
}
function fail() { throw Error('invalid') }
function canonicalAbsolute(value) {
  if (typeof value !== 'string' || value.length < 2 || value.length > 4096 || !path.posix.isAbsolute(value) || path.posix.normalize(value) !== value || value.includes('\\') || /[\0-\x1f\x7f]/.test(value) || value.split('/').slice(1).some(part => !part || part === '.' || part === '..')) fail()
  return value
}
function assertRealDirectory(value, privateParent = false) {
  canonicalAbsolute(value)
  const parsed = path.parse(value); let current = parsed.root
  for (const part of value.slice(parsed.root.length).split('/').filter(Boolean)) {
    current = path.join(current, part); const stat = lstatSync(current)
    if (stat.isSymbolicLink() || !stat.isDirectory()) fail()
  }
  if (realpathSync(value) !== value) fail()
  if (privateParent && (lstatSync(value).mode & 0o077) !== 0) fail()
}
function readDecision(file) {
  canonicalAbsolute(file); assertRealDirectory(path.dirname(file))
  const before = lstatSync(file)
  if (before.isSymbolicLink() || !before.isFile() || before.size > MAX_DECISION || (before.mode & 0o077) !== 0) fail()
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd); if (!stat.isFile() || stat.size !== before.size || stat.dev !== before.dev || stat.ino !== before.ino) fail()
    const bytes = Buffer.alloc(stat.size); let offset = 0
    while (offset < bytes.length) { const count = readSync(fd, bytes, offset, bytes.length - offset, offset); if (count <= 0) fail(); offset += count }
    return bytes
  } finally { closeSync(fd) }
}
function parseJson(bytes) {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  // Decisions are small; reject duplicate object keys before JSON.parse.
  const keys = []; const stack = []; let i = 0
  while (i < text.length) {
    if (text[i] === '"') {
      const start = i++; let escaped = false
      while (i < text.length) { const c = text[i++]; if (escaped) escaped = false; else if (c === '\\') escaped = true; else if (c === '"') break }
      let next = i; while (/\s/.test(text[next] ?? '')) next++
      if (text[next] === ':' && stack.at(-1)?.type === 'object') { const key = JSON.parse(text.slice(start, i)); const set = stack.at(-1).keys; if (set.has(key)) fail(); set.add(key) }
      continue
    }
    if (text[i] === '{') stack.push({ type: 'object', keys: new Set() })
    else if (text[i] === '[') stack.push({ type: 'array' })
    else if (text[i] === '}' || text[i] === ']') stack.pop()
    i++
  }
  return JSON.parse(text)
}
function writeAll(fd, bytes) { let offset = 0; while (offset < bytes.length) { const count = writeSync(fd, bytes, offset, bytes.length - offset, offset); if (count <= 0) fail(); offset += count } }
function fsyncDirectory(directory) { const fd = openSync(directory, constants.O_RDONLY); try { fsyncSync(fd) } finally { closeSync(fd) } }
function noClobber(target, bytes) {
  const parent = path.dirname(target); assertRealDirectory(parent, true)
  try { lstatSync(target); fail() } catch (error) { if (error.message === 'invalid' || error.code !== 'ENOENT') throw error }
  const temp = path.join(parent, `.decision-set-${randomBytes(12).toString('hex')}.tmp`); let fd
  try {
    fd = openSync(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600)
    writeAll(fd, bytes); fsyncSync(fd); closeSync(fd); fd = undefined
    linkSync(temp, target); unlinkSync(temp); fsyncDirectory(parent)
  } finally { if (fd !== undefined) closeSync(fd); try { unlinkSync(temp) } catch {} }
}
function parseArgs(argv) {
  const parsed = { entries: [] }
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i], value = argv[i + 1]; if (value === undefined) fail()
    if (flag === '--entry') parsed.entries.push(value)
    else if (flag === '--service' && parsed.service === undefined) parsed.service = value
    else if (flag === '--output' && parsed.output === undefined) parsed.output = value
    else fail()
  }
  if (!SERVICES.has(parsed.service) || parsed.entries.length < 1 || parsed.entries.length > MAX_ENTRIES) fail()
  canonicalAbsolute(parsed.output)
  return parsed
}
function timestamp() { return process.env.DATA_ATLAS_NOW ?? new Date().toISOString() }
export function buildDecisionSet(argv) {
  const args = parseArgs(argv); const entries = []
  for (const raw of args.entries) {
    const equal = raw.indexOf('='); const colon = raw.lastIndexOf(':')
    if (equal < 1 || colon <= equal + 1) fail()
    const sourceId = raw.slice(0, equal), decisionPath = canonicalAbsolute(raw.slice(equal + 1, colon)), decisionSha256 = raw.slice(colon + 1)
    if (!ID.test(sourceId) || !SHA.test(decisionSha256)) fail()
    const decisionBytes = readDecision(decisionPath)
    if (digest(decisionBytes) !== decisionSha256) fail()
    const decision = validateDecision(parseJson(decisionBytes))
    if (decision.sourceId !== sourceId || decision.status !== 'approved') fail()
    entries.push({ sourceId, decisionPath, decisionSha256 })
  }
  entries.sort((a, b) => a.sourceId < b.sourceId ? -1 : a.sourceId > b.sourceId ? 1 : 0)
  for (let i = 1; i < entries.length; i++) if (entries[i - 1].sourceId === entries[i].sourceId) fail()
  const output = { schemaVersion: 'source-decision-set-v1', service: args.service, generatedAt: timestamp(), entries }
  if (!sourceDecisionSetSchema.safeParse(output).success) fail()
  noClobber(args.output, canonical(output))
  return output
}
export function main(argv = process.argv.slice(2)) { buildDecisionSet(argv) }
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { main() } catch { process.stderr.write('data-atlas-decision-set: operation-failed\n'); process.exitCode = 1 }
}
