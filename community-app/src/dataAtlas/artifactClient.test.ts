import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { loadDataAtlasArtifact, type ArtifactFetch } from './artifactClient'

const service = 'certifications' as const
const generatedAt = '2026-12-05T01:02:03Z'
const sha = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex')
const manifest = (datasetVersion: string, overrides: Record<string, unknown> = {}) => ({
  schemaVersion: 'manifest-v1', service, datasetVersion, generatedAt, sourceObservedAt: null,
  sources: ['synthetic-source'], scopeText: 'Synthetic reader fixture', coverage: [], exclusions: [],
  freshnessPolicy: { staleAfterDays: 30, expireAfterDays: 90 }, releaseState: 'available', freshnessState: 'fresh', recordCount: 0,
  schemaSha256: 'a'.repeat(64), generatorVersion: 'test-1', generatorCommit: 'b'.repeat(64), previousDatasetVersion: null,
  files: [], pages: [], ...overrides,
})
const raw = (value: unknown) => new TextEncoder().encode(`${JSON.stringify(value)}\n`)
const binding = (datasetVersion: string, bytes = raw(manifest(datasetVersion))) => ({
  datasetVersion, manifestUrl: `/data-artifacts/${service}/${datasetVersion}/manifest.json`, manifestSha256: sha(bytes),
})
const pointer = (current = binding('v2'), previous: ReturnType<typeof binding> | null = binding('v1')) => ({ schemaVersion: 'active-pointer-v1', service, generatedAt, current, previous })
const response = (bytes: Uint8Array, init: { status?: number, type?: string, length?: string } = {}) => new Response(
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
  {
    status: init.status ?? 200,
    headers: { 'content-type': init.type ?? 'application/json', ...(init.length ? { 'content-length': init.length } : {}) },
  },
)

function sequence(...items: (Response | Error)[]) {
  const calls: [RequestInfo | URL, RequestInit | undefined][] = []
  const fetcher: ArtifactFetch = vi.fn(async (url, init) => {
    calls.push([url, init])
    const item = items.shift()
    if (!item) throw new Error('unexpected fetch')
    if (item instanceof Error) throw item
    return item
  })
  return { fetcher, calls }
}

