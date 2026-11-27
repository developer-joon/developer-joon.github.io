# Operator-reviewed benefit publication

This runbook operates the Task 3–12 pipeline. It does not authorize research, review, a database write, a hosted import, or a release. Real inputs, decisions, artifacts, command manifests, and evidence remain in mode-0700 external custody outside Git. Tracked fixtures and the Task 12 verifier are synthetic proof only.

## Authority and approval boundary

A public proposition has exactly one authority tier:

| Tier | Meaning | May this pipeline create it? |
|---|---|---|
| `official_verified` | Existing official evidence authority | No |
| `official_source_reviewed` | Independently reviewed company/public-agency source | Yes, only from `official_source_candidate` |
| `operator_reviewed` | Independently reviewed eligible third-party source | Yes, only from `operator_review_candidate` |
| `community_confirmed` | Existing community consensus authority | No |

The source registry establishes candidate eligibility, not publication approval. Publish only an atomic, concrete employer-provided action and its stated eligibility, location, amount, duration, or condition. Use a rights-safe paraphrase. A category, source title, generic culture statement, copied quote, retained statement, or inferred affiliate/workforce scope is not a proposition.

Private statements, quotes, response bodies, paths, source pointers, identities, decision details, private IDs, request IDs, batch IDs, and digests must not reach terminal output, Git, or public evidence. Public import artifacts may contain only validated contract fields. Every helper success/failure message is a fixed category; raw child output exists only in a no-clobber mode-0600 evidence file.

Each transition needs a separate recorded decision:

1. retained custody and caller-owned pins;
2. candidate dry-run and build;
3. independent decision and receipt;
4. public-only import dry-run and build;
5. Task 12 synthetic verification;
6. local Supabase preflight;
7. local importer dry-run and private inspection;
8. a new post-dry-run local apply approval;
9. local apply and persisted read-back;
10. hosted migration dry-run/apply, hosted import dry-run/apply, hosted public read-back, push, PR, merge, Pages, and production release—each separately.

The repository has an approved **local-only** importer. It has no hosted operator-benefit import command or hosted target binder. Do not adapt the local command, pass a hosted URL, call the SQL function manually, or imply hosted import is available.

## One reviewed controller

`scripts/task13-operator-workflow.py` is the sole namespace, metadata, stage-ledger, evidence-capture, resume, and apply-boundary implementation. The runbook orchestrates it; it does not reproduce filesystem or digest primitives in shell.

The controller:

- accepts only an `env -i` environment containing `HOME`, `TMPDIR`, `LANG`, and `LC_ALL`;
- invokes Git only as `/usr/bin/git` with system/user configuration disabled, then checks the independently supplied exact lowercase 40-hex `REVIEWED_HEAD` and a clean tree;
- validates canonical, non-symlink, current-UID 0700/0600 custody endpoints outside the repository;
- resolves and records every absolute reviewed executable once in immutable run metadata;
- catches all exceptions and emits only a fixed reason code—never a traceback, path, digest, argument, or private value;
- runs every verifier, importer, Supabase, Docker, `ss`, and cleanup child from a strict allowlist and captures combined stdout/stderr in a new 0600 private evidence file;
- creates no-clobber canonical JSON metadata, stage ledger, dry-run seal, and consumed approval evidence.

The clean bootstrap starts **before** Git discovery, path custody, hashing, or evidence work. Do not use `command -v`, a user `PATH`, a shebang, `python`, `node`, `git`, `realpath`, or `stat` before this boundary. Provision fixed absolute reviewed executable paths independently; the controller canonicalizes and freezes them. Bash startup files are never loaded and xtrace/verbose expansion is disabled.

