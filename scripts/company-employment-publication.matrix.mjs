import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmod, cp, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, truncate, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import test from 'node:test'
import { decision, json } from './fixtures/data-atlas-publisher/fixture.mjs'
import { canonicalJsonBytes, verifyDataAtlasArtifact } from './verify-data-atlas-artifacts.mjs'

const repo = path.resolve(import.meta.dirname, '..')
const finalizerCli = path.join(import.meta.dirname, 'finalize-data-atlas-candidate.mjs')
const publishCli = path.join(import.meta.dirname, 'publish-data-atlas-artifact.mjs')
const decisionCli = path.join(import.meta.dirname, 'data-atlas-decision-set.mjs')
const privateDecisionSentinel = 'DECISION-BYTES-NEVER-PUBLIC-13C'
const privateApiSentinel = 'sk_private_never_public_13c'
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const canon = value => Buffer.concat([canonicalJsonBytes(value), Buffer.from('\n')])
const fixedFinalizerFailure = result => assert.deepEqual([result.status, result.stdout, result.stderr], [1, '', 'data-atlas-finalizer: finalization-failed\n'])

function command(argv, env = {}, timeout = 15_000) {
  return spawnSync(argv[0], argv.slice(1), { cwd: repo, encoding: 'utf8', env: { ...process.env, ...env }, timeout })
}
function finalize(candidate, decisionSet, output, env = {}) {
  return command([process.execPath, finalizerCli, '--candidate', candidate, '--decision-set', decisionSet, '--output', output], env)
}

async function employmentFixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'employment-operator-matrix-')); await chmod(root, 0o700)
  const publicRoot = path.join(root, 'public'), serviceRoot = path.join(publicRoot, 'company-employment')
  const custody = path.join(root, 'private-custody'), receipts = path.join(root, 'receipts')
  for (const directory of [publicRoot, serviceRoot, custody, receipts]) await mkdir(directory, { mode: 0o700 })
  const rawDecision = decision('opendart-employees')
  rawDecision.reviewerActor = privateApiSentinel; rawDecision.notes = privateDecisionSentinel
  const rawBytes = json(rawDecision), decisionPath = path.join(custody, 'opendart-employees-private.json')
  await writeFile(decisionPath, rawBytes, { mode: 0o600 })
  const decisionPin = sha(rawBytes), decisionSetPath = path.join(root, 'decision-sets', 'company-employment.json')
  await mkdir(path.dirname(decisionSetPath), { mode: 0o700 })
  const built = command([process.execPath, decisionCli, '--service', 'company-employment', '--entry',
    `opendart-employees=${decisionPath}:${decisionPin}`, '--output', decisionSetPath], { DATA_ATLAS_NOW: '2026-12-05T12:00:00Z' })
  assert.equal(built.status, 0, built.stderr)
  const seal = {
    requestPath: 'data/data-atlas/source-reviews/opendart-employees.request.json', requestSha256: rawDecision.requestSha256,
    snapshotSha256: rawDecision.snapshotSha256, decisionSha256: decisionPin, reviewerActor: rawDecision.reviewerActor,
    decidedAt: rawDecision.decidedAt, reviewRuleVersion: rawDecision.reviewRuleVersion, permissions: rawDecision.permissions,
    terms: rawDecision.terms, attribution: rawDecision.attribution, notes: rawDecision.notes,
  }
  const registry = { schemaVersion: 'source-registry-v1', sources: [{
    sourceId: 'opendart-employees', service: 'company-employment', officialDatasetId: 'synthetic-opendart-employees',
    provider: 'Synthetic OpenDART Fixture', canonicalDocumentUrl: 'https://synthetic.example.com/data',
    endpoints: [{ url: 'https://synthetic.example.com/api', credentialEnv: null, maxRequestsPerMinute: 60, maxPageSize: 100 }],
    collection: { pagination: 'page', closure: 'total-count', retryableStatuses: [429, 500] },
    license: { type: 'synthetic', termsUrl: 'https://synthetic.example.com/terms', attribution: 'Synthetic fixture only', rawRetentionDays: 0, correctionUrl: null },
    status: 'approved', reviewSeal: seal,
  }] }
  const registryPath = path.join(root, 'registry.json'); await writeFile(registryPath, json(registry))
  return { root, publicRoot, serviceRoot, custody, receipts, decisionPath, decisionPin, decisionSetPath, registryPath, registry,
    async cleanup() { await rm(root, { recursive: true, force: true }) } }
}

