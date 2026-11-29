#!/usr/bin/env node

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { access, chmod, link, lstat, mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  createSyntheticOperatorBenefitReleaseFixture,
  reconcileDecodedBenefitProjections,
  resolvePythonExecutable,
  runOperatorVerifierProcessForTest,
  verifyOperatorBenefitRelease,
  verifyOperatorBenefitReleaseBoundaryForTest,
  verifyOperatorBenefitReleaseRepository,
  verifyEvidenceAuthorityV3Release,
} from './verify-operator-benefit-release.mjs'
import { verifyOperatorBenefitV3ReleaseDescriptor } from './operator-benefit-v3-release-descriptor.mjs'
import {
  decodeBenefitCompanyDetailV3,
  decodeBenefitDirectoryPageV3,
} from '../community-app/src/data/benefitDirectoryRepository.ts'

const repoRoot = path.resolve(import.meta.dirname, '..')
const privateValue = encoded => Buffer.from(encoded, 'base64').toString('utf8')
const canonical = value => Array.isArray(value)
  ? `[${value.map(canonical).join(',')}]`
  : value && typeof value === 'object'
    ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`
    : JSON.stringify(value)


const v3ReleaseFixture=()=>{
  const leaf=name=>({path:`/external/${name}`,sha256:'0'.repeat(64)})
  return {schema:'operator-benefit-v3-release-execution/v1',workspace_root:'/external/workspace',handoff_root:'/external/handoff',inputs_sha256:'1'.repeat(64),head:'0'.repeat(40),rpc:leaf('rpc'),dom:leaf('dom')}
}

const gitFixtureCommand=(root,args)=>{
  const result=spawnSync('/usr/bin/git',args,{cwd:root,encoding:'utf8',env:{PATH:'/usr/bin:/bin',LANG:'C.UTF-8',LC_ALL:'C.UTF-8'}})
  assert.equal(result.status,0,`git ${args.join(' ')}: ${result.stderr}`)
  return result.stdout.trim()
}
const shellQuote=value=>`'${String(value).replaceAll("'", "'\\''")}'`
async function createReleaseRepositoryFixture({mutateDuringVerification=false}={}){
  const root=await mkdtemp(path.join(tmpdir(),'operator-v3-repository-'))
  const fixtureRepo=path.join(root,'repo'),workspace=path.join(root,'workspace'),handoff=path.join(root,'handoff')
  const release=path.join(handoff,'release'),scripts=path.join(fixtureRepo,'scripts')
  for(const directory of [fixtureRepo,workspace,release,scripts])await mkdir(directory,{recursive:true,mode:0o700})
  const loader=path.join(scripts,'verify-operator-benefit-v3-release.py')
  await writeFile(loader,'# tracked production verifier fixture\n',{mode:0o600})
  gitFixtureCommand(fixtureRepo,['init','-q'])
  gitFixtureCommand(fixtureRepo,['config','user.name','Release Fixture'])
  gitFixtureCommand(fixtureRepo,['config','user.email','release-fixture@example.invalid'])
  gitFixtureCommand(fixtureRepo,['add','scripts/verify-operator-benefit-v3-release.py'])
  gitFixtureCommand(fixtureRepo,['commit','-q','-m','fixture'])
  const head=gitFixtureCommand(fixtureRepo,['rev-parse','HEAD'])
  const revisions=[]
  const revisionSha256=createHash('sha256').update(`${canonical(revisions)}\n`).digest('hex')
  const proof={schema:'operator-benefit-v3-public-revision-proof/v1',head,revisions}
  const proofBytes=Buffer.from(`${canonical(proof)}\n`),proofSha256=createHash('sha256').update(proofBytes).digest('hex')
  const rpc=path.join(root,'rpc.json'),dom=path.join(root,'dom.json')
  await writeFile(rpc,proofBytes,{mode:0o600});await writeFile(dom,proofBytes,{mode:0o600})
  const descriptor={schema:'operator-benefit-v3-release-execution/v1',workspace_root:workspace,handoff_root:handoff,inputs_sha256:'1'.repeat(64),head,rpc:{path:rpc,sha256:proofSha256},dom:{path:dom,sha256:proofSha256}}
  const descriptorPath=path.join(release,'descriptor.json'),descriptorBytes=Buffer.from(`${canonical(descriptor)}\n`)
  await writeFile(descriptorPath,descriptorBytes,{mode:0o600})
  const reached=path.join(root,'verifier-reached')
  const result={schema:'operator-benefit-v3-release-verification/v1',head,selected_count:235,adjudicated_count:235,candidate_count:0,revision_count:0,revision_sha256:revisionSha256}
  const pythonPath=path.join(root,'fixture-python')
  const mutation=mutateDuringVerification?`printf '%s\\n' ${shellQuote(canonical(result))}\nprintf '%s\\n' '# child mutation' >> ${shellQuote(loader)}\n`: `printf '%s\\n' ${shellQuote(canonical(result))}\n`
  await writeFile(pythonPath,`#!/bin/sh\nset -eu\nprintf reached > ${shellQuote(reached)}\n${mutation}`,{mode:0o700})
  return {root,repoRoot:fixtureRepo,loader,head,descriptorPath,descriptorSha256:createHash('sha256').update(descriptorBytes).digest('hex'),pythonPath,reached,close:()=>rm(root,{recursive:true,force:true})}
}

