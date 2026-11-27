#!/usr/bin/env node

import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import test from 'node:test'
import {
  createSyntheticOperatorBenefitReleaseFixture,
  reconcileDecodedBenefitProjections,
  verifyOperatorBenefitRelease,
  verifyOperatorBenefitReleaseRepository,
} from './verify-operator-benefit-release.mjs'
import {
  decodeBenefitCompanyDetailV3,
  decodeBenefitDirectoryPageV3,
} from '../community-app/src/data/benefitDirectoryRepository.ts'

const repoRoot = new URL('..', import.meta.url).pathname
const privateValue = encoded => Buffer.from(encoded, 'base64').toString('utf8')
const canonical = value => Array.isArray(value)
  ? `[${value.map(canonical).join(',')}]`
  : value && typeof value === 'object'
    ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`
    : JSON.stringify(value)

async function json(path) { return JSON.parse(await readFile(path, 'utf8')) }
async function jsonl(path) { return (await readFile(path, 'utf8')).trimEnd().split('\n').map(JSON.parse) }
async function writeJson(path, value) { await writeFile(path, `${canonical(value)}\n`) }
async function writeJsonl(path, rows) { await writeFile(path, rows.map(row => `${canonical(row)}\n`).join('')) }

async function withFixture(run, options) {
  const fixture = await createSyntheticOperatorBenefitReleaseFixture(repoRoot)
  try {
    await options?.beforePin?.(fixture.paths)
    return await run(fixture)
  } finally {
    await fixture.close()
  }
}

function safeRejection(fn, secret = '') {
  assert.throws(fn, error => {
    assert.match(error.message, /authority|artifact|binding|inventory|schema|database|private|protocol|projection|public/i)
    if (secret) assert.equal(error.message.includes(secret), false)
    return true
  })
}

test('artifact-bound synthetic chain reaches exact receipt, import, DB revision, and real v3 decoders', async () => {
  await withFixture(fixture => {
    const result = verifyOperatorBenefitRelease(fixture.chain)
    assert.deepEqual(result.counts, { candidates: 2, decisions: 2, approved: 1, rejected: 1, publications: 1, sources: 1, revisions: 1 })
    assert.equal(result.browserProjectionDecoder, 'actual-v3-search-and-detail-decoders')
    assert.match(result.candidateInventorySha256, /^[a-f0-9]{64}$/)
    assert.match(result.reviewerReceiptSha256, /^[a-f0-9]{64}$/)
    assert.match(result.importBatchSha256, /^[a-f0-9]{64}$/)
    assert.equal(result.databaseRevisionIds.length, 1)
  })
  const result = await verifyOperatorBenefitReleaseRepository(repoRoot)
  assert.equal(result.counts.publications, 1)
})

test('decoded v3 domain objects are exhaustively reconciled to database authority', async () => {
  await withFixture(async fixture => {
    const projection = await json(fixture.paths.projectionFixture)
    const database = await json(fixture.paths.databaseFixture)
    const decodedSearch = decodeBenefitDirectoryPageV3(projection.search, { pageSize: 20 })
    const decodedDetail = decodeBenefitCompanyDetailV3(projection.detail, projection.detail.company.company_id)
    const rawSnapshot = canonical({ projection, database })

    assert.doesNotThrow(() => reconcileDecodedBenefitProjections(database, decodedSearch, decodedDetail))

    const cases = [
      ['search companyId', (search, _detail) => { search.items[0].companyId = 'kr-brn-9999999999' }],
      ['search displayName', (search, _detail) => { search.items[0].displayName = 'decoded drift' }],
      ['search identityLabel', (search, _detail) => { search.items[0].identityLabel = '법인' }],
      ['search industry', (search, _detail) => { search.items[0].industry = null }],
      ['search sizeLabel', (search, _detail) => { search.items[0].sizeLabel = '중소기업' }],
      ['search region', (search, _detail) => { search.items[0].region = '서울' }],
      ['search summary', (search, _detail) => { search.items[0].summary = null }],
      ['legacy benefitCount', (search, _detail) => { search.items[0].benefitCount = 1 }],
      ['legacy officialCount', (search, _detail) => { search.items[0].officialCount = 1 }],
      ['legacy communityCount', (search, _detail) => { search.items[0].communityCount = 1 }],
      ['legacy categories', (search, _detail) => { search.items[0].categories = ['health'] }],
      ['official-source tier count', (search, _detail) => { search.items[0].officialSourceReviewedCount += 1 }],
      ['operator tier count', (search, _detail) => { search.items[0].operatorReviewedCount += 1 }],
      ['total public benefit count', (search, _detail) => { search.items[0].totalPublicBenefitCount += 1 }],
      ['public benefit categories', (search, _detail) => { search.items[0].publicBenefitCategories = search.items[0].publicBenefitCategories[0] === 'health' ? ['leave'] : ['health'] }],
      ['page total', (search, _detail) => { search.total += 1 }],
      ['page hasMore', (search, _detail) => { search.hasMore = true }],
      ['page nextCursor', (search, _detail) => { search.nextCursor = 'decoded-cursor-drift' }],
      ['detail companyId', (_search, detail) => { detail.company.companyId = 'kr-brn-9999999999' }],
      ['detail displayName', (_search, detail) => { detail.company.displayName = 'decoded drift' }],
      ['detail identityLabel', (_search, detail) => { detail.company.identityLabel = '법인' }],
      ['detail industry', (_search, detail) => { detail.company.industry = null }],
      ['detail sizeLabel', (_search, detail) => { detail.company.sizeLabel = '중소기업' }],
      ['detail region', (_search, detail) => { detail.company.region = '서울' }],
      ['detail summary', (_search, detail) => { detail.company.summary = null }],
      ['legacy publications', (_search, detail) => { detail.publications = [{}] }],
      ['community claims', (_search, detail) => { detail.claims = [{}] }],
      ['operator publication inventory', (_search, detail) => { detail.operatorPublications = [] }],
      ['publicationId', (_search, detail) => { detail.operatorPublications[0].publicationId = '83000000-0000-0000-0000-999999999999' }],
      ['categoryId', (_search, detail) => { detail.operatorPublications[0].categoryId = detail.operatorPublications[0].categoryId === 'health' ? 'leave' : 'health' }],
      ['title', (_search, detail) => { detail.operatorPublications[0].title = 'decoded drift' }],
      ['description', (_search, detail) => { detail.operatorPublications[0].description = 'decoded drift' }],
      ['eligibilityText', (_search, detail) => { detail.operatorPublications[0].eligibilityText = detail.operatorPublications[0].eligibilityText === null ? 'decoded drift' : null }],
      ['conditionText', (_search, detail) => { detail.operatorPublications[0].conditionText = detail.operatorPublications[0].conditionText === null ? 'decoded drift' : null }],
      ['authority', (_search, detail) => { detail.operatorPublications[0].authority = detail.operatorPublications[0].authority === 'operator_reviewed' ? 'official_source_reviewed' : 'operator_reviewed' }],
      ['revision', (_search, detail) => { detail.operatorPublications[0].revision += 1 }],
      ['observedAt', (_search, detail) => { detail.operatorPublications[0].observedAt = '2026-11-24T00:00:00Z' }],
      ['reviewedAt', (_search, detail) => { detail.operatorPublications[0].reviewedAt = '2026-11-24T00:00:00Z' }],
      ['limitationCodes', (_search, detail) => { detail.operatorPublications[0].limitationCodes = detail.operatorPublications[0].limitationCodes[0] === 'historical' ? ['currentness_unknown'] : ['historical'] }],
      ['non-contract currentness', (_search, detail) => { detail.operatorPublications[0].currentness = 'historical' }],
      ['source inventory', (_search, detail) => { detail.operatorPublications[0].sources = [] }],
      ['sourceId', (_search, detail) => { detail.operatorPublications[0].sources[0].sourceId = 'decoded-source-drift' }],
      ['sourceKind', (_search, detail) => { detail.operatorPublications[0].sources[0].sourceKind = detail.operatorPublications[0].sources[0].sourceKind === 'third_party_public' ? 'company_owned' : 'third_party_public' }],
      ['source title', (_search, detail) => { detail.operatorPublications[0].sources[0].title = 'decoded drift' }],
      ['source URL', (_search, detail) => { detail.operatorPublications[0].sources[0].url = 'https://example.com/decoded-drift' }],
      ['source observedAt', (_search, detail) => { detail.operatorPublications[0].sources[0].observedAt = '2026-11-23T00:00:00Z' }],
      ['source checkedAt', (_search, detail) => { detail.operatorPublications[0].sources[0].checkedAt = '2026-11-23T00:00:00Z' }],
    ]
    for (const [label, mutate] of cases) {
      const search = structuredClone(decodedSearch)
      const detail = structuredClone(decodedDetail)
      mutate(search, detail)
      assert.throws(
        () => reconcileDecodedBenefitProjections(database, search, detail),
        /decoded.*binding/i,
        label,
      )
    }
    assert.equal(canonical({ projection, database }), rawSnapshot)
  })
})

test('frozen artifact mutation matrix rejects self-consistent authority rewrites under independent pins', async () => {
  await withFixture(async fixture => {
    const { paths } = fixture
    const rewrites = [
      async () => {
        const rowPath = `${paths.importDir}/operator-publications.jsonl`
        const rows = await jsonl(rowPath); rows[0].description = 'attacker controlled internally consistent description'; await writeJsonl(rowPath, rows)
      },
      async () => {
        const receiptPath = `${paths.reviewDir}/reviewer-receipt.json`
        const receipt = await json(receiptPath); receipt.reviewer_id = 'attacker-reviewer'; await writeJson(receiptPath, receipt)
      },
      async () => {
        const candidatePath = `${paths.candidateDir}/operator-publications.jsonl`
        const rows = await jsonl(candidatePath); rows[0].title = 'attacker controlled candidate'; await writeJsonl(candidatePath, rows)
      },
      async () => {
        const database = await json(paths.databaseFixture)
        database.persisted.publications[0].description = 'attacker database rewrite'
        database.readBack.publications[0].description = 'attacker database rewrite'
        await writeJson(paths.databaseFixture, database)
        const projection = await json(paths.projectionFixture)
        projection.detail.operator_publications[0].description = 'attacker database rewrite'
        await writeJson(paths.projectionFixture, projection)
      },
    ]
    // Rewrite every mutable authority layer before one verification attempt. The
    // verifier's pins are intentionally inaccessible and remain fixed.
    for (const rewrite of rewrites) await rewrite()
    safeRejection(() => verifyOperatorBenefitRelease(fixture.chain))
  })
})

test('coordinated pre-pin rewrite cannot mint synthetic release authority', async () => {
  await assert.rejects(createSyntheticOperatorBenefitReleaseFixture(repoRoot, {
    beforePin: async paths => {
      const projection = await json(paths.projectionFixture)
      projection.search.items[0].display_name = 'coordinated rewritten employer'
      await writeJson(paths.projectionFixture, projection)
    },
  }), /immutable authority pin/i)
})

test('search projection is DB-bound and embedded leaks reject before release', async () => {
  await assert.rejects(createSyntheticOperatorBenefitReleaseFixture(repoRoot, {
    beforePin: async paths => {
      const projection = await json(paths.projectionFixture)
      projection.search.items[0].display_name = 'different employer'
      projection.search.items[0].summary = '검토 메모 /home/private/operator-source.json 포함'
      await writeJson(paths.projectionFixture, projection)
    },
  }), /immutable authority pin/i)
})

test('every public string value is scanned against exact private authority values and structured secrets', async () => {
  const cases = [
    ['title', 'Private retained exact source statement sentinel.'],
    ['description', 'Private retained exact source quote sentinel.'],
    ['eligibility_text', privateValue('L2hvbWUvcHJpdmF0ZS9vcGVyYXRvci1zb3VyY2UuanNvbg==')],
    ['condition_text', privateValue('MTIzLTQ1LTY3ODkw')],
    ['title', 'producer-alpha'],
    ['description', 'reviewer-beta'],
    ['eligibility_text', privateValue('MjAyNjAxMDI=')],
    ['condition_text', privateValue('7ZmN6ri464+Z')],
    ['title', 'https://user:password@example.com/private'],
    ['description', 'https://example.com/path?X-Amz-Signature=private'],
    ['condition_text', `file://${'/home/private/operator'}`],
    ['title', '안내 문구에 /home/private/operator-source.json 가 포함됨'],
    ['description', 'mirror file:///home/private/operator-source.json is forbidden'],
    ['eligibility_text', 'download https://user:password@example.com/private now'],
    ['condition_text', 'source https://example.com/path?X-Amz-Signature=private is temporary'],
    ['title', '60c16a8813dcd68a217218650a238cb1ab6f9098c46432e5be2ef25f7c2d639d'],
  ]
  for (const [field, value] of cases) {
    await withFixture(fixture => safeRejection(() => verifyOperatorBenefitRelease(fixture.chain), value), {
      beforePin: async paths => {
        const projection = await json(paths.projectionFixture)
        projection.detail.operator_publications[0][field] = value
        await writeJson(paths.projectionFixture, projection)
      },
    })
  }
})

