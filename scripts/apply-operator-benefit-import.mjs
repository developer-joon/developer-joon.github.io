#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { access, chmod, lstat, mkdtemp, open, readFile, realpath, rmdir, unlink } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE=path.dirname(fileURLToPath(import.meta.url))
const REPO=path.resolve(HERE,'..')
const IMPORT_MIGRATION_SHA256='37c2a30c396f557264e6454457033d605cdc41d54ae8638352608dc86380bcb4'
const V3_IMPORT_MIGRATION_SHA256='63d40b17dd0d2218adeeb1ed1a526f246a632be6d531792ddc3b9c39fd142c8a'
export const EXPECTED_CATALOG_SHA256='c1ed462e4e82e1b919dd7c661b458ce8a9e173c4d7cad729c9428ff4a96354fc'
const TARGET_AUTHORITY=new Set(['DATABASE_URL','DB_URL','PGHOST','PGHOSTADDR','PGPORT','PGDATABASE','PGUSER','PGSERVICE','PGSERVICEFILE','PGPASSFILE','PGPASSWORD','PGOPTIONS','PGSSLMODE','PGREQUIRESSL','PGCONNECT_TIMEOUT','PGCLIENTENCODING','PGAPPNAME','PGTARGETSESSIONATTRS','PGCHANNELBINDING','PGSSLCERT','PGSSLKEY','PGSSLROOTCERT','PGSSLCRL','PGSSLCRLDIR','PGSSLSNI','PGREQUIREPEER','PGKRBSRVNAME','PGGSSLIB','PGSYSCONFDIR','PGLOCALEDIR'])
const BASE_VALUE_OPTIONS=[
  'candidate-dir','review-dir','import-dir','retained-root','retained-manifest','retained-batch-id',
  'public-leads','company-index','source-registry','retained-manifest-sha256','public-leads-sha256',
  'company-index-sha256','source-registry-sha256','decisions','decisions-sha256','producer-id',
  'reviewer-id','reviewed-at','request-key','batch-id','reviewed-item-namespace','publication-namespace',
]
const V3_VALUE_OPTIONS=['inputs-json','inputs-sha256','paraphrases','paraphrases-sha256']
const VALUE_OPTIONS=[...BASE_VALUE_OPTIONS,...V3_VALUE_OPTIONS]
const PATH_OPTIONS=['candidate-dir','review-dir','import-dir','retained-root','retained-manifest','public-leads','company-index','source-registry','decisions','inputs-json','paraphrases']
const DIGEST_OPTIONS=['retained-manifest-sha256','public-leads-sha256','company-index-sha256','source-registry-sha256','decisions-sha256','inputs-sha256','paraphrases-sha256']
const SHA256=/^[0-9a-f]{64}$/
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const NS=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}$/
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const cleanEnv=()=>({PATH:`${path.dirname(process.execPath)}:/usr/bin:/bin`,LANG:'C.UTF-8',LC_ALL:'C.UTF-8',HOME:process.env.HOME??'/nonexistent',TMPDIR:process.env.TMPDIR??''})
const realFs={chmod,lstat,mkdtemp,open,readFile,realpath,rmdir,unlink}

export function sanitizeFailure(){ return 'operator benefit import failed' }
const V3_PINS=Object.freeze(['priority_selection_sha256','priority_registry_sha256','evidence_authority_package_sha256','evidence_authority_row_sha256'])
const V3_PRIVATE_KEYS=Object.freeze(['candidate_inventory_sha256','reviewed_candidate_digest','source_registry_input_sha256','source_binding_digest','decision_digest','decision_input_sha256','reviewer_receipt_sha256','review_inventory_sha256','producer_id','reviewer_id','reviewed_at','import_schema_version',...V3_PINS].sort())
const V3_PROJECTION_KEYS=Object.freeze(['candidate_id','registry_row','authority_row','ledger_entry','source_record','package_descriptor',...V3_PINS].sort())
const V3_AUTHORITY_KEYS=Object.freeze(['binding_id','observer_id','adjudicator_id','review_status','body_integrity_review','check_time_review','retained_span_entailment','entity_review','source_kind_review','rights_review','quote_publication_allowed','flags','flag_occurrence_counts','blocked_occurrence_count','duplicate_occurrence_count','reason_codes','binding_sha256','company_id','source_url_sha256','priority_selection_sha256','selection_row_sha256','acquisition_manifest_sha256','transport_receipt_sha256','evidence_record_sha256','response_sha256','canonical_locator_sha256','checked_at','snapshot_sha256','retention_policy_sha256','extraction_sha256','extraction_version','spans','rights_evidence_sha256','snapshot_permission'].sort())
const V3_SOURCE_RECORD_KEYS=Object.freeze(['source_binding_id','company_id','url','source_kind','ownership_scope','rights_status','record_digest','checked_at'].sort())
const exactObjectKeys=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&JSON.stringify(Object.keys(value).sort())===JSON.stringify([...keys].sort())
const canonicalV3=value=>Array.isArray(value)?`[${value.map(canonicalV3).join(',')}]`:value&&typeof value==='object'?`{${Object.keys(value).sort().map(key=>`${JSON.stringify(key)}:${canonicalV3(value[key])}`).join(',')}}`:JSON.stringify(value)
const descriptorInside=(child,parent)=>child===parent||child.startsWith(parent+path.sep)
export function validateV3InputsDescriptor(value,args,{repo=REPO,handoff=path.dirname(args?.['inputs-json']??'/')}={}){
  const fail=()=>{throw Error('v3 inputs descriptor invalid')}
  if(!exactObjectKeys(value,['schema','retained','public_leads','company_index','source_registry','priority_selection','priority_registry','authority_shards'])||value.schema!=='operator-benefit-priority-candidate-inputs/v1')fail()
  if(!exactObjectKeys(value.retained,['root','manifest','batch_id','manifest_sha256'])||value.retained.batch_id!==args['retained-batch-id'])fail()
  for(const key of ['public_leads','company_index','source_registry','priority_registry'])if(!exactObjectKeys(value[key],['path','sha256']))fail()
  if(!exactObjectKeys(value.priority_selection,['root','sha256'])||!Array.isArray(value.authority_shards)||value.authority_shards.length!==10)fail()
  if(value.authority_shards.some((row,index)=>!exactObjectKeys(row,['shard_id','package_root','package_sha256','authority_row_ledger_sha256'])||row.shard_id!==String(index).padStart(2,'0')))fail()
  const paths=[value.retained.root,value.retained.manifest,value.public_leads.path,value.company_index.path,value.source_registry.path,value.priority_selection.root,value.priority_registry.path,...value.authority_shards.map(row=>row.package_root)]
  if(new Set(paths).size!==paths.length||new Set(value.authority_shards.map(row=>row.package_root)).size!==10)fail()
  const roots=[path.resolve(repo),path.resolve(handoff)]
  if(paths.some(item=>typeof item!=='string'||!path.isAbsolute(item)||path.normalize(item)!==item||roots.some(root=>descriptorInside(item,root)||descriptorInside(root,item))))fail()
  const pins=[value.retained.manifest_sha256,value.public_leads.sha256,value.company_index.sha256,value.source_registry.sha256,value.priority_selection.sha256,value.priority_registry.sha256,...value.authority_shards.flatMap(row=>[row.package_sha256,row.authority_row_ledger_sha256])]
  if(pins.some(pin=>!SHA256.test(pin)))fail()
  const parity=[['retained-root',value.retained.root],['retained-manifest',value.retained.manifest],['retained-manifest-sha256',value.retained.manifest_sha256],['public-leads',value.public_leads.path],['public-leads-sha256',value.public_leads.sha256],['company-index',value.company_index.path],['company-index-sha256',value.company_index.sha256],['source-registry',value.source_registry.path],['source-registry-sha256',value.source_registry.sha256]]
  if(parity.some(([key,expected])=>args[key]!==expected))fail()
  return value
}
export function validateV3ApplyEnvelope(envelope){
  const fail=()=>{throw Error('v3 envelope invalid')}
  if(!exactObjectKeys(envelope,['schema_version','action','authority_projection','batch_id','bundle','private_bindings','transitions'])||envelope.schema_version!=='operator-benefit-apply-envelope-v3'||envelope.action!=='approve'||!UUID.test(envelope.batch_id))fail()
  if(!exactObjectKeys(envelope.bundle,['import_batch','reviewed_items','operator_publications','operator_publication_sources'])||!Array.isArray(envelope.private_bindings)||!Array.isArray(envelope.authority_projection)||!Array.isArray(envelope.bundle.reviewed_items)||envelope.private_bindings.length!==envelope.bundle.reviewed_items.length||envelope.authority_projection.length!==envelope.private_bindings.length)fail()
  for(let index=0;index<envelope.private_bindings.length;index++){
    const row=envelope.private_bindings[index],projection=envelope.authority_projection[index],item=envelope.bundle.reviewed_items[index]
    if(!exactObjectKeys(row,V3_PRIVATE_KEYS)||V3_PINS.some(key=>!SHA256.test(row[key]))||row.producer_id===row.reviewer_id||row.import_schema_version!=='operator-benefit-public-import-v1')fail()
    if(!exactObjectKeys(projection,V3_PROJECTION_KEYS)||projection.candidate_id!==item?.candidate_id||V3_PINS.some(key=>projection[key]!==row[key]))fail()
    if(!exactObjectKeys(projection.registry_row,['binding_id','company_id','source_kind','ownership_scope','rights_status','checked_at','quote_publication_allowed'])||projection.registry_row.quote_publication_allowed!==false)fail()
    if(!exactObjectKeys(projection.ledger_entry,['binding_id','evidence_authority_row_sha256'])||projection.ledger_entry.evidence_authority_row_sha256!==row.evidence_authority_row_sha256)fail()
    if(!exactObjectKeys(projection.package_descriptor,['shard_id','package_sha256','authority_row_ledger_sha256'])||projection.package_descriptor.package_sha256!==row.evidence_authority_package_sha256)fail()
    if(!exactObjectKeys(projection.authority_row,V3_AUTHORITY_KEYS)||!exactObjectKeys(projection.source_record,V3_SOURCE_RECORD_KEYS)||projection.authority_row.binding_id!==projection.registry_row.binding_id||projection.ledger_entry.binding_id!==projection.registry_row.binding_id)fail()
    if(createHash('sha256').update(canonicalV3(projection.authority_row)).digest('hex')!==row.evidence_authority_row_sha256||projection.authority_row.priority_selection_sha256!==row.priority_selection_sha256)fail()
    if(/(?:evidence_(?:text|excerpt|body)|private_(?:path|origin)|raw_(?:body|excerpt))/iu.test(JSON.stringify(projection)))fail()
  }
  const publicText=JSON.stringify(envelope.bundle)
  if(V3_PINS.some(key=>publicText.includes(key))||/(?:authority_digest|evidence_(?:text|excerpt|body)|transport_(?:receipt|headers)|private_(?:path|origin))/iu.test(publicText))fail()
  return envelope
}