async function buildEmployment(f, version, previous = null, previousShard = null, label = version) {
  const inputDirectory = path.join(f.root, 'compiler-inputs'); await mkdir(inputDirectory, { recursive: true, mode: 0o700 })
  const response = JSON.parse(await readFile(path.join(repo, 'scripts/fixtures/data-atlas/opendart/employees-response-linked.json')))
  response.observedAt = `${version}T00:00:00Z`
  const responsePath = path.join(inputDirectory, `${label}.json`); await writeFile(responsePath, json(response), { mode: 0o600 })
  const ledger = path.join(repo, 'scripts/fixtures/data-atlas/opendart/synthetic-previous-ledger.json')
  const compilerRoot = path.join(f.root, 'compiler-workspaces', label); await mkdir(compilerRoot, { recursive: true, mode: 0o700 })
  const compiled = path.join(compilerRoot, 'data-atlas-candidates', 'company-employment', version); await mkdir(path.dirname(compiled), { recursive: true, mode: 0o700 })
  const compilerArgs = ['python3', 'scripts/data_atlas/opendart_employees.py', '--fixture', responsePath,
    '--identity-ledger', ledger, '--identity-ledger-sha256', sha(await readFile(ledger)), '--output', compiled, '--accept-synthetic-input']
  if (previousShard) compilerArgs.push('--previous-employment-shard', previousShard, '--previous-employment-shard-sha256', sha(await readFile(previousShard)))
  const compiledResult = command(compilerArgs, { TMPDIR: compilerRoot }); assert.equal(compiledResult.status, 0, compiledResult.stderr)
  const parent = path.join(f.root, 'candidates', label), rendered = path.join(parent, `${version}-rendered`), candidate = path.join(parent, version)
  await mkdir(parent, { recursive: true, mode: 0o700 })
  const renderedResult = command([process.execPath, 'scripts/renderers/company_employment.mjs', '--input', compiled, '--output', rendered,
    '--generated-at', `${version}T12:00:00Z`, '--previous-dataset-version', previous ?? 'none'])
  assert.equal(renderedResult.status, 0, renderedResult.stderr); await rename(rendered, candidate)
  const candidatePath = path.join(parent, 'candidate-v1.json'), finalized = finalize(candidate, f.decisionSetPath, candidatePath)
  assert.equal(finalized.status, 0, finalized.stderr)
  await verifyDataAtlasArtifact(candidate, { candidatePath, sourceDecisionSetPath: f.decisionSetPath })
  return { version, previous, parent, candidate, candidatePath, decisionSetPath: f.decisionSetPath,
    shard: path.join(candidate, 'shards/0000.json'), descriptor: JSON.parse(await readFile(candidatePath)) }
}

function publishEmployment(f, c, receipt, env = {}) {
  return command([process.execPath, publishCli, '--candidate', c.candidate, '--public-root', f.publicRoot,
    '--source-registry', f.registryPath, '--decision-set', c.decisionSetPath, '--receipt-out', receipt],
  { DATA_ATLAS_NOW: `${c.version}T13:00:00Z`, ...env })
}

