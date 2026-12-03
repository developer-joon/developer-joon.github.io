import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function readRepositoryFile(relativePath) {
  return readFileSync(resolve(repositoryRoot, relativePath), 'utf8')
}

test('blog home uses a dedicated, lighter hero overlay', () => {
  const blogHome = readRepositoryFile('blog/index.html')
  const contentStyles = readRepositoryFile('_sass/_includes/_content.scss')

  assert.match(blogHome, /<section class="hero hero--single hero--blog">/u)
  assert.match(
    contentStyles,
    /\.hero\.hero--blog\s+\.hero__overlay\s*\{\s*background:\s*rgba\(\$hero-background-color,\s*0\.5\);\s*\}/u,
  )
})
