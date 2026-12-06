#!/usr/bin/env node

import {
  constants, closeSync, fstatSync, fsyncSync, linkSync, lstatSync, openSync, opendirSync, readSync, realpathSync,
  unlinkSync, writeSync,
} from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { candidateSchema, certificationVerificationProjectionSchema, compareCodeUnits, manifestSchema, sourceDecisionSetSchema, verifierReceiptSchema } from '../community-app/src/dataAtlas/contracts.ts'
import { canonicalJsonBytes, verifyDataAtlasArtifact } from './verify-data-atlas-artifacts.mjs'
import { validatePublicationAuthority } from './data-atlas-publication-authority.mjs'
import { validateCertificationProjection } from './certification-verification-projection.mjs'

const MAX_JSON = 2 * 1024 * 1024
const MAX_FILE = 32 * 1024 * 1024
const MAX_TOTAL = 256 * 1024 * 1024
const MAX_FILES = 10_000
const MAX_ENTRIES = 20_000
const MAX_DEPTH = 32
const FAULTS = new Set(['short-write', 'zero-write', 'file-fsync', 'link', 'parent-fsync', 'verifier-precommit', 'verifier-postcommit'])
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const fail = () => { throw new Error('finalization-failed') }

function canonicalAbsolute(value) {
  if (typeof value !== 'string' || value.length < 2 || value.length > 4096 || !path.isAbsolute(value) || path.normalize(value) !== value ||
      value.includes('\\') || value.includes('\0') || /[\x00-\x1f\x7f]/.test(value)) fail()
  return value
}

function realDirectory(target, { privateDirectory = false } = {}) {
  canonicalAbsolute(target)
  const parsed = path.parse(target); let current = parsed.root
  for (const component of target.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, component)
    let stat; try { stat = lstatSync(current) } catch { fail() }
    if (stat.isSymbolicLink() || !stat.isDirectory()) fail()
  }
  if (realpathSync(target) !== target || (privateDirectory && (lstatSync(target).mode & 0o077) !== 0)) fail()
}

function readRegular(target, max = MAX_FILE, { privateFile = false } = {}) {
  canonicalAbsolute(target); realDirectory(path.dirname(target))
  let before; try { before = lstatSync(target) } catch { fail() }
  if (before.isSymbolicLink() || !before.isFile() || before.size > max || (privateFile && (before.mode & 0o077) !== 0)) fail()
  let fd
  try {
    fd = openSync(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    const opened = fstatSync(fd)
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino || opened.size !== before.size || opened.size > max) fail()
    const bytes = Buffer.alloc(opened.size); let offset = 0
    while (offset < bytes.length) { const count = readSync(fd, bytes, offset, bytes.length - offset, offset); if (!Number.isInteger(count) || count <= 0) fail(); offset += count }
    const after = fstatSync(fd)
    if (after.dev !== opened.dev || after.ino !== opened.ino || after.size !== opened.size) fail()
    return bytes
  } catch (error) { if (error?.message === 'finalization-failed') throw error; fail() } finally { if (fd !== undefined) try { closeSync(fd) } catch { fail() } }
}

function duplicateKeyPreflight(text) {
  const stack = []; let index = 0
  while (index < text.length) {
    if (text[index] === '"') {
      const start = index++; let escaped = false, closed = false
      while (index < text.length) { const c = text[index++]; if (escaped) escaped = false; else if (c === '\\') escaped = true; else if (c === '"') { closed = true; break } }
      if (!closed) fail()
      let next = index; while (/\s/.test(text[next] ?? '')) next++
      if (text[next] === ':' && stack.at(-1)?.type === 'object') {
        let key; try { key = JSON.parse(text.slice(start, index)) } catch { fail() }
        const keys = stack.at(-1).keys; if (keys.has(key)) fail(); keys.add(key)
      }
      continue
    }
    if (text[index] === '{') stack.push({ type: 'object', keys: new Set() })
    else if (text[index] === '[') stack.push({ type: 'array' })
    else if (text[index] === '}' || text[index] === ']') stack.pop()
    index++
  }
}

function parseJson(bytes) {
  let text; try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { fail() }
  duplicateKeyPreflight(text)
  try { return JSON.parse(text) } catch { fail() }
}
function parseSchema(schema, bytes) { const parsed = schema.safeParse(parseJson(bytes)); if (!parsed.success) fail(); return parsed.data }

