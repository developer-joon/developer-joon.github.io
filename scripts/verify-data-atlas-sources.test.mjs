import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,chmodSync,readdirSync,statSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'

const repo=resolve(import.meta.dirname,'..'), reviewCli=join(repo,'scripts/data-atlas-source-review.mjs'), verifyCli=join(repo,'scripts/verify-data-atlas-sources.mjs')
const sha=b=>createHash('sha256').update(b).digest('hex')
const baseSource=id=>({sourceId:id,service:'company-employment',officialDatasetId:'official-1',provider:'Example Agency',canonicalDocumentUrl:'https://data.example.go.kr/document',endpoints:[{url:'https://api.example.go.kr/v1/data',credentialEnv:null,maxRequestsPerMinute:60,maxPageSize:100}],collection:{pagination:'page',closure:'total-count',retryableStatuses:[429,500]},license:{type:'official-terms',termsUrl:'https://data.example.go.kr/terms',attribution:'Example Agency',rawRetentionDays:30,correctionUrl:null},status:'research',reviewSeal:null})
function setup(id='verify-a') {const dir=mkdtempSync(join(process.env.TMPDIR||tmpdir(),'atlas-verify-')),root=join(dir,'root');mkdirSync(join(root,'snapshots'),{recursive:true,mode:0o700});mkdirSync(join(root,'decisions'),{mode:0o700});chmodSync(root,0o700);const snapshot=join(root,'snapshots',`${id}.bin`);writeFileSync(snapshot,'snapshot',{mode:0o600});const request=join(repo,'data/data-atlas/source-reviews',`${id}.request.json`);mkdirSync(resolve(request,'..'),{recursive:true});rmSync(request,{force:true});const registry=join(dir,'sources.json');writeFileSync(registry,JSON.stringify({schemaVersion:'source-registry-v1',sources:[baseSource(id)]},null,2)+'\n');const env={...process.env,DATA_ATLAS_REVIEW_ROOT:root,DATA_ATLAS_IMPLEMENTER_ACTOR:'impl',DATA_ATLAS_REVIEW_RULE_VERSION:'r1'};let r=spawnSync(process.execPath,[reviewCli,'init','--source',id,'--locator','https://data.example.go.kr/document','--snapshot',snapshot,'--request',`data/data-atlas/source-reviews/${id}.request.json`,'--observed-at','2026-01-01T00:00:00Z'],{cwd:dir,env,encoding:'utf8'});assert.equal(r.status,0,r.stderr);const rb=readFileSync(request),decision={schemaVersion:'source-review-decision-v1',sourceId:id,requestSha256:sha(rb),snapshotSha256:sha(readFileSync(snapshot)),reviewerActor:'reviewer',decidedAt:'2026-01-02T00:00:00Z',reviewRuleVersion:'r1',status:'approved',permissions:{storeRaw:true,quote:true,summarize:true,normalize:true,derive:false,redistribute:false},terms:{url:'https://data.example.go.kr/terms',observedAt:'2026-01-01T00:00:00Z',bodySha256:'b'.repeat(64)},attribution:'Agency',notes:null},dp=join(root,'decisions',`${id}.json`);writeFileSync(dp,JSON.stringify(decision),{mode:0o600});const db=readFileSync(dp);r=spawnSync(process.execPath,[reviewCli,'seal','--request',`data/data-atlas/source-reviews/${id}.request.json`,'--decision',dp,'--decision-sha256',sha(db),'--registry',registry],{cwd:dir,env,encoding:'utf8'});assert.equal(r.status,0,r.stderr);return{dir,root,snapshot,request,registry,decisionPath:dp,env}}
const verify=(registry,env,cwd=repo)=>spawnSync(process.execPath,[verifyCli,registry],{cwd,env,encoding:'utf8',timeout:10000})
function treeSnapshot(){const files=[];function walk(d){for(const n of readdirSync(d,{withFileTypes:true})){if(n.name==='.git'||(d.endsWith('/source-reviews')&&n.name!=='verify-tree.request.json'))continue;const p=join(d,n.name);if(n.isDirectory())walk(p);else {const s=statSync(p);files.push([p.slice(repo.length),s.mode,sha(readFileSync(p))])}}}walk(join(repo,'data/data-atlas'));walk(join(repo,'scripts'));return files}