const committedUnverified=reason=>Object.assign(Error('operator import committed but unverified'),{code:'committed-unverified',reason})
const cleanupResidue=()=>Object.assign(Error('operator import failed with cleanup residue'),{code:'cleanup-residue'})
const withCleanupResidue=({committed,verified,primary})=>{
  if(primary?.code==='indeterminate')return Object.assign(Error('operator import indeterminate with cleanup residue'),{code:'indeterminate-residue'})
  if(committed&&!verified)return Object.assign(Error('operator import committed but unverified with cleanup residue'),{code:'committed-unverified-residue'})
  if(committed&&verified)return Object.assign(Error('operator import committed and verified with cleanup residue'),{code:'committed-verified-residue'})
  return cleanupResidue()
}

export function rejectTargetAuthority(env=process.env){
  for(const name of Object.keys(env)) if(TARGET_AUTHORITY.has(name)||(/^PG[A-Z0-9_]+$/.test(name)&&name!=='PGDATA')) throw Error('target authority forbidden')
}

export function parseCliArguments(argv){
  const values={},modes=[]
  for(let i=0;i<argv.length;i++){
    const raw=argv[i]
    if(raw==='--dry-run'||raw==='--apply'||raw==='--reconcile'){modes.push(raw.slice(2));continue}
    if(!raw.startsWith('--')||!VALUE_OPTIONS.includes(raw.slice(2))) throw Error('arguments invalid')
    const key=raw.slice(2)
    if(Object.hasOwn(values,key)||i+1>=argv.length||argv[i+1].startsWith('--')) throw Error('arguments invalid')
    values[key]=argv[++i]
  }
  if(modes.length!==1||BASE_VALUE_OPTIONS.some(key=>typeof values[key]!=='string'||values[key].length===0)) throw Error('arguments invalid')
  const v3Count=V3_VALUE_OPTIONS.filter(key=>typeof values[key]==='string'&&values[key].length>0).length
  if(v3Count!==0&&v3Count!==V3_VALUE_OPTIONS.length)throw Error('arguments invalid')
  for(const key of DIGEST_OPTIONS) if(values[key]!==undefined&&!/^[0-9a-f]{64}$/.test(values[key])) throw Error('arguments invalid')
  if(!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(values['request-key'])||!UUID.test(values['batch-id'])||!NS.test(values['reviewed-item-namespace'])||!NS.test(values['publication-namespace'])) throw Error('arguments invalid')
  if(!/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(values['producer-id'])||!/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(values['reviewer-id'])||values['producer-id']===values['reviewer-id']) throw Error('arguments invalid')
  return {mode:modes[0],...values}
}

const inside=(child,parent)=>child===parent||child.startsWith(parent+path.sep)

export async function validateTrustedTempRoot(value,{repo=REPO,protectedPaths=[]}={}){
  if(typeof value!=='string'||!path.isAbsolute(value)) throw Error('TMPDIR custody invalid')
  let raw,resolved,info
  try{raw=path.resolve(value);resolved=await realpath(value);info=await lstat(value)}catch{throw Error('TMPDIR custody invalid')}
  if(raw!==resolved||info.isSymbolicLink()||!info.isDirectory()||info.uid!==process.getuid()||(info.mode&0o077)!==0) throw Error('TMPDIR custody invalid')
  const repository=await realpath(repo).catch(()=>path.resolve(repo))
  if(inside(resolved,repository)||inside(repository,resolved)) throw Error('TMPDIR custody invalid')
  for(const item of protectedPaths){const target=await realpath(item).catch(()=>path.resolve(item));if(inside(resolved,target)||inside(target,resolved))throw Error('TMPDIR custody invalid')}
  return resolved
}

