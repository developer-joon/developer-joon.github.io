#!/usr/bin/env node

import assert from 'node:assert/strict'
import {closeSync,openSync} from 'node:fs'
import {chmod,lstat,mkdtemp,readFile,rm} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {superviseCleanup} from './certification_cleanup_supervisor.mjs'

const helper=path.join(import.meta.dirname,'certification_cleanup_at.py')
await test('SIGSTOP worker is TERM then KILL reaped within the hard bound',async()=>{
  const parent=await mkdtemp(path.join(os.tmpdir(),'cleanup-supervisor-'));await chmod(parent,0o700)
  const stat=await lstat(parent),authority={service:'certifications',protocol:'certification-cleanup',version:'v1',artifact:'artifact',descriptor:'candidate-v1.json',transaction:'e'.repeat(64)},request={parent:{dev:stat.dev,ino:stat.ino,uid:stat.uid},stage:null,artifact:null,descriptor:null,container:null,owner:{...authority,stage:null,container:null}}
  const expectedRoles={artifact:authority.artifact,descriptor:authority.descriptor,descriptorTemporary:`.certification-descriptor-${authority.transaction.slice(0,32)}`,stage:`.certification-final-${authority.transaction.slice(0,32)}`,container:`.certification-final-${authority.transaction.slice(0,32)}`},expectedControl=`.certification-cleanup-${authority.transaction.slice(0,32)}`
  const fd=openSync(parent,'r'),started=performance.now(),escalations=[]
  try{
    const result=await superviseCleanup({helper,request,expectedOwner:authority,expectedRoles,expectedControl,parentFd:fd,deadlineMs:100,termGraceMs:50,env:{DATA_ATLAS_CERTIFICATION_CLEANUP_TEST_STOP_AFTER_VERIFY:'1'},onEscalation:signal=>escalations.push(signal)})
    const elapsed=performance.now()-started;assert.equal(result,'indeterminate');assert.ok(elapsed<1500,`elapsed ${elapsed}`);assert.deepEqual(escalations,['SIGTERM','SIGKILL'])
    const children=(await readFile(`/proc/${process.pid}/task/${process.pid}/children`,'utf8')).trim();assert.equal(children,'')
  }finally{closeSync(fd);await rm(parent,{recursive:true,force:true})}
})
