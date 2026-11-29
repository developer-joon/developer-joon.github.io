# Operator benefit evidence v3 selection operations

This runbook covers Task 3 selection only. Never copy private inputs, selection rows, paths, or locators into public logs. Use already-held private data and independently supplied pins; this gate does not authorize data acquisition, network access, or any later workflow.

Ordinary CI reports the operator-only real-tree test as **SKIP**, not a pass. No private data or network is needed for the synthetic test. An operator may opt into the real-tree unittest by setting `PRIORITY_V3_RUN_REAL_GATE=1` and all variables listed below, then running `python3 -B -m unittest scripts.tests.test_operator_benefit_evidence_v3_real_gate -v`; missing paths or pins remain SKIP. The direct command below is the canonical production invocation. The CLI accepts only `inspect`, `build`, and `verify`. The `inspect` command creates no output package, temporary file, cache, bytecode, database row, or network request. Python is invoked with isolated mode and bytecode disabled.

The authority v5 manifest and assignment pins, aggregate v2 manifest and canonical-decisions pins, and all ten historical reviewer manifest pins must be independently supplied along with their exact roots. All digests are lowercase SHA-256. Historical source-review policy-v1 packages are accepted only inside this read-only selection boundary and only to recover `untrusted_priority_leads`; they remain rejected by the normal current source-review aggregator and confer no registry, candidate, import, or publication authority. The selector verifies the exact pinned trees and aggregate decision/rework parity, then rebinds each selected company-owned locator to authority-v5 canonical company+URL bytes. Treat any missing pin, failed validation, count mismatch, or unexpected output as a stop; do not repair or substitute the set. Record only the counts and digest.



From the repository root, with an external current-user-owned `0700` workspace, supply the exact private paths and independently obtained immutable pins. The input filesystem must be mounted `noatime` (including directories) to prevent read access from changing inode access times. Do not run on a mount where reads update access times: the selector cannot suppress those filesystem metadata updates. Use the following operator-only gate:

```bash
/usr/bin/python3 -I -B -s scripts/select-operator-benefit-evidence-v3.py inspect \
  --authority-root "$AUTHORITY_V5_ROOT" --authority-manifest-sha256 "$AUTHORITY_V5_MANIFEST_SHA256" --assignment-sha256 "$AUTHORITY_V5_ASSIGNMENT_SHA256" \
  --aggregate-root "$AGGREGATE_V2_ROOT" --aggregate-manifest-sha256 "$AGGREGATE_V2_MANIFEST_SHA256" --canonical-decisions-sha256 "$AGGREGATE_V2_CANONICAL_DECISIONS_SHA256" \
  --reviewer-00-root "$REVIEWER_V2_00_ROOT" --reviewer-00-manifest-sha256 "$REVIEWER_V2_00_MANIFEST_SHA256" \
  --reviewer-01-root "$REVIEWER_V2_01_ROOT" --reviewer-01-manifest-sha256 "$REVIEWER_V2_01_MANIFEST_SHA256" \
  --reviewer-02-root "$REVIEWER_V2_02_ROOT" --reviewer-02-manifest-sha256 "$REVIEWER_V2_02_MANIFEST_SHA256" \
  --reviewer-03-root "$REVIEWER_V2_03_ROOT" --reviewer-03-manifest-sha256 "$REVIEWER_V2_03_MANIFEST_SHA256" \
  --reviewer-04-root "$REVIEWER_V2_04_ROOT" --reviewer-04-manifest-sha256 "$REVIEWER_V2_04_MANIFEST_SHA256" \
  --reviewer-05-root "$REVIEWER_V2_05_ROOT" --reviewer-05-manifest-sha256 "$REVIEWER_V2_05_MANIFEST_SHA256" \
  --reviewer-06-root "$REVIEWER_V2_06_ROOT" --reviewer-06-manifest-sha256 "$REVIEWER_V2_06_MANIFEST_SHA256" \
  --reviewer-07-root "$REVIEWER_V2_07_ROOT" --reviewer-07-manifest-sha256 "$REVIEWER_V2_07_MANIFEST_SHA256" \
  --reviewer-08-root "$REVIEWER_V2_08_ROOT" --reviewer-08-manifest-sha256 "$REVIEWER_V2_08_MANIFEST_SHA256" \
  --reviewer-09-root "$REVIEWER_V2_09_ROOT" --reviewer-09-manifest-sha256 "$REVIEWER_V2_09_MANIFEST_SHA256"
```

