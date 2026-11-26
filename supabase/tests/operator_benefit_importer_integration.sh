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

python3 "$repo/scripts/tests/build_operator_task5_compatibility.py" --scratch "$fixture_root/build" --sql "$fixture_root/unused.sql" >/dev/null
candidate="$fixture_root/build/private-output/candidate"
review="$fixture_root/build/reviews/receipt"
import_dir="$fixture_root/build/imports/bundle"
retained="$fixture_root/build/retained"
manifest="$retained/retained-manifest.json"
leads="$fixture_root/build/public-leads.jsonl"
companies="$fixture_root/build/company-index.json"
registry="$fixture_root/build/source-registry.jsonl"
decisions="$fixture_root/build/decisions.jsonl"
sha(){ sha256sum "$1" | cut -d' ' -f1; }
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
q "insert into public.benefit_companies(company_id,identity_class,display_name,normalized_name,is_searchable,source_edition,provenance) values('KR-BIZ-9973000001','registered_business','Task 10 synthetic employer','task 10 synthetic employer',false,'task10-integration','{}')" >/dev/null
baseline="$(q "select count(*)||':'||(select count(*) from public.benefit_operator_reviewed_items)||':'||(select count(*) from public.benefit_operator_publications)||':'||(select count(*) from public.benefit_operator_apply_receipts) from public.benefit_operator_review_batches")"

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

run_import --apply >/dev/null
[[ "$(q "select (select count(*) from public.benefit_operator_review_batches where batch_id='81000000-0000-0000-0000-000000000010')||':'||(select count(*) from public.benefit_operator_reviewed_items where batch_id='81000000-0000-0000-0000-000000000010')||':'||(select count(*) from public.benefit_operator_publications where publication_id::text like '83000000-%')||':'||(select count(*) from public.benefit_operator_publication_sources where publication_id::text like '83000000-%')||':'||(select count(*) from public.benefit_operator_publication_events where publication_id::text like '83000000-%')||':'||(select count(*) from public.benefit_operator_apply_receipts where request_key='task10-integration')")" == '1:1:1:2:1:1' ]]
((++tests))

state="$(q "select encode(extensions.digest(convert_to(jsonb_build_object('b',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_review_batches x where batch_id='81000000-0000-0000-0000-000000000010'),'i',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_reviewed_items x where batch_id='81000000-0000-0000-0000-000000000010'),'p',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_publications x where publication_id::text like '83000000-%'),'s',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_publication_sources x where publication_id::text like '83000000-%'),'e',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_publication_events x where publication_id::text like '83000000-%'),'r',(select jsonb_agg(to_jsonb(x)) from public.benefit_operator_apply_receipts x where request_key='task10-integration'))::text,'UTF8'),'sha256'),'hex')")"
run_import --apply >/dev/null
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
