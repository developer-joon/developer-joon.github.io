import { sitePayloadSnapshotForProvenance } from './verify-data-atlas-performance.mjs'

// Compare payload trees only. Release authority and provenance are derived by the gate.
export async function bindReproducibleSite(builtRoot, selectedRoot) {
  const [built, selected] = await Promise.all([
    sitePayloadSnapshotForProvenance(builtRoot),
    sitePayloadSnapshotForProvenance(selectedRoot),
  ])
  if (built.siteSha256 !== selected.siteSha256 || built.fileCount !== selected.fileCount || built.directoryCount !== selected.directoryCount) throw new Error('reproducible build and selected site payload mismatch')
  return { payloadSha256: selected.siteSha256, payloadFileCount: selected.fileCount, payloadDirectoryCount: selected.directoryCount }
}
