import test from 'node:test'
import assert from 'node:assert/strict'
import { manifestSchema } from '../community-app/src/dataAtlas/contracts.ts'
import { buildCertificationManifest, deriveCertificationFreshness } from './finalize-certification-data-atlas-candidate.mjs'
import { PRODUCTION_SOURCES } from './certification-verification-projection.mjs'

test('production finalizer builds a manifest accepted by the shared contract', () => {
  const manifest = buildCertificationManifest({
    version: '2026-12-07',
    validated: {
      production: true,
      page: { generatedAt: '2026-12-07T00:00:00Z', synthetic: false, generatorCommit: 'a'.repeat(64), pages: [] },
      records: [{sourceObservedAt:'2026-11-07T00:00:00Z'}],
      calendar: {sourceObservedAt:'2026-12-01T00:00:00Z'},
      bytes: new Map([['schemas/certification-staged-metadata-v1.schema.json', Buffer.from('{}')]]),
    },
    sources: PRODUCTION_SOURCES,
    manifestFiles: [],
    previous: null,
  })
  assert.deepEqual(manifest.exclusions, ['fees', 'item schedules', 'statistics'])
  assert.equal(manifestSchema.safeParse(manifest).success, true)
  assert.equal(manifestSchema.safeParse({...manifest, exclusions: [...manifest.exclusions].reverse()}).success, false)
})

test('production freshness uses exact 30 and 90 day boundaries', () => {
  const generatedAt='2026-12-07T00:00:00.000000001Z'
  for(const [observed,state] of [['2026-11-07T00:00:00.000000001Z','fresh'],['2026-11-07T00:00:00Z','stale'],['2026-09-08T00:00:00.000000001Z','stale'],['2026-09-08T00:00:00Z','expired']]) assert.equal(deriveCertificationFreshness(generatedAt,[observed]).state,state)
})

test('production freshness uses the earliest metadata or calendar observation and rejects future values', () => {
  const base={production:true,page:{generatedAt:'2026-12-07T00:00:00Z',synthetic:false,generatorCommit:'a'.repeat(64),pages:[]},bytes:new Map([['schemas/certification-staged-metadata-v1.schema.json',Buffer.from('{}')]])}
  for(const [records,calendar,expected] of [[[{sourceObservedAt:'2026-12-01T00:00:00Z'}],{sourceObservedAt:'2026-10-01T00:00:00Z'},'2026-10-01T00:00:00Z'],[[{sourceObservedAt:'2026-09-01T00:00:00Z'},{sourceObservedAt:'2026-12-01T00:00:00Z'}],{sourceObservedAt:'2026-11-01T00:00:00Z'},'2026-09-01T00:00:00Z']]) {
    const manifest=buildCertificationManifest({version:'v',validated:{...base,records,calendar},sources:PRODUCTION_SOURCES,manifestFiles:[],previous:null})
    assert.equal(manifest.sourceObservedAt,expected)
  }
  assert.throws(()=>deriveCertificationFreshness('2026-12-07T00:00:00Z',['2026-12-07T00:00:00.000000001Z']))
})
