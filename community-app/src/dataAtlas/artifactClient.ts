import { activePointerSchema, manifestSchema, type ActivePointer, type Manifest, type Service } from './contracts'

const POINTER_LIMIT = 64 * 1024
const MANIFEST_LIMIT = 1024 * 1024
const decoder = new TextDecoder('utf-8', { fatal: true })

export type ArtifactFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
export type ArtifactDigest = (bytes: Uint8Array) => Promise<string>
export type ArtifactLoadResult =
  | { status: 'current', service: Service, datasetVersion: string, manifest: Manifest, stale: false }
  | { status: 'fallback', service: Service, datasetVersion: string, manifest: Manifest, stale: true }
  | { status: 'unavailable' | 'corrupt', service: Service }

export interface ArtifactClientOptions {
  fetcher?: ArtifactFetch
  digest?: ArtifactDigest
}

class ReadFailure extends Error {
  constructor(readonly kind: 'unavailable' | 'corrupt') { super(kind) }
}

function duplicateKeyPreflight(text: string): void {
  const stack: ({ type: 'array' } | { type: 'object', keys: Set<string> })[] = []
  let index = 0
  while (index < text.length) {
    const character = text[index]
    if (character === '"') {
      const start = index++
      let escaped = false
      while (index < text.length) {
        const value = text[index++]
        if (escaped) escaped = false
        else if (value === '\\') escaped = true
        else if (value === '"') break
      }
      let next = index
      while (/\s/.test(text[next] ?? '')) next++
      const frame = stack.at(-1)
      if (text[next] === ':' && frame?.type === 'object') {
        let key: string
        try { key = JSON.parse(text.slice(start, index)) as string } catch { throw new ReadFailure('corrupt') }
        if (frame.keys.has(key)) throw new ReadFailure('corrupt')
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

async function readBounded(response: Response, limit: number): Promise<Uint8Array> {
  if (!response.ok) throw new ReadFailure('corrupt')
  const contentType = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase()
  if (contentType !== 'application/json') throw new ReadFailure('corrupt')
  const declared = response.headers.get('content-length')
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > limit)) {
    void response.body?.cancel().catch(() => undefined)
    throw new ReadFailure('corrupt')
  }
  if (!response.body) throw new ReadFailure('corrupt')
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    while (true) {
      const result = await reader.read()
      if (result.done) break
      length += result.value.byteLength
      if (length > limit) {
        void reader.cancel().catch(() => undefined)
        throw new ReadFailure('corrupt')
      }
      chunks.push(result.value)
    }
  } catch (error) {
    if (error instanceof ReadFailure) throw error
    throw new ReadFailure('unavailable')
  }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  return bytes
}

function parseJson(bytes: Uint8Array): unknown {
  let text: string
  try { text = decoder.decode(bytes) } catch { throw new ReadFailure('corrupt') }
  duplicateKeyPreflight(text)
  try { return JSON.parse(text) as unknown } catch { throw new ReadFailure('corrupt') }
}

async function defaultDigest(bytes: Uint8Array): Promise<string> {
  const result = await globalThis.crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)
  return Array.from(new Uint8Array(result), value => value.toString(16).padStart(2, '0')).join('')
}

async function fetchResponse(fetcher: ArtifactFetch, url: string, init: RequestInit): Promise<Response> {
  try { return await fetcher(url, init) } catch { throw new ReadFailure('unavailable') }
}

async function readPointer(service: Service, fetcher: ArtifactFetch, cache: RequestCache): Promise<ActivePointer> {
  const response = await fetchResponse(fetcher, `/data-artifacts/${service}/active.json`, { cache })
  const bytes = await readBounded(response, POINTER_LIMIT)
  const result = activePointerSchema.safeParse(parseJson(bytes))
  if (!result.success || result.data.service !== service) throw new ReadFailure('corrupt')
  return result.data
}

async function readManifest(service: Service, pointer: ActivePointer, binding: ActivePointer['current'], fetcher: ArtifactFetch, hash: ArtifactDigest): Promise<Manifest> {
  const expectedUrl = `/data-artifacts/${service}/${binding.datasetVersion}/manifest.json`
  if (binding.manifestUrl !== expectedUrl || pointer.service !== service) throw new ReadFailure('corrupt')
  const response = await fetchResponse(fetcher, binding.manifestUrl, { cache: 'force-cache' })
  const bytes = await readBounded(response, MANIFEST_LIMIT)
  let actualHash: string
  try { actualHash = await hash(bytes) } catch { throw new ReadFailure('corrupt') }
  if (actualHash !== binding.manifestSha256) throw new ReadFailure('corrupt')
  const result = manifestSchema.safeParse(parseJson(bytes))
  if (!result.success) throw new ReadFailure('corrupt')
  const manifest = result.data
  if (manifest.service !== service || manifest.datasetVersion !== binding.datasetVersion) throw new ReadFailure('corrupt')
  return manifest
}

async function attemptPointer(service: Service, fetcher: ArtifactFetch, cache: RequestCache): Promise<{ pointer?: ActivePointer, failure?: ReadFailure }> {
  try { return { pointer: await readPointer(service, fetcher, cache) } }
  catch (error) { return { failure: error instanceof ReadFailure ? error : new ReadFailure('corrupt') } }
}

async function attemptManifest(service: Service, pointer: ActivePointer, binding: ActivePointer['current'], fetcher: ArtifactFetch, hash: ArtifactDigest): Promise<Manifest | undefined> {
  try { return await readManifest(service, pointer, binding, fetcher, hash) } catch { return undefined }
}

export async function loadDataAtlasArtifact(service: Service, options: ArtifactClientOptions = {}): Promise<ArtifactLoadResult> {
  const fetcher = options.fetcher ?? globalThis.fetch.bind(globalThis)
  const hash = options.digest ?? defaultDigest
  const first = await attemptPointer(service, fetcher, 'no-cache')
  if (first.pointer) {
    const current = await attemptManifest(service, first.pointer, first.pointer.current, fetcher, hash)
    if (current) return { status: 'current', service, datasetVersion: current.datasetVersion, manifest: current, stale: false }
  }

  const reread = await attemptPointer(service, fetcher, 'no-store')
  if (!reread.pointer) {
    const unavailable = first.failure?.kind === 'unavailable' && reread.failure?.kind === 'unavailable'
    return { status: unavailable ? 'unavailable' : 'corrupt', service }
  }
  const current = await attemptManifest(service, reread.pointer, reread.pointer.current, fetcher, hash)
  if (current) return { status: 'current', service, datasetVersion: current.datasetVersion, manifest: current, stale: false }
  if (reread.pointer.previous) {
    const previous = await attemptManifest(service, reread.pointer, reread.pointer.previous, fetcher, hash)
    if (previous) return { status: 'fallback', service, datasetVersion: previous.datasetVersion, manifest: previous, stale: true }
  }
  return { status: 'corrupt', service }
}
