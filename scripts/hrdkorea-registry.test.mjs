import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { validateRegistry } from './data-atlas-source-review.mjs'

const root = resolve(import.meta.dirname, '..')
const registry = JSON.parse(readFileSync(join(root, 'data/data-atlas/sources.json')))
const retryableStatuses = [429, 500, 502, 503, 504]
const licenseType = '공공데이터포털 terms; bounded normalized redistribution approved'

function expectedSource({
  sourceId, officialDatasetId, canonicalDocumentUrl, endpoint, rate, pageSize,
  pagination, closure, attribution,
}) {
  return {
    sourceId,
    service: 'certifications',
    officialDatasetId,
    provider: '한국산업인력공단',
    canonicalDocumentUrl,
    endpoints: [{
      url: endpoint,
      credentialEnv: 'DATA_GO_KR_SERVICE_KEY',
      maxRequestsPerMinute: rate,
      maxPageSize: pageSize,
    }],
    collection: { pagination, closure, retryableStatuses },
    license: {
      type: licenseType,
      termsUrl: 'https://www.data.go.kr/ugs/selectPortalPolicyView.do',
      attribution,
      rawRetentionDays: 30,
      correctionUrl: canonicalDocumentUrl,
    },
    status: 'research',
    reviewSeal: null,
  }
}

const expected = [
  expectedSource({
    sourceId: 'hrdkorea-ntq-exam-fees',
    officialDatasetId: '15003029',
    canonicalDocumentUrl: 'https://www.data.go.kr/data/15003029/openapi.do',
    endpoint: 'https://openapi.q-net.or.kr/api/service/rest/InquiryTestInformationNTQSVC/getFeeList',
    rate: 10,
    pageSize: 1,
    pagination: 'none',
    closure: 'single-response',
    attribution: '출처: 한국산업인력공단, 「한국산업인력공단_국가기술자격 종목별 시험정보」, 공공데이터포털 (https://www.data.go.kr/data/15003029/openapi.do)',
  }),
  expectedSource({
    sourceId: 'hrdkorea-ntq-exam-schedules',
    officialDatasetId: '15003029',
    canonicalDocumentUrl: 'https://www.data.go.kr/data/15003029/openapi.do',
    endpoint: 'https://openapi.q-net.or.kr/api/service/rest/InquiryTestInformationNTQSVC/getJMList',
    rate: 10,
    pageSize: 100,
    pagination: 'none',
    closure: 'single-response',
    attribution: '출처: 한국산업인력공단, 「한국산업인력공단_국가기술자격 종목별 시험정보」, 공공데이터포털 (https://www.data.go.kr/data/15003029/openapi.do)',
  }),
  expectedSource({
    sourceId: 'hrdkorea-ntq-qualification-metadata',
    officialDatasetId: '15003024',
    canonicalDocumentUrl: 'https://www.data.go.kr/data/15003024/openapi.do',
    endpoint: 'https://openapi.q-net.or.kr/api/service/rest/InquiryListNationalQualifcationSVC/getList',
    rate: 2,
    pageSize: 10000,
    pagination: 'none',
    closure: 'single-response',
    attribution: '출처: 한국산업인력공단, 「한국산업인력공단_국가자격 종목 목록 정보」, 공공데이터포털 (https://www.data.go.kr/data/15003024/openapi.do)',
  }),
  expectedSource({
    sourceId: 'hrdkorea-ntq-qualification-statistics',
    officialDatasetId: '15089380',
    canonicalDocumentUrl: 'https://www.data.go.kr/data/15089380/openapi.do',
    endpoint: 'https://openapi.q-net.or.kr/api/service/rest/InquiryQualPassRateSVC/getList',
    rate: 10,
    pageSize: 100,
    pagination: 'page',
    closure: 'total-count',
    attribution: '출처: 한국산업인력공단, 「한국산업인력공단_연도별 회별 국가기술자격 합격률」, 공공데이터포털 (https://www.data.go.kr/data/15089380/openapi.do)',
  }),
]

test('HRDKorea research registry entries exactly preserve bounded reviewer corrections', () => {
  const actual = registry.sources.filter(source => source.sourceId.startsWith('hrdkorea-'))
  assert.deepEqual(actual, expected)
  assert.doesNotThrow(() => validateRegistry(registry))
})
