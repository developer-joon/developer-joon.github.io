# Operator-benefit Evidence Authority v3 Implementation Plan

> **For Hermes:** Use `subagent-driven-development` to implement this plan task-by-task. For every task, run a spec-compliance review first and a code/security-quality review second. Resolve both reviews before starting the next task.

**Goal:** Build an immutable, evidence-bound v3 authority lane for exactly 235 untrusted company-owned priority leads selected from the 1,205-binding aggregate-v2 baseline, then compile and independently review paraphrase-only candidates and locally apply only fully gated rows.

**Architecture:** Add a new revisioned selector, bounded HTTPS acquisition package, independent evidence adjudicator, and neutral priority-lane aggregator. Preserve v2 unchanged. Keep exceptional full-response snapshots private and derive a digest/enums-only priority registry; enforce the current import schema’s exact public-field allowlist at import. Bind the existing candidate/reviewer/import pipeline to exact v3 evidence authority before a local-only Supabase dry-run/apply/read-back.

**Tech stack:** Python 3.14 standard library and `unittest`; existing canonical JSON/custody helpers; Node.js 24 ESM importer tests; local Supabase/PostgreSQL; tracked synthetic fixtures; external `0700`/`0600` private custody.

**Scope boundary:** Implementation may use credential-free public HTTPS only during explicit acquisition runs and local Supabase only during explicit local DB tasks. It must not use browser login, hosted services, a hosted database, arbitrary command manifests, hosted migration/import, push, PR, merge, deploy, or production release. The user has authorized local DB apply only for rows that pass every authority and candidate-review gate.

**Terminology:** “235” always means untrusted priority leads selected by exact digest. Do not call them approved, official, or verified. “Complete” without qualification is prohibited; use “priority-lane exact union complete” or “full-v2 completion,” and keep the latter false.

---

## Frozen contracts to implement

### Revision and population

- Preserve `operator-benefit-source-review-aggregate-v2`, all v2 packages, and the 1,205-row audit unchanged.
- New selection schema: `operator-benefit-priority-selection-v3`.
- New acquisition schema: `operator-benefit-evidence-acquisition-v3`.
- New authority schema: `operator-benefit-evidence-authority-v3`.
- New aggregate schema: `operator-benefit-priority-source-aggregate-v3`.
- New public registry schema: `operator-benefit-priority-source-registry-v3`.
- Exact counts: baseline `1205`, selected `235`, unselected unchanged rework/discovery `970`.
- Selection status: `untrusted_priority_leads`.
- Public aggregate field: `full_v2_completion: false` always for this revision.

### Roles

- Acquisition observer and evidence adjudicator IDs are explicit bounded identifiers and must differ.
- The observer records transport and evidence bytes but cannot set authority fields.
- The adjudicator independently reopens retained bytes and the separate transport receipt.
- Candidate reviewer remains independently bound after candidate compilation.

### Evidence

The fetch is transient by default. A row can become permitting only when an exact claim-specific retention-policy decision permits a private snapshot. Then retain and verify:

- the complete bounded response body bytes, exceptionally and only in this exact 235 lane;
- deterministic normalized extraction bytes/digest and extraction algorithm/version;
- exact original-body and normalized offsets/digests for benefit, legal-entity, ownership/public-agency, and rights evidence;
- response digest and separate transport receipt;
- canonical locator digest, checked-at, extraction algorithm/version;
- exact full-body snapshot and retention-policy bindings.

When snapshot permission is absent or the full bounded bytes cannot be retained, discard body and excerpts after transient classification and reject/rework. No unsigned/self-attested response digest, excerpt-only capture, or normalized extraction without the full source body is authority. Public quote remains false.

### Frozen bounds

- redirects `4`; DNS answers `16/host`; default HTTPS port `443` only;
- response headers `64 KiB` and `128` fields;
- compressed/wire `8 MiB`; decoded/decompressed `16 MiB`; expansion ratio `20:1`;
- connect `5s`; read idle `10s`; total `30s` starting before DNS;
- shard cumulative wire `128 MiB`; retained package `256 MiB`;
- exactly ten shards `00`–`09`, at most `25` rows each, deterministic counts `24,24,24,24,24,23,23,23,23,23` by `index % 10`;
- tree depth `8`; `128` entries/shard; `1024` aggregate entries;
- JSONL line `64 KiB`; scalar text `4,096` Unicode scalars and `16 KiB` UTF-8 unless fixed-format ID/digest/timestamp or URL; URL `2,048` UTF-8 bytes;
- content types exactly HTML, plain text, and PDF; PDF obeys the same byte, ratio, text, time, and package limits.

Overflow rejects rather than truncates. On timeout, parent signal, overflow, or child failure: close sockets/pipes, `SIGTERM` the fixed child process group, wait one second, `SIGKILL` survivors, drain 250 ms, prove group exit, and delete only the identity-checked unpublished stage. Preserve published/indeterminate artifacts for read-only reconciliation and fail separately if cleanup cannot be proved.

### Authority ceiling

A priority registry row requires all of:

- explicit exact-key v3 authority row;
- complete independent authority;
- zero flags and empty flag counts;
- zero blocked and duplicate occurrences;
- substantive 2xx credential-free HTTPS reachability;
- exact retained-span entailment;
- exact legal entity;
- `company_owned_page + exact_entity` or `public_agency_record + public_agency_exact_record`;
- separately adjudicated factual-paraphrase rights basis;
- `quote_publication_allowed: false`.

Third-party, group/affiliate/brand-only, public-access-only, unavailable rights, unverifiable bytes, login walls, non-substantive pages, and partial evidence are reject/rework.

### Schema-aware import and privacy

The priority registry and public pre-import candidate projection are digest/enums only. The reviewed import bundle uses exact allowlists from `operator-benefit-public-import-v1`: publication `candidate_id`, `company_id`, `category_id`, `title`, `description`, `eligibility_text`, `condition_text`, `currentness`, `limitation_codes`, `authority`; publication source `candidate_id`, `source_id`, `company_id`, `url`, `source_kind`, `ownership_scope`, `rights_status`, `record_digest`, `checked_at`; reviewed item `candidate_id`, `category`, `currentness`, `limitation_codes`, `final_authority`. The exact nonpublic import/apply-envelope bindings are `candidate_inventory_sha256`, `reviewed_candidate_digest`, `source_registry_input_sha256`, `source_binding_digest`, `decision_digest`, `decision_input_sha256`, `reviewer_receipt_sha256`, `review_inventory_sha256`, `producer_id`, `reviewer_id`, `reviewed_at`, `import_schema_version`, `priority_selection_sha256`, `priority_registry_sha256`, `evidence_authority_package_sha256`, and `evidence_authority_row_sha256`. The four v3 values are exact 64-character lowercase hexadecimal: selection-file pin, externally computed registry-file pin, externally computed sealed authority-package-tree pin for that item's shard, and the row-ledger digest recomputed over the digest-free canonical authority row. The candidate/review/import nonpublic envelope is the first artifact that carries all four together. They are consumed for verification and omitted from persistence, public DB projections, RPC, DOM, public artifacts, and terminal output. No generic authority digest key, alias, wildcard, or exception is allowed. Recursively reject all other keys plus evidence text/excerpt/quote/body, response/transport data, private path/origin, and authority/reviewer IDs or digests outside that envelope. Business names come only from the canonical 40,053-company table, never v3 payloads. Terminal output is aggregate counts, fixed reason codes, and digests only and never prints environment values.

### Frozen acyclic digest lineage

| Pin | Exact hash scope | Where it may be recorded |
| --- | --- | --- |
| `priority_selection_sha256` | SHA-256 of exact `priority-selection.jsonl` canonical-JSONL bytes, including each LF and final LF | Selection manifest and later manifests/events; never as a selection-package self-digest |
| `evidence_authority_row_sha256` | SHA-256 of `canonical_json_bytes(authority_row)` with no digest field and no trailing LF | Separate binding-ID-sorted `authority-row-ledger.jsonl` only until candidate compilation; never in the authority row or anywhere in the aggregate output tree. Candidate compilation is the first later join and must reopen the externally pinned exact shard ledger. |
| `authority_row_ledger_sha256` | SHA-256 of exact ledger canonical-JSONL bytes, including each LF and final LF | Sealed authority manifest with exact row count, plus a caller-owned exact shard-ledger pin supplied independently to candidate compilation; aggregate outputs may carry this package-level pin/count but no ledger row or per-row digest |
| `evidence_authority_package_sha256` | After seal/read-back, SHA-256 of `b"operator-benefit-evidence-authority-v3-package\\0"` followed by bytewise-path-sorted records `path_utf8 + NUL + raw_sha256(file_bytes) + LF` for every published regular file, including manifest and checksums | Caller-owned external pin only; authority manifest must not contain it or any registry pin |
| `priority_registry_sha256` | After aggregate publication/read-back, SHA-256 of exact `priority-source-registry.jsonl` canonical-JSONL bytes, including each LF and final LF | External caller pin and optionally the aggregate manifest's registry-file digest; never in a registry row |

Lineage is `selection bytes → acquisition/snapshot + adjudication bytes → digest-free authority rows → row ledger → sealed authority package → external package and exact shard-ledger pins → aggregate/registry bytes with package-level pins only → external registry pin → candidate reopens the pinned shard ledger and row → candidate/review/import envelope`. The aggregate is never a per-row digest join. No placeholder/finalization rewrite is permitted. The controller computes each pin only after its stage is immutable and passes it to later fixed commands.

### Threat model

No-follow, exact-tree, ownership/mode, identity-stability, immutable pins, fsync, and atomic no-clobber publication address cooperating processes and accidental mutation. Do not claim defense against an arbitrary same-UID attacker.

---

## Task 1: Freeze the v3 wire contracts in a tracked synthetic fixture

**Objective:** Make every schema key, enum, bound, count, and privacy rule executable before production code exists.

**Files:**
- Create: `scripts/fixtures/operator-benefits-evidence-v3/selection-input.jsonl`
- Create: `scripts/fixtures/operator-benefits-evidence-v3/acquisition/manifest.json`
- Create: `scripts/fixtures/operator-benefits-evidence-v3/acquisition/transport-receipts.jsonl`
- Create: `scripts/fixtures/operator-benefits-evidence-v3/acquisition/evidence-records.jsonl`
- Create: `scripts/fixtures/operator-benefits-evidence-v3/adjudication-decisions.jsonl`
- Create: `scripts/fixtures/operator-benefits-evidence-v3/contracts.json`
- Create: `scripts/tests/test_operator_benefit_evidence_v3_contract.py`
- Create: `scripts/operator_benefits/evidence_v3_schema.py`

**Step 1 — RED: add exact fixture-contract tests**

Test exact keys; schema versions; enums; canonical JSON; duplicate-key rejection; lower SHA-256; canonical UTC timestamps; count reconciliation; role inequality; claim-specific snapshot-permission enum; full-body and deterministic-extraction bindings; exact original/normalized evidence purpose, offset, length, and digest fields; no-snapshot/no-retained-bytes invariant; quote publication fixed false; artifact-specific allowlists/recursive denials; the exact source/entity/rights policy matrix; and the exact four-field v3 private binding contract. Require the exact hash scopes in the frozen lineage table. Require digest-free authority rows, a separate binding-ID-sorted row ledger, authority manifests with the selection/snapshot/adjudication inputs plus row-ledger digest/count but without package/registry pins, externally computed sealed package-tree pins, aggregate trees with package-level pins only, digest-free registry rows, and the first four-field join only in candidate/review/import nonpublic envelopes after reopening an externally pinned exact shard ledger. Reject uppercase/malformed pins, missing or wrong-shard package/ledger pins, row replay, self-digests, later-digest backreferences, every generic/renamed authority digest, and any per-row authority digest in any aggregate output, public registry/candidate projection, persisted/public DB projection, RPC fixture, or DOM fixture.