test('production-shaped v3 verification executes from a clean externally reviewed revision',async()=>{
  const fixture=await createReleaseRepositoryFixture()
  try{
    const result=await verifyOperatorBenefitV3ReleaseDescriptor({descriptorPath:fixture.descriptorPath,descriptorSha256:fixture.descriptorSha256,repoRoot:fixture.repoRoot,head:fixture.head,pythonPath:fixture.pythonPath})
    assert.equal(result.kind,'real-v3-artifact-verification')
    await access(fixture.reached)
  }finally{await fixture.close()}
})

test('v3 verification rejects a modified tracked production loader before execution',async()=>{
  const fixture=await createReleaseRepositoryFixture()
  try{
    await writeFile(fixture.loader,'# modified tracked loader\n')
    await assert.rejects(verifyOperatorBenefitV3ReleaseDescriptor({descriptorPath:fixture.descriptorPath,descriptorSha256:fixture.descriptorSha256,repoRoot:fixture.repoRoot,head:fixture.head,pythonPath:fixture.pythonPath}),/repository is not clean/)
    await assert.rejects(access(fixture.reached))
  }finally{await fixture.close()}
})

test('v3 verification rejects an untracked repository file before execution',async()=>{
  const fixture=await createReleaseRepositoryFixture()
  try{
    await writeFile(path.join(fixture.repoRoot,'untracked-release-input.py'),'# untracked authority\n')
    await assert.rejects(verifyOperatorBenefitV3ReleaseDescriptor({descriptorPath:fixture.descriptorPath,descriptorSha256:fixture.descriptorSha256,repoRoot:fixture.repoRoot,head:fixture.head,pythonPath:fixture.pythonPath}),/repository is not clean/)
    await assert.rejects(access(fixture.reached))
  }finally{await fixture.close()}
})

test('v3 verification rejects a clean repository at a different revision',async()=>{
  const fixture=await createReleaseRepositoryFixture()
  try{
    gitFixtureCommand(fixture.repoRoot,['commit','--allow-empty','-q','-m','revision drift'])
    await assert.rejects(verifyOperatorBenefitV3ReleaseDescriptor({descriptorPath:fixture.descriptorPath,descriptorSha256:fixture.descriptorSha256,repoRoot:fixture.repoRoot,head:fixture.head,pythonPath:fixture.pythonPath}),/repository revision mismatch/)
    await assert.rejects(access(fixture.reached))
  }finally{await fixture.close()}
})

test('v3 verification rejects repository mutation by the child before final success',async()=>{
  const fixture=await createReleaseRepositoryFixture({mutateDuringVerification:true})
  try{
    await assert.rejects(verifyOperatorBenefitV3ReleaseDescriptor({descriptorPath:fixture.descriptorPath,descriptorSha256:fixture.descriptorSha256,repoRoot:fixture.repoRoot,head:fixture.head,pythonPath:fixture.pythonPath}),/repository is not clean/)
    await access(fixture.reached)
  }finally{await fixture.close()}
})

test('v3 release descriptor exposes roots and external pins only',()=>{
  assert.deepEqual(verifyEvidenceAuthorityV3Release(v3ReleaseFixture()),v3ReleaseFixture())
  for(const mutate of [
    x=>x.schema='wrong',x=>x.workspace_root='relative',x=>x.inputs_sha256='A'.repeat(64),x=>x.rpc.extra=true,x=>x.head='A'.repeat(40),
  ]){const value=structuredClone(v3ReleaseFixture());mutate(value);assert.throws(()=>verifyEvidenceAuthorityV3Release(value),/v3 release/)}
})

test('fabricated leaf-list descriptor is rejected before artifact verification', async()=>{
  const leaf=name=>({path:`/external/${name}`,sha256:'0'.repeat(64)})
  const fabricated={schema:'operator-benefit-v3-release-descriptor-v1',head:'0'.repeat(40),selection:leaf('selection'),authority_shards:Array.from({length:10},(_,i)=>({shard_id:String(i).padStart(2,'0'),package_manifest:leaf(`package-${i}`),authority_rows:leaf(`rows-${i}`),row_ledger:leaf(`ledger-${i}`)})),aggregate:{manifest:leaf('aggregate'),registry:leaf('registry')},candidate:leaf('candidate'),candidate_review:leaf('review'),import:leaf('import'),local_dry_run:leaf('dry-run'),local_apply:leaf('apply'),local_reconcile:leaf('reconcile'),rpc:leaf('rpc'),dom:leaf('dom')}
  assert.throws(()=>verifyEvidenceAuthorityV3Release(fabricated),/v3 release/)
})