async function treeSnapshot(rootPath) {
  const result = new Map()
  async function walk(relative = '') {
    for (const entry of await readdir(path.join(rootPath, relative), { withFileTypes: true })) {
      const child = relative ? `${relative}/${entry.name}` : entry.name
      if (entry.isDirectory()) await walk(child); else result.set(child, await readFile(path.join(rootPath, child)))
    }
  }
  await walk(); return result
}
function assertSnapshotEqual(actual, expected, label = '') {
  assert.deepEqual([...actual.keys()].sort(), [...expected.keys()].sort(), label)
  for (const [name, bytes] of expected) assert.deepEqual(actual.get(name), bytes, `${label}:${name}`)
}
async function assertNoPublisherResidue(f) {
  assert.deepEqual((await readdir(f.serviceRoot)).filter(name => name.startsWith('.') || name.endsWith('.lock')), [])
}
async function assertNoFinalizerResidue(parent) {
  assert.deepEqual((await readdir(parent)).filter(name => name.startsWith('.candidate-finalizer-')), [])
}
async function assertReceiptPins(f, c, receiptPath, retained) {
  const receipt = JSON.parse(await readFile(receiptPath)), descriptor = JSON.parse(await readFile(c.candidatePath))
  assert.deepEqual({ service: receipt.service, datasetVersion: receipt.datasetVersion, manifestSha256: receipt.manifestSha256,
    sourceDecisionSetSha256: receipt.sourceDecisionSetSha256, sourceRegistrySha256: receipt.sourceRegistrySha256,
    decisions: receipt.decisions, retainedDatasetVersions: receipt.retainedDatasetVersions }, {
    service: 'company-employment', datasetVersion: c.version, manifestSha256: descriptor.manifestSha256,
    sourceDecisionSetSha256: sha(await readFile(f.decisionSetPath)), sourceRegistrySha256: sha(await readFile(f.registryPath)),
    decisions: [{ sourceId: 'opendart-employees', decisionSha256: f.decisionPin }], retainedDatasetVersions: retained,
  })
  return receipt
}
async function assertPointer(f, current, previous) {
  const pointer = JSON.parse(await readFile(path.join(f.serviceRoot, 'active.json')))
  const binding = async c => c && ({ datasetVersion: c.version,
    manifestUrl: `/data-artifacts/company-employment/${c.version}/manifest.json`,
    manifestSha256: JSON.parse(await readFile(c.candidatePath)).manifestSha256 })
  assert.deepEqual(pointer.current, await binding(current)); assert.deepEqual(pointer.previous, await binding(previous)); return pointer
}