test('verifies the empty tracked registry without external authority',()=>{const r=verify('data/data-atlas/sources.json',{...process.env,DATA_ATLAS_REVIEW_ROOT:''},join(repo,'community-app'));assert.equal(r.status,0,r.stderr)})

test('verifies sealed registry only against retained external decision and snapshot, independent of cwd',()=>{const f=setup();try{const r=verify(f.registry,f.env,f.dir);assert.equal(r.status,0,r.stderr)}finally{rmSync(f.request,{force:true});rmSync(f.dir,{recursive:true,force:true})}})

test('verification is read-only across the relevant repository tree',()=>{const f=setup('verify-tree');try{const before=treeSnapshot(),r=verify(f.registry,f.env,f.dir);assert.equal(r.status,0,r.stderr);assert.deepEqual(treeSnapshot(),before)}finally{rmSync(f.request,{force:true});rmSync(f.dir,{recursive:true,force:true})}})

test('sealed verification fails closed for missing or changed external authority',()=>{const cases=[
 ['missing root',f=>delete f.env.DATA_ATLAS_REVIEW_ROOT],
 ['changed decision',f=>writeFileSync(f.decisionPath,'{}')],
 ['deleted decision',f=>rmSync(f.decisionPath)],
 ['changed snapshot',f=>writeFileSync(f.snapshot,'changed')],
 ['deleted snapshot',f=>rmSync(f.snapshot)],
 ['tracked rewrite',f=>{const v=JSON.parse(readFileSync(f.registry));v.sources[0].reviewSeal.permissions.redistribute=true;writeFileSync(f.registry,JSON.stringify(v))}],
 ];for(const [name,mutate] of cases){const f=setup(`verify-${name.replaceAll(' ','-')}`);try{mutate(f);const before=readFileSync(f.registry),r=verify(f.registry,f.env,f.dir);assert.notEqual(r.status,0,name);assert.deepEqual(readFileSync(f.registry),before,name)}finally{rmSync(f.request,{force:true});rmSync(f.dir,{recursive:true,force:true})}}})

test('strict registry validation rejects unknown, unsorted, duplicate, and unsafe fields',()=>{const dir=mkdtempSync(join(process.env.TMPDIR||tmpdir(),'atlas-invalid-'));try{const cases=[
 {schemaVersion:'source-registry-v1',sources:[],extra:true},
 {schemaVersion:'source-registry-v1',sources:[baseSource('b'),baseSource('a')]},
 {schemaVersion:'source-registry-v1',sources:[baseSource('a'),baseSource('a')]},
 {schemaVersion:'source-registry-v1',sources:[{...baseSource('a'),canonicalDocumentUrl:'https://u:p@example.com/x'}]},
 {schemaVersion:'source-registry-v1',sources:[{...baseSource('a'),endpoints:[{...baseSource('a').endpoints[0],credentialEnv:'secret-value'}]}]},
 ];for(let i=0;i<cases.length;i++){const p=join(dir,`${i}.json`);writeFileSync(p,JSON.stringify(cases[i]));assert.notEqual(verify(p,process.env,dir).status,0,`case ${i}`)}}finally{rmSync(dir,{recursive:true,force:true})}})

test('registry JSON schema parses and recursively closes object shapes',()=>{const schema=JSON.parse(readFileSync(join(repo,'data/data-atlas/source-registry.schema.json')));assert.equal(schema.$schema,'https://json-schema.org/draft/2020-12/schema');assert.equal(schema.additionalProperties,false);const source=schema.$defs.source;assert.equal(source.additionalProperties,false);assert.equal(schema.$defs.seal.additionalProperties,false);assert.equal(source.properties.endpoints.items.additionalProperties,false)})
