#!/usr/bin/python3
"""Fixed, fail-closed controller for the priority evidence authority v3 DAG."""
from __future__ import annotations
import argparse, datetime, hashlib, json, os, re, stat, sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from bounded_process_runner import BoundedProcessError, run_bounded_process

REPO=Path(__file__).resolve().parent.parent
PYTHON='/usr/bin/python3'
SHA=re.compile(r'^[0-9a-f]{64}$'); SHARDS=tuple(f'{i:02d}' for i in range(10))
ROLES={'observer':'priority-v3-observer','adjudicator':'priority-v3-adjudicator','producer':'priority-v3-candidate-producer','reviewer':'priority-v3-candidate-reviewer'}
ENV_NAMES=('PRIORITY_V3_WORKSPACE','OPERATOR_PRIORITY_HANDOFF_ROOT','OPERATOR_PRIORITY_NODE_BIN','OPERATOR_PRIORITY_NODE_SHA256','AUTHORITY_V5_ROOT','AUTHORITY_V5_MANIFEST_SHA256','AUTHORITY_V5_ASSIGNMENT_SHA256','AGGREGATE_V2_ROOT','AGGREGATE_V2_MANIFEST_SHA256','AGGREGATE_V2_CANONICAL_DECISIONS_SHA256','RETENTION_POLICY_ROOT','RETENTION_POLICY_MANIFEST_SHA256','LOCAL_SUPABASE_ENV_PATH',*(x for i in range(10) for x in (f'REVIEWER_V2_{i:02d}_ROOT',f'REVIEWER_V2_{i:02d}_MANIFEST_SHA256')))

class Rejected(ValueError): pass
def require(value):
    if not value: raise Rejected('rejected')
def digest(data): return hashlib.sha256(data).hexdigest()
def canonical(value): return (json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=True)+'\n').encode()
def inside(child,parent):
    try:return os.path.commonpath((str(child),str(parent)))==str(parent)
    except ValueError:return False

def private_dir(value,*,external=True):
    p=Path(value); require(p.is_absolute() and str(p)==os.path.realpath(p)); s=os.lstat(p)
    require(stat.S_ISDIR(s.st_mode) and not stat.S_ISLNK(s.st_mode) and s.st_uid==os.getuid() and stat.S_IMODE(s.st_mode)==0o700)
    if external: require(not inside(p,REPO) and not inside(REPO,p))
    return p

def private_file(value,max_bytes=16*1024*1024):
    p=Path(value); require(p.is_absolute() and str(p)==os.path.realpath(p)); fd=os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    try:
        before=os.fstat(fd); require(stat.S_ISREG(before.st_mode) and before.st_uid==os.getuid() and stat.S_IMODE(before.st_mode)==0o600 and before.st_nlink==1 and before.st_size<=max_bytes)
        data=b''
        while len(data)<=max_bytes:
            chunk=os.read(fd,min(65536,max_bytes+1-len(data)))
            if not chunk:break
            data+=chunk
        after=os.fstat(fd); path=os.lstat(p)
        require(len(data)<=max_bytes and (before.st_dev,before.st_ino,before.st_size,before.st_mtime_ns,before.st_ctime_ns)==(after.st_dev,after.st_ino,after.st_size,after.st_mtime_ns,after.st_ctime_ns)==(path.st_dev,path.st_ino,path.st_size,path.st_mtime_ns,path.st_ctime_ns))
        return data
    finally: os.close(fd)

def validated_node(env):
    raw=env.get('OPERATOR_PRIORITY_NODE_BIN','');pin=env.get('OPERATOR_PRIORITY_NODE_SHA256','')
    require(type(raw) is str and Path(raw).is_absolute() and SHA.fullmatch(pin or '') and raw==os.path.realpath(raw))
    p=Path(raw);require(not inside(p,REPO) and not inside(REPO,p));before=os.lstat(p)
    require(stat.S_ISREG(before.st_mode) and not stat.S_ISLNK(before.st_mode) and before.st_nlink==1 and before.st_uid in (0,os.getuid()) and stat.S_IMODE(before.st_mode)&0o111 and not stat.S_IMODE(before.st_mode)&0o022)
    fd=os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    try:
        opened=os.fstat(fd);require((before.st_dev,before.st_ino,before.st_size,before.st_ctime_ns)==(opened.st_dev,opened.st_ino,opened.st_size,opened.st_ctime_ns))
        h=hashlib.sha256()
        while chunk:=os.read(fd,65536):h.update(chunk)
        after=os.fstat(fd);require((opened.st_dev,opened.st_ino,opened.st_size,opened.st_ctime_ns)==(after.st_dev,after.st_ino,after.st_size,after.st_ctime_ns) and h.hexdigest()==pin)
    finally:os.close(fd)
    require(os.access(p,os.X_OK));return str(p)