Include negative fixture cases generated in tests rather than committed private-looking files:

- a self-attested response digest with no retained byte binding;
- hostname-only entity assertion;
- group/affiliate ambiguity;
- public-access-only rights;
- third-party source kind;
- any key outside the exact artifact-specific allowlist, or any forbidden evidence/response/private-origin value in a public row;
- selected counts other than 235/970/1205.

Run:

```bash
python3 -m unittest scripts.tests.test_operator_benefit_evidence_v3_contract -v
```

Expected: FAIL because `evidence_v3_schema.py` and validators do not exist.

**Step 2 — GREEN: implement schema-only validators**

Implement exact-key dataclasses/validators and canonical serialization. Reuse `canonical_json_bytes`, strict JSON parsing, digest, identifier, and timestamp helpers from `scripts/operator_benefits/schema.py` without weakening existing contracts. Do not add network or filesystem behavior.

**Step 3 — verify focused tests**

```bash
python3 -m unittest scripts.tests.test_operator_benefit_evidence_v3_contract -v
```

Expected: PASS.

**Step 4 — two-stage review**

1. Spec review: compare every frozen contract above and the design’s authority ceiling to fixture assertions.
2. Quality/security review: inspect parser bounds, exact keys, canonicalization, and privacy recursion.

**Step 5 — commit**

```bash
git add scripts/fixtures/operator-benefits-evidence-v3 scripts/tests/test_operator_benefit_evidence_v3_contract.py scripts/operator_benefits/evidence_v3_schema.py
git commit -m "test: freeze evidence authority v3 contracts"
```

---

## Task 2: Select the exact 235 untrusted priority leads

**Objective:** Derive one immutable digest-selected priority set without treating aggregate-v2 claims as proof.

**Files:**
- Create: `scripts/operator_benefits/evidence_v3_selection.py`
- Create: `scripts/select-operator-benefit-evidence-v3.py`
- Create: `scripts/tests/test_operator_benefit_evidence_v3_selection.py`
- Modify: `scripts/fixtures/operator-benefits-evidence-v3/selection-input.jsonl`

**Step 1 — RED: selection and mutation tests**

Build synthetic aggregate/authority packages that exercise:

- selection only when aggregate-v2 says candidate eligible and company-owned;
- exact 235 private rows carry canonical padded RFC 4648 `canonical_url_utf8_b64`, `company_id_utf8_b64`, and `binding_material_b64` bytes reopened from the pinned authority-v5 shards, with binding material exactly `company_id_utf8 + NUL + canonical_url_utf8`;
- recomputation of authority-v5 `binding_id`, `binding_sha256`, and `source_url_sha256` from those exact UTF-8 bytes, rejecting every mismatch;
- exclusion of discovery-only and third-party rows;
- exact v2 authority binding resolution and input-binding digest;
- no trust transfer from claimed classification to v3 authority status;
- exact 1,205/235/970 production cardinality contract, parameterized smaller only for the tracked test fixture;
- stable UTF-8 byte ordering and ordered selected-set digest;
- missing/extra/duplicate/cross-bound rows;
- changed authority root/manifest/assignment, aggregate root/manifest/canonical-decisions, or any reviewer `00`–`09` root/manifest pin;
- v2 tree mutation and self-consistent manifest rewrite attempts;
- public output privacy and aggregate-only CLI output.

Run:

```bash
python3 -m unittest scripts.tests.test_operator_benefit_evidence_v3_selection -v
```

Expected: FAIL because selector code is absent.

**Step 2 — GREEN: implement read-only selection and immutable build**

CLI subcommands:

```text
inspect   # read-only; emits counts and selected-set digest only
build     # immutable no-clobber selection package
verify    # independently reopen package plus v2 roots/pins
```

Every subcommand requires `--authority-root`, `--authority-manifest-sha256`, `--assignment-sha256`, `--aggregate-root`, `--aggregate-manifest-sha256`, `--canonical-decisions-sha256`, and exactly ten ordered pairs `--reviewer-00-root/--reviewer-00-manifest-sha256` through `--reviewer-09-root/--reviewer-09-manifest-sha256`. `build` additionally requires `--output-parent` and `--output-leaf`; `verify` additionally requires `--selection-root` and `--selection-manifest-sha256`. No subcommand may make any pin optional or derive it from package bytes. Do not accept executables, command manifests, plugins, arbitrary schemas, or caller-supplied status values. The private package contains only locator-bearing `priority-selection.jsonl`, `manifest.json`, and `SHA256SUMS`, with exact tree verification and status `untrusted_priority_leads`; stdout remains counts/digests only.

**Step 3 — RED/GREEN publication tests**

Add tests for `0600` files, `0700` stage/output, symlink/hard-link/non-regular rejection, file-change detection, output-exists, concurrent no-clobber winner, owned-stage cleanup, fsync/read-back, and indeterminate publication.

Run focused tests until PASS:

```bash
python3 -m unittest scripts.tests.test_operator_benefit_evidence_v3_selection -v
```

**Step 4 — two-stage review and commit**

```bash
git add scripts/operator_benefits/evidence_v3_selection.py scripts/select-operator-benefit-evidence-v3.py scripts/tests/test_operator_benefit_evidence_v3_selection.py scripts/fixtures/operator-benefits-evidence-v3/selection-input.jsonl
git commit -m "feat: select 235 priority evidence leads"
```

---

## Task 3: Add the private real-tree read-only selection gate

**Objective:** Prove the real private baseline and selected digest without network, output package, temporary artifact, or mutation.

**Files:**
- Create: `scripts/tests/test_operator_benefit_evidence_v3_real_gate.py`
- Modify: `scripts/select-operator-benefit-evidence-v3.py`
- Create: `docs/operations/operator-benefit-evidence-v3.md`

**Step 1 — RED: prove `inspect` is side-effect free**

Use a temporary read-only synthetic tree. Snapshot inode metadata and recursive names before/after. Patch network and write primitives to fail if called. Parse stdout as an exact-key object containing `baseline_v2_binding_count`, `priority_selected_count`, `selected_set_sha256`, `status`, and `unselected_v2_rework_count`; require values 1205, 235, one 64-character lowercase SHA-256, `untrusted_priority_leads`, and 970 respectively.

The tracked test may substitute fixture counts behind an explicit test-only constructor; the production CLI constants remain 1205/235/970.

Run:

```bash
python3 -m unittest scripts.tests.test_operator_benefit_evidence_v3_real_gate -v
```

Expected: FAIL until inspect’s no-write path is isolated.

**Step 2 — GREEN: isolate a pure read-only gate**

The production real-tree invocation documented in the runbook must use externally supplied v2 pins and `inspect`. It writes no cache, bytecode, temp file, package, database row, or network request. Private-data absence is `SKIP`, not PASS, in ordinary CI.

**Step 3 — verify synthetic gate and inspect live help**

```bash
python3 scripts/select-operator-benefit-evidence-v3.py --help
python3 -m unittest scripts.tests.test_operator_benefit_evidence_v3_real_gate -v
```

Expected: help lists only `inspect`, `build`, `verify`; test PASS.

**Step 4 — operator-only real gate**

Run from a `0700` external workspace with exact real paths/pins:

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

The corresponding production `build` and `verify` invocations are also frozen; they repeat every input rather than trusting the selection package:

```bash
/usr/bin/python3 -I -B -s scripts/select-operator-benefit-evidence-v3.py build --authority-root "$AUTHORITY_V5_ROOT" --authority-manifest-sha256 "$AUTHORITY_V5_MANIFEST_SHA256" --assignment-sha256 "$AUTHORITY_V5_ASSIGNMENT_SHA256" --aggregate-root "$AGGREGATE_V2_ROOT" --aggregate-manifest-sha256 "$AGGREGATE_V2_MANIFEST_SHA256" --canonical-decisions-sha256 "$AGGREGATE_V2_CANONICAL_DECISIONS_SHA256" --reviewer-00-root "$REVIEWER_V2_00_ROOT" --reviewer-00-manifest-sha256 "$REVIEWER_V2_00_MANIFEST_SHA256" --reviewer-01-root "$REVIEWER_V2_01_ROOT" --reviewer-01-manifest-sha256 "$REVIEWER_V2_01_MANIFEST_SHA256" --reviewer-02-root "$REVIEWER_V2_02_ROOT" --reviewer-02-manifest-sha256 "$REVIEWER_V2_02_MANIFEST_SHA256" --reviewer-03-root "$REVIEWER_V2_03_ROOT" --reviewer-03-manifest-sha256 "$REVIEWER_V2_03_MANIFEST_SHA256" --reviewer-04-root "$REVIEWER_V2_04_ROOT" --reviewer-04-manifest-sha256 "$REVIEWER_V2_04_MANIFEST_SHA256" --reviewer-05-root "$REVIEWER_V2_05_ROOT" --reviewer-05-manifest-sha256 "$REVIEWER_V2_05_MANIFEST_SHA256" --reviewer-06-root "$REVIEWER_V2_06_ROOT" --reviewer-06-manifest-sha256 "$REVIEWER_V2_06_MANIFEST_SHA256" --reviewer-07-root "$REVIEWER_V2_07_ROOT" --reviewer-07-manifest-sha256 "$REVIEWER_V2_07_MANIFEST_SHA256" --reviewer-08-root "$REVIEWER_V2_08_ROOT" --reviewer-08-manifest-sha256 "$REVIEWER_V2_08_MANIFEST_SHA256" --reviewer-09-root "$REVIEWER_V2_09_ROOT" --reviewer-09-manifest-sha256 "$REVIEWER_V2_09_MANIFEST_SHA256" --output-parent "$PRIORITY_V3_WORKSPACE" --output-leaf selection
/usr/bin/python3 -I -B -s scripts/select-operator-benefit-evidence-v3.py verify --authority-root "$AUTHORITY_V5_ROOT" --authority-manifest-sha256 "$AUTHORITY_V5_MANIFEST_SHA256" --assignment-sha256 "$AUTHORITY_V5_ASSIGNMENT_SHA256" --aggregate-root "$AGGREGATE_V2_ROOT" --aggregate-manifest-sha256 "$AGGREGATE_V2_MANIFEST_SHA256" --canonical-decisions-sha256 "$AGGREGATE_V2_CANONICAL_DECISIONS_SHA256" --reviewer-00-root "$REVIEWER_V2_00_ROOT" --reviewer-00-manifest-sha256 "$REVIEWER_V2_00_MANIFEST_SHA256" --reviewer-01-root "$REVIEWER_V2_01_ROOT" --reviewer-01-manifest-sha256 "$REVIEWER_V2_01_MANIFEST_SHA256" --reviewer-02-root "$REVIEWER_V2_02_ROOT" --reviewer-02-manifest-sha256 "$REVIEWER_V2_02_MANIFEST_SHA256" --reviewer-03-root "$REVIEWER_V2_03_ROOT" --reviewer-03-manifest-sha256 "$REVIEWER_V2_03_MANIFEST_SHA256" --reviewer-04-root "$REVIEWER_V2_04_ROOT" --reviewer-04-manifest-sha256 "$REVIEWER_V2_04_MANIFEST_SHA256" --reviewer-05-root "$REVIEWER_V2_05_ROOT" --reviewer-05-manifest-sha256 "$REVIEWER_V2_05_MANIFEST_SHA256" --reviewer-06-root "$REVIEWER_V2_06_ROOT" --reviewer-06-manifest-sha256 "$REVIEWER_V2_06_MANIFEST_SHA256" --reviewer-07-root "$REVIEWER_V2_07_ROOT" --reviewer-07-manifest-sha256 "$REVIEWER_V2_07_MANIFEST_SHA256" --reviewer-08-root "$REVIEWER_V2_08_ROOT" --reviewer-08-manifest-sha256 "$REVIEWER_V2_08_MANIFEST_SHA256" --reviewer-09-root "$REVIEWER_V2_09_ROOT" --reviewer-09-manifest-sha256 "$REVIEWER_V2_09_MANIFEST_SHA256" --selection-root "$PRIORITY_V3_WORKSPACE/selection" --selection-manifest-sha256 "$SELECTION_MANIFEST_SHA256"
```

