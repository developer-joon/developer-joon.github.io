#!/usr/bin/env node
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { bindReproducibleSite } from './data-atlas-build-provenance.mjs'

test('provenance binds the selected payload to the reproducible build and manifest', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'atlas-provenance-'))
  const built = path.join(root, 'built'), selected = path.join(root, 'selected')
  try {
    await mkdir(built); await mkdir(selected)
    await writeFile(path.join(built, 'index.html'), 'one')
    await writeFile(path.join(selected, 'index.html'), 'one')
    await writeFile(path.join(selected, '.data-atlas-build-provenance.json'), 'untrusted')
    const result = await bindReproducibleSite(built, selected)
    assert.deepEqual(Object.keys(result).sort(), ['payloadDirectoryCount', 'payloadFileCount', 'payloadSha256'])
    assert.equal(result.payloadFileCount, 1)
    assert.equal(Object.hasOwn(result, 'status'), false)
    assert.equal(Object.hasOwn(result, 'revision'), false)
    await writeFile(path.join(selected, 'index.html'), 'two')
    await assert.rejects(bindReproducibleSite(built, selected), /payload.*mismatch/i)
  } finally { await rm(root, { recursive: true, force: true }) }
})
