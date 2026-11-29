#!/usr/bin/env bash
set -euo pipefail
repo="$(cd "${BASH_SOURCE[0]%/*}/../.." && pwd -P)"
cli="$repo/community-app/node_modules/.bin/supabase"
docker_cli=/usr/bin/docker
fixture_root="$(mktemp -d "$TMPDIR/operator-benefit-fixture.XXXXXX")"
apply_tmp="$(mktemp -d "$TMPDIR/operator-benefit-tmp.XXXXXX")"
chmod 700 "$fixture_root" "$apply_tmp"
started=0
tests=0
cleanup() {
  local original="${1:-$?}" cleanup_status=0
  trap - EXIT INT TERM
  set +e
  if (( started )); then
    "$cli" db reset --workdir "$repo" --local --no-seed >/dev/null 2>&1 || cleanup_status=1
    "$cli" stop --workdir "$repo" >/dev/null 2>&1 || cleanup_status=1
  fi
  rm -rf -- "$fixture_root" "$apply_tmp" || cleanup_status=1
  if (( original != 0 )); then return "$original"; fi
  return "$cleanup_status"
}
trap 'cleanup "$?"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

sha(){ sha256sum "$1" | cut -d' ' -f1; }
build="$fixture_root/build"
authority="$build/authority"
outputs="$build/outputs"
mkdir -m 700 "$build" "$outputs" "$outputs/candidates" "$outputs/reviews" "$outputs/imports"
python3 "$repo/scripts/build-operator-importer-fixture.py" inputs --root "$authority"
retained="$authority/retained"
manifest="$retained/retained-manifest.json"
leads="$authority/public-leads.jsonl"
companies="$authority/company-index.json"
registry="$authority/source-registry.jsonl"
authority_args=(--retained-root "$retained" --retained-manifest "$manifest" --retained-batch-id synthetic-candidates --public-leads "$leads" --company-index "$companies" --source-registry "$registry" --retained-manifest-sha256 "$(sha "$manifest")" --public-leads-sha256 "$(sha "$leads")" --company-index-sha256 "$(sha "$companies")" --source-registry-sha256 "$(sha "$registry")")
python3 "$repo/scripts/compile-operator-benefit-candidates.py" "${authority_args[@]}" --output-parent "$outputs/candidates" --output-leaf candidate >/dev/null
candidate="$outputs/candidates/candidate"
decisions="$authority/decisions.jsonl"
python3 "$repo/scripts/build-operator-importer-fixture.py" decisions --root "$authority" --candidate "$candidate" --output "$decisions"
python3 "$repo/scripts/review-operator-benefit-candidates.py" --candidate-dir "$candidate" "${authority_args[@]}" --decisions "$decisions" --decisions-sha256 "$(sha "$decisions")" --producer-id producer-alpha --reviewer-id reviewer-beta --reviewed-at 2026-11-25T00:00:00Z --output-parent "$outputs/reviews" --output-leaf receipt >/dev/null
review="$outputs/reviews/receipt"
# The public import CLI re-verifies the candidate and receipt before publishing.
python3 "$repo/scripts/build-operator-benefit-import.py" --candidate-dir "$candidate" "${authority_args[@]}" --decisions "$decisions" --decisions-sha256 "$(sha "$decisions")" --producer-id producer-alpha --reviewer-id reviewer-beta --reviewed-at 2026-11-25T00:00:00Z --receipt-dir "$review" --output-parent "$outputs/imports" --output-leaf bundle >/dev/null
import_dir="$outputs/imports/bundle"
fixture_counts="$(python3 - "$import_dir" <<'PY'
import hashlib,json,re,sys
from pathlib import Path
root=Path(sys.argv[1]);names=['import-batch.json','operator-publication-sources.jsonl','operator-publications.jsonl','reviewed-items.jsonl']
lines=root.joinpath('SHA256SUMS').read_text(encoding='ascii').splitlines()
if len(lines)!=len(names):raise SystemExit('invalid import checksum inventory')
pins={}
for line in lines:
 match=re.fullmatch(r'([0-9a-f]{64})  ([A-Za-z0-9.-]+)',line)
 if not match or match.group(2) in pins:raise SystemExit('invalid import checksum entry')
 pins[match.group(2)]=match.group(1)
if sorted(pins)!=names:raise SystemExit('invalid import checksum names')
for name in names:
 if hashlib.sha256(root.joinpath(name).read_bytes()).hexdigest()!=pins[name]:raise SystemExit(f'import checksum mismatch: {name}')
def rows(name):
 raw=root.joinpath(name).read_bytes()
 if not raw or not raw.endswith(b'\n') or b'\r' in raw:raise SystemExit(f'invalid JSONL framing: {name}')
 try:result=[json.loads(line) for line in raw.splitlines()]
 except (UnicodeDecodeError,json.JSONDecodeError) as exc:raise SystemExit(f'invalid JSONL: {name}') from exc
 if not result or any(not isinstance(row,dict) for row in result):raise SystemExit(f'invalid JSONL rows: {name}')
 return result
items=rows('reviewed-items.jsonl');pubs=rows('operator-publications.jsonl');sources=rows('operator-publication-sources.jsonl')
item_ids=[row.get('candidate_id') for row in items];pub_ids=[row.get('candidate_id') for row in pubs]
source_keys=[(row.get('candidate_id'),row.get('source_id')) for row in sources]
if any(not isinstance(value,str) or not value for value in item_ids+pub_ids):raise SystemExit('invalid candidate identity')
if len(set(item_ids))!=len(item_ids) or pub_ids!=item_ids:raise SystemExit('invalid item/publication shape')
if any(not all(isinstance(value,str) and value for value in key) for key in source_keys):raise SystemExit('invalid source identity')
if len(set(source_keys))!=len(source_keys) or set(row[0] for row in source_keys)!=set(item_ids):raise SystemExit('invalid publication/source shape')
print(f'{len(items)}:{len(pubs)}:{len(sources)}')
PY
)"
[[ "$fixture_counts" =~ ^[1-9][0-9]*:[1-9][0-9]*:[1-9][0-9]*$ ]]
IFS=: read -r expected_items expected_publications expected_sources <<<"$fixture_counts"
expected_persisted_counts="1:${expected_items}:${expected_publications}:${expected_sources}:1:1"
# Build the private v3 transit fixture independently from the public-v1 files.
python3 - "$import_dir" "$apply_tmp/v3-args.json" <<'PY'
import hashlib,json,sys,uuid
from pathlib import Path
root,out=map(Path,sys.argv[1:]);canon=lambda x:json.dumps(x,sort_keys=True,separators=(',',':'),ensure_ascii=False)
def sha(value):return hashlib.sha256(value if isinstance(value,bytes) else canon(value).encode()).hexdigest()
def bound(label,value):return sha(label.encode()+b'\0'+(value if isinstance(value,bytes) else canon(value).encode()))
def rows(name):return [json.loads(x) for x in root.joinpath(name).read_text().splitlines()]
items,pubs,sources=rows('reviewed-items.jsonl'),rows('operator-publications.jsonl'),rows('operator-publication-sources.jsonl')
private=['candidate_inventory_sha256','reviewed_candidate_digest','source_registry_input_sha256','source_binding_digest','decision_digest','decision_input_sha256','reviewer_receipt_sha256','review_inventory_sha256','producer_id','reviewer_id','reviewed_at','import_schema_version']
pins=['priority_selection_sha256','priority_registry_sha256','evidence_authority_package_sha256','evidence_authority_row_sha256']
source_by_candidate={row['candidate_id']:row for row in sources}
selection=[{'candidate_id':row['candidate_id'],'source_id':source_by_candidate[row['candidate_id']]['source_id']} for row in items]
selection_pin=bound('operator-benefit-priority-selection-v3',selection)
registry_rows=[];authority_material=[]
for item in items:
 source=source_by_candidate[item['candidate_id']];binding_id='binding-'+bound('operator-benefit-source-binding-v1',{'company_id':source['company_id'],'url':source['url']})
 registry={'binding_id':binding_id,'company_id':source['company_id'],'source_kind':'company_owned_page','ownership_scope':'exact_entity','rights_status':'paraphrase_allowed','checked_at':source['checked_at'],'quote_publication_allowed':False};registry_rows.append(registry)
 authority={'binding_id':binding_id,'observer_id':'synthetic-v3-observer','adjudicator_id':'synthetic-v3-adjudicator','review_status':'complete_independent_authority','body_integrity_review':'verified','check_time_review':'verified','retained_span_entailment':'entailed','entity_review':'exact_entity','source_kind_review':'company_owned_page','rights_review':'official_factual_paraphrase_policy','quote_publication_allowed':False,'flags':[],'flag_occurrence_counts':{},'blocked_occurrence_count':0,'duplicate_occurrence_count':0,'reason_codes':[],'binding_sha256':bound('binding-material',registry),'company_id':source['company_id'],'source_url_sha256':sha(source['url'].encode()),'priority_selection_sha256':selection_pin,'selection_row_sha256':bound('selection-row',{'candidate_id':item['candidate_id'],'binding_id':binding_id}),'acquisition_manifest_sha256':bound('acquisition-manifest',registry),'transport_receipt_sha256':bound('transport-receipt',source),'evidence_record_sha256':bound('evidence-record',source),'response_sha256':bound('response',source['url'].encode()),'canonical_locator_sha256':sha(source['url'].encode()),'checked_at':source['checked_at'],'snapshot_sha256':bound('snapshot',source),'retention_policy_sha256':bound('retention-policy','synthetic-v3'),'extraction_sha256':bound('extraction',source),'extraction_version':'operator-benefit-extract-v1','spans':{},'rights_evidence_sha256':bound('rights-evidence',source),'snapshot_permission':'allowed'}
 authority_material.append((item,source,registry,authority))
registry_pin=sha((''.join(canon(x)+'\n' for x in registry_rows)).encode())
bindings=[];projection=[]
for n,(item,source,registry,authority) in enumerate(authority_material):
 row_pin=sha(canon(authority).encode());ledger={'binding_id':registry['binding_id'],'evidence_authority_row_sha256':row_pin};ledger_pin=sha((canon(ledger)+'\n').encode());package_pin=bound('operator-benefit-evidence-authority-v3-package',{'shard_id':f'{n%10:02d}','authority_row':authority,'ledger_entry':ledger,'authority_row_ledger_sha256':ledger_pin})
 b={key:item[key] for key in private}|{'import_schema_version':'operator-benefit-public-import-v1','priority_selection_sha256':selection_pin,'priority_registry_sha256':registry_pin,'evidence_authority_package_sha256':package_pin,'evidence_authority_row_sha256':row_pin};bindings.append(b)
 projection.append({'candidate_id':item['candidate_id'],**{key:b[key] for key in pins},'registry_row':registry,'authority_row':authority,'ledger_entry':ledger,'source_record':{'source_binding_id':source['source_id'],'company_id':source['company_id'],'url':source['url'],'source_kind':'company_owned_page','ownership_scope':'exact_entity','rights_status':'paraphrase_allowed','record_digest':source['record_digest'],'checked_at':source['checked_at']},'package_descriptor':{'shard_id':f'{n%10:02d}','package_sha256':package_pin,'authority_row_ledger_sha256':ledger_pin}})
def public(row):return {k:v for k,v in row.items() if k not in private}
public_items=list(map(public,items));public_pubs=list(map(public,pubs));public_sources=list(map(public,sources))
batch={'schema_version':'operator-benefit-import-v3','counts':{'approved':len(items),'rejected':0,'publications':len(pubs),'sources':len(sources)}}
transitions=[{'candidate_id':x['candidate_id'],'predecessor_publication_id':None,'publication_id':str(uuid.UUID(f'83000000-0000-0000-0000-{n:012d}')),'reviewed_item_id':str(uuid.UUID(f'82000000-0000-0000-0000-{n:012d}')),'revision':1} for n,x in enumerate(items,1)]
envelope={'schema_version':'operator-benefit-apply-envelope-v3','action':'approve','authority_projection':projection,'batch_id':'81000000-0000-0000-0000-000000000010','bundle':{'import_batch':batch,'reviewed_items':public_items,'operator_publications':public_pubs,'operator_publication_sources':public_sources},'private_bindings':bindings,'transitions':transitions}
def artifact(value,jsonl=False):
 raw=(''.join(canon(x)+'\n' for x in value) if jsonl else canon(value)+'\n').encode();return hashlib.sha256(raw).hexdigest()
out.write_text(canon({'request_key':'task10-integration','envelope':envelope,'hashes':[artifact(batch),artifact(public_items,True),artifact(public_pubs,True),artifact(public_sources,True)]})+'\n')
PY
python3 - "$candidate" "$review" "$import_dir" <<'PY'
from pathlib import Path
import sys
expected=[['SHA256SUMS','candidate.json','exclusions.json','operator-publication-sources.jsonl','operator-publications.jsonl','source-registry.jsonl'],['SHA256SUMS','reviewed-decisions.jsonl','reviewer-receipt.json'],['SHA256SUMS','import-batch.json','operator-publication-sources.jsonl','operator-publications.jsonl','reviewed-items.jsonl']]
for root,names in zip(map(Path,sys.argv[1:]),expected):
 actual=sorted(p.name for p in root.iterdir())
 if actual!=names: raise SystemExit(f'inventory mismatch: {actual!r}')
PY
tree_digest(){ python3 - "$1" <<'PY'
import hashlib,os,sys
from pathlib import Path
r=Path(sys.argv[1]);h=hashlib.sha256()
for p in sorted(r.rglob('*'),key=lambda x:str(x.relative_to(r)).encode()):
 q=str(p.relative_to(r)).encode();s=p.lstat();h.update(q+b'\0'+str(s.st_mode).encode()+b'\0')
 if p.is_file() and not p.is_symlink():h.update(p.read_bytes())
print(h.hexdigest())
PY
}
source_before="$(tree_digest "$fixture_root/build")"
common=(
  --candidate-dir "$candidate" --review-dir "$review" --import-dir "$import_dir"
  --retained-root "$retained" --retained-manifest "$manifest" --retained-batch-id synthetic-candidates
  --public-leads "$leads" --company-index "$companies" --source-registry "$registry"
  --retained-manifest-sha256 "$(sha "$manifest")" --public-leads-sha256 "$(sha "$leads")"
  --company-index-sha256 "$(sha "$companies")" --source-registry-sha256 "$(sha "$registry")"
  --decisions "$decisions" --decisions-sha256 "$(sha "$decisions")"
  --producer-id producer-alpha --reviewer-id reviewer-beta --reviewed-at 2026-11-25T00:00:00Z
  --request-key task10-integration --batch-id 81000000-0000-0000-0000-000000000010
  --reviewed-item-namespace 82000000-0000-0000-0000 --publication-namespace 83000000-0000-0000-0000
)
run_import(){ TMPDIR="$apply_tmp" node "$repo/scripts/apply-operator-benefit-import.mjs" "${common[@]}" "$@"; }

"$cli" start --workdir "$repo" >/dev/null
started=1
"$cli" db reset --workdir "$repo" --local --no-seed >/dev/null
container="$(python3 "$repo/supabase/tests/operator_benefit_task5_local_identity.py" --repo "$repo" --cli "$cli" --docker "$docker_cli")"
q(){ "$docker_cli" exec -i "$container" psql -X -Aqt -v ON_ERROR_STOP=1 -U postgres -d postgres -c "$1"; }
q_admin(){ "$docker_cli" exec -i "$container" psql -X -Aqt -v ON_ERROR_STOP=1 -U supabase_admin -d postgres -c "$1"; }
[[ "$(q "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='apply_operator_benefit_import_v3' and pg_get_function_identity_arguments(p.oid)='p_request_key text, p_envelope text, p_import_batch_sha256 text, p_reviewed_items_sha256 text, p_operator_publications_sha256 text, p_operator_publication_sources_sha256 text'")" == 1 ]]
[[ "$(q "select count(*) from information_schema.columns where table_schema='public' and (column_name like 'priority_%sha256' or column_name like 'evidence_authority_%sha256')")" == 0 ]]
((++tests))
q "insert into public.benefit_companies(company_id,identity_class,display_name,normalized_name,is_searchable,source_edition,provenance) values('KR-BIZ-9973000001','registered_business','Task 10 synthetic employer','task 10 synthetic employer',false,'task10-integration','{}')" >/dev/null
v3_sql(){ python3 - "$apply_tmp/v3-args.json" "${1:-none}" <<'PY'
import base64,json,sys
p=json.load(open(sys.argv[1]));e=p['envelope'];m=sys.argv[2]
if m.startswith('missing-'):e['private_bindings'][0].pop(m[8:])
elif m=='uppercase':e['private_bindings'][0]['evidence_authority_package_sha256']=e['private_bindings'][0]['evidence_authority_package_sha256'].upper()
elif m=='projection-mismatch':e['authority_projection'][0]['priority_registry_sha256']='f'*64
elif m=='row-replay':
 if len(e['private_bindings'])==1:e['private_bindings'].append(dict(e['private_bindings'][0]));e['authority_projection'].append(dict(e['authority_projection'][0]))
 else:e['private_bindings'][-1]['evidence_authority_row_sha256']=e['private_bindings'][0]['evidence_authority_row_sha256'];e['authority_projection'][-1]['evidence_authority_row_sha256']=e['authority_projection'][0]['evidence_authority_row_sha256']
elif m=='generic-alias':e['private_bindings'][0]['authority_digest']='f'*64
elif m=='candidate-mismatch':e['authority_projection'][0]['candidate_id']='candidate-replay'
enc=lambda x:base64.b64encode(x.encode()).decode();args=[p['request_key'],json.dumps(e,sort_keys=True,separators=(',',':')),*p['hashes']]
sqlargs=','.join("convert_from(decode('%s','base64'),'utf8')"%enc(x) for x in args)
print("begin;select public.apply_operator_benefit_import_v3(%s);rollback;"%sqlargs)
PY
}
v3_sql none | "$docker_cli" exec -i "$container" psql -X -Aqt -v ON_ERROR_STOP=1 -U postgres -d postgres >/dev/null
((++tests))
for mutation in missing-priority_selection_sha256 missing-priority_registry_sha256 missing-evidence_authority_package_sha256 missing-evidence_authority_row_sha256 uppercase projection-mismatch row-replay generic-alias candidate-mismatch;do
  if v3_sql "$mutation" | "$docker_cli" exec -i "$container" psql -X -Aqt -v ON_ERROR_STOP=1 -U postgres -d postgres >/dev/null 2>&1;then echo "v3 mutation accepted: $mutation" >&2;exit 1;fi
  ((++tests))
done
baseline="$(q "select count(*)||':'||(select count(*) from public.benefit_operator_reviewed_items)||':'||(select count(*) from public.benefit_operator_publications)||':'||(select count(*) from public.benefit_operator_apply_receipts) from public.benefit_operator_review_batches")"
cli_failures=0
assert_cli_failure(){
  local name="$1" expected="$2" status expected_message='operator benefit import failed'
  [[ "$expected" == 5 ]]&&expected_message='operator benefit import failed-with-residue; perform manual cleanup'
  shift 2
  set +e; "$@" >"$apply_tmp/$name.out" 2>"$apply_tmp/$name.err"; status=$?; set -e
  [[ "$status" == "$expected" ]]
  [[ "$(cat "$apply_tmp/$name.err")" == "$expected_message" ]]
  [[ ! -s "$apply_tmp/$name.out" ]]
  ((++cli_failures));((++tests))
}

# Invalid temporary roots are rejected by the actual production entrypoint.
bad_mode="$fixture_root/bad-mode";mkdir -m 755 "$bad_mode";chmod 755 "$bad_mode"
bad_link="$fixture_root/bad-link";ln -s "$apply_tmp" "$bad_link"
assert_cli_failure tmp-relative 1 env TMPDIR=relative node "$repo/scripts/apply-operator-benefit-import.mjs" "${common[@]}" --dry-run
assert_cli_failure tmp-symlink 1 env TMPDIR="$bad_link" node "$repo/scripts/apply-operator-benefit-import.mjs" "${common[@]}" --dry-run
assert_cli_failure tmp-mode 1 env TMPDIR="$bad_mode" node "$repo/scripts/apply-operator-benefit-import.mjs" "${common[@]}" --dry-run

make_docker_shim(){
  local target="$1" mode="$2" output="$3"
  cat >"$output" <<SH
#!/usr/bin/env bash
set -eu
target='$target';mode='$mode'
matched=0
if [[ "\$target" == docker && "\${1:-}" == ps ]]; then matched=1; fi
if [[ "\$target" == psql && " \$* " == *' psql '* ]]; then matched=1; fi
if (( matched )); then
 case "\$mode" in
  nonzero) printf 'HOSTILE_PRIVATE_SENTINEL' >&2; exit 23;;
  crash) kill -KILL \$\$;;
  stdout) /usr/bin/python3 -c "import sys;sys.stdout.write('o'*1100000)";;
  stderr) /usr/bin/python3 -c "import sys;sys.stderr.write('e'*300000)";;
  combined) /usr/bin/python3 -c "import sys;sys.stdout.write('o'*900000);sys.stderr.write('e'*500000)";;
  timeout) printf '%s\n' \$\$ >'${output}.pids';trap '' TERM;while :;do :;done;;
  descendant) (trap '' TERM;while :;do sleep 1;done) </dev/null >/dev/null 2>&1 & printf '%s %s\n' \$\$ \$! >'${output}.pids';exit 0;;
 esac
fi
exec /usr/bin/docker "\$@"
SH
  chmod 700 "$output"
}

# Executable Docker shims inject child failures while the real CLI drives the production runner.
for target in docker psql; do
  for mode in nonzero crash stdout stderr combined timeout descendant; do
    shim="$apply_tmp/${target}-${mode}.sh";make_docker_shim "$target" "$mode" "$shim"
    extra_env=();[[ "$mode" == timeout || "$mode" == descendant ]]&&extra_env+=(OPERATOR_IMPORT_LOCAL_TEST_TIMEOUT_MS=200)
    assert_cli_failure "${target}-${mode}" 1 env NODE_ENV=test OPERATOR_IMPORT_LOCAL_TEST_DOCKER="$shim" "${extra_env[@]}" TMPDIR="$apply_tmp" node "$repo/scripts/apply-operator-benefit-import.mjs" "${common[@]}" --dry-run
    if [[ -f "$shim.pids" ]]; then
      for child_pid in $(cat "$shim.pids");do if kill -0 "$child_pid" 2>/dev/null;then echo "$target-$mode process survived: $child_pid" >&2;exit 1;fi;done
    fi
  done
done

# Parent SIGINT/SIGTERM are forwarded to the live child group with conventional exits.
for signal_case in INT TERM;do
  [[ "$signal_case" == INT ]]&&expected_signal_status=130||expected_signal_status=143
  shim="$apply_tmp/signal-$signal_case.sh";make_docker_shim docker timeout "$shim"
  set +e
  NODE_ENV=test OPERATOR_IMPORT_LOCAL_TEST_DOCKER="$shim" TMPDIR="$apply_tmp" node "$repo/scripts/apply-operator-benefit-import.mjs" "${common[@]}" --dry-run >"$apply_tmp/signal-$signal_case.out" 2>"$apply_tmp/signal-$signal_case.err" &
  signal_importer_pid=$!
  set -e
  for _ in $(seq 1 500);do [[ -f "$shim.pids" ]]&&break;sleep 0.01;done
  [[ -f "$shim.pids" ]]
  kill -s "$signal_case" "$signal_importer_pid"
  set +e;wait "$signal_importer_pid";signal_status=$?;set -e
  [[ "$signal_status" == "$expected_signal_status" && ! -s "$apply_tmp/signal-$signal_case.out" && ! -s "$apply_tmp/signal-$signal_case.err" ]]
  for child_pid in $(cat "$shim.pids");do
    survived=1
    for _ in $(seq 1 500);do
      live_states="$(ps -o stat= -g "$child_pid" 2>/dev/null | sed '/^[[:space:]]*Z/d;/^[[:space:]]*$/d' || true)"
      if [[ -z "$live_states" ]];then survived=0;break;fi
      sleep 0.01
    done
    if (( survived ));then echo "signal process group survived: $child_pid" >&2;exit 1;fi
  done
  [[ -z "$(find "$apply_tmp" -maxdepth 1 -type d -name 'operator-benefit-import-*' -print -quit)" ]]
  ((++cli_failures));((++tests))
done

# Marker, fsync, and cleanup faults traverse the production workspace lifecycle.
proxy="$apply_tmp/docker-proxy.sh";make_docker_shim never proxy "$proxy"
for fault in marker-open marker-fsync directory-fsync cleanup-unlink cleanup-rmdir cleanup-fsync;do
  fault_status=1;[[ "$fault" == cleanup-* ]]&&fault_status=5
  assert_cli_failure "fs-$fault" "$fault_status" env NODE_ENV=test OPERATOR_IMPORT_LOCAL_TEST_DOCKER="$proxy" OPERATOR_IMPORT_LOCAL_TEST_FS_FAULT="$fault" TMPDIR="$apply_tmp" node "$repo/scripts/apply-operator-benefit-import.mjs" "${common[@]}" --dry-run
  find "$apply_tmp" -maxdepth 1 -type d -name 'operator-benefit-import-*' -exec rm -rf -- {} +
done
assert_cli_failure hook-tool-rejected 1 env OPERATOR_IMPORT_LOCAL_TEST_DOCKER="$proxy" TMPDIR="$apply_tmp" node "$repo/scripts/apply-operator-benefit-import.mjs" "${common[@]}" --dry-run
assert_cli_failure hook-fs-rejected 1 env OPERATOR_IMPORT_LOCAL_TEST_FS_FAULT=marker-open TMPDIR="$apply_tmp" node "$repo/scripts/apply-operator-benefit-import.mjs" "${common[@]}" --dry-run
[[ "$cli_failures" == 27 ]]
[[ "$(q "select count(*)||':'||(select count(*) from public.benefit_operator_reviewed_items)||':'||(select count(*) from public.benefit_operator_publications)||':'||(select count(*) from public.benefit_operator_apply_receipts) from public.benefit_operator_review_batches")" == "$baseline" ]]
[[ "$(tree_digest "$fixture_root/build")" == "$source_before" ]]

mutate_reject(){
  local name="$1" setup="$2" cleanup_sql="$3" before status
  before="$(q "select count(*)||':'||(select count(*) from public.benefit_operator_reviewed_items)||':'||(select count(*) from public.benefit_operator_publications)||':'||(select count(*) from public.benefit_operator_apply_receipts) from public.benefit_operator_review_batches")"
  q "$setup" >/dev/null
  set +e; run_import --dry-run >/dev/null 2>&1; status=$?; set -e
  [[ "$(q "select count(*)||':'||(select count(*) from public.benefit_operator_reviewed_items)||':'||(select count(*) from public.benefit_operator_publications)||':'||(select count(*) from public.benefit_operator_apply_receipts) from public.benefit_operator_review_batches")" == "$before" ]]
  q "$cleanup_sql" >/dev/null
  if (( status == 0 )); then echo "$name catalog mutation unexpectedly accepted" >&2; exit 1; fi
  ((++tests))
}
mutate_reject_admin(){
  local name="$1" setup="$2" cleanup_sql="$3" before status
  before="$(q "select count(*)||':'||(select count(*) from public.benefit_operator_reviewed_items)||':'||(select count(*) from public.benefit_operator_publications)||':'||(select count(*) from public.benefit_operator_apply_receipts) from public.benefit_operator_review_batches")"
  q_admin "$setup" >/dev/null
  set +e;run_import --dry-run >/dev/null 2>&1;status=$?;set -e
  [[ "$(q "select count(*)||':'||(select count(*) from public.benefit_operator_reviewed_items)||':'||(select count(*) from public.benefit_operator_publications)||':'||(select count(*) from public.benefit_operator_apply_receipts) from public.benefit_operator_review_batches")" == "$before" ]]
  q_admin "$cleanup_sql" >/dev/null
  if (( status == 0 ));then echo "$name catalog mutation unexpectedly accepted" >&2;exit 1;fi
  ((++tests))
}

# Catalog mutation matrix rejects drift before Task 5 custody or SQL apply.
mutate_reject trigger-disable "alter table public.benefit_operator_review_batches disable trigger benefit_operator_review_batches_append_only" "alter table public.benefit_operator_review_batches enable trigger benefit_operator_review_batches_append_only"
mutate_reject rpc-acl "grant execute on function public.apply_operator_benefit_import_v1(text,text,text,text,text,text) to authenticated" "revoke execute on function public.apply_operator_benefit_import_v1(text,text,text,text,text,text) from authenticated"
mutate_reject rpc-overload "create function public.apply_operator_benefit_import_v1(text) returns text language sql as 'select \$1'" "drop function public.apply_operator_benefit_import_v1(text)"
mutate_reject table-acl "grant select on public.benefit_operator_review_batches to authenticated" "revoke select on public.benefit_operator_review_batches from authenticated"
mutate_reject force-rls "alter table public.benefit_operator_review_batches force row level security" "alter table public.benefit_operator_review_batches no force row level security"
mutate_reject policy "create policy task10_drift on public.benefit_operator_review_batches for select to authenticated using (true)" "drop policy task10_drift on public.benefit_operator_review_batches"
mutate_reject column-default "alter table public.benefit_operator_review_batches alter column producer_id set default 'drift'" "alter table public.benefit_operator_review_batches alter column producer_id set default 'legacy-task6'"
mutate_reject constraint "alter table public.benefit_operator_review_batches drop constraint benefit_operator_review_batches_import_schema_version_check" "alter table public.benefit_operator_review_batches add constraint benefit_operator_review_batches_import_schema_version_check check (import_schema_version = 'operator-benefit-import-v1'::text)"
mutate_reject index "drop index public.benefit_operator_publications_reviewed_item_revision_idx" "create index benefit_operator_publications_reviewed_item_revision_idx on public.benefit_operator_publications using btree (reviewed_item_id, revision)"
mutate_reject extra-before-trigger "create function private.task10_catalog_probe() returns trigger language plpgsql set search_path='' as \$\$begin return new;end\$\$; create trigger task10_catalog_probe before insert on public.benefit_operator_publications for each row execute function private.task10_catalog_probe()" "drop trigger task10_catalog_probe on public.benefit_operator_publications; drop function private.task10_catalog_probe()"
transitive_def="$(q "select pg_get_functiondef('private.valid_operator_limitation_codes(text[],text)'::regprocedure)")"
q "create or replace function private.valid_operator_limitation_codes(p_codes text[],p_currentness text) returns boolean language sql immutable set search_path='' as \$\$select false\$\$" >/dev/null
if run_import --dry-run >/dev/null 2>&1; then echo 'transitive function mutation accepted' >&2; exit 1; fi
q "$transitive_def" >/dev/null; ((++tests))
rpc_def="$(q "select pg_get_functiondef('public.apply_operator_benefit_import_v1(text,text,text,text,text,text)'::regprocedure)")"
q "create or replace function public.apply_operator_benefit_import_v1(p_request_key text,p_envelope text,p_import_batch_sha256 text,p_reviewed_items_sha256 text,p_operator_publications_sha256 text,p_operator_publication_sources_sha256 text) returns jsonb language sql security definer set search_path='' as \$\$select '{}'::jsonb\$\$" >/dev/null
if run_import --dry-run >/dev/null 2>&1; then echo 'RPC body mutation accepted' >&2; exit 1; fi
q "$rpc_def" >/dev/null; ((++tests))
trigger_def="$(q "select pg_get_triggerdef(oid,true) from pg_trigger where tgrelid='public.benefit_operator_review_batches'::regclass and tgname='benefit_operator_review_batches_append_only'")"
q "drop trigger benefit_operator_review_batches_append_only on public.benefit_operator_review_batches; create trigger benefit_operator_review_batches_append_only before update or delete on public.benefit_operator_review_batches for each row execute function private.reject_benefit_operator_reviewed_item_change()" >/dev/null
if run_import --dry-run >/dev/null 2>&1; then echo 'trigger repoint mutation accepted' >&2; exit 1; fi
q "drop trigger benefit_operator_review_batches_append_only on public.benefit_operator_review_batches; $trigger_def" >/dev/null; ((++tests))

# Pin all extension-owned non-pg_catalog dependencies; mutate digest and shared pgcrypto authority.
digest_def="$(q "select pg_get_functiondef('extensions.digest(bytea,text)'::regprocedure)")"
mutate_reject_admin digest-body "create or replace function extensions.digest(bytea,text) returns bytea language sql immutable strict parallel safe as \$\$select \$1\$\$" "$digest_def"
mutate_reject_admin digest-acl "grant execute on function extensions.digest(bytea,text) to authenticated" "revoke execute on function extensions.digest(bytea,text) from authenticated"
mutate_reject_admin digest-owner "alter function extensions.digest(bytea,text) owner to postgres" "alter function extensions.digest(bytea,text) owner to supabase_admin; revoke all on function extensions.digest(bytea,text) from supabase_admin,dashboard_user,postgres; grant execute on function extensions.digest(bytea,text) to supabase_admin; grant execute on function extensions.digest(bytea,text) to dashboard_user; grant execute on function extensions.digest(bytea,text) to postgres with grant option"
mutate_reject_admin digest-config "alter function extensions.digest(bytea,text) set search_path='pg_catalog'" "alter function extensions.digest(bytea,text) reset all"
mutate_reject_admin digest-extension-binding "alter extension pgcrypto drop function extensions.digest(bytea,text)" "alter extension pgcrypto add function extensions.digest(bytea,text)"
mutate_reject_admin pgcrypto-schema "alter extension pgcrypto set schema public" "alter extension pgcrypto set schema extensions"
q_admin "update pg_extension set extversion='1.3-task10-drift' where extname='pgcrypto'" >/dev/null
set +e; run_import --dry-run >/dev/null 2>&1; extension_version_status=$?; set -e
q_admin "update pg_extension set extversion='1.3' where extname='pgcrypto'" >/dev/null
if (( extension_version_status == 0 )); then echo 'pgcrypto version mutation unexpectedly accepted' >&2; exit 1; fi
((++tests))

# Rebuild the catalog after destructive mutation probes so later transaction tests
# execute against the exact reviewed migration bytes and a fresh container identity.
"$cli" db reset --workdir "$repo" --local --no-seed >/dev/null
container="$(python3 "$repo/supabase/tests/operator_benefit_task5_local_identity.py" --repo "$repo" --cli "$cli" --docker "$docker_cli")"
q "insert into public.benefit_companies(company_id,identity_class,display_name,normalized_name,is_searchable,source_edition,provenance) values('KR-BIZ-9973000001','registered_business','Task 10 synthetic employer','task 10 synthetic employer',false,'task10-integration','{}')" >/dev/null

# Full dry-run runs the RPC/read-back and leaves no persistent authority rows.
run_import --dry-run >/dev/null
[[ "$(q "select count(*)||':'||(select count(*) from public.benefit_operator_reviewed_items)||':'||(select count(*) from public.benefit_operator_publications)||':'||(select count(*) from public.benefit_operator_apply_receipts) from public.benefit_operator_review_batches")" == "$baseline" ]]
((++tests))

# An after-insert failure occurs after all RPC writes and must roll back atomically.
q "create function private.task10_late_failure() returns trigger language plpgsql set search_path='' as \$\$begin raise exception 'task10 injected late failure';end\$\$; create trigger task10_late_failure after insert on public.benefit_operator_apply_receipts for each row execute function private.task10_late_failure()" >/dev/null
if run_import --apply >/dev/null 2>&1; then echo 'late failure unexpectedly committed' >&2; exit 1; fi
[[ "$(q "select count(*) from public.benefit_operator_apply_receipts where request_key='task10-integration'")" == 0 ]]
q "drop trigger task10_late_failure on public.benefit_operator_apply_receipts; drop function private.task10_late_failure()" >/dev/null
((++tests))

# A trigger rewrite is caught by RPC/importer bidirectional equality and rolled back.
q "create function private.task10_rewrite() returns trigger language plpgsql set search_path='' as \$\$begin new.title:='rewritten';return new;end\$\$; create trigger task10_rewrite before insert on public.benefit_operator_publications for each row execute function private.task10_rewrite()" >/dev/null
if run_import --apply >/dev/null 2>&1; then echo 'trigger rewrite unexpectedly committed' >&2; exit 1; fi
[[ "$(q "select count(*) from public.benefit_operator_publications where publication_id::text like '83000000-%'")" == 0 ]]
q "drop trigger task10_rewrite on public.benefit_operator_publications; drop function private.task10_rewrite()" >/dev/null
((++tests))

hook="$apply_tmp/postcommit-hook"; mkdir -m 700 "$hook"
set +e
NODE_ENV=test OPERATOR_IMPORT_LOCAL_TEST_AFTER_COMMIT="$hook" run_import --apply >"$apply_tmp/postcommit.out" 2>"$apply_tmp/postcommit.err" &
apply_pid=$!
set -e
for _ in $(seq 1 2000); do [[ -f "$hook/committed" ]] && break; sleep 0.01; done
if [[ ! -f "$hook/committed" ]]; then
  set +e; wait "$apply_pid"; early_status=$?; set -e
  cat "$apply_tmp/postcommit.out" >&2; cat "$apply_tmp/postcommit.err" >&2
  echo "postcommit hook was not reached (status=$early_status)" >&2
  exit 1
fi
q "alter table public.benefit_operator_review_batches force row level security" >/dev/null
touch "$hook/release"; chmod 600 "$hook/release"
set +e; wait "$apply_pid"; postcommit_status=$?; set -e
q "alter table public.benefit_operator_review_batches no force row level security" >/dev/null
[[ "$postcommit_status" == 3 ]]
[[ "$(cat "$apply_tmp/postcommit.err")" == 'operator benefit import committed-but-unverified; perform manual read-only reconciliation' ]]
((++tests))
[[ "$(q "select (select count(*) from public.benefit_operator_review_batches where batch_id='81000000-0000-0000-0000-000000000010')||':'||(select count(*) from public.benefit_operator_reviewed_items where batch_id='81000000-0000-0000-0000-000000000010')||':'||(select count(*) from public.benefit_operator_publications where publication_id::text like '83000000-%')||':'||(select count(*) from public.benefit_operator_publication_sources where publication_id::text like '83000000-%')||':'||(select count(*) from public.benefit_operator_publication_events where publication_id::text like '83000000-%')||':'||(select count(*) from public.benefit_operator_apply_receipts where request_key='task10-integration')")" == "$expected_persisted_counts" ]]
((++tests))

state="$(q "select encode(extensions.digest(convert_to(jsonb_build_object('b',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_review_batches x where batch_id='81000000-0000-0000-0000-000000000010'),'i',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_reviewed_items x where batch_id='81000000-0000-0000-0000-000000000010'),'p',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_publications x where publication_id::text like '83000000-%'),'s',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_publication_sources x where publication_id::text like '83000000-%'),'e',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_publication_events x where publication_id::text like '83000000-%'),'r',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_apply_receipts x where request_key='task10-integration'))::text,'UTF8'),'sha256'),'hex')")"
run_import --apply >/dev/null
[[ "$(q "select encode(extensions.digest(convert_to(jsonb_build_object('b',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_review_batches x where batch_id='81000000-0000-0000-0000-000000000010'),'i',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_reviewed_items x where batch_id='81000000-0000-0000-0000-000000000010'),'p',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_publications x where publication_id::text like '83000000-%'),'s',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_publication_sources x where publication_id::text like '83000000-%'),'e',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_publication_events x where publication_id::text like '83000000-%'),'r',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_apply_receipts x where request_key='task10-integration'))::text,'UTF8'),'sha256'),'hex')")" == "$state" ]]
((++tests))

# Real transaction races retain descriptor custody, including swap-back of the original inode.
make_transaction_shim(){
  local marker="$1" output="$2" input_file
  input_file="${output}.input"
  cat >"$output" <<SH
#!/usr/bin/env bash
set -u
if [[ " \$* " == *' psql '* ]];then
 cat >'$input_file'
 if grep -q OPERATOR_IMPORT_COMMITTING '$input_file';then
  /usr/bin/python3 - '$input_file' <<'PY'
from pathlib import Path
import sys
p=Path(sys.argv[1]);s=p.read_text();p.write_text(s.replace('BEGIN;','BEGIN;\nSELECT pg_sleep(2);',1))
PY
  : >'$marker'
 fi
 /usr/bin/docker "\$@" <'$input_file';status=\$?;rm -f '$input_file';exit \$status
fi
exec /usr/bin/docker "\$@"
SH
  chmod 700 "$output"
}
for race in leave swap-back;do
  q_admin "set session_replication_role=replica; delete from public.benefit_operator_apply_receipts where request_key='task10-integration'; delete from public.benefit_operator_publication_events where publication_id::text like '83000000-%'; delete from public.benefit_operator_publication_sources where publication_id::text like '83000000-%'; delete from public.benefit_operator_publications where publication_id::text like '83000000-%'; delete from public.benefit_operator_reviewed_items where batch_id='81000000-0000-0000-0000-000000000010'; delete from public.benefit_operator_review_batches where batch_id='81000000-0000-0000-0000-000000000010'" >/dev/null
  [[ "$(q "select count(*) from public.benefit_operator_apply_receipts where request_key='task10-integration'")" == 0 ]]
  race_marker="$apply_tmp/race-$race.marker";race_shim="$apply_tmp/race-$race.sh";make_transaction_shim "$race_marker" "$race_shim"
  set +e
  NODE_ENV=test OPERATOR_IMPORT_LOCAL_TEST_DOCKER="$race_shim" TMPDIR="$apply_tmp" node "$repo/scripts/apply-operator-benefit-import.mjs" "${common[@]}" --apply >"$apply_tmp/race-$race.out" 2>"$apply_tmp/race-$race.err" &
  race_pid=$!
  set -e
  for _ in $(seq 1 1000);do [[ -f "$race_marker" ]]&&break;sleep 0.01;done
  [[ -f "$race_marker" ]]
  mv "$candidate" "$candidate.away";mkdir "$candidate"
  if [[ "$race" == swap-back ]];then rmdir "$candidate";mv "$candidate.away" "$candidate";fi
  set +e;wait "$race_pid";race_status=$?;set -e
  [[ "$race_status" == 3 ]]
  [[ "$(cat "$apply_tmp/race-$race.err")" == 'operator benefit import committed-but-unverified; perform manual read-only reconciliation' ]]
  if [[ "$race" == leave ]];then [[ -d "$candidate" && -d "$candidate.away" ]];rmdir "$candidate";mv "$candidate.away" "$candidate";fi
  [[ "$(q "select (select count(*) from public.benefit_operator_review_batches where batch_id='81000000-0000-0000-0000-000000000010')||':'||(select count(*) from public.benefit_operator_reviewed_items where batch_id='81000000-0000-0000-0000-000000000010')||':'||(select count(*) from public.benefit_operator_publications where publication_id::text like '83000000-%')||':'||(select count(*) from public.benefit_operator_publication_sources where publication_id::text like '83000000-%')||':'||(select count(*) from public.benefit_operator_publication_events where publication_id::text like '83000000-%')||':'||(select count(*) from public.benefit_operator_apply_receipts where request_key='task10-integration')")" == "$expected_persisted_counts" ]]
  ((++tests))
done

# The actual CLI rejects parent rename-away/swap-back at its post-transaction custody checkpoint.
q_admin "set session_replication_role=replica; delete from public.benefit_operator_apply_receipts where request_key='task10-integration'; delete from public.benefit_operator_publication_events where publication_id::text like '83000000-%'; delete from public.benefit_operator_publication_sources where publication_id::text like '83000000-%'; delete from public.benefit_operator_publications where publication_id::text like '83000000-%'; delete from public.benefit_operator_reviewed_items where batch_id='81000000-0000-0000-0000-000000000010'; delete from public.benefit_operator_review_batches where batch_id='81000000-0000-0000-0000-000000000010'" >/dev/null
parent_race_marker="$apply_tmp/race-parent-swap-back.marker";parent_race_shim="$apply_tmp/race-parent-swap-back.sh";make_transaction_shim "$parent_race_marker" "$parent_race_shim"
set +e
NODE_ENV=test OPERATOR_IMPORT_LOCAL_TEST_DOCKER="$parent_race_shim" TMPDIR="$apply_tmp" node "$repo/scripts/apply-operator-benefit-import.mjs" "${common[@]}" --apply >"$apply_tmp/race-parent-swap-back.out" 2>"$apply_tmp/race-parent-swap-back.err" &
parent_race_pid=$!
set -e
for _ in $(seq 1 1000);do [[ -f "$parent_race_marker" ]]&&break;sleep 0.01;done
[[ -f "$parent_race_marker" ]]
mv "$outputs/candidates" "$outputs/candidates-away";mv "$outputs/candidates-away" "$outputs/candidates"
set +e;wait "$parent_race_pid";parent_race_status=$?;set -e
[[ "$parent_race_status" == 3 ]]
[[ "$(cat "$apply_tmp/race-parent-swap-back.err")" == 'operator benefit import committed-but-unverified; perform manual read-only reconciliation' ]]
[[ -d "$candidate" && -z "$(find "$apply_tmp" -maxdepth 1 -type d -name 'operator-benefit-import-*' -print -quit)" ]]
[[ "$(q "select (select count(*) from public.benefit_operator_review_batches where batch_id='81000000-0000-0000-0000-000000000010')||':'||(select count(*) from public.benefit_operator_reviewed_items where batch_id='81000000-0000-0000-0000-000000000010')||':'||(select count(*) from public.benefit_operator_publications where publication_id::text like '83000000-%')||':'||(select count(*) from public.benefit_operator_publication_sources where publication_id::text like '83000000-%')||':'||(select count(*) from public.benefit_operator_publication_events where publication_id::text like '83000000-%')||':'||(select count(*) from public.benefit_operator_apply_receipts where request_key='task10-integration')")" == "$expected_persisted_counts" ]]
((++tests))
state="$(q "select encode(extensions.digest(convert_to(jsonb_build_object('b',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_review_batches x where batch_id='81000000-0000-0000-0000-000000000010'),'i',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_reviewed_items x where batch_id='81000000-0000-0000-0000-000000000010'),'p',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_publications x where publication_id::text like '83000000-%'),'s',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_publication_sources x where publication_id::text like '83000000-%'),'e',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_publication_events x where publication_id::text like '83000000-%'),'r',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_apply_receipts x where request_key='task10-integration'))::text,'UTF8'),'sha256'),'hex')")"

post_custody_hook="$apply_tmp/post-custody-hook";mkdir -m 700 "$post_custody_hook"
set +e
NODE_ENV=test OPERATOR_IMPORT_LOCAL_TEST_AFTER_COMMIT="$post_custody_hook" run_import --apply >"$apply_tmp/post-custody.out" 2>"$apply_tmp/post-custody.err" &
post_custody_pid=$!
set -e
for _ in $(seq 1 1000);do [[ -f "$post_custody_hook/committed" ]]&&break;sleep 0.01;done
[[ -f "$post_custody_hook/committed" ]]
mv "$candidate" "$candidate.away";mv "$candidate.away" "$candidate";touch "$post_custody_hook/release";chmod 600 "$post_custody_hook/release"
set +e;wait "$post_custody_pid";post_custody_status=$?;set -e
[[ "$post_custody_status" == 3 ]]
[[ "$(cat "$apply_tmp/post-custody.err")" == 'operator benefit import committed-but-unverified; perform manual read-only reconciliation' ]]
[[ "$(q "select encode(extensions.digest(convert_to(jsonb_build_object('b',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_review_batches x where batch_id='81000000-0000-0000-0000-000000000010'),'i',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_reviewed_items x where batch_id='81000000-0000-0000-0000-000000000010'),'p',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_publications x where publication_id::text like '83000000-%'),'s',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_publication_sources x where publication_id::text like '83000000-%'),'e',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_publication_events x where publication_id::text like '83000000-%'),'r',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_apply_receipts x where request_key='task10-integration'))::text,'UTF8'),'sha256'),'hex')")" == "$state" ]]
((++tests))

# Same request key with a changed deterministic envelope is an idempotency collision.
changed=("${common[@]}")
for ((i=0;i<${#changed[@]};i++)); do [[ "${changed[$i]}" == --batch-id ]] && changed[$((i+1))]=81000000-0000-0000-0000-000000000011; done
if TMPDIR="$apply_tmp" node "$repo/scripts/apply-operator-benefit-import.mjs" "${changed[@]}" --apply >/dev/null 2>&1; then echo 'changed request unexpectedly committed' >&2; exit 1; fi
[[ "$(q "select count(*) from public.benefit_operator_apply_receipts where request_key='task10-integration'")" == 1 ]]
((++tests))

# A self-consistent public-bundle forgery still fails the real Task 5 verifier before SQL.
forged="$fixture_root/forged"
cp -a "$import_dir" "$forged"
python3 - "$forged" <<'PY'
import hashlib,json,sys
from pathlib import Path
r=Path(sys.argv[1]);p=r/'operator-publications.jsonl';row=json.loads(p.read_text());row['description']='self-consistent forged public payload';p.write_text(json.dumps(row,sort_keys=True,separators=(',',':'))+'\n')
names=['import-batch.json','reviewed-items.jsonl','operator-publications.jsonl','operator-publication-sources.jsonl']
(r/'SHA256SUMS').write_text(''.join(f'{hashlib.sha256((r/n).read_bytes()).hexdigest()}  {n}\n' for n in sorted(names)))
PY
forged_args=("${common[@]}")
for ((i=0;i<${#forged_args[@]};i++)); do [[ "${forged_args[$i]}" == --import-dir ]] && forged_args[$((i+1))]="$forged"; done
if TMPDIR="$apply_tmp" node "$repo/scripts/apply-operator-benefit-import.mjs" "${forged_args[@]}" --apply >/dev/null 2>&1; then echo 'forgery unexpectedly accepted' >&2; exit 1; fi
[[ "$(q "select count(*) from public.benefit_operator_apply_receipts")" == 1 ]]
((++tests))

# A real container restart after a replay COMMIT changes live identity. The verified committed state remains unchanged.
rm -rf -- "$hook"; mkdir -m 700 "$hook"
set +e
NODE_ENV=test OPERATOR_IMPORT_LOCAL_TEST_AFTER_COMMIT="$hook" run_import --apply >"$apply_tmp/restart.out" 2>"$apply_tmp/restart.err" &
restart_pid=$!
set -e
for _ in $(seq 1 2000); do [[ -f "$hook/committed" ]] && break; sleep 0.01; done
if [[ ! -f "$hook/committed" ]]; then
  set +e; wait "$restart_pid"; restart_early_status=$?; set -e
  cat "$apply_tmp/restart.out" >&2; cat "$apply_tmp/restart.err" >&2
  echo "restart hook was not reached (status=$restart_early_status)" >&2
  exit 1
fi
"$docker_cli" restart "$container" >/dev/null
for _ in $(seq 1 200); do "$docker_cli" exec "$container" pg_isready -U postgres -d postgres >/dev/null 2>&1 && break; sleep 0.05; done
"$docker_cli" exec "$container" pg_isready -U postgres -d postgres >/dev/null
touch "$hook/release"; chmod 600 "$hook/release"
set +e; wait "$restart_pid"; restart_status=$?; set -e
[[ "$restart_status" == 3 ]]
[[ "$(cat "$apply_tmp/restart.err")" == 'operator benefit import committed-but-unverified; perform manual read-only reconciliation' ]]
((++tests))
[[ "$(q "select encode(extensions.digest(convert_to(jsonb_build_object('b',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_review_batches x where batch_id='81000000-0000-0000-0000-000000000010'),'i',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_reviewed_items x where batch_id='81000000-0000-0000-0000-000000000010'),'p',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_publications x where publication_id::text like '83000000-%'),'s',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_publication_sources x where publication_id::text like '83000000-%'),'e',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_publication_events x where publication_id::text like '83000000-%'),'r',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_apply_receipts x where request_key='task10-integration'))::text,'UTF8'),'sha256'),'hex')")" == "$state" ]]
((++tests))

# Hosted/arbitrary authority is rejected before status, Docker, or mutation.
if DATABASE_URL='postgresql://hosted.invalid/postgres' TMPDIR="$apply_tmp" node "$repo/scripts/apply-operator-benefit-import.mjs" "${common[@]}" --dry-run >/dev/null 2>&1; then echo 'DATABASE_URL unexpectedly accepted' >&2; exit 1; fi
((++tests))

[[ "$(tree_digest "$fixture_root/build")" == "$source_before" ]]
((++tests))

# Exact cleanup is parent-last; no fixture authority rows survive reset/stop.
q "set session_replication_role=replica; delete from public.benefit_operator_apply_receipts where request_key='task10-integration'; delete from public.benefit_operator_publication_events where publication_id::text like '83000000-%'; delete from public.benefit_operator_publication_sources where publication_id::text like '83000000-%'; delete from public.benefit_operator_publications where publication_id::text like '83000000-%'; delete from public.benefit_operator_reviewed_items where batch_id='81000000-0000-0000-0000-000000000010'; delete from public.benefit_operator_review_batches where batch_id='81000000-0000-0000-0000-000000000010'; set session_replication_role=origin" >/dev/null
[[ "$(q "select count(*) from public.benefit_operator_apply_receipts where request_key='task10-integration'")" == 0 ]]
((++tests))

set +e
cleanup 0
cleanup_status=$?
set -e
(( cleanup_status == 0 )) || exit "$cleanup_status"
started=0
printf 'Tests=%d\n' "$tests"
