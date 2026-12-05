import { constants, closeSync, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { candidateSchema, sourceDecisionSetSchema } from '../community-app/src/dataAtlas/contracts.ts'
import { validateDecision, validateRegistry } from './data-atlas-source-review.mjs'

const MAX_JSON = 2 * 1024 * 1024
const MAX_DECISION = 64 * 1024
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
export class PublicationAuthorityError extends Error {
  constructor(category = 'invalid') { super('publication-authority-invalid'); this.name = 'PublicationAuthorityError'; this.category = category }
}
const fail = category => { throw new PublicationAuthorityError(category) }

function realDirectory(target) {
  if (!path.isAbsolute(target) || path.normalize(target) !== target || target.includes('\\') || target.includes('\0')) fail()
  const parsed = path.parse(target)
  let current = parsed.root
  for (const part of target.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part)
    let stat
    try { stat = lstatSync(current) } catch { fail() }
    if (stat.isSymbolicLink() || !stat.isDirectory()) fail()
  }
  if (realpathSync(target) !== target) fail()
}

export function readAuthorityFile(target, max = MAX_JSON, { privateFile = false } = {}) {
  realDirectory(path.dirname(target))
  let before
  try { before = lstatSync(target) } catch { fail() }
  if (before.isSymbolicLink() || !before.isFile() || before.size > max || (privateFile && (before.mode & 0o077) !== 0)) fail()
  let fd
  try {
    fd = openSync(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.size !== before.size || stat.dev !== before.dev || stat.ino !== before.ino) fail()
    const bytes = Buffer.alloc(stat.size)
    let offset = 0
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, offset)
      if (!Number.isInteger(count) || count <= 0) fail()
      offset += count
    }
    return bytes
  } catch { fail() } finally { if (fd !== undefined) try { closeSync(fd) } catch { fail() } }
}

function parse(bytes) {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    const stack = []
    let index = 0
    while (index < text.length) {
      if (text[index] === '"') {
        const start = index++
        let escaped = false
        while (index < text.length) {
          const character = text[index++]
          if (escaped) escaped = false
          else if (character === '\\') escaped = true
          else if (character === '"') break
        }
        let next = index
        while (/\s/.test(text[next] ?? '')) next++
        if (text[next] === ':' && stack.at(-1)?.type === 'object') {
          const key = JSON.parse(text.slice(start, index)), keys = stack.at(-1).keys
          if (keys.has(key)) fail()
          keys.add(key)
        }
        continue
      }
      if (text[index] === '{') stack.push({ type: 'object', keys: new Set() })
      else if (text[index] === '[') stack.push({ type: 'array' })
      else if (text[index] === '}' || text[index] === ']') stack.pop()
      index++
    }
    return JSON.parse(text)
  } catch { fail() }
}

function sealProjection(decision) {
  return {
    requestSha256: decision.requestSha256, snapshotSha256: decision.snapshotSha256,
    reviewerActor: decision.reviewerActor, decidedAt: decision.decidedAt,
    reviewRuleVersion: decision.reviewRuleVersion, permissions: decision.permissions,
    terms: decision.terms, attribution: decision.attribution, notes: decision.notes,
  }
}

export function validatePublicationAuthority({ candidate, candidateBytes, decisionSetPath, sourceRegistryPath }) {
  const candidateValue = candidateSchema.safeParse(candidate ?? parse(candidateBytes))
  if (!candidateValue.success) fail()
  const decisionBytes = readAuthorityFile(decisionSetPath, MAX_JSON, { privateFile: true })
  const registryBytes = readAuthorityFile(sourceRegistryPath, MAX_JSON)
  const parsedDecisionSet = sourceDecisionSetSchema.safeParse(parse(decisionBytes))
  if (!parsedDecisionSet.success) fail()
  let registry
  try { registry = validateRegistry(parse(registryBytes)) } catch { fail() }
  const descriptor = candidateValue.data
  const decisionSet = parsedDecisionSet.data
  if (digest(decisionBytes) !== descriptor.sourceDecisionSetSha256 || decisionSet.service !== descriptor.service) fail()
  if (decisionSet.entries.length !== descriptor.sources.length || decisionSet.entries.some((entry, index) => entry.sourceId !== descriptor.sources[index])) fail('source-set-equality')
  const selected = registry.sources.filter(source => descriptor.sources.includes(source.sourceId))
  if (selected.length !== descriptor.sources.length || selected.some((source, index) => source.sourceId !== descriptor.sources[index] || source.service !== descriptor.service)) fail()
  const decisions = []
  for (let index = 0; index < decisionSet.entries.length; index++) {
    const entry = decisionSet.entries[index]
    const source = selected[index]
    const raw = readAuthorityFile(entry.decisionPath, MAX_DECISION, { privateFile: true })
    if (digest(raw) !== entry.decisionSha256) fail()
    let decision
    try { decision = validateDecision(parse(raw)) } catch { fail() }
    if (decision.sourceId !== entry.sourceId || decision.status !== 'approved' || source.status !== 'approved' || source.reviewSeal.decisionSha256 !== entry.decisionSha256) fail()
    if (!decision.permissions.normalize || !decision.permissions.redistribute) fail()
    const projected = { ...sealProjection(decision), requestPath: source.reviewSeal.requestPath, decisionSha256: entry.decisionSha256 }
    if (!isDeepStrictEqual(projected, source.reviewSeal)) fail('seal-projection-equality')
    decisions.push({ sourceId: entry.sourceId, decisionSha256: entry.decisionSha256 })
  }
  return { candidate: descriptor, decisionSet, decisions, decisionBytes, registryBytes, sourceRegistrySha256: digest(registryBytes) }
}
