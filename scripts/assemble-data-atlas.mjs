#!/usr/bin/env node

import { constants } from 'node:fs'
import { chmod, copyFile, lstat, mkdir, readdir, rename, rm } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'

const CANONICAL_TREES = [
  { source: 'data-root', destination: 'data', required: true },
  { source: 'data-artifacts', destination: 'data-artifacts', required: false },
]

function assertCanonicalRootPath(root) {
  if (!path.isAbsolute(root)) throw new Error('Data Atlas roots must be absolute paths')
  if (root.includes('\0') || root.includes('\\') || path.normalize(root) !== root) {
    throw new Error('Data Atlas roots must be canonical absolute paths without aliases')
  }
}

function entryType(stat) {
  if (stat.isSymbolicLink()) return 'symbolic link'
  if (stat.isFIFO()) return 'FIFO'
  if (stat.isSocket()) return 'socket'
  if (stat.isBlockDevice()) return 'block device'
  if (stat.isCharacterDevice()) return 'character device'
  return 'unknown special entry'
}

async function lstatOrNull(target) {
  try {
    return await lstat(target)
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

async function assertRealDirectoryPath(absolutePath, label) {
  if (!path.isAbsolute(absolutePath)) throw new Error('Data Atlas roots must be absolute paths')
  const parsed = path.parse(absolutePath)
  const relative = absolutePath.slice(parsed.root.length)
  let current = parsed.root
  const rootStat = await lstat(current)
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    throw new Error(`${label} contains a symbolic link or is not a real directory: ${current}`)
  }
  for (const part of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, part)
    const stat = await lstatOrNull(current)
    if (!stat || !stat.isDirectory() || stat.isSymbolicLink()) {
      throw new Error(`${label} contains a symbolic link or is not a real directory: ${current}`)
    }
  }
}

function assertSafeEntryName(name, sourcePath) {
  if (!name || name === '.' || name === '..' || name.includes('/') || name.includes('\\') || name.includes('\0')) {
    throw new Error(`unsafe source relative path below ${sourcePath}: ${JSON.stringify(name)}`)
  }
}

async function inventorySourceTree(sourceRoot, relative = '') {
  const directory = path.join(sourceRoot, relative)
  const entries = await readdir(directory, { withFileTypes: true })
  entries.sort((left, right) => left.name.localeCompare(right.name, 'en'))
  const inventory = []
  for (const entry of entries) {
    assertSafeEntryName(entry.name, sourceRoot)
    const entryRelative = relative ? path.join(relative, entry.name) : entry.name
    const absolute = path.join(sourceRoot, entryRelative)
    const stat = await lstat(absolute)
    if (stat.isSymbolicLink()) throw new Error(`symbolic link source entry is forbidden: ${absolute}`)
    if (stat.isDirectory()) {
      inventory.push({ relative: entryRelative, type: 'directory', mode: stat.mode })
      inventory.push(...await inventorySourceTree(sourceRoot, entryRelative))
    } else if (stat.isFile()) {
      inventory.push({ relative: entryRelative, type: 'file', mode: stat.mode })
    } else {
      throw new Error(`special source entry is forbidden: ${absolute} (${entryType(stat)})`)
    }
  }
  return inventory
}

async function inspectSourceTree(distRoot, descriptor) {
  const sourceRoot = path.join(distRoot, descriptor.source)
  const rootStat = await lstatOrNull(sourceRoot)
  if (!rootStat) {
    if (descriptor.required) throw new Error(`${descriptor.source} is required`)
    return null
  }
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    throw new Error(`${descriptor.source} must be a real directory, not a symbolic link or special entry`)
  }
  const inventory = await inventorySourceTree(sourceRoot)
  if (descriptor.source === 'data-root') {
    const index = inventory.find((entry) => entry.relative === 'index.html')
    if (!index || index.type !== 'file') {
      throw new Error('data-root/index.html is a required regular file')
    }
  }
  return { ...descriptor, sourceRoot, inventory }
}

async function assertCanonicalDestinationsAbsent(siteRoot) {
  for (const { destination } of CANONICAL_TREES) {
    const target = path.join(siteRoot, destination)
    if (await lstatOrNull(target)) {
      throw new Error(`generator ownership collision at canonical destination: ${target}`)
    }
  }
}

async function stageTree(tree, stageRoot) {
  const stagedTree = path.join(stageRoot, tree.destination)
  await mkdir(stagedTree, { mode: 0o755 })
  for (const entry of tree.inventory) {
    const source = path.join(tree.sourceRoot, entry.relative)
    const destination = path.join(stagedTree, entry.relative)
    if (entry.type === 'directory') {
      await mkdir(destination, { mode: 0o755 })
    } else {
      await copyFile(source, destination, constants.COPYFILE_EXCL)
      await chmod(destination, entry.mode & 0o777)
    }
  }
}

async function removeCommunityDuplicate(siteRoot, tree) {
  const communityRoot = path.join(siteRoot, 'community')
  const communityStat = await lstatOrNull(communityRoot)
  if (!communityStat || !communityStat.isDirectory() || communityStat.isSymbolicLink()) {
    throw new Error(`community output must be a real directory: ${communityRoot}`)
  }
  const duplicate = path.join(communityRoot, tree.source)
  const duplicateStat = await lstatOrNull(duplicate)
  if (!duplicateStat) return
  if (!duplicateStat.isDirectory() || duplicateStat.isSymbolicLink()) {
    throw new Error(`unsafe Data Atlas community duplicate: ${duplicate}`)
  }
  await rm(duplicate, { recursive: true })
}

export async function assembleDataAtlas({ distRoot, siteRoot }) {
  assertCanonicalRootPath(distRoot)
  assertCanonicalRootPath(siteRoot)
  await assertRealDirectoryPath(distRoot, 'Data Atlas source root')
  await assertRealDirectoryPath(siteRoot, 'Data Atlas destination root')

  const trees = []
  for (const descriptor of CANONICAL_TREES) {
    const tree = await inspectSourceTree(distRoot, descriptor)
    if (tree) trees.push(tree)
  }
  await assertCanonicalDestinationsAbsent(siteRoot)

  const stageRoot = path.join(siteRoot, `.data-atlas-stage-${process.pid}-${randomUUID()}`)
  await mkdir(stageRoot, { mode: 0o700 })
  try {
    for (const tree of trees) await stageTree(tree, stageRoot)
    for (const tree of trees) {
      await rename(path.join(stageRoot, tree.destination), path.join(siteRoot, tree.destination))
    }
    for (const tree of trees) await removeCommunityDuplicate(siteRoot, tree)
  } finally {
    await rm(stageRoot, { recursive: true, force: true })
  }
}

async function main() {
  const repoRoot = process.cwd()
  await assembleDataAtlas({
    distRoot: path.join(repoRoot, 'community-app/dist'),
    siteRoot: path.join(repoRoot, '_site'),
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    await main()
  } catch (error) {
    console.error(`Data Atlas assembly failed: ${error.message}`)
    process.exitCode = 1
  }
}