def validate_inputs_descriptor(value,*,repo=REPO,handoff=None):
    require(type(value) is dict and set(value)=={'schema','retained','public_leads','company_index','source_registry','priority_selection','priority_registry','authority_shards'})
    require(value['schema']=='operator-benefit-priority-candidate-inputs/v1')
    require(type(value['retained']) is dict and set(value['retained'])=={'root','manifest','batch_id','manifest_sha256'})
    for key in ('public_leads','company_index','source_registry','priority_registry'): require(type(value[key]) is dict and set(value[key])=={'path','sha256'})
    require(type(value['priority_selection']) is dict and set(value['priority_selection'])=={'root','sha256'})
    shards=value['authority_shards']; require(type(shards) is list and len(shards)==10)
    require([x.get('shard_id') for x in shards]==list(SHARDS))
    paths=[value['retained']['root'],value['retained']['manifest'],value['public_leads']['path'],value['company_index']['path'],value['source_registry']['path'],value['priority_selection']['root'],value['priority_registry']['path']]
    pins=[value['retained']['manifest_sha256'],value['public_leads']['sha256'],value['company_index']['sha256'],value['source_registry']['sha256'],value['priority_selection']['sha256'],value['priority_registry']['sha256']]
    for i,row in enumerate(shards):
        require(type(row) is dict and set(row)=={'shard_id','package_root','package_sha256','authority_row_ledger_sha256'} and row['shard_id']==SHARDS[i]);paths.append(row['package_root']);pins.extend((row['package_sha256'],row['authority_row_ledger_sha256']))
    require(all(type(pin) is str and SHA.fullmatch(pin) for pin in pins))
    for raw in paths:
        require(type(raw) is str and os.path.isabs(raw) and os.path.normpath(raw)==raw)
        p=Path(raw); require(not inside(p,Path(repo)) and not inside(Path(repo),p))
        if handoff is not None: require(not inside(p,Path(handoff)) and not inside(Path(handoff),p))
    return value

class Parser(argparse.ArgumentParser):
    def error(self,message): self.exit(2,'priority-workflow:arguments\n')
def parser():
    p=Parser(allow_abbrev=False); sub=p.add_subparsers(dest='command',required=True)
    for name in ('preflight','select','aggregate','candidate-input-init','candidate-review-init','import','local-dry-run','local-apply','reconcile','verify-handoff'): sub.add_parser(name,allow_abbrev=False)
    for name in ('acquire','adjudication-init'):
        s=sub.add_parser(name,allow_abbrev=False);s.add_argument('--shard',required=True,choices=SHARDS)
    s=sub.add_parser('adjudication-seal',allow_abbrev=False);s.add_argument('--shard',required=True,choices=SHARDS);s.add_argument('--decision-sha256',required=True,type=lower_sha)
    s=sub.add_parser('candidate-input-seal',allow_abbrev=False);s.add_argument('--input-sha256',required=True,type=lower_sha)
    s=sub.add_parser('candidate-review-seal',allow_abbrev=False);s.add_argument('--decision-sha256',required=True,type=lower_sha)
    return p
def lower_sha(value):
    if not SHA.fullmatch(value): raise argparse.ArgumentTypeError('digest')
    return value