export async function openIndependentInputRoots(values){
  if(!Array.isArray(values)||values.length!==3) throw Error('independent input custody invalid')
  const identities=[],handles=[]
  try{
    for(const value of values){
      if(typeof value!=='string'||!path.isAbsolute(value)) throw Error('independent input custody invalid')
      const raw=path.resolve(value),parentPath=path.dirname(raw),name=path.basename(raw)
      if(!name||name==='.'||name==='..')throw Error('independent input custody invalid')
      const parent=await open(parentPath,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW)
      handles.push(parent)
      const root=await open(path.join('/proc/self/fd',String(parent.fd),name),constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW)
      handles.push(root)
      const [resolved,link,info,parentInfo,stamp]=await Promise.all([realpath(raw),lstat(raw),root.stat(),parent.stat({bigint:true}),root.stat({bigint:true})])
      if(raw!==resolved||link.isSymbolicLink()||!info.isDirectory()||info.nlink<1||!parentInfo.isDirectory()||parentInfo.nlink<1n)throw Error('independent input custody invalid')
      identities.push({path:resolved,parentPath,name,dev:info.dev,ino:info.ino,mode:info.mode,nlink:info.nlink,ctimeNs:stamp.ctimeNs,parentDev:parentInfo.dev,parentIno:parentInfo.ino,parentMode:parentInfo.mode,parentNlink:parentInfo.nlink,parentCtimeNs:parentInfo.ctimeNs,parent,root})
    }
    for(let i=0;i<identities.length;i++)for(let j=i+1;j<identities.length;j++)if((identities[i].dev===identities[j].dev&&identities[i].ino===identities[j].ino)||inside(identities[i].path,identities[j].path)||inside(identities[j].path,identities[i].path))throw Error('independent input custody invalid')
    let closed=false
    return {
      paths:identities.map(value=>value.path),
      identities,
      async verify(){
        if(closed)throw Error('independent input custody invalid')
        for(const item of identities){
          let binding,pathnameBinding,descriptor,descriptorStamp,parentDescriptor,currentParent,resolved
          try{[binding,pathnameBinding,descriptor,descriptorStamp,parentDescriptor,currentParent,resolved]=await Promise.all([lstat(path.join('/proc/self/fd',String(item.parent.fd),item.name)),lstat(item.path),item.root.stat(),item.root.stat({bigint:true}),item.parent.stat({bigint:true}),lstat(item.parentPath,{bigint:true}),realpath(item.path)])}catch{throw Error('independent input custody invalid')}
          for(const current of [binding,pathnameBinding,descriptor])if(!current.isDirectory()||current.dev!==item.dev||current.ino!==item.ino||current.mode!==item.mode||current.nlink!==item.nlink)throw Error('independent input custody invalid')
          // In cooperating-process scope, ctime detects swap-back for the root and its dedicated private parent.
          // Any unrelated mutation in that parent invalidates custody; this is not a same-UID resistance claim.
          if(descriptorStamp.ctimeNs!==item.ctimeNs)throw Error('independent input custody invalid')
          for(const current of [parentDescriptor,currentParent])if(!current.isDirectory()||current.dev!==item.parentDev||current.ino!==item.parentIno||current.mode!==item.parentMode||current.nlink!==item.parentNlink||current.ctimeNs!==item.parentCtimeNs)throw Error('independent input custody invalid')
          if(resolved!==item.path)throw Error('independent input custody invalid')
        }
        return true
      },
      async close(){
        if(closed)return
        closed=true
        const results=await Promise.allSettled(handles.reverse().map(handle=>handle.close()))
        if(results.some(result=>result.status==='rejected'))throw Error('independent input custody invalid')
      },
    }
  }catch(error){await Promise.allSettled(handles.reverse().map(handle=>handle.close()));throw Error('independent input custody invalid')}
}

export async function validateIndependentInputs(values){
  const custody=await openIndependentInputRoots(values)
  try{return custody.paths}finally{await custody.close()}
}

async function waitUntil(check,maximumMs){const end=Date.now()+maximumMs;do{if(check())return true;await delay(Math.min(10,Math.max(1,end-Date.now())))}while(Date.now()<end);return check()}

export async function runBoundedProcess({executable,args=[],env={},input=null,timeoutMs=30_000,termGraceMs=1000,pipeDrainMs=250,stdoutLimitBytes=1_048_576,stderrLimitBytes=262_144,combinedLimitBytes=1_310_720,label='child'}){
  if(typeof executable!=='string'||!path.isAbsolute(executable)||!Array.isArray(args)||args.some(x=>typeof x!=='string')||!env||Object.values(env).some(x=>typeof x!=='string')||!(input===null||Buffer.isBuffer(input))) throw Error(`${label} process contract invalid`)
  for(const n of [timeoutMs,termGraceMs,pipeDrainMs,stdoutLimitBytes,stderrLimitBytes,combinedLimitBytes])if(!Number.isSafeInteger(n)||n<1)throw Error(`${label} process contract invalid`)
  const child=spawn(executable,args,{env,detached:process.platform!=='win32',stdio:['pipe','pipe','pipe']})
  const pgid=child.pid;let out=[],err=[],outBytes=0,errBytes=0,reason=null,parentSignal=null,exited=false,groupLost=false,termTimer
  const groupAlive=()=>{if(!pgid||groupLost)return false;if(process.platform==='win32')return !exited;try{process.kill(-pgid,0);return true}catch(e){if(e.code==='ESRCH'){groupLost=true;return false}if(e.code==='EPERM')return true;throw e}}
  const signal=s=>{try{process.kill(process.platform==='win32'?pgid:-pgid,s)}catch(e){if(e.code==='ESRCH')groupLost=true}}
  const terminate=why=>{if(reason)return;reason=why;signal('SIGTERM');termTimer=setTimeout(()=>signal('SIGKILL'),termGraceMs)}
  child.stdout.on('data',chunk=>{outBytes+=chunk.length;if(outBytes<=stdoutLimitBytes)out.push(chunk);if(outBytes>stdoutLimitBytes||outBytes+errBytes>combinedLimitBytes)terminate('output limit exceeded')})
  child.stderr.on('data',chunk=>{errBytes+=chunk.length;if(errBytes<=stderrLimitBytes)err.push(chunk);if(errBytes>stderrLimitBytes||outBytes+errBytes>combinedLimitBytes)terminate('output limit exceeded')})
  const handlers=new Map([['SIGINT',()=>{parentSignal='SIGINT';terminate('interrupted by SIGINT')}],['SIGTERM',()=>{parentSignal='SIGTERM';terminate('interrupted by SIGTERM')} ]])
  for(const [name,handler] of handlers){process.once(name,handler)}
  const timeout=setTimeout(()=>terminate(`timed out after ${timeoutMs}ms`),timeoutMs)
  if(input===null)child.stdin.end();else child.stdin.end(input)
  let result,spawnError
  try{
    result=await new Promise(resolve=>{child.once('error',e=>{spawnError=e;resolve({code:null,signal:null})});child.once('exit',(code,signalCode)=>{exited=true;resolve({code,signal:signalCode})})})
    clearTimeout(timeout)
    if(!reason&&!await waitUntil(()=>!groupAlive(),pipeDrainMs))terminate('lingering process group')
    if(reason){if(!await waitUntil(()=>!groupAlive(),termGraceMs)){signal('SIGKILL');await waitUntil(()=>!groupAlive(),pipeDrainMs)}}
    if(termTimer)clearTimeout(termTimer)
    const stdout=Buffer.concat(out).toString('utf8'),stderr=Buffer.concat(err).toString('utf8')
    if(spawnError)throw Object.assign(Error(`${label} failed to start`),{stdout,stderr,code:'spawn'})
    if(reason)throw Object.assign(Error(`${label} ${reason}`),{stdout,stderr,code:parentSignal?'parent-signal':reason,signalName:parentSignal})
    if(result.code!==0)throw Object.assign(Error(`${label} failed`),{stdout,stderr,exitCode:result.code,signal:result.signal})
    return{stdout,stderr,stdoutBytes:outBytes,stderrBytes:errBytes}
  }finally{clearTimeout(timeout);if(termTimer)clearTimeout(termTimer);for(const [name,handler] of handlers)process.removeListener(name,handler);child.stdin.destroy();child.stdout.destroy();child.stderr.destroy()}
}

export function exitCodeForFailure(error){
  if(error?.code==='parent-signal'&&error.signalName==='SIGINT')return 130
  if(error?.code==='parent-signal'&&error.signalName==='SIGTERM')return 143
  if(error?.code==='indeterminate')return 2
  if(error?.code==='committed-unverified')return 3
  if(error?.code==='committed-verified-residue')return 4
  if(error?.code==='cleanup-residue')return 5
  if(error?.code==='committed-unverified-residue')return 6
  if(error?.code==='indeterminate-residue')return 7
  return 1
}