The controller constructs these argv arrays itself and obtains `SELECTION_MANIFEST_SHA256` only from the digest-only successful build result; it never accepts that pin as an unverified package declaration.

**Step 5 — two-stage review and commit**

```bash
git add scripts/select-operator-benefit-evidence-v3.py scripts/tests/test_operator_benefit_evidence_v3_real_gate.py docs/operations/operator-benefit-evidence-v3.md
git commit -m "test: gate real priority selection read only"
```

---

## Task 4: Implement bounded credential-free HTTPS transport

**Objective:** Fetch only validated global HTTPS resources under strict redirect, content, size, and time ceilings.

**Files:**
- Create: `scripts/operator_benefits/evidence_v3_transport.py`
- Create: `scripts/tests/test_operator_benefit_evidence_v3_transport.py`
- Create: `scripts/tests/evidence_v3_https_server.py`

**Step 1 — RED: deterministic local TLS transport tests**

The synthetic server and injected resolver/connector must cover:

- valid 2xx HTML/plain/PDF cases;
- malformed URL, userinfo, fragment, IP literal, bad port;
- loopback/private/link-local/multicast/reserved/unspecified/documentation/CGNAT/non-global DNS answers;
- DNS rebinding between validation and connect;
- TLS hostname/SNI mismatch;
- cross-host safe redirect and every-hop revalidation;
- HTTPS downgrade, redirect loop, >4 redirects, credential-bearing redirect, and any non-default port;
- the exact Frozen bounds for DNS answers, headers/fields, wire/decoded bytes, 20:1 expansion, request/shard/package/tree/line/scalar/URL ceilings, and reject-on-overflow;
- unsupported/missing/ambiguous content type;
- connect/read-idle/total timeout with the total clock starting before DNS, plus process-group termination and cleanup-residue outcomes;
- login/consent/error shell and empty/non-substantive 2xx;
- no cookies, authorization, proxy command, browser, JavaScript, or credentials;
- stable fixed reason codes with no locator in errors.

Run:

```bash
python3 -m unittest scripts.tests.test_operator_benefit_evidence_v3_transport -v
```

Expected: FAIL because transport module is absent.

**Step 2 — GREEN: implement the minimal client**

Use only fixed standard-library operations. Resolve and validate each hop, connect to the validated address, preserve TLS hostname verification, stream with byte/time ceilings, and return bytes plus a categorical transport receipt. Do not persist inside this module.

**Step 3 — verify**

```bash
python3 -m unittest scripts.tests.test_operator_benefit_evidence_v3_transport -v
```

Expected: PASS without public network.

**Step 4 — two-stage review and commit**

```bash
git add scripts/operator_benefits/evidence_v3_transport.py scripts/tests/test_operator_benefit_evidence_v3_transport.py scripts/tests/evidence_v3_https_server.py
git commit -m "feat: bound evidence authority https transport"
```

---

## Task 5: Build and verify exceptional private snapshot packages

**Objective:** Fan out the 235 selected bindings, discard transient bodies by default, and retain an independently verifiable full bounded private snapshot plus transport receipt only when claim-specific policy permits it.

**Files:**
- Create: `scripts/operator_benefits/evidence_v3_acquisition.py`
- Create: `scripts/acquire-operator-benefit-evidence-v3.py`
- Create: `scripts/tests/test_operator_benefit_evidence_v3_acquisition.py`
- Modify: `scripts/fixtures/operator-benefits-evidence-v3/acquisition/*`

**Step 1 — RED: acquisition record tests**

Test:

- exact selection-row and selected-set binding;
- fixed deterministic shard assignment `00`–`09` with exact counts `24,24,24,24,24,23,23,23,23,23` and exact union;
- observer ID recording without authority fields;
- canonical locator digest, response digest, redirect receipt, checked-at, type/length, decoder/extractor version;
- exact retention-policy version and claim-specific private-snapshot decision;
- full bounded response bytes for every potentially permitting row and no excerpt-only retained artifact;
- deterministic normalized extraction, algorithm/version, digest, and exact original/normalized offsets and digests for benefit, entity, ownership/public-agency, and rights evidence;
- rejection when full response bytes cannot independently reproduce response, extraction, and evidence bindings;
- no snapshot permission means body and excerpts are discarded and the row is reject/rework;
- no authority disposition in observer output;
- exact private tree, modes, external pins, no-clobber publication, and aggregate-only stdout/stderr.

Run:

```bash
python3 -m unittest scripts.tests.test_operator_benefit_evidence_v3_acquisition -v
```

Expected: FAIL.

**Step 2 — GREEN: implement CLI commands**

CLI:

```text
acquire-shard  # network-enabled, one fixed selected shard
verify-shard   # network-free independent byte/package verification
```

`acquire-shard` accepts the immutable selection package, exact pin, shard ID, observer ID, exact retention-policy path/pin, and absent output leaf. It does not accept arbitrary headers, executables, commands, plugins, login data, or browser settings. It publishes `manifest.json`, `transport-receipts.jsonl`, `evidence-records.jsonl`, permitted full bounded response files, deterministic normalized extraction files, and `SHA256SUMS`. A reject/rework row publishes no body or excerpt file.

**Step 3 — RED/GREEN fanout and union tests**

Prove each of 235 synthetic binding IDs maps exactly once by `index % 10`; shard sizes are exactly `24,24,24,24,24,23,23,23,23,23`, sum to 235, and never exceed 25; retry uses a new leaf; and partial fanout cannot be called complete.

Run:

```bash
python3 -m unittest scripts.tests.test_operator_benefit_evidence_v3_acquisition -v
```

Expected: PASS.

**Step 4 — two-stage review and commit**

```bash
git add scripts/operator_benefits/evidence_v3_acquisition.py scripts/acquire-operator-benefit-evidence-v3.py scripts/tests/test_operator_benefit_evidence_v3_acquisition.py scripts/fixtures/operator-benefits-evidence-v3/acquisition
git commit -m "feat: acquire bounded priority evidence"
```

---

## Task 6: Add independent evidence adjudication and immutable authority packages

**Objective:** Let a distinct adjudicator establish the v3 authority ceiling only from independently reopened retained bytes and receipts.

**Files:**
- Create: `scripts/operator_benefits/evidence_v3_authority.py`
- Create: `scripts/adjudicate-operator-benefit-evidence-v3.py`
- Create: `scripts/tests/test_operator_benefit_evidence_v3_authority.py`
- Modify: `scripts/fixtures/operator-benefits-evidence-v3/adjudication-decisions.jsonl`

**Step 1 — RED: exact decision and ceiling tests**

Test reject-by-default skeleton generation and exact per-row decisions for:

- input selection/acquisition/evidence/receipt digests;
- distinct observer/adjudicator IDs;
- complete/pending/rework statuses;
- substantive 2xx reachability;
- exact span entailment;
- exact entity and public-agency exact record;
- group, affiliate, brand, regional entity, conflict, and unresolved rejection;
- company-owned/public-agency permitting pairs only;
- third-party exclusion from the lane;
- rights basis independently bound to evidence;
- public accessibility alone rejected;
- quote publication always false, including explicit quote permission;
- zero flags/counts/blocked/duplicates;
- missing retained byte, offset mismatch, normalized digest mismatch, response mismatch, or self-attested digest rejection;
- changed selection/acquisition pins and incomplete/duplicate/extra decision coverage;
- canonical authority rows contain no digest field; `authority-row-ledger.jsonl` is binding-ID sorted, maps each row ID to `sha256(canonical_json_bytes(row))`, and its exact canonical-JSONL digest/count are in the manifest;
- the authority manifest records selection, acquisition/snapshot, decision-input, and row-ledger pins/count only, and rejects either `evidence_authority_package_sha256` or `priority_registry_sha256`;
- fixed `${OPERATOR_PRIORITY_ADJUDICATION_ROOT}/shard-XX/draft.jsonl` and `decisions.jsonl` paths only; current-UID ownership, `0700` root/parent, regular `0600` decision file, link count one, no symlink, stable descriptor identity, exact shard assignment and 235-row selection union;
- init writes only a reject-by-default draft and can never seal; seal requires a distinct adjudicator and exact external 64-lowerhex decision pin, rejects changed bytes after pinning, preserves both handoff files unchanged, and never accepts or writes its own package pin;
- init/seal reruns and an existing authority output fail no-clobber rather than overwrite.

Run:

```bash
python3 -m unittest scripts.tests.test_operator_benefit_evidence_v3_authority -v
```

Expected: FAIL.

**Step 2 — GREEN: implement independent CLI**

The lower-level authority CLI has only these fixed operations:

```text
init --shard XX
seal --shard XX --decision-sha256 <64lowerhex>
verify --shard XX --decision-sha256 <64lowerhex> --evidence-authority-package-sha256 <64lowerhex>
```

Production Task 1–9 code reads the one absolute canonical restricted adjudication root from its existing `OPERATOR_PRIORITY_ADJUDICATION_ROOT` API. There is no root/path option and no caller-supplied command, executable, argv, decision manifest, output path, or role. Task 10 preserves that API by setting this child-only name to its already-validated caller-visible `OPERATOR_PRIORITY_HANDOFF_ROOT`; callers do not supply both names. Preflight requires the root and all ten fixed `shard-XX` parents already exist as canonical current-UID-owned `0700` directories. `init` writes only its absent `draft.jsonl` as a current-UID regular `0600`, single-link, reject-by-default skeleton for that shard. It never creates a parent or `decisions.jsonl`, seals, or writes under the authority output root.

The independent adjudicator, whose bounded identity differs from the acquisition observer, copies the draft to and completes exactly `${OPERATOR_PRIORITY_ADJUDICATION_ROOT}/shard-XX/decisions.jsonl`, preserves `draft.jsonl`, and returns the exact decision-file SHA-256 to the sealing caller. `seal` accepts that caller-owned pin only as `--decision-sha256`, opens the fixed decision file no-follow, checks current UID, `0600`, regular file, link count one, stable descriptor identity and unchanged pinned bytes, then validates exact-key decisions, exact shard assignment and selected 235 union, policy ceiling, receipts, retained evidence bytes, and role separation. It publishes and reads back the immutable package only at fixed leaf `authority/XX`; the manifest has the exact selection, acquisition/snapshot, decision-input, and row-ledger digest/count but no package or registry digest. After seal returns, the controller computes the frozen package-tree hash from the published bytes and invokes `verify` with both the original decision pin and that caller-owned `--evidence-authority-package-sha256`. The draft and decision input remain immutable audit custody after success or failure. Re-running init against an existing draft, the adjudicator attempting to replace an existing decision input, or seal targeting an existing authority leaf is a no-clobber failure; no operation silently succeeds by replacement.

