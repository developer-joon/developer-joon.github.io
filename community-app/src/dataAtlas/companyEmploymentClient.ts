import { loadDataAtlasArtifact, type ArtifactClientOptions, type ArtifactDigest, type ArtifactFetch, type ArtifactLoadResult } from './artifactClient'
import { companyEmploymentSchema, searchIndexSchema, shardSchema, type CompanyEmployment, type FreshnessState, type Manifest, type RecordState } from './contracts'

const INDEX_LIMIT = 2 * 1024 * 1024
const SHARD_LIMIT = 32 * 1024 * 1024
const decoder = new TextDecoder('utf-8', { fatal: true })

export type CompanyEmploymentResult =
  | { status: 'ready'; record: CompanyEmployment & { recordState: 'in_scope' }; datasetVersion: string; freshnessState: FreshnessState; sourceObservedAt: string | null; artifactFallback: boolean }
  | { status: 'out_of_scope'; recordState: Exclude<RecordState, 'in_scope'>; datasetVersion: string; freshnessState: FreshnessState; sourceObservedAt: string | null; artifactFallback: boolean }
  | { status: 'unavailable' | 'corrupt' | 'aborted' }

export interface CompanyEmploymentClient {
  load(companyId: string, signal: AbortSignal): Promise<CompanyEmploymentResult>
}

export interface CompanyEmploymentClientOptions extends ArtifactClientOptions {
  loadArtifact?: (service: 'company-employment', options: ArtifactClientOptions) => Promise<ArtifactLoadResult>
}

class ClientFailure extends Error {
  constructor(readonly status: 'unavailable' | 'corrupt' | 'aborted') { super(status) }
}

function duplicateKeyPreflight(text: string): void {
  const stack: ({ type: 'array' } | { type: 'object'; keys: Set<string> })[] = []
  let index = 0
  while (index < text.length) {
    const character = text[index]
    if (character === '"') {
      const start = index++
      let escaped = false
      let closed = false
      while (index < text.length) {
        const value = text[index++]
        if (escaped) escaped = false
        else if (value === '\\') escaped = true
        else if (value === '"') { closed = true; break }
      }
      if (!closed) throw new ClientFailure('corrupt')
      let next = index
      while (/\s/.test(text[next] ?? '')) next++
      const frame = stack.at(-1)
      if (text[next] === ':' && frame?.type === 'object') {
        let key: string
        try { key = JSON.parse(text.slice(start, index)) as string } catch { throw new ClientFailure('corrupt') }
        if (frame.keys.has(key)) throw new ClientFailure('corrupt')
        frame.keys.add(key)
      }
      continue
    }
    if (character === '{') stack.push({ type: 'object', keys: new Set() })
    else if (character === '[') stack.push({ type: 'array' })
    else if (character === '}' || character === ']') stack.pop()
    index++
  }
}

function parseJson(bytes: Uint8Array): unknown {
  let text: string
  try { text = decoder.decode(bytes) } catch { throw new ClientFailure('corrupt') }
  duplicateKeyPreflight(text)
  try { return JSON.parse(text) as unknown } catch { throw new ClientFailure('corrupt') }
}

async function defaultDigest(bytes: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)
  return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('')
}

