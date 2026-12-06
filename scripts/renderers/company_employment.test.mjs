#!/usr/bin/env node

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import test from 'node:test'
import { canonicalJsonBytes, verifyDataAtlasArtifact } from '../verify-data-atlas-artifacts.mjs'

const root = path.resolve(import.meta.dirname, '../..')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const generatedAt = '2026-12-06T00:00:00Z'

async function fixture() {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'company-employment-renderer-'))
  await chmod(temp, 0o700)
  const input = path.join(temp, 'data-atlas-candidates/company-employment/2026-12-05')
  const output = path.join(temp, 'data-atlas-candidates/company-employment/2026-12-05-rendered')
  await mkdir(path.dirname(input), { recursive: true, mode: 0o700 })
  const ledger = path.join(root, 'scripts/fixtures/data-atlas/opendart/synthetic-previous-ledger.json')
  const previous = path.join(root, 'scripts/fixtures/data-atlas/opendart/previous/synthetic-previous-employment-shard.json')
  const fixturePath = path.join(root, 'scripts/fixtures/data-atlas/opendart/employees-response-linked.json')
  const args = ['scripts/data_atlas/opendart_employees.py', '--fixture', fixturePath, '--identity-ledger', ledger,
    '--identity-ledger-sha256', sha(await readFile(ledger)), '--previous-employment-shard', previous,
    '--previous-employment-shard-sha256', sha(await readFile(previous)), '--output', input, '--accept-synthetic-input']
  const compiled = spawnSync('python3', args, { cwd: root, env: { ...process.env, TMPDIR: temp }, encoding: 'utf8' })
  assert.equal(compiled.status, 0, compiled.stderr)
  return { temp, input, output }
}

function render(input, output, extra = [], env = process.env) {
  return spawnSync(process.execPath, ['scripts/renderers/company_employment.mjs', '--input', input, '--output', output,
    '--generated-at', generatedAt, '--previous-dataset-version', '2026-12-04', ...extra], { cwd: root, env, encoding: 'utf8' })
}

async function files(rootPath) {
  const found = []
  async function walk(relative = '') {
    for (const entry of await readdir(path.join(rootPath, relative), { withFileTypes: true })) {
      const next = relative ? `${relative}/${entry.name}` : entry.name
      if (entry.isDirectory()) await walk(next); else found.push(next)
    }
  }
  await walk(); return found.sort()
}

test('production CLI renders the Task13a candidate into a deterministic finalized tree', async () => {
  const f = await fixture()
  try {
    const result = render(f.input, f.output)
    assert.deepEqual([result.status, result.stdout, result.stderr], [0, '', ''])
    const inventory = await files(f.output)
    assert.deepEqual(inventory, [
      'manifest.json', 'pages/benefits/company/KR-BIZ-9000000001/index.html', 'schemas/company-employment-v1.schema.json',
      'search-index.json', 'shards/0000.json', 'verification/lineage-receipt.json', 'verification/receipt.json',
    ])
    assert.equal((await readFile(path.join(f.output, 'verification/lineage-receipt.json'))).equals(
      await readFile(path.join(f.input, 'compilation/lineage-receipt.json'))), true)
    const shard = JSON.parse(await readFile(path.join(f.output, 'shards/0000.json')))
    const index = JSON.parse(await readFile(path.join(f.output, 'search-index.json')))
    const manifest = JSON.parse(await readFile(path.join(f.output, 'manifest.json')))
    const htmlBytes = await readFile(path.join(f.output, manifest.pages[0].path))
    const html = htmlBytes.toString('utf8')
    const record = shard.records[0]
    assert.match(html, /<h1>KR-BIZ-9000000001<\/h1>/)
    for (const text of ['금융감독원 전자공시시스템 OpenDART 직원 현황', record.companyId, record.reportId,
      record.reportPeriodStart, record.reportPeriodEnd, record.sourceObservedAt, '1인 평균 급여액',
      '개인 연봉이나 입사 초봉이 아닙니다', '공시 제출인의 책임', '정확성·완전성', '수집 범위', '지원하지 않는 항목']) assert.ok(html.includes(text), text)
    assert.ok(html.includes(`https://dart.fss.or.kr/dsaf001/main.do?rcpNo=${record.reportId}`))
    assert.equal(manifest.pages[0].recordSha256, sha(canonicalJsonBytes(record)))
    assert.equal(manifest.pages[0].htmlSha256, sha(htmlBytes))
    assert.equal(manifest.pages[0].recordId, record.id)
    assert.equal(manifest.files.some(file => file.path.includes('lineage-receipt')), false)
    assert.equal(index.records[0].label, 'KR-BIZ-9000000001')
    assert.deepEqual(manifest.sources, ['opendart-employees'])
    assert.equal(manifest.previousDatasetVersion, '2026-12-04')
    assert.equal(manifest.recordCount, 1)
    assert.equal(manifest.releaseState, 'available')
    assert.equal(manifest.freshnessState, 'fresh')
    assert.match(manifest.generatorCommit, /^[a-f0-9]{64}$/)
    assert.equal(manifest.generatorCommit, sha(Buffer.from(spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout.trim(), 'ascii')))
    const receipt = JSON.parse(await readFile(path.join(f.output, 'verification/receipt.json')))
    assert.equal(receipt.manifestSha256, sha(await readFile(path.join(f.output, 'manifest.json'))))
    assert.deepEqual(receipt.totals, { files: manifest.files.length, pages: 1, records: 1,
      bytes: manifest.files.reduce((sum, file) => sum + file.byteCount, 0) })

    const parent = path.dirname(f.output)
    const decisionBytes = Buffer.from(`${JSON.stringify({ schemaVersion: 'source-decision-set-v1', service: 'company-employment', generatedAt,
      entries: [{ sourceId: 'opendart-employees', decisionPath: path.join(f.temp, 'decisions/opendart.json'), decisionSha256: 'd'.repeat(64) }] })}\n`)
    await writeFile(path.join(parent, 'source-decision-set.json'), decisionBytes)
    const pins = []
    for (const relative of inventory) pins.push({ path: relative, sha256: sha(await readFile(path.join(f.output, ...relative.split('/')))) })
    const manifestBytes = await readFile(path.join(f.output, 'manifest.json'))
    const receiptBytes = await readFile(path.join(f.output, 'verification/receipt.json'))
    const candidate = { schemaVersion: 'candidate-v1', service: 'company-employment', datasetVersion: manifest.datasetVersion, generatedAt,
      sources: ['opendart-employees'], sourceDecisionSetSha256: sha(decisionBytes), manifestPath: 'manifest.json', manifestSha256: sha(manifestBytes),
      verifierReceiptPath: 'verification/receipt.json', verifierReceiptSha256: sha(receiptBytes), files: pins }
    await writeFile(path.join(parent, 'candidate-v1.json'), `${JSON.stringify(candidate)}\n`)
    assert.deepEqual(await verifyDataAtlasArtifact(f.output), receipt)
  } finally { await rm(f.temp, { recursive: true, force: true }) }
})