```bash
set +x +v
set -euo pipefail
umask 077

# Supplied independently; never derive REVIEWED_HEAD from current HEAD.
: "${REPO_ROOT:?canonical reviewed repository root}"
: "${OPERATOR_CUSTODY_ROOT:?canonical external 0700 custody root}"
: "${PRIVATE_BOOT_HOME:?canonical external 0700 empty home}"
: "${PRIVATE_BOOT_TMPDIR:?canonical external 0700 scratch}"
: "${REVIEWED_HEAD:?independently supplied lowercase 40-hex SHA}"
: "${REVIEWED_HEAD_EVIDENCE:?external 0600 review handoff}"
: "${RUN_ID:?bounded run identifier}"
: "${RUN_MODE:?must be new or resume}"
case "$RUN_MODE" in new|resume) ;; *) printf '%s\n' 'run-mode:rejected' >&2; exit 1 ;; esac

# These are independently provisioned canonical executable paths, not PATH lookups.
: "${PYTHON_BIN:?absolute reviewed Python executable}"
: "${NODE_BIN:?absolute reviewed Node executable}"
: "${NPM_BIN:?absolute reviewed npm executable}"
: "${NPX_BIN:?absolute reviewed npx executable}"
: "${SUPABASE_BIN:?absolute repository-pinned Supabase executable}"
: "${SS_BIN:?absolute reviewed ss executable}"

TASK13_HELPER="$REPO_ROOT/scripts/task13-operator-workflow.py"
RUN_ROOT="$OPERATOR_CUSTODY_ROOT/runs/$RUN_ID"

COMMON_ARGS=(
  --repo-root "$REPO_ROOT"
  --custody-root "$OPERATOR_CUSTODY_ROOT"
  --run-id "$RUN_ID"
  --reviewed-head "$REVIEWED_HEAD"
  --head-evidence "$REVIEWED_HEAD_EVIDENCE"
  --authority "retained-manifest=$RETAINED_MANIFEST"
  --authority "public-leads=$PUBLIC_LEADS"
  --authority "company-index=$COMPANY_INDEX"
  --authority "source-registry=$SOURCE_REGISTRY"
  --tool "python=$PYTHON_BIN"
  --tool "node=$NODE_BIN"
  --tool "npm=$NPM_BIN"
  --tool "npx=$NPX_BIN"
  --tool "supabase=$SUPABASE_BIN"
  --tool "docker=/usr/bin/docker"
  --tool "bash=/usr/bin/bash"
  --tool "ss=$SS_BIN"
)

/usr/bin/env -i \
  HOME="$PRIVATE_BOOT_HOME" TMPDIR="$PRIVATE_BOOT_TMPDIR" LANG=C.UTF-8 LC_ALL=C.UTF-8 \
  "$PYTHON_BIN" "$TASK13_HELPER" namespace \
  --mode "$RUN_MODE" "${COMMON_ARGS[@]}" --verification-id "namespace-$RUN_MODE"
```

### `new` versus `resume`

`RUN_MODE=new` requires the exact run root to be absent. It atomically creates it at 0700, creates only the fixed empty custody directories, and publishes immutable `run-metadata.json` at 0600. No candidate, review, import, stage-ledger, dry-run, apply, or other evidence leaf may exist. Creation collision rejects; never delete or reuse the namespace.

`RUN_MODE=resume` requires that exact run root to be a current-UID, non-symlink 0700 directory. It validates the metadata file's exact schema and exact values: schema, UID, run ID, repository/custody roots, reviewed HEAD, head-evidence digest, complete authority paths/digests, and canonical tool paths. Unknown keys, changed bytes, changed tools, changed authority, changed HEAD, permissive modes, links, or extra mutable authority reject. Resume does **not** require all stage/evidence leaves absent.

For each existing stage, in order, resume validates its no-clobber ledger, exact fixed artifact path, complete artifact-tree digest, immutable metadata digest, exact upstream stage list, and verifier-command digest. It then executes that stage's recorded production verifier against the exact upstream paths and pins, capturing output privately. Only verified stages are reusable. It prints one fixed earliest boundary:

- `stage:candidate`—candidate is missing;
- `stage:review`—candidate is verified and receipt is missing;
- `stage:import`—candidate and receipt are verified and import is missing;
- `stage:local-dry-run`—all three stages are verified.

