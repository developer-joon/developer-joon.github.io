#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  boundedRead,
  validateRegistry,
  validateRequest,
  validateDecision,
  validateReviewChronology,
  reviewRoot,
  repoCustody,
  REPO_ROOT,
  REGISTRY_REL,
} from './data-atlas-source-review.mjs'

const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const equal = (left, right) => JSON.stringify(left) === JSON.stringify(right)

function parse(bytes, label) {
  try {
    return JSON.parse(bytes.toString('utf8'))
  } catch {
    throw Error(`invalid ${label} JSON`)
  }
}

function verifyDigests(requestBytes, decisionBytes, seal) {
  if (hash(requestBytes) !== seal.requestSha256 || hash(decisionBytes) !== seal.decisionSha256) {
    throw Error('custody digest mismatch')
  }
}

function verifyBindings(source, request, decision, seal) {
  if (
    request.sourceId !== source.sourceId ||
    request.locator !== source.canonicalDocumentUrl ||
    request.snapshotSha256 !== seal.snapshotSha256 ||
    decision.sourceId !== source.sourceId ||
    decision.requestSha256 !== seal.requestSha256 ||
    decision.snapshotSha256 !== seal.snapshotSha256 ||
    decision.reviewRuleVersion !== request.reviewRuleVersion ||
    decision.reviewerActor === request.implementerActor ||
    decision.status !== source.status
  ) throw Error('custody binding mismatch')
  validateReviewChronology(request, decision)
}

function verifyProjection(decision, seal) {
  if (
    decision.reviewerActor !== seal.reviewerActor ||
    decision.decidedAt !== seal.decidedAt ||
    decision.reviewRuleVersion !== seal.reviewRuleVersion ||
    !equal(decision.permissions, seal.permissions) ||
    !equal(decision.terms, seal.terms) ||
    decision.attribution !== seal.attribution ||
    decision.notes !== seal.notes
  ) throw Error('review projection mismatch')
}

function verifySource(source, root) {
  const seal = source.reviewSeal
  const expectedRequest = `data/data-atlas/source-reviews/${source.sourceId}.request.json`
  if (seal.requestPath !== expectedRequest) throw Error('request path binding mismatch')

  const requestBytes = boundedRead(join(REPO_ROOT, expectedRequest), 32768, REPO_ROOT)
  const request = validateRequest(parse(requestBytes, 'request'))
  const decisionPath = join(root, 'decisions', `${source.sourceId}.json`)
  const decisionBytes = boundedRead(decisionPath, 65536, root)
  verifyDigests(requestBytes, decisionBytes, seal)
  const decision = validateDecision(parse(decisionBytes, 'decision'))
  verifyBindings(source, request, decision, seal)
  verifyProjection(decision, seal)

  const snapshot = boundedRead(join(root, 'snapshots', `${source.sourceId}.bin`), 16777216, root)
  if (hash(snapshot) !== seal.snapshotSha256) throw Error('snapshot digest mismatch')
}

export function verify(registryArgument) {
  if (registryArgument !== REGISTRY_REL) throw Error('invalid registry argument')
  repoCustody()
  const registryPath = join(REPO_ROOT, REGISTRY_REL)
  const registry = validateRegistry(parse(
    boundedRead(registryPath, 1048576, REPO_ROOT),
    'registry',
  ))
  const sealed = registry.sources.filter(source => source.status !== 'research')
  if (!sealed.length) return registry
  const root = reviewRoot()
  for (const source of sealed) verifySource(source, root)
  return registry
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 3) throw Error('invalid arguments')
    verify(process.argv[2])
  } catch {
    console.error('data-atlas-source-verifier: verification-failed')
    process.exitCode = 1
  }
}