test('mixed reviewer inventory rejects missing, extra, and reclassified rejected decisions', async () => {
  const mutations = [
    rows => rows.filter(row => row.decision !== 'rejected'),
    rows => [...rows, { ...rows.find(row => row.decision === 'rejected'), candidate_id: '00000000-0000-5000-8000-999999999999' }],
    rows => rows.map(row => row.decision === 'rejected' ? { ...row, decision: 'approved', reason_codes: [], entailment: true, exact_entity_scope: true, paraphrase_safe: true } : row),
  ]
  for (const mutate of mutations) {
    await withFixture(async fixture => {
      const file = `${fixture.paths.reviewDir}/reviewed-decisions.jsonl`
      await writeJsonl(file, mutate(await jsonl(file)))
      safeRejection(() => verifyOperatorBenefitRelease(fixture.chain))
    })
  }
})

test('database persisted rows are field-for-field import bound and relationally exact', async () => {
  for (const [label, mutate] of [
    ['readback plus projection rewrite', async paths => {
      const database = await json(paths.databaseFixture)
      database.persisted.publications[0].description = 'database drift'
      database.readBack.publications[0].description = 'database drift'
      await writeJson(paths.databaseFixture, database)
      const projection = await json(paths.projectionFixture)
      projection.detail.operator_publications[0].description = 'database drift'
      await writeJson(paths.projectionFixture, projection)
    }],
    ['invalid reviewed item reference', async paths => {
      const database = await json(paths.databaseFixture)
      database.revisions[0].reviewed_item_id = '82000000-0000-0000-0000-999999999999'
      database.persisted.publications[0].reviewed_item_id = database.revisions[0].reviewed_item_id
      await writeJson(paths.databaseFixture, database)
    }],
  ]) {
    await withFixture(fixture => safeRejection(() => verifyOperatorBenefitRelease(fixture.chain)), { beforePin: mutate }).catch(error => {
      error.message = `${label}: ${error.message}`
      throw error
    })
  }
})