A ledger without its artifact, an artifact without its ledger, a gap before a later stage, verifier failure, or any byte/input change is `resume:rejected`. Allocate a new `RUN_ID`; changed candidate bytes always require fresh independent review. Preserve failed evidence and residue.

## Command manifests and private execution

A command manifest is a canonical 0600 JSON file with exactly one key:

```json
{"argv":["/absolute/reviewed/executable","exact","argument"]}
```

It remains outside Git. Its first item must resolve to an executable absolute path. Store exact production arguments and caller-owned digest pins in the manifest; never interpolate them through a shell. For each normal stage build, pre-author the stage's production verifier manifest:

- candidate: candidate compiler dry-run/recompute with the exact retained authority inputs and pins;
- review: review CLI dry-run with exact candidate, decision bytes/digest, actors, reviewed time, and authority pins;
- import: import builder dry-run with exact candidate, receipt, decision, and authority pins.

After the normal no-replace producer has published its fixed artifact, record it. `record-stage` reruns the production verifier before publishing the append-only ledger.

```bash
/usr/bin/env -i HOME="$PRIVATE_BOOT_HOME" TMPDIR="$PRIVATE_BOOT_TMPDIR" LANG=C.UTF-8 LC_ALL=C.UTF-8 \
  "$PYTHON_BIN" "$TASK13_HELPER" record-stage "${COMMON_ARGS[@]}" \
  --verification-id record-candidate --stage candidate \
  --artifact "$RUN_ROOT/candidates/candidate" \
  --verifier-command "$CANDIDATE_VERIFIER_COMMAND"

/usr/bin/env -i HOME="$PRIVATE_BOOT_HOME" TMPDIR="$PRIVATE_BOOT_TMPDIR" LANG=C.UTF-8 LC_ALL=C.UTF-8 \
  "$PYTHON_BIN" "$TASK13_HELPER" record-stage "${COMMON_ARGS[@]}" \
  --verification-id record-review --stage review \
  --artifact "$RUN_ROOT/reviews/receipt" \
  --verifier-command "$REVIEW_VERIFIER_COMMAND"

/usr/bin/env -i HOME="$PRIVATE_BOOT_HOME" TMPDIR="$PRIVATE_BOOT_TMPDIR" LANG=C.UTF-8 LC_ALL=C.UTF-8 \
  "$PYTHON_BIN" "$TASK13_HELPER" record-stage "${COMMON_ARGS[@]}" \
  --verification-id record-import --stage import \
  --artifact "$RUN_ROOT/imports/bundle" \
  --verifier-command "$IMPORT_VERIFIER_COMMAND"
```

Use `run-captured` for every other operational child. It creates the evidence leaf with `O_EXCL`, sends combined stdout/stderr only there, fsyncs it, and prints a fixed category. Never redirect a child directly to the terminal.

```bash
/usr/bin/env -i HOME="$PRIVATE_BOOT_HOME" TMPDIR="$PRIVATE_BOOT_TMPDIR" LANG=C.UTF-8 LC_ALL=C.UTF-8 \
  "$PYTHON_BIN" "$TASK13_HELPER" run-captured "${COMMON_ARGS[@]}" \
  --verification-id task12 --command "$TASK12_COMMAND" \
  --evidence "$RUN_ROOT/evidence/task12.log" --category task12
```

Prepare equivalent exact manifests and private evidence leaves for repository-pinned Supabase start/reset/test/lint, Task 5 compatibility, importer integration, Docker inspection, `ss`, and stop. The local command sequence remains:

1. `scripts/verify-operator-benefit-release.mjs` (synthetic chain only);
2. Supabase start and reset for this repository;
3. `supabase/tests/operator_benefit_task5_compatibility.sh`;
4. `supabase/tests/operator_benefit_importer_integration.sh`;
5. canonical database tests and DB lint;
6. real local importer dry-run;
7. only after the separate boundary below, real local importer apply.

