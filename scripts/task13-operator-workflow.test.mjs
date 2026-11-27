import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, chmodSync, cpSync, rmSync, symlinkSync, linkSync, unlinkSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const python='/usr/bin/python3'
const hash = p => createHash('sha256').update(readFileSync(p)).digest('hex')
function cmd(exe,args,cwd,env={}) {
  const r=spawnSync(exe,args,{cwd,encoding:'utf8',env:{PATH:'/usr/bin:/bin',HOME:'/tmp',LANG:'C.UTF-8',LC_ALL:'C.UTF-8',...env},timeout:120000})
  return r
}
function ok(r) { assert.equal(r.status,0,`${r.stdout}\n${r.stderr}`) }
function setup() {
  const tmp=mkdtempSync(path.join(tmpdir(),'task13-test-')), repo=path.join(tmp,'repo'), work=path.join(tmp,'work'), input=path.join(tmp,'input'), prep=path.join(tmp,'prep')
  mkdirSync(repo); mkdirSync(work,{mode:0o700}); mkdirSync(prep,{mode:0o700})
  const archive=spawnSync('/usr/bin/git',['archive','HEAD','scripts'],{cwd:source,maxBuffer:100*1024*1024}); assert.equal(archive.status,0)
  ok(spawnSync('/usr/bin/tar',['-x','-C',repo],{input:archive.stdout}))
  cpSync(path.join(source,'scripts/task13-operator-workflow.py'),path.join(repo,'scripts/task13-operator-workflow.py'))
  mkdirSync(path.join(repo,'scripts/fixtures/task13'),{recursive:true}); cpSync(path.join(source,'scripts/fixtures/task13/importer-adapter.py'),path.join(repo,'scripts/fixtures/task13/importer-adapter.py'))
  ok(cmd('/usr/bin/git',['init','-q'],repo)); ok(cmd('/usr/bin/git',['add','.'],repo)); ok(cmd('/usr/bin/git',['-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','fixture'],repo))
  const head=cmd('/usr/bin/git',['rev-parse','HEAD'],repo).stdout.trim()
  ok(cmd(python,['-I','-B','-s',path.join(repo,'scripts/build-operator-importer-fixture.py'),'inputs','--root',input],repo))
  const manifest=path.join(input,'retained/retained-manifest.json'), leads=path.join(input,'public-leads.jsonl'), companies=path.join(input,'company-index.json'), registry=path.join(input,'source-registry.jsonl')
  const base=['--retained-root',path.join(input,'retained'),'--retained-manifest',manifest,'--retained-batch-id','synthetic-candidates','--public-leads',leads,'--company-index',companies,'--source-registry',registry,'--retained-manifest-sha256',hash(manifest),'--public-leads-sha256',hash(leads),'--company-index-sha256',hash(companies),'--source-registry-sha256',hash(registry)]
  ok(cmd(python,['-I','-B','-s',path.join(repo,'scripts/compile-operator-benefit-candidates.py'),...base,'--output-parent',prep,'--output-leaf','candidate'],repo))
  const decisions=path.join(input,'decisions.jsonl')
  ok(cmd(python,['-I','-B','-s',path.join(repo,'scripts/build-operator-importer-fixture.py'),'decisions','--root',input,'--candidate',path.join(prep,'candidate'),'--output',decisions],repo)); chmodSync(decisions,0o600)
  const args=['--workspace',work,'--reviewed-head',head,'--actor-id','operator-alpha','--requested-at','2026-11-26T01:00:00Z',...base,'--decisions',decisions,'--decisions-sha256',hash(decisions),'--producer-id','producer-alpha','--reviewer-id','reviewer-beta','--reviewed-at','2026-11-26T00:00:00Z','--request-key','request-1','--batch-id','81000000-0000-0000-0000-000000000010','--reviewed-item-namespace','81000000-0000-0000-0000','--publication-namespace','82000000-0000-0000-0000']
  return {tmp,repo,work,args,head,run:(command,extra=[])=>cmd(python,['-I','-B','-s',path.join(repo,'scripts/task13-operator-workflow.py'),command,...args,...extra],repo)}
}

