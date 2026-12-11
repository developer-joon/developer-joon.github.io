import { constants, closeSync, fstatSync, lstatSync, openSync, readFileSync } from 'node:fs'
import path from 'node:path'

const MAX_GIT_POINTER = 4 * 1024
const MAX_GIT_HEAD = 4 * 1024
const MAX_GIT_REF = 4 * 1024
const MAX_PACKED_REFS = 4 * 1024 * 1024
const SAFE_COMPONENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const fail = () => { throw new Error('rendering-failed') }

function readRegular(target, cap) {
  const before = lstatSync(target)
  if (before.isSymbolicLink() || !before.isFile() || before.size <= 0 || before.size > cap) fail()
  const fd = openSync(target, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.dev !== before.dev || stat.ino !== before.ino || stat.size !== before.size) fail()
    return readFileSync(fd)
  } finally { closeSync(fd) }
}

function isWithin(root, target) {
  const relative = path.relative(root, target)
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))
}

function assertNoSymlinkDirectory(target) {
  if (!path.isAbsolute(target) || path.normalize(target) !== target) fail()
  const parsed = path.parse(target)
  let current = parsed.root
  for (const component of target.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, component)
    const stat = lstatSync(current)
    if (stat.isSymbolicLink() || !stat.isDirectory()) fail()
  }
}

function readMetadata(root, target, cap, optional = false) {
  if (!isWithin(root, target) || path.normalize(target) !== target) fail()
  const relative = path.relative(root, target)
  let current = root
  for (const component of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, component)
    let stat
    try { stat = lstatSync(current) } catch (error) { if (optional && error.code === 'ENOENT') return null; throw error }
    if (stat.isSymbolicLink()) fail()
    if (current !== target && !stat.isDirectory()) fail()
  }
  let bytes
  try { bytes = readRegular(target, cap) } catch (error) { if (optional && error.code === 'ENOENT') return null; throw error }
  if (bytes.some(byte => byte > 0x7f)) fail()
  return bytes.toString('ascii')
}

function validRefName(ref) {
  if (!ref.startsWith('refs/') || ref.length > 1024 || ref.includes('..') || ref.includes('//')) return false
  const components = ref.split('/')
  return components.length >= 3 && components.every((component, index) => index === 0 ||
    (/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(component) && !component.endsWith('.') && !component.endsWith('.lock')))
}

function parseCommit(text) {
  if (!/^[a-f0-9]{40}\n$/.test(text)) fail()
  return text.slice(0, 40)
}

function packedCommit(commonDirectory, ref) {
  const text = readMetadata(commonDirectory, path.join(commonDirectory, 'packed-refs'), MAX_PACKED_REFS)
  if (!text.endsWith('\n')) fail()
  let found = null, peelableTag = false
  for (const line of text.slice(0, -1).split('\n')) {
    if (line === '' || line.startsWith('#')) {
      peelableTag = false
      continue
    }
    if (/^\^[a-f0-9]{40}$/.test(line)) {
      if (!peelableTag) fail()
      peelableTag = false
      continue
    }
    const match = /^([a-f0-9]{40}) (refs\/[A-Za-z0-9._\/-]+)$/.exec(line)
    if (!match || !validRefName(match[2])) fail()
    peelableTag = match[2].startsWith('refs/tags/')
    if (match[2] === ref) {
      if (found !== null) fail()
      found = match[1]
    }
  }
  if (found === null) fail()
  return found
}

function resolveRepositoryHeadInternal(repository) {
  assertNoSymlinkDirectory(repository)
  const dotGit = path.join(repository, '.git')
  const dotGitStat = lstatSync(dotGit)
  if (dotGitStat.isSymbolicLink()) fail()
  let gitDirectory, commonDirectory
  if (dotGitStat.isDirectory()) {
    gitDirectory = dotGit
    commonDirectory = dotGit
    assertNoSymlinkDirectory(gitDirectory)
  } else if (dotGitStat.isFile()) {
    const pointer = readMetadata(repository, dotGit, MAX_GIT_POINTER)
    const match = /^gitdir: ([^\0\r\n]+)\n$/.exec(pointer)
    if (!match) fail()
    gitDirectory = path.resolve(repository, match[1])
    assertNoSymlinkDirectory(gitDirectory)
    const commonPointer = readMetadata(gitDirectory, path.join(gitDirectory, 'commondir'), MAX_GIT_POINTER)
    if (!/^[^\0\r\n]+\n$/.test(commonPointer)) fail()
    commonDirectory = path.resolve(gitDirectory, commonPointer.slice(0, -1))
    assertNoSymlinkDirectory(commonDirectory)
    const worktrees = path.join(commonDirectory, 'worktrees')
    const relativeWorktree = path.relative(worktrees, gitDirectory)
    if (!SAFE_COMPONENT.test(relativeWorktree) || relativeWorktree.includes(path.sep)) fail()
  } else fail()

  const head = readMetadata(gitDirectory, path.join(gitDirectory, 'HEAD'), MAX_GIT_HEAD)
  if (/^[a-f0-9]{40}\n$/.test(head)) return head.slice(0, 40)
  const symbolic = /^ref: ([^\r\n]+)\n$/.exec(head)
  if (!symbolic || !validRefName(symbolic[1])) fail()
  const ref = symbolic[1]
  if (ref.startsWith('refs/tags/')) fail()
  const loose = []
  for (const base of gitDirectory === commonDirectory ? [gitDirectory] : [gitDirectory, commonDirectory]) {
    const value = readMetadata(base, path.join(base, ...ref.split('/')), MAX_GIT_REF, true)
    if (value !== null) loose.push(parseCommit(value))
  }
  if (loose.length > 1) fail()
  if (loose.length === 1) return loose[0]
  return packedCommit(commonDirectory, ref)
}

export function resolveRepositoryHead(repository) {
  try { return resolveRepositoryHeadInternal(repository) } catch (error) { if (error?.message === 'rendering-failed') throw error; fail() }
}
