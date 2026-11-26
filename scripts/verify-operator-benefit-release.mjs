#!/usr/bin/env node

import { createHash } from 'node:crypto'
import { chmod, mkdtemp, readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  decodeBenefitCompanyDetailV3,
  decodeBenefitDirectoryPageV3,
} from '../community-app/src/data/benefitDirectoryRepository.ts'

const SHA256 = /^[a-f0-9]{64}$/
const BATCH_ID = '81000000-0000-0000-0000-000000000012'
const REVIEWED_ITEM_ID = '82000000-0000-0000-0000-000000000001'
const PUBLICATION_ID = '83000000-0000-0000-0000-000000000001'
const CANDIDATE_FILES = ['candidate.json', 'operator-publications.jsonl', 'operator-publication-sources.jsonl', 'source-registry.jsonl', 'exclusions.json', 'SHA256SUMS']
const REVIEW_FILES = ['reviewed-decisions.jsonl', 'reviewer-receipt.json', 'SHA256SUMS']
const PUBLICATION_KEYS = ['authority', 'candidate_id', 'candidate_inventory_sha256', 'category_id', 'company_id', 'condition_text', 'currentness', 'decision_digest', 'decision_input_sha256', 'description', 'eligibility_text', 'import_schema_version', 'limitation_codes', 'producer_id', 'review_inventory_sha256', 'reviewed_at', 'reviewed_candidate_digest', 'reviewer_id', 'reviewer_receipt_sha256', 'source_binding_digest', 'source_registry_input_sha256', 'title']
const SOURCE_KEYS = ['candidate_id', 'candidate_inventory_sha256', 'checked_at', 'company_id', 'decision_digest', 'decision_input_sha256', 'import_schema_version', 'ownership_scope', 'producer_id', 'record_digest', 'review_inventory_sha256', 'reviewed_at', 'reviewed_candidate_digest', 'reviewer_id', 'reviewer_receipt_sha256', 'rights_status', 'source_binding_digest', 'source_id', 'source_kind', 'source_registry_input_sha256', 'url']
const READBACK_PUBLICATION_KEYS = ['authority', 'category_id', 'condition_text', 'description', 'eligibility_text', 'limitation_codes', 'observed_at', 'publication_id', 'reviewed_at', 'revision', 'sources', 'title']
const READBACK_SOURCE_KEYS = ['checked_at', 'observed_at', 'source_id', 'source_kind', 'title', 'url']

function hash(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

function domainDigest(domain, value) {
  return hash(Buffer.concat([Buffer.from(domain), Buffer.from([0]), Buffer.from(canonical(value))]))
}

export function sha256Jsonl(rows) {
  return hash(Buffer.from(rows.map(row => `${canonical(row)}\n`).join('')))
}

function sha256Json(value) {
  return hash(Buffer.from(`${canonical(value)}\n`))
}

function exactKeys(value, keys, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || JSON.stringify(Object.keys(value).sort()) !== JSON.stringify([...keys].sort())) {
    throw new Error(`${label} contains an unexpected public field`)
  }
}

function requireSha(value, label) {
  if (!SHA256.test(value ?? '')) throw new Error(`${label} digest binding is invalid`)
  return value
}

function parseJsonl(raw) {
  if (!raw.endsWith('\n')) throw new Error('synthetic production artifact is not newline terminated')
  return raw.slice(0, -1).split('\n').filter(Boolean).map(line => JSON.parse(line))
}

function run(executable, args, cwd) {
  const result = spawnSync(executable, args, {
    cwd,
    encoding: 'utf8',
    shell: false,
    env: Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG', 'LC_ALL'].flatMap(name =>
      typeof process.env[name] === 'string' ? [[name, process.env[name]]] : [])),
    maxBuffer: 1024 * 1024,
  })
  if (result.status !== 0) throw new Error('synthetic operator benefit producer validation failed')
}

async function readArtifacts(root, names) {
  return Object.fromEntries(await Promise.all(names.map(async name => [name, await readFile(path.join(root, name))])))
}

