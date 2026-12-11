#!/usr/bin/env bash
set -uo pipefail
umask 077

fail() {
  printf '%s\n' 'data-atlas-attempt-runner: invalid configuration' >&2
  exit 1
}

case "${DATA_ATLAS_SERVICE:-}" in
  certifications|apartments) ;;
  *) fail ;;
esac
case "${COLLECTION_MODE:-live}" in
  live|fixture) ;;
  *) fail ;;
esac
[[ "${RUN_ROOT:-}" = /* && -d "$RUN_ROOT" && ! -L "$RUN_ROOT" ]] || fail
[[ "$(stat -c '%a' "$RUN_ROOT")" == 700 ]] || fail
[[ "${DATASET_VERSION:-}" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$ ]] || fail

mode="${COLLECTION_MODE:-live}"
max_attempts=3
if [[ "$mode" == fixture ]]; then
  [[ "${FIXTURE_INPUT:-}" = /* && -f "$FIXTURE_INPUT" ]] || fail
  [[ -n "${GENERATED_AT:-}" ]] || fail
  if [[ -n "${MAX_ATTEMPTS:-}" ]]; then
    [[ "$MAX_ATTEMPTS" =~ ^[1-3]$ ]] || fail
    max_attempts="$MAX_ATTEMPTS"
  fi
elif [[ -n "${MAX_ATTEMPTS:-}${FIXTURE_INPUT:-}${GENERATED_AT:-}" ]]; then
  fail
fi

registry='data/data-atlas/sources.json'
[[ -f "$registry" && ! -L "$registry" ]] || fail
registry_sha256="$(sha256sum "$registry" | cut -d ' ' -f 1)" || fail
[[ "$registry_sha256" =~ ^[a-f0-9]{64}$ ]] || fail

mkdir -m 700 "$RUN_ROOT/attempts" 2>/dev/null || [[ -d "$RUN_ROOT/attempts" && ! -L "$RUN_ROOT/attempts" ]] || fail
status=1
successful_attempt=null
for ((attempt=1; attempt<=max_attempts; attempt++)); do
  attempt_root="$RUN_ROOT/attempts/$attempt"
  run_parent="$attempt_root/run"
  raw_root="$run_parent/raw"
  output_parent="$attempt_root/candidates"
  candidate="$output_parent/$DATASET_VERSION"
  receipt="$run_parent/collection-receipt.json"
  mkdir -m 700 "$attempt_root" "$run_parent" "$raw_root" "$raw_root/$DATA_ATLAS_SERVICE" "$output_parent" || fail

  collector=(
    python3 -m scripts.data_atlas.collect
    --service "$DATA_ATLAS_SERVICE"
    --mode "$mode"
    --source-registry "$registry"
    --source-registry-sha256 "$registry_sha256"
    --dataset-version "$DATASET_VERSION"
    --raw-root "$raw_root"
    --candidate "$candidate"
    --output-parent "$output_parent"
    --receipt "$receipt"
  )
  if [[ "$mode" == fixture ]]; then
    collector+=(--fixture-input "$FIXTURE_INPUT" --generated-at "$GENERATED_AT" --accept-synthetic)
  fi

  if "${collector[@]}"; then
    status=0
    successful_attempt="$attempt"
    break
  fi
  printf 'collection attempt %s failed\n' "$attempt" >&2
done
printf '{"status":"%s","attemptLimit":%s,"successfulAttempt":%s}\n' \
  "$([[ $status -eq 0 ]] && printf succeeded || printf failed)" "$max_attempts" "$successful_attempt" \
  > "$RUN_ROOT/run-status.json"
exit "$status"