def selector_args(env):
    args=['--authority-root',env['AUTHORITY_V5_ROOT'],'--authority-manifest-sha256',env['AUTHORITY_V5_MANIFEST_SHA256'],'--assignment-sha256',env['AUTHORITY_V5_ASSIGNMENT_SHA256'],'--aggregate-root',env['AGGREGATE_V2_ROOT'],'--aggregate-manifest-sha256',env['AGGREGATE_V2_MANIFEST_SHA256'],'--canonical-decisions-sha256',env['AGGREGATE_V2_CANONICAL_DECISIONS_SHA256']]
    for i in range(10): args += [f'--reviewer-{i:02d}-root',env[f'REVIEWER_V2_{i:02d}_ROOT'],f'--reviewer-{i:02d}-manifest-sha256',env[f'REVIEWER_V2_{i:02d}_MANIFEST_SHA256']]
    return args

def child(argv,env):
    clean={'PATH':'/usr/bin:/bin','HOME':'/nonexistent','TMPDIR':env['PRIORITY_V3_WORKSPACE'],'LANG':'C.UTF-8','LC_ALL':'C.UTF-8','PRIORITY_V3_WORKSPACE':env['PRIORITY_V3_WORKSPACE'],'OPERATOR_PRIORITY_ADJUDICATION_ROOT':env['OPERATOR_PRIORITY_HANDOFF_ROOT'],'RETENTION_POLICY_ROOT':env.get('RETENTION_POLICY_ROOT',''),'RETENTION_POLICY_MANIFEST_SHA256':env.get('RETENTION_POLICY_MANIFEST_SHA256','')}
    return run_bounded_process(argv,cwd=str(REPO),env=clean,timeout=300,stdout_limit=1024*1024,stderr_limit=1024*1024,combined_limit=2*1024*1024)

def json_result(data):
    require(data.endswith(b'\n') and len(data)<=1024*1024); value=json.loads(data);require(type(value) is dict);return value
def exact_file_pin(path): return digest(private_file(path))
def package_tree_pin(root):
    root=private_dir(root,external=False);records=[]
    for current,dirs,files in os.walk(root,followlinks=False):
        dirs.sort();files.sort()
        for name in files:
            p=Path(current)/name;records.append((str(p.relative_to(root)).encode(),hashlib.sha256(private_file(p)).digest()))
    h=hashlib.sha256(b'operator-benefit-evidence-authority-v3-package\0')
    for name,pin in sorted(records):h.update(name+b'\0'+pin+b'\n')
    return h.hexdigest()

def verify_descriptor_targets(d):
    private_dir(d['retained']['root']); require(exact_file_pin(d['retained']['manifest'])==d['retained']['manifest_sha256'])
    for key in ('public_leads','company_index','source_registry','priority_registry'):
        require(exact_file_pin(d[key]['path'])==d[key]['sha256'])
    selection=private_dir(d['priority_selection']['root'])/'priority-selection.jsonl'
    require(exact_file_pin(selection)==d['priority_selection']['sha256'])
    for row in d['authority_shards']:
        root=private_dir(row['package_root'])
        require(package_tree_pin(root)==row['package_sha256'])
        require(exact_file_pin(root/'authority-row-ledger.jsonl')==row['authority_row_ledger_sha256'])
    return d
def load_descriptor(handoff):
    raw=private_file(handoff/'inputs.json'); require(canonical(json.loads(raw))==raw); require(digest(raw)==private_file(handoff/'pins/inputs.sha256',128).decode().strip());return verify_descriptor_targets(validate_inputs_descriptor(json.loads(raw),handoff=handoff))
def v3_args(d,handoff):
    args=['--retained-root',d['retained']['root'],'--retained-manifest',d['retained']['manifest'],'--retained-batch-id',d['retained']['batch_id'],'--public-leads',d['public_leads']['path'],'--company-index',d['company_index']['path'],'--source-registry',d['source_registry']['path'],'--retained-manifest-sha256',d['retained']['manifest_sha256'],'--public-leads-sha256',d['public_leads']['sha256'],'--company-index-sha256',d['company_index']['sha256'],'--source-registry-sha256',d['source_registry']['sha256'],'--priority-v3-selection-root',d['priority_selection']['root'],'--priority-v3-selection-sha256',d['priority_selection']['sha256'],'--priority-v3-registry',d['priority_registry']['path'],'--priority-v3-registry-sha256',d['priority_registry']['sha256'],'--priority-v3-paraphrases',str(handoff/'candidate/paraphrases.jsonl'),'--priority-v3-paraphrases-sha256',private_file(handoff/'pins/paraphrases.sha256',128).decode().strip()]
    for row in d['authority_shards']:args += ['--priority-v3-shard',row['shard_id'],row['package_root'],row['package_sha256'],row['authority_row_ledger_sha256']]
    return args