The importer must continue to resolve only this repository's config, pinned CLI, `/usr/bin/docker`, `supabase_db_developer-joon-community-design`, loopback port `54322`, PostgreSQL 17, and pinned migration/catalog. `DATABASE_URL`, `DB_URL`, and libpq `PG*` target authority are absent. No hosted credentials or project variables enter the child allowlist.

## Complete candidate, review, and import contracts

The candidate compiler requires the complete retained manifest/root and caller-owned manifest/leads/company/registry pins. It rejects missing, extra, linked, special, changed, or undeclared members and never falls back to `domestic-10` or another known-good subset. Its dry-run is one strict aggregate JSON object with only `schema_version`, `status`, `counts`, `reason_counts`, and `digests`. The normal candidate inventory is:

- `candidate.json`
- `operator-publications.jsonl`
- `operator-publication-sources.jsonl`
- `source-registry.jsonl`
- `exclusions.json`
- sorted complete `SHA256SUMS`

Candidate status remains `pending_independent_review`.

The independent reviewer is a different actor from the producer and receives the immutable candidate plus permitted retained evidence. The fixed `decisions/decisions.json` leaf must be absent before authoring and a current-UID, single-link 0600 regular file afterward. It contains one decision per candidate and binds candidate/source digests. Approval requires entailment, exact entity scope, safe paraphrase, reviewed category/currentness, exact limitation matrix, and `REVIEWED_AT` after every bound source observation/check. Narrative approval is invalid.

The review inventory is `reviewed-decisions.jsonl`, `reviewer-receipt.json`, and `SHA256SUMS`. The import inventory is `import-batch.json`, `reviewed-items.jsonl`, `operator-publications.jsonl`, `operator-publication-sources.jsonl`, and `SHA256SUMS`. Import includes approved rows only, maps only the two allowed candidate authorities, and forbids retained quote/body/private-origin/path and business-identity fields.

## Local dry-run: terminal boundary

Create unique request/batch/namespaces in private custody and encode the exact production importer `--dry-run` argv in `$LOCAL_DRY_RUN_COMMAND`. The dry-run executes the RPC/read-back, rolls back, compares the full operator-publication snapshot, and verifies zero owned scratch residue.

This block has no apply command. It seals the exact evidence digest and immutable run-state digest, instructs private inspection, explicitly removes any inherited confirmation, and exits. Printed `STOP` is not executable approval.

```bash
set +x +v
set -euo pipefail
unset LOCAL_IMPORT_APPLY_CONFIRMATION

/usr/bin/env -i HOME="$PRIVATE_BOOT_HOME" TMPDIR="$PRIVATE_BOOT_TMPDIR" LANG=C.UTF-8 LC_ALL=C.UTF-8 \
  "$PYTHON_BIN" "$TASK13_HELPER" run-captured "${COMMON_ARGS[@]}" \
  --verification-id local-dry-run --command "$LOCAL_DRY_RUN_COMMAND" \
  --evidence "$RUN_ROOT/evidence/local-dry-run.log" --category local-import-dry-run

/usr/bin/env -i HOME="$PRIVATE_BOOT_HOME" TMPDIR="$PRIVATE_BOOT_TMPDIR" LANG=C.UTF-8 LC_ALL=C.UTF-8 \
  "$PYTHON_BIN" "$TASK13_HELPER" seal-dry-run "${COMMON_ARGS[@]}" \
  --verification-id seal-dry-run \
  --evidence "$RUN_ROOT/evidence/local-dry-run.log" --status verified-rollback

printf '%s\n' 'STOP: inspect private rollback/read-back evidence; apply requires a separate invocation'
unset LOCAL_IMPORT_APPLY_CONFIRMATION
exit 0
```

## Local apply: separate fresh invocation

After private inspection, an authorized operator creates a new current-UID, single-link 0600 approval file outside the run root. Its exact one-line content is `APPLY <RUN_ID> <sealed-dry-run-evidence-sha256>`. Do not export confirmation in an environment variable. A pre-existing `LOCAL_IMPORT_APPLY_CONFIRMATION` is rejected by the clean-environment gate and cannot authorize or reach apply.

