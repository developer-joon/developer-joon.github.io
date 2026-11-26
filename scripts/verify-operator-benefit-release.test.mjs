#!/usr/bin/env node

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createSyntheticOperatorBenefitReleaseFixture,
  sha256Jsonl,
  verifyOperatorBenefitRelease,
  verifyOperatorBenefitReleaseRepository,
} from './verify-operator-benefit-release.mjs'

const repoRoot = new URL('..', import.meta.url).pathname
const clone = value => structuredClone(value)

async function withFixture(run) {
  const fixture = await createSyntheticOperatorBenefitReleaseFixture(repoRoot)
  try {
    return await run(fixture.chain)
  } finally {
    await fixture.close()
  }
}

test('tracked synthetic producer chain reaches exact receipt, import, DB revision, and real v3 decoders', async () => {
  await withFixture(chain => {
    const result = verifyOperatorBenefitRelease(chain)
    assert.deepEqual(result.counts, { candidates: 1, decisions: 1, approved: 1, publications: 1, sources: 2, revisions: 1 })
    assert.equal(result.browserProjectionDecoder, 'actual-v3-search-and-detail-decoders')
    assert.match(result.candidateInventorySha256, /^[a-f0-9]{64}$/)
    assert.match(result.reviewerReceiptSha256, /^[a-f0-9]{64}$/)
    assert.match(result.importBatchSha256, /^[a-f0-9]{64}$/)
    assert.equal(result.databaseRevisionIds.length, 1)
  })
  const result = await verifyOperatorBenefitReleaseRepository(repoRoot)
  assert.equal(result.counts.publications, 1)
})

test('independent pins reject a self-consistent public import rewrite', async () => {
  await withFixture(chain => {
    const mutation = clone(chain)
    mutation.importBundle.publications[0].description = 'rewritten synthetic public description'
    mutation.importBundle.sha256s.operatorPublications = sha256Jsonl(mutation.importBundle.publications)
    assert.throws(() => verifyOperatorBenefitRelease(mutation), /candidate|receipt|binding|digest|import/i)
  })
})

test('recursive public allowlist rejects retained text, quote, private path, business number, and unexpected keys without echoing values', async () => {
  await withFixture(chain => {
    const privateValues = [
      ['statement', 'retained statement sentinel'],
      ['quote', 'retained quote sentinel'],
      ['private_path', ['/home', 'private', 'candidate'].join('/')],
      ['business_number', ['123', '45', '67890'].join('-')],
      ['reviewer', 'private reviewer sentinel'],
      ['unexpected_nested', 'unexpected sentinel'],
    ]
    for (const [key, value] of privateValues) {
      const mutation = clone(chain)
      mutation.database.readBack.publications[0].sources[0][key] = value
      assert.throws(
        () => verifyOperatorBenefitRelease(mutation),
        error => /public|field|key|private/i.test(error.message) && !error.message.includes(value),
        key,
      )
    }
  })
})

test('real v3 decoders reject unknown keys, source bound plus one, credential URLs, and future timestamps', async () => {
  await withFixture(chain => {
    const mutations = []
    const top = clone(chain); top.projections.detail.private_provenance = 'private'; mutations.push(top)
    const nested = clone(chain); nested.projections.detail.operator_publications[0].sources[0].private_key = 'private'; mutations.push(nested)
    const over = clone(chain)
    over.projections.detail.operator_publications[0].sources = Array.from(
      { length: 9 }, (_, index) => ({ ...over.projections.detail.operator_publications[0].sources[0], source_id: `source-${index}` }),
    )
    mutations.push(over)
    const credential = clone(chain)
    credential.projections.detail.operator_publications[0].sources[0].url = 'https://user:password@example.com/operator'
    mutations.push(credential)
    const future = clone(chain)
    future.projections.detail.operator_publications[0].reviewed_at = '9999-01-01T00:00:00Z'
    mutations.push(future)
    for (const mutation of mutations) assert.throws(() => verifyOperatorBenefitRelease(mutation), /decoder|projection|public|v3/i)
  })
})

test('candidate, receipt, import, and database identities are bound at every hop', async () => {
  await withFixture(chain => {
    const paths = [
      ['receipt', 'candidateInventorySha256'],
      ['importBundle', 'candidateInventorySha256'],
      ['importBundle', 'reviewerReceiptSha256'],
      ['database', 'importBatchSha256'],
      ['database', 'batchId'],
      ['database', 'readBack', 'publications', 0, 'revision'],
    ]
    for (const path of paths) {
      const mutation = clone(chain)
      let target = mutation
      for (const key of path.slice(0, -1)) target = target[key]
      const leaf = path.at(-1)
      target[leaf] = typeof target[leaf] === 'number' ? target[leaf] + 1 : `${target[leaf]}-mutated`
      assert.throws(() => verifyOperatorBenefitRelease(mutation), /binding|digest|revision|batch|receipt|candidate|database/i, path.join('.'))
    }
  })
})
