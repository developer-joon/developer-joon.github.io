#!/usr/bin/env node

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, truncate, writeFile } from 'node:fs/promises'
import { lstatSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import test from 'node:test'
import { canonicalJsonBytes, verifyDataAtlasArtifact } from '../verify-data-atlas-artifacts.mjs'
import { renderCompanyEmployment, renderReportHref, resolveRepositoryHead, walkBoundedInventory } from './company_employment.mjs'
import { manifestSchema } from '../../community-app/src/dataAtlas/contracts.ts'

const root = path.resolve(import.meta.dirname, '../..')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const generatedAt = '2026-12-06T00:00:00Z'

function independentlyReadHead(repository) {
  const dotGit = path.join(repository, '.git')
  const dotGitStat = lstatSync(dotGit)
  const gitDirectory = dotGitStat.isDirectory() ? dotGit : path.resolve(repository, readFileSync(dotGit, 'utf8').match(/^gitdir: (.+)\n$/)[1])
  const head = readFileSync(path.join(gitDirectory, 'HEAD'), 'ascii')
  if (/^[a-f0-9]{40}\n$/.test(head)) return head.trim()
  const ref = head.match(/^ref: (refs\/[A-Za-z0-9._\/-]+)\n$/)[1]
  let common = gitDirectory
  try { common = path.resolve(gitDirectory, readFileSync(path.join(gitDirectory, 'commondir'), 'utf8').trim()) } catch (error) { if (error.code !== 'ENOENT') throw error }
  for (const base of [gitDirectory, common]) {
    try { return readFileSync(path.join(base, ...ref.split('/')), 'ascii').trim() } catch (error) { if (error.code !== 'ENOENT') throw error }
  }
  const matches = readFileSync(path.join(common, 'packed-refs'), 'ascii').split('\n').filter(line => line.endsWith(` ${ref}`))
  assert.equal(matches.length, 1)
  return matches[0].slice(0, 40)
}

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

const fixedFailure = result => assert.deepEqual([result.status, result.stdout, result.stderr], [1, '', 'company-employment-renderer: rendering-failed\n'])
const cleanOwnedResidue = async parent => assert.deepEqual((await readdir(parent)).filter(name => name.startsWith('.company-employment-')), [])

test('report href deterministically encodes the query value and escapes the complete attribute URL', () => {
  assert.equal(renderReportHref('20991231000001'), 'https://dart.fss.or.kr/dsaf001/main.do?rcpNo=20991231000001')
  assert.equal(renderReportHref('"& hostile'), 'https://dart.fss.or.kr/dsaf001/main.do?rcpNo=%22%26%20hostile')
})

test('repository HEAD resolver handles detached, loose, packed, and linked-worktree metadata', async t => {
  const commitA = '1'.repeat(40), commitB = '2'.repeat(40)
  await t.test('detached HEAD', async () => {
    const temp = await mkdtemp(path.join(os.tmpdir(), 'renderer-head-'))
    try { const repo=path.join(temp,'repo'); await mkdir(path.join(repo,'.git'),{recursive:true}); await writeFile(path.join(repo,'.git/HEAD'),`${commitA}\n`); assert.equal(resolveRepositoryHead(repo),commitA) }
    finally { await rm(temp,{recursive:true,force:true}) }
  })
  await t.test('symbolic loose ref', async () => {
    const temp = await mkdtemp(path.join(os.tmpdir(), 'renderer-head-'))
    try { const repo=path.join(temp,'repo'); await mkdir(path.join(repo,'.git/refs/heads'),{recursive:true}); await writeFile(path.join(repo,'.git/HEAD'),'ref: refs/heads/main\n'); await writeFile(path.join(repo,'.git/refs/heads/main'),`${commitB}\n`); await writeFile(path.join(repo,'.git/packed-refs'),'malformed\n'); assert.equal(resolveRepositoryHead(repo),commitB) }
    finally { await rm(temp,{recursive:true,force:true}) }
  })
  await t.test('symbolic packed ref', async () => {
    const temp = await mkdtemp(path.join(os.tmpdir(), 'renderer-head-'))
    try { const repo=path.join(temp,'repo'); await mkdir(path.join(repo,'.git'),{recursive:true}); await writeFile(path.join(repo,'.git/HEAD'),'ref: refs/heads/main\n'); await writeFile(path.join(repo,'.git/packed-refs'),`# pack-refs with: sorted\n\n${commitA} refs/heads/main\n# unrelated metadata\n${commitB} refs/tags/v1\n^${'3'.repeat(40)}\n${commitB} refs/heads/other\n`); assert.equal(resolveRepositoryHead(repo),commitA) }
    finally { await rm(temp,{recursive:true,force:true}) }
  })
  await t.test('real packed refs with an unrelated annotated tag', async () => {
    const temp = await mkdtemp(path.join(os.tmpdir(), 'renderer-head-git-'))
    try {
      const repo = path.join(temp, 'repo')
      const git = (...args) => spawnSync('git', args, { cwd: repo, encoding: 'utf8' })
      await mkdir(repo)
      assert.equal(git('init', '-b', 'main').status, 0)
      assert.equal(git('config', 'user.name', 'Renderer Test').status, 0)
      assert.equal(git('config', 'user.email', 'renderer@example.invalid').status, 0)
      assert.equal(git('commit', '--allow-empty', '-m', 'fixture').status, 0)
      assert.equal(git('tag', '-a', 'v1', '-m', 'fixture tag').status, 0)
      const expected = git('rev-parse', 'HEAD').stdout.trim()
      assert.equal(git('pack-refs', '--all').status, 0)
      assert.match(await readFile(path.join(repo, '.git/packed-refs'), 'ascii'), /\n\^[a-f0-9]{40}\n/)
      assert.equal(resolveRepositoryHead(repo), expected)
    } finally { await rm(temp,{recursive:true,force:true}) }
  })
  await t.test('linked worktree common loose ref', async () => {
    const temp = await mkdtemp(path.join(os.tmpdir(), 'renderer-head-'))
    try {
      const repo=path.join(temp,'repo'), common=path.join(temp,'main.git'), gitdir=path.join(common,'worktrees/w1')
      await mkdir(repo); await mkdir(path.join(common,'refs/heads'),{recursive:true}); await mkdir(gitdir,{recursive:true})
      await writeFile(path.join(repo,'.git'),'gitdir: ../main.git/worktrees/w1\n'); await writeFile(path.join(gitdir,'commondir'),'../..\n')
      await writeFile(path.join(gitdir,'HEAD'),'ref: refs/heads/main\n'); await writeFile(path.join(common,'refs/heads/main'),`${commitB}\n`)
      assert.equal(resolveRepositoryHead(repo),commitB)
    } finally { await rm(temp,{recursive:true,force:true}) }
  })
  await t.test('linked worktree common packed ref', async () => {
    const temp = await mkdtemp(path.join(os.tmpdir(), 'renderer-head-'))
    try {
      const repo=path.join(temp,'repo'), common=path.join(temp,'main.git'), gitdir=path.join(common,'worktrees/w1')
      await mkdir(repo); await mkdir(gitdir,{recursive:true}); await writeFile(path.join(repo,'.git'),`gitdir: ${gitdir}\n`)
      await writeFile(path.join(gitdir,'commondir'),'../..\n'); await writeFile(path.join(gitdir,'HEAD'),'ref: refs/heads/main\n')
      await writeFile(path.join(common,'packed-refs'),`# pack-refs with: peeled fully-peeled sorted \n${commitA} refs/heads/main\n`)
      assert.equal(resolveRepositoryHead(repo),commitA)
    } finally { await rm(temp,{recursive:true,force:true}) }
  })
})

test('repository HEAD resolver rejects malformed, ambiguous, symlinked, and oversized metadata', async t => {
  const commit = '3'.repeat(40)
  const run = async (name, setup) => t.test(name, async () => {
    const temp=await mkdtemp(path.join(os.tmpdir(),'renderer-head-bad-'))
    try { const repo=path.join(temp,'repo'); await mkdir(path.join(repo,'.git'),{recursive:true}); await setup(repo,temp); assert.throws(()=>resolveRepositoryHead(repo),/rendering-failed/) }
    finally { await rm(temp,{recursive:true,force:true}) }
  })
  await run('malformed HEAD', async repo => writeFile(path.join(repo,'.git/HEAD'),'ref: ../escape\n'))
  await run('missing symbolic ref', async repo => writeFile(path.join(repo,'.git/HEAD'),'ref: refs/heads/missing\n'))
  await run('oversized HEAD', async repo => writeFile(path.join(repo,'.git/HEAD'),'x'.repeat(4097)))
  await run('oversized packed refs', async repo => { await writeFile(path.join(repo,'.git/HEAD'),'ref: refs/heads/main\n'); await writeFile(path.join(repo,'.git/packed-refs'),'x'.repeat(4*1024*1024+1)) })
  await run('duplicate packed target', async repo => { await writeFile(path.join(repo,'.git/HEAD'),'ref: refs/heads/main\n'); await writeFile(path.join(repo,'.git/packed-refs'),`${commit} refs/heads/main\n${'4'.repeat(40)} refs/heads/main\n`) })
  await run('orphan peeled packed line', async repo => { await writeFile(path.join(repo,'.git/HEAD'),'ref: refs/heads/main\n'); await writeFile(path.join(repo,'.git/packed-refs'),`^${'4'.repeat(40)}\n${commit} refs/heads/main\n`) })
  await run('multiple peeled packed lines', async repo => { await writeFile(path.join(repo,'.git/HEAD'),'ref: refs/heads/main\n'); await writeFile(path.join(repo,'.git/packed-refs'),`${commit} refs/heads/main\n${'4'.repeat(40)} refs/tags/v1\n^${'5'.repeat(40)}\n^${'6'.repeat(40)}\n`) })
  await run('malformed peeled object id', async repo => { await writeFile(path.join(repo,'.git/HEAD'),'ref: refs/heads/main\n'); await writeFile(path.join(repo,'.git/packed-refs'),`${commit} refs/heads/main\n${'4'.repeat(40)} refs/tags/v1\n^${'5'.repeat(39)}g\n`) })
  await run('peeled line after branch', async repo => { await writeFile(path.join(repo,'.git/HEAD'),'ref: refs/heads/main\n'); await writeFile(path.join(repo,'.git/packed-refs'),`${commit} refs/heads/main\n^${'4'.repeat(40)}\n`) })
  await run('ambiguous worktree and common loose refs', async (repo,temp) => { const common=path.join(temp,'main.git'),gitdir=path.join(common,'worktrees/w1'); await rm(path.join(repo,'.git'),{recursive:true}); await mkdir(path.join(gitdir,'refs/heads'),{recursive:true}); await mkdir(path.join(common,'refs/heads'),{recursive:true}); await writeFile(path.join(repo,'.git'),`gitdir: ${gitdir}\n`); await writeFile(path.join(gitdir,'commondir'),'../..\n'); await writeFile(path.join(gitdir,'HEAD'),'ref: refs/heads/main\n'); await writeFile(path.join(gitdir,'refs/heads/main'),`${commit}\n`); await writeFile(path.join(common,'refs/heads/main'),`${commit}\n`) })
  await run('peeled packed entry', async repo => { await writeFile(path.join(repo,'.git/HEAD'),'ref: refs/tags/v1\n'); await writeFile(path.join(repo,'.git/packed-refs'),`${commit} refs/tags/v1\n^${'4'.repeat(40)}\n`) })
  await run('tag-only packed entry', async repo => { await writeFile(path.join(repo,'.git/HEAD'),'ref: refs/tags/v1\n'); await writeFile(path.join(repo,'.git/packed-refs'),`${commit} refs/tags/v1\n`) })
  await run('unexpected packed line', async repo => { await writeFile(path.join(repo,'.git/HEAD'),'ref: refs/heads/main\n'); await writeFile(path.join(repo,'.git/packed-refs'),`${commit}  refs/heads/main\n`) })
  await run('symlinked loose ref', async (repo,temp) => { await writeFile(path.join(repo,'.git/HEAD'),'ref: refs/heads/main\n'); await mkdir(path.join(repo,'.git/refs/heads'),{recursive:true}); const outside=path.join(temp,'outside'); await writeFile(outside,`${commit}\n`); await symlink(outside,path.join(repo,'.git/refs/heads/main')) })
})

test('bounded inventory streams entries, counts empty directories, and closes on read failure', async () => {
  const temp=await mkdtemp(path.join(os.tmpdir(),'renderer-inventory-'))
  try {
    await mkdir(path.join(temp,'empty-a')); await mkdir(path.join(temp,'empty-b')); await writeFile(path.join(temp,'a'),'a'); await writeFile(path.join(temp,'b'),'b')
    const exact=walkBoundedInventory(temp,{maxEntries:4,maxDepth:4,maxTotalBytes:2})
    assert.deepEqual(exact,{files:['a','b'],directories:['empty-a','empty-b'],totalBytes:2,entries:4})
    assert.throws(()=>walkBoundedInventory(temp,{maxEntries:3,maxDepth:4,maxTotalBytes:2}),/rendering-failed/)
    let closed=false
    const injected=()=>({readSync(){throw new Error('injected-read')},closeSync(){closed=true;throw new Error('injected-close')}})
    assert.throws(()=>walkBoundedInventory(temp,{maxEntries:4,maxDepth:4,maxTotalBytes:2,opendir:injected}),/injected-read/)
    assert.equal(closed,true)
    assert.doesNotMatch(await readFile(path.join(root,'scripts/renderers/company_employment.mjs'),'utf8'),/readdirSync/)
  } finally { await rm(temp,{recursive:true,force:true}) }
})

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
    assert.equal(manifest.generatorCommit, sha(Buffer.from(independentlyReadHead(root), 'ascii')))
    const receipt = JSON.parse(await readFile(path.join(f.output, 'verification/receipt.json')))
    assert.equal(manifestSchema.safeParse(manifest).success, true)
    assert.equal(Number.isSafeInteger(receipt.performance.peakMemoryBytes), true)
    assert.ok(receipt.performance.peakMemoryBytes > 0 && receipt.performance.peakMemoryBytes <= 512 * 1024 * 1024)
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

test('PATH-first fake git is never invoked and manifest binds the real repository HEAD', async () => {
  const f=await fixture()
  try {
    const bin=path.join(f.temp,'bin'), sentinel=path.join(f.temp,'git-invoked')
    await mkdir(bin); const fake=path.join(bin,'git')
    await writeFile(fake,`#!/bin/sh\n: > "${sentinel}"\n/bin/sleep 30\n`); await chmod(fake,0o700)
    const result=spawnSync(process.execPath,['scripts/renderers/company_employment.mjs','--input',f.input,'--output',f.output,
      '--generated-at',generatedAt,'--previous-dataset-version','2026-12-04'],{cwd:root,env:{...process.env,PATH:`${bin}:${process.env.PATH}`},encoding:'utf8',timeout:5000})
    assert.deepEqual([result.status,result.signal,result.stdout,result.stderr],[0,null,'',''])
    await assert.rejects(lstat(sentinel))
    const manifest=JSON.parse(await readFile(path.join(f.output,'manifest.json')))
    assert.equal(manifest.generatorCommit,sha(Buffer.from(independentlyReadHead(root),'ascii')))
  } finally { await rm(f.temp,{recursive:true,force:true}) }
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
    const projection = { companyId:shard.records[0].companyId, reportId:shard.records[0].reportId,
      correctedReportId:shard.records[0].correctedReportId, employees:shard.records[0].employees }
    shard.records[0].projectionSha256 = sha(canonicalJsonBytes(projection))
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

test('rejects a fully rebound Task13a candidate with an injected report identifier before output', async () => {
  const f = await fixture()
  try {
    const hostile = '20991231000001" onmouseover="alert(1)'
    const shardPath = path.join(f.input, 'shards/0000.json')
    const lineagePath = path.join(f.input, 'compilation/lineage-receipt.json')
    const shard = JSON.parse(await readFile(shardPath))
    const lineage = JSON.parse(await readFile(lineagePath))
    shard.records[0].reportId = hostile
    shard.records[0].projectionSha256 = sha(canonicalJsonBytes({
      companyId: shard.records[0].companyId, reportId: hostile,
      correctedReportId: shard.records[0].correctedReportId, employees: shard.records[0].employees,
    }))
    lineage.records[0].currentReportId = hostile
    await writeFile(shardPath, `${JSON.stringify(shard)}\n`)
    await writeFile(lineagePath, `${JSON.stringify(lineage)}\n`)

    const result = render(f.input, f.output)
    fixedFailure(result)
    assert.equal(result.stderr.includes(hostile), false)
    await assert.rejects(lstat(f.output))
    await cleanOwnedResidue(path.dirname(f.output))
  } finally { await rm(f.temp, { recursive: true, force: true }) }
})

test('generated-at acceptance is identical to the Task5 manifest timestamp contract', async () => {
  const f = await fixture()
  try {
    const corpus = [
      '2024-02-29T23:59:59Z', '2026-01-01T00:00:00+23:59', '2026-01-01T00:00:00.123456789012345678Z',
      '2026-02-30T00:00:00Z', '2026-01-01T24:00:00Z', '2026-01-01T00:00:00+24:00',
      '2026-01-01T00:00:00+01', '2026-01-01T00:00:00.1234567890123456789Z',
    ]
    for (const [index, timestamp] of corpus.entries()) {
      const expected = manifestSchema.safeParse({
        schemaVersion: 'manifest-v1', service: 'company-employment', datasetVersion: 'v', generatedAt: timestamp,
        sourceObservedAt: null, sources: ['s'], scopeText: 's', coverage: [], exclusions: [], freshnessPolicy: { staleAfterDays: 1, expireAfterDays: 2 },
        releaseState: 'available', freshnessState: 'fresh', recordCount: 0, schemaSha256: 'a'.repeat(64), generatorVersion: 'v',
        generatorCommit: 'b'.repeat(64), previousDatasetVersion: null, files: [], pages: [],
      }).success
      const output = f.output
      const result = spawnSync(process.execPath, ['scripts/renderers/company_employment.mjs', '--input', f.input, '--output', output,
        '--generated-at', timestamp, '--previous-dataset-version', '2026-12-04'], { cwd: root, env: process.env, encoding: 'utf8' })
      assert.equal(result.status === 0, expected, timestamp)
      if (!expected) fixedFailure(result)
      await rm(output, { recursive: true, force: true })
    }
  } finally { await rm(f.temp, { recursive: true, force: true }) }
})

test('checked schema, lineage, index, shard, path types, and preparse budgets fail closed', async t => {
  const cases = [
    ['checked schema bytes', async f => writeFile(path.join(f.input, 'schemas/company-employment-v1.schema.json'), '{}\n')],
    ['missing lineage', async f => rm(path.join(f.input, 'compilation/lineage-receipt.json'))],
    ['lineage cross binding', async f => { const p=path.join(f.input,'compilation/lineage-receipt.json'); const v=JSON.parse(await readFile(p)); v.currentDatasetVersion='other'; await writeFile(p,`${JSON.stringify(v)}\n`) }],
    ['lineage record tamper', async f => { const p=path.join(f.input,'compilation/lineage-receipt.json'); const v=JSON.parse(await readFile(p)); v.records[0].currentReportId='tampered'; await writeFile(p,`${JSON.stringify(v)}\n`) }],
    ['lineage orphan', async f => { const p=path.join(f.input,'compilation/lineage-receipt.json'); const v=JSON.parse(await readFile(p)); v.records.push(structuredClone(v.records[0])); await writeFile(p,`${JSON.stringify(v)}\n`) }],
    ['index coverage', async f => { const p=path.join(f.input,'search-index.json'); const v=JSON.parse(await readFile(p)); v.records=[]; await writeFile(p,`${JSON.stringify(v)}\n`) }],
    ['record projection hash', async f => { const p=path.join(f.input,'shards/0000.json'); const v=JSON.parse(await readFile(p)); v.records[0].projectionSha256='0'.repeat(64); await writeFile(p,`${JSON.stringify(v)}\n`) }],
    ['shard ordering', async f => { const p=path.join(f.input,'shards/0000.json'); const v=JSON.parse(await readFile(p)); v.records.push(structuredClone(v.records[0])); await writeFile(p,`${JSON.stringify(v)}\n`) }],
    ['symlink leaf', async f => { const p=path.join(f.input,'search-index.json'); const b=await readFile(p); const outside=path.join(f.temp,'outside.json'); await rm(p); await writeFile(outside,b); await symlink(outside,p) }],
    ['symlink ancestor', async f => { const p=path.join(f.input,'shards'); await rm(p,{recursive:true}); await symlink(path.join(f.input,'schemas'),p) }],
    ['per-file oversize', async f => truncate(path.join(f.input,'search-index.json'),32*1024*1024+1)],
    ['aggregate oversize', async f => { for (const p of ['search-index.json','shards/0000.json','schemas/company-employment-v1.schema.json','compilation/lineage-receipt.json']) await truncate(path.join(f.input,p),20*1024*1024) }],
  ]
  for (const [name, mutate] of cases) await t.test(name, async () => {
    const f=await fixture(); try { await mutate(f); const result=render(f.input,f.output); fixedFailure(result); await assert.rejects(lstat(f.output)); await cleanOwnedResidue(path.dirname(f.output)) } finally { await rm(f.temp,{recursive:true,force:true}) }
  })
  await t.test('FIFO is rejected without hanging', async () => {
    const f=await fixture(); try { const p=path.join(f.input,'search-index.json'); await rm(p); assert.equal(spawnSync('mkfifo',[p]).status,0); const result=spawnSync(process.execPath,['scripts/renderers/company_employment.mjs','--input',f.input,'--output',f.output,'--generated-at',generatedAt,'--previous-dataset-version','2026-12-04'],{cwd:root,encoding:'utf8',timeout:2000}); assert.equal(result.signal,null); fixedFailure(result) } finally { await rm(f.temp,{recursive:true,force:true}) }
  })
})

test('precommit failures remove every owned stage and probe', async () => {
  for (const fault of ['write','fsync','helper']) {
    const f=await fixture()
    try { const result=render(f.input,f.output,[],{...process.env,DATA_ATLAS_RENDERER_TEST_FAULT:fault}); fixedFailure(result); await assert.rejects(lstat(f.output)); await cleanOwnedResidue(path.dirname(f.output)) }
    finally { await rm(f.temp,{recursive:true,force:true}) }
  }
})

test('rename helper returns fixed silent codes and never replaces a destination', async () => {
  const parent=await mkdtemp(path.join(os.tmpdir(),'company-employment-helper-')); await chmod(parent,0o700)
  try {
    const helper=path.join(root,'scripts/renderers/rename_noreplace.py')
    const invalid=spawnSync('/usr/bin/python3',[helper,'relative','relative2'],{encoding:'utf8'})
    assert.deepEqual([invalid.status,invalid.stdout,invalid.stderr],[12,'',''])
    const source=path.join(parent,`.company-employment-stage-${'a'.repeat(32)}`), destination=path.join(parent,'v-rendered')
    await mkdir(source); await mkdir(destination,{mode:0o711})
    const exists=spawnSync('/usr/bin/python3',[helper,source,destination],{encoding:'utf8'})
    assert.deepEqual([exists.status,exists.stdout,exists.stderr],[10,'',''])
    assert.equal((await lstat(source)).isDirectory(),true)
    assert.equal((await lstat(destination)).mode & 0o777,0o711)
  } finally { await rm(parent,{recursive:true,force:true}) }
})

test('deterministic performance injection fails closed above the lifecycle memory policy', async () => {
  const f = await fixture()
  try {
    assert.throws(() => renderCompanyEmployment({ input:f.input, output:f.output, generatedAt, previousDatasetVersion:'2026-12-04',
      measurePerformance:()=>({durationMs:1,peakMemoryBytes:512*1024*1024+1}) }), /rendering-failed/)
    await assert.rejects(lstat(f.output))
    await cleanOwnedResidue(path.dirname(f.output))
  } finally { await rm(f.temp,{recursive:true,force:true}) }
})

test('atomic no-replace preserves an empty foreign directory created at commit', async () => {
  const f=await fixture()
  try {
    const result=render(f.input,f.output,[],{...process.env,DATA_ATLAS_RENDERER_TEST_HOOK:'create-output-before-commit'})
    fixedFailure(result)
    const foreign=await lstat(f.output)
    assert.equal(foreign.isDirectory(),true)
    assert.equal(foreign.mode & 0o777,0o711)
    assert.deepEqual(await readdir(f.output),[])
    await cleanOwnedResidue(path.dirname(f.output))
  } finally { await rm(f.temp,{recursive:true,force:true}) }
})

test('secret sentinels never reach stderr or a failed output tree', async () => {
  const f=await fixture()
  try { await writeFile(path.join(f.input,'search-index.json'),'SECRET_RENDERER_SENTINEL'); const result=render(f.input,f.output); fixedFailure(result); assert.equal(result.stderr.includes('SECRET_RENDERER_SENTINEL'),false); await assert.rejects(lstat(f.output)) }
  finally { await rm(f.temp,{recursive:true,force:true}) }
})

test('no-clobber publication permits exactly one concurrent renderer', async () => {
  const f = await fixture()
  try {
    const args = ['scripts/renderers/company_employment.mjs', '--input', f.input, '--output', f.output,
      '--generated-at', generatedAt, '--previous-dataset-version', '2026-12-04']
    const run = () => new Promise(resolve => { const child = spawn(process.execPath, args, { cwd: root, stdio:['ignore','pipe','pipe'] }); let stdout='',stderr=''; child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8'); child.stdout.on('data',value=>{stdout+=value}); child.stderr.on('data',value=>{stderr+=value}); child.on('exit', code => resolve([code,stdout,stderr])) })
    const results = await Promise.all([run(), run()])
    assert.deepEqual(results.sort((left,right)=>left[0]-right[0]), [[0,'',''],[1,'','company-employment-renderer: rendering-failed\n']])
    assert.ok((await files(f.output)).includes('manifest.json'))
    await cleanOwnedResidue(path.dirname(f.output))
  } finally { await rm(f.temp, { recursive: true, force: true }) }
})