test('execution descriptor cannot bless missing production package trees', async()=>{
  const root=await mkdtemp(path.join(tmpdir(),'operator-v3-fabricated-'))
  const fixtureRepo=path.join(root,'repo')
  const clone=spawnSync('/usr/bin/git',['clone','-q','--no-hardlinks',repoRoot,fixtureRepo],{encoding:'utf8',env:{PATH:'/usr/bin:/bin',LANG:'C.UTF-8',LC_ALL:'C.UTF-8'}})
  assert.equal(clone.status,0,clone.stderr)
  const fixtureHead=gitFixtureCommand(fixtureRepo,['rev-parse','HEAD'])
  const workspace=path.join(root,'workspace'),handoff=path.join(root,'handoff'),release=path.join(handoff,'release'),pins=path.join(handoff,'pins')
  try{
    for(const directory of [workspace,handoff,release,pins,path.join(handoff,'candidate')])await mkdir(directory,{recursive:true,mode:0o700})
    for(let i=0;i<10;i++)await mkdir(path.join(handoff,`shard-${String(i).padStart(2,'0')}`),{mode:0o700})
    const authority=path.join(root,'authority');await mkdir(authority,{mode:0o700})
    const sourceRoot=path.join(root,'source');await mkdir(sourceRoot,{mode:0o700})
    const inputs={schema:'operator-benefit-priority-candidate-inputs/v1',retained:{root:sourceRoot,manifest:path.join(sourceRoot,'manifest.json'),batch_id:'fake',manifest_sha256:'0'.repeat(64)},public_leads:{path:path.join(sourceRoot,'leads.jsonl'),sha256:'0'.repeat(64)},company_index:{path:path.join(sourceRoot,'companies.json'),sha256:'0'.repeat(64)},source_registry:{path:path.join(sourceRoot,'registry.jsonl'),sha256:'0'.repeat(64)},priority_selection:{root:sourceRoot,sha256:'0'.repeat(64)},priority_registry:{path:path.join(sourceRoot,'priority-registry.jsonl'),sha256:'0'.repeat(64)},authority_shards:Array.from({length:10},(_,i)=>({shard_id:String(i).padStart(2,'0'),package_root:path.join(authority,String(i).padStart(2,'0')),package_sha256:'0'.repeat(64),authority_row_ledger_sha256:'0'.repeat(64)}))}
    for(const shard of inputs.authority_shards)await mkdir(shard.package_root,{mode:0o700})
    const inputsBytes=Buffer.from(`${canonical(inputs)}\n`),inputsSha=createHash('sha256').update(inputsBytes).digest('hex')
    await writeFile(path.join(handoff,'inputs.json'),inputsBytes,{mode:0o600});await writeFile(path.join(pins,'inputs.sha256'),`${inputsSha}\n`,{mode:0o600})
    const proof={schema:'operator-benefit-v3-public-revision-proof/v1',head:fixtureHead,revisions:[]}
    const proofBytes=Buffer.from(`${canonical(proof)}\n`),proofSha=createHash('sha256').update(proofBytes).digest('hex')
    const rpc=path.join(root,'rpc.json'),dom=path.join(root,'dom.json');await writeFile(rpc,proofBytes,{mode:0o600});await writeFile(dom,proofBytes,{mode:0o600})
    const descriptor={schema:'operator-benefit-v3-release-execution/v1',workspace_root:workspace,handoff_root:handoff,inputs_sha256:inputsSha,head:fixtureHead,rpc:{path:rpc,sha256:proofSha},dom:{path:dom,sha256:proofSha}}
    const descriptorPath=path.join(release,'descriptor.json'),descriptorBytes=Buffer.from(`${canonical(descriptor)}\n`);await writeFile(descriptorPath,descriptorBytes,{mode:0o600})
    await assert.rejects(verifyOperatorBenefitV3ReleaseDescriptor({descriptorPath,descriptorSha256:createHash('sha256').update(descriptorBytes).digest('hex'),repoRoot:fixtureRepo,head:descriptor.head}),/descriptor rejected/)
  }finally{await rm(root,{recursive:true,force:true})}
})

test('repository execution fails before legacy fixture when selected v3 evidence is absent',async()=>{
  await assert.rejects(()=>verifyOperatorBenefitReleaseRepository(repoRoot),/v3 release descriptor required/)
  await assert.rejects(()=>verifyOperatorBenefitReleaseRepository(repoRoot,{}),/v3 release descriptor required/)
})


async function json(path) { return JSON.parse(await readFile(path, 'utf8')) }
async function jsonl(path) { return (await readFile(path, 'utf8')).trimEnd().split('\n').map(JSON.parse) }
async function writeJson(path, value) { await writeFile(path, `${canonical(value)}\n`) }
async function writeJsonl(path, rows) { await writeFile(path, rows.map(row => `${canonical(row)}\n`).join('')) }

async function withFixture(run, options) {
  const fixture = await createSyntheticOperatorBenefitReleaseFixture(repoRoot)
  try {
    await options?.beforePin?.(fixture.paths)
    return await run(fixture)
  } finally {
    await fixture.close()
  }
}

async function safeRejection(fn, secret = '', code = undefined) {
  await assert.rejects(fn, error => {
    assert.match(error.message, /authority|artifact|binding|inventory|schema|database|private|protocol|projection|public/i)
    if (secret) assert.equal(error.message.includes(secret), false)
    if (code) assert.equal(error.code, code)
    return true
  })
}

test('artifact-bound synthetic chain reaches exact receipt, import, DB revision, and real v3 decoders', async () => {
  await withFixture(async fixture => {
    const result = await verifyOperatorBenefitRelease(fixture.chain)
    assert.deepEqual(result.counts, { candidates: 2, decisions: 2, approved: 1, rejected: 1, publications: 1, sources: 1, revisions: 1 })
    assert.equal(result.browserProjectionDecoder, 'actual-v3-search-and-detail-decoders')
    assert.match(result.candidateInventorySha256, /^[a-f0-9]{64}$/)
    assert.match(result.reviewerReceiptSha256, /^[a-f0-9]{64}$/)
    assert.match(result.importBatchSha256, /^[a-f0-9]{64}$/)
    assert.equal(result.databaseRevisionIds.length, 1)
  })
  await assert.rejects(()=>verifyOperatorBenefitReleaseRepository(repoRoot),/v3 release descriptor required/)
})

