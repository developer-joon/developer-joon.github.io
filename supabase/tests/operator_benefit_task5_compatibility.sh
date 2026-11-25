#!/usr/bin/env bash
set -euo pipefail
repo="$(cd "${BASH_SOURCE[0]%/*}/../.." && pwd -P)"
cli="$repo/community-app/node_modules/.bin/supabase"
scratch="$(mktemp -d "${TMPDIR:-$HOME}/operator-task5-compat.XXXXXX")"
started=0
cleanup() {
  local status="${1:-$?}" cleanup_status=0
  trap - EXIT INT TERM
  set +e
  rm -rf -- "$scratch" || cleanup_status=1
  if (( started == 1 )); then
    "$cli" stop >/dev/null 2>&1 || cleanup_status=1
  fi
  if (( status != 0 )); then return "$status"; fi
  return "$cleanup_status"
}
trap 'cleanup "$?"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
"$cli" start >/dev/null
started=1
"$cli" db reset --local --no-seed >/dev/null
metadata="$(cd "$repo" && python3 scripts/tests/build_operator_task5_compatibility.py --scratch "$scratch/build" --sql "$scratch/apply.sql")"
container="$(docker ps --format '{{.Names}}' | grep '^supabase_db_' | grep "$(basename "$repo" | tr '.-' '__')" | head -n1 || true)"
if [[ -z "$container" ]]; then
  container="$(docker ps --format '{{.Names}}' | grep '^supabase_db_' | head -n1)"
fi
[[ -n "$container" ]] || { printf 'Task 5 compatibility: local database container missing\n' >&2; exit 1; }
output="$(docker exec -i "$container" psql -X -Aqt -v ON_ERROR_STOP=1 -U postgres -d postgres < "$scratch/apply.sql")"
parity="$(python3 -c 'import json,sys; print(json.loads(sys.argv[1])["artifact_parity_sha256"])' "$metadata")"
[[ "$output" == *"TASK5_COMPATIBILITY=$parity"* ]] || {
  printf 'Task 5 compatibility: artifact/RPC parity mismatch\n' >&2
  exit 1
}
printf 'Task 5 compatibility PASS: exact Task 5 bytes, four hashes, SQL envelope, and local RPC readback %s\n' "$parity"
set +e
cleanup 0
cleanup_status=$?
set -e
(( cleanup_status == 0 )) || exit "$cleanup_status"
printf 'Tests=1\n'