function enumerate(root) {
  realDirectory(root)
  const files = [], directories = [], pending = [{ relative: '', depth: 0 }]
  let total = 0, fileCount = 0, entryCount = 0
  while (pending.length) {
    const { relative, depth } = pending.pop()
    const directory = opendirSync(relative ? path.join(root, ...relative.split('/')) : root)
    let primary = null
    try {
      for (;;) {
        const entry = directory.readSync(); if (entry === null) break
        if (++entryCount > MAX_ENTRIES || depth + 1 > MAX_DEPTH || !entry.name || entry.name === '.' || entry.name === '..' || entry.name.includes('/') || entry.name.includes('\\')) fail()
        const child = relative ? `${relative}/${entry.name}` : entry.name
        const target = path.join(root, ...child.split('/')); const stat = lstatSync(target)
        if (stat.isSymbolicLink()) fail()
        if (stat.isDirectory()) { directories.push(child); pending.push({ relative: child, depth: depth + 1 }) }
        else if (stat.isFile()) {
          if (++fileCount > MAX_FILES || stat.size > MAX_FILE || (total += stat.size) > MAX_TOTAL) fail()
          files.push({ path: child, size: stat.size })
        } else fail()
      }
    } catch (error) { primary = error; throw error } finally { try { directory.closeSync() } catch (error) { if (primary === null) throw error } }
  }
  files.sort((a, b) => compareCodeUnits(a.path, b.path)); directories.sort(compareCodeUnits)
  return { files, directories }
}

function exactDirectories(paths) {
  const dirs = new Set()
  for (const relative of paths) {
    const parts = relative.split('/')
    for (let count = 1; count < parts.length; count++) dirs.add(parts.slice(0, count).join('/'))
  }
  return [...dirs].sort(compareCodeUnits)
}
function equal(left, right) { return left.length === right.length && left.every((value, index) => value === right[index]) }

function parseArgs(argv) {
  if (argv.length !== 6 && argv.length !== 8) fail()
  const values = {}
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index], value = argv[index + 1]
    if (!['--candidate', '--decision-set', '--source-registry', '--output'].includes(flag) || Object.hasOwn(values, flag) || typeof value !== 'string') fail()
    values[flag] = canonicalAbsolute(value)
  }
  if (values['--output'] !== path.join(path.dirname(values['--candidate']), 'candidate-v1.json')) fail()
  if (!values['--candidate'] || !values['--decision-set'] || !values['--output']) fail()
  return { candidate: values['--candidate'], decisionSet: values['--decision-set'], registry: values['--source-registry'], output: values['--output'] }
}

function fault(name) { if (process.env.DATA_ATLAS_FINALIZER_FAULT === name) fail() }
function validateFault() { const value = process.env.DATA_ATLAS_FINALIZER_FAULT; if (value !== undefined && !FAULTS.has(value)) fail() }
function syncDirectory(target, hook = null) { if (hook) fault(hook); const fd = openSync(target, constants.O_RDONLY); try { fsyncSync(fd) } finally { closeSync(fd) } }
function identity(fd) { const stat = fstatSync(fd); return [stat.dev, stat.ino] }
function sameIdentity(target, id) { try { const stat = lstatSync(target); return !stat.isSymbolicLink() && stat.isFile() && stat.dev === id[0] && stat.ino === id[1] } catch { return false } }
function unlinkOwned(target, id) { if (!sameIdentity(target, id)) return false; try { unlinkSync(target); return true } catch { return false } }

function writeAll(fd, bytes) {
  let offset = 0
  while (offset < bytes.length) {
    if (process.env.DATA_ATLAS_FINALIZER_FAULT === 'zero-write') fail()
    const requested = process.env.DATA_ATLAS_FINALIZER_FAULT === 'short-write' ? Math.max(1, Math.floor((bytes.length - offset) / 2)) : bytes.length - offset
    const count = writeSync(fd, bytes, offset, requested, offset)
    if (!Number.isInteger(count) || count <= 0 || count > requested) fail()
    offset += count
    if (process.env.DATA_ATLAS_FINALIZER_FAULT === 'short-write' && offset < bytes.length) fail()
  }
}