test('exact recursive schemas and inventories reject nested extras, orphan decisions, and duplicate approved imports', async () => {
  const mutations = [
    async paths => { const rows = await jsonl(`${paths.importDir}/reviewed-items.jsonl`); rows[0].nested_extra = { private: true }; await writeJsonl(`${paths.importDir}/reviewed-items.jsonl`, rows) },
    async paths => { const rows = await jsonl(`${paths.candidateDir}/operator-publication-sources.jsonl`); rows[0].nested_extra = true; await writeJsonl(`${paths.candidateDir}/operator-publication-sources.jsonl`, rows) },
    async paths => { const rows = await jsonl(`${paths.candidateDir}/source-registry.jsonl`); rows[0].nested_extra = true; await writeJsonl(`${paths.candidateDir}/source-registry.jsonl`, rows) },
    async paths => { const manifest = await json(`${paths.candidateDir}/candidate.json`); manifest.counts.nested_extra = 1; await writeJson(`${paths.candidateDir}/candidate.json`, manifest) },
    async paths => { const rows = await jsonl(`${paths.reviewDir}/reviewed-decisions.jsonl`); rows.push({ ...rows[0], candidate_id: '00000000-0000-5000-8000-999999999999', decision: 'rejected' }); await writeJsonl(`${paths.reviewDir}/reviewed-decisions.jsonl`, rows) },
    async paths => { const rows = await jsonl(`${paths.importDir}/reviewed-items.jsonl`); rows.push({ ...rows[0] }); await writeJsonl(`${paths.importDir}/reviewed-items.jsonl`, rows) },
  ]
  for (const beforePin of mutations) {
    await withFixture(fixture => safeRejection(() => verifyOperatorBenefitRelease(fixture.chain)), { beforePin })
  }
})

test('real v3 decoders remain the final projection boundary', async () => {
  for (const beforePin of [
    async paths => { const value = await json(paths.projectionFixture); value.detail.private_provenance = 'private'; await writeJson(paths.projectionFixture, value) },
    async paths => { const value = await json(paths.projectionFixture); value.detail.operator_publications[0].sources[0].private_key = 'private'; await writeJson(paths.projectionFixture, value) },
    async paths => { const value = await json(paths.projectionFixture); value.detail.operator_publications[0].sources = Array.from({ length: 9 }, (_, index) => ({ ...value.detail.operator_publications[0].sources[0], source_id: `source-${index}` })); await writeJson(paths.projectionFixture, value) },
  ]) await withFixture(fixture => safeRejection(() => verifyOperatorBenefitRelease(fixture.chain)), { beforePin })
})
