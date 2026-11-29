#!/usr/bin/env node

import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const auditedFields = [
  'date',
  'description',
  'categories',
  'tags',
  'author',
  'last_modified_at',
  'featured_image',
]

function normalizedLines(text) {
  return text.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n').replaceAll('\r', '\n').split('\n')
}

export function parseFrontMatter(text, relativePath = '<input>') {
  const lines = normalizedLines(text)
  if (lines[0] !== '---') {
    throw new Error(`${relativePath} must start with a front matter fence`)
  }
  const closingFence = lines.indexOf('---', 1)
  if (closingFence === -1) {
    throw new Error(`${relativePath} is missing a closed front matter fence`)
  }

  const metadata = Object.create(null)
  for (const line of lines.slice(1, closingFence)) {
    const match = /^([A-Za-z_][A-Za-z0-9_-]*):(?:[ \t]*(.*))?$/.exec(line)
    if (!match) continue
    metadata[match[1]] = match[2] ?? ''
  }
  return metadata
}

function hasExplicitValue(metadata, field) {
  if (!Object.hasOwn(metadata, field)) return false
  const value = metadata[field].trim()
  return value !== ''
    && value !== '[]'
    && value !== '{}'
    && value !== '~'
    && !/^(?:null|["']{2})$/i.test(value)
}

export function summarizePosts(posts) {
  const missingPaths = Object.fromEntries(auditedFields.map(field => [field, []]))
  const orderedPosts = [...posts].sort((left, right) => left.path.localeCompare(right.path, 'en'))

  for (const post of orderedPosts) {
    const metadata = parseFrontMatter(post.source, post.path)
    for (const field of auditedFields) {
      if (!hasExplicitValue(metadata, field)) missingPaths[field].push(post.path)
    }
  }

  return {
    totalPosts: orderedPosts.length,
    missing: Object.fromEntries(auditedFields.map(field => [field, missingPaths[field].length])),
    missingPaths,
  }
}

export async function auditPosts(root) {
  const postsDirectory = path.join(root, '_posts')
  const entries = await readdir(postsDirectory, { withFileTypes: true })
  const names = entries
    .filter(entry => entry.isFile() && !entry.name.startsWith('.') && /\.(?:md|markdown|html)$/i.test(entry.name))
    .map(entry => entry.name)
    .sort((left, right) => left.localeCompare(right, 'en'))
  const posts = await Promise.all(names.map(async name => ({
    path: path.posix.join('_posts', name),
    source: await readFile(path.join(postsDirectory, name), 'utf8'),
  })))
  return summarizePosts(posts)
}

async function main() {
  const scriptDirectory = path.dirname(fileURLToPath(import.meta.url))
  const defaultRoot = path.resolve(scriptDirectory, '..')
  const root = path.resolve(process.argv[2] ?? defaultRoot)
  const result = await auditPosts(root)
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : null
if (invokedPath === import.meta.url) {
  main().catch(error => {
    process.stderr.write(`SEO audit failed: ${error.message}\n`)
    process.exitCode = 1
  })
}
