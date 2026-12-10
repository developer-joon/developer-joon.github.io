import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { validateRegistry } from './data-atlas-source-review.mjs'

const root = resolve(import.meta.dirname, '..')
const registry = JSON.parse(readFileSync(join(root, 'data/data-atlas/sources.json'), 'utf8'))

const expected = {
  sourceId: 'bizinfo-support-program-announcements',
  service: 'support-programs',
  officialDatasetId: '15157820',
  provider: '중소벤처기업부',
  canonicalDocumentUrl: 'https://www.data.go.kr/data/15157820/openapi.do',
  endpoints: [{
    url: 'https://apis.data.go.kr/1421000/bizinfo',
    credentialEnv: 'DATA_GO_KR_SERVICE_KEY',
    maxRequestsPerMinute: 10,
    maxPageSize: 100,
  }],
  collection: {
    pagination: 'page',
    closure: 'total-count',
    retryableStatuses: [429, 500, 502, 503, 504],
  },
  license: {
    type: '공공누리 제3유형; unchanged minimal metadata redistribution only; transformation blocked',
    termsUrl: 'https://data.go.kr/ugs/selectPortalPolicyView.do?polId=POL_00000015',
    attribution: '출처: 중소벤처기업부, 「중소벤처기업부_중소기업 지원사업 공고 조회 서비스」, 공공데이터포털 (https://www.data.go.kr/data/15157820/openapi.do)',
    rawRetentionDays: 30,
    correctionUrl: 'https://www.data.go.kr/data/15157820/openapi.do',
  },
  status: 'approved',
  reviewSeal: {
    requestPath: 'data/data-atlas/source-reviews/bizinfo-support-program-announcements.request.json',
    requestSha256: '7f0c299084ded25fb9afb7565bda6e4875f41dc83676ef4b74fb129996c3108a',
    snapshotSha256: '44787e8e878e7628bfa49ffd5b79887f992efa04cbb52b83fcd96fdf31065c17',
    decisionSha256: '598088daf77c565169f639b5e05fec8859add3fcae26dfb56e011f0f4d0bebe7',
    reviewerActor: 'conan-bizinfo-rights-reviewer',
    decidedAt: '2026-12-10T04:23:46+09:00',
    reviewRuleVersion: 'source-review-v1',
    permissions: {
      storeRaw: true,
      quote: false,
      summarize: false,
      normalize: false,
      derive: false,
      redistribute: true,
    },
    terms: {
      url: 'https://www.data.go.kr/ugs/selectPortalPolicyView.do?polId=POL_00000015',
      observedAt: '2026-12-10T04:20:23+09:00',
      bodySha256: '56a928f5a0a08aba943d21841c7e02c5d703a1057c34995a254f3df8bde788db',
    },
    attribution: '출처: 중소벤처기업부, 「중소벤처기업부_중소기업 지원사업 공고 조회 서비스」, 공공데이터포털 (https://www.data.go.kr/data/15157820/openapi.do)',
    notes: 'Bounded operational approval only. KOGL Type 3 permits attributed commercial sharing only while the work remains unchanged; it does not authorize modification or derivative works. storeRaw permits exact responses solely in owner-private, access-controlled custody for at most 30 days for audit/collection processing, not public raw-response republication. redistribute is limited to attributed links and unchanged minimal factual metadata: source record ID, canonical announcement URL, exact source timestamps/date strings, and exact responsible/performing agency names. No reformatting or semantic rewriting is approved. Exclude announcement titles and prose, descriptions/summaries, application-method text, source or generated hashtags/tags, inferred categories, translated or normalized values, eligibility interpretations, and derived open/closed/current status. Exclude every contact field, including inquiry/editor/administrator data, and all attachment/file names, paths, URLs, bytes, and print files. Third-party announcement content requires separate rightsholder authority. Credential availability and collection readiness are independent and remain blocked: no credential or live API response was verified; population, page/total-count closure, freshness, schema, and closed-announcement coverage are unproved. Changed terms, fields, output scope, or modification theory requires fresh independent review.',
  },
}

test('Task 21 registers the exact Bizinfo support-program authority fail-closed', () => {
  const actual = registry.sources.filter(source => source.sourceId === expected.sourceId)
  assert.equal(actual.length, 1)
  assert.deepEqual(actual[0], expected)
  assert.doesNotThrow(() => validateRegistry(registry))
})