Expected: exact 1205/235/970 counts and one selected-set digest, with no path or content in output. This gate is read-only and does not authorize acquisition.

The corresponding production `build` and `verify` invocations repeat every input. Run build first, compute the manifest pin as described below, then run verify:

```bash
/usr/bin/python3 -I -B -s scripts/select-operator-benefit-evidence-v3.py build --authority-root "$AUTHORITY_V5_ROOT" --authority-manifest-sha256 "$AUTHORITY_V5_MANIFEST_SHA256" --assignment-sha256 "$AUTHORITY_V5_ASSIGNMENT_SHA256" --aggregate-root "$AGGREGATE_V2_ROOT" --aggregate-manifest-sha256 "$AGGREGATE_V2_MANIFEST_SHA256" --canonical-decisions-sha256 "$AGGREGATE_V2_CANONICAL_DECISIONS_SHA256" --reviewer-00-root "$REVIEWER_V2_00_ROOT" --reviewer-00-manifest-sha256 "$REVIEWER_V2_00_MANIFEST_SHA256" --reviewer-01-root "$REVIEWER_V2_01_ROOT" --reviewer-01-manifest-sha256 "$REVIEWER_V2_01_MANIFEST_SHA256" --reviewer-02-root "$REVIEWER_V2_02_ROOT" --reviewer-02-manifest-sha256 "$REVIEWER_V2_02_MANIFEST_SHA256" --reviewer-03-root "$REVIEWER_V2_03_ROOT" --reviewer-03-manifest-sha256 "$REVIEWER_V2_03_MANIFEST_SHA256" --reviewer-04-root "$REVIEWER_V2_04_ROOT" --reviewer-04-manifest-sha256 "$REVIEWER_V2_04_MANIFEST_SHA256" --reviewer-05-root "$REVIEWER_V2_05_ROOT" --reviewer-05-manifest-sha256 "$REVIEWER_V2_05_MANIFEST_SHA256" --reviewer-06-root "$REVIEWER_V2_06_ROOT" --reviewer-06-manifest-sha256 "$REVIEWER_V2_06_MANIFEST_SHA256" --reviewer-07-root "$REVIEWER_V2_07_ROOT" --reviewer-07-manifest-sha256 "$REVIEWER_V2_07_MANIFEST_SHA256" --reviewer-08-root "$REVIEWER_V2_08_ROOT" --reviewer-08-manifest-sha256 "$REVIEWER_V2_08_MANIFEST_SHA256" --reviewer-09-root "$REVIEWER_V2_09_ROOT" --reviewer-09-manifest-sha256 "$REVIEWER_V2_09_MANIFEST_SHA256" --output-parent "$PRIORITY_V3_WORKSPACE" --output-leaf selection
/usr/bin/python3 -I -B -s scripts/select-operator-benefit-evidence-v3.py verify --authority-root "$AUTHORITY_V5_ROOT" --authority-manifest-sha256 "$AUTHORITY_V5_MANIFEST_SHA256" --assignment-sha256 "$AUTHORITY_V5_ASSIGNMENT_SHA256" --aggregate-root "$AGGREGATE_V2_ROOT" --aggregate-manifest-sha256 "$AGGREGATE_V2_MANIFEST_SHA256" --canonical-decisions-sha256 "$AGGREGATE_V2_CANONICAL_DECISIONS_SHA256" --reviewer-00-root "$REVIEWER_V2_00_ROOT" --reviewer-00-manifest-sha256 "$REVIEWER_V2_00_MANIFEST_SHA256" --reviewer-01-root "$REVIEWER_V2_01_ROOT" --reviewer-01-manifest-sha256 "$REVIEWER_V2_01_MANIFEST_SHA256" --reviewer-02-root "$REVIEWER_V2_02_ROOT" --reviewer-02-manifest-sha256 "$REVIEWER_V2_02_MANIFEST_SHA256" --reviewer-03-root "$REVIEWER_V2_03_ROOT" --reviewer-03-manifest-sha256 "$REVIEWER_V2_03_MANIFEST_SHA256" --reviewer-04-root "$REVIEWER_V2_04_ROOT" --reviewer-04-manifest-sha256 "$REVIEWER_V2_04_MANIFEST_SHA256" --reviewer-05-root "$REVIEWER_V2_05_ROOT" --reviewer-05-manifest-sha256 "$REVIEWER_V2_05_MANIFEST_SHA256" --reviewer-06-root "$REVIEWER_V2_06_ROOT" --reviewer-06-manifest-sha256 "$REVIEWER_V2_06_MANIFEST_SHA256" --reviewer-07-root "$REVIEWER_V2_07_ROOT" --reviewer-07-manifest-sha256 "$REVIEWER_V2_07_MANIFEST_SHA256" --reviewer-08-root "$REVIEWER_V2_08_ROOT" --reviewer-08-manifest-sha256 "$REVIEWER_V2_08_MANIFEST_SHA256" --reviewer-09-root "$REVIEWER_V2_09_ROOT" --reviewer-09-manifest-sha256 "$REVIEWER_V2_09_MANIFEST_SHA256" --selection-root "$PRIORITY_V3_WORKSPACE/selection" --selection-manifest-sha256 "$SELECTION_MANIFEST_SHA256"
```