function digestArgs(authority) {
  const retained = path.join(authority, 'retained')
  const files = {
    manifest: path.join(retained, 'retained-manifest.json'),
    leads: path.join(authority, 'public-leads.jsonl'),
    companies: path.join(authority, 'company-index.json'),
    registry: path.join(authority, 'source-registry.jsonl'),
  }
  return Promise.all(Object.values(files).map(file => readFile(file))).then(raw => ({
    files,
    args: [
      '--retained-root', retained, '--retained-manifest', files.manifest,
      '--retained-batch-id', 'synthetic-candidates', '--public-leads', files.leads,
      '--company-index', files.companies, '--source-registry', files.registry,
      '--retained-manifest-sha256', hash(raw[0]), '--public-leads-sha256', hash(raw[1]),
      '--company-index-sha256', hash(raw[2]), '--source-registry-sha256', hash(raw[3]),
    ],
  }))
}

function buildProjection(publication, sources) {
  const company = {
    company_id: publication.company_id,
    display_name: 'Task 12 synthetic employer',
    identity_label: '등록 사업자',
    industry: 'software',
    size_label: '분류 미확인',
    region: null,
    summary: null,
  }
  const operatorPublication = {
    publication_id: PUBLICATION_ID,
    category_id: publication.category_id,
    title: publication.title,
    description: publication.description,
    eligibility_text: publication.eligibility_text,
    condition_text: publication.condition_text,
    authority: publication.authority,
    revision: 1,
    observed_at: null,
    reviewed_at: publication.reviewed_at,
    limitation_codes: publication.limitation_codes,
    sources: sources.map(source => ({
      source_id: source.source_id,
      source_kind: source.source_kind,
      title: publication.title,
      url: source.url,
      observed_at: null,
      checked_at: source.checked_at,
    })),
  }
  return {
    search: {
      items: [{
        ...company,
        benefit_count: 0, official_count: 0, community_count: 0, categories: [],
        official_source_reviewed_count: publication.authority === 'official_source_reviewed' ? 1 : 0,
        operator_reviewed_count: publication.authority === 'operator_reviewed' ? 1 : 0,
        total_public_benefit_count: 1,
        public_benefit_categories: [publication.category_id],
      }],
      has_more: false, next_cursor: null, total: 1,
    },
    detail: { company, publications: [], claims: [], operator_publications: [operatorPublication] },
  }
}

