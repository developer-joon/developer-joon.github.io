#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { access, chmod, lstat, mkdtemp, readFile, realpath, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE=path.dirname(fileURLToPath(import.meta.url))
const REPO=path.resolve(HERE,'..')
const IMPORT_MIGRATION='202611250001'
const IMPORT_MIGRATION_SHA256='37c2a30c396f557264e6454457033d605cdc41d54ae8638352608dc86380bcb4'
const TARGET_AUTHORITY=new Set(['DATABASE_URL','DB_URL','PGHOST','PGHOSTADDR','PGPORT','PGDATABASE','PGUSER','PGSERVICE','PGSERVICEFILE','PGPASSFILE','PGPASSWORD','PGOPTIONS','PGSSLMODE','PGREQUIRESSL','PGCONNECT_TIMEOUT','PGCLIENTENCODING','PGAPPNAME','PGTARGETSESSIONATTRS','PGCHANNELBINDING','PGSSLCERT','PGSSLKEY','PGSSLROOTCERT','PGSSLCRL','PGSSLCRLDIR','PGSSLSNI','PGREQUIREPEER','PGKRBSRVNAME','PGGSSLIB','PGSYSCONFDIR','PGLOCALEDIR'])
const VALUE_OPTIONS=[
  'candidate-dir','review-dir','import-dir','retained-root','retained-manifest','retained-batch-id',
  'public-leads','company-index','source-registry','retained-manifest-sha256','public-leads-sha256',
  'company-index-sha256','source-registry-sha256','decisions','decisions-sha256','producer-id',
  'reviewer-id','reviewed-at','request-key','batch-id','reviewed-item-namespace','publication-namespace',
]
const PATH_OPTIONS=['candidate-dir','review-dir','import-dir','retained-root','retained-manifest','public-leads','company-index','source-registry','decisions']
const DIGEST_OPTIONS=['retained-manifest-sha256','public-leads-sha256','company-index-sha256','source-registry-sha256','decisions-sha256']
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const NS=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}$/
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const cleanEnv=()=>({PATH:`${path.dirname(process.execPath)}:/usr/bin:/bin`,LANG:'C.UTF-8',LC_ALL:'C.UTF-8',HOME:process.env.HOME??'/nonexistent',TMPDIR:process.env.TMPDIR??''})

export function sanitizeFailure(){ return 'operator benefit import failed' }
const committedUnverified=()=>Object.assign(Error('operator import committed but unverified'),{code:'committed-unverified'})

export function rejectTargetAuthority(env=process.env){
  for(const name of Object.keys(env)) if(TARGET_AUTHORITY.has(name)||(/^PG[A-Z0-9_]+$/.test(name)&&name!=='PGDATA')) throw Error('target authority forbidden')
}