await test('company-employment operator matrix: V1/V2/V3 publication lifecycle is immutable, retryable, retained, and private', async () => {
  const f = await employmentFixture()
  try {
    const v1 = await buildEmployment(f, '2026-12-05'), receipt1 = path.join(f.receipts, 'employment-v1.json')
    assert.equal(publishEmployment(f, v1, receipt1).status, 0); await assertPointer(f, v1, null); await assertReceiptPins(f, v1, receipt1, [v1.version])
    await verifyDataAtlasArtifact(path.join(f.serviceRoot, v1.version), { retainedCandidate: true })
    const installedV1 = await treeSnapshot(path.join(f.serviceRoot, v1.version))
    const pointerV1 = await readFile(path.join(f.serviceRoot, 'active.json')), receiptV1 = await readFile(receipt1)
    assert.equal(publishEmployment(f, v1, receipt1, { DATA_ATLAS_NOW: '2099-01-01T00:00:00Z' }).status, 0)
    assertSnapshotEqual(await treeSnapshot(path.join(f.serviceRoot, v1.version)), installedV1, 'idempotent V1 install')
    assert.deepEqual(await readFile(path.join(f.serviceRoot, 'active.json')), pointerV1); assert.deepEqual(await readFile(receipt1), receiptV1); await assertNoPublisherResidue(f)

    const v2 = await buildEmployment(f, '2026-12-06', v1.version, v1.shard), receipt2 = path.join(f.receipts, 'employment-v2.json')
    assert.equal(publishEmployment(f, v2, receipt2).status, 0); await assertPointer(f, v2, v1); await assertReceiptPins(f, v2, receipt2, [v1.version, v2.version])
    for (const version of [v1.version, v2.version]) await verifyDataAtlasArtifact(path.join(f.serviceRoot, version), { retainedCandidate: true })

    const divergent = await buildEmployment(f, v1.version, null, null, 'divergent-v1')
    const manifestPath = path.join(divergent.candidate, 'manifest.json'), manifest = JSON.parse(await readFile(manifestPath))
    const htmlPath = path.join(divergent.candidate, ...manifest.pages[0].path.split('/'))
    const html = Buffer.concat([await readFile(htmlPath), Buffer.from('\n<!-- divergent but valid -->\n')]); await writeFile(htmlPath, html)
    manifest.files.find(file => file.path === manifest.pages[0].path).sha256 = sha(html)
    manifest.files.find(file => file.path === manifest.pages[0].path).byteCount = html.length; manifest.pages[0].htmlSha256 = sha(html)
    const manifestBytes = canon(manifest); await writeFile(manifestPath, manifestBytes)
    const verifierPath = path.join(divergent.candidate, 'verification/receipt.json'), verifier = JSON.parse(await readFile(verifierPath))
    verifier.manifestSha256 = sha(manifestBytes); verifier.totals.bytes = manifest.files.reduce((total, file) => total + file.byteCount, 0)
    await writeFile(verifierPath, canon(verifier)); await rm(divergent.candidatePath)
    assert.equal(finalize(divergent.candidate, f.decisionSetPath, divergent.candidatePath).status, 0)
    const beforeDivergence = await treeSnapshot(f.publicRoot), beforePointer = await readFile(path.join(f.serviceRoot, 'active.json'))
    const divergentReceipt = path.join(f.receipts, 'divergent-v1.json')
    assert.notEqual(publishEmployment(f, divergent, divergentReceipt).status, 0)
    assertSnapshotEqual(await treeSnapshot(f.publicRoot), beforeDivergence, 'divergent installed V1')
    assert.deepEqual(await readFile(path.join(f.serviceRoot, 'active.json')), beforePointer); assert.deepEqual(await readFile(receipt1), receiptV1); await assert.rejects(readFile(divergentReceipt), { code: 'ENOENT' })
    await assertNoPublisherResidue(f)

    const v3 = await buildEmployment(f, '2026-12-07', v2.version, v2.shard), receipt3 = path.join(f.receipts, 'employment-v3.json')
    const pointerBeforeFault = await readFile(path.join(f.serviceRoot, 'active.json'))
    assert.notEqual(publishEmployment(f, v3, receipt3, { DATA_ATLAS_FAULT: 'pointer-rename' }).status, 0)
    assert.deepEqual(await readFile(path.join(f.serviceRoot, 'active.json')), pointerBeforeFault)
    const installedV3 = await treeSnapshot(path.join(f.serviceRoot, v3.version)), preparedV3 = await readFile(receipt3)
    await verifyDataAtlasArtifact(path.join(f.serviceRoot, v3.version), { retainedCandidate: true })
    await assertReceiptPins(f, v3, receipt3, [v1.version, v2.version, v3.version]); await assertNoPublisherResidue(f)
    assert.equal(publishEmployment(f, v3, receipt3, { DATA_ATLAS_NOW: '2099-01-01T00:00:00Z' }).status, 0)
    assertSnapshotEqual(await treeSnapshot(path.join(f.serviceRoot, v3.version)), installedV3, 'prepared V3 retry'); assert.deepEqual(await readFile(receipt3), preparedV3)
    await assertPointer(f, v3, v2); await assertReceiptPins(f, v3, receipt3, [v1.version, v2.version, v3.version])
    for (const version of [v1.version, v2.version, v3.version]) {
      const retained = path.join(f.serviceRoot, version); await verifyDataAtlasArtifact(retained, { retainedCandidate: true }); await lstat(path.join(retained, 'verification/candidate-v1.json'))
    }
    const publicFiles = await treeSnapshot(f.publicRoot)
    assert.equal([...publicFiles.keys()].some(name => name.endsWith('/source-decision-set.json')), false)
    assert.equal(path.relative(f.publicRoot, f.publicRoot), '', 'privacy scan root must be the real public root')
    for (const forbidden of [f.decisionPath, privateDecisionSentinel, f.custody, privateApiSentinel]) {
      for (const [name, bytes] of publicFiles) assert.equal(bytes.includes(Buffer.from(forbidden)), false, `${name}: ${forbidden}`)
    }
    await assertNoPublisherResidue(f)
  } finally { await f.cleanup() }
})

