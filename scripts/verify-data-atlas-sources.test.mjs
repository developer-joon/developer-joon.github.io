import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync,execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {chmodSync,copyFileSync,lstatSync,mkdtempSync,mkdirSync,readFileSync,readlinkSync,readdirSync,rmSync,symlinkSync,writeFileSync} from 'node:fs'
import {join,relative,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {pathToFileURL} from 'node:url'
import {validateDecision,validateRegistry} from './data-atlas-source-review.mjs'
const original=resolve(import.meta.dirname,'..'),REG='data/data-atlas/sources.json',sha=b=>createHash('sha256').update(b).digest('hex')
const source=(id,locator='https://data.example.go.kr/document')=>({sourceId:id,service:'company-employment',officialDatasetId:'official-1',provider:'Agency',canonicalDocumentUrl:locator,endpoints:[{url:'https://api.example.go.kr/v1',credentialEnv:null,maxRequestsPerMinute:60,maxPageSize:100}],collection:{pagination:'page',closure:'total-count',retryableStatuses:[429,500]},license:{type:'terms',termsUrl:'https://data.example.go.kr/terms',attribution:'Agency',rawRetentionDays:30,correctionUrl:null},status:'research',reviewSeal:null})
function setup(id='verify-a',sealed=true){const dir=mkdtempSync(join(process.env.TMPDIR||tmpdir(),'atlas-v-')),mini=join(dir,'mini'),root=join(dir,'authority');for(const p of [join(mini,'scripts'),join(mini,'data/data-atlas/source-reviews'),join(root,'snapshots'),join(root,'decisions'),join(dir,'elsewhere')])mkdirSync(p,{recursive:true,mode:0o700});for(const p of [root,join(root,'snapshots'),join(root,'decisions')])chmodSync(p,0o700);for(const n of ['data-atlas-source-review.mjs','verify-data-atlas-sources.mjs'])copyFileSync(join(original,'scripts',n),join(mini,'scripts',n));copyFileSync(join(original,'data/data-atlas/source-registry.schema.json'),join(mini,'data/data-atlas/source-registry.schema.json'));const registry=join(mini,REG),snapshot=join(root,'snapshots',`${id}.bin`),terms=join(root,'snapshots','terms.bin'),request=join(mini,`data/data-atlas/source-reviews/${id}.request.json`),decision=join(root,'decisions',`${id}.json`),review=join(mini,'scripts/data-atlas-source-review.mjs'),verifyCli=join(mini,'scripts/verify-data-atlas-sources.mjs'),env={...process.env,DATA_ATLAS_REVIEW_ROOT:root,DATA_ATLAS_REVIEW_ROOTS_JSON:'',DATA_ATLAS_IMPLEMENTER_ACTOR:'impl',DATA_ATLAS_REVIEW_RULE_VERSION:'r1'};writeFileSync(registry,JSON.stringify({schemaVersion:'source-registry-v1',sources:sealed?[source(id)]:[]},null,2)+'\n');writeFileSync(snapshot,'snapshot',{mode:0o600});writeFileSync(terms,'terms',{mode:0o600});chmodSync(snapshot,0o600);chmodSync(terms,0o600);writeFileSync(join(mini,'sentinel'),'repo');writeFileSync(join(root,'sentinel'),'external');if(sealed){let r=spawnSync(process.execPath,[review,'init','--source',id,'--locator','https://data.example.go.kr/document','--snapshot',snapshot,'--request',`data/data-atlas/source-reviews/${id}.request.json`,'--observed-at','2026-01-01T00:00:00Z'],{cwd:join(dir,'elsewhere'),env,encoding:'utf8'});assert.equal(r.status,0,r.stderr);const d={schemaVersion:'source-review-decision-v1',sourceId:id,requestSha256:sha(readFileSync(request)),snapshotSha256:sha(readFileSync(snapshot)),reviewerActor:'reviewer',decidedAt:'2026-01-02T00:00:00Z',reviewRuleVersion:'r1',status:'approved',permissions:{storeRaw:true,quote:true,summarize:true,normalize:true,derive:false,redistribute:false},terms:{url:'https://example.com/terms',observedAt:'2026-01-01T00:00:00Z',bodySha256:sha(readFileSync(terms))},attribution:'Agency',notes:null};writeFileSync(decision,JSON.stringify(d),{mode:0o600});chmodSync(decision,0o600);r=spawnSync(process.execPath,[review,'seal','--request',`data/data-atlas/source-reviews/${id}.request.json`,'--decision',decision,'--decision-sha256',sha(readFileSync(decision)),'--registry',REG],{cwd:dir,env,encoding:'utf8'});assert.equal(r.status,0,r.stderr)}return{dir,mini,root,registry,snapshot,terms,request,decision,verifyCli,env,id}}
const verify=(f,arg=REG)=>spawnSync(process.execPath,[f.verifyCli,arg],{cwd:join(f.dir,'elsewhere'),env:f.env,encoding:'utf8',timeout:15000})
function tree(root){const out=[];function walk(p){for(const n of readdirSync(p)){const q=join(p,n),s=lstatSync(q),r=relative(root,q);if(s.isDirectory()){out.push([r,'d',s.mode]);walk(q)}else if(s.isSymbolicLink())out.push([r,'l',s.mode,readlinkSync(q)]);else if(s.isFile())out.push([r,'f',s.mode,sha(readFileSync(q))]);else out.push([r,'o',s.mode])}}walk(root);return out}const trees=f=>[tree(f.mini),tree(f.root)]
function fail(r,f,name){assert.notEqual(r.status,0,name);assert.equal(r.stderr,'data-atlas-source-verifier: verification-failed\n');for(const x of [f.dir,f.root,'SENTINEL','secret-value'])assert.equal(r.stderr.includes(x),false,name)}
const canonical=value=>Buffer.from(JSON.stringify(value))
const authorityFiles=f=>[f.registry,f.decision,f.request,f.snapshot].map(p=>readFileSync(p))
function alternativeDecision(f){return {schemaVersion:'source-review-decision-v1',sourceId:f.id,requestSha256:sha(readFileSync(f.request)),snapshotSha256:sha(readFileSync(f.snapshot)),reviewerActor:'reviewer-alternative',decidedAt:'2026-01-02T00:00:00Z',reviewRuleVersion:'r1',status:'approved',permissions:{storeRaw:false,quote:false,summarize:true,normalize:false,derive:true,redistribute:true},terms:{url:'https://alternative.example.com/terms',observedAt:'2026-01-01T00:00:00Z',bodySha256:sha(readFileSync(f.terms))},attribution:'Alternative Agency Attribution',notes:'Alternative independent review'} }
function projectedSeal(f,decision,bytes){return {requestPath:`data/data-atlas/source-reviews/${f.id}.request.json`,requestSha256:decision.requestSha256,snapshotSha256:decision.snapshotSha256,decisionSha256:sha(bytes),reviewerActor:decision.reviewerActor,decidedAt:decision.decidedAt,reviewRuleVersion:decision.reviewRuleVersion,permissions:structuredClone(decision.permissions),terms:structuredClone(decision.terms),attribution:decision.attribution,notes:decision.notes}}
function verifyError(f){const script="import(process.argv[1]).then(({verify})=>{try{verify(process.argv[2])}catch(e){process.stdout.write(String(e.message));process.exitCode=1}})",r=spawnSync(process.execPath,['--input-type=module','--eval',script,pathToFileURL(f.verifyCli).href,REG],{cwd:join(f.dir,'elsewhere'),env:f.env,encoding:'utf8',timeout:15000});assert.equal(r.status,1,r.stderr);assert.equal(r.stderr,'');return r.stdout}
test('empty exact registry passes without root; aliases fail; verifier is read-only',()=>{const f=setup('empty',false);try{delete f.env.DATA_ATLAS_REVIEW_ROOT;const before=trees(f);assert.equal(verify(f).status,0);for(const a of [f.registry,'./'+REG,'data/data-atlas/../data-atlas/sources.json'])fail(verify(f,a),f,a);assert.deepEqual(trees(f),before)}finally{rmSync(f.dir,{recursive:true,force:true})}})
test('sealed verification is cwd independent and preserves complete mini and authority trees',()=>{const f=setup();try{const before=trees(f),r=verify(f);assert.equal(r.status,0,r.stderr);assert.deepEqual(trees(f),before)}finally{rmSync(f.dir,{recursive:true,force:true})}})
test('verifier complete authority mutation matrix fails closed without writes',()=>{const json=(p,fn)=>{const v=JSON.parse(readFileSync(p));fn(v);writeFileSync(p,JSON.stringify(v))},cases=[['missing root',f=>delete f.env.DATA_ATLAS_REVIEW_ROOT],['request changed',f=>writeFileSync(f.request,'{}')],['request deleted',f=>rmSync(f.request)],['request malformed',f=>writeFileSync(f.request,'{"SENTINEL":')],['request oversize',f=>writeFileSync(f.request,Buffer.alloc(32769))],['decision changed',f=>writeFileSync(f.decision,'{}')],['decision deleted',f=>rmSync(f.decision)],['decision malformed',f=>writeFileSync(f.decision,'{"SENTINEL":')],['decision oversize',f=>writeFileSync(f.decision,Buffer.alloc(65537))],['decision fifo',f=>{rmSync(f.decision);execFileSync('mkfifo',[f.decision])}],['snapshot changed',f=>writeFileSync(f.snapshot,'x')],['snapshot deleted',f=>rmSync(f.snapshot)],['snapshot oversize',f=>writeFileSync(f.snapshot,Buffer.alloc(16777217))],['snapshot fifo',f=>{rmSync(f.snapshot);execFileSync('mkfifo',[f.snapshot])}],['tracked rewrite',f=>json(f.registry,v=>v.sources[0].reviewSeal.permissions.redistribute=true)],['external rewrite',f=>json(f.decision,v=>v.attribution='rewrite')],['registry malformed',f=>writeFileSync(f.registry,'{"SENTINEL":')],['registry oversize',f=>writeFileSync(f.registry,Buffer.alloc(1048577))],['registry fifo',f=>{rmSync(f.registry);execFileSync('mkfifo',[f.registry])}],['request leaf symlink',f=>{const q=join(f.dir,'q');writeFileSync(q,'{}');rmSync(f.request);symlinkSync(q,f.request)}],['decision leaf symlink',f=>{const q=join(f.dir,'q');writeFileSync(q,'{}');rmSync(f.decision);symlinkSync(q,f.decision)}],['snapshot leaf symlink',f=>{const q=join(f.dir,'q');writeFileSync(q,'x');rmSync(f.snapshot);symlinkSync(q,f.snapshot)}],['registry leaf symlink',f=>{const q=join(f.dir,'q');writeFileSync(q,'{}');rmSync(f.registry);symlinkSync(q,f.registry)}],['reviews parent alias',f=>{const p=join(f.mini,'data/data-atlas/source-reviews'),q=join(f.mini,'reviews');rmSync(p,{recursive:true});mkdirSync(q);writeFileSync(join(q,`${f.id}.request.json`),'{}');symlinkSync(q,p)}],['decision parent alias',f=>{const p=join(f.root,'decisions'),q=join(f.root,'d');rmSync(p,{recursive:true});mkdirSync(q);writeFileSync(join(q,`${f.id}.json`),'{}');symlinkSync(q,p)}],['snapshot parent alias',f=>{const p=join(f.root,'snapshots'),q=join(f.root,'s');rmSync(p,{recursive:true});mkdirSync(q);writeFileSync(join(q,`${f.id}.bin`),'x');symlinkSync(q,p)}]];for(const [name,mutate] of cases){const f=setup(`v-${name.replaceAll(' ','-')}`);try{mutate(f);const before=trees(f),r=verify(f);fail(r,f,name);assert.deepEqual(trees(f),before,name)}finally{rmSync(f.dir,{recursive:true,force:true})}}})
test('tracked coherent authority rewrite is rejected against retained external decision bytes',()=>{const f=setup('tracked-coherent');try{const retainedDecision=readFileSync(f.decision),alternative=validateDecision(alternativeDecision(f)),alternativeBytes=canonical(alternative);assert.notEqual(sha(alternativeBytes),sha(retainedDecision));const registry=JSON.parse(readFileSync(f.registry));registry.sources[0].reviewSeal=projectedSeal(f,alternative,alternativeBytes);assert.deepEqual(registry.sources[0].reviewSeal,projectedSeal(f,alternative,alternativeBytes));validateRegistry(registry);writeFileSync(f.registry,canonical(registry));const before=authorityFiles(f);assert.equal(verifyError(f),'custody digest mismatch');assert.deepEqual(authorityFiles(f),before);assert.deepEqual(readFileSync(f.decision),retainedDecision)}finally{rmSync(f.dir,{recursive:true,force:true})}})
test('external coherent authority rewrite is rejected against fixed tracked registry pin',()=>{const f=setup('external-coherent');try{const registryBytes=readFileSync(f.registry),originalDecision=readFileSync(f.decision),alternative=validateDecision(alternativeDecision(f)),alternativeBytes=canonical(alternative);assert.notEqual(sha(alternativeBytes),sha(originalDecision));validateRegistry(JSON.parse(registryBytes));writeFileSync(f.decision,alternativeBytes);validateDecision(JSON.parse(readFileSync(f.decision)));const before=authorityFiles(f);assert.equal(verifyError(f),'custody digest mismatch');assert.deepEqual(authorityFiles(f),before);assert.deepEqual(readFileSync(f.registry),registryBytes)}finally{rmSync(f.dir,{recursive:true,force:true})}})
test('matching tracked and external rewrites define the current independent-authority boundary',()=>{const f=setup('joint-coherent');try{const alternative=validateDecision(alternativeDecision(f)),alternativeBytes=canonical(alternative),registry=JSON.parse(readFileSync(f.registry));registry.sources[0].reviewSeal=projectedSeal(f,alternative,alternativeBytes);validateRegistry(registry);writeFileSync(f.registry,canonical(registry));writeFileSync(f.decision,alternativeBytes);const before=authorityFiles(f);/* The registry decisionSha256 is the verifier pin. With no separate caller pin, compromise of both tracked and external authorities can pass; Task 6 requires resistance to either disjoint rewrite, not both together. */const r=verify(f);assert.equal(r.status,0,r.stderr);assert.deepEqual(authorityFiles(f),before)}finally{rmSync(f.dir,{recursive:true,force:true})}})
test('checked schema compiles with Zod and matches runtime for representable corpus',()=>{const schema=JSON.parse(readFileSync(join(original,'data/data-atlas/source-registry.schema.json'))),z=createRequire(join(original,'community-app/package.json'))('zod'),compiled=z.fromJSONSchema(schema);assert.equal(schema.$schema,'https://json-schema.org/draft/2020-12/schema');const close=o=>{if(o&&typeof o==='object'&&!Array.isArray(o)&&o.type==='object'&&Object.hasOwn(o,'additionalProperties'))assert.equal(o.additionalProperties,false);if(o&&typeof o==='object')for(const v of Object.values(o))close(v)};close(schema);assert.equal(schema.properties.sources.maxItems,64);assert.equal(schema.$defs.researchSource.properties.endpoints.maxItems,32);assert.equal(schema.$defs.sealedSource.properties.endpoints.maxItems,32);assert.equal(schema.$defs.sha256.pattern,'^[a-f0-9]{64}$');assert.equal(schema.$defs.source.oneOf.length,2);const valid={schemaVersion:'source-registry-v1',sources:[source('a')]},sealed=status=>{const s=source('a');s.status=status;s.reviewSeal={requestPath:'data/data-atlas/source-reviews/a.request.json',requestSha256:'a'.repeat(64),snapshotSha256:'b'.repeat(64),decisionSha256:'c'.repeat(64),reviewerActor:'reviewer',decidedAt:'2026-01-02T00:00:00Z',reviewRuleVersion:'r1',permissions:{storeRaw:true,quote:true,summarize:true,normalize:true,derive:false,redistribute:false},terms:{url:'https://example.com/terms',observedAt:'2026-01-01T00:00:00Z',bodySha256:'d'.repeat(64)},attribution:'Agency',notes:null};return{schemaVersion:'source-registry-v1',sources:[s]}},cases=[[{schemaVersion:'source-registry-v1',sources:[]},true],[valid,true],[sealed('approved'),true],[sealed('blocked'),true],[sealed('retired'),true],[{...valid,extra:true},false],[{schemaVersion:'bad',sources:[]},false],[{schemaVersion:'source-registry-v1',sources:Array.from({length:65},(_,i)=>source(`s${String(i).padStart(2,'0')}`))},false],[{schemaVersion:'source-registry-v1',sources:[{...source('a'),extra:true}]},false],[{schemaVersion:'source-registry-v1',sources:[{...source('a'),endpoints:[]}]},false],[{schemaVersion:'source-registry-v1',sources:[{...source('a'),endpoints:Array.from({length:32},(_,i)=>({...source('a').endpoints[0],url:`https://e${String(i).padStart(2,'0')}.example.com/x`}))}]},true],[{schemaVersion:'source-registry-v1',sources:[{...source('a'),endpoints:Array.from({length:33},(_,i)=>({...source('a').endpoints[0],url:`https://e${String(i).padStart(2,'0')}.example.com/x`}))}]},false],[{schemaVersion:'source-registry-v1',sources:[{...source('a'),canonicalDocumentUrl:'http://example.com'}]},false],[{schemaVersion:'source-registry-v1',sources:[{...source('a'),sourceId:' bad'}]},false],[{schemaVersion:'source-registry-v1',sources:[{...source('a'),collection:{...source('a').collection,pagination:'bad'}}]},false],[{schemaVersion:'source-registry-v1',sources:[{...source('a'),license:{...source('a').license,rawRetentionDays:3651}}]},false]];for(const [v,want] of cases){let runtime=true;try{validateRegistry(structuredClone(v))}catch{runtime=false}assert.equal(compiled.safeParse(v).success,want,`schema corpus ${JSON.stringify(v)}`);assert.equal(runtime,want,`runtime corpus ${JSON.stringify(v)}`)}for(const sources of [[source('b'),source('a')],[source('a'),source('a')]]){assert.throws(()=>validateRegistry({schemaVersion:'source-registry-v1',sources}));assert.equal(compiled.safeParse({schemaVersion:'source-registry-v1',sources}).success,sources[0].sourceId!==sources[1].sourceId)}})

test('runtime HTTPS URL grammar is identical to checked schema acceptance', async () => {
  const module = await import(`${pathToFileURL(join(original, 'scripts/data-atlas-source-review.mjs')).href}?urlParity=${Date.now()}`)
  const schema = JSON.parse(readFileSync(join(original, 'data/data-atlas/source-registry.schema.json')))
  assert.equal(schema.$defs.url.pattern, module.HTTPS_URL_PATTERN)
  assert.match(schema.$comment, /chronology.*runtime/i)

  const zod = createRequire(join(original, 'community-app/package.json'))('zod')
  const compiled = zod.fromJSONSchema(schema)
  const corpus = [
    ['https://valid.example.com/path', true],
    ['https://valid.example.com/한국어', true],
    ['https://under_score.example.com/path', false],
    ['https://localhost/path', false],
    ['https://127.0.0.1/path', false],
    ['https://[::1]/path', false],
    ['https://user:password@example.com/path', false],
    ['https://example.com./path', false],
    ['https://singlelabel/path', false],
  ]
  for (const [candidate, expected] of corpus) {
    const value = { schemaVersion: 'source-registry-v1', sources: [source('url-source', candidate)] }
    assert.equal(module.isHttpsUrl(candidate), expected, `runtime ${candidate}`)
    assert.equal(compiled.safeParse(value).success, expected, `schema ${candidate}`)
  }
})

test('tracked OpenDART approved source pins the bounded decision and requires external custody', () => {
  const registry = JSON.parse(readFileSync(join(original, REG)))
  const expected = {
    sourceId: 'opendart-employees',
    service: 'company-employment',
    officialDatasetId: 'opendart-empSttus',
    provider: '금융감독원 전자공시시스템 OpenDART',
    canonicalDocumentUrl: 'https://opendart.fss.or.kr/guide/detail.do?apiGrpCd=DS002&apiId=2019011',
    endpoints: [{
      url: 'https://opendart.fss.or.kr/api/empSttus.json',
      credentialEnv: 'OPENDART_API_KEY',
      maxRequestsPerMinute: 10,
      maxPageSize: 1000,
    }],
    collection: {
      pagination: 'none',
      closure: 'single-response',
      retryableStatuses: [429, 500, 502, 503, 504],
    },
    license: {
      type: 'OpenDART terms; bounded normalized redistribution approved',
      termsUrl: 'https://opendart.fss.or.kr/intro/terms.do',
      attribution: '금융감독원 전자공시시스템 OpenDART 직원 현황',
      rawRetentionDays: 30,
      correctionUrl: 'https://opendart.fss.or.kr/guide/detail.do?apiGrpCd=DS001&apiId=2019001',
    },
    status: 'approved',
    reviewSeal: {
      requestPath: 'data/data-atlas/source-reviews/opendart-employees.request.json',
      requestSha256: '1466f0e8b6d71c27dec6fe2f18a82308d5c2cd98e2a206002af46d771595d180',
      snapshotSha256: '6ea18c6f8687ce19009f720fd784bf74ec1ba8a4d1c9c9a4a9e76cac955582b3',
      decisionSha256: '5ca5f16204bf21dff65121578f9927d4f55ab36cc00efaac07effea1943e8d95',
      reviewerActor: 'conan-rights-reviewer',
      decidedAt: '2026-12-06T07:18:30+09:00',
      reviewRuleVersion: 'data-atlas-source-review-v1',
      permissions: { storeRaw: true, quote: false, summarize: true, normalize: true, derive: true, redistribute: true },
      terms: {
        url: 'https://opendart.fss.or.kr/intro/terms.do',
        observedAt: '2026-12-06T07:18:30+09:00',
        bodySha256: 'fa3929a8b3dd50b7e0a64774ed840235749dde32dcbcdb54ab121b3a4656fbe9',
      },
      attribution: '금융감독원 전자공시시스템 OpenDART 직원 현황',
      notes: 'BOUNDARY: Approval is limited to this product’s normalized/derived OpenDART employee metrics and records. It relies on the official service description permitting anyone to freely extract and use desired report materials and on the user’s attestation that public redistribution of normalized employee data presents no issue and that this intended use was declared in the accepted API application. Raw API responses may be retained only in restricted repository-external custody for no more than the registry’s 30 days. Do not publish or share the API key, full raw API-response downloads, or filing originals; quote permission is false because quotation is not needed. Public output must carry the stated attribution, preserve rcept_no and source-report links plus correction lineage, and disclose that submitters are responsible and FSS does not guarantee accuracy or completeness. jan_salary_am is per-employee average salary, not an individual salary or starting salary. Re-review if terms, declared intended use, output scope, or registry retention changes. This decision does not validate the credential.',
    },
  }
  assert.deepEqual(registry.sources.find(source => source.sourceId === 'opendart-employees'), expected)
  assert.doesNotThrow(() => validateRegistry(registry))
  const result = spawnSync(process.execPath, [join(original, 'scripts/verify-data-atlas-sources.mjs'), REG], {
    cwd: original,
    env: { ...process.env, DATA_ATLAS_REVIEW_ROOT: '', DATA_ATLAS_REVIEW_ROOTS_JSON: '' },
    encoding: 'utf8',
  })
  assert.equal(result.status, 1, result.stderr)
  assert.equal(result.stderr, 'data-atlas-source-verifier: verification-failed\n')
})