test('decoded v3 domain objects are exhaustively reconciled to database authority', async () => {
  await withFixture(async fixture => {
    const projection = await json(fixture.paths.projectionFixture)
    const database = await json(fixture.paths.databaseFixture)
    const decodedSearch = decodeBenefitDirectoryPageV3(projection.search, { pageSize: 20 })
    const decodedDetail = decodeBenefitCompanyDetailV3(projection.detail, projection.detail.company.company_id)
    const rawSnapshot = canonical({ projection, database })

    assert.doesNotThrow(() => reconcileDecodedBenefitProjections(database, decodedSearch, decodedDetail))

    const cases = [
      ['search companyId', (search, _detail) => { search.items[0].companyId = 'kr-brn-9999999999' }],
      ['search displayName', (search, _detail) => { search.items[0].displayName = 'decoded drift' }],
      ['search identityLabel', (search, _detail) => { search.items[0].identityLabel = '법인' }],
      ['search industry', (search, _detail) => { search.items[0].industry = null }],
      ['search sizeLabel', (search, _detail) => { search.items[0].sizeLabel = '중소기업' }],
      ['search region', (search, _detail) => { search.items[0].region = '서울' }],
      ['search summary', (search, _detail) => { search.items[0].summary = null }],
      ['legacy benefitCount', (search, _detail) => { search.items[0].benefitCount = 1 }],
      ['legacy officialCount', (search, _detail) => { search.items[0].officialCount = 1 }],
      ['legacy communityCount', (search, _detail) => { search.items[0].communityCount = 1 }],
      ['legacy categories', (search, _detail) => { search.items[0].categories = ['health'] }],
      ['official-source tier count', (search, _detail) => { search.items[0].officialSourceReviewedCount += 1 }],
      ['operator tier count', (search, _detail) => { search.items[0].operatorReviewedCount += 1 }],
      ['total public benefit count', (search, _detail) => { search.items[0].totalPublicBenefitCount += 1 }],
      ['public benefit categories', (search, _detail) => { search.items[0].publicBenefitCategories = search.items[0].publicBenefitCategories[0] === 'health' ? ['leave'] : ['health'] }],
      ['page total', (search, _detail) => { search.total += 1 }],
      ['page hasMore', (search, _detail) => { search.hasMore = true }],
      ['page nextCursor', (search, _detail) => { search.nextCursor = 'decoded-cursor-drift' }],
      ['detail companyId', (_search, detail) => { detail.company.companyId = 'kr-brn-9999999999' }],
      ['detail displayName', (_search, detail) => { detail.company.displayName = 'decoded drift' }],
      ['detail identityLabel', (_search, detail) => { detail.company.identityLabel = '법인' }],
      ['detail industry', (_search, detail) => { detail.company.industry = null }],
      ['detail sizeLabel', (_search, detail) => { detail.company.sizeLabel = '중소기업' }],
      ['detail region', (_search, detail) => { detail.company.region = '서울' }],
      ['detail summary', (_search, detail) => { detail.company.summary = null }],
      ['legacy publications', (_search, detail) => { detail.publications = [{}] }],
      ['community claims', (_search, detail) => { detail.claims = [{}] }],
      ['operator publication inventory', (_search, detail) => { detail.operatorPublications = [] }],
      ['publicationId', (_search, detail) => { detail.operatorPublications[0].publicationId = '83000000-0000-0000-0000-999999999999' }],
      ['categoryId', (_search, detail) => { detail.operatorPublications[0].categoryId = detail.operatorPublications[0].categoryId === 'health' ? 'leave' : 'health' }],
      ['title', (_search, detail) => { detail.operatorPublications[0].title = 'decoded drift' }],
      ['description', (_search, detail) => { detail.operatorPublications[0].description = 'decoded drift' }],
      ['eligibilityText', (_search, detail) => { detail.operatorPublications[0].eligibilityText = detail.operatorPublications[0].eligibilityText === null ? 'decoded drift' : null }],
      ['conditionText', (_search, detail) => { detail.operatorPublications[0].conditionText = detail.operatorPublications[0].conditionText === null ? 'decoded drift' : null }],
      ['authority', (_search, detail) => { detail.operatorPublications[0].authority = detail.operatorPublications[0].authority === 'operator_reviewed' ? 'official_source_reviewed' : 'operator_reviewed' }],
      ['revision', (_search, detail) => { detail.operatorPublications[0].revision += 1 }],
      ['observedAt', (_search, detail) => { detail.operatorPublications[0].observedAt = '2026-11-24T00:00:00Z' }],
      ['reviewedAt', (_search, detail) => { detail.operatorPublications[0].reviewedAt = '2026-11-24T00:00:00Z' }],
      ['limitationCodes', (_search, detail) => { detail.operatorPublications[0].limitationCodes = detail.operatorPublications[0].limitationCodes[0] === 'historical' ? ['currentness_unknown'] : ['historical'] }],
      ['non-contract currentness', (_search, detail) => { detail.operatorPublications[0].currentness = 'historical' }],
      ['source inventory', (_search, detail) => { detail.operatorPublications[0].sources = [] }],
      ['sourceId', (_search, detail) => { detail.operatorPublications[0].sources[0].sourceId = 'decoded-source-drift' }],
      ['sourceKind', (_search, detail) => { detail.operatorPublications[0].sources[0].sourceKind = detail.operatorPublications[0].sources[0].sourceKind === 'third_party_public' ? 'company_owned' : 'third_party_public' }],
      ['source title', (_search, detail) => { detail.operatorPublications[0].sources[0].title = 'decoded drift' }],
      ['source URL', (_search, detail) => { detail.operatorPublications[0].sources[0].url = 'https://example.com/decoded-drift' }],
      ['source observedAt', (_search, detail) => { detail.operatorPublications[0].sources[0].observedAt = '2026-11-23T00:00:00Z' }],
      ['source checkedAt', (_search, detail) => { detail.operatorPublications[0].sources[0].checkedAt = '2026-11-23T00:00:00Z' }],
    ]
    for (const [label, mutate] of cases) {
      const search = structuredClone(decodedSearch)
      const detail = structuredClone(decodedDetail)
      mutate(search, detail)
      assert.throws(
        () => reconcileDecodedBenefitProjections(database, search, detail),
        /decoded.*binding/i,
        label,
      )
    }
    assert.equal(canonical({ projection, database }), rawSnapshot)
  })
})

