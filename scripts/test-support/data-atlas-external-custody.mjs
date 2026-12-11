import { chmod, cp, mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const authorityRoots = profileRoot => [
  path.join(profileRoot, 'reviews/data-atlas-opendart'),
  path.join(profileRoot, 'reviews/data-atlas-hrdkorea'),
  path.join(profileRoot, 'data/data-atlas-kapt-review'),
  path.join(profileRoot, 'data/data-atlas-bizinfo-review'),
  path.join(profileRoot, 'data/data-atlas-hira-review'),
]

// Test support copies the retained, byte-pinned external evidence into isolated
// temporary custody. Production still verifies it through the real environment
// and tracked-registry path; this helper cannot mint or alter authority.
export async function withTemporaryExternalSourceCustody(run) {
  const profileRoot = process.env.HERMES_HOME
  if (!profileRoot || !path.isAbsolute(profileRoot)) throw new Error('real external source custody is unavailable')
  const temporaryParent = await mkdtemp(path.join(os.tmpdir(), 'data-atlas-external-custody-'))
  await chmod(temporaryParent, 0o700)
  const roots = []
  const priorSingle = process.env.DATA_ATLAS_REVIEW_ROOT
  const priorMany = process.env.DATA_ATLAS_REVIEW_ROOTS_JSON
  try {
    for (const [index, source] of authorityRoots(profileRoot).entries()) {
      const target = path.join(temporaryParent, `authority-${index}`)
      await cp(source, target, { recursive: true, force: false, errorOnExist: true, preserveTimestamps: true })
      roots.push(target)
    }
    delete process.env.DATA_ATLAS_REVIEW_ROOT
    process.env.DATA_ATLAS_REVIEW_ROOTS_JSON = JSON.stringify(roots)
    return await run()
  } finally {
    if (priorSingle === undefined) delete process.env.DATA_ATLAS_REVIEW_ROOT
    else process.env.DATA_ATLAS_REVIEW_ROOT = priorSingle
    if (priorMany === undefined) delete process.env.DATA_ATLAS_REVIEW_ROOTS_JSON
    else process.env.DATA_ATLAS_REVIEW_ROOTS_JSON = priorMany
    await rm(temporaryParent, { recursive: true, force: true })
  }
}
