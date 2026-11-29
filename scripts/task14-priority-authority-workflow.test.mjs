import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {copyFileSync,mkdtempSync,mkdirSync,readFileSync,writeFileSync,chmodSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')
const script=path.join(repo,'scripts/task14-priority-authority-workflow.py')
const python='/usr/bin/python3'
const commands=['preflight','select','acquire','adjudication-init','adjudication-seal','aggregate','candidate-input-init','candidate-input-seal','candidate-review-init','candidate-review-seal','import','local-dry-run','local-apply','reconcile','verify-handoff']
const run=(args,env={})=>spawnSync(python,['-I','-B','-s',script,...args],{cwd:repo,encoding:'utf8',env:{PATH:'/usr/bin:/bin',HOME:'/nonexistent',LANG:'C.UTF-8',LC_ALL:'C.UTF-8',...env}})

test('help exposes exactly the frozen command surface',()=>{
  const result=run(['--help']);assert.equal(result.status,0,result.stderr)
  for(const command of commands)assert.match(result.stdout,new RegExp(`\\b${command}\\b`))
  assert.doesNotMatch(result.stdout,/executable|extra-arg|command-manifest|plugin/)
})

test('only frozen shard and seal options are accepted',()=>{
  assert.notEqual(run(['acquire','--shard','10']).status,0)
  assert.notEqual(run(['acquire','--shard','0']).status,0)
  assert.notEqual(run(['adjudication-seal','--shard','00','--decision-sha256','A'.repeat(64)]).status,0)
  assert.notEqual(run(['candidate-input-seal','--input-sha256','0'.repeat(63)]).status,0)
  assert.notEqual(run(['preflight','--executable','/bin/true']).status,0)
})

test('production parser accepts no workspace argv',()=>{
  assert.notEqual(run(['preflight','--workspace','/tmp/private']).status,0)
})

test('descriptor parser enforces exact keys and ordered ten shards',()=>{
  const code=`import importlib.util,json,sys\ns=importlib.util.spec_from_file_location('w',sys.argv[1]);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)\ntry:m.validate_inputs_descriptor(json.loads(sys.stdin.read()),repo=m.REPO,handoff=None)\nexcept m.Rejected:sys.exit(0)\nsys.exit(7)`
  const base={schema:'operator-benefit-priority-candidate-inputs/v1',retained:{root:'/x/r',manifest:'/x/r/m',batch_id:'b',manifest_sha256:'1'.repeat(64)},public_leads:{path:'/x/l',sha256:'2'.repeat(64)},company_index:{path:'/x/c',sha256:'3'.repeat(64)},source_registry:{path:'/x/s',sha256:'4'.repeat(64)},priority_selection:{root:'/x/p',sha256:'5'.repeat(64)},priority_registry:{path:'/x/g',sha256:'6'.repeat(64)},authority_shards:Array.from({length:10},(_,i)=>({shard_id:String(i).padStart(2,'0'),package_root:`/x/a/${i}`,package_sha256:'7'.repeat(64),authority_row_ledger_sha256:'8'.repeat(64)}))}
  const invoke=value=>spawnSync(python,['-I','-B','-s','-c',code,script],{cwd:repo,input:JSON.stringify(value)})
  for(const mutate of [v=>v.authority_shards.pop(),v=>v.authority_shards.push({...v.authority_shards[0]}),v=>v.authority_shards.push({shard_id:'10',package_root:'/x/z',package_sha256:'7'.repeat(64),authority_row_ledger_sha256:'8'.repeat(64)}),v=>v.authority_shards.reverse(),v=>v.extra=true]){const v=structuredClone(base);mutate(v);assert.equal(invoke(v).status,0)}
  assert.equal(invoke(base).status,7)
})

test('preflight requires private external workspace and one handoff root',()=>{
  const root=mkdtempSync(path.join(tmpdir(),'priority-workflow-')),workspace=path.join(root,'workspace'),handoff=path.join(root,'handoff')
  try{
    mkdirSync(workspace,{mode:0o700});mkdirSync(handoff,{mode:0o700});mkdirSync(path.join(handoff,'candidate'),{mode:0o700});mkdirSync(path.join(handoff,'pins'),{mode:0o700});for(let i=0;i<10;i++)mkdirSync(path.join(handoff,`shard-${String(i).padStart(2,'0')}`),{mode:0o700})
    chmodSync(workspace,0o700);chmodSync(handoff,0o700)
    const result=run(['preflight'],{PRIORITY_V3_WORKSPACE:workspace,OPERATOR_PRIORITY_HANDOFF_ROOT:handoff})
    assert.notEqual(result.status,0) // historical pins are deliberately absent
    assert.doesNotMatch(result.stderr,new RegExp(root.replaceAll('/','\\/')))
  }finally{rmSync(root,{recursive:true,force:true})}
})

test('controller package pin is the canonical raw-digest tree pin',()=>{
  const root=mkdtempSync(path.join(tmpdir(),'priority-tree-pin-'))
  try{
    chmodSync(root,0o700);writeFileSync(path.join(root,'a'),Buffer.from('alpha'),{mode:0o600});writeFileSync(path.join(root,'b'),Buffer.from('beta'),{mode:0o600})
    const code=`import importlib.util,sys\ns=importlib.util.spec_from_file_location('w',sys.argv[1]);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);sys.path.insert(0,str(m.REPO))\nfrom scripts.operator_benefits.evidence_v3_schema import package_tree_digest\nfrom pathlib import Path\nr=Path(sys.argv[2]);files={p.name:p.read_bytes() for p in r.iterdir()}\nassert m.package_tree_pin(r)==package_tree_digest(files)`
    const result=spawnSync(python,['-I','-B','-s','-c',code,script,root],{cwd:repo,encoding:'utf8'})
    assert.equal(result.status,0,result.stderr)
  }finally{rmSync(root,{recursive:true,force:true})}
})

test('local stages use the externally pinned Node identity',()=>{
  const root=mkdtempSync(path.join(tmpdir(),'priority-node-')),node=path.join(root,'node')
  try{
    copyFileSync(process.execPath,node);chmodSync(node,0o700)
    const pin=createHash('sha256').update(readFileSync(node)).digest('hex')
    const code=`import importlib.util,sys,json\ns=importlib.util.spec_from_file_location('w',sys.argv[1]);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)\npins={'review-decisions.sha256':'5'*64,'inputs.sha256':'6'*64,'paraphrases.sha256':'7'*64}\ndef read(path,*_):\n name=getattr(path,'name','')\n if name=='reviewer-receipt.json':return json.dumps({'reviewed_at':'2026-11-30T00:00:00Z'}).encode()\n return (pins[name]+'\\n').encode()\nm.private_file=read\nnode=m.validated_node({'OPERATOR_PRIORITY_NODE_BIN':sys.argv[2],'OPERATOR_PRIORITY_NODE_SHA256':sys.argv[3]})\nfor command,mode in [('local-dry-run','--dry-run'),('local-apply','--apply'),('reconcile','--reconcile')]:\n a=m.local_importer_argv(command,{'retained':{'root':'/r','manifest':'/r/m','batch_id':'b','manifest_sha256':'1'*64},'public_leads':{'path':'/l','sha256':'2'*64},'company_index':{'path':'/c','sha256':'3'*64},'source_registry':{'path':'/s','sha256':'4'*64}},'/w','/h',{'request_key':'request','batch_id':'81000000-0000-0000-0000-000000000010','reviewed_item_namespace':'82000000-0000-0000-0000','publication_namespace':'83000000-0000-0000-0000'},node)\n assert a[0]==sys.argv[2] and mode in a and '--inputs-json' in a`
    const result=spawnSync(python,['-I','-B','-s','-c',code,script,node,pin],{cwd:repo,encoding:'utf8'})
    assert.equal(result.status,0,result.stderr)
    assert.notEqual(spawnSync(python,['-I','-B','-s','-c',code,script,node,'0'.repeat(64)],{cwd:repo}).status,0)
  }finally{rmSync(root,{recursive:true,force:true})}
})

test('controller uses the shared bounded runner and has no subprocess.run timeout',()=>{
  const source=spawnSync('/usr/bin/grep',['-n','subprocess.run',script],{encoding:'utf8'})
  assert.notEqual(source.status,0,source.stdout)
})

test('local handoff chain rejects any cross-stage authority mismatch',()=>{
  const code=`import importlib.util,json,sys\ns=importlib.util.spec_from_file_location('w',sys.argv[1]);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)\nbase={'protocol':'operator-import-result/v2','mode':'dry-run','status':'applied','request_id':'request','batch_id':'81000000-0000-0000-0000-000000000010','request_sha256':'1'*64,'candidate_inventory_sha256':'2'*64,'reviewer_receipt_sha256':'3'*64,'import_batch_sha256':'4'*64,'priority_selection_sha256':'5'*64,'priority_registry_sha256':'6'*64,'company_count':1,'reviewed_item_count':1,'publication_count':1,'source_count':1,'catalog_sha256':'7'*64,'db_revisions':[{'candidate_id':'candidate','publication_id':'83000000-0000-0000-0000-000000000001','revision':1}],'full_readback':True,'rollback_verified':True}\na=m.validate_local_result('local-dry-run',json.dumps(base).encode());b=m.validate_local_result('local-apply',json.dumps({**base,'mode':'apply','rollback_verified':False}).encode());c=m.validate_local_result('reconcile',json.dumps({**base,'mode':'reconcile','status':'replayed','rollback_verified':False}).encode());assert m.validate_local_chain([a,b,c]);b['candidate_inventory_sha256']='8'*64\ntry:m.validate_local_chain([a,b,c])\nexcept m.Rejected:sys.exit(0)\nsys.exit(7)`
  const result=spawnSync(python,['-I','-B','-s','-c',code,script],{cwd:repo,encoding:'utf8'})
  assert.equal(result.status,0,result.stderr)
})