The authority package contains digest-free canonical decisions/authority rows, private evidence bindings, the separate authority-row ledger, a public-safe registry projection candidate, manifest, and checksums. The ledger contains per-row `evidence_authority_row_sha256`; the manifest contains `priority_selection_sha256` and row-ledger digest/count. Neither contains `evidence_authority_package_sha256` or `priority_registry_sha256`. The builder derives permitting status mechanically; the adjudicator does not write a free-form “approved” field. No signing key or signature field is added.

**Step 3 — RED/GREEN immutable package tests**

Exercise exact tree, root/parent/file ownership and modes, link count, symlink/hard-link rejection, limits, no-follow, descriptor/file-change detection, external immutable decision pins, digest-free row plus separate-ledger recomputation, manifest exclusions, post-seal external package-tree hashing, package-pin mutation rejection, exact shard and 235-union assignment, distinct adjudicator identity, init-never-seals, immutable draft/decision preservation, atomic no-clobber, rerun/concurrent loser, authority read-back, and privacy of terminal output. Assert no generic authority digest, self-hash, later-registry backreference, or public occurrence of any of the four exact v3 private pins.

Run:

```bash
python3 -m unittest scripts.tests.test_operator_benefit_evidence_v3_authority -v
```

Expected: PASS.

**Step 4 — inspect real CLI syntax**

```bash
python3 scripts/adjudicate-operator-benefit-evidence-v3.py --help
python3 scripts/adjudicate-operator-benefit-evidence-v3.py init --help
python3 scripts/adjudicate-operator-benefit-evidence-v3.py seal --help
python3 scripts/adjudicate-operator-benefit-evidence-v3.py verify --help
```

Expected: exact shard plus the same external decision pin on seal/verify, and the externally computed package-tree pin on verify only; fixed handoff/output paths; no arbitrary root/path/command/executable/argv/manifest and no package-pin option on seal.

**Step 5 — two-stage review and commit**

```bash
git add scripts/operator_benefits/evidence_v3_authority.py scripts/adjudicate-operator-benefit-evidence-v3.py scripts/tests/test_operator_benefit_evidence_v3_authority.py scripts/fixtures/operator-benefits-evidence-v3/adjudication-decisions.jsonl
git commit -m "feat: adjudicate evidence authority independently"
```

---

## Task 7: Aggregate the exact 235 union into a separately named priority registry

**Objective:** Emit a neutral priority-lane aggregate without changing or claiming completion of the full v2 population.

**Files:**
- Create: `scripts/operator_benefits/evidence_v3_aggregate.py`
- Create: `scripts/aggregate-operator-benefit-evidence-v3.py`
- Create: `scripts/tests/test_operator_benefit_evidence_v3_aggregate.py`

**Step 1 — RED: exact-union and semantics tests**

Test:

- exact 10-shard union over 235 selected IDs;
- no missing, duplicate, extra, moved, or cross-selection rows;
- exact selection, acquisition, authority, observer, adjudicator, row-ledger, and caller-owned authority-package pins;
- permitting rows exactly equal rows satisfying the authority ceiling;
- third-party rows absent from priority registry;
- accepted/rejected/rework counts reconcile to 235;
- manifest declares baseline 1205, selected 235, unselected 970, and `full_v2_completion: false`;
- a partial 235 union emits progress/rework only and cannot publish a complete priority registry;
- no state change to v2 package or the other 970;
- canonical deterministic output under reordered package arguments;
- every file in the aggregate output tree—including canonical decisions, priority rework, reports, summaries, manifest, registry, and sidecars—contains neither the exact key `evidence_authority_row_sha256` nor any copied per-row authority-digest value or alias/mapping; `SHA256SUMS` remains ordinary aggregate-file checksum text and is not a row-digest transport exception;
- aggregate rows contain no row self-hash or private per-row v3 pin; the manifest may record the exact registry-file digest and package-level external authority-package and shard-ledger pins/counts without placing them inside the hashed registry bytes;
- post-publication `priority_registry_sha256` is recomputed over exact registry JSONL bytes and supplied externally to aggregate verify and every later command;
- public registry privacy and aggregate-only diagnostics.

Run:

```bash
python3 -m unittest scripts.tests.test_operator_benefit_evidence_v3_aggregate -v
```

Expected: FAIL.

**Step 2 — GREEN: implement neutral union**

Package inventory:

```text
manifest.json
canonical-decisions.jsonl       # private
priority-rework.jsonl           # private, digest/reason-code only
priority-source-registry.jsonl  # public-safe exact projection
aggregate-summary.json          # public-safe counts/digests
SHA256SUMS
```

Aggregate `build` requires the ten fixed shard/package-pin pairs and never derives a trusted pin from inside an authority package. It may verify and record each package-level external `evidence_authority_package_sha256` and `authority_row_ledger_sha256` plus ledger count, but it must not copy a ledger row, per-binding digest map, or per-row authority digest into any output. After immutable publication/read-back, the caller hashes the exact registry JSONL bytes. Aggregate `verify` requires that external `--priority-registry-sha256` and the same ten authority-package pins. Build does not accept a registry pin that does not exist yet, and verify never rewrites the aggregate.

The public registry contains opaque source binding IDs, canonical company IDs, source kind, exact entity scope, paraphrase policy/status, checked-at, and `quote_publication_allowed: false`. Registry rows do not self-hash. They contain no URL, name, text, quote, body, path, `priority_selection_sha256`, `priority_registry_sha256`, `evidence_authority_package_sha256`, `evidence_authority_row_sha256`, generic authority digest, or alias. More strongly, no aggregate output file may contain the exact row-digest key or a copied per-row authority-digest value. The aggregate manifest may record `sha256(priority-source-registry.jsonl exact bytes)` and the externally supplied package-level authority-package and shard-ledger pins because neither is a per-row digest and neither is in the registry-file hash scope. All four exact v3 bindings first meet only in later candidate/review/import nonpublic envelopes.

**Step 3 — RED/GREEN privacy scanner**

Recursively scan exact parsed keys and scalar values in **every** aggregate output, private or public, before publication and again after read-back. Seed mutation cases independently into nested arrays/objects in `canonical-decisions.jsonl`, `priority-rework.jsonl`, every report/summary, `manifest.json`, `priority-source-registry.jsonl`, and every structured sidecar: inject the exact key `evidence_authority_row_sha256`, inject a known ledger row-digest value under an unrelated key, inject a binding-to-row-digest mapping, and inject a generic/renamed alias. Each mutation must fail. Scan `SHA256SUMS` structurally as checksum text—validate that it lists only expected aggregate files and their recomputed file digests—but do not mistake ordinary checksum tokens for permission to transport a ledger value. Also scan keys and string values in CLI capture, including obfuscated URL/path/name/text key variants and overlong values. Verify errors expose fixed codes only.

**Step 4 — verify and commit**

```bash
python3 -m unittest scripts.tests.test_operator_benefit_evidence_v3_aggregate -v
git add scripts/operator_benefits/evidence_v3_aggregate.py scripts/aggregate-operator-benefit-evidence-v3.py scripts/tests/test_operator_benefit_evidence_v3_aggregate.py
git commit -m "feat: aggregate priority evidence authority"
```

---

## Task 8: Bind candidate custody and compilation to v3 evidence authority

**Objective:** Prevent candidate compilation unless each concrete paraphrase has an exact candidate-to-evidence authority binding.

**Files:**
- Modify: `scripts/operator_benefits/custody.py`
- Modify: `scripts/operator_benefits/candidates.py`
- Modify: `scripts/compile-operator-benefit-candidates.py`
- Modify: `scripts/tests/test_operator_benefit_custody.py`
- Modify: `scripts/tests/test_operator_benefit_candidates.py`
- Modify: `scripts/fixtures/operator-benefits-candidates/*`

**Step 1 — inventory downstream consumers before changing aliases**

```bash
git grep -n 'CustodyPins\|CandidateInputs\|source_registry_sha256\|compile_candidates' -- scripts
```

Record every typed/call-site consumer in the task notes. Update all of them; do not make new fields optional.

**Step 2 — RED: add v3 binding tests**

Require new pins/inputs:

- exact private `priority_registry_sha256` package/input pin;
- exact private `priority_selection_sha256` package/input pin;
- exact private externally supplied `evidence_authority_package_sha256` package-tree pin and independently supplied `authority_row_ledger_sha256` for the source's sealed authority shard; the compiler must reopen that exact ledger to obtain `evidence_authority_row_sha256` and recompute it over digest-free canonical row bytes;
- candidate observation to v2 binding and v3 authority row;
- retained statement digest to exact entailed-span evidence binding;
- source company ID parity;
- `paraphrase_allowed` and quote publication false.

Reject:

- v2-only registry rows;
- third-party or discovery rows;
- changed authority/evidence pins;
- any attempt to supply a per-row authority digest from the aggregate instead of reopening the externally pinned exact shard ledger, plus wrong-shard ledger pins, missing/duplicate ledger entries, changed ledger bytes, and ledger/manifest/package disagreement;
- original sentence or excerpt copied as title/description;
- category/title/generic prose and compound claims;
- source rebinding, company rebinding, affiliate scope, and cross-candidate replay;
- private URL/name/text/path in output or terminal protocol.

Run:

```bash
python3 -m unittest scripts.tests.test_operator_benefit_custody scripts.tests.test_operator_benefit_candidates -v
```

Expected: FAIL because v3 authority inputs are required by tests but unsupported.

**Step 3 — GREEN: make v3 registry mandatory for priority compilation**

Add a versioned v3 input path; do not silently reinterpret old v1 candidate inputs. The compiler accepts only an explicit producer-authored public paraphrase that is a concrete atomic employer action and differs from retained statement/excerpts under deterministic verbatim and normalized-span checks. It never generates text and never copies the original sentence.

The private candidate authority event/envelope is the first artifact to join exactly `priority_selection_sha256`, externally supplied `priority_registry_sha256`, the source shard's externally supplied `evidence_authority_package_sha256`, and its ledger-supplied per-item `evidence_authority_row_sha256`. The compiler accepts no per-row digest field or map from the aggregate. From the verified binding assignment it chooses the exact shard, independently reopens registry bytes and the sealed package tree, verifies the caller-owned `authority_row_ledger_sha256` against both exact ledger bytes and the sealed manifest, requires exactly one ledger entry for the binding, reopens the digest-free row, and recomputes the per-item digest before emitting that join. Keep the working candidate package private because it contains paraphrase text. Any public pre-import candidate projection is digest/enums only and contains no URL, name, evidence text, paraphrase text, quote, body, path, any of those four fields, or generic authority digest.

**Step 4 — verify and commit**

```bash
python3 -m unittest scripts.tests.test_operator_benefit_custody scripts.tests.test_operator_benefit_candidates -v
git add scripts/operator_benefits/custody.py scripts/operator_benefits/candidates.py scripts/compile-operator-benefit-candidates.py scripts/tests/test_operator_benefit_custody.py scripts/tests/test_operator_benefit_candidates.py scripts/fixtures/operator-benefits-candidates
git commit -m "feat: bind candidates to evidence authority v3"
```

