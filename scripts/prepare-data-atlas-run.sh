#!/usr/bin/env bash
set -euo pipefail
umask 077

fail() {
  printf '%s\n' 'data-atlas-run-setup: invalid configuration' >&2
  exit 1
}

case "${DATA_ATLAS_SERVICE:-}:${STALE_AFTER_DAYS:-}" in
  certifications:8|apartments:35) ;;
  *) fail ;;
esac
[[ "${RUNNER_TEMP:-}" = /* && -d "$RUNNER_TEMP" && ! -L "$RUNNER_TEMP" ]] || fail
[[ "${GITHUB_RUN_ID:-}" =~ ^[0-9]+$ && -n "${GITHUB_ENV:-}" ]] || fail

runner_temp="$(realpath "$RUNNER_TEMP")" || fail
[[ "$runner_temp" == "$RUNNER_TEMP" ]] || fail
RUN_ROOT="$runner_temp/data-atlas/$GITHUB_RUN_ID/$DATA_ATLAS_SERVICE"
mkdir -p "$RUN_ROOT" || fail
chmod 700 "$RUN_ROOT" || fail
[[ "$(realpath "$RUN_ROOT")" == "$RUN_ROOT" && ! -L "$RUN_ROOT" && "$(stat -c '%a' "$RUN_ROOT")" == 700 ]] || fail
printf 'RUN_ROOT=%s\n' "$RUN_ROOT" >> "$GITHUB_ENV"
export RUN_ROOT

OBSERVATION_DATE="${OBSERVATION_DATE_INPUT:-}"
[[ "$OBSERVATION_DATE" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] || fail
OBSERVED_EPOCH="$(date -u -d "$OBSERVATION_DATE" +%s)" || fail
[[ "$(date -u -d "@$OBSERVED_EPOCH" +%F)" == "$OBSERVATION_DATE" ]] || fail
DATASET_VERSION="run-${GITHUB_RUN_ID}-${OBSERVATION_DATE}"
printf 'DATASET_VERSION=%s\n' "$DATASET_VERSION" >> "$GITHUB_ENV"

TODAY_EPOCH="$(date -u -d "$(date -u +%F)" +%s)"
AGE_DAYS=$(( (TODAY_EPOCH - OBSERVED_EPOCH) / 86400 ))
if (( AGE_DAYS < 0 || AGE_DAYS > STALE_AFTER_DAYS )); then
  printf '{"status":"stale","staleAfterDays":%s,"consecutiveFailureAlertAfter":2}\n' "$STALE_AFTER_DAYS" > "$RUN_ROOT/run-status.json"
  printf '%s\n' 'Source observation is stale or in the future' >&2
  exit 1
fi