test('frozen artifact mutation matrix rejects self-consistent authority rewrites under independent pins', async () => {
  await withFixture(async fixture => {
    const { paths } = fixture
    const rewrites = [
      async () => {
        const rowPath = `${paths.importDir}/operator-publications.jsonl`
        const rows = await jsonl(rowPath); rows[0].description = 'attacker controlled internally consistent description'; await writeJsonl(rowPath, rows)
      },
      async () => {
        const receiptPath = `${paths.reviewDir}/reviewer-receipt.json`
        const receipt = await json(receiptPath); receipt.reviewer_id = 'attacker-reviewer'; await writeJson(receiptPath, receipt)
      },
      async () => {
        const candidatePath = `${paths.candidateDir}/operator-publications.jsonl`
        const rows = await jsonl(candidatePath); rows[0].title = 'attacker controlled candidate'; await writeJsonl(candidatePath, rows)
      },
      async () => {
        const database = await json(paths.databaseFixture)
        database.persisted.publications[0].description = 'attacker database rewrite'
        database.readBack.publications[0].description = 'attacker database rewrite'
        await writeJson(paths.databaseFixture, database)
        const projection = await json(paths.projectionFixture)
        projection.detail.operator_publications[0].description = 'attacker database rewrite'
        await writeJson(paths.projectionFixture, projection)
      },
    ]
    // Rewrite every mutable authority layer before one verification attempt. The
    // verifier's pins are intentionally inaccessible and remain fixed.
    for (const rewrite of rewrites) await rewrite()
    await safeRejection(() => verifyOperatorBenefitRelease(fixture.chain))
  })
})

test('coordinated pre-pin rewrite cannot mint synthetic release authority', async () => {
  await assert.rejects(createSyntheticOperatorBenefitReleaseFixture(repoRoot, {
    beforePin: async paths => {
      const projection = await json(paths.projectionFixture)
      projection.search.items[0].display_name = 'coordinated rewritten employer'
      await writeJson(paths.projectionFixture, projection)
    },
  }), /immutable authority pin/i)
})

test('search projection is DB-bound and embedded leaks reject before release', async () => {
  await assert.rejects(createSyntheticOperatorBenefitReleaseFixture(repoRoot, {
    beforePin: async paths => {
      const projection = await json(paths.projectionFixture)
      projection.search.items[0].display_name = 'different employer'
      projection.search.items[0].summary = '검토 메모 /home/private/operator-source.json 포함'
      await writeJson(paths.projectionFixture, projection)
    },
  }), /immutable authority pin/i)
})

test('every public string value is scanned against exact private authority values and structured secrets', async () => {
  const cases = [
    ['title', 'Private retained exact source statement sentinel.'],
    ['description', 'Private retained exact source quote sentinel.'],
    ['eligibility_text', privateValue('L2hvbWUvcHJpdmF0ZS9vcGVyYXRvci1zb3VyY2UuanNvbg==')],
    ['condition_text', privateValue('MTIzLTQ1LTY3ODkw')],
    ['title', 'producer-alpha'],
    ['description', 'reviewer-beta'],
    ['eligibility_text', privateValue('MjAyNjAxMDI=')],
    ['condition_text', privateValue('7ZmN6ri464+Z')],
    ['title', 'https://user:password@example.com/private'],
    ['description', 'https://example.com/path?X-Amz-Signature=private'],
    ['condition_text', `file://${'/home/private/operator'}`],
    ['title', '안내 문구에 /home/private/operator-source.json 가 포함됨'],
    ['description', 'mirror file:///home/private/operator-source.json is forbidden'],
    ['eligibility_text', 'download https://user:password@example.com/private now'],
    ['condition_text', 'source https://example.com/path?X-Amz-Signature=private is temporary'],
    ['title', '60c16a8813dcd68a217218650a238cb1ab6f9098c46432e5be2ef25f7c2d639d'],
  ]
  for (const [field, value] of cases) {
    await withFixture(fixture => safeRejection(() => verifyOperatorBenefitRelease(fixture.chain), value), {
      beforePin: async paths => {
        const projection = await json(paths.projectionFixture)
        projection.detail.operator_publications[0][field] = value
        await writeJson(paths.projectionFixture, projection)
      },
    })
  }
})

test('mixed reviewer inventory rejects missing, extra, and reclassified rejected decisions', async () => {
  const mutations = [
    rows => rows.filter(row => row.decision !== 'rejected'),
    rows => [...rows, { ...rows.find(row => row.decision === 'rejected'), candidate_id: '00000000-0000-5000-8000-999999999999' }],
    rows => rows.map(row => row.decision === 'rejected' ? { ...row, decision: 'approved', reason_codes: [], entailment: true, exact_entity_scope: true, paraphrase_safe: true } : row),
  ]
  for (const mutate of mutations) {
    await withFixture(async fixture => {
      const file = `${fixture.paths.reviewDir}/reviewed-decisions.jsonl`
      await writeJsonl(file, mutate(await jsonl(file)))
      await safeRejection(() => verifyOperatorBenefitRelease(fixture.chain))
    })
  }
})

