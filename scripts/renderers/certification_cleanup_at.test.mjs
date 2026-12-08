#!/usr/bin/env node

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { closeSync, openSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import test from 'node:test'

const helper=path.join(import.meta.dirname,'certification_cleanup_at.py')
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const clone=value=>structuredClone(value)
const controlFor=request=>`.certification-cleanup-${request.owner.transaction.slice(0,32)}`
const quarantinesFor=request=>{const transaction=request.owner.transaction,roles=[['artifact',request.artifact?.name],['descriptor',request.descriptor?.temporary],['stage',request.stage?.name],['container',request.container?.name]].filter(([,name])=>name);return roles.map(([role,name])=>`.certification-quarantine-${transaction.slice(0,16)}-${role}-${sha(Buffer.from(`${transaction}\0${role}\0${name}`)).slice(0,16)}`)}
const authorityOwner=owner=>Object.fromEntries(['service','protocol','version','artifact','descriptor','transaction'].map(key=>[key,owner[key]]))
const expectedRoles=owner=>({artifact:owner.artifact,descriptor:owner.descriptor,descriptorTemporary:`.certification-descriptor-${owner.transaction.slice(0,32)}`,stage:`.certification-final-${owner.transaction.slice(0,32)}`,container:`.certification-final-${owner.transaction.slice(0,32)}`})
const roleToken=owner=>owner.transaction.slice(0,32)
const useContainer=request=>{request.container={name:request.stage.name,id:[...request.stage.containerId]};request.stage=null;request.owner.container=request.container.name;request.owner.stage=null;return request.container}

async function inventory(root){
  const entries=[]
  async function walk(relative=''){
    const target=relative?path.join(root,...relative.split('/')):root,stat=await lstat(target)
    const item={path:relative,kind:stat.isDirectory()?'directory':'file',id:[stat.dev,stat.ino],mode:stat.mode&0o7777}
    if(stat.isFile()){const bytes=await readFile(target);Object.assign(item,{size:stat.size,sha256:sha(bytes)})}
    entries.push(item)
    if(stat.isDirectory())for(const name of (await readdir(target)).sort())await walk(relative?`${relative}/${name}`:name)
  }
  await walk();return entries
}

async function fixture(){
  const parent=await mkdtemp(path.join(os.tmpdir(),'certification-cleanup-helper-'));await chmod(parent,0o700)
  const descriptorBytes=Buffer.from('x')
  const artifactName='artifact',artifactPath=path.join(parent,artifactName)
  const baseOwner={service:'certifications',protocol:'certification-cleanup',version:'v1',artifact:artifactName,descriptor:'candidate-v1.json',transaction:'e'.repeat(64)},token=roleToken(baseOwner)
  const stageContainerName=`.certification-final-${token}`,stageContainerPath=path.join(parent,stageContainerName),stageRoot=artifactName,stagePath=path.join(stageContainerPath,stageRoot)
  const expectedDescriptorName=`.certification-descriptor-${token}`,expectedDescriptorPath=path.join(parent,expectedDescriptorName)
  await mkdir(path.join(artifactPath,'d'),{recursive:true,mode:0o700});await writeFile(path.join(artifactPath,'a'),Buffer.from('artifact-a'),{mode:0o600});await writeFile(path.join(artifactPath,'d','b'),Buffer.from('artifact-b'),{mode:0o600})
  await mkdir(stagePath,{recursive:true,mode:0o700});await writeFile(path.join(stagePath,'c'),Buffer.from('stage-c'),{mode:0o600})
  await writeFile(expectedDescriptorPath,descriptorBytes,{mode:0o600})
  const parentStat=await lstat(parent),descriptorStat=await lstat(expectedDescriptorPath),stageContainerStat=await lstat(stageContainerPath)
  const artifactInventory=await inventory(artifactPath),stageInventory=await inventory(stagePath)
  const request={
    parent:{dev:parentStat.dev,ino:parentStat.ino,uid:parentStat.uid},
    stage:{name:stageContainerName,containerId:[stageContainerStat.dev,stageContainerStat.ino],root:stageRoot,inventory:stageInventory},
    artifact:{name:artifactName,inventory:artifactInventory},
    descriptor:{name:'candidate-v1.json',temporary:expectedDescriptorName,id:[descriptorStat.dev,descriptorStat.ino],mode:descriptorStat.mode&0o7777,size:descriptorStat.size,sha256:sha(descriptorBytes)},
    container:null,
    owner:{...baseOwner,stage:stageContainerName,container:null},
  }
  return{parent,descriptorPath:expectedDescriptorPath,descriptorBytes,artifactPath,stageContainerPath,stagePath,request,async cleanup(){await rm(parent,{recursive:true,force:true})}}
}

function run(parent,request,{raw=false,fault,expectedOwner,roles,expectedControl}={}){const fd=openSync(parent,'r');try{const owner=expectedOwner??authorityOwner(request.owner),expected={owner,roles:roles??expectedRoles(owner),control:expectedControl??controlFor(request)};return spawnSync('/usr/bin/python3',[helper,JSON.stringify(expected)],{input:raw?request:Buffer.from(JSON.stringify(request)),encoding:'utf8',stdio:['pipe','pipe','pipe',fd],env:{PATH:'/usr/bin:/bin',LANG:'C',...(fault?{DATA_ATLAS_CERTIFICATION_CLEANUP_TEST_FAULT:fault}:{})}})}finally{closeSync(fd)}}

async function snapshot(root){
  const out=[]
  async function walk(relative=''){
    const target=relative?path.join(root,...relative.split('/')):root,stat=await lstat(target)
    out.push([relative,stat.dev,stat.ino,stat.mode,stat.size,stat.isFile()?sha(await readFile(target)):null])
    if(stat.isDirectory())for(const name of (await readdir(target)).sort())await walk(relative?`${relative}/${name}`:name)
  }
  await walk();return out
}

async function rejectedWithoutMutation(label,mutate){await test(label,async()=>{const f=await fixture();try{
  const request=clone(f.request),before=await snapshot(f.parent),expectedOwner=authorityOwner(request.owner),expectedControl=controlFor(request),value=mutate(request)
  const raw=typeof value==='string'||Buffer.isBuffer(value),result=run(f.parent,value??request,{raw,expectedOwner,expectedControl})
  assert.deepEqual([result.status,result.stdout,result.stderr],[12,'','']);assert.deepEqual(await snapshot(f.parent),before)
}finally{await f.cleanup()}})}

async function rejectedCurrentMutation(label,mutate,{reorder=false}={}){await test(label,async()=>{const f=await fixture();try{
  await mutate(f)
  const before=await snapshot(f.parent)
  const request=reorder?{owner:f.request.owner,parent:f.request.parent,artifact:f.request.artifact,descriptor:f.request.descriptor,container:f.request.container,stage:f.request.stage}:f.request
  const result=run(f.parent,request)
  assert.deepEqual([result.status,result.stdout,result.stderr],[12,'',''])
  assert.deepEqual(await snapshot(f.parent),before)
}finally{await f.cleanup()}})}

const mkfifo=target=>{const result=spawnSync('/usr/bin/mkfifo',[target]);assert.equal(result.status,0,result.stderr?.toString())}

async function waitUntilStopped(pid){
  for(let attempt=0;attempt<500;attempt++){
    try{if(/^State:\s+T/m.test(await readFile(`/proc/${pid}/status`,'utf8')))return}catch{}
    await new Promise(resolve=>setTimeout(resolve,2))
  }
  throw Error('cleanup helper did not stop after initial global verification')
}

await test('bool size is rejected before descriptor unlink',async()=>{const f=await fixture();try{
  f.request.descriptor.size=true
  const before=await snapshot(f.parent),result=run(f.parent,f.request)
  assert.deepEqual([result.status,result.stdout,result.stderr],[12,'','']);assert.deepEqual(await snapshot(f.parent),before)
}finally{await f.cleanup()}})

await test('exact reproduced bool mode and size request is rejected before mode-0001 descriptor unlink',async()=>{const f=await fixture();try{
  await chmod(f.descriptorPath,0o001);f.request.descriptor.mode=true;f.request.descriptor.size=true
  const before=await lstat(f.descriptorPath),entries=await readdir(f.parent),result=run(f.parent,f.request),after=await lstat(f.descriptorPath)
  assert.deepEqual([result.status,result.stdout,result.stderr],[12,'','']);assert.deepEqual([after.dev,after.ino,after.mode,after.size],[before.dev,before.ino,before.mode,before.size]);assert.deepEqual(await readdir(f.parent),entries)
  await chmod(f.descriptorPath,0o600);assert.equal((await readFile(f.descriptorPath)).equals(f.descriptorBytes),true)
}finally{await f.cleanup()}})

await test('valid exact inventories clean owner-derived artifact, descriptor, and stage',async()=>{const f=await fixture();try{
  f.request.artifact.inventory.reverse() // Inventory order is deliberately non-semantic.
  const result=run(f.parent,f.request);assert.deepEqual([result.status,result.stdout,result.stderr],[0,'','']);assert.deepEqual(await readdir(f.parent),[])
}finally{await f.cleanup()}})

await test('valid exact identities clean owner-derived artifact, descriptor, and empty container',async()=>{const f=await fixture();try{
  await rm(f.stagePath,{recursive:true});useContainer(f.request)
  const result=run(f.parent,f.request);assert.deepEqual([result.status,result.stdout,result.stderr],[0,'','']);assert.deepEqual(await readdir(f.parent),[])
}finally{await f.cleanup()}})

await test('operation object key order is non-semantic for valid cleanup',async()=>{const f=await fixture();try{
  const request={owner:f.request.owner,container:f.request.container,descriptor:f.request.descriptor,artifact:f.request.artifact,parent:f.request.parent,stage:f.request.stage}
  const result=run(f.parent,request);assert.deepEqual([result.status,result.stdout,result.stderr],[0,'','']);assert.deepEqual(await readdir(f.parent),[])
}finally{await f.cleanup()}})

await test('owner-bound request cleans under retained parent despite pathname mode drift',async()=>{const f=await fixture();try{
  await chmod(f.parent,0o2700)
  const result=run(f.parent,f.request);assert.deepEqual([result.status,result.stdout,result.stderr],[0,'','']);assert.deepEqual(await readdir(f.parent),[])
}finally{await chmod(f.parent,0o700).catch(()=>{});await f.cleanup()}})

await test('owner expected-output mismatch rejects before deleting exact other-output operation',async()=>{const f=await fixture();try{
  const foreignPath=path.join(f.parent,'other-output');await rename(f.artifactPath,foreignPath)
  f.request.artifact.name='other-output';f.request.owner.artifact='expected-output'
  const before=await snapshot(f.parent),result=run(f.parent,f.request)
  assert.deepEqual([result.status,result.stdout,result.stderr],[12,'','']);assert.deepEqual(await snapshot(f.parent),before)
}finally{await f.cleanup()}})

await test('external expected owner rejects a stale self-consistent foreign transaction without mutation',async()=>{const f=await fixture();try{
  const expected=authorityOwner(f.request.owner),foreignOwner={...f.request.owner,artifact:'foreign',transaction:'f'.repeat(64)},token=roleToken(foreignOwner),foreignArtifact=path.join(f.parent,'foreign'),foreignContainer=path.join(f.parent,`.certification-final-${token}`),foreignDescriptor=path.join(f.parent,`.certification-descriptor-${token}`)
  await rename(f.artifactPath,foreignArtifact);await rename(path.join(f.stageContainerPath,f.request.stage.root),path.join(f.stageContainerPath,'foreign'));await rename(f.stageContainerPath,foreignContainer);await rename(f.descriptorPath,foreignDescriptor)
  f.request.artifact.name='foreign';f.request.stage.name=path.basename(foreignContainer);f.request.stage.root='foreign';f.request.descriptor.temporary=path.basename(foreignDescriptor);f.request.owner={...foreignOwner,stage:f.request.stage.name,container:null}
  const before=await snapshot(f.parent),result=run(f.parent,f.request,{expectedOwner:expected})
  assert.deepEqual([result.status,result.stdout,result.stderr],[12,'','']);assert.deepEqual(await snapshot(f.parent),before)
}finally{await f.cleanup()}})

for(const [label,mutate] of [
  ['service',request=>{request.owner.service='other'}],
  ['protocol',request=>{request.owner.protocol='other'}],
  ['version',request=>{request.owner.version='v2'}],
  ['transaction',request=>{request.owner.transaction='f'.repeat(64)}],
  ['descriptor owner',request=>{request.owner.descriptor='other.json'}],
  ['descriptor role',request=>{request.descriptor.name='other.json'}],
  ['stage role',request=>{request.owner.stage=`.certification-final-${'d'.repeat(32)}`}],
  ['stage root',request=>{request.stage.root='other'}],
  ['container role',request=>{request.owner.container=`.certification-final-${'d'.repeat(32)}`}],
  ['simultaneous stage/container roles',request=>{request.container={name:request.stage.name,id:request.stage.containerId};request.owner.container=request.owner.stage}],
  ['stage/descriptor role swap',request=>{request.stage.name=request.descriptor.temporary;request.owner.stage=request.stage.name}],
  ['descriptor/stage role swap',request=>{request.descriptor.temporary=request.stage.name}],
  ['foreign owner-derived stage',request=>{request.stage.name=`.certification-final-${'d'.repeat(32)}`;request.owner.stage=request.stage.name}],
  ['foreign owner-derived descriptor temporary',request=>{request.descriptor.temporary=`.certification-descriptor-${'d'.repeat(32)}`}],
  ['stage/descriptor transaction mismatch',request=>{request.descriptor.temporary=`.certification-descriptor-${roleToken(request.owner).slice(0,16)}${'b'.repeat(16)}`}],
  ['descriptor temporary aliases quarantine grammar',request=>{request.descriptor.temporary=`.certification-quarantine-${'a'.repeat(16)}-descriptor-${'b'.repeat(16)}`}],
  ['duplicate artifact/descriptor names',request=>{request.owner.artifact='candidate-v1.json';request.artifact.name='candidate-v1.json'}],
])await rejectedWithoutMutation(`owner/role binding rejects ${label}`,mutate)

await test('external transaction control digest mismatch is rejected without mutation',async()=>{const f=await fixture();try{
  const before=await snapshot(f.parent),result=run(f.parent,f.request,{expectedControl:`.certification-cleanup-${'0'.repeat(32)}`})
  assert.deepEqual([result.status,result.stdout,result.stderr],[12,'','']);assert.deepEqual(await snapshot(f.parent),before)
}finally{await f.cleanup()}})

for(const role of ['artifact','descriptor','descriptorTemporary','stage','container'])await test(`independent expected ${role} role mismatch is rejected without mutation`,async()=>{const f=await fixture();try{
  const roles=expectedRoles(f.request.owner);roles[role]=role==='artifact'?'other-output':role==='descriptor'?'other.json':role==='descriptorTemporary'?`.certification-descriptor-${'0'.repeat(32)}`:`.certification-final-${'0'.repeat(32)}`
  const before=await snapshot(f.parent),result=run(f.parent,f.request,{roles})
  assert.deepEqual([result.status,result.stdout,result.stderr],[12,'','']);assert.deepEqual(await snapshot(f.parent),before)
}finally{await f.cleanup()}})

await test('pre-existing deterministic quarantine is rejected before control creation or mutation',async()=>{const f=await fixture();try{
  const quarantine=quarantinesFor(f.request)[1];await writeFile(path.join(f.parent,quarantine),Buffer.from('foreign-quarantine'),{mode:0o600})
  const before=await snapshot(f.parent),result=run(f.parent,f.request)
  assert.deepEqual([result.status,result.stdout,result.stderr],[12,'','']);assert.deepEqual(await snapshot(f.parent),before)
}finally{await f.cleanup()}})

await test('altered retained quarantine basename is indeterminate without further mutation',async()=>{const f=await fixture();try{
  const failed=run(f.parent,f.request,{fault:'fsync-precommit'});assert.deepEqual([failed.status,failed.stdout,failed.stderr],[13,'',''])
  const quarantine=quarantinesFor(f.request)[0],altered=`.certification-quarantine-${f.request.owner.transaction.slice(0,16)}-artifact-${'0'.repeat(16)}`
  await rename(path.join(f.parent,quarantine),path.join(f.parent,altered));const before=await snapshot(f.parent),retry=run(f.parent,f.request)
  assert.deepEqual([retry.status,retry.stdout,retry.stderr],[13,'','']);assert.deepEqual(await snapshot(f.parent),before)
}finally{await f.cleanup()}})

await test('quarantine rename failure fully restores and reports rejected-no-mutation',async()=>{const f=await fixture();try{
  const before=await snapshot(f.parent),result=run(f.parent,f.request,{fault:'rename-2'})
  assert.deepEqual([result.status,result.stdout,result.stderr],[12,'','']);assert.deepEqual(await snapshot(f.parent),before)
}finally{await f.cleanup()}})

for(const fault of ['rename-2+restore-1','unlink-2','rmdir-1','fsync-precommit','fsync-postcommit'])await test(`${fault} is indeterminate and exact retry reconciles`,async()=>{const f=await fixture();try{
  const failed=run(f.parent,f.request,{fault});assert.deepEqual([failed.status,failed.stdout,failed.stderr],[13,'',''],fault)
  assert.ok((await readdir(f.parent)).some(name=>name.startsWith('.certification-cleanup-')),fault)
  const retry=run(f.parent,f.request);assert.deepEqual([retry.status,retry.stdout,retry.stderr],[0,'',''],fault);assert.deepEqual(await readdir(f.parent),[],fault)
}finally{await f.cleanup()}})

await rejectedCurrentMutation('array-last stage mismatch is globally rejected before any operation deletion',async f=>{
  await writeFile(path.join(f.stagePath,'c'),Buffer.from('stage-X'))
},{reorder:true})

for(const [label,mutate] of [
  ['extra',f=>writeFile(path.join(f.stagePath,'extra'),Buffer.from('foreign'))],
  ['missing',f=>rm(path.join(f.stagePath,'c'))],
  ['replaced',async f=>{const target=path.join(f.stagePath,'c');await rm(target);await writeFile(target,Buffer.from('stage-c'),{mode:0o600})}],
  ['symlink',async f=>{const target=path.join(f.stagePath,'c');await rm(target);await symlink(f.descriptorPath,target)}],
  ['FIFO',async f=>{const target=path.join(f.stagePath,'c');await rm(target);mkfifo(target)}],
  ['mode',f=>chmod(path.join(f.stagePath,'c'),0o640)],
  ['size',f=>writeFile(path.join(f.stagePath,'c'),Buffer.from('stage-longer'))],
  ['hash',f=>writeFile(path.join(f.stagePath,'c'),Buffer.from('stage-X'))],
])await rejectedCurrentMutation(`stage ${label} mutation preserves every operation`,mutate)

for(const [label,mutate] of [
  ['replaced',async f=>{await rm(f.descriptorPath);await writeFile(f.descriptorPath,f.descriptorBytes,{mode:0o600})}],
  ['symlink',async f=>{await rm(f.descriptorPath);await symlink(path.join(f.artifactPath,'a'),f.descriptorPath)}],
  ['FIFO',async f=>{await rm(f.descriptorPath);mkfifo(f.descriptorPath)}],
  ['mode',f=>chmod(f.descriptorPath,0o640)],
  ['size',f=>writeFile(f.descriptorPath,Buffer.from('longer'))],
  ['hash',f=>writeFile(f.descriptorPath,Buffer.from('y'))],
])await rejectedCurrentMutation(`descriptor ${label} mutation preserves every operation`,mutate)

for(const [label,mutate] of [
  ['extra',f=>writeFile(path.join(f.artifactPath,'extra'),Buffer.from('foreign'))],
  ['missing',f=>rm(path.join(f.artifactPath,'a'))],
  ['replaced',async f=>{const target=path.join(f.artifactPath,'a');await rm(target);await writeFile(target,Buffer.from('artifact-a'),{mode:0o600})}],
  ['symlink',async f=>{const target=path.join(f.artifactPath,'a');await rm(target);await symlink(f.descriptorPath,target)}],
  ['FIFO',async f=>{const target=path.join(f.artifactPath,'a');await rm(target);mkfifo(target)}],
  ['mode',f=>chmod(path.join(f.artifactPath,'a'),0o640)],
  ['size',f=>writeFile(path.join(f.artifactPath,'a'),Buffer.from('artifact-longer'))],
  ['hash',f=>writeFile(path.join(f.artifactPath,'a'),Buffer.from('artifact-X'))],
])await rejectedCurrentMutation(`artifact ${label} mutation preserves every operation`,mutate)

await rejectedCurrentMutation('empty container identity mutation preserves every operation',async f=>{
  const staleId=f.request.stage.containerId,name=f.request.stage.name;await rm(f.stageContainerPath,{recursive:true});await mkdir(f.stageContainerPath,{mode:0o700});f.request.stage=null;f.request.owner.stage=null;f.request.container={name,id:staleId};f.request.owner.container=name
})
await rejectedCurrentMutation('stage root identity mutation preserves every operation',async f=>{
  const moved=path.join(f.stageContainerPath,'moved-stage');await rename(f.stagePath,moved);await mkdir(f.stagePath,{mode:0o700});await writeFile(path.join(f.stagePath,'c'),Buffer.from('stage-c'),{mode:0o600})
})
await rejectedCurrentMutation('stage container identity mutation preserves every operation',async f=>{
  const moved=path.join(f.parent,'moved-container');await rename(f.stageContainerPath,moved);await mkdir(f.stagePath,{recursive:true,mode:0o700});await writeFile(path.join(f.stagePath,'c'),Buffer.from('stage-c'),{mode:0o600})
})

await test('second global revalidation rejects a later operation mutation before deletion',async()=>{const f=await fixture();let child;try{
  const fd=openSync(f.parent,'r')
  child=spawn('/usr/bin/python3',[helper,JSON.stringify({owner:authorityOwner(f.request.owner),roles:expectedRoles(f.request.owner),control:controlFor(f.request)})],{stdio:['pipe','pipe','pipe',fd],env:{PATH:'/usr/bin:/bin',LANG:'C',DATA_ATLAS_CERTIFICATION_CLEANUP_TEST_STOP_AFTER_VERIFY:'1'}})
  closeSync(fd)
  let stdout='',stderr='';child.stdout.setEncoding('utf8').on('data',chunk=>stdout+=chunk);child.stderr.setEncoding('utf8').on('data',chunk=>stderr+=chunk)
  child.stdin.end(Buffer.from(JSON.stringify(f.request)))
  await waitUntilStopped(child.pid)
  await writeFile(path.join(f.stagePath,'c'),Buffer.from('stage-X'))
  const before=await snapshot(f.parent),closed=new Promise(resolve=>child.once('close',(code,signal)=>resolve({code,signal})))
  child.kill('SIGCONT')
  const result=await closed;child=null
  assert.deepEqual([result.code,result.signal,stdout,stderr],[12,null,'',''])
  assert.deepEqual(await snapshot(f.parent),before)
}finally{if(child){child.kill('SIGCONT');child.kill('SIGKILL')}await f.cleanup()}})

const scalarMutations=[['bool',true],['float',1.5],['null',null],['string','1'],['negative',-1],['overflow',Number.MAX_SAFE_INTEGER+1]]
for(const field of ['dev','ino','uid'])for(const [name,value] of scalarMutations)await rejectedWithoutMutation(`parent ${field} rejects ${name}`,request=>{request.parent[field]=value})
for(const target of [
  ['descriptor mode',r=>r.descriptor,'mode',0o10000],['descriptor size',r=>r.descriptor,'size',32*1024*1024+1],
  ['inventory mode',r=>r.artifact.inventory.find(x=>x.kind==='file'),'mode',0o10000],['inventory size',r=>r.artifact.inventory.find(x=>x.kind==='file'),'size',32*1024*1024+1],
])for(const [name,value] of scalarMutations)await rejectedWithoutMutation(`${target[0]} rejects ${name}`,request=>{target[1](request)[target[2]]=name==='overflow'?target[3]:value})

for(const [label,get] of [
  ['descriptor id',r=>r.descriptor.id],['inventory id',r=>r.artifact.inventory[0].id],['stage container id',r=>r.stage.containerId],
]){
  await rejectedWithoutMutation(`${label} rejects bool member`,request=>{get(request)[0]=true})
  await rejectedWithoutMutation(`${label} rejects non-array`,request=>{const owner=label==='descriptor id'?request.descriptor:label==='stage container id'?request.stage:request.artifact.inventory[0];owner[label==='stage container id'?'containerId':'id']='bad'})
  await rejectedWithoutMutation(`${label} rejects wrong length`,request=>{get(request).push(1)})
}

for(const [label,mutate] of [
  ['bool member',request=>{useContainer(request).id[0]=true}],
  ['non-array',request=>{useContainer(request).id='bad'}],
  ['wrong length',request=>{useContainer(request).id.push(1)}],
  ['integer name',request=>{useContainer(request).name=1}],
  ['unsafe name',request=>{useContainer(request).name='../bad'}],
  ['missing key',request=>{delete useContainer(request).id}],
  ['extra key',request=>{useContainer(request).extra=1}],
])await rejectedWithoutMutation(`empty container rejects ${label}`,mutate)

for(const [label,get,key] of [
  ['descriptor',r=>r.descriptor,'name'],['descriptor temporary',r=>r.descriptor,'temporary'],['artifact',r=>r.artifact,'name'],['stage container',r=>r.stage,'name'],['stage root',r=>r.stage,'root'],
]){
  await rejectedWithoutMutation(`${label} name rejects integer`,request=>{get(request)[key]=1})
  await rejectedWithoutMutation(`${label} name rejects unsafe grammar`,request=>{get(request)[key]='../bad'})
}
for(const [label,key] of [['top','top'],['parent','parent'],['stage','stage'],['artifact','artifact'],['descriptor','descriptor'],['owner','owner']]){
  await rejectedWithoutMutation(`${label} rejects missing key`,request=>{if(key==='top')delete request.container;else delete request[key][Object.keys(request[key])[0]]})
  await rejectedWithoutMutation(`${label} rejects extra key`,request=>{(key==='top'?request:request[key]).extra=1})
}
for(const key of ['stage','artifact','descriptor','container'])for(const [name,value] of [['bool',true],['float',1.5],['string','x'],['array',[]]])await rejectedWithoutMutation(`${key} operation rejects ${name}`,request=>{request[key]=value})

await rejectedWithoutMutation('inventory rejects non-array',request=>{request.artifact.inventory={}})
await rejectedWithoutMutation('inventory rejects empty array',request=>{request.artifact.inventory=[]})
await rejectedWithoutMutation('inventory rejects overlong array',request=>{request.artifact.inventory=Array(20_002).fill(request.artifact.inventory[0])})
await rejectedWithoutMutation('inventory rejects duplicate paths',request=>{request.artifact.inventory.push(clone(request.artifact.inventory.at(-1)))})
await rejectedWithoutMutation('inventory rejects missing root',request=>{request.artifact.inventory=request.artifact.inventory.filter(x=>x.path!=='')})
await rejectedWithoutMutation('inventory rejects file root',request=>{request.artifact.inventory[0].kind='file';Object.assign(request.artifact.inventory[0],{size:1,sha256:'0'.repeat(64)})})
await rejectedWithoutMutation('inventory rejects missing entry key',request=>{delete request.artifact.inventory.find(x=>x.kind==='file').sha256})
await rejectedWithoutMutation('inventory rejects extra entry key',request=>{request.artifact.inventory[0].extra=1})
await rejectedWithoutMutation('directory entry rejects file fields',request=>{Object.assign(request.artifact.inventory[0],{size:1,sha256:'0'.repeat(64)})})
await rejectedWithoutMutation('file entry rejects integer path',request=>{request.artifact.inventory.find(x=>x.kind==='file').path=1})
for(const bad of ['', '.', '..', '/absolute', 'a//b', 'a/./b', 'a/../b', 'a\\b', `${'a'.repeat(256)}`, Array(65).fill('a').join('/'), Array(64).fill('a'.repeat(64)).join('/')])await rejectedWithoutMutation(`inventory rejects malformed path ${JSON.stringify(bad).slice(0,40)}`,request=>{request.artifact.inventory.find(x=>x.kind==='file').path=bad})
for(const bad of [1,null,true,'fifo','Directory'])await rejectedWithoutMutation(`inventory rejects kind ${JSON.stringify(bad)}`,request=>{request.artifact.inventory.find(x=>x.kind==='file').kind=bad})
for(const bad of [1,null,true,'0'.repeat(63),'0'.repeat(65),'G'.repeat(64),'A'.repeat(64)])await rejectedWithoutMutation(`inventory rejects hash ${JSON.stringify(bad).slice(0,30)}`,request=>{request.artifact.inventory.find(x=>x.kind==='file').sha256=bad})
for(const bad of [1,null,true,'0'.repeat(63),'0'.repeat(65),'G'.repeat(64),'A'.repeat(64)])await rejectedWithoutMutation(`descriptor rejects hash ${JSON.stringify(bad).slice(0,30)}`,request=>{request.descriptor.sha256=bad})
await rejectedWithoutMutation('inventory rejects zero file size',request=>{request.artifact.inventory.find(x=>x.kind==='file').size=0})
await rejectedWithoutMutation('descriptor rejects zero file size',request=>{request.descriptor.size=0})
await rejectedWithoutMutation('inventory rejects aggregate bytes over bound',request=>{const root=request.artifact.inventory[0];request.artifact.inventory=[root,...Array.from({length:9},(_,i)=>({path:`f${i}`,kind:'file',id:[1,i+1],mode:0o600,size:32*1024*1024,sha256:'0'.repeat(64)}))]})
await rejectedWithoutMutation('bad last inventory entry preserves all earlier operation targets',request=>{request.stage.inventory.at(-1).size=true})
await rejectedWithoutMutation('JSON rejects duplicate object keys',request=>JSON.stringify(request).replace('"parent":{','"parent":{"dev":0,'))
await rejectedWithoutMutation('JSON rejects NaN constants',request=>JSON.stringify(request).replace(`"uid":${request.parent.uid}`,'"uid":NaN'))
