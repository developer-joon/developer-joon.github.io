import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { loadDataAtlasArtifact, type ArtifactFetch } from './artifactClient'
import { activePointerSchema, companyEmploymentSchema, manifestSchema, type Manifest } from './contracts'
import { createCompanyEmploymentClient, readEmploymentDescriptor, type CompanyEmploymentClientOptions, type CompanyEmploymentResult } from './companyEmploymentClient'

const id = 'KR-CRN-1101111111111'
const secondId = 'KR-CRN-2202222222222'
const version = '2026.12.05'
const BOUNDED_LIMIT = 8
const digest = async (value: Uint8Array) => createHash('sha256').update(value).digest('hex')
const bytes = (value: unknown) => new TextEncoder().encode(`${JSON.stringify(value)}\n`)
const response = (body: Uint8Array, overrides: { status?: number; length?: string | null; type?: string } = {}) => new Response(
  body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer,
  { status: overrides.status ?? 200, headers: { 'content-type': overrides.type ?? 'application/json', ...(overrides.length === null ? {} : { 'content-length': overrides.length ?? String(body.byteLength) }) } },
)
const parsedValue = companyEmploymentSchema.parse({
  schemaVersion: 'company-employment-v1', id, recordState: 'in_scope', sourceRefs: ['dart'], sourceObservedAt: '2026-03-31T00:00:00Z',
  sourcePayloadSha256: '1'.repeat(64), projectionSha256: '2'.repeat(64), licenseRefs: [], companyId: id,
  reportId: '20260331000001', reportType: '사업보고서', reportPeriodStart: '2025-01-01', reportPeriodEnd: '2025-12-31', correctedReportId: null,
  employees: [{ businessSegment: '전체', gender: '남', employmentType: '정규직',
    employeeCount: { status: 'reported_value', value: 1234, unit: '명', sourceRefs: ['dart'] },
    averageTenureYears: { status: 'reported_value', value: 4.125, unit: '년', sourceRefs: ['dart'] },
    annualPayroll: { status: 'reported_value', value: 100, unit: '원', sourceRefs: ['dart'] },
    averageAnnualPay: { status: 'reported_value', value: 65000000, unit: '원', sourceRefs: ['dart'] } }], unsupportedFields: ['executive-pay'],
})
if (parsedValue.recordState !== 'in_scope') throw new Error('in-scope fixture required')
const value = { ...parsedValue, recordState: 'in_scope' as const }
const indexRecord = { id, shard: 'shards/kr-crn.json', label: '가 기업', searchTokens: [] }

interface FixtureOptions {
  record?: unknown
  indexRecords?: unknown[]
  shardRecords?: unknown[]
  manifestRecordCount?: number
  indexDescriptorRecordCount?: number
  shardDescriptorRecordCount?: number
  indexBytes?: Uint8Array
  shardBytes?: Uint8Array
  manifestOverrides?: Record<string, unknown>
}

async function fixture(options: FixtureOptions = {}) {
  const shardRecords = options.shardRecords ?? [options.record ?? value]
  const indexRecords = options.indexRecords ?? [indexRecord]
  const shard = options.shardBytes ?? bytes({ schemaVersion: 'shard-v1', service: 'company-employment', datasetVersion: version, shard: 'kr-crn', records: shardRecords })
  const index = options.indexBytes ?? bytes({ schemaVersion: 'search-index-v1', service: 'company-employment', datasetVersion: version, records: indexRecords })
  const files = [
    { path: 'search-index.json', sha256: await digest(index), byteCount: index.byteLength, recordCount: options.indexDescriptorRecordCount ?? indexRecords.length, schemaVersion: 'search-index-v1' },
    { path: 'shards/kr-crn.json', sha256: await digest(shard), byteCount: shard.byteLength, recordCount: options.shardDescriptorRecordCount ?? shardRecords.length, schemaVersion: 'shard-v1' },
  ]
  const manifest = manifestSchema.parse({
    schemaVersion: 'manifest-v1', service: 'company-employment', datasetVersion: version, generatedAt: '2026-12-05T01:02:03Z', sourceObservedAt: '2026-03-31T00:00:00Z',
    sources: ['dart'], scopeText: 'OpenDART employee filings', coverage: [], exclusions: [], freshnessPolicy: { staleAfterDays: 30, expireAfterDays: 90 },
    releaseState: 'available', freshnessState: 'fresh', recordCount: options.manifestRecordCount ?? indexRecords.length, schemaSha256: 'a'.repeat(64),
    generatorVersion: 'test-1', generatorCommit: 'b'.repeat(64), previousDatasetVersion: null, files, pages: [], ...options.manifestOverrides,
  })
  const fetcher = vi.fn<ArtifactFetch>(async url => String(url).endsWith('/search-index.json') ? response(index) : response(shard))
  return { manifest, fetcher, index, shard }
}

