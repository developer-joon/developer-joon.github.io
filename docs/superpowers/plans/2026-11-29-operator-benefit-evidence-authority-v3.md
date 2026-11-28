# Operator-benefit Evidence Authority v3 Implementation Plan

> **For Hermes:** Use `subagent-driven-development` to implement this plan task-by-task. For every task, run a spec-compliance review first and a code/security-quality review second. Resolve both reviews before starting the next task.

**Goal:** Build an immutable, evidence-bound v3 authority lane for exactly 235 untrusted company-owned priority leads selected from the 1,205-binding aggregate-v2 baseline, then compile and independently review paraphrase-only candidates and locally apply only fully gated rows.

**Architecture:** Add a new revisioned selector, bounded HTTPS acquisition package, independent evidence adjudicator, and neutral priority-lane aggregator. Preserve v2 unchanged. Keep retained evidence private and minimal; derive a URL/name/text-free public priority registry. Bind the existing candidate/reviewer/import pipeline to exact v3 evidence authority before a local-only Supabase dry-run/apply/read-back.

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

For every accepted authority row, verify from retained bytes:

- minimal retained benefit-span excerpt;
- minimal exact-legal-entity excerpt;
- minimal source ownership/public-agency excerpt;
- minimal rights-policy excerpt when needed;
- response digest and separate transport receipt;
- canonical locator digest, checked-at, extraction algorithm/version;
- exact response byte offsets or exact normalized-span binding.

No unsigned/self-attested response digest is authority. If required bytes cannot be retained and independently reopened, reject/rework.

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

### Privacy

Public candidate projections, the priority registry, logs, CLI, and database protocol surfaces contain no source URL, final URL, company/legal name, retained statement, excerpt text, paraphrase text, quote, body, private path, credential, header, address, or cookie. The candidate working package is private `0600` custody because it contains the producer-authored paraphrase; only an independently approved paraphrase enters the local import payload as product data. Terminal output is aggregate counts, fixed reason codes, and digests only.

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

Test exact keys; schema versions; enums; canonical JSON; duplicate-key rejection; lower SHA-256; canonical UTC timestamps; count reconciliation; role inequality; excerpt purpose enums; offset and normalized-span exclusivity; quote publication fixed false; privacy key/value rejection; and exact source/entity/rights policy matrix.

Include negative fixture cases generated in tests rather than committed private-looking files:

- a self-attested response digest with no retained byte binding;
- hostname-only entity assertion;
- group/affiliate ambiguity;
- public-access-only rights;
- third-party source kind;
- URL/name/text/path in a public row;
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
- exclusion of discovery-only and third-party rows;
- exact v2 authority binding resolution and input-binding digest;
- no trust transfer from claimed classification to v3 authority status;
- exact 1,205/235/970 production cardinality contract, parameterized smaller only for the tracked test fixture;
- stable UTF-8 byte ordering and ordered selected-set digest;
- missing/extra/duplicate/cross-bound rows;
- changed aggregate, authority manifest, assignment, or registry pins;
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

Required arguments are fixed paths and pins. Do not accept executables, command manifests, plugins, arbitrary schemas, or caller-supplied status values. The package contains only `priority-selection.jsonl`, `manifest.json`, and `SHA256SUMS`, with exact tree verification and status `untrusted_priority_leads`.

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
  --aggregate-v2-root "$AGGREGATE_V2_ROOT" \
  --aggregate-v2-manifest-sha256 "$AGGREGATE_V2_MANIFEST_SHA256" \
  --authority-v2-root "$AUTHORITY_V2_ROOT" \
  --authority-v2-manifest-sha256 "$AUTHORITY_V2_MANIFEST_SHA256" \
  --assignment-sha256 "$ASSIGNMENT_SHA256"
