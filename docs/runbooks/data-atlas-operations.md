# Data Atlas collection and promotion operations

## Safety boundary and current state

The collector workflow writes raw provider responses only to the ephemeral runner workspace under mode-`0700` `RUN_ROOT`. Raw responses are never uploaded by this workflow. Durable raw retention is disabled until an approved external owner-private custody integration exists; ordinary GitHub Actions artifacts in this public repository are not owner-private custody.

Only the candidate, collection receipt, and sanitized `run-status.json` may be uploaded. Their Actions artifact access follows repository access and must not be described as intrinsically private. The workflow never writes repository or Pages content and never invokes a publisher, installer, commit, push, or deployment.

Public promotion is a separate operator action. It requires explicit approval of the reviewed candidate and then a separately invoked `scripts/publish-data-atlas-artifact.mjs` operation. Approval of collection, source rights, or an Actions run is not publication approval. The collector workflow contains no promotion operation.

Implemented collector adapters exist for:

- `company-employment` (OpenDART)
- `certifications` (HRDKorea)
- `apartments` (K-apt)

No service is currently operationally runnable. Operational readiness is **not** established merely because an adapter exists. The registered certifications/HRDKorea and apartments/K-apt adapters deliberately reject live mode in code preflight. Enabling either service requires code-level adapter readiness plus recorded credential, provider-schema, transport, and population closure evidence. A rights approval does not imply live collection readiness.

`company-employment` is blocked and is not selectable or runnable. It requires an identity ledger in approved owner-private custody with a digest pin, but this repository has no approved ledger provisioning transport or storage mechanism. Do not invent one and do not enable the service until that mechanism and its custody review exist.

`support-programs` is not scheduled and must not be scheduled because no adapter exists. `medical-costs` is not scheduled and must not be scheduled because no adapter exists; in addition, the HIRA provider-price source is rights-blocked. The narrower approved HIRA taxonomy decision does not authorize provider-price collection or make the service operationally ready.

## Trigger and schedule policy

The workflow encodes the eventual service-specific UTC policy:

| Service | Eventual schedule | Stale after | Minimum source secret | Current manual state |
| --- | --- | ---: | --- | --- |
| company-employment | daily, `17 2 * * *` | 2 days | `OPENDART_API_KEY` | blocked on private digest-pinned identity ledger provisioning |
| certifications | Monday, `31 3 * * 1` | 8 days | `DATA_GO_KR_SERVICE_KEY` | future target; live adapter code preflight blocks it |
| apartments | day 2 monthly, `47 4 2 * *` | 35 days | `DATA_GO_KR_SERVICE_KEY` | future target; live adapter code preflight blocks it |

These schedule events are inert policy placeholders only: **scheduled triggers do not execute live collection**. The collector job is limited to `workflow_dispatch`, one of the two selectable future services, and `readiness_approved=true`. That manual readiness acknowledgement cannot bypass code preflight, so both selectable services still fail closed. Enabling one requires the adapter and workflow to be deliberately revised after the required readiness evidence is recorded and reviewed.

For an approved manual run, supply the service and source observation date as strict UTC `YYYY-MM-DD`. The workflow establishes and exports one canonical mode-`0700` `RUN_ROOT` below `RUNNER_TEMP` before observation-date validation. It then rejects impossible, future, or stale dates before collection. `DATASET_VERSION` is `run-<workflow-run-id>-<observation-date>`.

The source API secret is attached only to the collection step. Checkout, status recording, and artifact upload do not inherit it. The collection step maps only the selected service's minimum secret to the adapter environment, never prints it, and removes the generic mapping before invoking the runner. Before every attempt, the runner computes the checked-out `data/data-atlas/sources.json` SHA-256 with `sha256sum`, validates 64 lowercase hexadecimal characters, and passes `--source-registry-sha256` and the isolated `--output-parent` to the collector.

## Collection and retry behavior

The workflow performs exactly three workflow-level attempts unless one succeeds earlier. Every attempt runs the production collector CLI. Inside that CLI, the service adapter's `verify_staged_candidate` checks the pre-render compiler candidate before raw, candidate, and receipt commit; collector exit 0 is the verified collection-candidate boundary. A pre-render candidate has no candidate-v1/finalization authority, so the final artifact verifier is never run at this pre-render stage. Collector failures preserve that attempt's isolated namespace, and the next attempt uses a new namespace:

