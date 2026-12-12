import { isDeepStrictEqual } from 'node:util'
import { certificationVerificationProjectionSchema } from '../community-app/src/dataAtlas/contracts.ts'
import { assertCertificationPublicContent } from './certification-public-content-policy.mjs'

export const CERTIFICATION_PROJECTION_PATH = 'verification/certification.json'
export const CERTIFICATION_SOURCES = Object.freeze([
  'hrdkorea-ntq-exam-fees',
  'hrdkorea-ntq-exam-schedules',
  'hrdkorea-ntq-qualification-metadata',
  'hrdkorea-ntq-qualification-statistics',
])
export const PRODUCTION_SOURCES = Object.freeze(['hrdkorea-ntq-current-items-file','hrdkorea-ntq-general-schedule-2026'])
export const CERTIFICATION_INPUT_LABELS = Object.freeze([
  'compilation-receipt', 'page-0000', 'page-receipt', 'schema', 'search-index', 'shard-0000',
])

export class CertificationProjectionError extends Error {
  constructor(message = 'certification-projection-invalid') { super(message); this.name = 'CertificationProjectionError' }
}
const fail = message => { throw new CertificationProjectionError(message) }
const equal = (left, right) => left.length === right.length && left.every((value, index) => value === right[index])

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
  const production = equal(candidate.sources, PRODUCTION_SOURCES)
  const expectedSources = production ? PRODUCTION_SOURCES : CERTIFICATION_SOURCES
  if (sourceSets.some(sources => !equal(sources, expectedSources))) fail('certification projection source-set mismatch')
  if (!isDeepStrictEqual(value.decisions, authority.decisions)) fail('certification projection individual decision mismatch')
  if (value.service !== candidate.service || value.datasetVersion !== candidate.datasetVersion || value.generatedAt !== candidate.generatedAt ||
      value.sourceDecisionSetSha256 !== candidate.sourceDecisionSetSha256 || value.sourceRegistrySha256 !== authority.sourceRegistrySha256) fail('certification projection authority binding mismatch')
  if (value.records !== records || value.pages !== pages) fail('certification projection coverage mismatch')
  const expectedPayloadSources=production?[PRODUCTION_SOURCES[0]]:CERTIFICATION_SOURCES
  if(!equal(value.sourcePayloadPins.map(entry=>entry.sourceId),expectedPayloadSources)) fail('certification source payload pin mismatch')
  if (!equal(value.inputInventory.map(entry => entry.path), production ? ['calendar','calendar-page','compilation-receipt',...Array.from({length:pages},(_,i)=>`page-${String(i).padStart(4,'0')}`),'page-receipt','schema','schema-calendar','search-index','shard-0000'] : CERTIFICATION_INPUT_LABELS)) fail('certification projection input inventory mismatch')
  const expectedPublic = manifest.files.filter(file => file.path !== CERTIFICATION_PROJECTION_PATH).map(file => ({ path:file.path, sha256:file.sha256, byteCount:file.byteCount }))
  if (!isDeepStrictEqual(value.publicInventory, expectedPublic)) fail('certification projection public inventory mismatch')
  assertCertificationPublicContent({ candidate, graph:{ projection:value, manifest, graph }, sentinels })
  return value
}
