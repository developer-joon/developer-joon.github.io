import { loadDataAtlasArtifact, type ArtifactClientOptions, type ArtifactFetch, type ArtifactLoadResult } from './artifactClient'
import { ArtifactDescriptorFailure, parseArtifactJson, readArtifactDescriptor } from './artifactDescriptor'
import { certificationSchema, searchIndexSchema, shardSchema, type Certification, type FreshnessState, type Manifest } from './contracts'

const INDEX_LIMIT = 8 * 1024 * 1024
const SHARD_LIMIT = 32 * 1024 * 1024
export const CERTIFICATION_QUERY_LIMIT = 96
export const CERTIFICATION_RESULT_LIMIT = 24

interface ResultMetadata {
  datasetVersion: string
  freshnessState: FreshnessState
  sourceObservedAt: string | null
  artifactFallback: boolean
}

export type CertificationsResult =
  | ({ status: 'ready'; query: string; records: Certification[]; totalMatches: number; truncated: boolean } & ResultMetadata)
  | ({ status: 'empty'; reason: 'query-required' | 'no-match'; query: string } & ResultMetadata)
  | { status: 'unavailable' | 'corrupt' | 'aborted' }

export interface CertificationsClient {
  search(query: string, signal: AbortSignal): Promise<CertificationsResult>
}

export interface CertificationsClientOptions extends ArtifactClientOptions {
  loadArtifact?: (service: 'certifications', options: ArtifactClientOptions) => Promise<ArtifactLoadResult>
}

async function defaultDigest(bytes: Uint8Array): Promise<string> {
  const value = await globalThis.crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)
  return Array.from(new Uint8Array(value), byte => byte.toString(16).padStart(2, '0')).join('')
}

function descriptor(manifest: Manifest, path: string, schemaVersion: 'search-index-v1' | 'shard-v1'): Manifest['files'][number] {
  const matches = manifest.files.filter(file => file.path === path)
  if (matches.length !== 1 || matches[0].schemaVersion !== schemaVersion) throw new ArtifactDescriptorFailure('corrupt')
  return matches[0]
}

function normalizeQuery(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase('ko-KR').trim().replace(/\s+/g, ' ').slice(0, CERTIFICATION_QUERY_LIMIT)
}

const searchable = (value: string) => value.normalize('NFKC').toLocaleLowerCase('ko-KR')

function assertShardPath(path: string): void {
  if (!/^shards\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.json$/.test(path)) throw new ArtifactDescriptorFailure('corrupt')
}

export function createCertificationsClient(options: CertificationsClientOptions = {}): CertificationsClient {
  const fetcher = options.fetcher ?? globalThis.fetch.bind(globalThis)
  const digest = options.digest ?? defaultDigest
  const loadArtifact = options.loadArtifact ?? loadDataAtlasArtifact

  return {
    async search(rawQuery, signal) {
      if (signal.aborted) return { status: 'aborted' }
      const signalledFetcher: ArtifactFetch = (input, init = {}) => fetcher(input, { ...init, signal })
      try {
        const artifact = await loadArtifact('certifications', { fetcher: signalledFetcher, digest, signal })
        if (signal.aborted) return { status: 'aborted' }
        if (artifact.status !== 'current' && artifact.status !== 'fallback') return { status: artifact.status }
        const { manifest, datasetVersion } = artifact
        if (manifest.service !== 'certifications' || manifest.datasetVersion !== datasetVersion) throw new ArtifactDescriptorFailure('corrupt')
        if (manifest.releaseState !== 'available') return { status: manifest.releaseState === 'unavailable' ? 'unavailable' : 'corrupt' }

        const metadata: ResultMetadata = {
          datasetVersion,
          freshnessState: manifest.freshnessState,
          sourceObservedAt: manifest.sourceObservedAt,
          artifactFallback: artifact.status === 'fallback',
        }
        const base = `/data-artifacts/certifications/${datasetVersion}`
        const indexFile = descriptor(manifest, 'search-index.json', 'search-index-v1')
        const indexParsed = searchIndexSchema.safeParse(parseArtifactJson(await readArtifactDescriptor(fetcher, digest, base, indexFile, INDEX_LIMIT, signal)))
        if (signal.aborted) return { status: 'aborted' }
        if (!indexParsed.success || indexParsed.data.service !== 'certifications' || indexParsed.data.datasetVersion !== datasetVersion || manifest.recordCount !== indexFile.recordCount || indexParsed.data.records.length !== indexFile.recordCount) throw new ArtifactDescriptorFailure('corrupt')

        const query = normalizeQuery(rawQuery)
        if (!query) return { status: 'empty', reason: 'query-required', query, ...metadata }
        const terms = query.split(' ')
        const matching = indexParsed.data.records.filter(item => {
          const fields = [item.id, item.label, ...item.searchTokens].map(searchable)
          return terms.every(term => fields.some(value => value.includes(term)))
        })
        if (matching.length === 0) return { status: 'empty', reason: 'no-match', query, ...metadata }
        const selected = matching.slice(0, CERTIFICATION_RESULT_LIMIT)
        const selectedPaths = [...new Set(selected.map(item => item.shard))].sort()
        selectedPaths.forEach(assertShardPath)

        const shards = new Map<string, ReturnType<typeof shardSchema.parse>>()
        await Promise.all(selectedPaths.map(async path => {
          const file = descriptor(manifest, path, 'shard-v1')
          const parsed = shardSchema.safeParse(parseArtifactJson(await readArtifactDescriptor(fetcher, digest, base, file, SHARD_LIMIT, signal)))
          if (!parsed.success || parsed.data.service !== 'certifications' || parsed.data.datasetVersion !== datasetVersion || parsed.data.shard !== path.slice('shards/'.length, -'.json'.length) || parsed.data.records.length !== file.recordCount) throw new ArtifactDescriptorFailure('corrupt')
          const indexedIds = indexParsed.data.records.filter(item => item.shard === path).map(item => item.id)
          const shardIds = parsed.data.records.map(item => String(item.id))
          if (indexedIds.length !== shardIds.length || indexedIds.some((id, index) => id !== shardIds[index])) throw new ArtifactDescriptorFailure('corrupt')
          shards.set(path, parsed.data)
        }))
        if (signal.aborted) return { status: 'aborted' }

        const records = selected.map(item => {
          const generic = shards.get(item.shard)?.records.find(candidate => candidate.id === item.id)
          if (!generic) throw new ArtifactDescriptorFailure('corrupt')
          const parsed = certificationSchema.safeParse(generic)
          if (!parsed.success || parsed.data.id !== item.id || parsed.data.qualificationId !== item.id) throw new ArtifactDescriptorFailure('corrupt')
          return parsed.data
        })
        return { status: 'ready', query, records, totalMatches: matching.length, truncated: matching.length > records.length, ...metadata }
      } catch (error) {
        if (signal.aborted) return { status: 'aborted' }
        return { status: error instanceof ArtifactDescriptorFailure ? error.status : 'corrupt' }
      }
    },
  }
}

export const certificationsClient = createCertificationsClient()