function buildDescriptor(candidate, decisionSet) {
  const tree = enumerate(candidate)
  const manifestBytes = readRegular(path.join(candidate, 'manifest.json'), MAX_JSON)
  const receiptBytes = readRegular(path.join(candidate, 'verification/receipt.json'), MAX_JSON)
  const decisionBytes = readRegular(decisionSet, MAX_JSON, { privateFile: true })
  const manifest = parseSchema(manifestSchema, manifestBytes)
  const receipt = parseSchema(verifierReceiptSchema, receiptBytes)
  const decisions = parseSchema(sourceDecisionSetSchema, decisionBytes)
  if (path.basename(candidate) !== manifest.datasetVersion || manifest.service !== receipt.service || manifest.datasetVersion !== receipt.datasetVersion ||
      receipt.manifestSha256 !== digest(manifestBytes) || decisions.service !== manifest.service) fail()
  const decisionSources = decisions.entries.map(entry => entry.sourceId)
  if (!equal(manifest.sources, decisionSources)) fail()
  const expected = [...manifest.files.map(file => file.path), 'manifest.json', 'verification/receipt.json', ...(manifest.service === 'company-employment' ? ['verification/lineage-receipt.json'] : [])].sort(compareCodeUnits)
  if (!equal(tree.files.map(file => file.path), expected) || !equal(tree.directories, exactDirectories(expected))) fail()
  const files = tree.files.map(entry => {
    const bytes = readRegular(path.join(candidate, ...entry.path.split('/')))
    if (bytes.length !== entry.size) fail()
    return { path: entry.path, sha256: digest(bytes) }
  })
  const descriptor = {
    schemaVersion: 'candidate-v1', service: manifest.service, datasetVersion: manifest.datasetVersion, generatedAt: manifest.generatedAt,
    sources: [...manifest.sources], sourceDecisionSetSha256: digest(decisionBytes), manifestPath: 'manifest.json', manifestSha256: digest(manifestBytes),
    verifierReceiptPath: 'verification/receipt.json', verifierReceiptSha256: digest(receiptBytes), files,
  }
  if (!candidateSchema.safeParse(descriptor).success) fail()
  return { descriptor, decisionBytes, manifest }
}

export async function finalizeDataAtlasCandidate(argv = process.argv.slice(2)) {
  validateFault()
  const args = parseArgs(argv)
  realDirectory(args.candidate); realDirectory(path.dirname(args.output), { privateDirectory: true }); realDirectory(path.dirname(args.decisionSet), { privateDirectory: true })
  try { lstatSync(args.output); fail() } catch (error) { if (error?.message === 'finalization-failed' || error?.code !== 'ENOENT') throw error }
  const { descriptor, manifest } = buildDescriptor(args.candidate, args.decisionSet)
  if (descriptor.service === 'certifications' && !args.registry) fail()
  let projection=null,authority=null
  if(descriptor.service==='certifications'){
    try{authority=validatePublicationAuthority({candidate:descriptor,decisionSetPath:args.decisionSet,sourceRegistryPath:args.registry});projection=parseSchema(certificationVerificationProjectionSchema,readRegular(path.join(args.candidate,'verification/certification.json'),MAX_JSON))}catch{fail()}
  }
  try{validateCertificationProjection({candidate:descriptor,manifest,projection,projectionPaths:descriptor.files.map(file=>file.path),authority,records:manifest.recordCount,pages:manifest.pages.length,sentinels:authority?[args.decisionSet,args.registry,...authority.decisionSet.entries.map(entry=>entry.decisionPath)]:[],graph:{descriptor,manifest,payloads:descriptor.files.map(file=>readRegular(path.join(args.candidate,...file.path.split('/'))).toString('utf8'))}})}catch{fail()}
  const bytes = Buffer.concat([canonicalJsonBytes(descriptor), Buffer.from('\n')])
  const temp = path.join(path.dirname(args.output), `.candidate-finalizer-${randomBytes(16).toString('hex')}.tmp`)
  let fd, id, linked = false
  try {
    fd = openSync(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600); id = identity(fd)
    writeAll(fd, bytes); fault('file-fsync'); fsyncSync(fd); closeSync(fd); fd = undefined
    fault('verifier-precommit')
    await verifyDataAtlasArtifact(args.candidate, { candidatePath: temp, sourceDecisionSetPath: args.decisionSet, sourceRegistryPath: args.registry })
    fault('link'); linkSync(temp, args.output); linked = true
    fault('parent-fsync'); syncDirectory(path.dirname(args.output))
    fault('verifier-postcommit')
    await verifyDataAtlasArtifact(args.candidate, { candidatePath: args.output, sourceDecisionSetPath: args.decisionSet, sourceRegistryPath: args.registry })
    unlinkOwned(temp, id); syncDirectory(path.dirname(args.output))
    return descriptor
  } catch (error) {
    if (fd !== undefined) try { closeSync(fd) } catch {}
    if (linked && unlinkOwned(args.output, id)) try { syncDirectory(path.dirname(args.output)) } catch {}
    unlinkOwned(temp, id)
    throw error
  } finally {
    if (fd !== undefined) try { closeSync(fd) } catch {}
    unlinkOwned(temp, id)
  }
}

export async function main() { await finalizeDataAtlasCandidate() }
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { await main() } catch { process.stderr.write('data-atlas-finalizer: finalization-failed\n'); process.exitCode = 1 }
}
