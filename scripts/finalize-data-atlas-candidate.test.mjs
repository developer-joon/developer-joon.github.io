#!/usr/bin/env node

import assert from 'node:assert/strict'
import { chmod, lstat, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import test from 'node:test'
import { buildCandidate, createPublisherFixture, decision, json, sha } from './fixtures/data-atlas-publisher/fixture.mjs'
import { canonicalJsonBytes, verifyDataAtlasArtifact } from './verify-data-atlas-artifacts.mjs'

const cli = path.join(import.meta.dirname, 'finalize-data-atlas-candidate.mjs')
const fixed = result => assert.deepEqual([result.status, result.stdout, result.stderr], [1, '', 'data-atlas-finalizer: finalization-failed\n'])
function run(candidate, decisionSet, output, env = {}) {
  const registry=path.resolve(candidate,'../../..','registry.json')
  return spawnSync(process.execPath, [cli, '--candidate', candidate, '--decision-set', decisionSet, '--source-registry',registry,'--output', output], {
    encoding: 'utf8', env: { ...process.env, ...env }, timeout: 15_000,
  })
}
async function fixture() {
  const f = await createPublisherFixture()
  const c = await buildCandidate(f, 'synthetic-2026.1', null)
  await rm(c.candidatePath)
  await chmod(c.parent, 0o700)
  return { f, c, output: c.candidatePath }
}
async function withFixture(fn) { const x = await fixture(); try { await fn(x) } finally { await x.f.cleanup() } }
async function noResidue(parent) { assert.deepEqual((await readdir(parent)).filter(name => name.startsWith('.candidate-finalizer-')), []) }

await test('creates the canonical sibling descriptor and immediately verifies it with production verifier', async () => withFixture(async ({ c, output }) => {
  const result = run(c.candidate, c.decisionSetPath, output)
  assert.deepEqual([result.status, result.stdout, result.stderr], [0, '', ''])
  const bytes = await readFile(output)
  const descriptor = JSON.parse(bytes)
  const manifest = JSON.parse(await readFile(path.join(c.candidate, 'manifest.json')))
  assert.equal(descriptor.generatedAt, manifest.generatedAt)
  assert.equal(descriptor.sourceDecisionSetSha256, sha(await readFile(c.decisionSetPath)))
  assert.deepEqual(descriptor.sources, manifest.sources)
  assert.deepEqual(descriptor.files.map(file => file.path), [
    'manifest.json', 'pages/a.html', 'schemas/certification-v1.schema.json', 'search-index.json', 'shards/a.json', 'verification/certification.json', 'verification/receipt.json',
  ])
  assert.deepEqual(bytes, Buffer.concat([canonicalJsonBytes(descriptor), Buffer.from('\n')]))
  assert.equal((await lstat(output)).mode & 0o777, 0o600)
  await verifyDataAtlasArtifact(c.candidate, { candidatePath: output, sourceDecisionSetPath: c.decisionSetPath, sourceRegistryPath:path.resolve(c.candidate,'../../..','registry.json') })
  await noResidue(c.parent)
}))

await test('rejects malformed CLI, rendered/wrong basename, foreign output, and private-input violations with fixed output', async () => withFixture(async ({ c, output }) => {
  for (const args of [[], ['positional'], ['--candidate', c.candidate, '--candidate', c.candidate, '--decision-set', c.decisionSetPath, '--output', output],
    ['--candidate', c.candidate, '--decision-set', c.decisionSetPath, '--output', `${output}.wrong`]]) {
    fixed(spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' }))
  }
  const foreign = Buffer.from('foreign')
  await writeFile(output, foreign, { mode: 0o600 })
  fixed(run(c.candidate, c.decisionSetPath, output))
  assert.deepEqual(await readFile(output), foreign)
  await rm(output)
  await chmod(c.decisionSetPath, 0o644)
  fixed(run(c.candidate, c.decisionSetPath, output))
  await assert.rejects(readFile(output), { code: 'ENOENT' })
  await chmod(c.decisionSetPath, 0o600)
  const rendered = `${c.candidate}-rendered`; await rename(c.candidate, rendered)
  fixed(run(rendered, c.decisionSetPath, output))
  await rename(rendered, c.candidate)
  await noResidue(c.parent)
}))

await test('precommit fault hooks remove owned temporaries and never expose a canonical descriptor', async () => {
  for (const fault of ['short-write', 'zero-write', 'file-fsync', 'link', 'parent-fsync', 'verifier-precommit']) {
    await withFixture(async ({ c, output }) => {
      fixed(run(c.candidate, c.decisionSetPath, output, { DATA_ATLAS_FINALIZER_FAULT: fault }))
      await assert.rejects(readFile(output), { code: 'ENOENT' })
      await noResidue(c.parent)
    })
  }
})

await test('post-link verifier fault removes only the descriptor inode owned by the finalizer', async () => withFixture(async ({ c, output }) => {
  fixed(run(c.candidate, c.decisionSetPath, output, { DATA_ATLAS_FINALIZER_FAULT: 'verifier-postcommit' }))
  await assert.rejects(readFile(output), { code: 'ENOENT' })
  await noResidue(c.parent)
}))

await test('exactly one of two concurrent finalizers succeeds and the loser preserves the winner', async () => withFixture(async ({ c, output }) => {
  const argv = [cli, '--candidate', c.candidate, '--decision-set', c.decisionSetPath, '--source-registry',path.resolve(c.candidate,'../../..','registry.json'),'--output', output]
  const launch = () => new Promise(resolve => {
    const child = spawn(process.execPath, argv, { stdio: ['ignore', 'pipe', 'pipe'] }); let stdout = '', stderr = ''
    child.stdout.on('data', chunk => { stdout += chunk }); child.stderr.on('data', chunk => { stderr += chunk })
    child.on('close', status => resolve([status, stdout, stderr]))
  })
  const results = (await Promise.all([launch(), launch()])).sort((a, b) => a[0] - b[0])
  assert.deepEqual(results, [[0, '', ''], [1, '', 'data-atlas-finalizer: finalization-failed\n']])
  await verifyDataAtlasArtifact(c.candidate, { candidatePath: output, sourceDecisionSetPath: c.decisionSetPath, sourceRegistryPath:path.resolve(c.candidate,'../../..','registry.json') })
  await noResidue(c.parent)
}))

await test('runs compiler through active verification with synthetic custody only', async () => {
  const f = await createPublisherFixture()
  try {
    const repo = path.resolve(import.meta.dirname, '..'), version = '2026-12-05'
    const compiled = path.join(f.root, 'data-atlas-candidates', 'company-employment', version), renderedParent = path.join(f.root, 'rendered')
    const rendered = path.join(renderedParent, `${version}-rendered`), candidateParent = path.join(f.root, 'candidates', 'company-employment')
    const candidate = path.join(candidateParent, version)
    for (const directory of [path.dirname(compiled), renderedParent, candidateParent]) await mkdir(directory, { recursive: true, mode: 0o700 })
    const fixturePath = path.join(repo, 'scripts/fixtures/data-atlas/opendart/employees-response.json')
    const ledgerValue = { schemaVersion: 'company-identity-ledger-v1', fixtureKind: 'synthetic', generatedFrom: { status: 'generated', compilationMode: 'synthetic',
      previousLedger: { sha256: 'a'.repeat(64) }, benefit: { sourceId: 'synthetic-benefit-identities-golden-v1', fixtureKind: 'synthetic', mode: 'synthetic', sha256: 'b'.repeat(64), count: 1 },
      opendart: { sourceId: 'opendart-employees', fixtureKind: 'synthetic', mode: 'synthetic', sha256: 'c'.repeat(64), count: 1 } },
    linked: [{ canonicalCompanyId: 'KR-BIZ-0000000000', legalName: 'Impossible Nebula Holdings', aliases: [], identifiers: { businessRegistrationNumber: '0000000000' },
      corpCode: '00000000', corpName: 'Impossible Nebula Employment Test Corporation', modifyDate: '20991231', sourceReceipt: { fixtureKind: 'synthetic', sourceId: 'opendart-employees', mode: 'synthetic' } }],
    reviewCandidates: [], quarantined: [], unmatched: [] }
    const ledger = path.join(f.root, 'synthetic-ledger.json'), ledgerBytes = Buffer.concat([canonicalJsonBytes(ledgerValue), Buffer.from('\n')])
    await writeFile(ledger, ledgerBytes, { mode: 0o600 })
    const compile = spawnSync('python3', ['scripts/data_atlas/opendart_employees.py', '--fixture', fixturePath,
      '--identity-ledger', ledger, '--identity-ledger-sha256', sha(ledgerBytes), '--output', compiled, '--accept-synthetic-input'],
    { cwd: repo, encoding: 'utf8', env: { ...process.env, TMPDIR: f.root } })
    assert.equal(compile.status, 0, compile.stderr)
    assert.deepEqual((await readdir(compiled, { recursive: true, withFileTypes: true })).filter(entry => entry.isFile()).map(entry => path.relative(compiled, path.join(entry.parentPath, entry.name)).replaceAll(path.sep, '/')).sort(),
      ['compilation/lineage-receipt.json', 'schemas/company-employment-v1.schema.json', 'search-index.json', 'shards/0000.json'])
    const render = spawnSync(process.execPath, ['scripts/renderers/company_employment.mjs', '--input', compiled, '--output', rendered,
      '--generated-at', '2026-12-06T00:00:00Z', '--previous-dataset-version', 'none'], { cwd: repo, encoding: 'utf8' })
    assert.equal(render.status, 0, render.stderr)
    await rename(rendered, candidate)

    const rawDecision = decision('opendart-employees'), rawBytes = json(rawDecision)
    const decisionPath = path.join(f.custody, 'opendart-employees.json'); await writeFile(decisionPath, rawBytes, { mode: 0o600 })
    const decisionPin = sha(rawBytes), decisionDirectory = path.join(f.root, 'decision-sets'); await mkdir(decisionDirectory, { mode: 0o700 })
    const decisionSetPath = path.join(decisionDirectory, 'company-employment.json')
    const decisionSet = spawnSync(process.execPath, ['scripts/data-atlas-decision-set.mjs', '--service', 'company-employment',
      '--entry', `opendart-employees=${decisionPath}:${decisionPin}`, '--output', decisionSetPath],
    { cwd: repo, encoding: 'utf8', env: { ...process.env, DATA_ATLAS_NOW: '2026-12-06T00:00:00Z' } })
    assert.equal(decisionSet.status, 0, decisionSet.stderr)
    const descriptorPath = path.join(candidateParent, 'candidate-v1.json')
    assert.equal(run(candidate, decisionSetPath, descriptorPath).status, 0)
    await verifyDataAtlasArtifact(candidate, { candidatePath: descriptorPath, sourceDecisionSetPath: decisionSetPath })

    const seal = { requestPath: 'data/data-atlas/source-reviews/opendart-employees.request.json', requestSha256: rawDecision.requestSha256,
      snapshotSha256: rawDecision.snapshotSha256, decisionSha256: decisionPin, reviewerActor: rawDecision.reviewerActor,
      decidedAt: rawDecision.decidedAt, reviewRuleVersion: rawDecision.reviewRuleVersion, permissions: rawDecision.permissions,
      terms: rawDecision.terms, attribution: rawDecision.attribution, notes: rawDecision.notes }
    const registry = { schemaVersion: 'source-registry-v1', sources: [{ sourceId: 'opendart-employees', service: 'company-employment',
      officialDatasetId: 'synthetic-opendart-employees', provider: 'Synthetic OpenDART Fixture', canonicalDocumentUrl: 'https://synthetic.example.com/data',
      endpoints: [{ url: 'https://synthetic.example.com/api', credentialEnv: null, maxRequestsPerMinute: 60, maxPageSize: 100 }],
      collection: { pagination: 'page', closure: 'total-count', retryableStatuses: [429, 500] },
      license: { type: 'synthetic', termsUrl: 'https://synthetic.example.com/terms', attribution: 'Synthetic fixture only', rawRetentionDays: 0, correctionUrl: null },
      status: 'approved', reviewSeal: seal }] }
    await writeFile(f.registryPath, json(registry))
    const serviceRoot = path.join(f.publicRoot, 'company-employment'); await mkdir(serviceRoot, { mode: 0o700 })
    const receipt = path.join(f.receipts, `${version}.json`)
    const publish = spawnSync(process.execPath, ['scripts/publish-data-atlas-artifact.mjs', '--candidate', candidate, '--public-root', f.publicRoot,
      '--source-registry', f.registryPath, '--decision-set', decisionSetPath, '--receipt-out', receipt],
    { cwd: repo, encoding: 'utf8', env: { ...process.env, DATA_ATLAS_NOW: '2026-12-06T00:00:01Z' }, timeout: 15_000 })
    assert.equal(publish.status, 0, publish.stderr)
    const verify = spawnSync(process.execPath, ['scripts/verify-data-atlas-artifacts.mjs', '--service-root', serviceRoot,
      '--decision-set', decisionSetPath, '--source-registry', f.registryPath], { cwd: repo, encoding: 'utf8' })
    assert.equal(verify.status, 0, verify.stderr)
    const active = JSON.parse(await readFile(path.join(serviceRoot, 'active.json')))
    assert.equal(active.current.datasetVersion, version); assert.equal(active.previous, null)
    const retained = path.join(serviceRoot, version); await verifyDataAtlasArtifact(retained, { retainedCandidate: true })
    const retainedDescriptor = await readFile(path.join(retained, 'verification/candidate-v1.json'), 'utf8')
    const publicText = (await Promise.all((await readdir(retained, { recursive: true, withFileTypes: true })).filter(entry => entry.isFile())
      .map(entry => readFile(path.join(entry.parentPath, entry.name), 'utf8')))).join('\n')
    assert.equal(retainedDescriptor.includes('sourceDecisionSetSha256'), true)
    for (const forbidden of ['source-decision-set-v1', decisionPath, f.custody, 'decisionPath', rawDecision.reviewerActor]) assert.equal(publicText.includes(forbidden), false, forbidden)
    assert.equal(JSON.parse(await readFile(receipt, 'utf8')).status, 'prepared')
  } finally { await f.cleanup() }
})

await import('./company-employment-publication.matrix.mjs')
