import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync,spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,readdirSync,chmodSync,symlinkSync,rmSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'

const repo=resolve(import.meta.dirname,'..')
const cli=join(repo,'scripts/data-atlas-source-review.mjs')
const sha=b=>createHash('sha256').update(b).digest('hex')
const scratch=()=>mkdtempSync(join(process.env.TMPDIR||tmpdir(),'atlas-review-'))
const source=(id='source-a',locator='https://data.example.go.kr/document')=>({sourceId:id,service:'company-employment',officialDatasetId:'official-1',provider:'Example Agency',canonicalDocumentUrl:locator,endpoints:[{url:'https://api.example.go.kr/v1/data',credentialEnv:'EXAMPLE_API_KEY',maxRequestsPerMinute:60,maxPageSize:100}],collection:{pagination:'page',closure:'total-count',retryableStatuses:[429,500,503]},license:{type:'official-terms',termsUrl:'https://data.example.go.kr/terms',attribution:'Example Agency',rawRetentionDays:30,correctionUrl:null},status:'research',reviewSeal:null})
function fixture(id='source-a'){
 const dir=scratch(),root=join(dir,'review-root');mkdirSync(join(root,'snapshots'),{recursive:true,mode:0o700});mkdirSync(join(root,'decisions'),{mode:0o700});chmodSync(root,0o700)
 const snapshot=join(root,'snapshots',`${id}.bin`);writeFileSync(snapshot,Buffer.from('official snapshot'),{mode:0o600})
 const request=join(repo,'data/data-atlas/source-reviews',`${id}.request.json`);mkdirSync(resolve(request,'..'),{recursive:true});rmSync(request,{force:true})
 const registry=join(dir,'sources.json');writeFileSync(registry,JSON.stringify({schemaVersion:'source-registry-v1',sources:[source(id)]},null,2)+'\n')
 const env={...process.env,DATA_ATLAS_REVIEW_ROOT:root,DATA_ATLAS_IMPLEMENTER_ACTOR:'implementer-a',DATA_ATLAS_REVIEW_RULE_VERSION:'rule-v1'}
 const initArgs=['init','--source',id,'--locator','https://data.example.go.kr/document','--snapshot',snapshot,'--request',`data/data-atlas/source-reviews/${id}.request.json`,'--observed-at','2026-01-01T00:00:00Z']
 return {dir,root,snapshot,request,registry,env,initArgs,id}
}
function run(args,env,cwd=repo){return spawnSync(process.execPath,[cli,...args],{cwd,env,encoding:'utf8',timeout:10000})}
function init(f){const r=run(f.initArgs,f.env,f.dir);assert.equal(r.status,0,r.stderr);return JSON.parse(readFileSync(f.request))}
function decision(f,over={}){const req=readFileSync(f.request);const base={schemaVersion:'source-review-decision-v1',sourceId:f.id,requestSha256:sha(req),snapshotSha256:sha(readFileSync(f.snapshot)),reviewerActor:'reviewer-b',decidedAt:'2026-01-02T00:00:00Z',reviewRuleVersion:'rule-v1',status:'approved',permissions:{storeRaw:true,quote:true,summarize:true,normalize:true,derive:false,redistribute:false},terms:{url:'https://data.example.go.kr/terms',observedAt:'2026-01-01T12:00:00Z',bodySha256:'a'.repeat(64)},attribution:'Example Agency',notes:null,...over};const p=join(f.root,'decisions',`${f.id}.json`);writeFileSync(p,JSON.stringify(base),{mode:0o600});return {p,bytes:readFileSync(p),value:base}}
function seal(f,d){return run(['seal','--request',`data/data-atlas/source-reviews/${f.id}.request.json`,'--decision',d.p,'--decision-sha256',sha(d.bytes),'--registry',f.registry],f.env,f.dir)}
function residue(f){return readdirSync(resolve(f.registry,'..')).filter(x=>x.includes('.lock')||x.includes('.tmp'))}

test('init writes the exact draft request and snapshot hash, independent of cwd',()=>{const f=fixture();try{const r=run(f.initArgs,f.env,f.dir);assert.equal(r.status,0,r.stderr);const q=JSON.parse(readFileSync(f.request));assert.deepEqual(q,{schemaVersion:'source-review-request-v1',sourceId:'source-a',locator:'https://data.example.go.kr/document',snapshotSha256:sha(readFileSync(f.snapshot)),observedAt:'2026-01-01T00:00:00Z',implementerActor:'implementer-a',reviewRuleVersion:'rule-v1',status:'draft'});assert.equal(residue(f).length,0)}finally{rmSync(f.request,{force:true});rmSync(f.dir,{recursive:true,force:true})}})

test('seal projects an independently pinned approved or blocked decision',()=>{for(const status of ['approved','blocked']){const f=fixture(`source-${status}`);try{init(f);const d=decision(f,{status});const r=seal(f,d);assert.equal(r.status,0,r.stderr);const entry=JSON.parse(readFileSync(f.registry)).sources[0];assert.equal(entry.status,status);assert.equal(entry.reviewSeal.decisionSha256,sha(d.bytes));assert.equal(entry.reviewSeal.requestSha256,sha(readFileSync(f.request)));assert.deepEqual(entry.reviewSeal.permissions,d.value.permissions);assert.deepEqual(entry.reviewSeal.terms,d.value.terms);assert.equal(residue(f).length,0)}finally{rmSync(f.request,{force:true});rmSync(f.dir,{recursive:true,force:true})}}})