---

## Task 9: Extend independent candidate review and import bindings

**Objective:** Require a second independent review of each exact paraphrase and preserve v3 evidence bindings through import.

**Files:**
- Modify: `scripts/operator_benefits/review.py`
- Modify: `scripts/review-operator-benefit-candidates.py`
- Modify: `scripts/operator_benefits/import_bundle.py`
- Modify: `scripts/build-operator-benefit-import.py`
- Modify: `scripts/tests/test_operator_benefit_review.py`
- Modify: `scripts/tests/test_operator_benefit_import.py`
- Modify: `scripts/fixtures/operator-benefits-candidates/review-decisions.synthetic.jsonl`

**Step 1 — RED: candidate review tests**

Require the reviewer to reopen candidate bytes, retained producer/evidence bytes, priority registry, the item's sealed v3 authority package, its row ledger, and caller-owned pins. The private per-item review event binds candidate digest, v2 binding, exact selection-file pin, externally supplied registry-file pin, externally supplied package-tree pin for the item's shard, ledger-supplied row digest, paraphrase, concrete action/category/scope, and decision under the exact four field names. The public receipt projection omits all four v3 pins.

Reject equal producer/candidate-reviewer IDs; missing/duplicate/unknown decisions; narrative-only approval; copied original sentence; changed evidence authority; source/company rebinding; and private content in receipts/logs.

Run:

```bash
python3 -m unittest scripts.tests.test_operator_benefit_review -v
```

Expected: FAIL.

**Step 2 — GREEN: extend independent review**

Keep evidence adjudicator and candidate reviewer as separate bounded identities in receipts. Approval of evidence authority is not candidate approval. Emit exact per-item decisions and a receipt package, with aggregate-only terminal output.

**Step 3 — RED: import builder tests**

Require each nonpublic import/apply envelope item to bind exact candidate and candidate-review decision plus the exact four named v3 fields: selection-file pin `priority_selection_sha256`, external registry-file pin `priority_registry_sha256`, external package-tree pin `evidence_authority_package_sha256` for that item's shard, and ledger-supplied canonical-row digest `evidence_authority_row_sha256`. Selection and registry pins are constant across the import; authority-package pins may differ by shard and must match each row's ledger/package membership. Reject any absent link, malformed/non-lowerhex/wrong-shard pin, row replay, changed paraphrase, private field outside the exact envelope, generic authority digest, third-party authority, quote flag, or count mismatch. Assert all four are absent from public bundle projections.

Run:

```bash
python3 -m unittest scripts.tests.test_operator_benefit_import -v
```

Expected: FAIL.

**Step 4 — GREEN: extend import builder and verify**

```bash
python3 -m unittest scripts.tests.test_operator_benefit_review scripts.tests.test_operator_benefit_import -v
```

Expected: PASS.

**Step 5 — two-stage review and commit**

```bash
git add scripts/operator_benefits/review.py scripts/review-operator-benefit-candidates.py scripts/operator_benefits/import_bundle.py scripts/build-operator-benefit-import.py scripts/tests/test_operator_benefit_review.py scripts/tests/test_operator_benefit_import.py scripts/fixtures/operator-benefits-candidates/review-decisions.synthetic.jsonl
git commit -m "feat: review and import evidence-bound candidates"
```

---

## Task 10: Add the fixed priority-authority workflow controller

**Objective:** Run the complete lane through one new fixed controller with no executable, argv, command-manifest, or free-form stage input.

**Files:**
- Create: `scripts/task14-priority-authority-workflow.py`
- Create: `scripts/task14-priority-authority-workflow.test.mjs`
- Modify: `docs/operations/operator-benefit-evidence-v3.md`

**Step 1 — RED: freeze commands and artifact conventions**

The only subcommands are exactly:

```text
preflight
select
acquire --shard XX
adjudication-init --shard XX
adjudication-seal --shard XX --decision-sha256 <64lowerhex>
aggregate
candidate-input-init
candidate-input-seal --input-sha256 <64lowerhex>
candidate-review-init
candidate-review-seal --decision-sha256 <64lowerhex>
import
local-dry-run
local-apply
reconcile
verify-handoff
```

`XX` is exactly `00`–`09`; every seal pin is exactly 64 lowercase hexadecimal characters; no other option accepts an arbitrary value. The controller hardcodes `/usr/bin/python3`, the repository-owned Python/Node scripts, and every argv constructor. It accepts no root/path/output option, `--executable`, generic `--arg`, manifest command, shell text, plugin, arbitrary status, or environment-selected script. Tasks 1–9 CLI APIs remain unchanged; the controller adapts the fixed handoff into their existing required arguments.

The controller accepts a `--workspace` option only under its explicit test harness; production reads `PRIORITY_V3_WORKSPACE`, an absolute canonical external `0700` private evidence root. The single caller-visible handoff root is the absolute canonical current-UID-owned external `0700` value of allowlisted `OPERATOR_PRIORITY_HANDOFF_ROOT`; it is outside both repository and workspace and can never be supplied on argv. For the unchanged Tasks 1–9 adjudication CLI only, the controller sets child `OPERATOR_PRIORITY_ADJUDICATION_ROOT` to this already-validated same value; that compatibility alias is not accepted from the caller environment. Its fixed children are `shard-XX/{draft,decisions}.jsonl`, `inputs.json`, `candidate/paraphrases.jsonl`, `candidate/review-decisions.jsonl`, and `pins/{inputs,paraphrases,review-decisions}.sha256`. The root, `candidate`, `pins`, and all ten `shard-XX` parents must already exist at preflight as current-UID-owned canonical `0700` directories. Evidence artifact leaves remain fixed: `selection`, `acquisition/XX`, `authority/XX`, `aggregate`, `candidate`, `review`, `import`, `local-dry-run`, `local-apply`, `reconcile`, and `handoff`. Every build targets an absent leaf and every downstream stage independently verifies upstream bytes first.

The only accepted production environment names are explicit private roots/pins: `PRIORITY_V3_WORKSPACE`; `OPERATOR_PRIORITY_HANDOFF_ROOT`; `AUTHORITY_V5_ROOT`, `AUTHORITY_V5_MANIFEST_SHA256`, `AUTHORITY_V5_ASSIGNMENT_SHA256`; `AGGREGATE_V2_ROOT`, `AGGREGATE_V2_MANIFEST_SHA256`, `AGGREGATE_V2_CANONICAL_DECISIONS_SHA256`; `REVIEWER_V2_00_ROOT`/`REVIEWER_V2_00_MANIFEST_SHA256` through `REVIEWER_V2_09_ROOT`/`REVIEWER_V2_09_MANIFEST_SHA256`; `RETENTION_POLICY_ROOT`, `RETENTION_POLICY_MANIFEST_SHA256`; and `LOCAL_SUPABASE_ENV_PATH`. Candidate retained/public/company/source-registry/selection/registry/authority paths and pins do not add environment names: they exist only in the fixed, externally pinned `inputs.json` contract. No role, command, status, executable, producer/reviewer decision pin, or caller-selected path comes from the environment. The controller freezes role IDs `priority-v3-observer`, `priority-v3-adjudicator`, `priority-v3-candidate-producer`, and `priority-v3-candidate-reviewer`; every seal requires the applicable author/reviewer identity and rejects equal producer/reviewer identity. The local env file is a canonical private `0600` path containing only the existing local importer's non-secret UUID/request namespaces; it may not contain a database URL or command. The controller never prints any environment value.

`inputs.json` is canonical JSON with schema `operator-benefit-priority-candidate-inputs/v1` and the exact top-level keys `schema`, `retained`, `public_leads`, `company_index`, `source_registry`, `priority_selection`, `priority_registry`, and `authority_shards`. `retained` has exactly `root`, `manifest`, `batch_id`, `manifest_sha256`; `public_leads`, `company_index`, `source_registry`, and `priority_registry` each have exactly `path`, `sha256`; `priority_selection` has exactly `root`, `sha256`. `authority_shards` has exactly ten entries byte-sorted by `shard_id`, with the exact IDs `00` through `09` in that order and no missing, duplicate, extra, or reordered entry. Each entry has exactly `shard_id`, `package_root`, `package_sha256`, `authority_row_ledger_sha256` and supplies the exact sealed authority-package root, caller-owned package-tree pin, and caller-owned row-ledger pin for that ID. The fixed `pins/inputs.sha256` is a caller-owned digest of the exact `inputs.json` bytes. All digests are 64-lowerhex. Every descriptor path is absolute, canonical, external, not under the repository or handoff root, and every file/directory is independently safe-opened and pin-verified with current-UID ownership, file `0600`/nlink-one/no-symlink/stable identity or directory `0700`. A package's own declaration cannot supply or repair its external package or ledger pin.

Test exact reviewed HEAD, exact tool identities, fixed script paths and argv, exact stage order, full selector pin surface on inspect/build/verify, role separation, immutable metadata, fixed cleanup semantics, no-clobber ledgers, and resumability only after independent re-verification. Test the single fixed handoff root and children, current-UID ownership, parent `0700`, input `0600`, regular/nlink-one/no-symlink/stable identity, exact shard assignment across 235, external immutable pins, changed-after-pin rejection, distinct identities, draft-only init, immutable draft/input preservation, and seal/output rerun no-clobber. Add four separate `authority_shards` mutation cases and require each to fail: one missing entry, one duplicate ID, one extra entry, and one reorder of otherwise valid `00`–`09` entries. Add mutation cases for every changed path or pin, a self-consistent authority-package rewrite under its old caller pin, repo-internal targets, a symlink at every input boundary, each omitted or extra `inputs.json` key, producer/reviewer identity equality, and producer/reviewer input mutation between init and seal. Also test the acyclic hash graph: selection-file pin before acquisition; digest-free rows before row ledger; no package/registry pin in authority manifests; authority package-tree and exact shard-ledger pins computed only after each seal; aggregate build consumes package-level pins but emits no per-row digest key/value; registry-file pin computed only after aggregate publication; candidate reopens the caller-pinned exact shard ledger and row before candidate/review/import consume all four without rewriting an earlier artifact. Reject draft auto-seal, placeholder/finalize modes, self-hashes, later-to-earlier backreferences, aggregate early joins, environment-name injection, arbitrary command/argv/status channels, and value leakage in stdout/stderr.

Run:

```bash
node --test scripts/task14-priority-authority-workflow.test.mjs
```

Expected: FAIL.

**Step 2 — GREEN: implement the fixed graph**

