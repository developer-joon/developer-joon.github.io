import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { validateRegistry, validateRequest } from './data-atlas-source-review.mjs'

const root = resolve(import.meta.dirname, '..')
const registry = JSON.parse(readFileSync(join(root, 'data/data-atlas/sources.json'), 'utf8'))
const sourceIds = ['hira-nonpayment-item-codes', 'hira-nonpayment-provider-prices']
const canonicalDocumentUrl = 'https://www.data.go.kr/data/15001700/openapi.do'
const base = 'https://apis.data.go.kr/B551182/nonPaymentDamtInfoService'
const attribution = `출처: 건강보험심사평가원, 「건강보험심사평가원_비급여진료비정보조회서비스」, 공공데이터포털 (${canonicalDocumentUrl})`
const termsUrl = 'https://data.go.kr/ugs/selectPortalPolicyView.do?polId=POL_00000015'
const decisionTermsUrl = 'https://www.data.go.kr/ugs/selectPortalPolicyView.do?polId=POL_00000015'
const snapshotSha256 = 'f6386685afe25661d8d61931b4459783c80e7f64025671337950c6f6b77cc502'
const termsBodySha256 = 'eba5255fc86ee6f5bef17478047a21fbac499af5a44620c84cdcd3c8209a66e2'
const observedAt = '2026-12-11T08:09:28+09:00'
const retryableStatuses = [429, 500, 502, 503, 504]
const operations = {
  'hira-nonpayment-item-codes': ['getNonPaymentItemCodeList2'],
  'hira-nonpayment-provider-prices': [
    'getNonPaymentItemHospDtlList',
    'getNonPaymentItemHospList2',
  ],
}
const authority = {
  'hira-nonpayment-item-codes': {
    status: 'approved',
    licenseType: '공공누리 제1유형; bounded HIRA-authored factual taxonomy redistribution approved',
    requestSha256: '04af9217b0bb48fea1e0371f7355a2646beeb2bfbd6e42f4bdf92b58f6ab439d',
    decisionSha256: 'bb1a6c340c4b9015cb3cd2fc3fd832f5a6a105b48d729ae2d289ecd35c6add9e',
    decidedAt: '2026-12-11T08:17:23+09:00',
    permissions: {
      storeRaw: true,
      quote: false,
      summarize: true,
      normalize: true,
      derive: true,
      redistribute: true,
    },
    notes: 'Bounded operational approval, not a legal-certainty opinion. It applies only to HIRA-authored, post-February-2016 factual taxonomy returned by getNonPaymentItemCodeList2: standard nonpayment item codes, classification codes and names, item names, and applicability start/end dates. The catalog assigns KOGL Type 1 and HIRA’s public-data notice permits commercial reuse and transformation; attribution is mandatory. Because catalog metadata also flags third-party rights, this approval excludes provider-submitted data, every provider-price operation, commentary or other free text, catalog prose, reference documents, logos and UI assets, and any field whose HIRA authorship is not established. quote=false: no verbatim prose reuse. storeRaw=true permits exact responses only in owner-private, access-controlled custody for at most 30 days for audit and processing; it does not permit public raw-response redistribution. redistribute=true is limited to attributed normalized factual taxonomy and attributed derivatives within this scope. Applicability dates must not be interpreted for current-status claims until their grammar and sentinel semantics are verified. Collection readiness and publication readiness remain separate and are not approved by this decision.',
  },
  'hira-nonpayment-provider-prices': {
    status: 'blocked',
    licenseType: '공공누리 제1유형; third-party provider-price rights unresolved; redistribution blocked',
    requestSha256: 'c56354b29aebe24883e91f9ece8a73ccd237bc8edb94c2b3d3fa3c1d19d334be',
    decisionSha256: '6cbbac10879b4cd43a88d27fd959faa1a6ab1f92fee7faf07d0861d01877f13a',
    decidedAt: '2026-12-11T08:17:14+09:00',
    permissions: {
      storeRaw: true,
      quote: false,
      summarize: false,
      normalize: false,
      derive: false,
      redistribute: false,
    },
    notes: 'Blocked for the post-February-2016 provider-price operations getNonPaymentItemHospDtlList and getNonPaymentItemHospList2. The catalog labels dataset 15001700 as KOGL Type 1 but also expressly states that third-party rights are included. The portal policy requires valid authorization from the relevant rightsholder for third-party material. No retained evidence establishes that HIRA holds, or that reporting providers granted, transformation and public-redistribution rights for provider-reported provider names, item names, applicability dates, or reported prices/ranges. The operation description saying the service returns information that does not violate copyright is descriptive and is not a rightsholder grant; HIRA’s generic public-data guidance does not cure that source-specific gap. Raw API responses may be stored only in owner-private custody for at most 30 days and may not be published. URLs, contacts, prose/free text, logos/UI assets, patient-level data, and raw-response downloads remain excluded. Collection readiness is separate and remains false; this decision authorizes no credential lookup or API collection. Fresh source-specific authority from HIRA and/or the reporting providers is required before quotation, summarization, normalization, derivation, or redistribution.',
  },
}

