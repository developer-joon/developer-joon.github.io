import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { loadDataAtlasArtifact, type ArtifactFetch } from './artifactClient'
import { activePointerSchema, certificationSchema, manifestSchema, type Manifest } from './contracts'
import { CERTIFICATION_QUERY_LIMIT, CERTIFICATION_RESULT_LIMIT, CERTIFICATION_SHARD_CONCURRENCY, createCertificationsClient, type CertificationsClientOptions } from './certificationsClient'

const version = '2026.12.09'
const digest = async (value: Uint8Array) => createHash('sha256').update(value).digest('hex')
const bytes = (value: unknown) => new TextEncoder().encode(`${JSON.stringify(value)}\n`)
const response = (body: Uint8Array, framing: { contentLength?: number; contentEncoding?: string } = {}) => new Response(
  body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer,
  { headers: {
    'content-type': 'application/json',
    'content-length': String(framing.contentLength ?? body.byteLength),
    ...(framing.contentEncoding ? { 'content-encoding': framing.contentEncoding } : {}),
  } },
)

function record(id: string, name = '정보처리기사') {
  return certificationSchema.parse({
    schemaVersion: 'certification-v1', id, recordState: 'in_scope', sourceRefs: ['qnet'], sourceObservedAt: '2026-12-08T00:00:00Z',
    sourcePayloadSha256: '1'.repeat(64), projectionSha256: '2'.repeat(64), licenseRefs: [], qualificationId: id, name, grade: '기사', jobField: '정보기술',
    schedulePartitions: [{ year: 2027, round: 1, stage: 'written', registrationStart: '2027-01-01', registrationEnd: '2027-01-05', examStart: '2027-02-01', examEnd: '2027-02-01', resultDate: '2027-02-20', sourceRefs: ['qnet'], sourceObservedAt: '2026-12-08T00:00:00Z', freshness: { state: 'fresh', staleAfterHours: 48, expireAfterHours: 168 } }],
    statisticsPartitions: [{ year: 2025, round: 1, stage: 'written', examinees: { status: 'reported_value', value: 100, unit: 'people', sourceRefs: ['qnet'] }, passed: { status: 'reported_value', value: 60, unit: 'people', sourceRefs: ['qnet'] }, passRate: { status: 'reported_value', value: 60, unit: 'percent', sourceRefs: ['qnet'] }, sourceRefs: ['qnet'], sourceObservedAt: '2026-12-08T00:00:00Z', freshness: { state: 'stale', staleAfterHours: 9600, expireAfterHours: 19200 } }],
    fees: [], officialUrl: 'https://www.q-net.or.kr/crf005.do',
  })
}

const records = [record('CERT-001'), record('CERT-002', '컴퓨터활용능력')]
const indexRecords = [
  { id: 'CERT-001', shard: 'shards/a.json', label: '정보처리기사', searchTokens: ['기사', '정보기술'] },
  { id: 'CERT-002', shard: 'shards/b.json', label: '컴퓨터활용능력', searchTokens: ['사무'] },
]

async function fixture(overrides: { indexRecords?: unknown[]; shards?: Record<string, unknown[]>; manifest?: Record<string, unknown>; descriptorCounts?: Record<string, number>; indexBytes?: Uint8Array } = {}) {
  const indexed = overrides.indexRecords ?? indexRecords
  const shards = overrides.shards ?? { 'shards/a.json': [records[0]], 'shards/b.json': [records[1]] }
  const index = overrides.indexBytes ?? bytes({ schemaVersion: 'search-index-v1', service: 'certifications', datasetVersion: version, records: indexed })
  const payloads = new Map<string, Uint8Array>([['search-index.json', index]])
  for (const [path, shardRecords] of Object.entries(shards)) payloads.set(path, bytes({ schemaVersion: 'shard-v1', service: 'certifications', datasetVersion: version, shard: path.slice(7, -5), records: shardRecords }))
  const files = await Promise.all([...payloads].map(async ([path, payload]) => ({ path, sha256: await digest(payload), byteCount: payload.byteLength, recordCount: overrides.descriptorCounts?.[path] ?? (path === 'search-index.json' ? indexed.length : (shards[path]?.length ?? 0)), schemaVersion: path === 'search-index.json' ? 'search-index-v1' : 'shard-v1' })))
  files.sort((a, b) => a.path.localeCompare(b.path, 'en'))
  const manifest = manifestSchema.parse({ schemaVersion: 'manifest-v1', service: 'certifications', datasetVersion: version, generatedAt: '2026-12-09T00:00:00Z', sourceObservedAt: '2026-12-08T00:00:00Z', sources: ['qnet'], scopeText: '국가기술자격', coverage: [], exclusions: [], freshnessPolicy: { staleAfterDays: 2, expireAfterDays: 7 }, releaseState: 'available', freshnessState: 'fresh', recordCount: indexed.length, schemaSha256: 'a'.repeat(64), generatorVersion: 'test', generatorCommit: 'b'.repeat(64), previousDatasetVersion: null, files, pages: [], ...overrides.manifest })
  const fetcher = vi.fn<ArtifactFetch>(async url => {
    const path = String(url).split(`/${version}/`)[1]
    const payload = payloads.get(path)
    if (!payload) throw new Error(`unexpected URL ${String(url)}`)
    return response(payload)
  })
  return { manifest, fetcher, payloads }
}