`preflight` invokes selector `inspect` with all 26 authority/aggregate/reviewer root-and-pin arguments and verifies the fixed adjudication root plus all ten existing current-UID-owned `0700` shard parents. `select` invokes selector `build` with the same 26 arguments plus fixed selection output, then recomputes `priority_selection_sha256` from exact immutable selection JSONL bytes and invokes selector `verify`; the manifest records that input pin but no package self-digest. `acquire --shard XX` invokes fixed acquisition build then verify for exactly that shard and retention-policy pin. `adjudication-init --shard XX` verifies selection/acquisition and writes only the fixed reject-by-default draft; it never reads decisions or seals. The independent adjudicator then copies/fills only fixed `decisions.jsonl` and hands its immutable SHA-256 to the caller. `adjudication-seal --shard XX --decision-sha256 <64lowerhex>` verifies the fixed input and external decision pin, seals only fixed `authority/XX`, computes `evidence_authority_package_sha256` and `authority_row_ledger_sha256` externally from the read-back immutable tree, runs authority verification with the decision/package pins and exact ledger closure, and preserves draft/input; seal never accepts or stores the package pin. `aggregate` invokes fixed aggregate build over all ten acquisition and sealed authority leaves with the ten external package pins, permits only package-level pins/counts in output, recursively proves no output contains a per-row authority-digest key/value, reads back the immutable aggregate, computes `priority_registry_sha256` over exact registry JSONL bytes, then invokes aggregate verify with that external pin. `candidate-input-init` verifies the fixed `inputs.json`/`pins/inputs.sha256` contract and every target, then writes only the absent reject-by-default `candidate/paraphrases.jsonl` template. A separately identified producer edits only that fixed file. `candidate-input-seal --input-sha256 <64lowerhex>` checks the out-of-band caller pin, records it at fixed `pins/paraphrases.sha256`, re-verifies all descriptors, constructs the existing candidate CLI's retained/public/company/source-registry/selection/registry/shard argv itself, reopens each pinned shard ledger and digest-free row, and publishes fixed `candidate`. `candidate-review-init` independently re-verifies that closure and writes only the absent reject-by-default `candidate/review-decisions.jsonl`. A distinct reviewer edits only that fixed file. `candidate-review-seal --decision-sha256 <64lowerhex>` checks the external pin, records it at fixed `pins/review-decisions.sha256`, rejects reviewer/producer identity equality, captures `reviewed_at` once from a trusted UTC clock (fixed only by the synthetic harness), invokes the existing review CLI with fixed argv, and publishes fixed `review`. `import` reuses the sealed receipt's exact `reviewed_at` and independently reopens all fixed inputs and pins before invoking the existing import CLI. No init command seals, and no seal command derives its caller pin from mutable input bytes. Local commands invoke only the repository-owned importer; `reconcile` is read-only and `verify-handoff` verifies every package and writes digest/count/state-only handoff bytes.

The fixed dependency DAG is `preflight → select bytes → selection pin → acquire[XX] → adjudication-init[XX] → independent decisions.jsonl[XX] + external decision pin → adjudication-seal[XX] → external authority-package pin[XX] + exact shard-ledger pin[XX] → authority-verify[XX] → aggregate build without row-digest projection → external registry pin → aggregate verify → caller-pinned inputs.json → candidate-input-init → independent producer paraphrases + external input pin → candidate-input-seal reopens pinned shard ledger/row → candidate-review-init → independent reviewer decisions + external decision pin → candidate-review-seal → import → local-dry-run → local-apply/reconcile → verify-handoff`. Acquisition shards may run concurrently only because their inputs are independent. A shard init starts only after that acquisition shard verifies; seal starts only after the independent fixed-path handoff passes preflight; aggregate starts only after all ten authority shards and external package pins verify and counts equal `24,24,24,24,24,23,23,23,23,23`. Candidate input init starts only after aggregate verification and valid `inputs.json`; each candidate/review seal starts only after its independent fixed-path handoff and caller pin verify. There is no draft auto-seal, placeholder field, finalization command, early aggregate join, or rewrite edge.

**Step 3 — verify actual help and tests**

```bash
/usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py --help
for command in preflight select acquire adjudication-init adjudication-seal aggregate candidate-input-init candidate-input-seal candidate-review-init candidate-review-seal import local-dry-run local-apply reconcile verify-handoff; do /usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py "$command" --help; done
node --test scripts/task14-priority-authority-workflow.test.mjs
```

Expected: only the frozen subcommands/options above and tests PASS.

**Step 4 — two-stage review and commit**

```bash
git add scripts/task14-priority-authority-workflow.py scripts/task14-priority-authority-workflow.test.mjs docs/operations/operator-benefit-evidence-v3.md
git commit -m "feat: orchestrate evidence authority v3"
```

---

## Task 11: Enforce v3 authority bindings in the local importer

**Objective:** Make local dry-run/apply/read-back reject any row not bound through the complete v3 and independent candidate-review chain.

**Dependency:** Task 10's sealed candidate and review leaves, fixed `inputs.json`, and all three caller-owned handoff pins must verify first. Task 11 does not read producer/reviewer paths from argv or environment and does not weaken or bypass Task 10.

**Files:**
- Modify: `scripts/apply-operator-benefit-import.mjs`
- Modify: `scripts/apply-operator-benefit-import.test.mjs`
- Modify: `scripts/operator-benefit-catalog.sql`
- Modify: `supabase/tests/operator_benefit_importer_integration.sh`
- Modify: `scripts/tests/test_operator_benefit_apply_envelope.py`
- Modify: `scripts/operator_benefits/apply_envelope.py`

**Step 1 — RED: importer preflight and privacy tests**

Require independent candidate, candidate-review, import, exact priority-registry bytes/external pin, and sealed v3 authority package trees/external pins. Reject hosted/non-loopback targets, arbitrary `DATABASE_URL`, project/port/container/migration mismatch, incomplete v3 links, `full_v2_completion: true`, third-party rows, and quote publication true. Validate exact schema-aware field sets: allow the named publication, publication-source, and reviewed-item fields frozen above; allow the frozen exact nonpublic envelope bindings only in transit, including selection-file pin `priority_selection_sha256`, external registry-file pin `priority_registry_sha256`, per-item shard package-tree pin `evidence_authority_package_sha256`, and ledger-supplied row digest `evidence_authority_row_sha256`; recursively reject every other field, every generic authority digest/alias, and all retained evidence, response/transport, private origin/path, and authority/reviewer data outside that envelope. Test malformed/uppercase/mismatched/wrong-shard package pins, per-item row replay, absent links, and mutation at each reopened package/ledger/row. Assert all four values are absent from persisted/public rows, public DB projections, RPC responses, and DOM fixtures and that business names are joined from the canonical 40,053-company table.

Run:

```bash
node --test scripts/apply-operator-benefit-import.test.mjs
python3 -m unittest scripts.tests.test_operator_benefit_apply_envelope -v
```

Expected: FAIL.

**Step 2 — GREEN: bind staging and SQL apply**

Extend the nonpublic staging/apply envelope with exactly `priority_selection_sha256`, `priority_registry_sha256`, `evidence_authority_package_sha256`, and `evidence_authority_row_sha256`, respectively the selection-file pin, external registry-file pin, external package-tree pin for the item's shard, and ledger-supplied digest of the digest-free canonical authority row. Preserve existing public publication fields (`title`, `description`, `eligibility_text`, `condition_text`) and permitted source metadata (`url`, `source_kind`, `ownership_scope`, `rights_status`, `record_digest`, `checked_at`). Database functions reopen and recheck registry/package/ledger/item/source closure and bidirectional staged-versus-persisted equality, consume but do not persist or return the four envelope bindings, reject generic authority digest/evidence/response/private fields, and source business names only from the canonical company table.

**Step 3 — RED/GREEN integration tests**

Test dry-run zero residue/rollback, apply, exact replay, changed payload, each malformed/missing/changed exact v3 pin, cross-item authority-row replay, generic authority digest rejection, late rollback, bidirectional read-back, public DB/RPC/DOM absence, and aggregate-only protocol output.

```bash
node --test scripts/apply-operator-benefit-import.test.mjs
python3 -m unittest scripts.tests.test_operator_benefit_apply_envelope -v
cd community-app
npm run db:test:operator-benefit-importer
cd ..
```

Expected: PASS with one positive `Tests=<n>` integration summary.

**Step 4 — two-stage review and commit**

```bash
git add scripts/apply-operator-benefit-import.mjs scripts/apply-operator-benefit-import.test.mjs scripts/operator-benefit-catalog.sql supabase/tests/operator_benefit_importer_integration.sh scripts/tests/test_operator_benefit_apply_envelope.py scripts/operator_benefits/apply_envelope.py
git commit -m "feat: apply evidence-bound benefits locally"
```

---

## Task 12: Add privacy and revision gates to the release verifier

**Objective:** Fail closed if any public artifact, log, protocol output, or DB projection leaks private evidence or loses revision bindings.

**Dependency:** Task 12 consumes Task 10's verified fixed candidate/review handoffs and Task 11's verified local envelope; it must fail if either dependency, `inputs.json`, or any fixed caller pin is absent or changed.

**Files:**
- Modify: `scripts/verify-operator-benefit-release.mjs`
- Modify: `scripts/verify-operator-benefit-release.test.mjs`
- Modify: `scripts/release-gate.mjs`
- Modify: `scripts/release-gate.test.mjs`

**Step 1 — RED: verifier mutation tests**

Require:

- exact selection→acquisition→adjudication→priority union→candidate→candidate review→import→DB bindings;
- exact 1205/235/970 reconciliation and `full_v2_completion: false`;
- zero third-party priority rows and quote publication false;
- digest/enums-only priority registry and pre-import public projections that omit the four exact v3 pins; exact schema allowlist in reviewed import/DB rows; exact nonpublic envelope bindings `priority_selection_sha256`, `priority_registry_sha256`, `evidence_authority_package_sha256`, and per-item `evidence_authority_row_sha256` consumed but never persisted/public or exposed by DB projection/RPC/DOM; no generic authority digest, retained evidence text/excerpts/quotes/bodies, response/transport data, private origin/path, or out-of-envelope authority/reviewer identifiers/digests; business names resolve only from the canonical 40,053-company table;
- exact positive test summary and no missing/duplicated/truncated/out-of-order stage evidence;
- an acyclic-lineage scan rejects any authority row containing its sibling digest, any authority manifest containing `evidence_authority_package_sha256` or `priority_registry_sha256`, the exact key `evidence_authority_row_sha256` or any known per-row authority-digest value/mapping anywhere in the recursively scanned aggregate tree (canonical decisions, rework, reports, summaries, manifest, registry, or sidecars), any candidate compiler path that does not reopen the externally pinned exact shard ledger, any placeholder/finalization field or command, and any edge from a later digest to an earlier artifact; checksum text is validated only as the expected aggregate-file checksum inventory and grants no exception for a row-digest transport;
- explicit `NOT RUN` states for hosted migration/import, push, PR, merge, deploy, and production release.

Run:

```bash
node --test scripts/verify-operator-benefit-release.test.mjs scripts/release-gate.test.mjs
```

Expected: FAIL.

**Step 2 — GREEN: implement constituent v3 verification**

Keep evidence-authority readiness distinct from composite release readiness. A verified local priority lane must not mark hosted or production states successful.

**Step 3 — verify and commit**

```bash
node --test scripts/verify-operator-benefit-release.test.mjs scripts/release-gate.test.mjs
git add scripts/verify-operator-benefit-release.mjs scripts/verify-operator-benefit-release.test.mjs scripts/release-gate.mjs scripts/release-gate.test.mjs
git commit -m "test: gate evidence authority v3 privacy"
```

---

## Task 13: Run the tracked synthetic end-to-end chain

**Objective:** Exercise one complete synthetic artifact chain before touching private real evidence.

**Files:**
- Modify as findings require: v3 implementation and tests from Tasks 1–12
- External artifacts: a fresh `0700` directory outside the repository

**Step 1 — freeze a clean implementation revision**

```bash
git diff --check
test -z "$(git status --porcelain=v1)"
git rev-parse HEAD
```

Record HEAD outside Git. Any tracked fix requires a commit and restart from this step.

**Step 2 — run focused Python suites**

