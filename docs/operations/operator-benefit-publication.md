# Operator benefit publication

This procedure requires an independently reviewed, exact clean Git HEAD. The Task 13 controller runs only fixed repository commands. Keep inputs, decisions, artifacts, evidence and approvals in private external custody; never place private data in the repository. `verify-operator-benefit-release.mjs` is synthetic only and does not validate real candidate artifacts. The custody and no-clobber controls address cooperating-process mistakes and accidental replacement; they are not a defense against an arbitrary process running as the same user.

Create a new, empty 0700 workspace outside the repository. Supply the same explicit arguments to each controller invocation. `--reviewed-head` is the reviewed 40-character commit, not a value discovered from the current checkout. Paths must be absolute, canonical and external; authority files must be owned by the operator, mode 0600, single-link regular files. Record SHA-256 pins for the manifest, leads, company index, registry and decisions independently. The complete common argument list is:

```bash
COMMON=(
  --workspace "$WORKSPACE" --reviewed-head "$REVIEWED_HEAD"
  --actor-id "$ACTOR_ID" --requested-at "$REQUESTED_AT"
  --retained-root "$RETAINED_ROOT" --retained-manifest "$RETAINED_MANIFEST"
  --retained-batch-id "$RETAINED_BATCH_ID" --public-leads "$PUBLIC_LEADS"
  --company-index "$COMPANY_INDEX" --source-registry "$SOURCE_REGISTRY"
  --retained-manifest-sha256 "$RETAINED_MANIFEST_SHA256"
  --public-leads-sha256 "$PUBLIC_LEADS_SHA256"
  --company-index-sha256 "$COMPANY_INDEX_SHA256"
  --source-registry-sha256 "$SOURCE_REGISTRY_SHA256"
  --decisions "$DECISIONS" --decisions-sha256 "$DECISIONS_SHA256"
  --producer-id "$PRODUCER_ID" --reviewer-id "$REVIEWER_ID" --reviewed-at "$REVIEWED_AT"
  --request-key "$REQUEST_KEY" --batch-id "$BATCH_ID"
  --reviewed-item-namespace "$REVIEWED_ITEM_NAMESPACE" --publication-namespace "$PUBLICATION_NAMESPACE"
)
```

Use the reviewed Python executable in isolated mode. The Node executable is fixed in the controller and must exist on the host. Do not pass command manifests, executable overrides, status literals, or extra child arguments. Each invocation checks the exact clean HEAD and immutable run metadata. It verifies completed stages again using fixed production dry-runs, checks artifact digests and selects the earliest missing stage. Any changed input, artifact, script or HEAD requires a new workspace and review. A failed or interrupted build may leave residue; preserve it and start a new workspace.

```bash
/usr/bin/python3 -I -B -s scripts/task13-operator-workflow.py candidate-dry-run "${COMMON[@]}"
/usr/bin/python3 -I -B -s scripts/task13-operator-workflow.py candidate-build "${COMMON[@]}"
/usr/bin/python3 -I -B -s scripts/task13-operator-workflow.py review-dry-run "${COMMON[@]}"
/usr/bin/python3 -I -B -s scripts/task13-operator-workflow.py review-build "${COMMON[@]}"
/usr/bin/python3 -I -B -s scripts/task13-operator-workflow.py import-dry-run "${COMMON[@]}"
/usr/bin/python3 -I -B -s scripts/task13-operator-workflow.py import-build "${COMMON[@]}"
```

The reviewer must be independent of the producer. Decisions must cover the candidate inventory and bind the reviewed candidate bytes. The production reviewer and importer validate the independent decisions, authorities, inventory and pins. No stage accepts a caller-supplied verifier.

After separately authorizing local database use, `local-import-dry-run` runs the fixed local importer. It writes private no-clobber evidence and a provenance ledger only after the importer reports successful transaction readback and verified rollback. Run `seal-local-dry-run` separately to seal the matching ledger and evidence. Stop and inspect the evidence. These commands can use local services and are not part of offline verification.

```bash
/usr/bin/python3 -I -B -s scripts/task13-operator-workflow.py local-import-dry-run "${COMMON[@]}"
/usr/bin/python3 -I -B -s scripts/task13-operator-workflow.py seal-local-dry-run "${COMMON[@]}"
```

**Local apply requires separate explicit user approval and is not run by this procedure.** After that approval, in a separate controller invocation use `approve-local-apply` with `--approval-parent` pointing to a distinct external 0700 directory on the same filesystem as the workspace. Approval binds the sealed intent and evidence and expires after 15 minutes. A separate `local-apply` invocation with the same arguments and approval parent consumes the one-time approval before dispatch; a durable consumed marker prevents replay. Any drift rejects. Preserve all evidence and residue on failures, particularly an ambiguous apply; do not retry an apply automatically. `reconcile` reruns the fixed importer dry-run and accepts only an exact replay with readback and rollback; it does not authorize an automatic retry. Hosted import and release require their own approvals and procedures.

## Final transitions — STOP unless newly authorized

The commands below are exact copy/paste controller commands, but documenting them is **not authorization**. Local apply is not currently approved. Do not run any block without a new, explicit approval for that transition. Use only the fixed controller; keep its output and evidence in private custody.

**STOP — approval creation. Not authorized by this runbook.** Only after a new explicit approval, create the one-time local-apply approval:

```bash
/usr/bin/python3 -I -B -s scripts/task13-operator-workflow.py approve-local-apply "${COMMON[@]}" --approval-parent "$APPROVAL_PARENT"
```

**STOP — local database apply. Not authorized by this runbook.** Only after the separately authorized approval command succeeds, run the exact apply command:

```bash
/usr/bin/python3 -I -B -s scripts/task13-operator-workflow.py local-apply "${COMMON[@]}" --approval-parent "$APPROVAL_PARENT"
```

**STOP — reconciliation after an ambiguous result. Not authorized by this runbook.** Preserve residue; do not retry apply. Only after a new explicit authorization to perform read-only reconciliation, run:

```bash
/usr/bin/python3 -I -B -s scripts/task13-operator-workflow.py reconcile "${COMMON[@]}"
```