describe('artifact reader state machine', () => {
  it('returns verified current on the initial pointer without rereading', async () => {
    const manifestBytes = raw(manifest('v2'))
    const first = pointer(binding('v2', manifestBytes))
    const { fetcher, calls } = sequence(response(raw(first)), response(manifestBytes))
    const result = await loadDataAtlasArtifact(service, { fetcher })
    expect(result).toMatchObject({ status: 'current', datasetVersion: 'v2', manifest: manifest('v2') })
    expect(calls).toEqual([
      [`/data-artifacts/${service}/active.json`, { cache: 'no-cache' }],
      [first.current.manifestUrl, { cache: 'force-cache' }],
    ])
  })

  it('rereads the pointer exactly once with cache bypass and accepts a healed current', async () => {
    const bad = raw(manifest('v2', { service: 'apartments' }))
    const good = raw(manifest('v3'))
    const first = pointer(binding('v2', bad))
    const second = pointer(binding('v3', good), binding('v2', bad))
    const { fetcher, calls } = sequence(response(raw(first)), response(bad), response(raw(second)), response(good))
    expect(await loadDataAtlasArtifact(service, { fetcher })).toMatchObject({ status: 'current', datasetVersion: 'v3' })
    expect(calls.map(([url]) => url)).toEqual([`/data-artifacts/${service}/active.json`, first.current.manifestUrl, `/data-artifacts/${service}/active.json`, second.current.manifestUrl])
    expect(calls[2][1]).toEqual({ cache: 'no-store' })
  })

  it('falls back only to the reread pointer previous binding after reread current fails', async () => {
    const bad = raw(manifest('v2', { datasetVersion: 'wrong' }))
    const stale = raw(manifest('v1'))
    const changed = raw(manifest('v0'))
    const first = pointer(binding('v2', bad), binding('v0', changed))
    const second = pointer(binding('v2', bad), binding('v1', stale))
    const { fetcher, calls } = sequence(response(raw(first)), response(bad), response(raw(second)), response(bad), response(stale))
    expect(await loadDataAtlasArtifact(service, { fetcher })).toMatchObject({ status: 'fallback', datasetVersion: 'v1', stale: true })
    expect(calls.at(-1)?.[0]).toBe(second.previous?.manifestUrl)
    expect(calls.some(([url]) => url === first.previous?.manifestUrl)).toBe(false)
  })

  it('returns stable unavailable/corrupt states without leaking raw exceptions', async () => {
    const goodPointer = pointer()
    const network = sequence(new Error('PRIVATE network detail'), new Error('PRIVATE second detail'))
    expect(await loadDataAtlasArtifact(service, { fetcher: network.fetcher })).toEqual({ status: 'unavailable', service })
    const corrupt = sequence(response(raw(goodPointer)), response(raw(manifest('wrong'))), response(raw(goodPointer)), response(raw(manifest('wrong'))), response(raw(manifest('wrong'))))
    expect(await loadDataAtlasArtifact(service, { fetcher: corrupt.fetcher })).toEqual({ status: 'corrupt', service })
  })

  it('fails unknown pointer and manifest majors closed but permits a verified previous fallback', async () => {
    const previousBytes = raw(manifest('v1'))
    const valid = pointer(binding('v2'), binding('v1', previousBytes))
    const unknownPointer = raw({ ...valid, schemaVersion: 'active-pointer-v2' })
    const fromUnknownPointer = sequence(response(unknownPointer), response(raw(valid)), response(raw({ ...manifest('v2'), schemaVersion: 'manifest-v2' })), response(previousBytes))
    expect(await loadDataAtlasArtifact(service, { fetcher: fromUnknownPointer.fetcher })).toMatchObject({ status: 'fallback', datasetVersion: 'v1' })
    const unknownManifest = raw({ ...manifest('v2'), schemaVersion: 'manifest-v2' })
    const p = pointer(binding('v2', unknownManifest), binding('v1', previousBytes))
    const fromUnknownManifest = sequence(response(raw(p)), response(unknownManifest), response(raw(p)), response(unknownManifest), response(previousBytes))
    expect(await loadDataAtlasArtifact(service, { fetcher: fromUnknownManifest.fetcher })).toMatchObject({ status: 'fallback', datasetVersion: 'v1' })
  })

  it.each([
    ['pointer URL', (p: ReturnType<typeof pointer>) => { p.current.manifestUrl = '/data-artifacts/apartments/v2/manifest.json' }],
    ['pointer version', (p: ReturnType<typeof pointer>) => { p.current.datasetVersion = 'other' }],
    ['pointer digest', (p: ReturnType<typeof pointer>) => { p.current.manifestSha256 = 'c'.repeat(64) }],
    ['service cross-binding', (p: ReturnType<typeof pointer>) => { p.service = 'apartments' as typeof service }],
  ])('rejects %s mismatch and does not partially use it', async (_name, mutate) => {
    const p = pointer(); mutate(p)
    const { fetcher } = sequence(response(raw(p)), response(raw(p)))
    expect(await loadDataAtlasArtifact(service, { fetcher })).toEqual({ status: 'corrupt', service })
  })

  it('rejects status, content type, oversized declared/actual bodies, malformed and duplicate-key JSON', async () => {
    const valid = pointer()
    const cases = [
      response(raw(valid), { status: 500 }),
      response(raw(valid), { type: 'text/html' }),
      response(raw(valid), { length: '9999999' }),
      response(new Uint8Array(65_537).fill(32)),
      response(new TextEncoder().encode('{')),
      response(new TextEncoder().encode('{"schemaVersion":"active-pointer-v1","schemaVersion":"active-pointer-v2"}')),
    ]
    for (const bad of cases) {
      const { fetcher } = sequence(bad.clone(), bad.clone())
      expect(await loadDataAtlasArtifact(service, { fetcher })).toEqual({ status: 'corrupt', service })
    }
  })

  it('verifies manifest raw bytes before parsing and enforces manifest response limits', async () => {
    const bytes = raw(manifest('v2'))
    const p = pointer(binding('v2', bytes))
    const changedBytes = raw(manifest('v2', { scopeText: 'changed after digest' }))
    const { fetcher } = sequence(response(raw(p)), response(changedBytes), response(raw(p)), response(changedBytes), response(changedBytes))
    expect(await loadDataAtlasArtifact(service, { fetcher })).toEqual({ status: 'corrupt', service })
  })
})