```bash
python3 -m unittest \
  scripts.tests.test_operator_benefit_evidence_v3_contract \
  scripts.tests.test_operator_benefit_evidence_v3_selection \
  scripts.tests.test_operator_benefit_evidence_v3_real_gate \
  scripts.tests.test_operator_benefit_evidence_v3_transport \
  scripts.tests.test_operator_benefit_evidence_v3_acquisition \
  scripts.tests.test_operator_benefit_evidence_v3_authority \
  scripts.tests.test_operator_benefit_evidence_v3_aggregate \
  scripts.tests.test_operator_benefit_custody \
  scripts.tests.test_operator_benefit_candidates \
  scripts.tests.test_operator_benefit_review \
  scripts.tests.test_operator_benefit_import \
  scripts.tests.test_operator_benefit_apply_envelope -v
```

Expected: PASS, no public network.

**Step 3 — run Node/controller/verifier suites**

```bash
node --test \
  scripts/task14-priority-authority-workflow.test.mjs \
  scripts/apply-operator-benefit-import.test.mjs \
  scripts/verify-operator-benefit-release.test.mjs \
  scripts/release-gate.test.mjs
```

Expected: PASS.

**Step 4 — run synthetic artifact chain**

Use only the fixed controller and tracked fixture inputs. The controller test harness sets its explicit test-only fixture adapter and `PRIORITY_V3_WORKSPACE` to the fresh external directory; production code has no fixture switch. Run exactly:

```bash
/usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py preflight
/usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py select
for shard in 00 01 02 03 04 05 06 07 08 09; do /usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py acquire --shard "$shard"; done
for shard in 00 01 02 03 04 05 06 07 08 09; do /usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py adjudication-init --shard "$shard"; done
# The distinct synthetic fixture adjudicator now copies/fills only each fixed shard-XX/decisions.jsonl from its draft; the controller is not invoked for that independent action.
readonly DECISION_SHA256_00 DECISION_SHA256_01 DECISION_SHA256_02 DECISION_SHA256_03 DECISION_SHA256_04 DECISION_SHA256_05 DECISION_SHA256_06 DECISION_SHA256_07 DECISION_SHA256_08 DECISION_SHA256_09
seal_synthetic_shard() { local -r shard="$1"; local -r decision_sha256="$2"; /usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py adjudication-seal --shard "$shard" --decision-sha256 "$decision_sha256"; }
seal_synthetic_shard 00 "$DECISION_SHA256_00"; seal_synthetic_shard 01 "$DECISION_SHA256_01"; seal_synthetic_shard 02 "$DECISION_SHA256_02"; seal_synthetic_shard 03 "$DECISION_SHA256_03"; seal_synthetic_shard 04 "$DECISION_SHA256_04"
seal_synthetic_shard 05 "$DECISION_SHA256_05"; seal_synthetic_shard 06 "$DECISION_SHA256_06"; seal_synthetic_shard 07 "$DECISION_SHA256_07"; seal_synthetic_shard 08 "$DECISION_SHA256_08"; seal_synthetic_shard 09 "$DECISION_SHA256_09"
/usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py aggregate
# The fixture caller now writes canonical inputs.json plus the externally obtained pins/inputs.sha256 at their fixed leaves.
/usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py candidate-input-init
# The distinct synthetic producer edits only candidate/paraphrases.jsonl, hands its digest to the caller, and the caller sets it without recomputing current bytes.
readonly PARAPHRASES_SHA256
/usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py candidate-input-seal --input-sha256 "$PARAPHRASES_SHA256"
/usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py candidate-review-init
# The distinct synthetic reviewer edits only candidate/review-decisions.jsonl, hands its digest to the caller, and the caller sets it without recomputing current bytes.
readonly REVIEW_DECISIONS_SHA256
/usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py candidate-review-seal --decision-sha256 "$REVIEW_DECISIONS_SHA256"
/usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py import
/usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py verify-handoff
```

The synthetic fixture adjudicator sets the ten unexported `DECISION_SHA256_XX` shell variables from its separate digest handoff before the `readonly` command; the controller neither derives nor reads decision pins from environment. The fixture caller also installs exact canonical `inputs.json` and the out-of-band `pins/inputs.sha256` before candidate init. The distinct producer and reviewer separately hand back `PARAPHRASES_SHA256` and `REVIEW_DECISIONS_SHA256`; the sealing caller freezes them before the respective seal and never recomputes them from current mutable bytes. This fixed graph produces immutable selection bytes and their input pin, all acquisition shards using the local TLS fixture server, reject-by-default drafts, separately authored and externally pinned decisions with distinct synthetic roles, digest-free authority rows and row ledgers, sealed authority shards followed by external package-tree pins, exact priority union followed by an external registry-file pin, producer-authored candidates, independent candidate review, and import. Init never seals; seal preserves draft/input and refuses existing output. No command writes a placeholder or later digest into an earlier artifact. Each subcommand independently verifies every prerequisite before publication.

Expected aggregate assertions:

- selected set exact for fixture scale and production constants still 1205/235/970;
- exact fanout union;
- priority registry contains only permitting company-owned/public-agency rows;
- full-v2 completion false;
- recursive aggregate-tree scans find no row-digest exact key, known value, mapping, or alias in canonical decisions, rework, reports, summaries, manifest, registry, or sidecars; checksum text contains only the expected recomputed aggregate-file inventory;
- all terminal protocols are aggregate-only.

**Step 5 — two-stage integrated review**

1. Spec-compliance reviewer checks every design requirement and count/state distinction.
2. Security/code-quality reviewer checks transport, retained-byte authority, custody, privacy, concurrency, and local-target isolation.

Resolve all Critical/Important findings with RED/GREEN tests. Commit fixes in focused commits and restart Task 13.

---

## Task 14: Execute the real 235 acquisition and independent adjudication

### Frozen final-gate redesign

Before real acquisition, replace declaration-shaped release evidence with the
externally pinned `operator-benefit-v3-release-descriptor-v1`, make both the
standalone verifier and release gate independently load and cross-reconcile every
referenced artifact, migrate the controller to one bounded process-group runner
and externally pinned Node identity, and rebuild the SQL integration producer from
the real synthetic v3 authority chain (including complete authority projections).
RED tests must reproduce descriptor fabrication, TERM-ignoring descendants/stream
overflow, Node substitution, and arbitrary projection digests before production
changes.  GREEN requires all Python/Node suites plus the real local Supabase
dry-run/apply/read-back/mutation matrix.  Finally stop Supabase and prove ports
54321-54324 and the exact project containers are absent.  Keep real acquisition,
hosted operations, and push NOT RUN.

**Objective:** Build the real private priority evidence packages without publishing candidates or touching a database until exact authority union verifies.

**Tracked files:** None. All inputs, decisions, packages, receipts, and reports remain under external `0700` custody.

**Step 1 — preflight, build, and verify the exact selection**

With only the environment allowlist from Task 10 set, run exactly:

```bash
/usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py preflight
/usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py select
```

`preflight` runs selector `inspect`; `select` runs selector `build` and `verify`. All three receive authority root/manifest/assignment, aggregate root/manifest/canonical-decisions, and reviewer `00`–`09` root/manifest pins. Require baseline 1,205, selected 235, unchanged 970, and the exact selected-set digest. If any differs, stop; do not repair the set. Record only package digests and counts.

**Step 2 — acquire and independently adjudicate ten fixed shards**

Run exactly:

```bash
for shard in 00 01 02 03 04 05 06 07 08 09; do /usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py acquire --shard "$shard"; done
for shard in 00 01 02 03 04 05 06 07 08 09; do /usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py adjudication-init --shard "$shard"; done
```

Each `acquire` uses the fixed absent `acquisition/XX` leaf, fixed observer, exact selection/pin, exact retention-policy root/pin, bounded credential-free HTTPS, and network-free verification. No browser/login fallback is allowed. Without snapshot permission, discard body/excerpts and record reject/rework; do not broaden policy. Reconcile exact counts `24,24,24,24,24,23,23,23,23,23` programmatically. Each `adjudication-init` writes only the fixed reject-by-default `draft.jsonl`; it neither creates decisions nor seals.

Stop here for the independent adjudicator. Under a reviewer identity distinct from the observer, it copies/fills exactly `${OPERATOR_PRIORITY_HANDOFF_ROOT}/shard-XX/decisions.jsonl` for every shard, with root/parents current-UID `0700` and files current-UID regular `0600`, nlink one, no symlink. It preserves all drafts and records each final decision-file digest before handing control back. Then run exactly:

```bash
readonly DECISION_SHA256_00 DECISION_SHA256_01 DECISION_SHA256_02 DECISION_SHA256_03 DECISION_SHA256_04 DECISION_SHA256_05 DECISION_SHA256_06 DECISION_SHA256_07 DECISION_SHA256_08 DECISION_SHA256_09
seal_real_shard() { local -r shard="$1"; local -r decision_sha256="$2"; /usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py adjudication-seal --shard "$shard" --decision-sha256 "$decision_sha256"; }
seal_real_shard 00 "$DECISION_SHA256_00"; seal_real_shard 01 "$DECISION_SHA256_01"; seal_real_shard 02 "$DECISION_SHA256_02"; seal_real_shard 03 "$DECISION_SHA256_03"; seal_real_shard 04 "$DECISION_SHA256_04"
seal_real_shard 05 "$DECISION_SHA256_05"; seal_real_shard 06 "$DECISION_SHA256_06"; seal_real_shard 07 "$DECISION_SHA256_07"; seal_real_shard 08 "$DECISION_SHA256_08"; seal_real_shard 09 "$DECISION_SHA256_09"
```

Before this block, the sealing caller enters the adjudicator’s ten out-of-band digests into the unexported `DECISION_SHA256_XX` shell variables without recomputing them from the current decision files. The `readonly` command freezes those caller pins; the controller receives each only through the required argument and does not read them from environment. Seal safely reopens the fixed file, matches that external pin, validates exact schema/policy/evidence bytes, exact shard assignment and 235 union, verifies fixed `authority/XX`, and preserves draft/input as immutable audit custody. An adjudicator attempt to replace an existing decision input or seal against an existing authority output fails no-clobber; do not rerun by overwriting.

No narrative approval, hostname inference, or digest-only assertion is accepted. Group/affiliate ambiguity, missing retained bytes, and public-access-only rights remain reject/rework.

**Step 3 — neutral exact union**

```bash
/usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py aggregate
```

This verifies all ten externally pinned authority package trees, their row ledgers, and all fixed leaves, then aggregates them. After immutable publication the controller computes the registry-file pin and verifies it without rewriting the aggregate. Require 235 adjudicated rows, accepted + rejected + rework = 235, unselected-v2 rework = 970, and full-v2 completion false. Emit the separately named priority registry only if the 235 union is exact.

**Step 4 — preserve external evidence**

Store digest/count-only handoff metadata outside Git. Do not place URLs, names, excerpts, bodies, paths, or decisions in repository files or terminal transcripts.

---

## Task 15: Compile candidates, independently review, and build import

**Objective:** Produce a public-only import bundle from exact permitting v3 rows through the fixed caller-pinned handoff.

**Tracked files:** None. Real candidate/review/import artifacts remain external.

**Step 1 — install the exact caller descriptor and produce paraphrases**

