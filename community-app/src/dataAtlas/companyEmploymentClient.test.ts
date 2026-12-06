import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import type { ArtifactFetch } from './artifactClient'
import { companyEmploymentSchema } from './contracts'
import { createCompanyEmploymentClient, type CompanyEmploymentResult } from './companyEmploymentClient'

const id = 'KR-CRN-1101111111111'
const version = '2026.12.05'
const digest = async (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const bytes = (value: unknown) => new TextEncoder().encode(`${JSON.stringify(value)}\n`)
const response = (body: Uint8Array, overrides: { status?: number; length?: string; type?: string } = {}) => new Response(body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer, { status: overrides.status ?? 200, headers: { 'content-type': overrides.type ?? 'application/json', 'content-length': overrides.length ?? String(body.byteLength) } })
const value = companyEmploymentSchema.parse({
  schemaVersion: 'company-employment-v1', id, recordState: 'in_scope', sourceRefs: ['dart'], sourceObservedAt: '2026-03-31T00:00:00Z',
  sourcePayloadSha256: '1'.repeat(64), projectionSha256: '2'.repeat(64), licenseRefs: [], companyId: id,
  reportId: '20260331000001', reportType: '사업보고서', reportPeriodStart: '2025-01-01', reportPeriodEnd: '2025-12-31', correctedReportId: null,
  employees: [{ businessSegment: '전체', gender: '남', employmentType: '정규직',
    employeeCount: { status: 'reported_value', value: 1234, unit: '명', sourceRefs: ['dart'] },
    averageTenureYears: { status: 'reported_value', value: 4.125, unit: '년', sourceRefs: ['dart'] },
    annualPayroll: { status: 'reported_value', value: 100, unit: '원', sourceRefs: ['dart'] },
    averageAnnualPay: { status: 'reported_value', value: 65000000, unit: '원', sourceRefs: ['dart'] } }], unsupportedFields: ['executive-pay'],
})

async function fixture(record: unknown = value, manifestOverrides: Record<string, unknown> = {}) {
  const shard = bytes({ schemaVersion: 'shard-v1', service: 'company-employment', datasetVersion: version, shard: 'kr-crn', records: [record] })
  const index = bytes({ schemaVersion: 'search-index-v1', service: 'company-employment', datasetVersion: version, records: [{ id, shard: 'shards/kr-crn.json', label: '가 기업', searchTokens: [] }] })
  const files = [
    { path: 'search-index.json', sha256: await digest(index), byteCount: index.byteLength, recordCount: 1, schemaVersion: 'search-index-v1' },
    { path: 'shards/kr-crn.json', sha256: await digest(shard), byteCount: shard.byteLength, recordCount: 1, schemaVersion: 'shard-v1' },
  ]
  const manifest = { service: 'company-employment', datasetVersion: version, releaseState: 'available', freshnessState: 'fresh', sourceObservedAt: '2026-03-31T00:00:00Z', files, ...manifestOverrides }
  const fetcher = vi.fn<ArtifactFetch>(async url => String(url).endsWith('search-index.json') ? response(index) : response(shard))
  return { manifest, fetcher, index, shard }
}

function loader(result: object) { return vi.fn(async () => result as never) }

describe('company employment client', () => {
  it('verifies the production-shaped index and shard before returning current data', async () => {
    const f = await fixture()
    const client = createCompanyEmploymentClient({ fetcher: f.fetcher, digest, loadArtifact: loader({ status: 'current', service: 'company-employment', datasetVersion: version, manifest: f.manifest, stale: false }) })
    await expect(client.load(id, new AbortController().signal)).resolves.toEqual<CompanyEmploymentResult>({ status: 'ready', record: value, datasetVersion: version, freshnessState: 'fresh', sourceObservedAt: '2026-03-31T00:00:00Z', artifactFallback: false })
    expect(f.fetcher.mock.calls.map(call => call[1])).toEqual([{ cache: 'force-cache', signal: expect.any(AbortSignal) }, { cache: 'force-cache', signal: expect.any(AbortSignal) }])
  })

  it('keeps fallback independent from manifest freshness and returns no-match as out of scope', async () => {
    const f = await fixture(undefined, { freshnessState: 'stale' })
    const emptyIndex = bytes({ schemaVersion: 'search-index-v1', service: 'company-employment', datasetVersion: version, records: [] })
    f.manifest.files[0] = { ...f.manifest.files[0], sha256: await digest(emptyIndex), byteCount: emptyIndex.byteLength, recordCount: 0 }
    f.fetcher.mockImplementation(async () => response(emptyIndex))
    const client = createCompanyEmploymentClient({ fetcher: f.fetcher, digest, loadArtifact: loader({ status: 'fallback', service: 'company-employment', datasetVersion: version, manifest: f.manifest, stale: true }) })
    await expect(client.load(id, new AbortController().signal)).resolves.toEqual({ status: 'out_of_scope', datasetVersion: version, freshnessState: 'stale', sourceObservedAt: '2026-03-31T00:00:00Z', artifactFallback: true })
    expect(f.fetcher).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['missing descriptor', async () => { const f = await fixture(); f.manifest.files = f.manifest.files.slice(1); return f }],
    ['hash mismatch', async () => { const f = await fixture(); f.manifest.files[0].sha256 = 'f'.repeat(64); return f }],
    ['generic-only record', async () => fixture({ id })],
    ['service mismatch', async () => fixture(value, { service: 'certifications' })],
  ])('fails %s closed as corrupt', async (_name, make) => {
    const f = await make()
    const client = createCompanyEmploymentClient({ fetcher: f.fetcher, digest, loadArtifact: loader({ status: 'current', service: 'company-employment', datasetVersion: version, manifest: f.manifest, stale: false }) })
    await expect(client.load(id, new AbortController().signal)).resolves.toEqual({ status: 'corrupt' })
  })

  it('rejects exact framing failures and duplicate-key JSON', async () => {
    const f = await fixture()
    const duplicate = new TextEncoder().encode('{"schemaVersion":"search-index-v1","schemaVersion":"search-index-v1"}')
    f.manifest.files[0] = { ...f.manifest.files[0], byteCount: duplicate.byteLength, sha256: await digest(duplicate) }
    f.fetcher.mockResolvedValue(response(duplicate, { length: String(duplicate.byteLength + 1) }))
    const client = createCompanyEmploymentClient({ fetcher: f.fetcher, digest, loadArtifact: loader({ status: 'current', service: 'company-employment', datasetVersion: version, manifest: f.manifest, stale: false }) })
    await expect(client.load(id, new AbortController().signal)).resolves.toEqual({ status: 'corrupt' })
  })

  it('returns aborted and never starts a static artifact fetch after cancellation', async () => {
    const f = await fixture()
    const controller = new AbortController(); controller.abort()
    const client = createCompanyEmploymentClient({ fetcher: f.fetcher, digest, loadArtifact: loader({ status: 'current', service: 'company-employment', datasetVersion: version, manifest: f.manifest, stale: false }) })
    await expect(client.load(id, controller.signal)).resolves.toEqual({ status: 'aborted' })
    expect(f.fetcher).not.toHaveBeenCalled()
  })
})