test('database persisted rows are field-for-field import bound and relationally exact', async () => {
  for (const [label, mutate] of [
    ['readback plus projection rewrite', async paths => {
      const database = await json(paths.databaseFixture)
      database.persisted.publications[0].description = 'database drift'
      database.readBack.publications[0].description = 'database drift'
      await writeJson(paths.databaseFixture, database)
      const projection = await json(paths.projectionFixture)
      projection.detail.operator_publications[0].description = 'database drift'
      await writeJson(paths.projectionFixture, projection)
    }],
    ['invalid reviewed item reference', async paths => {
      const database = await json(paths.databaseFixture)
      database.revisions[0].reviewed_item_id = '82000000-0000-0000-0000-999999999999'
      database.persisted.publications[0].reviewed_item_id = database.revisions[0].reviewed_item_id
      await writeJson(paths.databaseFixture, database)
    }],
  ]) {
    await withFixture(fixture => safeRejection(() => verifyOperatorBenefitRelease(fixture.chain)), { beforePin: mutate }).catch(error => {
      error.message = `${label}: ${error.message}`
      throw error
    })
  }
})

test('exact recursive schemas and inventories reject nested extras, orphan decisions, and duplicate approved imports', async () => {
  const mutations = [
    async paths => { const rows = await jsonl(`${paths.importDir}/reviewed-items.jsonl`); rows[0].nested_extra = { private: true }; await writeJsonl(`${paths.importDir}/reviewed-items.jsonl`, rows) },
    async paths => { const rows = await jsonl(`${paths.candidateDir}/operator-publication-sources.jsonl`); rows[0].nested_extra = true; await writeJsonl(`${paths.candidateDir}/operator-publication-sources.jsonl`, rows) },
    async paths => { const rows = await jsonl(`${paths.candidateDir}/source-registry.jsonl`); rows[0].nested_extra = true; await writeJsonl(`${paths.candidateDir}/source-registry.jsonl`, rows) },
    async paths => { const manifest = await json(`${paths.candidateDir}/candidate.json`); manifest.counts.nested_extra = 1; await writeJson(`${paths.candidateDir}/candidate.json`, manifest) },
    async paths => { const rows = await jsonl(`${paths.reviewDir}/reviewed-decisions.jsonl`); rows.push({ ...rows[0], candidate_id: '00000000-0000-5000-8000-999999999999', decision: 'rejected' }); await writeJsonl(`${paths.reviewDir}/reviewed-decisions.jsonl`, rows) },
    async paths => { const rows = await jsonl(`${paths.importDir}/reviewed-items.jsonl`); rows.push({ ...rows[0] }); await writeJsonl(`${paths.importDir}/reviewed-items.jsonl`, rows) },
  ]
  for (const beforePin of mutations) {
    await withFixture(fixture => safeRejection(() => verifyOperatorBenefitRelease(fixture.chain)), { beforePin })
  }
})

test('real v3 decoders remain the final projection boundary', async () => {
  for (const beforePin of [
    async paths => { const value = await json(paths.projectionFixture); value.detail.private_provenance = 'private'; await writeJson(paths.projectionFixture, value) },
    async paths => { const value = await json(paths.projectionFixture); value.detail.operator_publications[0].sources[0].private_key = 'private'; await writeJson(paths.projectionFixture, value) },
    async paths => { const value = await json(paths.projectionFixture); value.detail.operator_publications[0].sources = Array.from({ length: 9 }, (_, index) => ({ ...value.detail.operator_publications[0].sources[0], source_id: `source-${index}` })); await writeJson(paths.projectionFixture, value) },
  ]) await withFixture(fixture => safeRejection(() => verifyOperatorBenefitRelease(fixture.chain)), { beforePin })
})

