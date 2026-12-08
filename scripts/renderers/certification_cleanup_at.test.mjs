#!/usr/bin/env node

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { closeSync, openSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

const helper=path.join(import.meta.dirname,'certification_cleanup_at.py')
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const clone=value=>structuredClone(value)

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
  const descriptorName=`.certification-descriptor-${'a'.repeat(32)}`,descriptorPath=path.join(parent,descriptorName),descriptorBytes=Buffer.from('x')
  const artifactName='artifact',artifactPath=path.join(parent,artifactName)
  const stageContainerName=`.certification-final-${'b'.repeat(32)}`,stageContainerPath=path.join(parent,stageContainerName),stageRoot='stage',stagePath=path.join(stageContainerPath,stageRoot)
  const emptyContainerName=`.certification-final-${'c'.repeat(32)}`,emptyContainerPath=path.join(parent,emptyContainerName)
  await mkdir(path.join(artifactPath,'d'),{recursive:true,mode:0o700});await writeFile(path.join(artifactPath,'a'),Buffer.from('artifact-a'),{mode:0o600});await writeFile(path.join(artifactPath,'d','b'),Buffer.from('artifact-b'),{mode:0o600})
  await mkdir(stagePath,{recursive:true,mode:0o700});await writeFile(path.join(stagePath,'c'),Buffer.from('stage-c'),{mode:0o600})
  await mkdir(emptyContainerPath,{mode:0o700});await writeFile(descriptorPath,descriptorBytes,{mode:0o600})
  const parentStat=await lstat(parent),descriptorStat=await lstat(descriptorPath),stageContainerStat=await lstat(stageContainerPath),emptyContainerStat=await lstat(emptyContainerPath)
  const artifactInventory=await inventory(artifactPath),stageInventory=await inventory(stagePath)
  const request={
    parent:{dev:parentStat.dev,ino:parentStat.ino,uid:parentStat.uid},
    stage:{container:stageContainerName,containerId:[stageContainerStat.dev,stageContainerStat.ino],root:stageRoot,inventory:stageInventory},
    artifact:{name:artifactName,inventory:artifactInventory},
    descriptor:{name:descriptorName,id:[descriptorStat.dev,descriptorStat.ino],mode:descriptorStat.mode&0o7777,size:descriptorStat.size,sha256:sha(descriptorBytes)},
    container:{name:emptyContainerName,id:[emptyContainerStat.dev,emptyContainerStat.ino]},
  }
  return{parent,descriptorPath,descriptorBytes,request,async cleanup(){await rm(parent,{recursive:true,force:true})}}
}

function run(parent,request,{raw=false}={}){const fd=openSync(parent,'r');try{return spawnSync('/usr/bin/python3',[helper],{input:raw?request:Buffer.from(JSON.stringify(request)),encoding:'utf8',stdio:['pipe','pipe','pipe',fd]})}finally{closeSync(fd)}}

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
  const request=clone(f.request),before=await snapshot(f.parent),value=mutate(request)
  const result=run(f.parent,value??request,{raw:typeof value==='string'||Buffer.isBuffer(value)})
  assert.deepEqual([result.status,result.stdout,result.stderr],[12,'','']);assert.deepEqual(await snapshot(f.parent),before)
}finally{await f.cleanup()}})}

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

await test('valid exact inventories clean artifact, descriptor, stage, and empty container',async()=>{const f=await fixture();try{
  f.request.artifact.inventory.reverse() // Inventory order is deliberately non-semantic.
  const result=run(f.parent,f.request);assert.deepEqual([result.status,result.stdout,result.stderr],[0,'','']);assert.deepEqual(await readdir(f.parent),[])
}finally{await f.cleanup()}})

const scalarMutations=[['bool',true],['float',1.5],['null',null],['string','1'],['negative',-1],['overflow',Number.MAX_SAFE_INTEGER+1]]
for(const field of ['dev','ino','uid'])for(const [name,value] of scalarMutations)await rejectedWithoutMutation(`parent ${field} rejects ${name}`,request=>{request.parent[field]=value})
for(const target of [
  ['descriptor mode',r=>r.descriptor,'mode',0o10000],['descriptor size',r=>r.descriptor,'size',32*1024*1024+1],
  ['inventory mode',r=>r.artifact.inventory.find(x=>x.kind==='file'),'mode',0o10000],['inventory size',r=>r.artifact.inventory.find(x=>x.kind==='file'),'size',32*1024*1024+1],
])for(const [name,value] of scalarMutations)await rejectedWithoutMutation(`${target[0]} rejects ${name}`,request=>{target[1](request)[target[2]]=name==='overflow'?target[3]:value})

for(const [label,get] of [
  ['descriptor id',r=>r.descriptor.id],['inventory id',r=>r.artifact.inventory[0].id],['stage container id',r=>r.stage.containerId],['empty container id',r=>r.container.id],
]){
  await rejectedWithoutMutation(`${label} rejects bool member`,request=>{get(request)[0]=true})
  await rejectedWithoutMutation(`${label} rejects non-array`,request=>{const owner=label==='descriptor id'?request.descriptor:label==='stage container id'?request.stage:label==='empty container id'?request.container:request.artifact.inventory[0];owner[label==='stage container id'?'containerId':'id']='bad'})
  await rejectedWithoutMutation(`${label} rejects wrong length`,request=>{get(request).push(1)})
}

for(const [label,get,key] of [
  ['descriptor',r=>r.descriptor,'name'],['artifact',r=>r.artifact,'name'],['stage container',r=>r.stage,'container'],['stage root',r=>r.stage,'root'],['empty container',r=>r.container,'name'],
]){
  await rejectedWithoutMutation(`${label} name rejects integer`,request=>{get(request)[key]=1})
  await rejectedWithoutMutation(`${label} name rejects unsafe grammar`,request=>{get(request)[key]='../bad'})
}
for(const [label,key] of [['top','top'],['parent','parent'],['stage','stage'],['artifact','artifact'],['descriptor','descriptor'],['container','container']]){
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