async function cloneEmployment(f, base, label, { descriptor = true } = {}) {
  const parent = path.join(f.root, 'mutation-candidates', label), candidate = path.join(parent, base.version)
  await mkdir(parent, { recursive: true, mode: 0o700 }); await cp(base.candidate, candidate, { recursive: true })
  const candidatePath = path.join(parent, 'candidate-v1.json'); if (descriptor) await cp(base.candidatePath, candidatePath)
  return { ...base, parent, candidate, candidatePath, decisionSetPath: f.decisionSetPath }
}
async function writeDescriptor(c, mutate, canonical = true) {
  const value = JSON.parse(await readFile(c.candidatePath)); await mutate(value)
  await writeFile(c.candidatePath, canonical ? canon(value) : json(value)); return value
}
async function verifierFailure(c, decisionSetPath, expression) {
  await assert.rejects(verifyDataAtlasArtifact(c.candidate, { candidatePath: c.candidatePath, sourceDecisionSetPath: decisionSetPath }), expression)
}

await test('company-employment operator matrix: finalizer and real verifier reject bounded candidate mutations at intended guards', async () => {
  const f = await employmentFixture()
  try {
    const base = await buildEmployment(f, '2026-12-05')
    for (const [label, mutate, reason] of [
      ['decision-pin-held', value => { value.generatedAt = '2026-12-05T12:00:01Z' }, /source decision set digest mismatch/],
      ['decision-service', value => { value.service = 'certifications' }, /source decision set service mismatch/],
      ['decision-source', value => { value.entries[0].sourceId = 'other-source' }, /source decision sources mismatch/],
    ]) {
      const c = await cloneEmployment(f, base, label), decisionPath = path.join(c.parent, 'decision-set.json')
      const value = JSON.parse(await readFile(f.decisionSetPath)); mutate(value); const bytes = canon(value); await writeFile(decisionPath, bytes, { mode: 0o600 })
      if (label !== 'decision-pin-held') await writeDescriptor(c, descriptor => { descriptor.sourceDecisionSetSha256 = sha(bytes) })
      await verifierFailure(c, decisionPath, reason)
    }

    for (const [label, mutate, reason, canonical] of [
      ['descriptor-missing-file', value => { value.files.pop() }, /candidate descriptor violates schema v1/, true],
      ['descriptor-extra-file', value => { value.files.push({ path: 'z-extra', sha256: 'a'.repeat(64) }) }, /candidate inventory does not exactly match/, true],
      ['descriptor-wrong-sha', value => { value.files.find(file => file.path === 'shards/0000.json').sha256 = 'a'.repeat(64) }, /candidate inventory hash mismatch/, true],
      ['descriptor-noncanonical-order', value => { value.files.reverse() }, /candidate descriptor violates schema v1/, true],
      ['candidate-unknown-schema', value => { value.schemaVersion = 'candidate-v2' }, /candidate descriptor violates schema v1/, true],
    ]) {
      const c = await cloneEmployment(f, base, label); await writeDescriptor(c, mutate, canonical); await verifierFailure(c, f.decisionSetPath, reason)
    }

    const page = JSON.parse(await readFile(path.join(base.candidate, 'manifest.json'))).pages[0].path
    for (const [label, relative, mutate, reason] of [
      ['manifest-semantic', 'manifest.json', value => { value.datasetVersion = '2099-01-01'; for (const item of value.pages) item.datasetVersion = value.datasetVersion }, /manifest service or dataset binding mismatch/],
      ['verifier-receipt-semantic', 'verification/receipt.json', value => { value.totals.bytes++ }, /verifier receipt totals or binding mismatch/],
      ['lineage-semantic', 'verification/lineage-receipt.json', value => { value.currentDatasetVersion = '2099-01-01' }, /lineage receipt dataset binding mismatch/],
      ['shard-after-descriptor', 'shards/0000.json', null, /manifest file byte count or hash mismatch/],
      ['index-after-descriptor', 'search-index.json', null, /manifest file byte count or hash mismatch/],
      ['page-after-descriptor', page, null, /manifest file byte count or hash mismatch/],
    ]) {
      const c = await cloneEmployment(f, base, label), target = path.join(c.candidate, ...relative.split('/'))
      let bytes
      if (mutate) { const value = JSON.parse(await readFile(target)); mutate(value); bytes = canon(value) } else bytes = Buffer.concat([await readFile(target), Buffer.from('\n')])
      await writeFile(target, bytes)
      await writeDescriptor(c, descriptor => {
        descriptor.files.find(file => file.path === relative).sha256 = sha(bytes)
        if (relative === 'manifest.json') descriptor.manifestSha256 = sha(bytes)
        if (relative === 'verification/receipt.json') descriptor.verifierReceiptSha256 = sha(bytes)
      })
      await verifierFailure(c, f.decisionSetPath, reason)
    }

    const finalizerFailure = async (label, mutate) => {
      const c = await cloneEmployment(f, base, label, { descriptor: false }); await mutate(c)
      fixedFinalizerFailure(finalize(c.candidate, f.decisionSetPath, c.candidatePath)); await assert.rejects(readFile(c.candidatePath), { code: 'ENOENT' }); await assertNoFinalizerResidue(c.parent)
    }
    await finalizerFailure('wrong-candidate-basename', async c => { const wrong = path.join(c.parent, 'wrong-version'); await rename(c.candidate, wrong); c.candidate = wrong })
    await finalizerFailure('candidate-symlink-leaf', async c => { const relative = JSON.parse(await readFile(path.join(c.candidate, 'manifest.json'))).pages[0].path; const target = path.join(c.candidate, ...relative.split('/')); const real = `${target}.real`; await rename(target, real); await symlink(real, target) })
    await finalizerFailure('candidate-symlink-ancestor', async c => { const real = `${c.candidate}.real`; await rename(c.candidate, real); await symlink(real, c.candidate) })
    await finalizerFailure('candidate-fifo-special', async c => { const relative = JSON.parse(await readFile(path.join(c.candidate, 'manifest.json'))).pages[0].path; const target = path.join(c.candidate, ...relative.split('/')); await rm(target); assert.equal(command(['mkfifo', target], {}, 2_000).status, 0) })
    await finalizerFailure('candidate-per-file-oversize', async c => { const relative = JSON.parse(await readFile(path.join(c.candidate, 'manifest.json'))).pages[0].path; await truncate(path.join(c.candidate, ...relative.split('/')), 32 * 1024 * 1024 + 1) })
    await finalizerFailure('candidate-aggregate-oversize', async c => { for (let index = 0; index < 8; index++) { const target = path.join(c.candidate, `oversize-${index}`); await writeFile(target, ''); await truncate(target, 32 * 1024 * 1024) } })
    await finalizerFailure('manifest-unknown-schema', async c => { const target = path.join(c.candidate, 'manifest.json'), value = JSON.parse(await readFile(target)); value.schemaVersion = 'manifest-v2'; await writeFile(target, canon(value)) })

    const foreign = await cloneEmployment(f, base, 'foreign-output', { descriptor: false }), foreignBytes = Buffer.from('foreign-output\n')
    await writeFile(foreign.candidatePath, foreignBytes, { mode: 0o600 }); fixedFinalizerFailure(finalize(foreign.candidate, f.decisionSetPath, foreign.candidatePath)); assert.deepEqual(await readFile(foreign.candidatePath), foreignBytes)
    const concurrent = await cloneEmployment(f, base, 'real-concurrent-finalizers', { descriptor: false })
    const argv = [finalizerCli, '--candidate', concurrent.candidate, '--decision-set', f.decisionSetPath, '--output', concurrent.candidatePath]
    const launch = () => new Promise(resolve => { const child = spawn(process.execPath, argv, { stdio: ['ignore', 'pipe', 'pipe'] }); let out = '', err = ''; child.stdout.on('data', b => out += b); child.stderr.on('data', b => err += b); child.on('close', status => resolve([status, out, err])) })
    assert.deepEqual((await Promise.all([launch(), launch()])).sort((a, b) => a[0] - b[0]), [[0, '', ''], [1, '', 'data-atlas-finalizer: finalization-failed\n']])
    await verifyDataAtlasArtifact(concurrent.candidate, { candidatePath: concurrent.candidatePath, sourceDecisionSetPath: f.decisionSetPath }); await assertNoFinalizerResidue(concurrent.parent)
  } finally { await f.cleanup() }
})