function expectedSource(sourceId) {
  const seal = authority[sourceId]
  return {
    sourceId,
    service: 'medical-costs',
    officialDatasetId: '15001700',
    provider: '건강보험심사평가원',
    canonicalDocumentUrl,
    endpoints: operations[sourceId].map(operation => ({
      url: `${base}/${operation}`,
      credentialEnv: 'DATA_GO_KR_SERVICE_KEY',
      maxRequestsPerMinute: 10,
      maxPageSize: 100,
    })),
    collection: {
      pagination: 'page',
      closure: 'total-count',
      retryableStatuses,
    },
    license: {
      type: seal.licenseType,
      termsUrl,
      attribution,
      rawRetentionDays: 30,
      correctionUrl: canonicalDocumentUrl,
    },
    status: seal.status,
    reviewSeal: {
      requestPath: `data/data-atlas/source-reviews/${sourceId}.request.json`,
      requestSha256: seal.requestSha256,
      snapshotSha256,
      decisionSha256: seal.decisionSha256,
      reviewerActor: 'conan-hira-rights-reviewer',
      decidedAt: seal.decidedAt,
      reviewRuleVersion: 'source-review-v1',
      permissions: seal.permissions,
      terms: {
        url: decisionTermsUrl,
        observedAt,
        bodySha256: termsBodySha256,
      },
      attribution,
      notes: seal.notes,
    },
  }
}

test('Task 24 seals taxonomy approved and provider prices blocked as exact authorities', () => {
  const actual = registry.sources.filter(source => sourceIds.includes(source.sourceId))
  assert.deepEqual(actual, sourceIds.map(expectedSource))
  assert.doesNotThrow(() => validateRegistry(registry))
})

test('Task 24 excludes legacy and published aggregate operations', () => {
  const actual = registry.sources.filter(source => sourceIds.includes(source.sourceId))
  assert.deepEqual(actual.map(source => source.endpoints.length), [1, 2])
  const serialized = JSON.stringify(actual)
  for (const excluded of [
    'getNonPaymentItemCodeList"',
    'getNonPaymentItemHospList"',
    'getNonPaymentItemClcdList',
    'getNonPaymentItemSidoCdList',
  ]) assert.doesNotMatch(serialized, new RegExp(excluded))
})

test('Task 24 request projections bind source-specific private snapshots', () => {
  for (const sourceId of sourceIds) {
    const request = JSON.parse(readFileSync(join(root, `data/data-atlas/source-reviews/${sourceId}.request.json`), 'utf8'))
    assert.deepEqual(validateRequest(request), {
      schemaVersion: 'source-review-request-v1',
      sourceId,
      locator: canonicalDocumentUrl,
      snapshotSha256,
      observedAt,
      implementerActor: 'conan-hira-source-preparer',
      reviewRuleVersion: 'source-review-v1',
      status: 'draft',
    })
  }
})

test('Task 24 boundary notes preserve rights and product safety constraints', () => {
  const item = expectedSource('hira-nonpayment-item-codes').reviewSeal
  const prices = expectedSource('hira-nonpayment-provider-prices').reviewSeal
  assert.match(item.notes, /HIRA-authored/)
  assert.match(item.notes, /provider-submitted data/)
  assert.match(item.notes, /Collection readiness and publication readiness remain separate/)
  assert.match(prices.notes, /third-party rights/)
  assert.match(prices.notes, /may not be published/)
  assert.match(prices.notes, /Collection readiness is separate and remains false/)
  assert.equal(prices.permissions.redistribute, false)
})