export async function readEmploymentDescriptor(
  fetcher: ArtifactFetch,
  digest: ArtifactDigest,
  base: string,
  descriptor: Manifest['files'][number],
  limit: number,
  signal: AbortSignal,
): Promise<Uint8Array> {
  if (signal.aborted) throw new ClientFailure('aborted')
  let response: Response
  try { response = await fetcher(`${base}/${descriptor.path}`, { cache: 'force-cache', signal }) }
  catch { throw new ClientFailure(signal.aborted ? 'aborted' : 'unavailable') }
  const reject = async (): Promise<never> => {
    try { await response.body?.cancel() } catch { /* retain primary failure */ }
    throw new ClientFailure(signal.aborted ? 'aborted' : 'corrupt')
  }
  if (signal.aborted) return await reject()
  if (!response.ok || response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') return await reject()
  const declared = response.headers.get('content-length')
  if (descriptor.byteCount > limit || (declared !== null && (!/^\d+$/.test(declared) || Number(declared) !== descriptor.byteCount))) return await reject()
  if (!response.body) throw new ClientFailure('corrupt')
  const reader = response.body.getReader()
  const abortRead = () => { void reader.cancel().catch(() => undefined) }
  signal.addEventListener('abort', abortRead, { once: true })
  const chunks: Uint8Array[] = []
  let length = 0
  let failed = true
  try {
    while (true) {
      if (signal.aborted) throw new ClientFailure('aborted')
      const part = await reader.read()
      if (signal.aborted) throw new ClientFailure('aborted')
      if (part.done) break
      length += part.value.byteLength
      if (length > descriptor.byteCount || length > limit) throw new ClientFailure('corrupt')
      chunks.push(part.value)
    }
    if (length !== descriptor.byteCount) throw new ClientFailure('corrupt')
    failed = false
  } catch (error) {
    if (error instanceof ClientFailure) throw error
    throw new ClientFailure(signal.aborted ? 'aborted' : 'unavailable')
  } finally {
    signal.removeEventListener('abort', abortRead)
    if (failed) { try { await reader.cancel() } catch { /* retain primary failure */ } }
    try { reader.releaseLock() } catch { /* retain primary failure */ }
  }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  let actual: string
  try { actual = await digest(bytes) } catch { throw new ClientFailure(signal.aborted ? 'aborted' : 'corrupt') }
  if (signal.aborted) throw new ClientFailure('aborted')
  if (actual !== descriptor.sha256) throw new ClientFailure('corrupt')
  return bytes
}

function exactDescriptor(manifest: Manifest, path: string, schemaVersion: string): Manifest['files'][number] {
  const matches = manifest.files.filter(file => file.path === path)
  if (matches.length !== 1 || matches[0].schemaVersion !== schemaVersion) throw new ClientFailure('corrupt')
  return matches[0]
}

function binarySearch<T>(records: T[], id: string, readId: (record: T) => string): T | undefined {
  let low = 0
  let high = records.length - 1
  while (low <= high) {
    const middle = low + Math.floor((high - low) / 2)
    const candidate = records[middle]
    const candidateId = readId(candidate)
    if (candidateId === id) return candidate
    if (candidateId < id) low = middle + 1
    else high = middle - 1
  }
  return undefined
}

export function createCompanyEmploymentClient(options: CompanyEmploymentClientOptions = {}): CompanyEmploymentClient {
  const fetcher = options.fetcher ?? globalThis.fetch.bind(globalThis)
  const digest = options.digest ?? defaultDigest
  const artifactLoader = options.loadArtifact ?? loadDataAtlasArtifact
  return {
    async load(companyId, signal) {
      if (signal.aborted) return { status: 'aborted' }
      const signalledFetcher: ArtifactFetch = (input, init = {}) => {
        if (signal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'))
        return fetcher(input, { ...init, signal })
      }
      try {
        const artifact = await artifactLoader('company-employment', { fetcher: signalledFetcher, digest, signal })
        if (signal.aborted) return { status: 'aborted' }
        if (artifact.status !== 'current' && artifact.status !== 'fallback') return { status: artifact.status }
        const { manifest, datasetVersion } = artifact
        if (manifest.service !== 'company-employment' || manifest.datasetVersion !== datasetVersion) throw new ClientFailure('corrupt')
        if (manifest.releaseState !== 'available') return { status: manifest.releaseState === 'unavailable' ? 'unavailable' : 'corrupt' }
        const metadata = { datasetVersion, freshnessState: manifest.freshnessState, sourceObservedAt: manifest.sourceObservedAt, artifactFallback: artifact.status === 'fallback' }
        const base = `/data-artifacts/company-employment/${datasetVersion}`
        const indexDescriptor = exactDescriptor(manifest, 'search-index.json', 'search-index-v1')
        const indexResult = searchIndexSchema.safeParse(parseJson(await readEmploymentDescriptor(fetcher, digest, base, indexDescriptor, INDEX_LIMIT, signal)))
        if (signal.aborted) return { status: 'aborted' }
        if (!indexResult.success || indexResult.data.service !== 'company-employment' || indexResult.data.datasetVersion !== datasetVersion || manifest.recordCount !== indexDescriptor.recordCount || indexResult.data.records.length !== indexDescriptor.recordCount) throw new ClientFailure('corrupt')
        const indexed = binarySearch(indexResult.data.records, companyId, record => record.id)
        if (!indexed) return { status: 'out_of_scope', recordState: 'out_of_scope', ...metadata }
        if (!/^shards\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.json$/.test(indexed.shard)) throw new ClientFailure('corrupt')
        const shardDescriptor = exactDescriptor(manifest, indexed.shard, 'shard-v1')
        const shardResult = shardSchema.safeParse(parseJson(await readEmploymentDescriptor(fetcher, digest, base, shardDescriptor, SHARD_LIMIT, signal)))
        if (signal.aborted) return { status: 'aborted' }
        const expectedShard = indexed.shard.slice('shards/'.length, -'.json'.length)
        if (!shardResult.success || shardResult.data.service !== 'company-employment' || shardResult.data.datasetVersion !== datasetVersion || shardResult.data.shard !== expectedShard || shardResult.data.records.length !== shardDescriptor.recordCount) throw new ClientFailure('corrupt')
        const indexedShardIds = indexResult.data.records.filter(record => record.shard === indexed.shard).map(record => record.id)
        const shardIds = shardResult.data.records.map(record => String(record.id))
        if (indexedShardIds.length !== shardIds.length || indexedShardIds.some((recordId, index) => recordId !== shardIds[index])) throw new ClientFailure('corrupt')
        const generic = binarySearch(shardResult.data.records, companyId, record => String(record.id))
        if (!generic) throw new ClientFailure('corrupt')
        const parsed = companyEmploymentSchema.safeParse(generic)
        if (!parsed.success || parsed.data.id !== companyId || parsed.data.companyId !== companyId) throw new ClientFailure('corrupt')
        if (parsed.data.recordState !== 'in_scope') return { status: 'out_of_scope', recordState: parsed.data.recordState, ...metadata }
        return { status: 'ready', record: { ...parsed.data, recordState: 'in_scope' }, ...metadata }
      } catch (error) {
        if (signal.aborted) return { status: 'aborted' }
        return { status: error instanceof ClientFailure ? error.status : 'corrupt' }
      }
    },
  }
}

export const companyEmploymentClient = createCompanyEmploymentClient()