await test('company-employment operator matrix: post-finalize registry and approved-decision drift cannot mutate public state', async () => {
  const f = await employmentFixture()
  try {
    const v1 = await buildEmployment(f, '2026-12-05'), receipt1 = path.join(f.receipts, 'authority-v1.json')
    assert.equal(publishEmployment(f, v1, receipt1).status, 0)
    const v2 = await buildEmployment(f, '2026-12-06', v1.version, v1.shard)
    const publicBefore = await treeSnapshot(f.publicRoot), receipt1Before = await readFile(receipt1), pointerBefore = await readFile(path.join(f.serviceRoot, 'active.json'))
    const registryBefore = await readFile(f.registryPath), decisionBefore = await readFile(f.decisionPath)
    const registry = JSON.parse(registryBefore); registry.sources[0].reviewSeal.notes = 'changed-after-finalize'; await writeFile(f.registryPath, json(registry))
    const registryReceipt = path.join(f.receipts, 'registry-drift.json')
    assert.notEqual(publishEmployment(f, v2, registryReceipt).status, 0)
    assertSnapshotEqual(await treeSnapshot(f.publicRoot), publicBefore, 'registry drift'); assert.deepEqual(await readFile(path.join(f.serviceRoot, 'active.json')), pointerBefore); assert.deepEqual(await readFile(receipt1), receipt1Before); await assert.rejects(readFile(registryReceipt), { code: 'ENOENT' })
    await writeFile(f.registryPath, registryBefore)
    const approved = JSON.parse(decisionBefore); approved.notes = 'approved-decision-changed-after-finalize'; assert.equal(approved.status, 'approved'); await writeFile(f.decisionPath, json(approved), { mode: 0o600 })
    const decisionReceipt = path.join(f.receipts, 'decision-drift.json')
    assert.notEqual(publishEmployment(f, v2, decisionReceipt).status, 0)
    assertSnapshotEqual(await treeSnapshot(f.publicRoot), publicBefore, 'decision drift'); assert.deepEqual(await readFile(path.join(f.serviceRoot, 'active.json')), pointerBefore); assert.deepEqual(await readFile(receipt1), receipt1Before); await assert.rejects(readFile(decisionReceipt), { code: 'ENOENT' }); await assertNoPublisherResidue(f)
  } finally { await f.cleanup() }
})