```

Expected: exact 1205/235/970 counts and one selected-set digest, with no path or content in output. This gate is read-only and does not authorize acquisition.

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
- HTTPS downgrade, redirect loop, >3 redirects, credential-bearing redirect;
- header, compressed, decompressed, expansion-ratio, per-response and cumulative limits;
- unsupported/missing/ambiguous content type;
- connect/read/total timeout;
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

## Task 5: Build and verify minimal private acquisition packages

**Objective:** Fan out the 235 selected bindings and retain only independently verifiable minimal evidence plus transport receipts.

**Files:**
- Create: `scripts/operator_benefits/evidence_v3_acquisition.py`
- Create: `scripts/acquire-operator-benefit-evidence-v3.py`
- Create: `scripts/tests/test_operator_benefit_evidence_v3_acquisition.py`
- Modify: `scripts/fixtures/operator-benefits-evidence-v3/acquisition/*`

**Step 1 — RED: acquisition record tests**

Test:

- exact selection-row and selected-set binding;
- fixed deterministic shard assignment `00`–`09` and exact shard union;
- observer ID recording without authority fields;
- canonical locator digest, response digest, redirect receipt, checked-at, type/length, decoder/extractor version;
- minimal excerpts for benefit entailment, legal entity, ownership/public-agency relation, and rights basis;
- overlapping-range deduplication;
- exact byte-offset verification;
- normalized-span algorithm/version, normalized response digest, offsets, and excerpt digest;
- rejection when response bytes cannot independently reproduce response/excerpt bindings;
- no full body by default, but exact bounded response-body retention is mandatory before a row can become permitting because the verifier must recompute the response digest; otherwise reject/rework;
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

`acquire-shard` accepts the immutable selection package, exact pin, shard ID, observer ID, and absent output leaf. It does not accept arbitrary headers, executables, commands, plugins, login data, or browser settings. It publishes `manifest.json`, `transport-receipts.jsonl`, `evidence-records.jsonl`, bounded retained byte files, and `SHA256SUMS`.

**Step 3 — RED/GREEN fanout and union tests**

Prove each of 235 synthetic binding IDs maps exactly once to 10 shards; shard sizes reconcile to 235; retry uses a new leaf; and partial fanout cannot be called complete.

Run:

```bash
python3 -m unittest scripts.tests.test_operator_benefit_evidence_v3_acquisition -v
```

Expected: PASS.

**Step 4 — two-stage review and commit**

```bash
git add scripts/operator_benefits/evidence_v3_acquisition.py scripts/acquire-operator-benefit-evidence-v3.py scripts/tests/test_operator_benefit_evidence_v3_acquisition.py scripts/fixtures/operator-benefits-evidence-v3/acquisition
git commit -m "feat: acquire minimal priority evidence"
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
- changed selection/acquisition pins and incomplete/duplicate/extra decision coverage.

Run:

```bash
python3 -m unittest scripts.tests.test_operator_benefit_evidence_v3_authority -v
```

Expected: FAIL.

**Step 2 — GREEN: implement independent CLI**

CLI:

```text
init    # deterministic reject-by-default decision skeleton
seal    # independently verify evidence and publish immutable authority package
verify  # reopen exact authority package and all independent pinned inputs
```

The authority package contains canonical decisions, private evidence bindings, a public-safe registry projection candidate, manifest, and checksums. The builder must derive permitting status mechanically; the adjudicator does not write a free-form “approved” field. No signing key or signature field is added.

**Step 3 — RED/GREEN immutable package tests**

Exercise exact tree, modes, limits, no-follow, file-change, external pins, atomic no-clobber, concurrent loser, read-back, and privacy of terminal output.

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

Expected: fixed data arguments only; no arbitrary command/executable manifests.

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
- exact selection, acquisition, authority, observer, adjudicator, and external pins;
- permitting rows exactly equal rows satisfying the authority ceiling;
- third-party rows absent from priority registry;
- accepted/rejected/rework counts reconcile to 235;
- manifest declares baseline 1205, selected 235, unselected 970, and `full_v2_completion: false`;
- a partial 235 union emits progress/rework only and cannot publish a complete priority registry;
- no state change to v2 package or the other 970;
- canonical deterministic output under reordered package arguments;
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

The public registry contains opaque source binding IDs, canonical company IDs, authority row digests, evidence authority package/row digests, source kind, exact entity scope, paraphrase policy/status, checked-at, and `quote_publication_allowed: false`. It contains no URL, name, text, quote, body, or path.

**Step 3 — RED/GREEN privacy scanner**

Recursively scan keys and string values in all public outputs and CLI capture. Include obfuscated URL/path/name/text key variants and overlong values. Verify errors expose fixed codes only.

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

- priority registry package and manifest digest;
- selected-set digest;
- evidence authority package/row digest per source;
- candidate observation to v2 binding and v3 authority row;
- retained statement digest to exact entailed-span evidence binding;
- source company ID parity;
- `paraphrase_allowed` and quote publication false.

Reject:

- v2-only registry rows;
- third-party or discovery rows;
- changed authority/evidence pins;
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

Candidate manifest adds exact selected-set, priority-registry, authority-package, and per-row evidence-authority digests. Keep the working candidate package private because it contains paraphrase text. Any public pre-import candidate projection is digest/enums only and contains no URL, name, evidence text, paraphrase text, quote, body, or path.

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

Require the reviewer to reopen candidate bytes, retained producer/evidence bytes, priority registry, v3 authority package, and caller-owned pins. Per-item receipt binds candidate digest, v2 binding, v3 authority row/evidence digest, selected-set digest, paraphrase, concrete action/category/scope, and decision.

Reject equal producer/candidate-reviewer IDs; missing/duplicate/unknown decisions; narrative-only approval; copied original sentence; changed evidence authority; source/company rebinding; and private content in receipts/logs.

Run:

```bash
python3 -m unittest scripts.tests.test_operator_benefit_review -v
```

Expected: FAIL.

**Step 2 — GREEN: extend independent review**

Keep evidence adjudicator and candidate reviewer as separate bounded identities in receipts. Approval of evidence authority is not candidate approval. Emit exact per-item decisions and a receipt package, with aggregate-only terminal output.

**Step 3 — RED: import builder tests**

Require import rows to bind exact candidate, candidate-review decision, priority registry, v3 authority row/evidence digest, and selected-set digest. Reject any absent link, changed paraphrase, private field, third-party authority, quote flag, or count mismatch.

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

## Task 10: Extend the fixed workflow controller without arbitrary manifests

**Objective:** Run selection, 235 acquisition fanout, adjudication, neutral union, candidate, review, and import through fixed repository commands and immutable stage intents.

**Files:**
- Modify: `scripts/task13-operator-workflow.py`
- Modify: `scripts/task13-operator-workflow.test.mjs`
- Modify: `docs/operations/operator-benefit-evidence-v3.md`

**Step 1 — RED: fixed-command controller tests**

Add fixed stages:

```text
priority-selection
acquisition-00 ... acquisition-09
adjudication-00 ... adjudication-09
priority-union
candidate
candidate-review
import
local-import-dry-run
local-apply
readback
```

Test exact reviewed HEAD, exact tool identities, fixed script paths, fixed stage order, exact external pins, role separation, immutable metadata, no caller-supplied executable/status/command manifest, no shell interpolation, timeout/signal handling, no-clobber ledgers, and resumability only after independent re-verification.

Run:

```bash
node --test scripts/task13-operator-workflow.test.mjs
```

Expected: FAIL.

**Step 2 — GREEN: add a versioned v3 controller path**

Prefer a separate `evidence-v3-*` command family or a new fixed `scripts/operator-benefit-evidence-v3-workflow.py` if modifying the v1 workflow would weaken compatibility. Whichever path is chosen, retain a hardcoded command catalog and stage argv constructors. Do not parse arbitrary command manifests.

Fanout can run concurrently only for acquisition shards whose inputs are independent. Adjudication begins only after each corresponding acquisition package verifies; union begins only after all 235 adjudication rows verify.

**Step 3 — verify actual help and tests**

```bash
/usr/bin/python3 -I -B -s scripts/task13-operator-workflow.py --help
node --test scripts/task13-operator-workflow.test.mjs
```

Expected: fixed commands only and tests PASS.

**Step 4 — two-stage review and commit**

```bash
git add scripts/task13-operator-workflow.py scripts/task13-operator-workflow.test.mjs docs/operations/operator-benefit-evidence-v3.md
git commit -m "feat: orchestrate evidence authority v3"
```

---

## Task 11: Enforce v3 authority bindings in the local importer

**Objective:** Make local dry-run/apply/read-back reject any row not bound through the complete v3 and independent candidate-review chain.

**Files:**
- Modify: `scripts/apply-operator-benefit-import.mjs`
- Modify: `scripts/apply-operator-benefit-import.test.mjs`
- Modify: `scripts/operator-benefit-catalog.sql`
- Modify: `supabase/tests/operator_benefit_importer_integration.sh`
- Modify: `scripts/tests/test_operator_benefit_apply_envelope.py`
- Modify: `scripts/operator_benefits/apply_envelope.py`

**Step 1 — RED: importer preflight and privacy tests**

Require independent candidate, candidate-review, import, priority registry, and v3 authority inputs/pins. Reject hosted/non-loopback targets, arbitrary `DATABASE_URL`, project/port/container/migration mismatch, incomplete v3 links, `full_v2_completion: true`, third-party rows, quote publication true, and any URL/name/text/quote/body/path fields.

Run:

```bash
node --test scripts/apply-operator-benefit-import.test.mjs
python3 -m unittest scripts.tests.test_operator_benefit_apply_envelope -v
```

Expected: FAIL.

**Step 2 — GREEN: bind staging and SQL apply**

Extend staging rows with public-safe evidence authority digests and selected-set digest only. Preserve existing public publication fields. Database functions recheck batch/item/source closure and bidirectional staged-versus-persisted equality. Do not store retained excerpts, URLs from the private priority registry, names, quotes, bodies, or paths.

**Step 3 — RED/GREEN integration tests**

Test dry-run zero residue/rollback, apply, exact replay, changed payload, missing authority row, late rollback, bidirectional read-back, and aggregate-only protocol output.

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
- no URL/name/text/quote/body/private path in public candidate projections, the priority registry, logs, CLI transcripts, or importer protocol output; DB read-back may contain only independently approved product paraphrases and separately permitted public source metadata, never retained evidence text, excerpts, quotes, response bodies, or private paths;
- exact positive test summary and no missing/duplicated/truncated/out-of-order stage evidence;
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
  scripts/task13-operator-workflow.test.mjs \
  scripts/apply-operator-benefit-import.test.mjs \
  scripts/verify-operator-benefit-release.test.mjs \
  scripts/release-gate.test.mjs
```

Expected: PASS.

**Step 4 — run synthetic artifact chain**

Use only the fixed controller and tracked fixture inputs. Produce selection, all acquisition shards using the local TLS fixture server, all adjudication shards with distinct synthetic roles, exact priority union, candidates, independent candidate review, and import. Independently verify each immutable package after publication.

Expected aggregate assertions:

- selected set exact for fixture scale and production constants still 1205/235/970;
- exact fanout union;
- priority registry contains only permitting company-owned/public-agency rows;
- full-v2 completion false;
- public scans find no forbidden field/value;
- all terminal protocols are aggregate-only.

**Step 5 — two-stage integrated review**

1. Spec-compliance reviewer checks every design requirement and count/state distinction.
2. Security/code-quality reviewer checks transport, retained-byte authority, custody, privacy, concurrency, and local-target isolation.

Resolve all Critical/Important findings with RED/GREEN tests. Commit fixes in focused commits and restart Task 13.

---

## Task 14: Execute the real 235 acquisition and independent adjudication

**Objective:** Build the real private priority evidence packages without publishing candidates or touching a database until exact authority union verifies.

**Tracked files:** None. All inputs, decisions, packages, receipts, and reports remain under external `0700` custody.

**Step 1 — run the private read-only gate**

Run Task 3’s exact `inspect` command. Require baseline 1,205, selected 235, unchanged 970, and the exact selected-set digest recorded from the approved aggregate-v2 input pins. If any differs, stop; do not “repair” the selected set.

**Step 2 — build and verify immutable selection package**

Use fixed `build`, then independent `verify`, with caller-owned aggregate/authority/assignment pins. Record only package digests and counts.

**Step 3 — acquire 10 fixed shards**

Run `acquire-shard` for shard IDs `00` through `09`. Each run uses a distinct absent output leaf, fixed observer ID, exact selected package/pin, and bounded credential-free HTTPS. No browser or login fallback is allowed.

A failed row becomes a fixed reason-code evidence record for adjudication/rework; do not broaden network policy or retain full bodies merely to increase acceptance.

After each shard, run `verify-shard` network-free. Reconcile exact shard counts to 235 programmatically.

**Step 4 — independent evidence adjudication**

For each shard, a distinct adjudicator opens the retained bytes and transport receipt. Generate reject-by-default skeletons, record exact enum decisions, seal, and verify immutable authority packages. Observer and adjudicator IDs must differ.

No narrative approval, hostname inference, or digest-only assertion is accepted. Group/affiliate ambiguity, missing retained bytes, and public-access-only rights remain reject/rework.

**Step 5 — neutral exact union**

Aggregate all verified shard packages with exact external pins. Require 235 adjudicated rows, accepted + rejected + rework = 235, unselected-v2 rework = 970, and full-v2 completion false. Emit the separately named priority registry only if the 235 union is exact.

**Step 6 — preserve external evidence**

Store digest/count-only handoff metadata outside Git. Do not place URLs, names, excerpts, bodies, paths, or decisions in repository files or terminal transcripts.

---

## Task 15: Compile candidates, independently review, and build import

**Objective:** Produce a public-only import bundle from exact permitting v3 rows.

**Tracked files:** None. Real candidate/review/import artifacts remain external.

**Step 1 — compile with exact v3 pins**

Run candidate dry-run, then immutable build, then independent verify through the fixed controller. Require exact candidate→v2 binding→v3 authority row→retained evidence binding closure. Original sentences and excerpts must not appear in output; each candidate is an explicit concrete employer-action paraphrase.

**Step 2 — independent candidate review**

A candidate reviewer distinct from the producer reopens candidate bytes, evidence authority, priority registry, and retained bindings. Every candidate receives an exact decision bound to its digest. Rejected or ambiguous candidates remain outside import.

**Step 3 — build and verify import**

Build the import from candidate and candidate-review directories as independent inputs. Recompute all inventories. Verify zero private fields and complete v3 bindings. Do not touch local or hosted DB yet.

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

Run the fixed controller’s local dry-run. Require successful transaction read-back, verified rollback, and zero residue. Seal the dry-run evidence under the exact HEAD and artifact pins.

**Step 4 — apply and bidirectional read-back**

The user has authorized local apply for fully gated rows. Run the fixed local apply once. Require:

- status `applied` or exact `replayed`;
- candidate-review-approved count equals persisted reviewed-item count;
- publication/source sets equal in both directions;
- every DB row binds selected-set, priority registry, v3 authority row, candidate, and candidate-review digests;
- no retained evidence text, excerpt, quote, response body, or private path in DB rows; no URL/name/text/quote/body/private path in errors or protocol output;
- the other 970 are absent from this lane and remain unchanged rework/discovery;
- no hosted connection.

If apply is ambiguous, preserve residue and run read-only reconciliation only; never automatically retry.

**Step 5 — stop local services and verify ports are closed**

```bash
cd community-app
npx supabase stop
cd ..
```

Then run the repository’s existing local-port verification command discovered from `community-app/package.json` or the Supabase status command. Expected: local Supabase services stopped. Do not claim stopped ports from the stop command alone; read back status.

**Step 6 — final constituent verification**

```bash
python3 -m unittest discover -s scripts/tests -p 'test_operator_benefit*.py' -v
mapfile -t NODE_TESTS < <(git ls-files 'scripts/*.test.mjs' | LC_ALL=C sort)
node --test "${NODE_TESTS[@]}"
node scripts/verify-operator-benefit-release.mjs
git diff --check
test -z "$(git status --porcelain=v1)"
```

Expected: all constituent gates PASS on the same recorded HEAD.

**Step 7 — external handoff states**

Record outside Git:

- exact branch, HEAD, base, v2 pins, selected-set digest, v3 package/row digests, candidate/review/import digests, and local DB read-back digest;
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
- [ ] Private retention is minimal and every permitting excerpt is independently verifiable from retained bytes.
- [ ] Response digest and transport receipt are separate; no self-attested digest grants authority.
- [ ] Observer and adjudicator are distinct; candidate review is a later independent gate.
- [ ] Exact legal entity is proven; hostname/brand/group/affiliate inference cannot pass.
- [ ] Rights basis is separately adjudicated; public access alone cannot pass.
- [ ] Quote publication is false for every v3 row.
- [ ] Complete rows have explicit ceiling fields, zero flags/counts/blocked/duplicates, substantive 2xx, exact span/entity, allowed source kind, and paraphrase policy.
- [ ] Third-party rows are excluded from the 235 priority registry.
- [ ] Priority union is exact and is never represented as completion of all 1,205.
- [ ] Public registry/candidate/log/CLI/DB protocol has no URL/name/text/quote/body/private path.
- [ ] Candidate compiler requires exact candidate-to-evidence bindings and emits concrete employer-action paraphrases only.
- [ ] Immutable packages use exact trees, external pins, `0700`/`0600`, fsync, atomic no-clobber, and independent read-back.
- [ ] Threat model is limited to cooperating processes and accidental mutation, not arbitrary same-UID attackers.
- [ ] Tracked synthetic end-to-end fixture passes.
- [ ] Private real-tree gate is read-only and reports exact 1205/235/970 reconciliation.
- [ ] Two-stage spec and code/security reviews are complete for every task.
- [ ] Local Supabase dry-run, authorized apply, bidirectional read-back, privacy scan, and stopped-port read-back pass.
- [ ] Hosted migration/import, push, PR, merge, deploy, and production release remain `NOT RUN`.