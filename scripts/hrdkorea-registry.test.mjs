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
  }
}

const authorityPins = {
  'hrdkorea-ntq-exam-fees': {
    requestSha256: '6066125de3ad96a1e7a3350fa1130fa4553de8568c27f35ad30e0c1b2ae24719',
    snapshotSha256: 'd26a0423727566a3e82bda0fd02ddcbf2c63a916e71aba53f615af23e8df03d4',
    decisionSha256: 'd2ce41e03518686e782d4ea4c58a8220c44027fc0be9e1da8433a2a3363dbccf',
  },
  'hrdkorea-ntq-exam-schedules': {
    requestSha256: 'c76e7cdbf66cbddbe6e63f004a4337f5a5fb859aea1af999d869ebc49203d6e6',
    snapshotSha256: '8b1ceae5f8b4dfb0c6b21982a490d39a2192da57bc7463f2c9675f6c2b77b3c3',
    decisionSha256: '9e4af80608536752c2234e7f0143336b91217ea06eaba07b22391d12d057f2f4',
  },
  'hrdkorea-ntq-qualification-metadata': {
    requestSha256: '7e82c670fe7e1170f1099478d8457b7fa4fbfe2d5c504502d20b2ef58a778df8',
    snapshotSha256: '9feee7520663210cc8eb1008f29a4cc0b2cf904fdfd3e713358bcd86e1da8e7c',
    decisionSha256: '6cd11b0c111c42047c19af6377a4a5eeaa717bba697e639b8a2b5b628d4d3e12',
  },
  'hrdkorea-ntq-qualification-statistics': {
    requestSha256: 'c621233c554843d4f7c9faa98004e72e5a0dccc4ef4c161d11cf9c94209b0cf2',
    snapshotSha256: 'fc16af2c06806f9bfc1c8d763155f1f3a5e60b59bb7dee06ecfe23620590de7d',
    decisionSha256: 'd400d7802a4284a77376292c15e3e0149827ebd3c05c0aca9c3cb2b1dfdc674e',
  },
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

test('HRDKorea approved registry entries preserve corrections and exact authority pins', () => {
  const actual = registry.sources.filter(source => Object.hasOwn(authorityPins, source.sourceId))
  assert.deepEqual(actual.map(({ status, reviewSeal, ...source }) => source), expected)
  for (const source of actual) {
    const pins = authorityPins[source.sourceId]
    assert.equal(source.status, 'approved')
    assert.deepEqual({
      requestSha256: source.reviewSeal.requestSha256,
      snapshotSha256: source.reviewSeal.snapshotSha256,
      decisionSha256: source.reviewSeal.decisionSha256,
    }, pins)
    assert.equal(source.reviewSeal.requestPath, `data/data-atlas/source-reviews/${source.sourceId}.request.json`)
    assert.equal(source.reviewSeal.reviewerActor, 'conan-certification-rights-reviewer')
    assert.equal(source.reviewSeal.decidedAt, '2026-12-06T17:49:57+09:00')
    assert.equal(source.reviewSeal.reviewRuleVersion, 'source-review-v1')
    assert.deepEqual(source.reviewSeal.permissions, {
      storeRaw: true,
      quote: false,
      summarize: true,
      normalize: true,
      derive: true,
      redistribute: true,
    })
    assert.deepEqual(source.reviewSeal.terms, {
      url: 'https://www.data.go.kr/ugs/selectPortalPolicyView.do',
      observedAt: '2026-12-06T17:39:59+09:00',
      bodySha256: '9052ee67aa81fd039240341793888ac7d00c79c6d0bd54248a957545327a3da1',
    })
    assert.equal(source.reviewSeal.attribution, source.license.attribution)
    assert.ok(source.reviewSeal.notes.length > 0)
  }
  assert.doesNotThrow(() => validateRegistry(registry))
})

test('staged production sources preserve independent exact authority pins', () => {
  const ids=['hrdkorea-ntq-current-items-file','hrdkorea-ntq-general-schedule-2026']
  const actual=registry.sources.filter(source=>ids.includes(source.sourceId))
  assert.deepEqual(actual.map(source=>source.sourceId),ids)
  const expected={
    'hrdkorea-ntq-current-items-file':{
      requestSha256:'f7b7f4394532abaca1ab6eee30df4e5b6e91fa0a600de6d9cc009d3f566369a9',
      snapshotSha256:'28bf3ac9e9ccd99444a62c6d74d51d20c24bce67824fd6cac26a989078e25eff',
      decisionSha256:'c91f6ee200cbf285184102b97b7ba3d779ea40a4ca4873ad29a340d8a0c7186e',
      permissions:{storeRaw:false,quote:false,summarize:false,normalize:true,derive:true,redistribute:true},
    },
    'hrdkorea-ntq-general-schedule-2026':{
      requestSha256:'0e8c08829b79540b55758a23e004018d6e728f8c18ff0884cd6e6da1df0010e0',
      snapshotSha256:'6d557059fa59334901cba3612c8831d021dccdc3447b1da4956fdd87d766e784',
      decisionSha256:'5373a78c2163104b003bdcd9416a69a3d2fefd8004c9913a1e774bb0aab03a08',
      permissions:{storeRaw:false,quote:false,summarize:false,normalize:true,derive:false,redistribute:true},
    },
  }
  for(const source of actual){
    assert.equal(source.status,'approved')
    assert.equal(source.license.type,'공공데이터포털 terms; bounded normalized redistribution approved')
    assert.match(source.canonicalDocumentUrl,/^https:\/\//)
    assert.ok(source.endpoints.every(endpoint=>/^https:\/\//.test(endpoint.url)))
    assert.equal(source.reviewSeal.requestPath,`data/data-atlas/source-reviews/${source.sourceId}.request.json`)
    for(const key of ['requestSha256','snapshotSha256','decisionSha256']) assert.equal(source.reviewSeal[key],expected[source.sourceId][key])
    assert.equal(source.reviewSeal.reviewerActor,'conan-hrdkorea-rights-reviewer')
    assert.equal(source.reviewSeal.decidedAt,'2026-12-12T08:00:21Z')
    assert.equal(source.reviewSeal.reviewRuleVersion,'data-atlas-source-review-v1')
    assert.deepEqual(source.reviewSeal.permissions,expected[source.sourceId].permissions)
    assert.deepEqual(source.reviewSeal.terms,{url:'https://www.data.go.kr/ugs/selectPortalPolicyView.do',observedAt:'2026-12-12T07:58:23.581716Z',bodySha256:'2ca521818937a909abe8a9c5712d204648ca80ee478366bebd3c240547aae125'})
    assert.equal(source.reviewSeal.attribution,source.license.attribution)
    assert.ok(source.reviewSeal.notes.length>0)
  }
  assert.equal(actual[0].officialDatasetId,'15082998')
  assert.equal(actual[0].endpoints[0].credentialEnv,null)
  assert.equal(actual[1].officialDatasetId,'15074408')
  assert.equal(actual[1].endpoints[0].url,'https://apis.data.go.kr/B490007/qualExamSchd/getQualExamSchdList')
  assert.equal(actual[1].endpoints[0].maxPageSize,50)
  assert.doesNotThrow(()=>validateRegistry(registry))
})