function loader(manifest: Manifest, status: 'current' | 'fallback' = 'current'): NonNullable<CompanyEmploymentClientOptions['loadArtifact']> {
  if (status === 'fallback') return async () => ({ status: 'fallback', service: 'company-employment', datasetVersion: version, manifest, stale: true })
  return async () => ({ status: 'current', service: 'company-employment', datasetVersion: version, manifest, stale: false })
}

function trackedResponse(chunks: Uint8Array[], init: { length?: string | null; holdOpen?: boolean } = {}) {
  const cancelled: unknown[] = []
  let offset = 0
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks[offset++]
      if (chunk) controller.enqueue(chunk)
      else if (!init.holdOpen) controller.close()
    },
    cancel(reason) { cancelled.push(reason) },
  })
  return {
    response: new Response(body, { headers: { 'content-type': 'application/json', ...(init.length === null ? {} : { 'content-length': init.length ?? String(chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0)) }) } }),
    body,
    cancelled,
  }
}

const nextTurn = () => new Promise(resolve => setTimeout(resolve, 0))

describe('company employment client', () => {
  it('uses the production pointer/manifest chain and requests only the exact bound index and selected shard URLs', async () => {
    const f = await fixture()
    const manifestBytes = bytes(f.manifest)
    const pointer = activePointerSchema.parse({
      schemaVersion: 'active-pointer-v1', service: 'company-employment', generatedAt: '2026-12-05T01:02:03Z',
      current: { datasetVersion: version, manifestUrl: `/data-artifacts/company-employment/${version}/manifest.json`, manifestSha256: await digest(manifestBytes) }, previous: null,
    })
    const fetcher = vi.fn<ArtifactFetch>(async url => {
      const key = String(url)
      if (key === '/data-artifacts/company-employment/active.json') return response(bytes(pointer))
      if (key === pointer.current.manifestUrl) return response(manifestBytes)
      if (key === `/data-artifacts/company-employment/${version}/search-index.json`) return response(f.index)
      if (key === `/data-artifacts/company-employment/${version}/shards/kr-crn.json`) return response(f.shard)
      throw new Error(`unexpected URL ${key}`)
    })
    const signal = new AbortController().signal
    const client = createCompanyEmploymentClient({ fetcher, digest, loadArtifact: loadDataAtlasArtifact })

    await expect(client.load(id, signal)).resolves.toEqual<CompanyEmploymentResult>({ status: 'ready', record: value, datasetVersion: version, freshnessState: 'fresh', sourceObservedAt: '2026-03-31T00:00:00Z', artifactFallback: false })
    expect(fetcher.mock.calls).toEqual([
      ['/data-artifacts/company-employment/active.json', { cache: 'no-cache', signal }],
      [pointer.current.manifestUrl, { cache: 'force-cache', signal }],
      [`/data-artifacts/company-employment/${version}/search-index.json`, { cache: 'force-cache', signal }],
      [`/data-artifacts/company-employment/${version}/shards/kr-crn.json`, { cache: 'force-cache', signal }],
    ])
  })

  it('keeps fallback independent from manifest freshness and returns a bound no-match as out of scope', async () => {
    const f = await fixture({ indexRecords: [], manifestOverrides: { freshnessState: 'stale' } })
    const client = createCompanyEmploymentClient({ fetcher: f.fetcher, digest, loadArtifact: loader(f.manifest, 'fallback') })
    await expect(client.load(id, new AbortController().signal)).resolves.toEqual({ status: 'out_of_scope', recordState: 'out_of_scope', datasetVersion: version, freshnessState: 'stale', sourceObservedAt: '2026-03-31T00:00:00Z', artifactFallback: true })
    expect(f.fetcher).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['manifest count differs from index', { manifestRecordCount: 2 }],
    ['index descriptor count differs from index', { indexDescriptorRecordCount: 2 }],
    ['shard descriptor count differs from shard', { shardDescriptorRecordCount: 2 }],
  ] as const)('fails schema-valid %s closed before ready or out_of_scope', async (_name, options) => {
    const f = await fixture(options)
    expect(manifestSchema.safeParse(f.manifest).success).toBe(true)
    const client = createCompanyEmploymentClient({ fetcher: f.fetcher, digest, loadArtifact: loader(f.manifest) })
    const result = await client.load(id, new AbortController().signal)
    expect(result).toEqual({ status: 'corrupt' })
    expect(result.status).not.toBe('ready')
    expect(result.status).not.toBe('out_of_scope')
  })

  it('requires the selected shard IDs to equal every index ID assigned to that shard', async () => {
    const mismatchedShard = bytes({ schemaVersion: 'shard-v1', service: 'company-employment', datasetVersion: version, shard: 'kr-crn', records: [value] })
    const rebound = await fixture({ indexRecords: [indexRecord, { ...indexRecord, id: secondId, label: '나 기업' }], shardRecords: [value], shardBytes: mismatchedShard, manifestRecordCount: 2 })
    const client = createCompanyEmploymentClient({ fetcher: rebound.fetcher, digest, loadArtifact: loader(rebound.manifest) })
    await expect(client.load(id, new AbortController().signal)).resolves.toEqual({ status: 'corrupt' })
  })

  it.each(['out_of_scope', 'not_collected', 'not_reported'] as const)('returns explicit honest out_of_scope for schema-valid recordState %s', async recordState => {
    const record = companyEmploymentSchema.parse({ ...value, recordState })
    const f = await fixture({ record })
    const client = createCompanyEmploymentClient({ fetcher: f.fetcher, digest, loadArtifact: loader(f.manifest) })
    await expect(client.load(id, new AbortController().signal)).resolves.toEqual({
      status: 'out_of_scope', recordState, datasetVersion: version, freshnessState: 'fresh', sourceObservedAt: '2026-03-31T00:00:00Z', artifactFallback: false,
    })
  })

  it.each([
    ['missing descriptor', async () => { const f = await fixture(); return { ...f, manifest: manifestSchema.parse({ ...f.manifest, files: f.manifest.files.slice(1) }) } }],
    ['hash mismatch', async () => { const f = await fixture(); return { ...f, manifest: manifestSchema.parse({ ...f.manifest, files: [{ ...f.manifest.files[0], sha256: 'f'.repeat(64) }, f.manifest.files[1]] }) } }],
    ['generic-only record', async () => fixture({ record: { id } })],
    ['service mismatch', async () => fixture({ manifestOverrides: { service: 'certifications' } })],
  ])('fails %s closed as corrupt', async (_name, make) => {
    const f = await make()
    const client = createCompanyEmploymentClient({ fetcher: f.fetcher, digest, loadArtifact: loader(f.manifest) })
    await expect(client.load(id, new AbortController().signal)).resolves.toEqual({ status: 'corrupt' })
  })

  it('reaches duplicate-key preflight with correct framing and digest pins, then returns stable corrupt', async () => {
    const duplicate = new TextEncoder().encode('{"schemaVersion":"search-index-v1","schemaVersion":"search-index-v1"}')
    for (let attempt = 0; attempt < 2; attempt++) {
      const f = await fixture({ indexBytes: duplicate, indexDescriptorRecordCount: 1 })
      const digestSpy = vi.fn(digest)
      f.fetcher.mockResolvedValue(response(duplicate))
      const client = createCompanyEmploymentClient({ fetcher: f.fetcher, digest: digestSpy, loadArtifact: loader(f.manifest) })
      await expect(client.load(id, new AbortController().signal)).resolves.toEqual({ status: 'corrupt' })
      expect(digestSpy).toHaveBeenCalledOnce()
      expect(Array.from(digestSpy.mock.calls[0][0])).toEqual(Array.from(duplicate))
    }
  })

  it.each(['index', 'shard'] as const)('cancels %s declared limit+1 before reading', async stage => {
    const f = await fixture()
    const descriptorIndex = stage === 'index' ? 0 : 1
    const descriptor = { ...f.manifest.files[descriptorIndex], byteCount: BOUNDED_LIMIT + 1 }
    const tracked = trackedResponse([new Uint8Array([123])], { length: String(BOUNDED_LIMIT + 1), holdOpen: true })
    const fetcher = vi.fn<ArtifactFetch>(async () => tracked.response)
    await expect(readEmploymentDescriptor(fetcher, digest, '/bounded', descriptor, BOUNDED_LIMIT, new AbortController().signal)).rejects.toThrow('corrupt')
    expect(tracked.cancelled).toHaveLength(1)
    expect(tracked.body.locked).toBe(false)
  })

  it.each(['index', 'shard'] as const)('cancels %s actual streaming limit+1 without Content-Length', async stage => {
    const f = await fixture()
    const descriptorIndex = stage === 'index' ? 0 : 1
    const payload = new Uint8Array(BOUNDED_LIMIT + 1).fill(32)
    const descriptor = { ...f.manifest.files[descriptorIndex], byteCount: BOUNDED_LIMIT, sha256: await digest(payload.subarray(0, BOUNDED_LIMIT)) }
    const tracked = trackedResponse([payload], { length: null, holdOpen: true })
    const fetcher = vi.fn<ArtifactFetch>(async () => tracked.response)
    await expect(readEmploymentDescriptor(fetcher, digest, '/bounded', descriptor, BOUNDED_LIMIT, new AbortController().signal)).rejects.toThrow('corrupt')
    expect(tracked.cancelled).toHaveLength(1)
    expect(tracked.body.locked).toBe(false)
  })

  it.each(['index', 'shard'] as const)('reads and releases an exact %s bounded-reader limit', async stage => {
    const f = await fixture()
    const descriptorIndex = stage === 'index' ? 0 : 1
    const payload = new Uint8Array(BOUNDED_LIMIT).fill(32)
    const descriptor = { ...f.manifest.files[descriptorIndex], byteCount: BOUNDED_LIMIT, sha256: await digest(payload) }
    const tracked = trackedResponse([payload], { length: String(BOUNDED_LIMIT) })
    const fetcher = vi.fn<ArtifactFetch>(async () => tracked.response)
    await expect(readEmploymentDescriptor(fetcher, digest, '/bounded', descriptor, BOUNDED_LIMIT, new AbortController().signal)).resolves.toEqual(payload)
    expect(tracked.cancelled).toEqual([])
    expect(tracked.body.locked).toBe(false)
  })

  it.each(['pointer', 'index', 'shard'] as const)('actively aborts a pending %s body, stops later fetches, and releases the reader', async stage => {
    const f = await fixture()
    const manifestBytes = bytes(f.manifest)
    const pointer = activePointerSchema.parse({
      schemaVersion: 'active-pointer-v1', service: 'company-employment', generatedAt: '2026-12-05T01:02:03Z',
      current: { datasetVersion: version, manifestUrl: `/data-artifacts/company-employment/${version}/manifest.json`, manifestSha256: await digest(manifestBytes) }, previous: null,
    })
    const held = trackedResponse([], { length: null, holdOpen: true })
    const calls: string[] = []
    const fetcher = vi.fn<ArtifactFetch>(async url => {
      const key = String(url); calls.push(key)
      if (stage === 'pointer' && key.endsWith('/active.json')) return held.response
      if (key.endsWith('/active.json')) return response(bytes(pointer))
      if (key.endsWith('/manifest.json')) return response(manifestBytes)
      if (stage === 'index' && key.endsWith('/search-index.json')) return held.response
      if (key.endsWith('/search-index.json')) return response(f.index)
      if (stage === 'shard' && key.endsWith('/shards/kr-crn.json')) return held.response
      throw new Error(`unexpected URL ${key}`)
    })
    const controller = new AbortController()
    const client = createCompanyEmploymentClient({ fetcher, digest, loadArtifact: loadDataAtlasArtifact })
    const pending = client.load(id, controller.signal)
    await nextTurn()
    controller.abort()
    await expect(pending).resolves.toEqual({ status: 'aborted' })
    expect(held.cancelled).toHaveLength(1)
    expect(held.body.locked).toBe(false)
    const heldIndex = calls.findIndex(url => url.endsWith(stage === 'pointer' ? '/active.json' : stage === 'index' ? '/search-index.json' : '/shards/kr-crn.json'))
    expect(calls).toHaveLength(heldIndex + 1)
  })

  it('returns aborted and never starts a fetch when already cancelled', async () => {
    const f = await fixture()
    const controller = new AbortController(); controller.abort()
    const client = createCompanyEmploymentClient({ fetcher: f.fetcher, digest, loadArtifact: loader(f.manifest) })
    await expect(client.load(id, controller.signal)).resolves.toEqual({ status: 'aborted' })
    expect(f.fetcher).not.toHaveBeenCalled()
  })
})