export async function createSyntheticOperatorBenefitReleaseFixture(repoRoot) {
  const root = await mkdtemp(path.join(process.env.TMPDIR, 'operator-benefit-release-'))
  await chmod(root, 0o700)
  try {
    const authority = path.join(root, 'authority')
    run('python3', ['scripts/tests/build_operator_importer_fixture.py', 'inputs', '--root', authority], repoRoot)
    const { args: authorityArgs } = await digestArgs(authority)
    const parents = Object.fromEntries(['candidate', 'review', 'import'].map(name => [name, path.join(root, `${name}-parent`)]))
    for (const parent of Object.values(parents)) {
      await import('node:fs/promises').then(({ mkdir }) => mkdir(parent, { mode: 0o700 }))
    }
    const candidateDir = path.join(parents.candidate, 'candidate')
    run('python3', ['scripts/compile-operator-benefit-candidates.py', ...authorityArgs, '--output-parent', parents.candidate, '--output-leaf', 'candidate'], repoRoot)
    const decisions = path.join(authority, 'decisions.jsonl')
    run('python3', ['scripts/tests/build_operator_importer_fixture.py', 'decisions', '--root', authority, '--candidate', candidateDir, '--output', decisions], repoRoot)
    const decisionSha256 = hash(await readFile(decisions))
    const reviewDir = path.join(parents.review, 'receipt')
    const reviewArgs = ['--candidate-dir', candidateDir, ...authorityArgs, '--decisions', decisions,
      '--decisions-sha256', decisionSha256, '--producer-id', 'producer-alpha', '--reviewer-id', 'reviewer-beta',
      '--reviewed-at', '2026-11-25T00:00:00Z']
    run('python3', ['scripts/review-operator-benefit-candidates.py', ...reviewArgs, '--output-parent', parents.review, '--output-leaf', 'receipt'], repoRoot)
    const importDir = path.join(parents.import, 'bundle')
    run('python3', ['scripts/build-operator-benefit-import.py', ...reviewArgs, '--receipt-dir', reviewDir,
      '--output-parent', parents.import, '--output-leaf', 'bundle'], repoRoot)

    const candidateFiles = await readArtifacts(candidateDir, CANDIDATE_FILES)
    const reviewFiles = await readArtifacts(reviewDir, REVIEW_FILES)
    const batchRaw = await readFile(path.join(importDir, 'import-batch.json'))
    const itemsRaw = await readFile(path.join(importDir, 'reviewed-items.jsonl'))
    const publicationsRaw = await readFile(path.join(importDir, 'operator-publications.jsonl'))
    const sourcesRaw = await readFile(path.join(importDir, 'operator-publication-sources.jsonl'))
    const candidate = JSON.parse(candidateFiles['candidate.json'])
    const receipt = JSON.parse(reviewFiles['reviewer-receipt.json'])
    const batch = JSON.parse(batchRaw)
    const items = parseJsonl(itemsRaw.toString('utf8'))
    const publications = parseJsonl(publicationsRaw.toString('utf8'))
    const sources = parseJsonl(sourcesRaw.toString('utf8'))
    const projection = buildProjection(publications[0], sources)
    const sha256s = {
      importBatch: hash(batchRaw), reviewedItems: hash(itemsRaw),
      operatorPublications: hash(publicationsRaw), operatorPublicationSources: hash(sourcesRaw),
    }
    const chain = {
      candidate: {
        manifest: candidate,
        publications: parseJsonl(candidateFiles['operator-publications.jsonl'].toString('utf8')),
        publicationSources: parseJsonl(candidateFiles['operator-publication-sources.jsonl'].toString('utf8')),
        sourceRegistry: parseJsonl(candidateFiles['source-registry.jsonl'].toString('utf8')),
        descriptors: receipt.candidate_artifacts,
      },
      receipt: {
        ...receipt,
        document: receipt,
        candidateInventorySha256: receipt.candidate_inventory_sha256,
        reviewerReceiptSha256: hash(reviewFiles['reviewer-receipt.json']),
        reviewInventorySha256: batch.review_inventory_sha256,
        decisions: parseJsonl(reviewFiles['reviewed-decisions.jsonl'].toString('utf8')),
      },
      importBundle: {
        batch, items, publications, sources, sha256s,
        candidateInventorySha256: batch.candidate_inventory_sha256,
        reviewerReceiptSha256: batch.reviewer_receipt_sha256,
      },
      database: {
        batchId: BATCH_ID,
        importBatchSha256: sha256s.importBatch,
        reviewedItemsSha256: sha256s.reviewedItems,
        operatorPublicationsSha256: sha256s.operatorPublications,
        operatorPublicationSourcesSha256: sha256s.operatorPublicationSources,
        revisions: [{ candidate_id: publications[0].candidate_id, reviewed_item_id: REVIEWED_ITEM_ID, publication_id: PUBLICATION_ID, revision: 1 }],
        readBack: { batch_id: BATCH_ID, publications: projection.detail.operator_publications },
      },
      projections: projection,
    }
    return { root, chain, close: () => rm(root, { recursive: true, force: true }) }
  } catch (error) {
    await rm(root, { recursive: true, force: true })
    throw error
  }
}