export function publicFailureMessage(error){
  if(error?.code==='indeterminate')return 'operator benefit import indeterminate; perform manual read-only reconciliation'
  if(error?.code==='committed-unverified')return 'operator benefit import committed-but-unverified; perform manual read-only reconciliation'
  if(error?.code==='committed-verified-residue')return 'operator benefit import committed-and-verified-with-cleanup-residue; perform manual cleanup'
  if(error?.code==='cleanup-residue')return 'operator benefit import failed-with-residue; perform manual cleanup'
  if(error?.code==='committed-unverified-residue')return 'operator benefit import committed-but-unverified-with-residue; perform manual read-only reconciliation and cleanup'
  if(error?.code==='indeterminate-residue')return 'operator benefit import indeterminate-with-residue; perform manual read-only reconciliation and cleanup'
  return sanitizeFailure(error)
}

async function trustedExecutable(value,{within=null,owner='either'}={}){
  if(!path.isAbsolute(value))throw Error('tool custody invalid')
  let resolved,info
  try{resolved=await realpath(value);info=await lstat(resolved);await access(resolved,constants.X_OK)}catch{throw Error('tool custody invalid')}
  if(!info.isFile()||(info.mode&0o022)!==0||(owner==='root'&&info.uid!==0)||(owner==='either'&&![0,process.getuid()].includes(info.uid)))throw Error('tool custody invalid')
  if(within&&!inside(resolved,await realpath(within)))throw Error('tool custody invalid')
  return resolved
}

