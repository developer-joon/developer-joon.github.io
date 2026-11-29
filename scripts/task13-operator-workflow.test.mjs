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
  rmSync(path.join(repo,'scripts/fixtures/task13'),{recursive:true,force:true})
  const childTool=path.join(repo,'scripts/task13-child-tool.py'); writeFileSync(childTool,'#!/usr/bin/python3\n',{mode:0o700})
  ok(cmd('/usr/bin/git',['init','-q'],repo)); ok(cmd('/usr/bin/git',['add','.'],repo)); ok(cmd('/usr/bin/git',['-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','fixture'],repo))
  const head=cmd('/usr/bin/git',['rev-parse','HEAD'],repo).stdout.trim()
  ok(cmd(python,['-I','-B','-s',path.join(repo,'scripts/build-operator-importer-fixture.py'),'inputs','--root',input],repo))
  const manifest=path.join(input,'retained/retained-manifest.json'), leads=path.join(input,'public-leads.jsonl'), companies=path.join(input,'company-index.json'), registry=path.join(input,'source-registry.jsonl')
  const base=['--retained-root',path.join(input,'retained'),'--retained-manifest',manifest,'--retained-batch-id','synthetic-candidates','--public-leads',leads,'--company-index',companies,'--source-registry',registry,'--retained-manifest-sha256',hash(manifest),'--public-leads-sha256',hash(leads),'--company-index-sha256',hash(companies),'--source-registry-sha256',hash(registry)]
  ok(cmd(python,['-I','-B','-s',path.join(repo,'scripts/compile-operator-benefit-candidates.py'),...base,'--output-parent',prep,'--output-leaf','candidate'],repo))
  const decisions=path.join(input,'decisions.jsonl')
  ok(cmd(python,['-I','-B','-s',path.join(repo,'scripts/build-operator-importer-fixture.py'),'decisions','--root',input,'--candidate',path.join(prep,'candidate'),'--output',decisions],repo)); chmodSync(decisions,0o600)
  const args=['--workspace',work,'--reviewed-head',head,'--actor-id','operator-alpha','--requested-at','2026-11-26T01:00:00Z',...base,'--decisions',decisions,'--decisions-sha256',hash(decisions),'--producer-id','producer-alpha','--reviewer-id','reviewer-beta','--reviewed-at','2026-11-26T00:00:00Z','--request-key','request-1','--batch-id','81000000-0000-0000-0000-000000000010','--reviewed-item-namespace','81000000-0000-0000-0000','--publication-namespace','82000000-0000-0000-0000']
  return {tmp,repo,work,args,head,childTool,run:(command,extra=[])=>cmd(python,['-I','-B','-s',path.join(repo,'scripts/task13-operator-workflow.py'),command,...args,...extra],repo)}
}

function runInternalChild(f,{outcome,mutate}) {
  const controller=path.join(f.repo,'scripts/task13-operator-workflow.py')
  const payload=JSON.stringify({outcome,mutate,tool:f.childTool})
  const harness=`import importlib.util,json,sys\np=json.loads(sys.argv[1]);s=importlib.util.spec_from_file_location('controller',${JSON.stringify(controller)});m=importlib.util.module_from_spec(s);s.loader.exec_module(m);m.TOOL_IDENTITIES=[m.tool_identity(x) for x in (m.PYTHON,m.GIT,p['tool'])]\ncode="import pathlib,sys,time; p=pathlib.Path("+repr(p['tool'])+"); "+("p.write_bytes(b'changed'); " if p['mutate'] else "")+("time.sleep(10)" if p['outcome']=='timeout' else "sys.exit(23)")\ntry:m.child([m.PYTHON,'-I','-B','-s','-c',code],m.Path(${JSON.stringify(f.work)}),${JSON.stringify(f.head)},timeout_seconds=.12,term_grace_seconds=.05)\nexcept m.Rejected as e: print(e.category);sys.exit(0)\nsys.exit(9)`
  return cmd(python,['-I','-B','-s','-c',harness,payload],f.repo)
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

test('public importer boundary has exact fixed Node argv',()=>{
  const f=setup()
  try {
    assert.notEqual(f.run('local-import-dry-run',['--executable','/bin/true']).status,0)
    assert.notEqual(f.run('local-import-dry-run',['--extra-arg','--apply']).status,0)
    const controller=path.join(f.repo,'scripts/task13-operator-workflow.py')
    const harness=`import importlib.util,json,sys\ns=importlib.util.spec_from_file_location('controller',sys.argv[1]);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);a=m.parser().parse_args(['local-import-dry-run',*sys.argv[2:]]);print(json.dumps(m.importer_argv(a,m.Path(a.workspace),'dry-run')))`
    const planned=cmd(python,['-I','-B','-s','-c',harness,controller,...f.args],f.repo); ok(planned)
    const names=['retained-root','retained-manifest','retained-batch-id','public-leads','company-index','source-registry','retained-manifest-sha256','public-leads-sha256','company-index-sha256','source-registry-sha256','decisions','decisions-sha256','producer-id','reviewer-id','reviewed-at','request-key','batch-id','reviewed-item-namespace','publication-namespace']
    const expected=['/usr/bin/node',path.join(f.repo,'scripts/apply-operator-benefit-import.mjs'),'--dry-run','--candidate-dir',path.join(f.work,'candidate'),'--review-dir',path.join(f.work,'review'),'--import-dir',path.join(f.work,'import')]
    for(const name of names) expected.push(`--${name}`,f.args[f.args.indexOf(`--${name}`)+1])
    assert.deepEqual(JSON.parse(planned.stdout),expected)
  } finally { rmSync(f.tmp,{recursive:true,force:true}) }
})

test('final-transition help keeps documented required flags synchronized',()=>{
  const common=['workspace','reviewed-head','actor-id','requested-at','retained-root','retained-manifest','retained-batch-id','public-leads','company-index','source-registry','retained-manifest-sha256','public-leads-sha256','company-index-sha256','source-registry-sha256','decisions','decisions-sha256','producer-id','reviewer-id','reviewed-at','request-key','batch-id','reviewed-item-namespace','publication-namespace']
  const harness=`import importlib.util,sys\ns=importlib.util.spec_from_file_location('controller',sys.argv[1]);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);print(m.parser()._subparsers._group_actions[0].choices[sys.argv[2]].format_help())`
  for(const command of ['approve-local-apply','local-apply','reconcile']) {
    const help=cmd(python,['-I','-B','-s','-c',harness,path.join(source,'scripts/task13-operator-workflow.py'),command],source); ok(help)
    const flags=[...help.stdout.matchAll(/--([a-z][a-z0-9-]*)/g)].map(match=>match[1]).filter(name=>name!=='help')
    assert.deepEqual(new Set(flags),new Set(command==='reconcile'?common:[...common,'approval-parent']))
  }
})

test('post-child revision and tool checks override failure and timeout classifications',()=>{
  for(const outcome of ['nonzero','timeout']) {
    const changed=setup()
    try {
      const result=runInternalChild(changed,{outcome,mutate:true}); ok(result)
      assert.equal(result.stdout,'revision-tool-drift\n',`${outcome}: ${result.stdout}${result.stderr}`)
      assert.doesNotMatch(result.stderr,/Traceback|changed|task13-test/)
    } finally { rmSync(changed.tmp,{recursive:true,force:true}) }
    const stable=setup()
    try {
      const result=runInternalChild(stable,{outcome,mutate:false}); ok(result)
      assert.equal(result.stdout,`child-${outcome}\n`,`${outcome}: ${result.stdout}${result.stderr}`)
    } finally { rmSync(stable.tmp,{recursive:true,force:true}) }
  }
})
