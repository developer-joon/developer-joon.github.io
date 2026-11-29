import { createHash } from 'node:crypto'
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { runBoundedProcess } from './bounded-process-runner.mjs'

const SHA=/^[a-f0-9]{64}$/
const HEAD=/^[a-f0-9]{40}$/
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const LEAF_KEYS=['path','sha256']
const DESCRIPTOR_KEYS=['schema','workspace_root','handoff_root','inputs_sha256','head','rpc','dom']
const RESULT_KEYS=['schema','head','selected_count','adjudicated_count','candidate_count','revision_count','revision_sha256']
const PROOF_KEYS=['schema','head','revisions']
const REVISION_KEYS=['candidate_id','publication_id','revision']
const DEFAULT_PYTHON=realpathSync('/usr/bin/python3')
const DEFAULT_GIT=realpathSync('/usr/bin/git')
const GIT_ENV=Object.freeze({PATH:'/usr/bin:/bin',LANG:'C.UTF-8',LC_ALL:'C.UTF-8'})
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&JSON.stringify(Object.keys(v).sort())===JSON.stringify([...k].sort())
const canonical=v=>Array.isArray(v)?`[${v.map(canonical).join(',')}]`:v&&typeof v==='object'?`{${Object.keys(v).sort().map(k=>`${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`:JSON.stringify(v)
const digest=b=>createHash('sha256').update(b).digest('hex')
const reject=(reason='descriptor rejected')=>{throw Error(`operator benefit v3 release ${reason}`)}
const outside=(child,parent)=>{const relative=path.relative(parent,child);return relative!==''&&(relative.startsWith(`..${path.sep}`)||relative==='..'||path.isAbsolute(relative))}

function readPinned(leaf,repoRoot,maximum=16*1024*1024){
  if(!exact(leaf,LEAF_KEYS)||!SHA.test(leaf.sha256)||typeof leaf.path!=='string'||!path.isAbsolute(leaf.path)||path.normalize(leaf.path)!==leaf.path)reject()
  let resolved,fd
  try{
    resolved=realpathSync(leaf.path);if(resolved!==leaf.path)reject()
    if(!outside(resolved,realpathSync(repoRoot)))reject()
    const before=lstatSync(resolved);if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1||before.size>maximum||before.uid!==process.getuid()||(before.mode&0o777)!==0o600)reject()
    fd=openSync(resolved,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));const opened=fstatSync(fd)
    if(opened.dev!==before.dev||opened.ino!==before.ino||opened.size!==before.size)reject()
    const bytes=Buffer.alloc(opened.size);let offset=0
    while(offset<bytes.length){const count=readSync(fd,bytes,offset,bytes.length-offset,null);if(!count)break;offset+=count}
    const after=fstatSync(fd),pathname=lstatSync(resolved)
    if(offset!==bytes.length||after.dev!==opened.dev||after.ino!==opened.ino||after.size!==opened.size||pathname.dev!==opened.dev||pathname.ino!==opened.ino||digest(bytes)!==leaf.sha256)reject()
    return bytes
  }catch(error){if(error?.message?.includes('descriptor rejected'))throw error;reject()}finally{if(fd!==undefined)closeSync(fd)}
}
function parseCanonicalJson(bytes){try{const value=JSON.parse(bytes);if(Buffer.from(`${canonical(value)}\n`).compare(bytes)!==0)reject();return value}catch{reject()}}
function absoluteExternalRoot(value,repoRoot){
  if(typeof value!=='string'||!path.isAbsolute(value)||path.normalize(value)!==value)reject()
  const resolved=realpathSync(value);if(resolved!==value||!outside(resolved,realpathSync(repoRoot)))reject()
  const stat=lstatSync(resolved);if(!stat.isDirectory()||stat.isSymbolicLink()||stat.uid!==process.getuid()||(stat.mode&0o777)!==0o700)reject()
  return resolved
}
function safeExecutable(value){
  if(typeof value!=='string'||!path.isAbsolute(value)||realpathSync(value)!==value)reject()
  const stat=lstatSync(value)
  if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||![0,process.getuid()].includes(stat.uid)||(stat.mode&0o022)!==0||(stat.mode&0o111)===0)reject()
  return {path:value,identity:[stat.dev,stat.ino,stat.size,stat.ctimeMs,stat.mode,stat.uid,stat.nlink].join(':')}
}

async function verifyRepositoryState(git,repoRoot,head){
  if(safeExecutable(git.path).identity!==git.identity)reject('Git executable identity changed')
  let revision,status
  try{
    revision=await runBoundedProcess({executable:git.path,args:['rev-parse','HEAD'],cwd:repoRoot,env:GIT_ENV,stdin:'ignore',timeoutMs:10_000,termGraceMs:1000,pipeDrainMs:250,stdoutLimitBytes:128,stderrLimitBytes:1024,combinedLimitBytes:1152,diagnosticBytes:512,label:'operator benefit v3 Git revision check'})
    status=await runBoundedProcess({executable:git.path,args:['status','--porcelain=v1','-z','--untracked-files=all'],cwd:repoRoot,env:GIT_ENV,stdin:'ignore',timeoutMs:10_000,termGraceMs:1000,pipeDrainMs:250,stdoutLimitBytes:1024*1024,stderrLimitBytes:1024,combinedLimitBytes:1024*1024+1024,diagnosticBytes:512,label:'operator benefit v3 Git cleanliness check'})
  }catch{reject('repository state check failed')}
  if(revision.stderr!==''||revision.stdout!==`${head}\n`)reject('repository revision mismatch')
  if(status.stderr!==''||status.stdout!=='')reject('repository is not clean')
  if(safeExecutable(git.path).identity!==git.identity)reject('Git executable identity changed')
}

export function validateOperatorBenefitV3ReleaseDescriptorShape(value){
  if(!exact(value,DESCRIPTOR_KEYS)||value.schema!=='operator-benefit-v3-release-execution/v1'||!HEAD.test(value.head)||!SHA.test(value.inputs_sha256))reject()
  for(const key of ['workspace_root','handoff_root'])if(typeof value[key]!=='string'||!path.isAbsolute(value[key])||path.normalize(value[key])!==value[key])reject()
  for(const key of ['rpc','dom'])if(!exact(value[key],LEAF_KEYS)||typeof value[key].path!=='string'||!path.isAbsolute(value[key].path)||!SHA.test(value[key].sha256))reject()
  return value
}

function validateAggregateResult(value,head){
  if(!exact(value,RESULT_KEYS)||value.schema!=='operator-benefit-v3-release-verification/v1'||value.head!==head||value.selected_count!==235||value.adjudicated_count!==235||!SHA.test(value.revision_sha256))reject()
  for(const key of ['candidate_count','revision_count'])if(!Number.isSafeInteger(value[key])||value[key]<0)reject()
  return value
}
function decodePublicProof(bytes,head){
  const proof=parseCanonicalJson(bytes)
  if(!exact(proof,PROOF_KEYS)||proof.schema!=='operator-benefit-v3-public-revision-proof/v1'||proof.head!==head||!Array.isArray(proof.revisions))reject()
  for(const row of proof.revisions)if(!exact(row,REVISION_KEYS)||typeof row.candidate_id!=='string'||!row.candidate_id||!UUID.test(row.publication_id)||!Number.isSafeInteger(row.revision)||row.revision<1)reject()
  const identities=proof.revisions.map(row=>`${row.candidate_id}\0${row.publication_id}`);if(new Set(identities).size!==identities.length)reject()
  return {count:proof.revisions.length,sha256:digest(Buffer.from(`${canonical(proof.revisions)}\n`))}
}

export async function verifyOperatorBenefitV3ReleaseDescriptor({descriptorPath,descriptorSha256,repoRoot,head,pythonPath=DEFAULT_PYTHON}){
  if(!SHA.test(descriptorSha256??'')||!HEAD.test(head??''))reject()
  const git=safeExecutable(DEFAULT_GIT)
  await verifyRepositoryState(git,repoRoot,head)
  const descriptor=parseCanonicalJson(readPinned({path:descriptorPath,sha256:descriptorSha256},repoRoot,1024*1024));validateOperatorBenefitV3ReleaseDescriptorShape(descriptor)
  if(descriptor.head!==head)reject()
  const workspace=absoluteExternalRoot(descriptor.workspace_root,repoRoot),handoff=absoluteExternalRoot(descriptor.handoff_root,repoRoot)
  if(descriptorPath!==path.join(handoff,'release','descriptor.json')||!outside(workspace,handoff)||!outside(handoff,workspace))reject()
  const python=safeExecutable(pythonPath)
  await verifyRepositoryState(git,repoRoot,head)
  if(safeExecutable(python.path).identity!==python.identity)reject('Python executable identity changed')
  let execution,executionError
  try{
    execution=await runBoundedProcess({executable:python.path,args:['-I','-B','-s','scripts/verify-operator-benefit-v3-release.py','--descriptor-path',descriptorPath,'--descriptor-sha256',descriptorSha256,'--head',head],cwd:repoRoot,env:{PATH:'/usr/bin:/bin',TMPDIR:workspace,LANG:'C.UTF-8',LC_ALL:'C.UTF-8'},stdin:'ignore',timeoutMs:300_000,termGraceMs:1000,pipeDrainMs:250,stdoutLimitBytes:4096,stderrLimitBytes:4096,combinedLimitBytes:8192,diagnosticBytes:1024,label:'operator benefit v3 production verifier'})
  }catch(error){executionError=error}
  await verifyRepositoryState(git,repoRoot,head)
  if(safeExecutable(git.path).identity!==git.identity)reject('Git executable identity changed')
  if(safeExecutable(python.path).identity!==python.identity)reject('Python executable identity changed')
  if(executionError)reject()
  if(execution.stderr!=='')reject()
  const result=validateAggregateResult(parseCanonicalJson(Buffer.from(execution.stdout)),head)
  const rpc=decodePublicProof(readPinned(descriptor.rpc,repoRoot,1024*1024),head),dom=decodePublicProof(readPinned(descriptor.dom,repoRoot,1024*1024),head)
  if(rpc.count!==result.revision_count||dom.count!==result.revision_count||rpc.sha256!==result.revision_sha256||dom.sha256!==result.revision_sha256)reject()
  await verifyRepositoryState(git,repoRoot,head)
  if(safeExecutable(git.path).identity!==git.identity)reject('Git executable identity changed')
  if(safeExecutable(python.path).identity!==python.identity)reject('Python executable identity changed')
  return Object.freeze({kind:'real-v3-artifact-verification',head,selectedCount:result.selected_count,adjudicatedCount:result.adjudicated_count,candidateCount:result.candidate_count,revisionCount:result.revision_count,revisionSha256:result.revision_sha256,syntheticConstituent:false})
}