- `$RUN_ROOT/attempts/N/run/raw/` — ephemeral runner-only raw responses; excluded from upload
- `$RUN_ROOT/attempts/N/candidates/$DATASET_VERSION/` — upload-eligible candidate
- `$RUN_ROOT/attempts/N/run/collection-receipt.json` — upload-eligible receipt
- `$RUN_ROOT/run-status.json` — sanitized upload-eligible status

The candidate is exactly `<output-parent>/<dataset-version>`. Raw and receipt keep the collector-required sibling layout under the attempt's `run` directory, but the artifact path selection names candidates and receipts explicitly and never names the attempt root or raw path. `if-no-files-found: error` remains enabled: the always-run status step guarantees a status file for invalid or stale input, while a genuine upload failure remains visible.

## Alerts and stale-data response

The Actions job summary and sanitized `run-status.json` are the configured per-run status surfaces; no third-party notification endpoint is configured. Treat **two consecutive failures** for the same service as a future operator alert policy. Cross-run counting and notification remain unimplemented operator policy, so the workflow does not claim automated consecutive-failure alerting.

Treat an observation older than the table's stale threshold, or dated in the future, as stale. The workflow fails closed before source calls, records sanitized stale status, and must not reuse an older candidate as if it were fresh.

## Explicit public promotion

Promotion must be conducted outside the collector workflow by an authorized operator after candidate review. Use the publisher's required candidate, public root, source registry, decision set, and receipt paths; first rehearse in an isolated root. The approval record must bind the exact candidate and source decisions. Only then invoke `scripts/publish-data-atlas-artifact.mjs`. Never promote raw responses or the collection receipt into Pages.

After publication, verify the active pointer and immutable version inventory. Promotion updates `active.json` with `current` and `previous`; it does not authorize broad cleanup.

## Public-version retention

Preserve the **three latest public versions**, plus every immutable version referenced by the `current` and `previous` pointers. Latest means chronological manifest `generatedAt`, with deterministic `datasetVersion` as the tie-breaker; directory names and workflow run-ID width are not ordering authority. Every immutable version must have a production-valid root `manifest.json` whose service and dataset version bind to its service root and directory. Any missing or malformed manifest fails the complete plan before deletion.

Preview cleanup; the default is dry-run:

```sh
node scripts/prune-data-atlas-versions.mjs --artifact-root /absolute/path/to/public/service
```

Apply only after reviewing the exact JSON plan:

```sh
node scripts/prune-data-atlas-versions.mjs --artifact-root /absolute/path/to/public/service --apply
```

`--apply` is the only mutation flag. The artifact root must be an explicit canonical absolute service root containing only `active.json` and immutable version directories when idle. Publisher and pruner operations serialize on the same owner-created service-root `.publish.lock`; the pruner acquires that exclusive no-follow/no-clobber lock before inspection and holds it through dry-run/apply evidence publication. A pre-existing lock blocks pruning without removing or changing that lock. This is cooperative serialization for reviewed tooling, not protection against arbitrary same-UID pathname mutation. The pruner fails closed on malformed pointers, unknown entries (other than its exact owned lock while running), symlinks, special files, missing pointer targets, out-of-root ambiguity, more than 100 versions, or aggregate traversal above 10,000 entries, 10,000 files, or 256 MiB. Retained versions are fully checked for forbidden links and unknown types but their inventories are discarded; only bounded deletion-candidate metadata is retained.

Deletion is not atomic across directories. Apply binds deletion to the exact inspected `active.json` bytes and revalidates the pointer plus service-root identity immediately before every version deletion. If the pointer changes, pruning stops before the next candidate is deleted and preserves the changed pointer. Success and failure use the bounded `data-atlas-pruner/v1` JSON/NDJSON protocol. If a completed deletion is followed by a pointer change, concurrent operator modification, or another failure, the failure record identifies completed versions and the failed version with `result: partial-indeterminate`; it never emits filesystem paths. The pruner preserves failed or foreign state and does not claim rollback. Re-run dry-run and reconcile the machine-readable evidence before any later apply.

Before apply, retain the dry-run output with the promotion evidence. After successful apply, rerun dry-run and verify an empty deletion list, all `current`/`previous` targets, and the three latest public versions.
