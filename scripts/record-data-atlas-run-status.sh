#!/usr/bin/env bash
set -euo pipefail
umask 077

fail() {
  printf '%s\n' 'data-atlas-run-status: invalid configuration' >&2
  exit 1
}

case "${DATA_ATLAS_SERVICE:-}:${STALE_AFTER_DAYS:-}" in
  certifications:8|apartments:35) ;;
  *) fail ;;
esac
[[ "${RUN_ROOT:-}" = /* && -d "$RUN_ROOT" && ! -L "$RUN_ROOT" ]] || fail
[[ "$(realpath "$RUN_ROOT")" == "$RUN_ROOT" && "$(stat -c '%a' "$RUN_ROOT")" == 700 ]] || fail

if [[ ! -f "$RUN_ROOT/run-status.json" ]]; then
  printf '{"status":"failed","staleAfterDays":%s,"consecutiveFailureAlertAfter":2}\n' \
    "$STALE_AFTER_DAYS" > "$RUN_ROOT/run-status.json"
fi
