import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { validateRegistry, validateRequest } from './data-atlas-source-review.mjs'

const root = resolve(import.meta.dirname, '..')
const registry = JSON.parse(readFileSync(join(root, 'data/data-atlas/sources.json'), 'utf8'))
const retryableStatuses = [429, 500, 502, 503, 504]
const observedAt = '2026-12-09T19:30:00+09:00'
const termsUrl = 'https://data.go.kr/ugs/selectPortalPolicyView.do?polId=POL_00000015'
const termsObservedAt = '2026-12-09T19:32:05+09:00'
const termsBodySha256 = 'd61ab8f6dd2fb45c7503221281afb37adfd7c1775e21f625e980a3082aeabfba'
const decidedAt = '2026-12-09T19:33:23+09:00'

const operations = {
  'kapt-apartment-basic-information-api': [
    'getAphusBassInfoV5',
    'getAphusDtlInfoV5',
  ],
  'kapt-common-management-cost-api': [
    'getHsmpCleaningCostInfoV3',
    'getHsmpClothingCostInfoV3',
    'getHsmpConsignManageFeeInfoV3',
    'getHsmpDisasterPreventionCostInfoV3',
    'getHsmpDisinfectionCostInfoV3',
    'getHsmpEduTraingCostInfoV3',
    'getHsmpElevatorMntncCostInfoV3',
    'getHsmpEtcCostInfoV3',
    'getHsmpFacilityMntncCostInfoV3',
    'getHsmpGuardCostInfoV3',
    'getHsmpHomeNetworkMntncCostInfoV3',
    'getHsmpLaborCostInfoV3',
    'getHsmpOfcrkCostInfoV3',
    'getHsmpRepairsCostInfoV3',
    'getHsmpSafetyCheckUpCostInfoV3',
    'getHsmpTaxdueInfoV3',
    'getHsmpVhcleMntncCostInfoV3',
  ],
  'kapt-individual-usage-cost-api': [
    'getHsmpBuildingInsuranceFeeInfoV2',
    'getHsmpDomesticWasteFeeInfoV2',
    'getHsmpElectionOrpnsInfoV2',
    'getHsmpElectricityCostInfoV2',
    'getHsmpGasRentalFeeInfoV2',
    'getHsmpHeatCostInfoV2',
    'getHsmpHotWaterCostInfoV2',
    'getHsmpMovingInRepresentationMtgInfoV2',
    'getHsmpWaterCostInfoV2',
    'getHsmpWaterPurifierTankFeeInfoV3',
  ],
  'kapt-long-term-repair-reserve-api': [
    'getHsmpAccumulationTariffInfoV3',
    'getHsmpMonthFeeInfoV3',
    'getHsmpMonthRetalFeeInfoV3',
    'getHsmpReserveBalanceInfoV3',
  ],
}

const metadata = {
  'kapt-apartment-basic-information-api': {
    dataset: '15058453',
    base: 'https://apis.data.go.kr/1613000/AptBasisInfoServiceV5',
    title: '국토교통부_공동주택 기본 정보제공 서비스',
    snapshotSha256: '3c26bca0ab3d76ddf523d36edde4ac3ee56e67eb86b6f4010299677a3dd990c8',
  },
  'kapt-common-management-cost-api': {
    dataset: '15057937',
    base: 'https://apis.data.go.kr/1613000/AptCmnuseManageCostServiceV3',
    title: '국토교통부_공동주택관리비(공용관리비)정보제공서비스',
    snapshotSha256: 'ea08ef86ba00aeb8148ebda62f769cd8453ba5f6bf7f581fdd28b3cdac8e7a4b',
  },
  'kapt-individual-usage-cost-api': {
    dataset: '15059469',
    base: 'https://apis.data.go.kr/1613000/AptIndvdlzManageCostServiceV3',
    title: '국토교통부_공동주택관리비(개별사용료)정보제공서비스',
    snapshotSha256: '0905bdd4e52313f3327a681838710a912fcdc6a47197fdac831704497839ae89',
  },
  'kapt-long-term-repair-reserve-api': {
    dataset: '15059160',
    base: 'https://apis.data.go.kr/1613000/AptRepairsCostServiceV3',
    title: '국토교통부_공동주택관리비(장기수선충당금)정보서비스',
    snapshotSha256: 'd44db17ab3e5469564bd39271deada729133bfa177246160b92152ee941c13d4',
  },
}

const authorityPins = {
  'kapt-apartment-basic-information-api': {
    requestSha256: '501cb800d05b1725dd9b64f960bc8afb2bf28e81b28b18a638ee81b54a84ff42',
    decisionSha256: 'd5e9f48fb21861a176e189230277a99a23edda58f88ecb3cdb3d2b66671df8a5',
  },
  'kapt-common-management-cost-api': {
    requestSha256: '7f3412c213802661309bc85a4dddda9a8aac28339fc231d028cc3bca75a8f92f',
    decisionSha256: '068883f2b16f1565d64dcc91b0a9ca2e4bf0ea6d2592669d800988a1522db0a5',
  },
  'kapt-individual-usage-cost-api': {
    requestSha256: '9ade2373436eab419f3d7c7b666a705e3762f6eb8d42edba59271332a73657c9',
    decisionSha256: '93bf0463db9a3189da7103d261cb667d0f77b095817b9f4839989569e0ea3011',
  },
  'kapt-long-term-repair-reserve-api': {
    requestSha256: '80eb58e6f450947bcf2ccac3e64b7b58ce7f3a90b9693d8f44519312654133cc',
    decisionSha256: '9fe218bc5677fdd59d7052edf41fd83f4cb0214415cf46231765070d39860f9d',
  },
}