export function parseCliArguments(argv){
  const values={},modes=[]
  for(let i=0;i<argv.length;i++){
    const raw=argv[i]
    if(raw==='--dry-run'||raw==='--apply'){modes.push(raw.slice(2));continue}
    if(!raw.startsWith('--')||!VALUE_OPTIONS.includes(raw.slice(2))) throw Error('arguments invalid')
    const key=raw.slice(2)
    if(Object.hasOwn(values,key)||i+1>=argv.length||argv[i+1].startsWith('--')) throw Error('arguments invalid')
    values[key]=argv[++i]
  }
  if(modes.length!==1||VALUE_OPTIONS.some(key=>typeof values[key]!=='string'||values[key].length===0)) throw Error('arguments invalid')
  for(const key of DIGEST_OPTIONS) if(!/^[0-9a-f]{64}$/.test(values[key])) throw Error('arguments invalid')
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

export async function validateIndependentInputs(values){
  if(!Array.isArray(values)||values.length!==3) throw Error('independent input custody invalid')
  const identities=[]
  for(const value of values){
    if(typeof value!=='string'||!path.isAbsolute(value)) throw Error('independent input custody invalid')
    let raw,resolved,link,info
    try{raw=path.resolve(value);resolved=await realpath(value);link=await lstat(value);info=await stat(value)}catch{throw Error('independent input custody invalid')}
    if(raw!==resolved||link.isSymbolicLink()||!info.isDirectory()) throw Error('independent input custody invalid')
    identities.push({path:resolved,dev:info.dev,ino:info.ino})
  }
  for(let i=0;i<identities.length;i++)for(let j=i+1;j<identities.length;j++)if((identities[i].dev===identities[j].dev&&identities[i].ino===identities[j].ino)||inside(identities[i].path,identities[j].path)||inside(identities[j].path,identities[i].path))throw Error('independent input custody invalid')
  return identities.map(value=>value.path)
}

async function waitUntil(check,maximumMs){const end=Date.now()+maximumMs;do{if(check())return true;await delay(Math.min(10,Math.max(1,end-Date.now())))}while(Date.now()<end);return check()}

export async function runBoundedProcess({executable,args=[],env={},input=null,timeoutMs=30_000,termGraceMs=1000,pipeDrainMs=250,stdoutLimitBytes=1_048_576,stderrLimitBytes=262_144,combinedLimitBytes=1_310_720,label='child'}){
  if(typeof executable!=='string'||!path.isAbsolute(executable)||!Array.isArray(args)||args.some(x=>typeof x!=='string')||!env||Object.values(env).some(x=>typeof x!=='string')||!(input===null||Buffer.isBuffer(input))) throw Error(`${label} process contract invalid`)
  for(const n of [timeoutMs,termGraceMs,pipeDrainMs,stdoutLimitBytes,stderrLimitBytes,combinedLimitBytes])if(!Number.isSafeInteger(n)||n<1)throw Error(`${label} process contract invalid`)
  const child=spawn(executable,args,{env,detached:process.platform!=='win32',stdio:['pipe','pipe','pipe']})
  const pgid=child.pid;let out=[],err=[],outBytes=0,errBytes=0,reason=null,exited=false,groupLost=false,termTimer
  const groupAlive=()=>{if(!pgid||groupLost)return false;if(process.platform==='win32')return !exited;try{process.kill(-pgid,0);return true}catch(e){if(e.code==='ESRCH'){groupLost=true;return false}if(e.code==='EPERM')return true;throw e}}
  const signal=s=>{try{process.kill(process.platform==='win32'?pgid:-pgid,s)}catch(e){if(e.code==='ESRCH')groupLost=true}}
  const terminate=why=>{if(reason)return;reason=why;signal('SIGTERM');termTimer=setTimeout(()=>signal('SIGKILL'),termGraceMs)}
  child.stdout.on('data',chunk=>{outBytes+=chunk.length;if(outBytes<=stdoutLimitBytes)out.push(chunk);if(outBytes>stdoutLimitBytes||outBytes+errBytes>combinedLimitBytes)terminate('output limit exceeded')})
  child.stderr.on('data',chunk=>{errBytes+=chunk.length;if(errBytes<=stderrLimitBytes)err.push(chunk);if(errBytes>stderrLimitBytes||outBytes+errBytes>combinedLimitBytes)terminate('output limit exceeded')})
  const handlers=new Map([['SIGINT',()=>terminate('interrupted by SIGINT')],['SIGTERM',()=>terminate('interrupted by SIGTERM')]])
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
    if(reason)throw Object.assign(Error(`${label} ${reason}`),{stdout,stderr,code:reason})
    if(result.code!==0)throw Object.assign(Error(`${label} failed`),{stdout,stderr,exitCode:result.code,signal:result.signal})
    return{stdout,stderr,stdoutBytes:outBytes,stderrBytes:errBytes}
  }finally{clearTimeout(timeout);if(termTimer)clearTimeout(termTimer);for(const [name,handler] of handlers)process.removeListener(name,handler);child.stdin.destroy();child.stdout.destroy();child.stderr.destroy()}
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

async function command(executable,args,{input=null,timeoutMs=30_000,label='command',stdoutLimitBytes=1_048_576}={}){return runBoundedProcess({executable,args,env:cleanEnv(),input,timeoutMs,termGraceMs:1000,pipeDrainMs:250,stdoutLimitBytes,stderrLimitBytes:262_144,combinedLimitBytes:stdoutLimitBytes+262_144,label})}

async function tools(){
  const supabase=await trustedExecutable(path.join(REPO,'community-app','node_modules','.bin','supabase'),{within:path.join(REPO,'community-app','node_modules')})
  const docker=await trustedExecutable('/usr/bin/docker',{owner:'root'})
  const python=await trustedExecutable('/usr/bin/python3',{owner:'root'})
  return{supabase,docker,python}
}

async function dockerInspect(docker,id){const result=await command(docker,['inspect',id],{label:'docker inspect'});const parsed=parseSingleJson(result.stdout);if(!Array.isArray(parsed)||parsed.length!==1)throw Error('local identity invalid');return parsed[0]}

async function liveIdentity(docker,id){
  const sql="select json_build_object('database',current_database(),'user',current_user,'port',current_setting('port')::integer,'version',current_setting('server_version_num'),'system_identifier',(select system_identifier::text from pg_control_system()),'started_at',pg_postmaster_start_time())::text;"
  const result=await command(docker,['exec','-i',id,'psql','-X','-Aqt','-v','ON_ERROR_STOP=1','-U','postgres','-d','postgres'],{input:Buffer.from(sql),label:'local postgres identity'})
  const value=parseSingleJson(result.stdout.trim())
  if(value.database!=='postgres'||value.user!=='postgres'||value.port!==5432||!/^\d+$/.test(value.version)||!/^\d+$/.test(value.system_identifier))throw Error('local identity invalid')
  return value
}

async function resolveLocalIdentity(toolset){
  const configPath=path.join(REPO,'supabase','config.toml')
  const config=parseConfig(await readFile(configPath,'utf8'))
  const statusResult=await command(toolset.supabase,['status','--workdir',REPO,'-o','json'],{label:'supabase status'})
  const status=parseSingleJson(statusResult.stdout),raw=status.DB_URL
  let url;try{url=new URL(raw)}catch{throw Error('local identity invalid')}
  if(!['postgres:','postgresql:'].includes(url.protocol)||url.hostname!=='127.0.0.1'||Number(url.port)!==config.port||url.pathname!=='/postgres'||decodeURIComponent(url.username)!=='postgres'||url.search||url.hash)throw Error('local identity invalid')
  const expected=`supabase_db_${config.project}`
  const ps=await command(toolset.docker,['ps','--filter','status=running','--filter',`name=^/${expected}$`,'--filter',`label=com.supabase.cli.project=${config.project}`,'--format','{{.ID}}'],{label:'docker ps'})
  const ids=ps.stdout.trim().split(/\r?\n/).filter(Boolean);if(ids.length!==1||!/^[0-9a-f]{12,64}$/.test(ids[0]))throw Error('local identity invalid')
  const container=await dockerInspect(toolset.docker,ids[0]),labels=container?.Config?.Labels,bindings=container?.HostConfig?.PortBindings?.['5432/tcp'],networks=Object.keys(container?.NetworkSettings?.Networks??{})
  if(!/^[0-9a-f]{64}$/.test(container?.Id)||container.Name!==`/${expected}`||container?.State?.Running!==true||labels?.['com.supabase.cli.project']!==config.project||labels?.['com.docker.compose.project']!==config.project||labels?.['com.supabase.cli.workdir']!==REPO||!Array.isArray(bindings)||bindings.length!==1||!['','127.0.0.1'].includes(bindings[0].HostIp)||Number(bindings[0].HostPort)!==config.port||networks.length!==1||networks[0]!==`supabase_network_${config.project}`)throw Error('local identity invalid')
  const live=await liveIdentity(toolset.docker,container.Id)
  if(Number(live.version.slice(0,-4))!==config.major)throw Error('local identity invalid')
  return{containerId:container.Id,project:config.project,port:config.port,live}
}

function sameIdentity(a,b){return a.containerId===b.containerId&&a.project===b.project&&a.port===b.port&&a.live.database===b.live.database&&a.live.user===b.live.user&&a.live.system_identifier===b.live.system_identifier&&a.live.started_at===b.live.started_at}

const BRIDGE=String.raw`
import hashlib,json,sys
from pathlib import Path
sys.dont_write_bytecode=True
from scripts.operator_benefits.candidates import CandidateInputs,verify_candidate_output
from scripts.operator_benefits.custody import CustodyPins
from scripts.operator_benefits.review import verify_review_output
from scripts.operator_benefits.import_bundle import verify_import_output
from scripts.operator_benefits.apply_envelope import build_apply_envelope
try:
 a=json.load(sys.stdin)
 pins=CustodyPins(a['retained_manifest_sha256'],a['public_leads_sha256'],a['company_index_sha256'],a['source_registry_sha256'])
 inputs=CandidateInputs(a['retained_root'],a['retained_manifest'],a['retained_batch_id'],a['public_leads'],a['company_index'],a['source_registry'],pins)
 kw=dict(candidate_dir=a['candidate_dir'],candidate_inputs=inputs,decision_path=a['decisions'],decision_sha256=a['decisions_sha256'],producer_id=a['producer_id'],reviewer_id=a['reviewer_id'],reviewed_at=a['reviewed_at'])
 verify_candidate_output(a['candidate_dir'],inputs)
 verify_review_output(**kw,receipt_dir=a['review_dir'])
 verify_import_output(**kw,receipt_dir=a['review_dir'],import_dir=a['import_dir'])
 result=build_apply_envelope(a['import_dir'],action='approve',batch_id=a['batch_id'],reviewed_item_namespace=a['reviewed_item_namespace'],publication_namespace=a['publication_namespace'],request_key=a['request_key'])
 verify_candidate_output(a['candidate_dir'],inputs)
 verify_review_output(**kw,receipt_dir=a['review_dir'])
 verify_import_output(**kw,receipt_dir=a['review_dir'],import_dir=a['import_dir'])
 print(json.dumps({'envelope':result.envelope,'sha256s':result.sha256s,'rpc_arguments':result.rpc_arguments},sort_keys=True,separators=(',',':')))
except BaseException:
 print('operator custody verification failed',file=sys.stderr);sys.exit(1)
`

async function runBridge(toolset,args){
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
INSERT INTO operator_import_context VALUES((${context})::jsonb,public.apply_operator_benefit_import_v1(${args}),${hashes.map(decodeSql).join(',')});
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

const CATALOG_SQL=`select json_build_object('migration',(select count(*) from supabase_migrations.schema_migrations where version='${IMPORT_MIGRATION}'),'tables',(select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname in ('benefit_operator_review_batches','benefit_operator_reviewed_items','benefit_operator_publications','benefit_operator_publication_sources','benefit_operator_publication_events','benefit_operator_apply_receipts') and c.relkind='r'),'rpc',(select json_build_object('args',pg_get_function_identity_arguments(p.oid),'owner',pg_get_userbyid(p.proowner),'language',l.lanname,'security_definer',p.prosecdef,'config',p.proconfig,'acl',p.proacl::text,'definition_sha256',encode(extensions.digest(convert_to(pg_get_functiondef(p.oid),'UTF8'),'sha256'),'hex')) from pg_proc p join pg_namespace n on n.oid=p.pronamespace join pg_language l on l.oid=p.prolang where n.nspname='public' and p.proname='apply_operator_benefit_import_v1'))::text;`

async function psql(toolset,identity,sql,{timeoutMs=180_000,label='local psql'}={}){return command(toolset.docker,['exec','-i',identity.containerId,'psql','-X','-Aqt','-v','ON_ERROR_STOP=1','-U','postgres','-d','postgres'],{input:Buffer.from(sql),timeoutMs,label,stdoutLimitBytes:2_097_152})}

async function verifyCatalog(toolset,identity){
  const migration=await readFile(path.join(REPO,'supabase','migrations','202611250001_operator_reviewed_benefits.sql'))
  if(createHash('sha256').update(migration).digest('hex')!==IMPORT_MIGRATION_SHA256)throw Error('catalog invalid')
  const result=await psql(toolset,identity,CATALOG_SQL,{label:'catalog preflight'}),catalog=parseSingleJson(result.stdout.trim())
  const rpc=catalog.rpc
  if(catalog.migration!==1||catalog.tables!==6||!rpc||rpc.args!=='p_request_key text, p_envelope text, p_import_batch_sha256 text, p_reviewed_items_sha256 text, p_operator_publications_sha256 text, p_operator_publication_sources_sha256 text'||rpc.owner!=='postgres'||rpc.language!=='plpgsql'||rpc.security_definer!==true||!Array.isArray(rpc.config)||rpc.config.length!==1||rpc.config[0]!=='search_path=""'||rpc.acl!=='{postgres=X/postgres,service_role=X/postgres}'||rpc.definition_sha256!=='fc72f51892a3832cdcf8d2f65440969b857a08bd5a533d19dc5f29661167d773')throw Error('catalog invalid')
  return rpc.definition_sha256
}

const SNAPSHOT_SQL=`select encode(extensions.digest(convert_to(jsonb_build_object('batches',(select coalesce(jsonb_agg(to_jsonb(x) order by batch_id),'[]') from public.benefit_operator_review_batches x),'items',(select coalesce(jsonb_agg(to_jsonb(x) order by reviewed_item_id),'[]') from public.benefit_operator_reviewed_items x),'publications',(select coalesce(jsonb_agg(to_jsonb(x) order by publication_id),'[]') from public.benefit_operator_publications x),'sources',(select coalesce(jsonb_agg(to_jsonb(x) order by publication_id,source_id),'[]') from public.benefit_operator_publication_sources x),'events',(select coalesce(jsonb_agg(to_jsonb(x) order by event_id),'[]') from public.benefit_operator_publication_events x),'receipts',(select coalesce(jsonb_agg(to_jsonb(x) order by request_key),'[]') from public.benefit_operator_apply_receipts x))::text,'UTF8'),'sha256'),'hex');`

export async function applyOperatorBenefitImport(args){
  rejectTargetAuthority()
  const inputRoots=await validateIndependentInputs([args['candidate-dir'],args['review-dir'],args['import-dir']])
  const allPaths=PATH_OPTIONS.map(key=>args[key])
  const tempRoot=await validateTrustedTempRoot(process.env.TMPDIR,{repo:REPO,protectedPaths:allPaths})
  const toolset=await tools(),first=await resolveLocalIdentity(toolset)
  const catalogHash=await verifyCatalog(toolset,first)
  const workspace=await mkdtemp(path.join(tempRoot,'operator-benefit-import-'));await chmod(workspace,0o700)
  try{
    const bridge=await runBridge(toolset,args)
    const inputRootsAfter=await validateIndependentInputs([args['candidate-dir'],args['review-dir'],args['import-dir']])
    if(JSON.stringify(inputRoots)!==JSON.stringify(inputRootsAfter))throw Error('independent input custody invalid')
    const beforeIdentity=await resolveLocalIdentity(toolset);if(!sameIdentity(first,beforeIdentity))throw Error('local identity changed')
    if(await verifyCatalog(toolset,beforeIdentity)!==catalogHash)throw Error('catalog changed')
    const baseline=(await psql(toolset,beforeIdentity,SNAPSHOT_SQL,{label:'baseline read'})).stdout.trim()
    let transaction
    try{transaction=await psql(toolset,beforeIdentity,buildApplySql({bridge,mode:args.mode}),{timeoutMs:180_000,label:'operator import transaction'})}
    catch(error){if(args.mode==='apply'&&error.stdout?.includes('OPERATOR_IMPORT_COMMITTING')){const uncertain=Error('operator import indeterminate');uncertain.code='indeterminate';throw uncertain}throw error}
    if(args.mode==='apply'&&!transaction.stdout.includes('OPERATOR_IMPORT_COMMITTED')){const uncertain=Error('operator import indeterminate');uncertain.code='indeterminate';throw uncertain}
    let afterIdentity
    try{afterIdentity=await resolveLocalIdentity(toolset)}catch(error){if(args.mode==='apply')throw committedUnverified();throw error}
    if(!sameIdentity(first,afterIdentity))throw args.mode==='apply'?committedUnverified():Error('local identity changed')
    let postCatalog,after
    try{postCatalog=await verifyCatalog(toolset,afterIdentity);after=(await psql(toolset,afterIdentity,SNAPSHOT_SQL,{label:'post transaction read'})).stdout.trim()}
    catch(error){if(args.mode==='apply')throw committedUnverified();throw error}
    if(postCatalog!==catalogHash)throw args.mode==='apply'?committedUnverified():Error('catalog changed')
    if(args.mode==='dry-run'&&after!==baseline)throw Error('dry-run persistent delta')
    if(args.mode==='apply'){
      try{const verification=await psql(toolset,afterIdentity,buildVerifySql(bridge),{label:'fresh persisted read-back'});if(!verification.stdout.includes('OPERATOR_IMPORT_VERIFIED'))throw Error('verify marker missing')}
      catch{throw committedUnverified()}
    }
    const resultLine=transaction.stdout.split(/\r?\n/).find(line=>line.startsWith('OPERATOR_IMPORT_RESULT='));if(!resultLine)throw args.mode==='apply'?committedUnverified():Error('result missing')
    let response
    try{response=parseSingleJson(Buffer.from(resultLine.slice('OPERATOR_IMPORT_RESULT='.length),'base64').toString('utf8'))}
    catch(error){if(args.mode==='apply')throw committedUnverified();throw error}
    return{mode:args.mode,status:response.status,requestKey:response.request_key,batchId:response.batch_id,requestSha256:response.request_sha256,reviewedItemCount:response.reviewed_item_count,publicationCount:response.publication_count,sourceCount:response.source_count,catalogSha256:catalogHash,containerId:first.containerId}
  }finally{await rm(workspace,{recursive:true,force:true})}
}

async function main(){
  try{
    const args=parseCliArguments(process.argv.slice(2)),result=await applyOperatorBenefitImport(args)
    console.log(`operator-benefit ${result.mode} ${result.status}: request=${result.requestKey} batch=${result.batchId} items=${result.reviewedItemCount} publications=${result.publicationCount} sources=${result.sourceCount} request_sha256=${result.requestSha256}`)
  }catch(error){
    if(error?.code==='indeterminate'){console.error('operator benefit import indeterminate; perform manual read-only reconciliation');process.exitCode=2}
    else if(error?.code==='committed-unverified'){console.error('operator benefit import committed-but-unverified; perform manual read-only reconciliation');process.exitCode=3}
    else{console.error(sanitizeFailure(error));process.exitCode=1}
  }
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await main()
