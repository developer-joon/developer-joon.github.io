import { isDeepStrictEqual } from 'node:util'
import { certificationVerificationProjectionSchema } from '../community-app/src/dataAtlas/contracts.ts'

export const CERTIFICATION_PROJECTION_PATH = 'verification/certification.json'
export const CERTIFICATION_SOURCES = Object.freeze([
  'hrdkorea-ntq-exam-fees',
  'hrdkorea-ntq-exam-schedules',
  'hrdkorea-ntq-qualification-metadata',
  'hrdkorea-ntq-qualification-statistics',
])
export const CERTIFICATION_INPUT_LABELS = Object.freeze([
  'compilation-receipt', 'page-0000', 'page-receipt', 'schema', 'search-index', 'shard-0000',
])

export class CertificationProjectionError extends Error {
  constructor(message = 'certification-projection-invalid') { super(message); this.name = 'CertificationProjectionError' }
}
const fail = message => { throw new CertificationProjectionError(message) }
const equal = (left, right) => left.length === right.length && left.every((value, index) => value === right[index])

function scan(value, sentinels) {
  if (typeof value === 'string') {
    for (const sentinel of sentinels) if (typeof sentinel === 'string' && sentinel.length >= 4 && value.includes(sentinel)) fail('certification projection contains private sentinel')
  } else if (Array.isArray(value)) for (const item of value) scan(item, sentinels)
  else if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) { scan(key, sentinels); scan(item, sentinels) }
}

export function validateCertificationProjection({ candidate, manifest, projection, projectionPaths, authority, records, pages, sentinels = [], graph }) {
  const occurrences = projectionPaths.filter(path => path === CERTIFICATION_PROJECTION_PATH).length
  const named = projectionPaths.filter(path => /(?:^|\/)certification(?:-verification)?\.json$/.test(path)).length
  if (candidate.service !== 'certifications') {
    if (occurrences || named) fail('certification projection forbidden for service')
    return null
  }
  if (occurrences !== 1 || named !== 1 || projection === null) fail('certification projection is mandatory at exact path')
  const parsed = certificationVerificationProjectionSchema.safeParse(projection)
  if (!parsed.success) fail('certification projection violates schema')
  const value = parsed.data
  if (!authority) fail('certification projection requires external authority')
  const sourceSets = [candidate.sources, manifest.sources, authority.decisionSet.entries.map(entry => entry.sourceId), value.sources, value.decisions.map(entry => entry.sourceId)]
  if (sourceSets.some(sources => !equal(sources, CERTIFICATION_SOURCES))) fail('certification projection source-set mismatch')
  if (!isDeepStrictEqual(value.decisions, authority.decisions)) fail('certification projection individual decision mismatch')
  if (value.service !== candidate.service || value.datasetVersion !== candidate.datasetVersion || value.generatedAt !== candidate.generatedAt ||
      value.sourceDecisionSetSha256 !== candidate.sourceDecisionSetSha256 || value.sourceRegistrySha256 !== authority.sourceRegistrySha256) fail('certification projection authority binding mismatch')
  if (value.records !== records || value.pages !== pages) fail('certification projection coverage mismatch')
  if (!equal(value.inputInventory.map(entry => entry.path), CERTIFICATION_INPUT_LABELS)) fail('certification projection input inventory mismatch')
  const expectedPublic = manifest.files.filter(file => file.path !== CERTIFICATION_PROJECTION_PATH).map(file => ({ path:file.path, sha256:file.sha256, byteCount:file.byteCount }))
  if (!isDeepStrictEqual(value.publicInventory, expectedPublic)) fail('certification projection public inventory mismatch')
  scan(value, sentinels)
  if (graph !== undefined) scan(graph, sentinels)
  return value
}