function expectedSource(sourceId) {
  const { dataset, base, title } = metadata[sourceId]
  const canonicalDocumentUrl = `https://www.data.go.kr/data/${dataset}/openapi.do`
  return {
    sourceId,
    service: 'apartments',
    officialDatasetId: dataset,
    provider: '국토교통부',
    canonicalDocumentUrl,
    endpoints: operations[sourceId].map(operation => ({
      url: `${base}/${operation}`,
      credentialEnv: 'DATA_GO_KR_SERVICE_KEY',
      maxRequestsPerMinute: 10,
      maxPageSize: 1,
    })),
    collection: { pagination: 'none', closure: 'single-response', retryableStatuses },
    license: {
      type: '공공데이터포털 이용정책; bounded normalized redistribution approved',
      termsUrl,
      attribution: `출처: 국토교통부, 「${title}」, 공공데이터포털 (${canonicalDocumentUrl})`,
      rawRetentionDays: 30,
      correctionUrl: canonicalDocumentUrl,
    },
  }
}

const sourceIds = Object.keys(metadata).sort()

test('K-apt Task 18 registers four independently approved sources with exact authority pins', () => {
  const actual = registry.sources.filter(source => source.sourceId.startsWith('kapt-'))
  assert.deepEqual(actual.map(({ status, reviewSeal, ...source }) => source), sourceIds.map(expectedSource))
  for (const source of actual) {
    const pin = authorityPins[source.sourceId]
    assert.equal(source.status, 'approved')
    assert.equal(source.reviewSeal.requestPath, `data/data-atlas/source-reviews/${source.sourceId}.request.json`)
    assert.equal(source.reviewSeal.requestSha256, pin.requestSha256)
    assert.equal(source.reviewSeal.snapshotSha256, metadata[source.sourceId].snapshotSha256)
    assert.equal(source.reviewSeal.decisionSha256, pin.decisionSha256)
    assert.equal(source.reviewSeal.reviewerActor, 'conan-kapt-rights-reviewer')
    assert.equal(source.reviewSeal.decidedAt, decidedAt)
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
      url: termsUrl,
      observedAt: termsObservedAt,
      bodySha256: termsBodySha256,
    })
    assert.equal(source.reviewSeal.attribution, source.license.attribution)
    assert.match(source.reviewSeal.notes, /collection readiness remains false/)
    assert.match(source.reviewSeal.notes, /Preserve 0, missing, withheld, and invalid as distinct states/)
  }
  assert.equal(actual.find(source => source.sourceId === 'kapt-common-management-cost-api').endpoints.length, 17)
  assert.doesNotThrow(() => validateRegistry(registry))
})

test('K-apt Task 18 request projections are CLI-shaped draft pins for source-specific snapshots', () => {
  for (const sourceId of sourceIds) {
    const request = JSON.parse(readFileSync(join(root, `data/data-atlas/source-reviews/${sourceId}.request.json`), 'utf8'))
    assert.deepEqual(validateRequest(request), {
      schemaVersion: 'source-review-request-v1',
      sourceId,
      locator: metadata[sourceId].canonicalDocumentUrl ?? `https://www.data.go.kr/data/${metadata[sourceId].dataset}/openapi.do`,
      snapshotSha256: metadata[sourceId].snapshotSha256,
      observedAt,
      implementerActor: 'conan-kapt-source-preparer',
      reviewRuleVersion: 'source-review-v1',
      status: 'draft',
    })
  }
})

test('endpoint inventory cap is bounded at 32 in runtime and checked schema', () => {
  const base = expectedSource('kapt-common-management-cost-api')
  const withCount = count => ({
    schemaVersion: 'source-registry-v1',
    sources: [{
      ...base,
      status: 'research',
      reviewSeal: null,
      endpoints: Array.from({ length: count }, (_, index) => ({
        ...base.endpoints[0],
        url: `${metadata[base.sourceId].base}/operation-${String(index).padStart(2, '0')}`,
      })),
    }],
  })
  assert.doesNotThrow(() => validateRegistry(withCount(32)))
  assert.throws(() => validateRegistry(withCount(33)), /invalid endpoints/)
  const schema = JSON.parse(readFileSync(join(root, 'data/data-atlas/source-registry.schema.json'), 'utf8'))
  assert.equal(schema.$defs.researchSource.properties.endpoints.maxItems, 32)
  assert.equal(schema.$defs.sealedSource.properties.endpoints.maxItems, 32)
})