Start a new shell invocation, reconstruct the exact common arguments, and encode the production importer `--apply` argv in a new canonical 0600 command manifest. `run-apply` revalidates exact HEAD, metadata, authorities, stage/run state, dry-run evidence digest/status, and command manifest. It atomically moves the fresh approval to a consumed no-clobber evidence leaf **before** dispatch, then captures apply output privately. Missing, stale, malformed, reused, or mismatched approval rejects without running the importer.

```bash
set +x +v
set -euo pipefail
unset LOCAL_IMPORT_APPLY_CONFIRMATION

/usr/bin/env -i HOME="$PRIVATE_BOOT_HOME" TMPDIR="$PRIVATE_BOOT_TMPDIR" LANG=C.UTF-8 LC_ALL=C.UTF-8 \
  "$PYTHON_BIN" "$TASK13_HELPER" run-apply "${COMMON_ARGS[@]}" \
  --verification-id apply-fresh \
  --command "$LOCAL_APPLY_COMMAND" \
  --confirmation-file "$FRESH_APPLY_APPROVAL_FILE" \
  --evidence "$RUN_ROOT/evidence/local-apply.log"
```

Apply requires exact request-owned rows in both directions before commit, an explicit commit marker, the same local identity/catalog, and fresh persisted receipt/batch/item/publication/source/event read-back.

| Exit | State | Required response |
|---:|---|---|
| `0` | verified rollback, or committed and fresh read-back verified | Continue only to a separately approved state. |
| `1` | definite precommit/tool/custody rejection | Prior verified state remains authoritative. |
| `2` | commit outcome indeterminate | Stop and reconcile the same request. |
| `3` | committed but fresh verification failed | Treat as possibly committed; reconcile. |
| `4` | committed/verified with cleanup residue | Preserve DB state; inspect owned residue. |
| `5` | no verified commit with cleanup residue | Preserve residue; do not claim clean rollback. |
| `6` | committed-unverified plus residue | Reconcile DB first, then residue. |
| `7` | indeterminate plus residue | Preserve all ambiguity and reconcile. |
| `130/143` | interrupted | Do not infer rollback; reconcile if dispatch may have begun. |

## Exact read-only reconciliation

For exits 2/3/6/7 or a signal after dispatch may have begun, preserve the same immutable candidate, review, and import roots and the exact same request key, batch ID, namespaces, authority/decision digests, reviewed time/actors, and pinned catalog. Do not mint IDs, rebuild artifacts, reset the database, or retry `--apply`.

Use `run-captured` with a new command manifest containing the production importer `--dry-run` and the unchanged exact arguments. The importer invokes the same idempotent RPC, accepts only `applied` or `replayed`, performs the full receipt/batch/reviewed-item/publication/source/event bidirectional read-back inside the transaction, rolls back, and compares the complete snapshot.

Only zero exit with private status `replayed` and full read-back is `reconciliation:verified-existing-state`. Dry-run status `applied`, nonzero, malformed/missing evidence, catalog/identity/custody drift, or residue is `reconciliation:still-ambiguous-stop`. Never retry apply until reconciliation is exact. There is no approved manual SQL/`psql` or separate ad-hoc reconciliation path.

Never delete an unknown stage, foreign replacement, database receipt, event, publication, or ambiguous residue to make a retry pass.

## Cleanup must continue and remain private

Cleanup uses separate exact command manifests and `run-captured` evidence leaves. Keep `set +e` only around the fixed cleanup calls so a stop failure does not prevent Docker and port checks. Preserve each status, continue all required checks, then emit only one fixed category. Raw stop, Docker, and `ss` output stays private.