function loader(manifest: Manifest, status: 'current' | 'fallback' = 'current'): NonNullable<CertificationsClientOptions['loadArtifact']> {
  return async () => status === 'fallback'
    ? { status: 'fallback', service: 'certifications', datasetVersion: version, manifest, stale: true }
    : { status: 'current', service: 'certifications', datasetVersion: version, manifest, stale: false }
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0))
const deferred = () => {
  let resolve: () => void = () => undefined
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}
function heldResponse() {
  const cancelled: unknown[] = []
  const body = new ReadableStream<Uint8Array>({ cancel(reason) { cancelled.push(reason) } })
  return { response: new Response(body, { headers: { 'content-type': 'application/json' } }), cancelled, body }
}

describe('certifications artifact client', () => {
  it('uses pointer → manifest → index → selected shards with exact cache and signal options', async () => {
    const f = await fixture()
    const manifestBytes = bytes(f.manifest)
    const pointer = activePointerSchema.parse({ schemaVersion: 'active-pointer-v1', service: 'certifications', generatedAt: '2026-12-09T00:00:00Z', current: { datasetVersion: version, manifestUrl: `/data-artifacts/certifications/${version}/manifest.json`, manifestSha256: await digest(manifestBytes) }, previous: null })
    const fetcher = vi.fn<ArtifactFetch>(async url => {
      const key = String(url)
      if (key.endsWith('/active.json')) return response(bytes(pointer))
      if (key.endsWith('/manifest.json')) return response(manifestBytes)
      const payload = f.payloads.get(key.split(`/${version}/`)[1])
      if (!payload) throw new Error(`unexpected ${key}`)
      return response(payload)
    })
    const signal = new AbortController().signal
    const result = await createCertificationsClient({ acceptSyntheticTestInput: true, fetcher, digest, loadArtifact: loadDataAtlasArtifact }).search('정보', signal)
    expect(result).toMatchObject({ status: 'ready', datasetVersion: version, artifactFallback: false, totalMatches: 1, records: [{ id: 'CERT-001' }] })
    const operationSignal = fetcher.mock.calls[0][1]?.signal
    expect(operationSignal).toBeInstanceOf(AbortSignal)
    expect(operationSignal).not.toBe(signal)
    expect(fetcher.mock.calls).toEqual([
      ['/data-artifacts/certifications/active.json', { cache: 'no-cache', signal: operationSignal }],
      [`/data-artifacts/certifications/${version}/manifest.json`, { cache: 'force-cache', signal: operationSignal }],
      [`/data-artifacts/certifications/${version}/search-index.json`, { cache: 'force-cache', signal: operationSignal }],
      [`/data-artifacts/certifications/${version}/shards/a.json`, { cache: 'force-cache', signal: operationSignal }],
    ])
  })

  it('accepts browser-decoded gzip bodies whose transfer content length is compressed', async () => {
    const f = await fixture()
    const manifestBytes = bytes(f.manifest)
    const pointer = activePointerSchema.parse({ schemaVersion: 'active-pointer-v1', service: 'certifications', generatedAt: '2026-12-09T00:00:00Z', current: { datasetVersion: version, manifestUrl: `/data-artifacts/certifications/${version}/manifest.json`, manifestSha256: await digest(manifestBytes) }, previous: null })
    const encoded = (payload: Uint8Array) => response(payload, { contentEncoding: 'gzip', contentLength: Math.max(1, payload.byteLength - 1) })
    const fetcher = vi.fn<ArtifactFetch>(async url => {
      const key = String(url)
      if (key.endsWith('/active.json')) return encoded(bytes(pointer))
      if (key.endsWith('/manifest.json')) return encoded(manifestBytes)
      const payload = f.payloads.get(key.split(`/${version}/`)[1])
      if (!payload) throw new Error(`unexpected ${key}`)
      return encoded(payload)
    })

    const result = await createCertificationsClient({ acceptSyntheticTestInput: true, fetcher, digest, loadArtifact: loadDataAtlasArtifact }).search('정보', new AbortController().signal)

    expect(result).toMatchObject({ status: 'ready', datasetVersion: version, totalMatches: 1, records: [{ id: 'CERT-001' }] })
  })

  it('normalizes Korean/case deterministically, bounds query/results, and fetches each selected shard once', async () => {
    const many = Array.from({ length: CERTIFICATION_RESULT_LIMIT + 3 }, (_, i) => record(`Q-${String(i).padStart(3, '0')}`, `ＡBC 자격 ${i}`))
    const indexed = many.map((item, i) => ({ id: item.id, shard: i % 2 ? 'shards/b.json' : 'shards/a.json', label: item.name, searchTokens: ['테스트'] }))
    const f = await fixture({ indexRecords: indexed, shards: { 'shards/a.json': many.filter((_, i) => i % 2 === 0), 'shards/b.json': many.filter((_, i) => i % 2 === 1) } })
    const result = await createCertificationsClient({ acceptSyntheticTestInput: true, fetcher: f.fetcher, digest, loadArtifact: loader(f.manifest) }).search(`  ａＢｃ ${'x'.repeat(CERTIFICATION_QUERY_LIMIT + 20)}`, new AbortController().signal)
    expect(result).toMatchObject({ status: 'empty', reason: 'no-match', query: expect.stringMatching(new RegExp(`^abc x{${CERTIFICATION_QUERY_LIMIT - 4}}$`)) })
    expect(f.fetcher).toHaveBeenCalledTimes(1)

    f.fetcher.mockClear()
    const visible = await createCertificationsClient({ acceptSyntheticTestInput: true, fetcher: f.fetcher, digest, loadArtifact: loader(f.manifest) }).search('abc', new AbortController().signal)
    expect(visible).toMatchObject({ status: 'ready', totalMatches: many.length, truncated: true })
    if (visible.status !== 'ready') throw new Error('ready expected')
    expect(visible.records).toHaveLength(CERTIFICATION_RESULT_LIMIT)
    expect(f.fetcher.mock.calls.filter(([url]) => String(url).includes('/shards/'))).toHaveLength(2)
  })

  it('matches every normalized Korean query term across labels and search tokens', async () => {
    const f = await fixture()
    const result = await createCertificationsClient({ acceptSyntheticTestInput: true, fetcher: f.fetcher, digest, loadArtifact: loader(f.manifest) }).search('  정보   기사  ', new AbortController().signal)
    expect(result).toMatchObject({ status: 'ready', query: '정보 기사', totalMatches: 1, records: [{ id: 'CERT-001' }] })
  })

  it('returns query-required/no-match without loading unrelated shards and preserves fallback metadata', async () => {
    const f = await fixture({ manifest: { freshnessState: 'stale' } })
    const client = createCertificationsClient({ acceptSyntheticTestInput: true, fetcher: f.fetcher, digest, loadArtifact: loader(f.manifest, 'fallback') })
    await expect(client.search('', new AbortController().signal)).resolves.toMatchObject({ status: 'empty', reason: 'query-required', artifactFallback: true, freshnessState: 'stale' })
    await expect(client.search('없음', new AbortController().signal)).resolves.toMatchObject({ status: 'empty', reason: 'no-match', artifactFallback: true })
    expect(f.fetcher.mock.calls.every(([url]) => !String(url).includes('/shards/'))).toBe(true)
  })

  it.each([
    ['manifest/index count', { manifest: { recordCount: 3 } }],
    ['index descriptor count', { descriptorCounts: { 'search-index.json': 3 } }],
    ['selected shard descriptor count', { descriptorCounts: { 'shards/a.json': 2 } }],
    ['missing full shard ID', { shards: { 'shards/a.json': [], 'shards/b.json': [records[1]] } }],
    ['extra full shard ID', { indexRecords: [indexRecords[0]], shards: { 'shards/a.json': records, 'shards/b.json': [] } }],
    ['record misbinding', { shards: { 'shards/a.json': [{ ...records[0], qualificationId: 'OTHER' }], 'shards/b.json': [records[1]] } }],
  ])('fails closed for %s', async (_name, options) => {
    const f = await fixture(options)
    await expect(createCertificationsClient({ acceptSyntheticTestInput: true, fetcher: f.fetcher, digest, loadArtifact: loader(f.manifest) }).search('정보', new AbortController().signal)).resolves.toEqual({ status: 'corrupt' })
  })

  it('reaches duplicate-key rejection after digest and byte pins are refreshed', async () => {
    const duplicate = new TextEncoder().encode('{"schemaVersion":"search-index-v1","schemaVersion":"search-index-v1"}\n')
    const f = await fixture({ indexBytes: duplicate, descriptorCounts: { 'search-index.json': 2 } })
    await expect(createCertificationsClient({ acceptSyntheticTestInput: true, fetcher: f.fetcher, digest, loadArtifact: loader(f.manifest) }).search('정보', new AbortController().signal)).resolves.toEqual({ status: 'corrupt' })
  })

  it.each(['unavailable', 'corrupt'] as const)('preserves artifact %s', async status => {
    const client = createCertificationsClient({ acceptSyntheticTestInput: true, loadArtifact: async () => ({ status, service: 'certifications' }) })
    await expect(client.search('정보', new AbortController().signal)).resolves.toEqual({ status })
  })

  it('treats non-available manifest release state honestly', async () => {
    for (const releaseState of ['unavailable', 'corrupt'] as const) {
      const f = await fixture({ manifest: { releaseState } })
      await expect(createCertificationsClient({ acceptSyntheticTestInput: true, fetcher: f.fetcher, digest, loadArtifact: loader(f.manifest) }).search('정보', new AbortController().signal)).resolves.toEqual({ status: releaseState })
    }
  })

  it.each(['pointer', 'manifest', 'index', 'shard'] as const)('actively aborts pending %s reads and starts no later fetch', async stage => {
    const f = await fixture()
    const manifestBytes = bytes(f.manifest)
    const pointer = activePointerSchema.parse({ schemaVersion: 'active-pointer-v1', service: 'certifications', generatedAt: '2026-12-09T00:00:00Z', current: { datasetVersion: version, manifestUrl: `/data-artifacts/certifications/${version}/manifest.json`, manifestSha256: await digest(manifestBytes) }, previous: null })
    const held = heldResponse()
    const calls: string[] = []
    const fetcher = vi.fn<ArtifactFetch>(async url => {
      const key = String(url); calls.push(key)
      if ((stage === 'pointer' && key.endsWith('/active.json')) || (stage === 'manifest' && key.endsWith('/manifest.json')) || (stage === 'index' && key.endsWith('/search-index.json')) || (stage === 'shard' && key.endsWith('/shards/a.json'))) return held.response
      if (key.endsWith('/active.json')) return response(bytes(pointer))
      if (key.endsWith('/manifest.json')) return response(manifestBytes)
      const payload = f.payloads.get(key.split(`/${version}/`)[1])
      if (!payload) throw new Error(`unexpected ${key}`)
      return response(payload)
    })
    const controller = new AbortController()
    const pending = createCertificationsClient({ acceptSyntheticTestInput: true, fetcher, digest, loadArtifact: loadDataAtlasArtifact }).search('정보', controller.signal)
    await tick(); controller.abort()
    await expect(pending).resolves.toEqual({ status: 'aborted' })
    expect(held.cancelled).toHaveLength(1)
    expect(held.body.locked).toBe(false)
    const heldIndex = calls.findIndex(url => url.includes(stage === 'pointer' ? 'active.json' : stage === 'manifest' ? 'manifest.json' : stage === 'index' ? 'search-index.json' : 'shards/a.json'))
    expect(calls).toHaveLength(heldIndex + 1)
  })

  it('bounds 24 unique selected shard fetches and reads independently of the result cap', async () => {
    expect(CERTIFICATION_SHARD_CONCURRENCY).toBe(2)
    const many = Array.from({ length: CERTIFICATION_RESULT_LIMIT }, (_, index) => record(`POOL-${String(index).padStart(2, '0')}`, `병렬 자격 ${index}`))
    const indexed = many.map((item, index) => ({ id: item.id, shard: `shards/${String(index).padStart(2, '0')}.json`, label: item.name, searchTokens: ['병렬'] }))
    const shards = Object.fromEntries(many.map((item, index) => [`shards/${String(index).padStart(2, '0')}.json`, [item]]))
    const f = await fixture({ indexRecords: indexed, shards })
    let active = 0
    let maximumActive = 0
    const fetcher = vi.fn<ArtifactFetch>(async url => {
      const path = String(url).split(`/${version}/`)[1]
      const payload = f.payloads.get(path)
      if (!payload) throw new Error(`unexpected URL ${String(url)}`)
      if (path === 'search-index.json') return response(payload)
      let finished = false
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          active++
          maximumActive = Math.max(maximumActive, active)
          setTimeout(() => {
            if (finished) return
            finished = true
            controller.enqueue(payload)
            controller.close()
            active--
          }, 2)
        },
        cancel() {
          if (!finished) { finished = true; active-- }
        },
      })
      return new Response(body, { headers: { 'content-type': 'application/json', 'content-length': String(payload.byteLength) } })
    })

    const result = await createCertificationsClient({ acceptSyntheticTestInput: true, fetcher, digest, loadArtifact: loader(f.manifest) }).search('병렬', new AbortController().signal)

    expect(result).toMatchObject({ status: 'ready', totalMatches: CERTIFICATION_RESULT_LIMIT })
    expect(maximumActive).toBeLessThanOrEqual(CERTIFICATION_SHARD_CONCURRENCY)
    expect(active).toBe(0)
  })

  it('aborts and drains a held sibling on the first shard failure without scheduling later shards', async () => {
    const many = ['a', 'b', 'c', 'd'].map((name, index) => record(`FAIL-${index}`, `실패 자격 ${index}`))
    const indexed = many.map((item, index) => ({ id: item.id, shard: `shards/${['a', 'b', 'c', 'd'][index]}.json`, label: item.name, searchTokens: ['실패'] }))
    const f = await fixture({ indexRecords: indexed, shards: { 'shards/a.json': [many[0]], 'shards/b.json': [many[1]], 'shards/c.json': [many[2]], 'shards/d.json': [many[3]] } })
    const cancelGate = deferred()
    let cancelCount = 0
    let heldBody: ReadableStream<Uint8Array>
    const shardCalls: string[] = []
    const fetcher = vi.fn<ArtifactFetch>(async url => {
      const path = String(url).split(`/${version}/`)[1]
      if (path === 'search-index.json') return response(f.payloads.get(path)!)
      shardCalls.push(path)
      if (path === 'shards/a.json') {
        heldBody = new ReadableStream<Uint8Array>({ cancel() { cancelCount++; return cancelGate.promise } })
        return new Response(heldBody, { headers: { 'content-type': 'application/json' } })
      }
      if (path === 'shards/b.json') return new Response('{}', { status: 500, headers: { 'content-type': 'application/json' } })
      return response(f.payloads.get(path)!)
    })
    const external = new AbortController()
    let settled = false
    const pending = createCertificationsClient({ acceptSyntheticTestInput: true, fetcher, digest, loadArtifact: loader(f.manifest) }).search('실패', external.signal).finally(() => { settled = true })
    try {
      await tick()
      expect(cancelCount).toBe(1)
      expect(shardCalls).toEqual(['shards/a.json', 'shards/b.json'])
      expect(settled).toBe(false)
      cancelGate.resolve()
      await expect(pending).resolves.toEqual({ status: 'corrupt' })
      expect(heldBody!.locked).toBe(false)
    } finally {
      external.abort()
      cancelGate.resolve()
      await pending
    }
  })

  it('drains every active shard on external abort and schedules no later shard', async () => {
    const many = ['a', 'b', 'c'].map((name, index) => record(`ABORT-${index}`, `취소 자격 ${index}`))
    const indexed = many.map((item, index) => ({ id: item.id, shard: `shards/${['a', 'b', 'c'][index]}.json`, label: item.name, searchTokens: ['취소'] }))
    const f = await fixture({ indexRecords: indexed, shards: { 'shards/a.json': [many[0]], 'shards/b.json': [many[1]], 'shards/c.json': [many[2]] } })
    const gates = [deferred(), deferred()]
    const bodies: ReadableStream<Uint8Array>[] = []
    const shardCalls: string[] = []
    let cancelCount = 0
    const fetcher = vi.fn<ArtifactFetch>(async url => {
      const path = String(url).split(`/${version}/`)[1]
      if (path === 'search-index.json') return response(f.payloads.get(path)!)
      shardCalls.push(path)
      const gate = gates[bodies.length]
      const body = new ReadableStream<Uint8Array>({ cancel() { cancelCount++; return gate.promise } })
      bodies.push(body)
      return new Response(body, { headers: { 'content-type': 'application/json' } })
    })
    const external = new AbortController()
    let settled = false
    const pending = createCertificationsClient({ acceptSyntheticTestInput: true, fetcher, digest, loadArtifact: loader(f.manifest) }).search('취소', external.signal).finally(() => { settled = true })
    await tick()
    expect(shardCalls).toEqual(['shards/a.json', 'shards/b.json'])
    external.abort()
    await tick()
    expect(cancelCount).toBe(2)
    expect(settled).toBe(false)
    gates.forEach(gate => gate.resolve())
    await expect(pending).resolves.toEqual({ status: 'aborted' })
    expect(shardCalls).toEqual(['shards/a.json', 'shards/b.json'])
    expect(bodies.every(body => !body.locked)).toBe(true)
  })

  it('validates full shards but returns multiple selected records in selected index order', async () => {
    const first = record('ORDER-001', '순서 공통 첫째')
    const second = record('ORDER-002', '순서 공통 둘째')
    const unselected = record('ORDER-003', '다른 자격')
    const indexed = [
      { id: first.id, shard: 'shards/a.json', label: first.name, searchTokens: ['공통'] },
      { id: second.id, shard: 'shards/a.json', label: second.name, searchTokens: ['공통'] },
      { id: unselected.id, shard: 'shards/a.json', label: unselected.name, searchTokens: ['다름'] },
    ]
    const f = await fixture({ indexRecords: indexed, shards: { 'shards/a.json': [first, second, unselected] } })

    const result = await createCertificationsClient({ acceptSyntheticTestInput: true, fetcher: f.fetcher, digest, loadArtifact: loader(f.manifest) }).search('공통', new AbortController().signal)

    expect(result).toMatchObject({ status: 'ready', totalMatches: 2 })
    if (result.status !== 'ready') throw new Error('ready expected')
    expect(result.records.map(item => item.id)).toEqual(['ORDER-001', 'ORDER-002'])
    expect(result.records[0]).toEqual(first)
    expect(result.records[1]).toEqual(second)
  })
})