function parseConfig(text){
  const project=/^project_id\s*=\s*"([a-z0-9](?:[a-z0-9-]{0,62}))"\s*$/m.exec(text)?.[1]
  const db=/(?:^|\n)\[db\]\n([\s\S]*?)(?=\n\[|\s*$)/.exec(text)?.[1]
  const port=db&&/^port\s*=\s*(\d+)\s*$/m.exec(db)?.[1]
  const major=db&&/^major_version\s*=\s*(\d+)\s*$/m.exec(db)?.[1]
  if(!project||!port||!major||Number(port)<1||Number(port)>65535)throw Error('local identity invalid')
  return{project,port:Number(port),major:Number(major)}
}

function parseSingleJson(text){let value;try{value=JSON.parse(text)}catch{throw Error('local identity invalid')}return value}

export async function executeCommand(executable,args,{input=null,timeoutMs=30_000,label='command',stdoutLimitBytes=1_048_576}={}){
  if(process.env.OPERATOR_IMPORT_LOCAL_TEST_TIMEOUT_MS&&path.resolve(executable)===path.resolve(process.env.OPERATOR_IMPORT_LOCAL_TEST_DOCKER??'')){
    if(process.env.NODE_ENV!=='test'||!process.env.OPERATOR_IMPORT_LOCAL_TEST_DOCKER||!/^[1-9]\d{1,4}$/.test(process.env.OPERATOR_IMPORT_LOCAL_TEST_TIMEOUT_MS))throw Error('test hook invalid')
    timeoutMs=Math.min(timeoutMs,Number(process.env.OPERATOR_IMPORT_LOCAL_TEST_TIMEOUT_MS))
  }
  return runBoundedProcess({executable,args,env:cleanEnv(),input,timeoutMs,termGraceMs:1000,pipeDrainMs:250,stdoutLimitBytes,stderrLimitBytes:262_144,combinedLimitBytes:stdoutLimitBytes+262_144,label})
}
const command=executeCommand

function v3Handoff(bridge){
  if(bridge?.envelope?.schema_version!=='operator-benefit-apply-envelope-v3')return null
  const envelope=validateV3ApplyEnvelope(bridge.envelope),binding=envelope.private_bindings[0]
  const importBatchSha=bridge?.sha256s?.['import-batch.json']
  if(!binding||!SHA256.test(importBatchSha??''))throw Error('v3 handoff invalid')
  const revisions=envelope.transitions.map(row=>({candidate_id:row.candidate_id,publication_id:row.publication_id,revision:row.revision}))
  if(revisions.some(row=>typeof row.candidate_id!=='string'||!UUID.test(row.publication_id)||!Number.isSafeInteger(row.revision)||row.revision<1))throw Error('v3 handoff invalid')
  return{candidate_inventory_sha256:binding.candidate_inventory_sha256,reviewer_receipt_sha256:binding.reviewer_receipt_sha256,import_batch_sha256:importBatchSha,priority_selection_sha256:binding.priority_selection_sha256,priority_registry_sha256:binding.priority_registry_sha256,company_count:new Set(envelope.bundle.operator_publications.map(row=>row.company_id)).size,db_revisions:revisions}
}

async function tools(){
  const supabase=await trustedExecutable(path.join(REPO,'community-app','node_modules','.bin','supabase'),{within:path.join(REPO,'community-app','node_modules')})
  let docker,testHook=false
  const requested=process.env.OPERATOR_IMPORT_LOCAL_TEST_DOCKER
  if(requested){
    if(process.env.NODE_ENV!=='test'||!process.env.TMPDIR||!path.isAbsolute(requested)||!inside(path.resolve(requested),path.resolve(process.env.TMPDIR)))throw Error('test hook invalid')
    docker=await trustedExecutable(requested,{within:process.env.TMPDIR});testHook=true
  }else docker=await trustedExecutable('/usr/bin/docker',{owner:'root'})
  const python=await trustedExecutable('/usr/bin/python3',{owner:'root'})
  return{supabase,docker,python,testHook}
}

export async function resolveLocalIdentity(toolset,{repo=REPO,read=readFile,run=command}={}){
  const configPath=path.join(repo,'supabase','config.toml')
  const config=parseConfig(await read(configPath,'utf8'))
  const statusResult=await run(toolset.supabase,['status','--workdir',repo,'-o','json'],{label:'supabase status'})
  if((statusResult.stdout.match(/"DB_URL"\s*:/g)??[]).length!==1)throw Error('local identity invalid')
  const status=parseSingleJson(statusResult.stdout),raw=status.DB_URL
  let url;try{url=new URL(raw)}catch{throw Error('local identity invalid')}
  if(!['postgres:','postgresql:'].includes(url.protocol)||url.hostname!=='127.0.0.1'||Number(url.port)!==config.port||url.pathname!=='/postgres'||decodeURIComponent(url.username)!=='postgres'||url.search||url.hash)throw Error('local identity invalid')
  const expected=`supabase_db_${config.project}`
  const ps=await run(toolset.docker,['ps','--filter','status=running','--filter',`name=^/${expected}$`,'--filter',`label=com.supabase.cli.project=${config.project}`,'--format','{{.ID}}'],{label:'docker ps'})
  const ids=ps.stdout.trim().split(/\r?\n/).filter(Boolean);if(ids.length!==1||!/^[0-9a-f]{12,64}$/.test(ids[0]))throw Error('local identity invalid')
  const inspectResult=await run(toolset.docker,['inspect',ids[0]],{label:'docker inspect'}),parsed=parseSingleJson(inspectResult.stdout)
  if(!Array.isArray(parsed)||parsed.length!==1)throw Error('local identity invalid')
  const container=parsed[0],labels=container?.Config?.Labels,bindings=container?.HostConfig?.PortBindings?.['5432/tcp'],networks=Object.keys(container?.NetworkSettings?.Networks??{})
  if(!/^[0-9a-f]{64}$/.test(container?.Id)||container.Name!==`/${expected}`||container?.State?.Running!==true||labels?.['com.supabase.cli.project']!==config.project||labels?.['com.docker.compose.project']!==config.project||labels?.['com.supabase.cli.workdir']!==repo||!Array.isArray(bindings)||bindings.length!==1||!['','127.0.0.1'].includes(bindings[0].HostIp)||Number(bindings[0].HostPort)!==config.port||networks.length!==1||networks[0]!==`supabase_network_${config.project}`)throw Error('local identity invalid')
  const version=await run(toolset.docker,['exec','-i',container.Id,'psql','--version'],{label:'local psql version'})
  if(!/^psql \(PostgreSQL\) \d+(?:\.\d+)*\s*$/.test(version.stdout))throw Error('local identity invalid')
  const identityResult=await run(toolset.docker,['exec','-i',container.Id,'psql','-X','-Aqt','-v','ON_ERROR_STOP=1','-U','postgres','-d','postgres'],{input:Buffer.from("select json_build_object('database',current_database(),'user',current_user,'port',current_setting('port')::integer,'version',current_setting('server_version_num'),'system_identifier',(select system_identifier::text from pg_control_system()),'started_at',pg_postmaster_start_time())::text;"),label:'local postgres identity'})
  const live=parseSingleJson(identityResult.stdout.trim())
  if(live.database!=='postgres'||live.user!=='postgres'||live.port!==5432||!/^\d+$/.test(live.version)||!/^\d+$/.test(live.system_identifier))throw Error('local identity invalid')
  if(Number(live.version.slice(0,-4))!==config.major)throw Error('local identity invalid')
  return{containerId:container.Id,project:config.project,port:config.port,live}
}

function sameIdentity(a,b){return a.containerId===b.containerId&&a.project===b.project&&a.port===b.port&&a.live.database===b.live.database&&a.live.user===b.live.user&&a.live.system_identifier===b.live.system_identifier&&a.live.started_at===b.live.started_at}

const BRIDGE=String.raw`
import hashlib,json,sys
from dataclasses import asdict
from pathlib import Path
sys.dont_write_bytecode=True
from scripts.operator_benefits.candidates import CandidateInputs,PriorityV3CandidateInputs,verify_candidate_output,verify_priority_v3_candidate_output,_load_candidate_inputs
from scripts.operator_benefits.custody import CustodyPins,V3AuthorityInputs,V3ShardInputs,read_strict_bytes,reopen_priority_v3_authority
from scripts.operator_benefits.schema import canonical_json_bytes
from scripts.operator_benefits.review import verify_review_output
from scripts.operator_benefits.import_bundle import verify_import_output
from scripts.operator_benefits.apply_envelope import build_apply_envelope
try:
 a=json.load(sys.stdin)
 pins=CustodyPins(a['retained_manifest_sha256'],a['public_leads_sha256'],a['company_index_sha256'],a['source_registry_sha256'])
 inputs=CandidateInputs(a['retained_root'],a['retained_manifest'],a['retained_batch_id'],a['public_leads'],a['company_index'],a['source_registry'],pins)
 if a.get('inputs_json'):
  raw=read_strict_bytes(a['inputs_json']);d=json.loads(raw)
  if hashlib.sha256(raw).hexdigest()!=a['inputs_sha256'] or raw!=canonical_json_bytes(d)+b'\n':raise ValueError('inputs')
  authority=V3AuthorityInputs(d['priority_selection']['root'],d['priority_selection']['sha256'],d['priority_registry']['path'],d['priority_registry']['sha256'],tuple(V3ShardInputs(x['shard_id'],x['package_root'],x['package_sha256'],x['authority_row_ledger_sha256']) for x in d['authority_shards']))
  inputs=PriorityV3CandidateInputs(inputs,authority,a['paraphrases'],a['paraphrases_sha256'])
 kw=dict(candidate_dir=a['candidate_dir'],candidate_inputs=inputs,decision_path=a['decisions'],decision_sha256=a['decisions_sha256'],producer_id=a['producer_id'],reviewer_id=a['reviewer_id'],reviewed_at=a['reviewed_at'])
 verify=(verify_priority_v3_candidate_output if isinstance(inputs,PriorityV3CandidateInputs) else verify_candidate_output)
 verified=verify(a['candidate_dir'],inputs)
 verify_review_output(**kw,receipt_dir=a['review_dir'])
 verify_import_output(**kw,receipt_dir=a['review_dir'],import_dir=a['import_dir'])
 result=build_apply_envelope(a['import_dir'],action='approve',batch_id=a['batch_id'],reviewed_item_namespace=a['reviewed_item_namespace'],publication_namespace=a['publication_namespace'],request_key=a['request_key'])
 if isinstance(inputs,PriorityV3CandidateInputs):
  events=[json.loads(line) for line in verified['payloads']['candidate-events.jsonl'].splitlines()]
  by_id={row['candidate_id']:row for row in events};pin_names=('priority_selection_sha256','priority_registry_sha256','evidence_authority_package_sha256','evidence_authority_row_sha256');source_records=_load_candidate_inputs(inputs.candidate_inputs).source_records
  projections=[]
  for item in result.envelope['bundle']['reviewed_items']:
   event=by_id[item['candidate_id']];registry,authority_row,pins=reopen_priority_v3_authority(inputs.authority,event['v3_binding_id'])
   shard=next(s for s in inputs.authority.shards if s.evidence_authority_package_sha256==pins['evidence_authority_package_sha256'])
   projections.append({'candidate_id':item['candidate_id'],**{key:event[key] for key in pin_names},'registry_row':registry,'authority_row':authority_row,'ledger_entry':{'binding_id':event['v3_binding_id'],'evidence_authority_row_sha256':pins['evidence_authority_row_sha256']},'source_record':asdict(next(row for row in source_records if row.source_binding_id==event['source_binding_id'])),'package_descriptor':{'shard_id':shard.shard_id,'package_sha256':shard.evidence_authority_package_sha256,'authority_row_ledger_sha256':shard.authority_row_ledger_sha256}})
  result.envelope['authority_projection']=projections
  result=type(result)(result.envelope,result.sha256s,(result.rpc_arguments[0],canonical_json_bytes(result.envelope).decode(),*result.rpc_arguments[2:]))
 verify(a['candidate_dir'],inputs)
 verify_review_output(**kw,receipt_dir=a['review_dir'])
 verify_import_output(**kw,receipt_dir=a['review_dir'],import_dir=a['import_dir'])
 print(json.dumps({'envelope':result.envelope,'sha256s':result.sha256s,'rpc_arguments':result.rpc_arguments},sort_keys=True,separators=(',',':')))
except BaseException:
 print('operator custody verification failed',file=sys.stderr);sys.exit(1)
`

async function runBridge(toolset,args){
  if(args['inputs-json']){
    let descriptor
    try{descriptor=parseSingleJson(await readFile(args['inputs-json'],'utf8'))}catch{throw Error('v3 inputs descriptor invalid')}
    validateV3InputsDescriptor(descriptor,args,{repo:REPO,handoff:path.dirname(args['inputs-json'])})
  }
  const payload={};for(const key of VALUE_OPTIONS)payload[key.replaceAll('-','_')]=args[key]
  const result=await command(toolset.python,['-I','-c',`import os,sys;os.chdir(${JSON.stringify(REPO)});sys.path.insert(0,${JSON.stringify(REPO)});`+BRIDGE],{input:Buffer.from(JSON.stringify(payload)),timeoutMs:120_000,label:'operator custody bridge',stdoutLimitBytes:2_097_152})
  const bridge=parseSingleJson(result.stdout)
  if(!Array.isArray(bridge.rpc_arguments)||bridge.rpc_arguments.length!==6||!bridge.envelope)throw Error('operator custody bridge invalid')
  return bridge
}

const b64=value=>Buffer.from(typeof value==='string'?value:JSON.stringify(value)).toString('base64')
const decodeSql=value=>`pg_catalog.convert_from(pg_catalog.decode('${b64(value)}','base64'),'UTF8')`

function exactReadbackBody(){return String.raw`
DECLARE e jsonb; r jsonb; b jsonb; expected jsonb; actual jsonb; status text; h1 text; h2 text; h3 text; h4 text;
BEGIN
 SELECT envelope,result,import_batch_sha256,reviewed_items_sha256,operator_publications_sha256,operator_publication_sources_sha256 INTO e,r,h1,h2,h3,h4 FROM operator_import_context;
 b:=e->'bundle'; status:=r->>'status';
 IF status NOT IN ('applied','replayed') OR r->>'request_key'<>current_setting('operator_import.request_key',true)
    OR r->>'batch_id'<>e->>'batch_id' OR r->>'action'<>e->>'action'
    OR (r->>'reviewed_item_count')::integer<>jsonb_array_length(b->'reviewed_items')
    OR (r->>'publication_count')::integer<>jsonb_array_length(b->'operator_publications')
    OR (r->>'source_count')::integer<>jsonb_array_length(b->'operator_publication_sources')
    OR r->>'request_sha256'!~'^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'operator importer exact response failed'; END IF;
 IF (SELECT count(*) FROM public.benefit_operator_apply_receipts x WHERE x.request_key=r->>'request_key' AND x.request_sha256=r->>'request_sha256'
      AND x.batch_id=(e->>'batch_id')::uuid AND x.action=e->>'action' AND x.reviewed_item_count=(r->>'reviewed_item_count')::integer
      AND x.publication_count=(r->>'publication_count')::integer AND x.source_count=(r->>'source_count')::integer
      AND x.import_batch_sha256=h1 AND x.reviewed_items_sha256=h2 AND x.operator_publications_sha256=h3 AND x.operator_publication_sources_sha256=h4
      AND x.result=(r-'status')||jsonb_build_object('status','applied'))<>1 THEN RAISE EXCEPTION 'operator importer exact read-back failed'; END IF;
 IF (SELECT count(*) FROM public.benefit_operator_review_batches x WHERE x.batch_id=(e->>'batch_id')::uuid
      AND x.import_schema_version=b->'import_batch'->>'schema_version' AND x.import_contract_version=b->'import_batch'->>'import_contract_version'
      AND x.import_contract_sha256=b->'import_batch'->>'import_contract_sha256' AND x.candidate_inventory_sha256=b->'import_batch'->>'candidate_inventory_sha256'
      AND x.candidate_manifest_sha256=b->'import_batch'->>'candidate_manifest_sha256' AND x.source_registry_input_sha256=b->'import_batch'->>'source_registry_input_sha256'
      AND x.decision_input_sha256=b->'import_batch'->>'decision_input_sha256' AND x.reviewer_receipt_sha256=b->'import_batch'->>'reviewer_receipt_sha256'
      AND x.review_inventory_sha256=b->'import_batch'->>'review_inventory_sha256' AND x.producer_id=b->'import_batch'->>'producer_id'
      AND x.reviewer_id=b->'import_batch'->>'reviewer_id' AND x.approved_ids=b->'import_batch'->'approved_ids'
      AND x.decision_bindings=b->'import_batch'->'decision_bindings' AND x.rejected_decisions=b->'import_batch'->'rejected_decisions'
      AND x.counts=b->'import_batch'->'counts' AND x.import_batch_sha256=h1 AND x.reviewed_items_sha256=h2
      AND x.operator_publications_sha256=h3 AND x.operator_publication_sources_sha256=h4
      AND x.reviewed_at=(b->'import_batch'->>'reviewed_at')::timestamptz)<>1 THEN RAISE EXCEPTION 'operator importer exact read-back failed'; END IF;
 SELECT jsonb_agg(jsonb_build_object('reviewed_item_id',t->>'reviewed_item_id','batch_id',e->>'batch_id','candidate_id',i->>'candidate_id','company_id',p->>'company_id','category_id',i->>'category','authority',i->>'final_authority','currentness',i->>'currentness','limitation_codes',i->'limitation_codes','reviewed_candidate_digest',i->>'reviewed_candidate_digest','source_binding_digest',i->>'source_binding_digest','decision_digest',i->>'decision_digest') ORDER BY t->>'reviewed_item_id') INTO expected FROM jsonb_array_elements(b->'reviewed_items')i JOIN jsonb_array_elements(b->'operator_publications')p ON p->>'candidate_id'=i->>'candidate_id' JOIN jsonb_array_elements(e->'transitions')t ON t->>'candidate_id'=i->>'candidate_id';
 SELECT jsonb_agg(jsonb_build_object('reviewed_item_id',x.reviewed_item_id::text,'batch_id',x.batch_id::text,'candidate_id',x.candidate_id,'company_id',x.company_id,'category_id',x.category_id,'authority',x.authority,'currentness',x.currentness,'limitation_codes',to_jsonb(x.limitation_codes),'reviewed_candidate_digest',x.reviewed_candidate_digest,'source_binding_digest',x.source_binding_digest,'decision_digest',x.decision_digest) ORDER BY x.reviewed_item_id::text) INTO actual FROM public.benefit_operator_reviewed_items x WHERE x.batch_id=(e->>'batch_id')::uuid;
 IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'operator importer exact read-back failed'; END IF;
 SELECT jsonb_agg(jsonb_build_object('publication_id',t->>'publication_id','reviewed_item_id',t->>'reviewed_item_id','company_id',p->>'company_id','candidate_id',p->>'candidate_id','category_id',p->>'category_id','authority',p->>'authority','title',p->>'title','description',p->>'description','eligibility_text',p->'eligibility_text','condition_text',p->'condition_text','currentness',p->>'currentness','limitation_codes',p->'limitation_codes','revision',t->'revision','status','active','predecessor_publication_id',t->'predecessor_publication_id','observed_at',null,'reviewed_at',p->>'reviewed_at') ORDER BY t->>'publication_id') INTO expected FROM jsonb_array_elements(b->'operator_publications')p JOIN jsonb_array_elements(e->'transitions')t ON t->>'candidate_id'=p->>'candidate_id';
 SELECT jsonb_agg(jsonb_build_object('publication_id',x.publication_id::text,'reviewed_item_id',x.reviewed_item_id::text,'company_id',x.company_id,'candidate_id',x.candidate_id,'category_id',x.category_id,'authority',x.authority,'title',x.title,'description',x.description,'eligibility_text',to_jsonb(x.eligibility_text),'condition_text',to_jsonb(x.condition_text),'currentness',x.currentness,'limitation_codes',to_jsonb(x.limitation_codes),'revision',x.revision,'status',x.status,'predecessor_publication_id',to_jsonb(x.predecessor_publication_id::text),'observed_at',to_jsonb(x.observed_at),'reviewed_at',to_char(x.reviewed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')) ORDER BY x.publication_id::text) INTO actual FROM public.benefit_operator_publications x WHERE x.publication_id IN(SELECT (value->>'publication_id')::uuid FROM jsonb_array_elements(e->'transitions'));
 IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'operator importer exact read-back failed'; END IF;
 SELECT jsonb_agg(jsonb_build_object('publication_id',t->>'publication_id','source_id',s->>'source_id','source_kind',s->>'source_kind','ownership_scope',s->>'ownership_scope','rights_status',s->>'rights_status','title',p->>'title','url',s->>'url','observed_at',null,'checked_at',s->>'checked_at','source_record_digest',s->>'record_digest') ORDER BY t->>'publication_id',s->>'source_id') INTO expected FROM jsonb_array_elements(b->'operator_publication_sources')s JOIN jsonb_array_elements(b->'operator_publications')p ON p->>'candidate_id'=s->>'candidate_id' JOIN jsonb_array_elements(e->'transitions')t ON t->>'candidate_id'=s->>'candidate_id';
 SELECT jsonb_agg(jsonb_build_object('publication_id',x.publication_id::text,'source_id',x.source_id,'source_kind',x.source_kind,'ownership_scope',x.ownership_scope,'rights_status',x.rights_status,'title',x.title,'url',x.url,'observed_at',to_jsonb(x.observed_at),'checked_at',to_char(x.checked_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'source_record_digest',x.source_record_digest) ORDER BY x.publication_id::text,x.source_id) INTO actual FROM public.benefit_operator_publication_sources x WHERE x.publication_id IN(SELECT (value->>'publication_id')::uuid FROM jsonb_array_elements(e->'transitions'));
 IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'operator importer exact read-back failed'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(e->'transitions')t WHERE (SELECT count(*) FROM public.benefit_operator_publication_events x WHERE x.publication_id=(t->>'publication_id')::uuid)<>1 OR (SELECT count(*) FROM public.benefit_operator_publication_events x WHERE x.publication_id=(t->>'publication_id')::uuid AND x.publication_revision=(t->>'revision')::integer AND x.event_type=CASE WHEN (t->>'revision')::integer=1 THEN 'approved' ELSE 'replaced' END AND x.to_status='active' AND x.source_count=(SELECT count(*) FROM jsonb_array_elements(b->'operator_publication_sources')s WHERE s->>'candidate_id'=t->>'candidate_id'))<>1) THEN RAISE EXCEPTION 'operator importer exact read-back failed'; END IF;
END`}

export function buildApplySql({bridge,mode}){
  const v3=bridge?.envelope?.schema_version==='operator-benefit-apply-envelope-v3'
  if(v3)bridge={...bridge,envelope:validateV3ApplyEnvelope(bridge.envelope)}
  if(!['dry-run','apply'].includes(mode))throw Error('mode invalid')
  const [request,envelope,...hashes]=bridge.rpc_arguments
  const args=[request,envelope,...hashes].map(decodeSql).join(',')
  const context=decodeSql(bridge.envelope)
  return `\\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout='120s';
SET LOCAL lock_timeout='30s';
SET LOCAL idle_in_transaction_session_timeout='150s';
SET LOCAL search_path='pg_catalog';
SELECT pg_catalog.set_config('operator_import.request_key',${decodeSql(request)},true);
CREATE TEMP TABLE operator_import_context(envelope jsonb,result jsonb,import_batch_sha256 text,reviewed_items_sha256 text,operator_publications_sha256 text,operator_publication_sources_sha256 text) ON COMMIT DROP;
INSERT INTO operator_import_context VALUES((${context})::jsonb,public.${v3?'apply_operator_benefit_import_v3':'apply_operator_benefit_import_v1'}(${args}),${hashes.map(decodeSql).join(',')});
DO $operator_readback$ ${exactReadbackBody()} $operator_readback$;
SELECT 'OPERATOR_IMPORT_RESULT='||translate(encode(convert_to(result::text,'UTF8'),'base64'),chr(10),'') FROM operator_import_context;
${mode==='dry-run'?'ROLLBACK;':"\\echo OPERATOR_IMPORT_COMMITTING\nCOMMIT;\n\\echo OPERATOR_IMPORT_COMMITTED"}
`}

function buildVerifySql(bridge){return `\\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout='60s'; SET LOCAL lock_timeout='15s'; SET LOCAL idle_in_transaction_session_timeout='75s';
SELECT pg_catalog.set_config('operator_import.request_key',${decodeSql(bridge.rpc_arguments[0])},true);
CREATE TEMP TABLE operator_import_context(envelope jsonb,result jsonb,import_batch_sha256 text,reviewed_items_sha256 text,operator_publications_sha256 text,operator_publication_sources_sha256 text) ON COMMIT DROP;
INSERT INTO operator_import_context SELECT (${decodeSql(bridge.envelope)})::jsonb,result||jsonb_build_object('status','replayed'),${bridge.rpc_arguments.slice(2).map(decodeSql).join(',')} FROM public.benefit_operator_apply_receipts WHERE request_key=${decodeSql(bridge.rpc_arguments[0])};
DO $operator_readback$ ${exactReadbackBody()} $operator_readback$;
ROLLBACK;
SELECT 'OPERATOR_IMPORT_VERIFIED';
`}

const CATALOG_QUERY_SHA256='9828ab82fbad798b88f31f786f4171bb02bc466ffeaaf621b21d9e3d2e53494f'

async function psql(toolset,identity,sql,{timeoutMs=180_000,label='local psql'}={}){return command(toolset.docker,['exec','-i',identity.containerId,'psql','-X','-Aqt','-v','ON_ERROR_STOP=1','-U','postgres','-d','postgres'],{input:Buffer.from(sql),timeoutMs,label,stdoutLimitBytes:2_097_152})}

async function verifyCatalog(toolset,identity){
  const [migration,v3Migration,query]=await Promise.all([
    readFile(path.join(REPO,'supabase','migrations','202611250001_operator_reviewed_benefits.sql')),
    readFile(path.join(REPO,'supabase','migrations','202611290001_operator_benefit_v3_import.sql')),
    readFile(path.join(REPO,'scripts','operator-benefit-catalog.sql')),
  ])
  if(createHash('sha256').update(migration).digest('hex')!==IMPORT_MIGRATION_SHA256||createHash('sha256').update(v3Migration).digest('hex')!==V3_IMPORT_MIGRATION_SHA256||createHash('sha256').update(query).digest('hex')!==CATALOG_QUERY_SHA256)throw Error('catalog invalid')
  const raw=(await psql(toolset,identity,query,{label:'catalog preflight'})).stdout.trim()
  try{JSON.parse(raw)}catch{throw Error('catalog invalid')}
  const digest=createHash('sha256').update(raw).digest('hex')
  if(digest!==EXPECTED_CATALOG_SHA256)throw Error('catalog invalid')
  return digest
}

const SNAPSHOT_SQL=`select encode(extensions.digest(convert_to(jsonb_build_object('batches',(select coalesce(jsonb_agg(to_jsonb(x) order by batch_id),'[]') from public.benefit_operator_review_batches x),'items',(select coalesce(jsonb_agg(to_jsonb(x) order by reviewed_item_id),'[]') from public.benefit_operator_reviewed_items x),'publications',(select coalesce(jsonb_agg(to_jsonb(x) order by publication_id),'[]') from public.benefit_operator_publications x),'sources',(select coalesce(jsonb_agg(to_jsonb(x) order by publication_id,source_id),'[]') from public.benefit_operator_publication_sources x),'events',(select coalesce(jsonb_agg(to_jsonb(x) order by event_id),'[]') from public.benefit_operator_publication_events x),'receipts',(select coalesce(jsonb_agg(to_jsonb(x) order by request_key),'[]') from public.benefit_operator_apply_receipts x))::text,'UTF8'),'sha256'),'hex');`

export async function cleanupWorkspace(workspace,{fs=realFs,tempRoot=path.dirname(workspace),fault=null}={}){
  if(fault==='cleanup-unlink')throw Error('injected cleanup failure')
  await fs.unlink(path.join(workspace,'.owner'))
  if(fault==='cleanup-rmdir')throw Error('injected cleanup failure')
  await fs.rmdir(workspace)
  const root=await fs.open(tempRoot,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW)
  try{if(fault==='cleanup-fsync')throw Error('injected cleanup failure');await root.sync()}finally{await root.close()}
}

export async function createWorkspace(tempRoot,{fs=realFs,fault=null}={}){
  const workspace=await fs.mkdtemp(path.join(tempRoot,'operator-benefit-import-'))
  await fs.chmod(workspace,0o700)
  let marker,directory
  try{
    if(fault==='marker-open')throw Error('injected marker failure')
    marker=await fs.open(path.join(workspace,'.owner'),constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600)
    await marker.writeFile('operator-benefit-import-v1\n');if(fault==='marker-fsync')throw Error('injected marker failure');await marker.sync();await marker.close();marker=null
    directory=await fs.open(workspace,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);if(fault==='directory-fsync')throw Error('injected directory failure');await directory.sync();await directory.close();directory=null
    return workspace
  }catch(error){
    await Promise.allSettled([marker?.close(),directory?.close()])
    try{await fs.unlink(path.join(workspace,'.owner'))}catch(cleanupError){if(cleanupError.code!=='ENOENT')throw cleanupResidue(false)}
    try{await fs.rmdir(workspace)}catch{throw cleanupResidue(false)}
    throw error
  }
}

async function afterCommitTestHook(tempRoot){
  const requested=process.env.OPERATOR_IMPORT_LOCAL_TEST_AFTER_COMMIT
  if(!requested)return
  if(process.env.NODE_ENV!=='test'||!path.isAbsolute(requested)||!inside(path.resolve(requested),tempRoot))throw Error('test hook invalid')
  const hookRoot=await validateTrustedTempRoot(requested,{repo:REPO,protectedPaths:[]})
  const markerPath=path.join(hookRoot,'committed')
  let marker
  try{marker=await open(markerPath,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);await marker.writeFile('committed\n');await marker.sync()}finally{await marker?.close()}
  const end=Date.now()+5000;let released=false
  do{try{const info=await lstat(path.join(hookRoot,'release'));released=info.isFile()&&!info.isSymbolicLink()&&info.nlink===1}catch{}if(!released)await delay(10)}while(!released&&Date.now()<end)
  if(!released)throw committedUnverified()
}

export async function applyOperatorBenefitImport(args,dependencies={}){
  const deps={tools,resolveLocalIdentity,verifyCatalog,validateTrustedTempRoot,openIndependentInputRoots,createWorkspace,runBridge,psql,cleanupWorkspace,env:process.env,...dependencies}
  rejectTargetAuthority()
  const toolset=await deps.tools(),first=await deps.resolveLocalIdentity(toolset)
  let testFault=null
  if(deps.env.OPERATOR_IMPORT_LOCAL_TEST_FS_FAULT){
    const allowed=new Set(['marker-open','marker-fsync','directory-fsync','cleanup-unlink','cleanup-rmdir','cleanup-fsync'])
    if(deps.env.NODE_ENV!=='test'||!toolset.testHook||!allowed.has(deps.env.OPERATOR_IMPORT_LOCAL_TEST_FS_FAULT))throw Error('test hook invalid')
    testFault=deps.env.OPERATOR_IMPORT_LOCAL_TEST_FS_FAULT
  }
  const catalogHash=await deps.verifyCatalog(toolset,first)
  const allPaths=PATH_OPTIONS.map(key=>args[key]).filter(value=>typeof value==='string')
  const tempRoot=await deps.validateTrustedTempRoot(deps.env.TMPDIR,{repo:REPO,protectedPaths:allPaths})
  const custody=await deps.openIndependentInputRoots([args['candidate-dir'],args['review-dir'],args['import-dir']])
  let workspace,primaryError,committed=false,verified=false
  try{
    workspace=await deps.createWorkspace(tempRoot,{fault:testFault})
    const bridge=await deps.runBridge(toolset,args)
    await custody.verify()
    const beforeIdentity=await deps.resolveLocalIdentity(toolset);if(!sameIdentity(first,beforeIdentity))throw Error('local identity changed')
    if(await deps.verifyCatalog(toolset,beforeIdentity)!==catalogHash)throw Error('catalog changed')
    if(args.mode==='reconcile'){
      const verification=await deps.psql(toolset,beforeIdentity,buildVerifySql(bridge),{label:'fresh persisted read-back'});if(!verification.stdout.includes('OPERATOR_IMPORT_VERIFIED'))throw Error('verify marker missing')
      await custody.verify();verified=true
      const counts=bridge.envelope.bundle.import_batch.counts
      return{mode:'reconcile',status:'replayed',requestKey:args['request-key'],batchId:args['batch-id'],requestSha256:createHash('sha256').update(bridge.rpc_arguments[1]).digest('hex'),reviewedItemCount:counts.approved,publicationCount:counts.publications,sourceCount:counts.sources,catalogSha256:catalogHash,containerId:first.containerId,handoff:v3Handoff(bridge)}
    }
    const baseline=(await deps.psql(toolset,beforeIdentity,SNAPSHOT_SQL,{label:'baseline read'})).stdout.trim()
    await custody.verify()
    if(await deps.verifyCatalog(toolset,beforeIdentity)!==catalogHash)throw Error('catalog changed')
    const transactionIdentity=await deps.resolveLocalIdentity(toolset);if(!sameIdentity(first,transactionIdentity))throw Error('local identity changed')
    let transaction
    try{transaction=await deps.psql(toolset,transactionIdentity,buildApplySql({bridge,mode:args.mode}),{timeoutMs:180_000,label:'operator import transaction'})}
    catch(error){
      if(args.mode==='apply'&&error.stdout?.includes('OPERATOR_IMPORT_COMMITTING')){const uncertain=Error('operator import indeterminate');uncertain.code='indeterminate';try{await custody.verify()}catch{uncertain.reason='input-custody-drift'}throw uncertain}
      try{await custody.verify()}catch(custodyError){throw custodyError}
      throw error
    }
    if(args.mode==='apply'&&!transaction.stdout.includes('OPERATOR_IMPORT_COMMITTED')){const uncertain=Error('operator import indeterminate');uncertain.code='indeterminate';throw uncertain}
    committed=args.mode==='apply'
    try{await custody.verify()}catch{if(committed)throw committedUnverified('input-custody-drift');throw Error('independent input custody invalid')}
    try{await custody.verify()}catch{if(committed)throw committedUnverified('input-custody-drift');throw Error('independent input custody invalid')}
    if(args.mode==='apply')await afterCommitTestHook(tempRoot)
    let afterIdentity
    try{afterIdentity=await deps.resolveLocalIdentity(toolset)}catch(error){if(args.mode==='apply')throw committedUnverified();throw error}
    if(!sameIdentity(first,afterIdentity))throw args.mode==='apply'?committedUnverified():Error('local identity changed')
    let postCatalog,after
    try{postCatalog=await deps.verifyCatalog(toolset,afterIdentity);after=(await deps.psql(toolset,afterIdentity,SNAPSHOT_SQL,{label:'post transaction read'})).stdout.trim()}
    catch(error){if(args.mode==='apply')throw committedUnverified();throw error}
    if(postCatalog!==catalogHash)throw args.mode==='apply'?committedUnverified():Error('catalog changed')
    if(args.mode==='dry-run'&&after!==baseline)throw Error('dry-run persistent delta')
    try{await custody.verify()}catch{if(committed)throw committedUnverified('input-custody-drift');throw Error('independent input custody invalid')}
    if(args.mode==='apply'){
      try{
        const readbackIdentity=await deps.resolveLocalIdentity(toolset);if(!sameIdentity(first,readbackIdentity))throw Error('local identity changed')
        const verification=await deps.psql(toolset,readbackIdentity,buildVerifySql(bridge),{label:'fresh persisted read-back'});if(!verification.stdout.includes('OPERATOR_IMPORT_VERIFIED'))throw Error('verify marker missing')
        await custody.verify()
      }
      catch{throw committedUnverified()}
    }
    const resultLine=transaction.stdout.split(/\r?\n/).find(line=>line.startsWith('OPERATOR_IMPORT_RESULT='));if(!resultLine)throw args.mode==='apply'?committedUnverified():Error('result missing')
    let response
    try{response=parseSingleJson(Buffer.from(resultLine.slice('OPERATOR_IMPORT_RESULT='.length),'base64').toString('utf8'))}
    catch(error){if(args.mode==='apply')throw committedUnverified();throw error}
    verified=true
    return{mode:args.mode,status:response.status,requestKey:response.request_key,batchId:response.batch_id,requestSha256:response.request_sha256,reviewedItemCount:response.reviewed_item_count,publicationCount:response.publication_count,sourceCount:response.source_count,catalogSha256:catalogHash,containerId:first.containerId,handoff:v3Handoff(bridge)}
  }catch(error){primaryError=error;throw error}
  finally{
    try{
      await custody.close()
      if(workspace)await deps.cleanupWorkspace(workspace,{tempRoot,fault:testFault})
    }catch(cleanupError){
      throw withCleanupResidue({committed,verified,primary:primaryError})
    }
  }
}

async function main(){
  try{
    const args=parseCliArguments(process.argv.slice(2)),result=await applyOperatorBenefitImport(args)
    const base={protocol:result.handoff?'operator-import-result/v2':'operator-import-result/v1',mode:result.mode,status:result.status,request_id:result.requestKey,batch_id:result.batchId,request_sha256:result.requestSha256,reviewed_item_count:result.reviewedItemCount,publication_count:result.publicationCount,source_count:result.sourceCount,catalog_sha256:result.catalogSha256,full_readback:true,rollback_verified:result.mode==='dry-run'}
    if(!result.handoff)base.request_key=base.request_id,delete base.request_id
    console.log(JSON.stringify(result.handoff?{...base,...result.handoff}:base))
  }catch(error){
    const exitCode=exitCodeForFailure(error)
    if(exitCode===130||exitCode===143){process.exitCode=exitCode;return}
    console.error(publicFailureMessage(error))
    process.exitCode=exitCode
  }
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await main()