def v3_candidate_inputs(d,handoff,*,require_paraphrases=True):
    from scripts.operator_benefits.candidates import CandidateInputs, PriorityV3CandidateInputs
    from scripts.operator_benefits.custody import CustodyPins, V3AuthorityInputs, V3ShardInputs
    pins=CustodyPins(d['retained']['manifest_sha256'],d['public_leads']['sha256'],d['company_index']['sha256'],d['source_registry']['sha256'])
    base=CandidateInputs(d['retained']['root'],d['retained']['manifest'],d['retained']['batch_id'],d['public_leads']['path'],d['company_index']['path'],d['source_registry']['path'],pins)
    shards=tuple(V3ShardInputs(row['shard_id'],row['package_root'],row['package_sha256'],row['authority_row_ledger_sha256']) for row in d['authority_shards'])
    authority=V3AuthorityInputs(d['priority_selection']['root'],d['priority_selection']['sha256'],d['priority_registry']['path'],d['priority_registry']['sha256'],shards)
    paraphrase_pin=private_file(handoff/'pins/paraphrases.sha256',128).decode().strip() if require_paraphrases else '0'*64
    return PriorityV3CandidateInputs(base,authority,handoff/'candidate/paraphrases.jsonl',paraphrase_pin)

def candidate_input_template(d,handoff):
    from scripts.operator_benefits import evidence_v3_schema as v3
    from scripts.operator_benefits.candidates import _load_candidate_inputs
    inputs=v3_candidate_inputs(d,handoff,require_paraphrases=False)
    observations=_load_candidate_inputs(inputs.candidate_inputs).observations
    by_binding={'binding-'+v3.digest(b'operator-benefit-source-binding-v1\0'+row.company_id.encode()+b'\0'+row.source_url.encode()):row for row in observations}
    registry=v3.parse_canonical_jsonl(private_file(d['priority_registry']['path']))
    require(registry and [row['binding_id'] for row in registry]==sorted({row['binding_id'] for row in registry}))
    rows=[]
    for item in registry:
        observation=by_binding.get(item['binding_id'])
        if observation is None: raise Rejected('rejected')
        rows.append({'record_id':observation.record_id,'public_paraphrase':''})
    require(len(rows)==len(registry) and len({row['record_id'] for row in rows})==len(rows))
    return rows

def candidate_review_template(d,workspace,handoff):
    from scripts.operator_benefits.candidates import verify_priority_v3_candidate_output
    from scripts.operator_benefits.review import _v3_template
    inputs=v3_candidate_inputs(d,handoff)
    verified=verify_priority_v3_candidate_output(Path(workspace)/'candidate',inputs)
    rows=_v3_template(Path(workspace)/'candidate',inputs,verified)
    require(rows and len({row['candidate_id'] for row in rows})==len(rows))
    return rows

def write_exclusive(path,data):
    require(not os.path.lexists(path));fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
    try:os.write(fd,data);os.fsync(fd)
    finally:os.close(fd)
def init_template(path,rows): write_exclusive(path,b''.join(canonical(x) for x in rows))
def write_pin(path,pin): require(SHA.fullmatch(pin));write_exclusive(path,(pin+'\n').encode('ascii'))