```bash
set +e
/usr/bin/env -i HOME="$PRIVATE_BOOT_HOME" TMPDIR="$PRIVATE_BOOT_TMPDIR" LANG=C.UTF-8 LC_ALL=C.UTF-8 \
  "$PYTHON_BIN" "$TASK13_HELPER" run-captured "${COMMON_ARGS[@]}" --verification-id cleanup-stop \
  --command "$SUPABASE_STOP_COMMAND" --evidence "$RUN_ROOT/evidence/cleanup-stop.log" --category cleanup-stop
stop_status=$?
/usr/bin/env -i HOME="$PRIVATE_BOOT_HOME" TMPDIR="$PRIVATE_BOOT_TMPDIR" LANG=C.UTF-8 LC_ALL=C.UTF-8 \
  "$PYTHON_BIN" "$TASK13_HELPER" run-captured "${COMMON_ARGS[@]}" --verification-id cleanup-docker \
  --command "$DOCKER_INSPECT_COMMAND" --evidence "$RUN_ROOT/evidence/cleanup-docker.log" --category cleanup-docker
docker_status=$?
/usr/bin/env -i HOME="$PRIVATE_BOOT_HOME" TMPDIR="$PRIVATE_BOOT_TMPDIR" LANG=C.UTF-8 LC_ALL=C.UTF-8 \
  "$PYTHON_BIN" "$TASK13_HELPER" run-captured "${COMMON_ARGS[@]}" --verification-id cleanup-ports \
  --command "$SS_PORT_CHECK_COMMAND" --evidence "$RUN_ROOT/evidence/cleanup-ports.log" --category cleanup-ports
ports_status=$?
set -e
if (( stop_status || docker_status || ports_status )); then
  printf '%s\n' 'cleanup:rejected' >&2
  exit 1
fi
printf '%s\n' 'cleanup:verified'
```

The Docker check must assert the exact local database container is absent. The `ss` check must assert ports 54321–54324 are not listening. Do not remove ambiguous or foreign residue. No general cleanup tool is approved.

## Replace, withdraw, rollback, and release handoff

The SQL contract models append-only `approve`, `replace`, and `withdraw`, adjacent revision lineage, immutable reviewed fields/sources/receipts/events, and forward fixes. The current envelope/importer accepts only `approve`; replace and withdraw remain operationally unavailable. Do not call `apply_operator_benefit_import_v1` manually or update tables by hand.

There is no destructive database rollback. Before commit, transaction failure preserves the prior verified state. After ambiguity, reconcile the exact request. After a verified but incorrect commit, disable cutover/writes as applicable, preserve evidence, and forward-fix through a new candidate, new bytes, fresh independent review, and a supported audited transition.

Task 14 freezes an exact committed HEAD. The external handoff records that HEAD/base, migration hashes, restricted artifact digests, aggregate counts, exact fixed command categories, local dry-run/apply/read-back state, and every unexecuted layer as `NOT RUN`. No tracked commit may follow without rerunning revision-bound verification on the new HEAD. If browser, local HTTP, hosted target, NTS canary, production canary, or sentinel execution is outside authorization, the composite release remains **NOT RUN / NO-GO**.

## Approval matrix

| Layer | Separate recorded approval | Current command/status |
|---|---|---|
| candidate generation | yes | local restricted custody |
| independent review decision/receipt | yes, different reviewer | production review CLI |
| public import build | yes | production import builder; no DB write |
| local verification | yes | Task 12 + DB suites |
| local data dry-run | yes | local importer only |
| local data apply | new post-dry-run one-shot file | separate `run-apply` invocation |
| remote push / PR / merge | each separate | not performed here |
| hosted migration dry-run/apply | target-specific approvals | community release procedure |
| NTS canary | consent/identity/terms approval | not authorized here |
| hosted operator import dry-run/apply | separate approvals | **unavailable: no approved command** |
| hosted public read-back | target-specific approval | only after authorized import |
| Pages deploy | exact-SHA approval | `.github/workflows/jekyll.yml` only |
| production release/canary | separate approvals | absent sentinel remains no-go |

Approval at one row authorizes only that row. No local test result is an approval claim.
