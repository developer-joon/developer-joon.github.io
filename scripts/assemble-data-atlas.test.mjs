#!/usr/bin/env node

import assert from 'node:assert/strict'
import { lstat, mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

async function put(root, relativePath, content = '') {
  const target = path.join(root, relativePath)
  await mkdir(path.dirname(target), { recursive: true })
  await writeFile(target, content)
}

async function fixture({ artifacts = true } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'data-atlas-assembler-test-'))
  const distRoot = path.join(root, 'community-app/dist')
  const siteRoot = path.join(root, '_site')
  await mkdir(distRoot, { recursive: true })
  await mkdir(path.join(siteRoot, 'community'), { recursive: true })
  await put(distRoot, 'data-root/index.html', Buffer.from([0, 1, 2, 3, 255]))
  await put(distRoot, 'data-root/nested/record.json', '{"record":true}\n')
  await put(siteRoot, 'community/data-root/index.html', Buffer.from([0, 1, 2, 3, 255]))
  await put(siteRoot, 'community/data-root/nested/record.json', '{"record":true}\n')
  if (artifacts) {
    await put(distRoot, 'data-artifacts/nested/artifact.json', '{"artifact":true}\n')
    await put(siteRoot, 'community/data-artifacts/nested/artifact.json', '{"artifact":true}\n')
  }
  return { root, distRoot, siteRoot }
}

async function loadAssembler() {
  return import('./assemble-data-atlas.mjs')
}

async function assertAbsent(target) {
  await assert.rejects(lstat(target), { code: 'ENOENT' })
}

async function assertNoCanonicalOrStage(siteRoot) {
  await assertAbsent(path.join(siteRoot, 'data'))
  await assertAbsent(path.join(siteRoot, 'data-artifacts'))
  const names = await readdir(siteRoot)
  assert.equal(names.some((name) => name.startsWith('.data-atlas-stage-')), false)
}