it('loads production records and the general calendar as independent verified members', async () => {
  const id = `hrdkorea-15082998-${'a'.repeat(32)}`
  const staged = { schemaVersion: 'certification-staged-metadata-v1', id, identifierKind: 'derived-source-row-key-v1', name: '정보처리기사', qualificationType: '국가기술자격', seriesName: '정보기술', sourceRefs: ['hrdkorea-ntq-current-items-file'], sourceObservedAt: '2026-12-08T00:00:00Z', coverage: { metadata: 'collected', itemSchedules: 'not_collected', fees: 'not_collected', statistics: 'not_collected' } }
  const calendar = { schemaVersion: 'certification-general-calendar-v1', year: 2026, binding: 'general-not-item-specific', sourceRefs: ['hrdkorea-ntq-general-schedule-2026'], sourceObservedAt: '2026-12-08T00:00:00Z', entries: [] }
  const f = await fixture({ indexRecords: [{ id, shard: 'shards/a.json', label: staged.name, searchTokens: ['정보기술'] }], shards: { 'shards/a.json': [staged] } })
  const calendarBytes = bytes(calendar)
  f.payloads.set('calendar/general-2026.json', calendarBytes)
  f.manifest.files.push({ path: 'calendar/general-2026.json', sha256: await digest(calendarBytes), byteCount: calendarBytes.length, recordCount: 0, schemaVersion: 'certification-general-calendar-v1' }, { path: 'schemas/certification-staged-metadata-v1.schema.json', sha256: 'a'.repeat(64), byteCount: 1, recordCount: 0, schemaVersion: 'json-schema-v1' })
  const result = await createCertificationsClient({ acceptSyntheticTestInput: true, fetcher: f.fetcher, digest, loadArtifact: loader(f.manifest) }).search('정보', new AbortController().signal)
  expect(result).toMatchObject({ status: 'ready', records: [staged], calendar })
  if (result.status === 'ready') expect(result.records[0]).not.toHaveProperty('calendar')
  f.manifest.files.find(file => file.path === 'calendar/general-2026.json')!.recordCount = 1
  expect(await createCertificationsClient({ acceptSyntheticTestInput: true, fetcher: f.fetcher, digest, loadArtifact: loader(f.manifest) }).search('정보', new AbortController().signal)).toEqual({ status: 'corrupt' })
})