After a successful build and before verify, independently compute `SELECTION_MANIFEST_SHA256` over the exact `manifest.json` bytes in the immutable selection directory (for example, using `sha256sum` in the external workspace). The current build output contains the selected-set digest and counts, not a manifest digest. Do not infer any historical input pin from package declarations. Verify reopens the historical inputs and the selection package against the external pins.

## Frozen controller handoff for candidates and review

The Task 10 controller has one caller-visible production handoff channel: `OPERATOR_PRIORITY_HANDOFF_ROOT`. It must be an absolute canonical current-UID-owned `0700` directory outside the repository and `PRIORITY_V3_WORKSPACE`. There is no root/path option and no second candidate or adjudication handoff root. The controller preserves the implemented Tasks 1–9 API by setting child-only `OPERATOR_PRIORITY_ADJUDICATION_ROOT` to this same validated value; callers must not export that compatibility alias to the controller. Pre-create current-UID-owned `0700` children `candidate`, `pins`, and `shard-00` through `shard-09`.

The only candidate/review leaves are:

```text
inputs.json
pins/inputs.sha256
candidate/paraphrases.jsonl
pins/paraphrases.sha256
candidate/review-decisions.jsonl
pins/review-decisions.sha256
```

Files are current-UID-owned regular `0600`, link count one, no symlink, and opened no-follow with stable descriptor checks. Pin files are canonical one-line 64-lowerhex plus LF, no-clobber records of caller-supplied pins. The controller never treats a digest it recomputed from a currently mutable handoff file as the caller pin.

`inputs.json` is canonical JSON with schema `operator-benefit-priority-candidate-inputs/v1`. It has exactly the top-level keys `schema`, `retained`, `public_leads`, `company_index`, `source_registry`, `priority_selection`, `priority_registry`, and `authority_shards`. Nested keys are fixed as follows:

```text
retained: root, manifest, batch_id, manifest_sha256
public_leads: path, sha256
company_index: path, sha256
source_registry: path, sha256
priority_selection: root, sha256
priority_registry: path, sha256
authority_shards[]: shard_id, package_root, package_sha256, authority_row_ledger_sha256
```

No key may be omitted or added. `authority_shards` has exactly ten entries byte-sorted by `shard_id`, with the exact IDs `00` through `09` in that order. Missing, duplicate, extra, and reordered entries all fail. Each entry names the exact sealed authority-package root and exact caller-owned package-tree and row-ledger pins for its ID. Every path is absolute, canonical, external to the repository and handoff root, and each target is independently safe-opened and verified against its exact caller-owned 64-lowerhex pin. A self-consistent package/manifest rewrite still fails its external package-tree or row-ledger pin. The controller does not derive those pins from package declarations.