function verifyCandidateBindings(chain) {
  const { candidate, receipt, importBundle } = chain
  exactKeys(candidate.manifest, ['artifacts', 'compiler_contract_sha256', 'compiler_contract_version', 'counts', 'input_authority_digests', 'retained_inventory_sha256', 'schema_version', 'status'], 'candidate manifest')
  if (candidate.manifest.status !== 'pending_independent_review' || candidate.publications.length < 1) throw new Error('candidate inventory must be nonempty')
  if (candidate.manifest.counts.publications !== candidate.publications.length
    || candidate.manifest.counts.publication_sources !== candidate.publicationSources.length
    || receipt.document.counts.candidates !== candidate.publications.length
    || receipt.document.counts.approved !== receipt.decisions.filter(row => row.decision === 'approved').length
    || sha256Json(receipt.document) !== receipt.reviewerReceiptSha256) {
    throw new Error('candidate and receipt inventory binding failed')
  }
  const inventory = domainDigest('operator-benefit-inventory-v1', candidate.descriptors)
  if (inventory !== receipt.candidateInventorySha256 || receipt.candidateInventorySha256 !== importBundle.candidateInventorySha256) {
    throw new Error('candidate inventory digest binding failed')
  }
  for (const row of candidate.publications) exactKeys(row, ['candidate_id', 'category_id', 'company_id', 'condition_text', 'currentness', 'description', 'eligibility_text', 'limitation_codes', 'source_eligibility', 'status', 'title'], 'candidate publication')
  const registry = new Map(candidate.sourceRegistry.map(row => [row.source_binding_id, row]))
  for (const publication of candidate.publications) {
    const linked = candidate.publicationSources.filter(row => row.candidate_id === publication.candidate_id)
      .map(row => registry.get(row.source_id)).sort((a, b) => Buffer.compare(Buffer.from(a.source_binding_id), Buffer.from(b.source_binding_id)))
    const sourceBindingDigest = domainDigest('operator-benefit-source-binding-v1', {
      source_registry_input_sha256: candidate.manifest.input_authority_digests.source_registry_sha256,
      sources: linked.map(row => ({ source_id: row.source_binding_id, record_digest: row.record_digest })),
    })
    const reviewedCandidateDigest = domainDigest('operator-benefit-reviewed-candidate-v1', {
      publication,
      source_rows: linked.map(row => ({ candidate_id: publication.candidate_id, source_id: row.source_binding_id })),
      authority: { source_eligibility: publication.source_eligibility, currentness: publication.currentness, limitation_codes: publication.limitation_codes },
    })
    const decision = receipt.decisions.find(row => row.candidate_id === publication.candidate_id)
    if (!decision || decision.source_binding_digest !== sourceBindingDigest || decision.reviewed_candidate_digest !== reviewedCandidateDigest) {
      throw new Error('candidate to independent receipt binding failed')
    }
    for (const row of [...importBundle.items, ...importBundle.publications, ...importBundle.sources].filter(row => row.candidate_id === publication.candidate_id)) {
      if (row.source_binding_digest !== sourceBindingDigest || row.reviewed_candidate_digest !== reviewedCandidateDigest) {
        throw new Error('receipt to import binding failed')
      }
    }
  }
}