The caller writes only canonical `${OPERATOR_PRIORITY_HANDOFF_ROOT}/inputs.json` and the independently obtained digest at fixed `${OPERATOR_PRIORITY_HANDOFF_ROOT}/pins/inputs.sha256`. The descriptor uses the exact Task 10 schema and contains every existing candidate CLI input: retained root/manifest/batch/pin, public leads/pin, canonical company index/pin, v2 source registry/pin, v3 selection root/pin, v3 priority registry/pin, and ordered authority package-tree/row-ledger pins. It contains no command, executable, argv, output path, status, or role.

Run exactly:

```bash
/usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py candidate-input-init
```

The fixed producer, and no controller subprocess, edits only `${OPERATOR_PRIORITY_HANDOFF_ROOT}/candidate/paraphrases.jsonl`, then gives the sealing caller the immutable exact-file SHA-256 out of band. The caller sets `PARAPHRASES_SHA256` to that supplied value without hashing current mutable bytes, freezes it, and runs:

```bash
readonly PARAPHRASES_SHA256
/usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py candidate-input-seal --input-sha256 "$PARAPHRASES_SHA256"
```

Init creates only a reject-by-default draft and cannot compile or seal. Seal checks the fixed file and external pin, records `pins/paraphrases.sha256` no-clobber, runs candidate dry-run/build/verify through the existing CLI, and requires exact candidate→v2 binding→v3 authority row→retained evidence binding closure. Original evidence sentences/excerpts must not enter public fields; each candidate is an explicit concrete employer-action paraphrase.

**Step 2 — independent candidate review**

Run exactly:

```bash
/usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py candidate-review-init
```

A candidate reviewer distinct from the producer reopens candidate bytes, evidence authority, priority registry, retained bindings, and caller pins, then edits only `${OPERATOR_PRIORITY_HANDOFF_ROOT}/candidate/review-decisions.jsonl`. It hands the immutable exact-file digest to the sealing caller. The caller sets that out-of-band value without recomputing current bytes, freezes it, and runs:

```bash
readonly REVIEW_DECISIONS_SHA256
/usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py candidate-review-seal --decision-sha256 "$REVIEW_DECISIONS_SHA256"
```

Review init writes only the reject-by-default template and cannot seal. Review seal records `pins/review-decisions.sha256` no-clobber, rejects producer/reviewer identity equality, invokes the existing review CLI with fixed argv, and binds every decision to the exact candidate digest. Rejected or ambiguous candidates remain outside import.

**Step 3 — build and verify import**

Run exactly:

```bash
/usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py import
/usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py verify-handoff
```

The import command builds from the fixed candidate and candidate-review directories as independent inputs and recomputes all inventories. It reopens `inputs.json`, all three fixed pin files, both handoff JSONL files, and each descriptor target safely before use. It may carry `priority_selection_sha256`, externally supplied `priority_registry_sha256`, each item's externally supplied shard `evidence_authority_package_sha256`, and ledger-supplied `evidence_authority_row_sha256` only in the nonpublic import/apply envelope; verify exact lowerhex/registry/package/ledger/item closure, the exact public schema allowlist, no generic authority digest, zero forbidden private/evidence fields, and absence of all four from public bundle projections. `verify-handoff` verifies all fixed leaves, including every externally pinned sealed authority shard and the externally pinned registry bytes, and writes digest/count/state-only handoff. Neither command touches a local or hosted DB.

---

## Task 16: Run authorized local Supabase dry-run, apply, read-back, and stop ports

**Objective:** Apply only fully gated rows to local Supabase and prove exact read-back with no private leakage.

**Tracked files:** None. Local evidence stays external.

**Step 1 — preflight exact clean HEAD and local identity**

```bash
git diff --check
test -z "$(git status --porcelain=v1)"
git rev-parse HEAD
cd community-app
npx supabase status -o json
cd ..
```

Require loopback host, expected local ports/database, matching `supabase/config.toml` project ID, expected local container identity, and migration catalog. The importer must derive the target from local Supabase status; never pass arbitrary `DATABASE_URL`.

**Step 2 — reset and run database suites**

```bash
cd community-app
npm run db:reset
npm run db:test
npm run db:test:operator-benefit-importer
npm run db:lint
cd ..
```

Expected: PASS with positive test counts.

**Step 3 — dry-run**

Run exactly:

```bash
/usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py local-dry-run
```

Require successful transaction read-back, verified rollback, and zero residue. Seal the dry-run evidence under the exact HEAD and artifact pins.

**Step 4 — apply and bidirectional read-back**

The user has authorized local apply for fully gated rows. Run exactly once:

```bash
/usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py local-apply
```

Require:

- status `applied` or exact `replayed`;
- candidate-review-approved count equals persisted reviewed-item count;
- publication/source sets equal in both directions;
- before persistence, the apply transaction verifies every nonpublic envelope item through exact `priority_selection_sha256`, `priority_registry_sha256`, `evidence_authority_package_sha256`, per-item `evidence_authority_row_sha256`, candidate, and candidate-review bindings; persisted rows and public projections/RPC/DOM omit the four v3 pins;
- no retained evidence text, excerpt, quote, response body, or private path in DB rows; no URL/name/text/quote/body/private path in errors or protocol output;
- the other 970 are absent from this lane and remain unchanged rework/discovery;
- no hosted connection.

If apply is ambiguous, preserve residue and run only this exact read-only command; never automatically retry:

```bash
/usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py reconcile
```

**Step 5 — stop local services and verify ports are closed**

```bash
cd community-app
npm run db:stop
cd ..
```

`npm run db:stop` is the exact existing runbook command pinned from `community-app/package.json` (`db:stop` → `supabase stop`). Then run exactly:

```bash
ss -H -ltn '( sport = :54321 or sport = :54322 or sport = :54323 or sport = :54324 )'
docker ps --format '{{.Names}}' | /usr/bin/python3 -c 'import sys; expected={"supabase_analytics_developer-joon-community-design","supabase_auth_developer-joon-community-design","supabase_db_developer-joon-community-design","supabase_edge_runtime_developer-joon-community-design","supabase_imgproxy_developer-joon-community-design","supabase_inbucket_developer-joon-community-design","supabase_kong_developer-joon-community-design","supabase_meta_developer-joon-community-design","supabase_pooler_developer-joon-community-design","supabase_realtime_developer-joon-community-design","supabase_rest_developer-joon-community-design","supabase_storage_developer-joon-community-design","supabase_studio_developer-joon-community-design","supabase_vector_developer-joon-community-design"}; found=sorted(expected.intersection(line.rstrip("\n") for line in sys.stdin)); print("\n".join(found)); raise SystemExit(bool(found))'
```

Both stdout streams must be empty and both commands must exit zero. The Python filter is intentionally an exact-name set for project ID `developer-joon-community-design`, not a substring/regex match. Do not claim stopped services from the stop command alone.

**Step 6 — final constituent verification**

```bash
python3 -m unittest discover -s scripts/tests -p 'test_operator_benefit*.py' -v
mapfile -t NODE_TESTS < <(git ls-files 'scripts/*.test.mjs' | LC_ALL=C sort)
node --test "${NODE_TESTS[@]}"
node scripts/verify-operator-benefit-release.mjs
/usr/bin/python3 -I -B -s scripts/task14-priority-authority-workflow.py verify-handoff
git diff --check
test -z "$(git status --porcelain=v1)"
```

Expected: all constituent gates PASS on the same recorded HEAD.

**Step 7 — external handoff states**

Record outside Git:

- exact branch, HEAD, base, v2 pins, private selection-file `priority_selection_sha256`, external registry-file `priority_registry_sha256`, ordered shard→external `evidence_authority_package_sha256` pins, per-item ledger `evidence_authority_row_sha256`, candidate/review/import digests, and local DB read-back digest; these remain in the private external handoff only;
- exact 1205/235/970 and priority accepted/rejected/rework counts;
- local dry-run/apply/read-back state;
- local Supabase stopped state;
- hosted migration/import/read-back: `NOT RUN`;
- push: `NOT RUN`;
- PR: `NOT RUN`;
- merge: `NOT RUN`;
- deploy/production release: `NOT RUN`.

---

## Final implementation acceptance checklist

- [ ] v2 authority and aggregate packages are byte-for-byte untouched.
- [ ] Exactly 235 untrusted priority leads are selected by deterministic digest from the 1,205 baseline.
- [ ] Exactly 970 unselected v2 bindings remain unchanged rework/discovery.
- [ ] Acquisition is credential-free HTTPS with strict URL, DNS/global-IP, redirect, TLS, content, size, and time bounds.
- [ ] No browser login, cookies, hosted service, or DB participates in acquisition/adjudication.
- [ ] Fetch bodies are transient by default; every permitting row has claim-specific snapshot permission, full bounded private response bytes, deterministic extraction, and independently verified offsets/digests.
- [ ] Response digest and transport receipt are separate; no self-attested digest grants authority.
- [ ] Observer and adjudicator are distinct; fixed-path reject-by-default init and separately authored, externally pinned seal are separate no-clobber commands; draft and decisions remain immutable audit custody; candidate review is a later independent gate.
- [ ] Exact legal entity is proven; hostname/brand/group/affiliate inference cannot pass.
- [ ] Rights basis is separately adjudicated; public access alone cannot pass.
- [ ] Quote publication is false for every v3 row.
- [ ] Complete rows have explicit ceiling fields, zero flags/counts/blocked/duplicates, substantive 2xx, exact span/entity, allowed source kind, and paraphrase policy.
- [ ] Digest lineage is acyclic: selection manifest pins selection bytes; digest-free authority rows are indexed by a separate row ledger; authority manifests contain row-ledger/input pins but no package/registry pin; sealed package, exact shard-ledger, and registry pins are computed externally after immutable publication; aggregate outputs carry package-level pins only; candidate compilation reopens the externally pinned exact shard ledger/row and is the first four-field join.
- [ ] No placeholder/finalization rewrite exists, and recursive mutation tests reject self-digests, later-to-earlier digest backreferences, wrong-shard package/ledger pins, the exact row-digest key or any known row-digest value/mapping in every aggregate output file/tree, aggregate early joins, and registry-row self-hashes; checksum text is only the verified aggregate-file inventory.
- [ ] Third-party rows are excluded from the 235 priority registry.
- [ ] Priority union is exact and is never represented as completion of all 1,205.
- [ ] Registry/pre-import projections are digest/enums only and omit all four v3 pins; reviewed import/DB rows match the exact schema allowlist; exact nonpublic envelope fields `priority_selection_sha256`, `priority_registry_sha256`, `evidence_authority_package_sha256`, and per-item `evidence_authority_row_sha256` are consumed for verification but not persisted or exposed by public DB projection/RPC/DOM; no generic authority digest is accepted; evidence/response/transport/private-origin data is absent; canonical company-table names are preserved.
- [ ] Candidate compiler requires exact candidate-to-evidence bindings and emits concrete employer-action paraphrases only.
- [ ] Immutable packages use exact trees, external pins, `0700`/`0600`, fsync, atomic no-clobber, and independent read-back.
- [ ] Threat model is limited to cooperating processes and accidental mutation, not arbitrary same-UID attackers.
- [ ] Tracked synthetic end-to-end fixture passes.
- [ ] Private real-tree gate is read-only and reports exact 1205/235/970 reconciliation.
- [ ] Two-stage spec and code/security reviews are complete for every task.
- [ ] Local Supabase dry-run, authorized apply, bidirectional read-back, privacy scan, and stopped-port read-back pass.
- [ ] Hosted migration/import, push, PR, merge, deploy, and production release remain `NOT RUN`.