After aggregate verification and after installing `inputs.json` plus its out-of-band `pins/inputs.sha256`, the exact candidate/review sequence is:

```bash
/usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py candidate-input-init
# A distinct producer edits only candidate/paraphrases.jsonl and supplies PARAPHRASES_SHA256 out of band.
readonly PARAPHRASES_SHA256
/usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py candidate-input-seal --input-sha256 "$PARAPHRASES_SHA256"
/usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py candidate-review-init
# A distinct reviewer edits only candidate/review-decisions.jsonl and supplies REVIEW_DECISIONS_SHA256 out of band.
readonly REVIEW_DECISIONS_SHA256
/usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py candidate-review-seal --decision-sha256 "$REVIEW_DECISIONS_SHA256"
/usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py import
/usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py verify-handoff
```

Both init commands emit reject-by-default drafts only. They never seal. Both seal commands require their external pin, preserve the handoff input, reject an existing output, and use only controller-constructed argv for the existing candidate/review/import CLIs. Producer and reviewer identities are fixed and must differ. Do not add an arbitrary command, executable, argv, path, status, or role field to this channel.

## Local v3 import boundary

The v3 bundle adds exactly `private-envelope.jsonl` to the public-v1 artifact set. `SHA256SUMS` covers that file and every public artifact. The local apply-envelope builder validates the four exact authority pins (`priority_selection_sha256`, `priority_registry_sha256`, `evidence_authority_package_sha256`, and `evidence_authority_row_sha256`) with the rest of each row's private custody bindings. Those bindings are transit-only: they are never copied into reviewed items, publications, publication sources, RPC responses, persisted public rows, or UI payloads. The local importer revalidates the v3 envelope and presents only the unchanged public-v1 projection to the existing database import RPC.

Dry-run, apply, and reconciliation remain local-only. They do not authorize a hosted migration, hosted import, network request, push, pull request, merge, deployment, or production release.

## Release and revision gate

The fixed `${OPERATOR_PRIORITY_HANDOFF_ROOT}/release/descriptor.json` uses schema `operator-benefit-v3-release-execution/v1` and exactly these keys: `schema`, `workspace_root`, `handoff_root`, `inputs_sha256`, `head`, `rpc`, and `dom`. The two proof leaves contain only `path` and `sha256`. Do not copy selection, package, candidate, review, import, local-result, count, or status declarations into this descriptor. Those authorities remain under the exact externally pinned handoff `inputs.json`, including all ten package roots, package-tree pins, and row-ledger pins. The descriptor's full 40-lowerhex `head` and descriptor digest must be supplied from independent review; an ordinary CLI may discover the current HEAD for routing, but that discovery is not review authority and must not replace or repin the descriptor head.

The release verifier accepts only the bounded priority lane: baseline v2 count `1205`, selected and adjudicated priority count `235`, unselected rework count `970`, and `full_v2_completion=false`. Before opening the descriptor, immediately before starting Python, after Python exits, and after validating RPC and DOM, it requires `git rev-parse HEAD` to equal that independently reviewed descriptor head and `git status --porcelain=v1 -z --untracked-files=all` to be exactly empty. Modified tracked files and every untracked file block release evidence. Git and Python are pinned as canonical absolute executable identities, invoked with fixed argv, no shell, and allowlisted environments, and both identities are rechecked before success. Its isolated Python verifier reuses the Task 14 input loader, production aggregate reconstruction, candidate/review/import verification, and dry-run/apply/reconcile validators. Node then reopens the pinned RPC and DOM proofs and requires their canonical revision count and digest to match the DB-derived result. A missing or substituted package tree or pin fails even when substitute artifacts are internally consistent. The aggregate tree must contain no authority-row digest or raw evidence; public artifacts, persisted rows, RPC output, and DOM output must contain none of the four private pins or any private evidence/custody field. Business names remain sourced from the canonical 40,053-company table.

All external states are reported explicitly as `NOT RUN`: hosted migration, hosted import, push, pull request, merge, deployment, and production release. Any other state, any implication that the remaining 970 bindings are complete, any revision mismatch, any renamed digest leak, or any private value in a public surface fails closed.