test('post-authority mutations reach schema, inventory, database, and decoder boundaries with stable codes', async () => {
  const prior = process.env.NODE_ENV
  process.env.NODE_ENV = 'test'
  try {
    const cases = [
      ['OPERATOR_RELEASE_SCHEMA', loaded => {
        const value = JSON.parse(loaded.candidateFiles['candidate.json'])
        value.unexpected = true
        loaded.candidateFiles['candidate.json'] = Buffer.from(`${canonical(value)}\n`)
      }],
      ['OPERATOR_RELEASE_INVENTORY', loaded => {
        const rows = loaded.reviewFiles['reviewed-decisions.jsonl'].toString('utf8').trimEnd().split('\n').map(JSON.parse)
        loaded.reviewFiles['reviewed-decisions.jsonl'] = Buffer.from(rows.slice(0, 1).map(row => `${canonical(row)}\n`).join(''))
      }],
      ['OPERATOR_RELEASE_DATABASE', loaded => {
        const value = JSON.parse(loaded.databaseBytes)
        value.persisted.publications[0].description = 'post-pin database drift'
        loaded.databaseBytes = Buffer.from(`${canonical(value)}\n`)
      }],
      ['OPERATOR_RELEASE_PROJECTION', loaded => {
        const value = JSON.parse(loaded.projectionBytes)
        value.search.unexpected = true
        loaded.projectionBytes = Buffer.from(`${canonical(value)}\n`)
      }],
    ]
    for (const [code, mutate] of cases) {
      await withFixture(async fixture => {
        await assert.rejects(
          verifyOperatorBenefitReleaseBoundaryForTest(fixture.chain, mutate),
          error => {
            assert.equal(error.code, code)
            return true
          },
        )
      })
    }
  } finally {
    if (prior === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = prior
  }
})

test('artifact custody rejects hardlinked database fixtures before protocol validation', async () => {
  await withFixture(async fixture => {
    await link(fixture.paths.databaseFixture, `${fixture.paths.databaseFixture}.hardlink`)
    await assert.rejects(
      verifyOperatorBenefitRelease(fixture.chain),
      error => error.code === 'OPERATOR_RELEASE_CUSTODY',
    )
  })
})

test('Python resolution is frozen before PATH rebinding', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'operator-path-rebind-'))
  await chmod(root, 0o700)
  const originalPath = process.env.PATH
  let fixture
  try {
    const resolved = await resolvePythonExecutable(process.env)
    fixture = await createSyntheticOperatorBenefitReleaseFixture(repoRoot, {
      afterPythonPreflight: python => {
        assert.equal(python.path, resolved.path)
        process.env.PATH = root
      },
    })
    const result = await verifyOperatorBenefitRelease(fixture.chain)
    assert.equal(result.counts.publications, 1)
  } finally {
    process.env.PATH = originalPath
    await fixture?.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('Python children use isolated argv and an explicit environment without caller startup carriers', async () => {
  const prior = process.env.NODE_ENV
  process.env.NODE_ENV = 'test'
  const root = await mkdtemp(path.join(tmpdir(), 'operator-python-identity-'))
  await chmod(root, 0o700)
  const home = path.join(root, 'hostile-home')
  const capture = path.join(root, 'capture.json')
  const sentinel = path.join(root, 'user-site-pth-executed')
  const python = await resolvePythonExecutable(process.env)
  const version = spawnSync(python.path, ['-I', '-B', '-s', '-c', 'import sys;print(f"{sys.version_info.major}.{sys.version_info.minor}")'], { encoding: 'utf8' }).stdout.trim()
  const userSite = path.join(home, '.local', 'lib', `python${version}`, 'site-packages')
  await mkdir(userSite, { recursive: true, mode: 0o700 })
  await writeFile(path.join(userSite, 'hostile.pth'), `import pathlib;pathlib.Path(${JSON.stringify(sentinel)}).write_text('executed')\n`)
  const inherited = {
    HOME: home,
    PYTHONHOME: home,
    PYTHONPATH: root,
    PYTHONSTARTUP: path.join(root, 'startup.py'),
    PYTHONUSERBASE: path.join(root, 'userbase'),
    PYTHONINSPECT: '1',
    PYTHONWARNINGS: 'error',
    PYTHONBREAKPOINT: 'hostile.breakpoint',
    PYTHONSAFEPATH: '0',
  }
  const originals = Object.fromEntries(Object.keys(inherited).map(key => [key, process.env[key]]))
  Object.assign(process.env, inherited)
  try {
    const code = `import json,os,pathlib;pathlib.Path(${JSON.stringify(capture)}).write_text(json.dumps({'env':dict(os.environ),'cmdline':[x.decode() for x in pathlib.Path('/proc/self/cmdline').read_bytes().split(b'\\0')[:-1]]}))`
    await runOperatorVerifierProcessForTest(python, ['-c', code], repoRoot, root)
    const observed = JSON.parse(await readFile(capture, 'utf8'))
    assert.equal(observed.env.HOME, undefined)
    assert.deepEqual(Object.keys(observed.env).filter(key => key.startsWith('PYTHON')), [])
    assert.deepEqual(observed.cmdline.slice(1, 4), ['-I', '-B', '-s'])
    assert.equal(observed.cmdline[4], '-c')
    await assert.rejects(readFile(sentinel), error => error.code === 'ENOENT')
  } finally {
    for (const [key, value] of Object.entries(originals)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    if (prior === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = prior
    await rm(root, { recursive: true, force: true })
  }
})

test('workspace cleanup preserves a replacement root and reports fixed residue', async () => {
  const fixture = await createSyntheticOperatorBenefitReleaseFixture(repoRoot)
  const displaced = `${fixture.root}.owned-displaced`
  try {
    await rename(fixture.root, displaced)
    await mkdir(fixture.root, { mode: 0o700 })
    await writeFile(path.join(fixture.root, 'foreign.txt'), 'foreign')
    const cleanup = await fixture.close()
    assert.deepEqual(cleanup, { status: 'residue', code: 'OPERATOR_RELEASE_CLEANUP_RESIDUE' })
    assert.equal(await readFile(path.join(fixture.root, 'foreign.txt'), 'utf8'), 'foreign')
  } finally {
    await rm(fixture.root, { recursive: true, force: true })
    await rm(displaced, { recursive: true, force: true })
  }
})

test('workspace cleanup retains unexpected links and classifies residue', async () => {
  const fixture = await createSyntheticOperatorBenefitReleaseFixture(repoRoot)
  const unexpected = path.join(fixture.root, 'unexpected-link')
  const unexpectedHardlink = path.join(fixture.root, 'unexpected-hardlink')
  try {
    await symlink('/nonexistent', unexpected)
    await link(fixture.paths.databaseFixture, unexpectedHardlink)
    const cleanup = await fixture.close()
    assert.deepEqual(cleanup, { status: 'residue', code: 'OPERATOR_RELEASE_CLEANUP_RESIDUE' })
    assert.equal((await lstat(unexpected)).isSymbolicLink(), true)
    assert.equal((await lstat(unexpectedHardlink)).isFile(), true)
  } finally {
    await rm(fixture.root, { recursive: true, force: true })
  }
})

test('authority custody rejects symlinks and FIFOs before reading bytes', async () => {
  await withFixture(async fixture => {
    await rm(fixture.paths.projectionFixture)
    await symlink(fixture.paths.databaseFixture, fixture.paths.projectionFixture)
    await assert.rejects(verifyOperatorBenefitRelease(fixture.chain), error => error.code === 'OPERATOR_RELEASE_CUSTODY')
  })
  await withFixture(async fixture => {
    await rm(fixture.paths.projectionFixture)
    const made = spawnSync('/usr/bin/mkfifo', [fixture.paths.projectionFixture], { encoding: 'utf8' })
    assert.equal(made.status, 0, made.stderr)
    const started = Date.now()
    await assert.rejects(verifyOperatorBenefitRelease(fixture.chain), error => error.code === 'OPERATOR_RELEASE_CUSTODY')
    assert.ok(Date.now() - started < 1000, 'FIFO custody rejection blocked')
  })
})

test('standalone verifier cannot bypass selected v3 evidence when TMPDIR is unset', async () => {
  const isolated = await mkdtemp(path.join(tmpdir(), 'operator-no-tmpdir-'))
  await chmod(isolated, 0o700)
  try {
    const env = { ...process.env, TMP: isolated, TEMP: isolated, PYTHONDONTWRITEBYTECODE: '1' }
    delete env.TMPDIR
    const result = spawnSync(process.execPath, ['scripts/verify-operator-benefit-release.mjs'], {
      cwd: repoRoot,
      env,
      encoding: 'utf8',
      timeout: 120_000,
    })
    assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`)
    assert.match(result.stderr, /v3 release descriptor required/i)
  } finally {
    await rm(isolated, { recursive: true, force: true })
  }
})

test('verifier subprocess boundary times out, kills TERM-ignoring descendants, caps output, and redacts diagnostics', async () => {
  const prior = process.env.NODE_ENV
  process.env.NODE_ENV = 'test'
  const root = await mkdtemp(path.join(tmpdir(), 'operator-process-tree-'))
  await chmod(root, 0o700)
  const python = await resolvePythonExecutable(process.env)
  const pidFile = path.join(root, 'descendant.pid')
  const alive = pid => { try { process.kill(pid, 0); return true } catch (error) { if (error.code === 'ESRCH') return false; throw error } }
  try {
    const childCode = 'import signal,time;signal.signal(signal.SIGTERM, signal.SIG_IGN);time.sleep(30)'
    const parentCode = `import signal,subprocess,sys,time;signal.signal(signal.SIGTERM, signal.SIG_IGN);p=subprocess.Popen([sys.executable,'-c',${JSON.stringify(childCode)}]);open(${JSON.stringify(pidFile)},'w').write(str(p.pid));sys.stdout.write('READY\\n');sys.stdout.flush();sys.stderr.write('private-secret-sentinel\\n');sys.stderr.flush();time.sleep(30)`
    await assert.rejects(
      runOperatorVerifierProcessForTest(python, ['-c', parentCode], repoRoot, root, {
        timeoutMs: 150, termGraceMs: 100, stdoutLimitBytes: 1024,
        stderrLimitBytes: 1024, combinedLimitBytes: 2048,
        readinessText: 'READY', readinessTimeoutMs: 2_000,
      }),
      error => {
        assert.equal(error.code, 'OPERATOR_RELEASE_PROCESS')
        assert.equal(error.reason, 'timeout')
        assert.doesNotMatch(error.message, /private-secret-sentinel/)
        return true
      },
    )
    const descendant = Number(await readFile(pidFile, 'utf8'))
    assert.equal(alive(descendant), false, `descendant ${descendant} survived verifier cleanup`)

    for (const mode of ['leader-exits-with-survivor', 'leader-exits-with-pipe-holder']) {
      const survivorFile = path.join(root, `${mode}.pid`)
      const stdio = mode === 'leader-exits-with-survivor' ? ',stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL' : ''
      const earlyExit = `import subprocess,sys,pathlib;p=subprocess.Popen([sys.executable,'-c',${JSON.stringify(childCode)}]${stdio});pathlib.Path(${JSON.stringify(survivorFile)}).write_text(str(p.pid));print('READY',flush=True)`
      await assert.rejects(
        runOperatorVerifierProcessForTest(python, ['-c', earlyExit], repoRoot, root, {
          timeoutMs: 2_000, termGraceMs: 100, stdoutLimitBytes: 1024,
          stderrLimitBytes: 1024, combinedLimitBytes: 2048,
          readinessText: 'READY', readinessTimeoutMs: 2_000,
        }),
        error => error.code === 'OPERATOR_RELEASE_PROCESS' && error.reason === 'lingering_process_group',
      )
      const survivor = Number(await readFile(survivorFile, 'utf8'))
      assert.equal(alive(survivor), false, `${mode} descendant ${survivor} survived return`)
    }

    await assert.rejects(
      runOperatorVerifierProcessForTest(python, ['-c', "import sys;sys.stdout.write('x'*1000000);sys.stdout.flush()"], repoRoot, root, {
        timeoutMs: 2_000, termGraceMs: 100, stdoutLimitBytes: 1024,
        stderrLimitBytes: 1024, combinedLimitBytes: 2048,
      }),
      error => error.code === 'OPERATOR_RELEASE_PROCESS' && error.reason === 'stdout_overflow',
    )
  } finally {
    if (prior === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = prior
    await rm(root, { recursive: true, force: true })
  }
})