def local_settings(path):
    raw=private_file(path,4096); require(canonical(json.loads(raw))==raw); value=json.loads(raw)
    require(type(value) is dict and set(value)=={'request_key','batch_id','reviewed_item_namespace','publication_namespace'})
    require(re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._:-]{0,199}',value['request_key']))
    require(re.fullmatch(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}',value['batch_id']))
    for key in ('reviewed_item_namespace','publication_namespace'):require(re.fullmatch(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}',value[key]))
    return value

def local_importer_argv(command,d,workspace,handoff,settings,node):
    workspace=Path(workspace);handoff=Path(handoff)
    mode={'local-dry-run':'--dry-run','local-apply':'--apply','reconcile':'--reconcile'}[command]
    reviewed_at=json.loads(private_file(workspace/'review/reviewer-receipt.json'))['reviewed_at']
    decisions_sha=private_file(handoff/'pins/review-decisions.sha256',128).decode().strip()
    inputs_sha=private_file(handoff/'pins/inputs.sha256',128).decode().strip()
    paraphrases_sha=private_file(handoff/'pins/paraphrases.sha256',128).decode().strip()
    for pin in (decisions_sha,inputs_sha,paraphrases_sha):require(SHA.fullmatch(pin))
    return [node,str(REPO/'scripts/apply-operator-benefit-import.mjs'),
        '--candidate-dir',str(workspace/'candidate'),'--review-dir',str(workspace/'review'),'--import-dir',str(workspace/'import'),
        '--retained-root',d['retained']['root'],'--retained-manifest',d['retained']['manifest'],'--retained-batch-id',d['retained']['batch_id'],
        '--public-leads',d['public_leads']['path'],'--company-index',d['company_index']['path'],'--source-registry',d['source_registry']['path'],
        '--retained-manifest-sha256',d['retained']['manifest_sha256'],'--public-leads-sha256',d['public_leads']['sha256'],
        '--company-index-sha256',d['company_index']['sha256'],'--source-registry-sha256',d['source_registry']['sha256'],
        '--decisions',str(handoff/'candidate/review-decisions.jsonl'),'--decisions-sha256',decisions_sha,
        '--producer-id',ROLES['producer'],'--reviewer-id',ROLES['reviewer'],'--reviewed-at',reviewed_at,
        '--request-key',settings['request_key'],'--batch-id',settings['batch_id'],'--reviewed-item-namespace',settings['reviewed_item_namespace'],'--publication-namespace',settings['publication_namespace'],
        '--inputs-json',str(handoff/'inputs.json'),'--inputs-sha256',inputs_sha,
        '--paraphrases',str(handoff/'candidate/paraphrases.jsonl'),'--paraphrases-sha256',paraphrases_sha,mode]

def verify_candidate_review_import(d,workspace,handoff,env):
    reviewed_at=json.loads(private_file(workspace/'review/reviewer-receipt.json'))['reviewed_at']
    args=['--candidate-dir',str(workspace/'candidate'),*v3_args(d,handoff),'--decisions',str(handoff/'candidate/review-decisions.jsonl'),'--decisions-sha256',private_file(handoff/'pins/review-decisions.sha256',128).decode().strip(),'--producer-id',ROLES['producer'],'--reviewer-id',ROLES['reviewer'],'--reviewed-at',reviewed_at]
    child([PYTHON,'-I','-B','-s',str(REPO/'scripts/review-operator-benefit-candidates.py'),*args,'--receipt-dir',str(workspace/'review'),'--verify'],env)
    child([PYTHON,'-I','-B','-s',str(REPO/'scripts/build-operator-benefit-import.py'),*args,'--receipt-dir',str(workspace/'review'),'--import-dir',str(workspace/'import'),'--verify'],env)

def validate_local_result(stage,data):
    keys={'protocol','mode','status','request_id','batch_id','request_sha256','candidate_inventory_sha256','reviewer_receipt_sha256','import_batch_sha256','priority_selection_sha256','priority_registry_sha256','company_count','reviewed_item_count','publication_count','source_count','catalog_sha256','db_revisions','full_readback','rollback_verified'}
    result=json.loads(data);require(type(result) is dict and set(result)==keys)
    require(result['protocol']=='operator-import-result/v2' and result['mode']=={'local-dry-run':'dry-run','local-apply':'apply','reconcile':'reconcile'}[stage])
    expected_status='replayed' if stage=='reconcile' else 'applied'
    require(result['status']==expected_status and result['full_readback'] is True and result['rollback_verified'] is (stage=='local-dry-run'))
    require(type(result['request_id']) is str and result['request_id'])
    request_sha=result.get('request_sha256');catalog_sha=result.get('catalog_sha256')
    require(isinstance(request_sha,str) and SHA.fullmatch(request_sha))
    require(isinstance(catalog_sha,str) and SHA.fullmatch(catalog_sha))
    for key in ('candidate_inventory_sha256','reviewer_receipt_sha256','import_batch_sha256','priority_selection_sha256','priority_registry_sha256'):require(type(result[key]) is str and SHA.fullmatch(result[key]))
    for key in ('company_count','reviewed_item_count','publication_count','source_count'):
        value=result.get(key);require(isinstance(value,int) and not isinstance(value,bool) and value>=0)
    revisions=result['db_revisions'];require(type(revisions) is list and len(revisions)==result['publication_count'])
    for row in revisions:require(type(row) is dict and set(row)=={'candidate_id','publication_id','revision'} and type(row['candidate_id']) is str and row['candidate_id'] and type(row['publication_id']) is str and re.fullmatch(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}',row['publication_id']) and type(row['revision']) is int and row['revision']>0)
    return result

def validate_local_chain(results):
    require(type(results) is list and len(results)==3)
    expected=('dry-run','apply','reconcile');require(tuple(row['mode'] for row in results)==expected)
    fixed=('request_id','batch_id','request_sha256','candidate_inventory_sha256','reviewer_receipt_sha256','import_batch_sha256','priority_selection_sha256','priority_registry_sha256','company_count','reviewed_item_count','publication_count','source_count','catalog_sha256','db_revisions')
    require(all(all(row[key]==results[0][key] for key in fixed) for row in results[1:]))
    return True

def publish_local_result(workspace,stage,data):
    result=validate_local_result(stage,data)
    root=Path(workspace)/stage;require(not os.path.lexists(root));os.mkdir(root,0o700);write_exclusive(root/'result.json',canonical(result))

def main(argv=None):
    a=parser().parse_args(argv);env={k:os.environ[k] for k in ENV_NAMES if k in os.environ}
    workspace=private_dir(env.get('PRIORITY_V3_WORKSPACE',''));handoff=private_dir(env.get('OPERATOR_PRIORITY_HANDOFF_ROOT',''));require(not inside(workspace,handoff) and not inside(handoff,workspace))
    for name in ('candidate','pins',*(f'shard-{x}' for x in SHARDS)): private_dir(handoff/name,external=True)
    cmd=a.command; select=[PYTHON,'-I','-B','-s',str(REPO/'scripts/select-operator-benefit-evidence-v3.py')]
    if cmd=='preflight': child(select+['inspect']+selector_args(env),env)
    elif cmd=='select':
        child(select+['build']+selector_args(env)+['--output-parent',str(workspace),'--output-leaf','selection'],env); pin=exact_file_pin(workspace/'selection/priority-selection.jsonl');manifest=exact_file_pin(workspace/'selection/manifest.json');child(select+['verify']+selector_args(env)+['--selection-root',str(workspace/'selection'),'--selection-manifest-sha256',manifest],env)
    elif cmd=='acquire':
        pin=exact_file_pin(workspace/'selection/priority-selection.jsonl');script=[PYTHON,'-I','-B','-s',str(REPO/'scripts/acquire-operator-benefit-evidence-v3.py')];base=['--selection-root',str(workspace/'selection'),'--selection-sha256',pin,'--shard-id',a.shard,'--observer-id',ROLES['observer'],'--retention-policy-root',env['RETENTION_POLICY_ROOT'],'--retention-policy-sha256',env['RETENTION_POLICY_MANIFEST_SHA256']];child(script+['acquire-shard']+base+['--output-parent',str(workspace/'acquisition'),'--output-leaf',a.shard,'--checked-at',datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')],env);child(script+['verify-shard']+base+['--shard-root',str(workspace/'acquisition'/a.shard)],env)
    elif cmd in ('adjudication-init','adjudication-seal'):
        script=[PYTHON,'-I','-B','-s',str(REPO/'scripts/adjudicate-operator-benefit-evidence-v3.py')]
        if cmd.endswith('init'):child(script+['init','--shard',a.shard],env)
        else:
            child(script+['seal','--shard',a.shard,'--decision-sha256',a.decision_sha256],env);pin=package_tree_pin(workspace/'authority'/a.shard);child(script+['verify','--shard',a.shard,'--decision-sha256',a.decision_sha256,'--evidence-authority-package-sha256',pin],env)
    elif cmd=='aggregate':
        selection=exact_file_pin(workspace/'selection/priority-selection.jsonl');pairs=[]
        for shard in SHARDS:pairs+=['--shard-package-pin',shard,package_tree_pin(workspace/'authority'/shard)]
        script=[PYTHON,'-I','-B','-s',str(REPO/'scripts/aggregate-operator-benefit-evidence-v3.py')];child(script+['build','--selection-sha256',selection,*pairs,'--output',str(workspace/'aggregate')],env);registry=exact_file_pin(workspace/'aggregate/priority-source-registry.jsonl');child(script+['verify','--selection-sha256',selection,*pairs,'--output',str(workspace/'aggregate'),'--priority-registry-sha256',registry],env)
    elif cmd=='candidate-input-init':
        d=load_descriptor(handoff);init_template(handoff/'candidate/paraphrases.jsonl',candidate_input_template(d,handoff))
    elif cmd=='candidate-input-seal':
        d=load_descriptor(handoff);require(exact_file_pin(handoff/'candidate/paraphrases.jsonl')==a.input_sha256);write_pin(handoff/'pins/paraphrases.sha256',a.input_sha256);args=v3_args(d,handoff);script=[PYTHON,'-I','-B','-s',str(REPO/'scripts/compile-operator-benefit-candidates.py')];child(script+args+['--dry-run'],env);child(script+args+['--output-parent',str(workspace),'--output-leaf','candidate'],env)
    elif cmd=='candidate-review-init':
        d=load_descriptor(handoff);args=v3_args(d,handoff);child([PYTHON,'-I','-B','-s',str(REPO/'scripts/compile-operator-benefit-candidates.py'),*args,'--verify-dir',str(workspace/'candidate')],env);init_template(handoff/'candidate/review-decisions.jsonl',candidate_review_template(d,workspace,handoff))
    elif cmd=='candidate-review-seal':
        d=load_descriptor(handoff);require(exact_file_pin(handoff/'candidate/review-decisions.jsonl')==a.decision_sha256);write_pin(handoff/'pins/review-decisions.sha256',a.decision_sha256);args=['--candidate-dir',str(workspace/'candidate'),*v3_args(d,handoff),'--decisions',str(handoff/'candidate/review-decisions.jsonl'),'--decisions-sha256',a.decision_sha256,'--producer-id',ROLES['producer'],'--reviewer-id',ROLES['reviewer'],'--reviewed-at',datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')];script=[PYTHON,'-I','-B','-s',str(REPO/'scripts/review-operator-benefit-candidates.py')];child(script+args+['--dry-run'],env);child(script+args+['--output-parent',str(workspace),'--output-leaf','review'],env)
    elif cmd=='import':
        d=load_descriptor(handoff);args=['--candidate-dir',str(workspace/'candidate'),*v3_args(d,handoff),'--decisions',str(handoff/'candidate/review-decisions.jsonl'),'--decisions-sha256',private_file(handoff/'pins/review-decisions.sha256',128).decode().strip(),'--producer-id',ROLES['producer'],'--reviewer-id',ROLES['reviewer'],'--reviewed-at',json.loads(private_file(workspace/'review/reviewer-receipt.json'))['reviewed_at'],'--receipt-dir',str(workspace/'review')];script=[PYTHON,'-I','-B','-s',str(REPO/'scripts/build-operator-benefit-import.py')];child(script+args+['--dry-run'],env);child(script+args+['--output-parent',str(workspace),'--output-leaf','import'],env)
    elif cmd in ('local-dry-run','local-apply','reconcile'):
        d=load_descriptor(handoff);verify_candidate_review_import(d,workspace,handoff,env);settings=local_settings(env['LOCAL_SUPABASE_ENV_PATH']);publish_local_result(workspace,cmd,child(local_importer_argv(cmd,d,workspace,handoff,settings,validated_node(env)),env))
    elif cmd=='verify-handoff':
        d=load_descriptor(handoff);verify_candidate_review_import(d,workspace,handoff,env)
        validate_local_chain([validate_local_result(leaf,private_file(workspace/leaf/'result.json')) for leaf in ('local-dry-run','local-apply','reconcile')])
    print(json.dumps({'status':'verified','stage':cmd},sort_keys=True,separators=(',',':')))

if __name__=='__main__':
    try:main()
    except (Rejected,KeyError,OSError,ValueError,BoundedProcessError,json.JSONDecodeError):print('priority-workflow:rejected',file=sys.stderr);raise SystemExit(1)