test('fixed graph builds and revalidates a nonempty production-shaped chain',()=>{
  const f=setup()
  try {
    for (const stage of ['candidate','review','import']) { ok(f.run(`${stage}-dry-run`)); ok(f.run(`${stage}-build`)) }
    assert.ok(readFileSync(path.join(f.work,'import/reviewed-items.jsonl')).length>0)
    assert.notEqual(f.run('seal-local-dry-run').status,0)
    const approval=path.join(f.tmp,'approval'); mkdirSync(approval,{mode:0o700})
    assert.notEqual(f.run('approve-local-apply',['--approval-parent',approval]).status,0)
    writeFileSync(path.join(f.work,'dry-evidence.json'),'{}\n',{mode:0o600})
    writeFileSync(path.join(f.work,'dry-ledger.json'),'{}\n',{mode:0o600})
    assert.notEqual(f.run('seal-local-dry-run').status,0)
    writeFileSync(path.join(f.work,'import/reviewed-items.jsonl'),'altered\n')
    assert.notEqual(f.run('seal-local-dry-run').status,0)
  } finally { rmSync(f.tmp,{recursive:true,force:true}) }
})

test('generic commands and dirty reviewed trees are rejected',()=>{
  const f=setup()
  try {
    assert.notEqual(f.run('run-captured',['--command','/bin/true']).status,0)
    assert.notEqual(f.run('candidate-build',['--command','/bin/true']).status,0)
    writeFileSync(path.join(f.repo,'scripts/compile-operator-benefit-candidates.py'),'# altered\n',{flag:'a'})
    assert.notEqual(f.run('candidate-build').status,0)
  } finally { rmSync(f.tmp,{recursive:true,force:true}) }
})

test('private inputs reject symlinks, hardlinks, FIFOs, and oversized files',()=>{
  for(const kind of ['symlink','hardlink','fifo','oversize']) {
    const f=setup()
    try {
      const original=f.args[f.args.indexOf('--decisions')+1], target=path.join(f.tmp,kind)
      if(kind==='symlink') symlinkSync(original,target)
      if(kind==='hardlink') linkSync(original,target)
      if(kind==='fifo') ok(cmd('/usr/bin/mkfifo',[target],f.repo))
      if(kind==='oversize') writeFileSync(target,Buffer.alloc(2*1024*1024+1),{mode:0o600})
      const args=[...f.args]; args[args.indexOf('--decisions')+1]=target
      const r=cmd(python,['-I','-B','-s',path.join(f.repo,'scripts/task13-operator-workflow.py'),'candidate-build',...args],f.repo)
      assert.notEqual(r.status,0,kind)
      if(kind==='hardlink') unlinkSync(target)
    } finally { rmSync(f.tmp,{recursive:true,force:true}) }
  }
})

test('fixed importer boundary binds dry-run, approval and one-time consumption',()=>{
  const f=setup()
  try {
    for(const stage of ['candidate','review','import']) ok(f.run(`${stage}-build`))
    const fake=(command,extra=[],args=f.args)=>cmd(python,['-I','-B','-s',path.join(f.repo,'scripts/fixtures/task13/importer-adapter.py'),command,...args,...extra],f.repo)
    const approval=path.join(f.tmp,'approval'); mkdirSync(approval,{mode:0o700})
    assert.notEqual(fake('approve-local-apply',['--approval-parent',approval]).status,0)
    ok(fake('local-import-dry-run')); ok(fake('seal-local-dry-run'))
    const changed=[...f.args]; changed[changed.indexOf('--request-key')+1]='changed'
    assert.notEqual(fake('approve-local-apply',['--approval-parent',approval],changed).status,0)
    ok(fake('approve-local-apply',['--approval-parent',approval]))
    assert.notEqual(fake('local-apply',['--approval-parent',approval],changed).status,0)
    ok(fake('local-apply',['--approval-parent',approval]))
    unlinkSync(path.join(f.work,'apply-evidence.json'))
    assert.notEqual(fake('local-apply',['--approval-parent',approval]).status,0)
    const approval2=path.join(f.tmp,'approval2'); mkdirSync(approval2,{mode:0o700})
    assert.notEqual(fake('approve-local-apply',['--approval-parent',approval2]).status,0)
  } finally { rmSync(f.tmp,{recursive:true,force:true}) }
})
