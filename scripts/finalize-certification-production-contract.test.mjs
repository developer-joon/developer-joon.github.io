import test from 'node:test'
import assert from 'node:assert/strict'
import { manifestSchema } from '../community-app/src/dataAtlas/contracts.ts'
import { buildCertificationManifest } from './finalize-certification-data-atlas-candidate.mjs'
import { PRODUCTION_SOURCES } from './certification-verification-projection.mjs'

test('production finalizer builds a manifest accepted by the shared contract', () => {
  const manifest = buildCertificationManifest({
    version: '2026-12-07',
    validated: {
      production: true,
      page: { generatedAt: '2026-12-07T00:00:00Z', synthetic: false, generatorCommit: 'a'.repeat(64), pages: [] },
      records: [{}],
      bytes: new Map([['schemas/certification-staged-metadata-v1.schema.json', Buffer.from('{}')]]),
    },
    sources: PRODUCTION_SOURCES,
    manifestFiles: [],
    observed: '2026-01-01T00:00:00Z',
    previous: null,
  })
  assert.deepEqual(manifest.exclusions, ['fees', 'item schedules', 'statistics'])
  assert.equal(manifestSchema.safeParse(manifest).success, true)
  assert.equal(manifestSchema.safeParse({...manifest, exclusions: [...manifest.exclusions].reverse()}).success, false)
})