test('renders value statuses distinctly and escapes all record and index text', async () => {
  const f = await fixture()
  try {
    const shardPath = path.join(f.input, 'shards/0000.json')
    const indexPath = path.join(f.input, 'search-index.json')
    const shard = JSON.parse(await readFile(shardPath))
    const index = JSON.parse(await readFile(indexPath))
    index.records[0].label = '<script>alert(1)</script>'
    const row = shard.records[0].employees[0]
    row.businessSegment = '<img src=x onerror=alert(1)>'
    row.employeeCount = { status: 'reported_zero', value: 0, unit: 'people', sourceRefs: ['opendart-employees'] }
    row.averageTenureYears = { status: 'missing', value: null, unit: null, sourceRefs: [] }
    row.annualPayroll = { status: 'withheld', value: null, unit: null, sourceRefs: [] }
    row.averageAnnualPay = { status: 'invalid', value: null, unit: null, sourceRefs: [] }
    await writeFile(shardPath, `${JSON.stringify(shard)}\n`)
    await writeFile(indexPath, `${JSON.stringify(index)}\n`)
    const result = render(f.input, f.output)
    assert.equal(result.status, 0, result.stderr)
    const html = await readFile(path.join(f.output, 'pages/benefits/company/KR-BIZ-9000000001/index.html'), 'utf8')
    assert.ok(html.includes('<h1>&lt;script&gt;alert(1)&lt;/script&gt;</h1>'))
    assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'))
    assert.doesNotMatch(html, /<script|<img/i)
    for (const value of ['>0명<', '미공시', '비공개', '유효하지 않음']) assert.ok(html.includes(value), value)
  } finally { await rm(f.temp, { recursive: true, force: true }) }
})

test('rejects malformed CLI and invalid inputs with one fixed error and no output', async () => {
  const f = await fixture()
  try {
    for (const args of [
      ['--generated-at', generatedAt], ['--input', f.input], ['positional'], ['--input', f.input],
    ]) {
      const result = render(f.input, f.output, args)
      assert.deepEqual([result.status, result.stdout, result.stderr], [1, '', 'company-employment-renderer: rendering-failed\n'])
      await rm(f.output, { recursive: true, force: true })
    }
    await writeFile(path.join(f.input, 'extra.json'), '{}')
    const result = render(f.input, f.output)
    assert.deepEqual([result.status, result.stderr], [1, 'company-employment-renderer: rendering-failed\n'])
  } finally { await rm(f.temp, { recursive: true, force: true }) }
})

test('no-clobber publication permits exactly one concurrent renderer', async () => {
  const f = await fixture()
  try {
    const args = ['scripts/renderers/company_employment.mjs', '--input', f.input, '--output', f.output,
      '--generated-at', generatedAt, '--previous-dataset-version', '2026-12-04']
    const run = () => new Promise(resolve => { const child = spawn(process.execPath, args, { cwd: root }); child.on('exit', code => resolve(code)) })
    assert.deepEqual((await Promise.all([run(), run()])).sort(), [0, 1])
    assert.ok((await files(f.output)).includes('manifest.json'))
  } finally { await rm(f.temp, { recursive: true, force: true }) }
})
