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

function trackedResponse(chunks: (Uint8Array | Error)[], init: { status?: number, type?: string, length?: string, holdOpen?: boolean, cancelError?: boolean } = {}) {
  const cancelled: unknown[] = []
  let index = 0
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const item = chunks[index++]
      if (item instanceof Error) controller.error(item)
      else if (item) controller.enqueue(item)
      else if (!init.holdOpen) controller.close()
    },
    cancel(reason) {
      cancelled.push(reason)
      if (init.cancelError) throw new Error('cleanup failed')
    },
  })
  const result = new Response(body, {
    status: init.status ?? 200,
    headers: { 'content-type': init.type ?? 'application/json', ...(init.length !== undefined ? { 'content-length': init.length } : {}) },
  })
  return { response: result, body, cancelled }
}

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
      () => response(raw(valid), { status: 500 }),
      () => response(raw(valid), { type: 'text/html' }),
      () => response(raw(valid), { length: '9999999' }),
      () => response(new Uint8Array(65_537).fill(32)),
      () => response(new TextEncoder().encode('{')),
      () => response(new TextEncoder().encode('{"schemaVersion":"active-pointer-v1","schemaVersion":"active-pointer-v2"}')),
    ]
    for (const makeBad of cases) {
      const { fetcher } = sequence(makeBad(), makeBad())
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

  it.each([
    ['status', { status: 500 }, [raw(pointer())], true, 'corrupt'],
    ['status with failed cleanup', { status: 500, cancelError: true }, [raw(pointer())], true, 'corrupt'],
    ['content type', { type: 'text/html' }, [raw(pointer())], true, 'corrupt'],
    ['malformed length', { length: '1.0' }, [raw(pointer())], true, 'corrupt'],
    ['declared oversize', { length: '65537' }, [raw(pointer())], true, 'corrupt'],
    ['stream read error', {}, [new Error('network read failed')], false, 'unavailable'],
    ['actual overflow', { holdOpen: true }, [new Uint8Array(65_537)], true, 'corrupt'],
    ['declared too small', { length: '1', holdOpen: true }, [raw(pointer())], true, 'corrupt'],
    ['declared too large / early EOF', { length: '65536' }, [raw(pointer())], false, 'corrupt'],
  ] as const)('cancels rejected %s bodies and releases their reader lock', async (
    _name: string,
    init: { status?: number, type?: string, length?: string, holdOpen?: boolean, cancelError?: boolean },
    chunks: readonly (Uint8Array | Error)[],
    expectsUnderlyingCancel: boolean,
    expectedStatus: 'unavailable' | 'corrupt',
  ) => {
    const first = trackedResponse([...chunks], init)
    const second = trackedResponse([...chunks], init)
    const { fetcher } = sequence(first.response, second.response)
    expect(await loadDataAtlasArtifact(service, { fetcher })).toEqual({ status: expectedStatus, service })
    expect(first.body.locked).toBe(false)
    expect(second.body.locked).toBe(false)
    expect(first.cancelled.length > 0).toBe(expectsUnderlyingCancel)
    expect(second.cancelled.length > 0).toBe(expectsUnderlyingCancel)
  })

  it('requires exact declared framing and releases a successful body reader', async () => {
    const pointerBytes = raw(pointer())
    const manifestBytes = raw(manifest('v2'))
    const pointerResponse = trackedResponse([pointerBytes], { length: String(pointerBytes.byteLength) })
    const manifestResponse = trackedResponse([manifestBytes], { length: String(manifestBytes.byteLength) })
    const { fetcher } = sequence(pointerResponse.response, manifestResponse.response)
    expect(await loadDataAtlasArtifact(service, { fetcher })).toMatchObject({ status: 'current', datasetVersion: 'v2' })
    expect(pointerResponse.body.locked).toBe(false)
    expect(manifestResponse.body.locked).toBe(false)
    expect(pointerResponse.cancelled).toEqual([])
    expect(manifestResponse.cancelled).toEqual([])
  })

  it('classifies all manifest availability failures as unavailable with or without previous', async () => {
    for (const previous of [null, binding('v1')]) {
      const p = pointer(binding('v2'), previous)
      const items: (Response | Error)[] = [response(raw(p)), new Error('cached manifest unavailable'), response(raw(p)), new Error('current unavailable')]
      if (previous) items.push(new Error('previous unavailable'))
      const { fetcher } = sequence(...items)
      expect(await loadDataAtlasArtifact(service, { fetcher })).toEqual({ status: 'unavailable', service })
    }
  })

  it('keeps observed corruption authoritative across later availability failures', async () => {
    const corruptPointer = raw({ ...pointer(), schemaVersion: 'active-pointer-v2' })
    const p = pointer()
    const afterCorruptPointer = sequence(response(corruptPointer), response(raw(p)), new Error('current unavailable'), new Error('previous unavailable'))
    expect(await loadDataAtlasArtifact(service, { fetcher: afterCorruptPointer.fetcher })).toEqual({ status: 'corrupt', service })

    const corruptManifest = raw(manifest('v2', { service: 'apartments' }))
    const first = pointer(binding('v2', corruptManifest))
    const mixed = sequence(response(raw(first)), response(corruptManifest), response(raw(p)), new Error('current unavailable'), new Error('previous unavailable'))
    expect(await loadDataAtlasArtifact(service, { fetcher: mixed.fetcher })).toEqual({ status: 'corrupt', service })
  })
})