test('installs both canonical trees byte-for-byte and removes community duplicates', async () => {
  const { root, distRoot, siteRoot } = await fixture()
  try {
    const { assembleDataAtlas } = await loadAssembler()
    await assembleDataAtlas({ distRoot, siteRoot })
    assert.deepEqual(await readFile(path.join(siteRoot, 'data/index.html')), Buffer.from([0, 1, 2, 3, 255]))
    assert.equal(await readFile(path.join(siteRoot, 'data/nested/record.json'), 'utf8'), '{"record":true}\n')
    assert.equal(await readFile(path.join(siteRoot, 'data-artifacts/nested/artifact.json'), 'utf8'), '{"artifact":true}\n')
    await assertAbsent(path.join(siteRoot, 'community/data-root'))
    await assertAbsent(path.join(siteRoot, 'community/data-artifacts'))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('accepts absent optional artifacts without fabricating a public tree', async () => {
  const { root, distRoot, siteRoot } = await fixture({ artifacts: false })
  try {
    const { assembleDataAtlas } = await loadAssembler()
    await assembleDataAtlas({ distRoot, siteRoot })
    assert.deepEqual(await readFile(path.join(siteRoot, 'data/index.html')), Buffer.from([0, 1, 2, 3, 255]))
    await assertAbsent(path.join(siteRoot, 'data-artifacts'))
    await assertAbsent(path.join(siteRoot, 'community/data-root'))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

for (const collision of ['data', 'data-artifacts']) {
  test(`rejects a pre-existing canonical ${collision} collision before writing`, async () => {
    const { root, distRoot, siteRoot } = await fixture()
    try {
      await put(siteRoot, collision, 'Jekyll output')
      const { assembleDataAtlas } = await loadAssembler()
      await assert.rejects(assembleDataAtlas({ distRoot, siteRoot }), /ownership collision/)
      assert.equal(await readFile(path.join(siteRoot, collision), 'utf8'), 'Jekyll output')
      if (collision !== 'data') await assertAbsent(path.join(siteRoot, 'data'))
      assert.equal((await readdir(siteRoot)).some((name) => name.startsWith('.data-atlas-stage-')), false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
}

test('rejects a missing required data-root index before canonical write', async () => {
  const state = await fixture()
  try {
    await rm(path.join(state.distRoot, 'data-root/index.html'))
    const { assembleDataAtlas } = await loadAssembler()
    await assert.rejects(assembleDataAtlas({ distRoot: state.distRoot, siteRoot: state.siteRoot }), /data-root\/index\.html.*required regular file/)
    await assertNoCanonicalOrStage(state.siteRoot)
  } finally {
    await rm(state.root, { recursive: true, force: true })
  }
})

for (const [label, mutate] of [
  ['source root symlink', async ({ root, distRoot }) => {
    await rm(path.join(distRoot, 'data-root'), { recursive: true })
    await put(root, 'outside-source/index.html', 'outside')
    await symlink(path.join(root, 'outside-source'), path.join(distRoot, 'data-root'))
  }],
  ['source parent symlink', async ({ root }) => {
    await rm(path.join(root, 'community-app'), { recursive: true })
    await put(root, 'outside-community/dist/data-root/index.html', 'outside')
    await symlink(path.join(root, 'outside-community'), path.join(root, 'community-app'))
  }],
  ['nested source symlink', async ({ root, distRoot }) => {
    await put(root, 'outside-file', 'outside')
    await symlink(path.join(root, 'outside-file'), path.join(distRoot, 'data-root/nested-link'))
  }],
  ['destination root symlink', async ({ root, siteRoot }) => {
    await rm(siteRoot, { recursive: true })
    await mkdir(path.join(root, 'outside-site'))
    await symlink(path.join(root, 'outside-site'), siteRoot)
  }],
  ['destination parent symlink', async ({ root }) => {
    await mkdir(path.join(root, 'outside-parent/_site'), { recursive: true })
    await symlink(path.join(root, 'outside-parent'), path.join(root, 'linked-parent'))
    return { siteRoot: path.join(root, 'linked-parent/_site') }
  }],
]) {
  test(`rejects ${label} before canonical write`, async () => {
    const state = await fixture()
    try {
      const override = await mutate(state) ?? {}
      const { assembleDataAtlas } = await loadAssembler()
      await assert.rejects(
        assembleDataAtlas({ distRoot: state.distRoot, siteRoot: override.siteRoot ?? state.siteRoot }),
        /symbolic link|real directory/,
      )
      if (!label.startsWith('destination')) await assertNoCanonicalOrStage(state.siteRoot)
    } finally {
      await rm(state.root, { recursive: true, force: true })
    }
  })
}

test('rejects a special source entry before canonical write', { skip: process.platform === 'win32' }, async () => {
  const state = await fixture()
  try {
    const fifo = path.join(state.distRoot, 'data-root/records.fifo')
    const created = spawnSync('mkfifo', [fifo], { encoding: 'utf8' })
    assert.equal(created.status, 0, created.stderr)
    const { assembleDataAtlas } = await loadAssembler()
    await assert.rejects(assembleDataAtlas({ distRoot: state.distRoot, siteRoot: state.siteRoot }), /special source entry/)
    await assertNoCanonicalOrStage(state.siteRoot)
  } finally {
    await rm(state.root, { recursive: true, force: true })
  }
})

test('rejects non-absolute roots instead of accepting traversal-like caller paths', async () => {
  const { assembleDataAtlas } = await loadAssembler()
  await assert.rejects(assembleDataAtlas({ distRoot: '../dist', siteRoot: '_site' }), /absolute paths/)
})

test('rejects absolute roots containing lexical aliases', async () => {
  const state = await fixture()
  try {
    const { assembleDataAtlas } = await loadAssembler()
    await assert.rejects(
      assembleDataAtlas({ distRoot: `${state.distRoot}/../dist`, siteRoot: state.siteRoot }),
      /canonical absolute paths without aliases/,
    )
    await assertNoCanonicalOrStage(state.siteRoot)
  } finally {
    await rm(state.root, { recursive: true, force: true })
  }
})
