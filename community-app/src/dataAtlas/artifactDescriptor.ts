import type { ArtifactDigest, ArtifactFetch } from './artifactClient'
import type { Manifest } from './contracts'

const decoder = new TextDecoder('utf-8', { fatal: true })

export class ArtifactDescriptorFailure extends Error {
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
      if (!closed) throw new ArtifactDescriptorFailure('corrupt')
      let next = index
      while (/\s/.test(text[next] ?? '')) next++
      const frame = stack.at(-1)
      if (text[next] === ':' && frame?.type === 'object') {
        let key: string
        try { key = JSON.parse(text.slice(start, index)) as string } catch { throw new ArtifactDescriptorFailure('corrupt') }
        if (frame.keys.has(key)) throw new ArtifactDescriptorFailure('corrupt')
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

export function parseArtifactJson(bytes: Uint8Array): unknown {
  let text: string
  try { text = decoder.decode(bytes) } catch { throw new ArtifactDescriptorFailure('corrupt') }
  duplicateKeyPreflight(text)
  try { return JSON.parse(text) as unknown } catch { throw new ArtifactDescriptorFailure('corrupt') }
}

export async function readArtifactDescriptor(
  fetcher: ArtifactFetch,
  digest: ArtifactDigest,
  base: string,
  descriptor: Manifest['files'][number],
  limit: number,
  signal: AbortSignal,
): Promise<Uint8Array> {
  if (signal.aborted) throw new ArtifactDescriptorFailure('aborted')
  let response: Response
  try { response = await fetcher(`${base}/${descriptor.path}`, { cache: 'force-cache', signal }) }
  catch { throw new ArtifactDescriptorFailure(signal.aborted ? 'aborted' : 'unavailable') }
  const reject = async (): Promise<never> => {
    try { await response.body?.cancel() } catch { /* retain primary failure */ }
    throw new ArtifactDescriptorFailure(signal.aborted ? 'aborted' : 'corrupt')
  }
  if (signal.aborted) return await reject()
  if (!response.ok || response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') return await reject()
  const declared = response.headers.get('content-length')
  const contentEncoding = response.headers.get('content-encoding')?.trim().toLowerCase()
  const browserDecoded = contentEncoding !== undefined && contentEncoding !== '' && contentEncoding !== 'identity'
  if (descriptor.byteCount > limit || (declared !== null && (!/^\d+$/.test(declared) || BigInt(declared) > BigInt(limit) || (!browserDecoded && Number(declared) !== descriptor.byteCount)))) return await reject()
  if (!response.body) throw new ArtifactDescriptorFailure('corrupt')
  const reader = response.body.getReader()
  let cancellation: Promise<void> | null = null
  const cancelReader = () => cancellation ??= reader.cancel().catch(() => undefined)
  const abortRead = () => { void cancelReader() }
  signal.addEventListener('abort', abortRead, { once: true })
  const chunks: Uint8Array[] = []
  let length = 0
  let failed = true
  try {
    while (true) {
      if (signal.aborted) throw new ArtifactDescriptorFailure('aborted')
      const part = await reader.read()
      if (signal.aborted) throw new ArtifactDescriptorFailure('aborted')
      if (part.done) break
      length += part.value.byteLength
      if (length > descriptor.byteCount || length > limit) throw new ArtifactDescriptorFailure('corrupt')
      chunks.push(part.value)
    }
    if (length !== descriptor.byteCount) throw new ArtifactDescriptorFailure('corrupt')
    failed = false
  } catch (error) {
    if (error instanceof ArtifactDescriptorFailure) throw error
    throw new ArtifactDescriptorFailure(signal.aborted ? 'aborted' : 'unavailable')
  } finally {
    signal.removeEventListener('abort', abortRead)
    if (failed) await cancelReader()
    try { reader.releaseLock() } catch { /* retain primary failure */ }
  }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  let actual: string
  try { actual = await digest(bytes) } catch { throw new ArtifactDescriptorFailure(signal.aborted ? 'aborted' : 'corrupt') }
  if (signal.aborted) throw new ArtifactDescriptorFailure('aborted')
  if (actual !== descriptor.sha256) throw new ArtifactDescriptorFailure('corrupt')
  return bytes
}