test('init rejects invalid custody and content without creating a request',()=>{const cases=[
 ['wrong snapshot path',f=>f.initArgs[f.initArgs.indexOf('--snapshot')+1]=join(f.root,'snapshots','other.bin')],
 ['request traversal',f=>f.initArgs[f.initArgs.indexOf('--request')+1]='data/data-atlas/source-reviews/../bad.request.json'],
 ['bad actor',f=>f.env.DATA_ATLAS_IMPLEMENTER_ACTOR=' actor'],
 ['bad URL',f=>f.initArgs[f.initArgs.indexOf('--locator')+1]='https://user:secret@example.com/x'],
 ['snapshot symlink',f=>{rmSync(f.snapshot);writeFileSync(join(f.dir,'outside'),'x');symlinkSync(join(f.dir,'outside'),f.snapshot)}],
 ];for(const [name,mutate] of cases){const f=fixture(`init-${name.replaceAll(' ','-')}`);try{mutate(f);const r=run(f.initArgs,f.env,f.dir);assert.notEqual(r.status,0,name);assert.equal(requireExists(f.request),false,name)}finally{rmSync(f.request,{force:true});rmSync(f.dir,{recursive:true,force:true})}}})
function requireExists(p){try{readFileSync(p);return true}catch{return false}}

test('seal mutation matrix fails before changing registry and leaves no residue',()=>{const cases=[
 ['missing decision',(f,d)=>rmSync(d.p)],
 ['wrong pin',(f,d,args)=>args[args.indexOf('--decision-sha256')+1]='0'.repeat(64)],
 ['request digest',(f,d)=>{const v=JSON.parse(d.bytes);v.requestSha256='0'.repeat(64);writeFileSync(d.p,JSON.stringify(v));d.bytes=readFileSync(d.p)}],
 ['snapshot digest',(f,d)=>{const v=JSON.parse(d.bytes);v.snapshotSha256='0'.repeat(64);writeFileSync(d.p,JSON.stringify(v));d.bytes=readFileSync(d.p)}],
 ['changed snapshot',(f)=>writeFileSync(f.snapshot,'changed after init')],
 ['source mismatch',(f,d)=>{const v=JSON.parse(d.bytes);v.sourceId='other';writeFileSync(d.p,JSON.stringify(v));d.bytes=readFileSync(d.p)}],
 ['rule mismatch',(f,d)=>{const v=JSON.parse(d.bytes);v.reviewRuleVersion='other';writeFileSync(d.p,JSON.stringify(v));d.bytes=readFileSync(d.p)}],
 ['same actor',(f,d)=>{const v=JSON.parse(d.bytes);v.reviewerActor='implementer-a';writeFileSync(d.p,JSON.stringify(v));d.bytes=readFileSync(d.p)}],
 ['chronology reversal',(f,d)=>{const v=JSON.parse(d.bytes);v.decidedAt='2025-01-01T00:00:00Z';writeFileSync(d.p,JSON.stringify(v));d.bytes=readFileSync(d.p)}],
 ['extra key',(f,d)=>{const v=JSON.parse(d.bytes);v.extra=true;writeFileSync(d.p,JSON.stringify(v));d.bytes=readFileSync(d.p)}],
 ['decision symlink',(f,d)=>{const out=join(f.dir,'decision');writeFileSync(out,d.bytes);rmSync(d.p);symlinkSync(out,d.p)}],
 ['locator mismatch',(f,d)=>{const v=JSON.parse(readFileSync(f.registry));v.sources[0].canonicalDocumentUrl='https://other.example.com/x';writeFileSync(f.registry,JSON.stringify(v))}],
 ['missing source',(f)=>writeFileSync(f.registry,JSON.stringify({schemaVersion:'source-registry-v1',sources:[]}))],
 ['non research',(f)=>{const v=JSON.parse(readFileSync(f.registry));v.sources[0].status='blocked';v.sources[0].reviewSeal={};writeFileSync(f.registry,JSON.stringify(v))}],
 ['credential value',(f)=>{const v=JSON.parse(readFileSync(f.registry));v.sources[0].endpoints[0].credentialEnv='actual-secret-value';writeFileSync(f.registry,JSON.stringify(v))}],
 ['duplicate endpoints',(f)=>{const v=JSON.parse(readFileSync(f.registry));v.sources[0].endpoints.push(v.sources[0].endpoints[0]);writeFileSync(f.registry,JSON.stringify(v))}],
 ];for(const [name,mutate] of cases){const f=fixture(`mut-${name.replaceAll(' ','-')}`);try{init(f);const d=decision(f);let args=['seal','--request',`data/data-atlas/source-reviews/${f.id}.request.json`,'--decision',d.p,'--decision-sha256',sha(d.bytes),'--registry',f.registry];mutate(f,d,args);if(requireExists(d.p))args[args.indexOf('--decision-sha256')+1]=name==='wrong pin'?'0'.repeat(64):sha(readFileSync(d.p));const before=readFileSync(f.registry);const r=run(args,f.env,f.dir);assert.notEqual(r.status,0,name);assert.deepEqual(readFileSync(f.registry),before,name);assert.deepEqual(residue(f),[],name)}finally{rmSync(f.request,{force:true});rmSync(f.dir,{recursive:true,force:true})}}})