function verifyImportAndDatabase(chain) {
  const { receipt, importBundle, database } = chain
  for (const row of importBundle.publications) exactKeys(row, PUBLICATION_KEYS, 'public import publication')
  for (const row of importBundle.sources) exactKeys(row, SOURCE_KEYS, 'public import source')
  const computed = {
    importBatch: sha256Json(importBundle.batch),
    reviewedItems: sha256Jsonl(importBundle.items),
    operatorPublications: sha256Jsonl(importBundle.publications),
    operatorPublicationSources: sha256Jsonl(importBundle.sources),
  }
  if (computed.importBatch !== importBundle.sha256s.importBatch
    || computed.reviewedItems !== importBundle.sha256s.reviewedItems
    || computed.operatorPublications !== importBundle.sha256s.operatorPublications
    || computed.operatorPublicationSources !== importBundle.sha256s.operatorPublicationSources
    || importBundle.reviewerReceiptSha256 !== receipt.reviewerReceiptSha256
    || importBundle.batch.reviewer_receipt_sha256 !== receipt.reviewerReceiptSha256) {
    throw new Error('import byte and receipt digest binding failed')
  }
  exactKeys(database, ['batchId', 'importBatchSha256', 'operatorPublicationSourcesSha256', 'operatorPublicationsSha256', 'readBack', 'reviewedItemsSha256', 'revisions'], 'database fixture')
  if (database.batchId !== BATCH_ID || database.importBatchSha256 !== importBundle.sha256s.importBatch
    || database.reviewedItemsSha256 !== importBundle.sha256s.reviewedItems
    || database.operatorPublicationsSha256 !== importBundle.sha256s.operatorPublications
    || database.operatorPublicationSourcesSha256 !== importBundle.sha256s.operatorPublicationSources) {
    throw new Error('import to database digest binding failed')
  }
  if (database.readBack.batch_id !== database.batchId || database.revisions.length !== importBundle.publications.length
    || database.readBack.publications.length !== database.revisions.length) throw new Error('database revision inventory binding failed')
  for (const [index, revision] of database.revisions.entries()) {
    exactKeys(revision, ['candidate_id', 'publication_id', 'reviewed_item_id', 'revision'], 'database revision')
    const imported = importBundle.publications[index]
    const readBack = database.readBack.publications[index]
    if (revision.candidate_id !== imported.candidate_id || revision.publication_id !== readBack.publication_id
      || revision.revision !== readBack.revision || revision.revision < 1) throw new Error('database revision ID binding failed')
  }
}

function verifyPublicProjection(chain) {
  exactKeys(chain.database.readBack, ['batch_id', 'publications'], 'database read-back')
  for (const publication of chain.database.readBack.publications) {
    exactKeys(publication, READBACK_PUBLICATION_KEYS, 'database public publication')
    for (const source of publication.sources) exactKeys(source, READBACK_SOURCE_KEYS, 'database public source')
  }
  try {
    decodeBenefitDirectoryPageV3(chain.projections.search, { pageSize: 20 })
    decodeBenefitCompanyDetailV3(chain.projections.detail, chain.projections.detail.company.company_id)
  } catch {
    throw new Error('actual v3 public projection decoder rejected synthetic read-back')
  }
  if (canonical(chain.database.readBack.publications) !== canonical(chain.projections.detail.operator_publications)) {
    throw new Error('database read-back to public projection binding failed')
  }
}

export function verifyOperatorBenefitRelease(chain) {
  if (!chain || typeof chain !== 'object') throw new Error('operator release chain is invalid')
  verifyCandidateBindings(chain)
  verifyImportAndDatabase(chain)
  verifyPublicProjection(chain)
  const counts = {
    candidates: chain.candidate.publications.length,
    decisions: chain.receipt.decisions.length,
    approved: chain.importBundle.items.length,
    publications: chain.importBundle.publications.length,
    sources: chain.importBundle.sources.length,
    revisions: chain.database.revisions.length,
  }
  if (Object.values(counts).some(count => !Number.isSafeInteger(count) || count < 1)) throw new Error('operator release recomputed counts must be positive')
  return {
    counts,
    browserProjectionDecoder: 'actual-v3-search-and-detail-decoders',
    candidateInventorySha256: requireSha(chain.receipt.candidateInventorySha256, 'candidate inventory'),
    reviewerReceiptSha256: requireSha(chain.receipt.reviewerReceiptSha256, 'reviewer receipt'),
    importBatchSha256: requireSha(chain.importBundle.sha256s.importBatch, 'import batch'),
    databaseRevisionIds: chain.database.revisions.map(row => row.publication_id),
  }
}

export async function verifyOperatorBenefitReleaseRepository(repoRoot) {
  const fixture = await createSyntheticOperatorBenefitReleaseFixture(path.resolve(repoRoot))
  try {
    return verifyOperatorBenefitRelease(fixture.chain)
  } finally {
    await fixture.close()
  }
}

async function main() {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const result = await verifyOperatorBenefitReleaseRepository(repoRoot)
  console.log(`Operator publication synthetic chain verified: ${result.counts.candidates} candidate, ${result.counts.approved} approved publication, ${result.counts.sources} public sources, ${result.counts.revisions} database revision; ${result.browserProjectionDecoder}.`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}
