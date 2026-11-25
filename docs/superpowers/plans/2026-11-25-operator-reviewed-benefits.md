# Operator-reviewed Benefits and Company Alias Implementation Plan

> **For implementation:** Execute this plan task-by-task with `subagent-driven-development`. Use test-first development for every behavior change. Do not combine RED, GREEN, review, and verification into one unreviewable change.

**Goal:** Publish only review-bound, concrete employer benefit propositions from retained research under separate operator authorities, expose them through additive v3 directory RPCs and UI, and make `CJ ENM`, `CJENM`, and `씨제이 ENM` find canonical company `KR-CRN-1101111109134` without changing public v1/v2 contracts.

**Architecture:** Keep `benefit_publications`, public v1/v2 RPCs, and their wire semantics unchanged. Add a separate revisioned operator-publication authority, exact company aliases, and bounded v3 search/detail projections. Compile candidates outside the browser from complete retained inventories plus public digest-only leads. An independent reviewer tool must validate each candidate against retained evidence and emit a per-item receipt bound to every candidate/source artifact. The import builder and local-only importer recompute independent inputs rather than trusting declared bundle digests.

**Tech stack:** PostgreSQL/Supabase migrations and pgTAP, Node.js 24 ESM tooling, Python 3.14 compiler/reviewer tests, React 19, TypeScript 6, Vitest, Testing Library, Vite.

**Safety boundary:** This plan authorizes local implementation, local candidate compilation/review, local Supabase dry-run/apply, and local verification only. It does **not** authorize hosted migration/import, NTS canary, push, PR, merge, Pages deployment, or production release. Private retained statements, quotes, bodies, paths, credentials, and raw business numbers must never enter Git, database tables (including staging/event rows), public payloads, logs, errors, or the DOM.

## Frozen v3 wire contract

Implement the following contract as a canonical JSON fixture shared by SQL and TypeScript tests. All objects use exact keys; arrays must be dense. Strings are trimmed UTF-8 and must satisfy both character and byte limits.

### Search page and item

- Page exact keys: existing `items`, `has_more`, `next_cursor`, `total`.
- Item exact keys: the existing v1 keys plus `official_source_reviewed_count`, `operator_reviewed_count`, `total_public_benefit_count`, `public_benefit_categories`.
- Existing `benefit_count`, `official_count`, `community_count`, and `categories` retain **v1 semantics** and count only existing active `benefit_publications`.
- `total_public_benefit_count = official_count + community_count + official_source_reviewed_count + operator_reviewed_count`.
- `public_benefit_categories` is the sorted, unique union of categories from all four active tiers; existing `categories` remains the sorted, unique legacy-only set.
- All counts are nonnegative safe integers. `public_benefit_categories.length <= total_public_benefit_count` and emptiness must agree with the total.

### Detail object

- Exact keys: `company`, `publications`, `claims`, `operator_publications`.
- Existing `company`, `publications`, and `claims` preserve v2 keys, ordering, bounds, and semantics.
- `operator_publications` is ordered by `category_id`, `title`, `publication_id`, contains at most 200 records, and uses these exact keys:
  - `publication_id`: canonical UUID.
  - `category_id`: existing category enum.
  - `title`: 1–200 characters, at most 800 bytes.
  - `description`: 1–5000 characters, at most 20,000 bytes.
  - `eligibility_text`, `condition_text`: nullable; 1–2000 characters and at most 8000 bytes when present.
  - `authority`: `official_source_reviewed | operator_reviewed`.
  - `revision`: nonnegative safe integer.
  - `observed_at`: nullable canonical PostgreSQL timestamp.
  - `reviewed_at`: canonical PostgreSQL timestamp.
  - `limitation_codes`: sorted unique dense array, at most 8 entries, from `currentness_unknown | historical | bounded_scope | group_scope | conflict_disclosed | source_unavailable`.
  - `sources`: ordered by `source_id`, dense, unique, 1–8 records.
- Source exact keys:
  - `source_id`: 1–200 characters, at most 800 bytes.
  - `source_kind`: `company_owned | public_agency | third_party_public`.
  - `title`: 1–300 characters, at most 1200 bytes.
  - `url`: credential-free HTTPS URL, at most 2048 characters and 8192 bytes.
  - `observed_at`: nullable canonical PostgreSQL timestamp.
  - `checked_at`: canonical PostgreSQL timestamp.
- No quote, body, private origin/path, source digest, candidate digest, reviewer identity, or provenance object appears in the public contract.

### Chronology rules

Use one shared RFC 3339/PostgreSQL timestamp validator. Timestamps must be finite; `observed_at <= checked_at <= reviewed_at` when values coexist. Historical evidence is permitted with `historical`; there is no invented generic freshness cutoff. Future timestamps beyond a documented small clock-skew tolerance are invalid.

---

## Task 0: Commit the approved plan before implementation

**Files:**
- Add: `docs/superpowers/plans/2026-11-25-operator-reviewed-benefits.md`

**Step 1: Verify plan hygiene**

```bash
git diff --check
git status --short
```

Expected: only this plan is untracked/modified.

**Step 2: Commit**

```bash
git add docs/superpowers/plans/2026-11-25-operator-reviewed-benefits.md
git commit -m "docs: plan operator-reviewed benefit publications"
```

---

## Task 1: Freeze v1/v2 and add machine-readable v3 contracts and types

**Files:**
- Create: `community-app/src/data/fixtures/benefit-directory-v3-contract.json`
- Modify: `community-app/src/types/benefitDirectory.ts`
- Modify: `community-app/src/types/database.ts`
- Modify typed fixtures found by: `git grep -l 'BenefitDirectorySearchItem\|BenefitDirectoryPage\|BenefitCompanyDetail' -- community-app/src`

**Step 1: Write failing type/fixture tests**

Add a contract-fixture test that asserts every key, enum, nullability rule, text/byte bound, ordering rule, and invariant in the frozen contract above. Inventory all typed consumers before editing; do not assume only directory pages use these types.

```bash
cd community-app
npm test -- --run src/data/benefitDirectoryRepository.test.ts
npm run typecheck
```

Expected: FAIL because v3 contracts do not exist.

**Step 2: Add explicitly versioned types**

- Keep V1/V2 interfaces unchanged.
- Add `BenefitDirectorySearchItemV3`, `BenefitDirectoryPageV3`, `BenefitDirectoryOperatorSourceV3`, `BenefitDirectoryOperatorPublicationV3`, and `BenefitCompanyDetailV3`.
- Make the main repository interface deliberately return V3 while preserving exported V1/V2 decoder types.
- Update every typed fixture/consumer identified by the inventory command; do not weaken fields to optional.
- Update `database.ts` only with new RPC signatures.

**Step 3: Verify and commit**

```bash
npm run typecheck
cd ..
git diff --check
git add community-app/src/data/fixtures/benefit-directory-v3-contract.json community-app/src/types/benefitDirectory.ts community-app/src/types/database.ts community-app/src
git commit -m "feat: define exact benefit directory v3 contracts"
```

Stage only reviewed files if unrelated changes exist.

---

## Task 2: Implement exact v3 decoders and repository wiring

**Files:**
- Modify: `community-app/src/data/benefitDirectoryRepository.test.ts`
- Modify: `community-app/src/data/benefitDirectoryRepository.ts`

**Step 1: Write failing decoder tests**

Use the canonical fixture for valid production-shaped search/detail payloads. Reject unknown/private keys, sparse arrays, malformed/credential URLs, oversized strings, duplicate IDs/sources/limitations, bad ordering, inconsistent legacy/new totals, and bad chronology. Keep unchanged V1/V2 fixtures passing.

```bash
cd community-app
npm test -- --run src/data/benefitDirectoryRepository.test.ts
```

Expected: FAIL.

**Step 2: Implement separate exact decoders**

- Do not make V1/V2 fields optional.
- Call `search_benefit_companies_v3` and `get_benefit_company_v3` from the browser repository.
- Map missing v3 RPC (`PGRST202`) to explicit configuration/readiness failure, never an empty result.
- Enforce source/publication bounds before allocating mapped objects.

**Step 3: Verify and commit**

```bash
npm test -- --run src/data/benefitDirectoryRepository.test.ts
npm run typecheck
cd ..
git add community-app/src/data/benefitDirectoryRepository.ts community-app/src/data/benefitDirectoryRepository.test.ts
git commit -m "feat: decode benefit directory v3 responses"
```

---

## Task 3: Implement retained-input custody and source-registry validation

**Files:**
- Create: `scripts/operator_benefits/custody.py`
- Create: `scripts/operator_benefits/schema.py`
- Create: `scripts/tests/test_operator_benefit_custody.py`
- Create: `scripts/fixtures/operator-benefits/` synthetic fixture set

**Step 1: Write failing custody tests**

Test exact manifest-to-root inventory equality; missing/extra/replaced files; self-consistently rehashed tampering; symlinks, hard links, non-regular files, traversal, and descriptor-relative escape; pre-read per-file/cumulative byte limits; row count/order/company membership; private-origin, statement digest, URL, and company binding.

Define a reviewed source-registry record with exact fields:

- `source_binding_id`, `company_id`, `url`, `source_kind`;
- `ownership_scope: exact_entity | public_agency_exact_record | group_only | unresolved | third_party`;
- `rights_status: paraphrase_allowed | quote_allowed | discovery_only | prohibited`;
- `record_digest`, `checked_at`.

Unknown/group-only ownership cannot become `official_source_reviewed`. Source-registry bytes and digest must be part of every later binding.

```bash
python3 -m unittest scripts.tests.test_operator_benefit_custody -v
```

Expected: FAIL.

**Step 2: Implement bounded no-follow custody**

Use descriptor-relative opens with no-follow checks, single-link regular-file checks, exact inventory reconciliation, and byte preflights before semantic parsing. Never include retained content in exceptions.

**Step 3: Verify and commit**

```bash
python3 -m unittest scripts.tests.test_operator_benefit_custody -v
git add scripts/operator_benefits scripts/tests/test_operator_benefit_custody.py scripts/fixtures/operator-benefits
git commit -m "feat: validate retained benefit source custody"
```

---

## Task 4: Compile deterministic atomic candidates

**Files:**
- Create: `scripts/compile-operator-benefit-candidates.py`
- Create: `scripts/tests/test_operator_benefit_candidates.py`

**Step 1: Write failing semantic/compiler tests**

Cover atomic employer actions; rejection of category/title/generic welfare/culture/search snippets; wrong affiliate and cross-company/category replay; unsafe URL/text/private path/business-number patterns; required limitations; compound-statement rejection; duplicate proposition source grouping; deterministic output under reordered inputs.

`--dry-run` must be strictly read-only: it writes no output directory or temporary candidate artifact and prints aggregate counts/reason codes/digests only.

```bash
python3 -m unittest scripts.tests.test_operator_benefit_candidates -v
```

Expected: FAIL.

**Step 2: Implement canonical compiler output**

- Use explicit retained public-paraphrase fields; do not generate paraphrases heuristically or with an LLM.
- Derive proposition identity from canonical company/category/action/scope/conditions JSON.
- Authority comes only from the exact source-registry binding: exact company-owned/public-agency records may be `official_source_reviewed`; third-party is `operator_reviewed`; group/unresolved/prohibited is excluded or bounded as policy permits, never promoted.
- Emit canonical `candidate.json`, `operator-publications.jsonl`, `operator-publication-sources.jsonl`, `source-registry.jsonl`, `exclusions.json`, and `SHA256SUMS`.
- `candidate.json` lists every artifact name, byte count, row count, and SHA-256. `SHA256SUMS` contains exactly every output except itself, sorted by filename.
- Cap records, sources, text, and total output bytes.

**Step 3: Mutation-test output custody**

Test missing/extra/replaced/linked outputs and self-consistently rewritten manifest/checksum attempts.

**Step 4: Verify and commit**

```bash
python3 -m unittest scripts.tests.test_operator_benefit_candidates -v
python3 scripts/compile-operator-benefit-candidates.py \
  --retained-root scripts/fixtures/operator-benefits \
  --retained-manifest scripts/fixtures/operator-benefits/retained-manifest.json \
  --public-leads scripts/fixtures/operator-benefits/public-leads.jsonl \
  --company-index scripts/fixtures/operator-benefits/company-index.json \
  --source-registry scripts/fixtures/operator-benefits/source-registry.jsonl \
  --dry-run

git add scripts/compile-operator-benefit-candidates.py scripts/tests/test_operator_benefit_candidates.py
git commit -m "feat: compile operator benefit candidates"
```

---

## Task 5: Produce and validate authoritative independent-review receipts

**Files:**
- Create: `scripts/review-operator-benefit-candidates.py`
- Create: `scripts/build-operator-benefit-import.py`
- Create: `scripts/tests/test_operator_benefit_review.py`
- Create: `scripts/tests/test_operator_benefit_import.py`
- Add synthetic reviewer decisions under: `scripts/fixtures/operator-benefits/`

**Step 1: Write failing reviewer tests**

The reviewer command takes independent inputs: candidate directory, retained root/manifest, public leads, company index, source registry, reviewer decision file, producer ID, and reviewer ID. It reopens and recomputes all inventories/digests and validates each decision against permitted retained evidence.

Per-item decision exact fields: candidate ID, decision `approved | rejected`, reason codes, entailment, exact-entity scope, category, currentness/limitations, paraphrase safety, source-binding digest, reviewed candidate digest. Producer and reviewer IDs must differ.

Reject missing/duplicate/unknown decisions, narrative-only approval, changed retained/candidate/source bytes, and unsafe logs.

```bash
python3 -m unittest scripts.tests.test_operator_benefit_review -v
```

Expected: FAIL.

**Step 2: Implement receipt producer**

Emit canonical per-item decisions plus `reviewer-receipt.json` binding:

- exact candidate inventory and every candidate artifact digest;
- retained manifest/public-lead/company-index/source-registry digests;
- approved/rejected candidate IDs and per-item decision digest;
- producer/reviewer IDs and reviewed timestamp.

The reviewer tool may expose retained evidence to the independent reviewer process, but output/logs contain only public paraphrases, bounded metadata, reason codes, and digests.

**Step 3: Write failing import-builder tests**

Make the builder accept candidate directory and receipt directory as independent inputs and recompute both. Reject a self-consistent forged import bundle, altered item/source binding, changed decisions, duplicate IDs, bad chronology, and unsafe fields.

**Step 4: Implement import builder**

Emit a public-only import directory. Bind every batch/item/publication/source row to the recomputed candidate inventory digest, reviewed candidate digest, source-registry digest, decision digest, and receipt digest.

**Step 5: Verify and commit**

```bash
python3 -m unittest scripts.tests.test_operator_benefit_review scripts.tests.test_operator_benefit_import -v
git add scripts/review-operator-benefit-candidates.py scripts/build-operator-benefit-import.py scripts/tests/test_operator_benefit_review.py scripts/tests/test_operator_benefit_import.py scripts/fixtures/operator-benefits
git commit -m "feat: bind independent benefit reviews"
```

---

## Task 6: Add operator authority tables and immutable constraints

**Files:**
- Create: `supabase/migrations/202611250001_operator_reviewed_benefits.sql`
- Create: `supabase/tests/database/benefit_operator_publications.test.sql`

**Step 1: Write failing pgTAP tests**

Test batches, immutable reviewed items, revisioned publications, publication sources, and append-only events. Assert strict bounds/enums/digests, exact company FK, one active lineage revision, predecessor consistency, RLS/no browser grants, and absence of retained statements/quotes/bodies/paths from every table schema and error/event projection.

Test immutability of candidate identity/digest bindings and public reviewed fields—not private “candidate bytes,” which must never be stored.

```bash
cd community-app
npm run db:test -- ../supabase/tests/database/benefit_operator_publications.test.sql
```

Expected: FAIL.

**Step 2: Implement schema and enforcement**

Use deferred lineage constraints and append-only UPDATE/DELETE/TRUNCATE rejection. Store only public paraphrases, bounded scope/limitations, public source metadata, and digest bindings. Enable RLS and revoke direct table access from browser roles.

**Step 3: Verify and commit**

```bash
npm run db:test -- ../supabase/tests/database/benefit_operator_publications.test.sql
npm run db:lint
cd ..
git add supabase/migrations/202611250001_operator_reviewed_benefits.sql supabase/tests/database/benefit_operator_publications.test.sql
git commit -m "feat: add operator benefit authority tables"
```

---

## Task 7: Add service-only apply function and concurrency guarantees

**Files:**
- Modify: `supabase/migrations/202611250001_operator_reviewed_benefits.sql`
- Create: `supabase/tests/database/benefit_operator_publication_apply.test.sql`
- Create: `supabase/tests/database/zz_benefit_operator_publications_concurrency.test.sql`

**Step 1: Write failing apply tests**

Test digest/count validation before writes, exact replay, changed-payload rejection, approve/replace/withdraw events, bidirectional staged-versus-persisted equality, zero residue on late failure, one concurrent activation winner, and no split lineage.

```bash
cd community-app
npm run db:test -- ../supabase/tests/database/benefit_operator_publication_apply.test.sql
npm run db:test -- ../supabase/tests/database/zz_benefit_operator_publications_concurrency.test.sql
```

Expected: FAIL.

**Step 2: Implement locked apply path**

Use a transaction advisory lock keyed by batch/digest. Recompute database-side canonical payload digests where feasible, require all independent bindings, and compare staged versus persisted public rows in both directions before success. The browser receives no execute grant.

**Step 3: Verify and commit**

```bash
npm run db:test -- ../supabase/tests/database/benefit_operator_publication_apply.test.sql
npm run db:test -- ../supabase/tests/database/zz_benefit_operator_publications_concurrency.test.sql
npm run db:lint
cd ..
git add supabase/migrations/202611250001_operator_reviewed_benefits.sql supabase/tests/database/benefit_operator_publication_apply.test.sql supabase/tests/database/zz_benefit_operator_publications_concurrency.test.sql
git commit -m "feat: apply revision-bound benefit reviews"
```

---

## Task 8: Add exact company alias storage and query behavior

**Files:**
- Create: `supabase/migrations/202611250002_benefit_directory_v3.sql`
- Create: `supabase/tests/database/benefit_company_aliases.test.sql`
- Create: `supabase/tests/database/zz_benefit_company_aliases_concurrency.test.sql`

**Step 1: Write failing alias tests**

Test exact binding/no browser access; four CJ query variants; canonical display result; studios remaining separate; overlapping canonical and multiple alias hits deduplicating to one company; `total` using the same logical matched-company relation as page rows; multi-page companies before/after alias hits; cursor continuation without duplicate/omission; concurrent collision activation; and no global `CJ`/`ENM` substring rewrite.

Add realistic-corpus `EXPLAIN (FORMAT JSON)` assertions proving indexed alias lookup and bounded candidate work. Avoid brittle cost numbers; assert selected index/relation and absence of unbounded sequential alias scans.

```bash
cd community-app
npm run db:test -- ../supabase/tests/database/benefit_company_aliases.test.sql
npm run db:test -- ../supabase/tests/database/zz_benefit_company_aliases_concurrency.test.sql
```

Expected: FAIL.

**Step 2: Implement private aliases**

Seed `CJ ENM`, `CJENM`, and `씨제이 ENM` for `KR-CRN-1101111109134`. Normalize case/legal markers/ASCII whitespace only. Use a unique active normalized alias and indexed lookup.

**Step 3: Verify and commit**

```bash
npm run db:test -- ../supabase/tests/database/benefit_company_aliases.test.sql
npm run db:test -- ../supabase/tests/database/zz_benefit_company_aliases_concurrency.test.sql
npm run db:lint
cd ..
git add supabase/migrations/202611250002_benefit_directory_v3.sql supabase/tests/database/benefit_company_aliases.test.sql supabase/tests/database/zz_benefit_company_aliases_concurrency.test.sql
git commit -m "feat: add exact benefit company aliases"
```

---

## Task 9: Add bounded v3 search/detail RPCs and compatibility proof

**Files:**
- Modify: `supabase/migrations/202611250002_benefit_directory_v3.sql`
- Create: `supabase/tests/database/benefit_directory_v3.test.sql`
- Modify: `supabase/tests/database/benefit_directory_read_model.test.sql`
- Use: `community-app/src/data/fixtures/benefit-directory-v3-contract.json`

**Step 1: Write failing SQL contract tests**

Assert exact fixture keys/semantics, four-tier aggregate invariants, legacy-field semantics, shared total/page matched relation, `has benefits` using the new total, bounded detail/source arrays, deterministic ordering, grants, and zero private fields.

Snapshot v1/v2 definitions, grants, and production-shaped results before migration and compare after migration. Do not `CREATE OR REPLACE` v1/v2.

```bash
cd community-app
npm run db:test -- ../supabase/tests/database/benefit_directory_v3.test.sql
npm run db:test -- ../supabase/tests/database/benefit_directory_read_model.test.sql
```

Expected: FAIL for v3 and PASS for unchanged v1/v2 baseline.

**Step 2: Implement v3 only**

Union indexed canonical/alias matches into one materialized matched-company relation used by both total and page queries. Deduplicate before canonical `(normalized_name, company_id)` ordering/cursor. Aggregate all four active tiers from one bounded authority relation. Enforce page 50, legacy publications 200, claims 200, operator publications 200, sources per publication 8.

**Step 3: Verify and commit**

```bash
npm run db:test -- ../supabase/tests/database/benefit_directory_v3.test.sql
npm run db:test -- ../supabase/tests/database/benefit_directory_read_model.test.sql
npm run db:lint
cd ..
git add supabase/migrations/202611250002_benefit_directory_v3.sql supabase/tests/database/benefit_directory_v3.test.sql supabase/tests/database/benefit_directory_read_model.test.sql
git commit -m "feat: add bounded benefit directory v3 RPCs"
```

---

## Task 10: Build a strictly local dry-run/apply/read-back importer

**Files:**
- Create: `scripts/apply-operator-benefit-import.mjs`
- Create: `scripts/apply-operator-benefit-import.test.mjs`
- Create: `supabase/tests/operator_benefit_importer_integration.sh`
- Modify: `community-app/package.json`

**Step 1: Write failing preflight/process tests**

The command must not accept an arbitrary `DATABASE_URL`. It obtains the DB target from `supabase status -o json`, then verifies loopback host, expected local port/database, `supabase/config.toml` project ID, running local container identity, and migration catalog. Test rejection of hosted/non-loopback URLs, port/project/container mismatch, malformed independent inputs, symlinks, timeout, signals, psql failure, and unsafe temp paths.

Future hosted apply requires a separate command and approval design; it must not reuse this local importer.

```bash
node --test scripts/apply-operator-benefit-import.test.mjs
```

Expected: FAIL.

**Step 2: Implement independent-input recomputation**

Accept candidate directory, receipt directory, and import directory separately. Recompute all bytes, inventories, and bindings before staging. Use a `0700` `$TMPDIR` workspace, no shell credential interpolation, pre-read bounds, signal-safe cleanup, and redacted aggregate-only diagnostics.

**Step 3: Write and implement integration tests**

Prove dry-run zero residue, apply, replay, forged self-consistent bundle rejection, changed-payload rejection, late rollback, and bidirectional read-back. The shell script must emit exactly one final `Tests=<positive integer>` line on stdout.

Add package commands `operator-benefit:apply:dry-run`, `operator-benefit:apply`, and `db:test:operator-benefit-importer`.

**Step 4: Verify and commit**

```bash
node --test scripts/apply-operator-benefit-import.test.mjs
cd community-app
npm run db:test:operator-benefit-importer
cd ..
git add scripts/apply-operator-benefit-import.mjs scripts/apply-operator-benefit-import.test.mjs supabase/tests/operator_benefit_importer_integration.sh community-app/package.json
git commit -m "feat: apply reviewed benefits to local database"
```

---

## Task 11: Render four authority tiers in search and detail UI

**Files:**
- Modify: `community-app/src/pages/BenefitsDirectoryPage.test.tsx`
- Modify: `community-app/src/pages/BenefitsDirectoryPage.tsx`
- Modify: `community-app/src/pages/BenefitDirectoryCompanyPage.test.tsx`
- Modify: `community-app/src/pages/BenefitDirectoryCompanyPage.tsx`
- Modify: `community-app/src/styles/benefits.css`

**Step 1: Write failing search-card tests**

Test `확인된 복지 정보 있음`, total proposition count, nonzero badges ordered `공식 확인`, `공식 출처 확인`, `운영자 검토 정보`, `커뮤니티 확인`; exact categories; zero copy including `복지가 없다는 뜻은 아닙니다.`; and readiness errors not masquerading as zero.

**Step 2: Implement and verify search card**

```bash
cd community-app
npm test -- --run src/pages/BenefitsDirectoryPage.test.tsx
```

**Step 3: Write failing detail tests**

Test separate operator authority groups/cards; category, safe source link, dates, scope/condition, limitations; no private/raw fields in DOM; and unchanged promoted-claim de-duplication/hash focus.

**Step 4: Implement and verify detail**

Use decoded server counts, do not recompute totals from partial detail arrays. External links use safe HTTPS URLs and `rel="noreferrer"`.

```bash
npm test -- --run src/pages/BenefitsDirectoryPage.test.tsx src/pages/BenefitDirectoryCompanyPage.test.tsx src/data/benefitDirectoryRepository.test.ts
npm run typecheck
npm run lint
npm run build
```

**Step 5: Commit exact files**

```bash
cd ..
git add community-app/src/pages/BenefitsDirectoryPage.tsx community-app/src/pages/BenefitsDirectoryPage.test.tsx community-app/src/pages/BenefitDirectoryCompanyPage.tsx community-app/src/pages/BenefitDirectoryCompanyPage.test.tsx community-app/src/styles/benefits.css
git commit -m "feat: show reviewed benefits by authority"
```

---

## Task 12: Integrate scanner, verifier, and release-gate evidence

**Files:**
- Create: `scripts/verify-operator-benefit-release.mjs`
- Create: `scripts/verify-operator-benefit-release.test.mjs`
- Modify: `scripts/verify-benefit-claims-release.mjs`
- Modify: `scripts/verify-benefit-claims-release.test.mjs`
- Modify: `scripts/release-gate.mjs`
- Modify: `scripts/release-gate.test.mjs`

**Step 1: Write failing scanner/verifier tests**

Require full candidate→receipt→import→DB revision bindings, public-field allowlists, actual v3 decoder execution, and rejection of retained text/quote/private path/credential URL/business number/unexpected keys.

**Step 2: Write failing release-evidence tests**

Update and test the existing `DATABASE_TEST_STEPS`, `MANDATORY_DATABASE_TEST_STEPS`, release-plan inventory, ordered-transcript validator, evidence schema, and shared local/development core. Add `test-operator-benefit-importer` as mandatory.

Mutation-test missing, duplicated, zero, truncated, stderr, unterminated, and out-of-order `Tests=` summaries. The integration script must produce exactly one terminal positive summary.

```bash
node --test scripts/verify-operator-benefit-release.test.mjs scripts/verify-benefit-claims-release.test.mjs scripts/release-gate.test.mjs
```

Expected: FAIL.

**Step 3: Implement and verify**

Private real inputs are required only for explicit real-candidate steps; ordinary CI uses synthetic fixtures. Keep constituent verification distinct from composite production release state.

```bash
node --test scripts/verify-operator-benefit-release.test.mjs scripts/verify-benefit-claims-release.test.mjs scripts/release-gate.test.mjs
node scripts/verify-operator-benefit-release.mjs
```

**Step 4: Commit**

```bash
git add scripts/verify-operator-benefit-release.mjs scripts/verify-operator-benefit-release.test.mjs scripts/verify-benefit-claims-release.mjs scripts/verify-benefit-claims-release.test.mjs scripts/release-gate.mjs scripts/release-gate.test.mjs
git commit -m "test: gate operator benefit publications"
```

---

## Task 13: Document operations, then compile and independently review the complete real candidate

**Files:**
- Create: `docs/operations/operator-benefit-publication.md`
- Modify: `docs/operations/community-release-runbook.md`
- Modify: `docs/operations/community-release-checklist.md`
- Local-only artifacts: profile data directory, never Git or repository `$TMPDIR` output

**Step 1: Write and commit the runbook before final verification**

Document inventory validation, read-only dry-run, candidate build, reviewer decision/receipt, import build, local preflight, local dry-run/apply/read-back, replace/withdraw, rollback, and separate hosted/push/PR/merge/deploy approvals.

```bash
git add docs/operations/operator-benefit-publication.md docs/operations/community-release-runbook.md docs/operations/community-release-checklist.md
git commit -m "docs: add reviewed benefit publication runbook"
```

**Step 2: Compile the complete retained inventory locally**

Use all retained roots declared by the authoritative manifest. If any bundle/file/binding is absent or mismatched, fail the entire real compile; do not silently use only `domestic-10`. Record only aggregate company/proposition/source/authority/category/exclusion/duplicate counts and digests.

**Step 3: Run independent review with retained evidence access**

The independent reviewer receives the candidate directory plus permitted retained roots and exact source registry, produces per-item decisions, and runs `review-operator-benefit-candidates.py`. Narrative approval is insufficient. Rejected/ambiguous items remain outside the import bundle.

**Step 4: Build, but do not yet apply, the real import bundle**

Recompute candidate and receipt inputs with `build-operator-benefit-import.py`. Store artifacts outside Git. The final apply occurs only after the exact implementation HEAD is frozen in Task 14.

---

## Task 14: Verify one exact committed HEAD and produce an external revision-bound handoff

**Tracked files:** None. The final handoff is external under the active profile data/evidence directory so recording its target HEAD does not change that HEAD.

**Step 1: Freeze and record the implementation revision**

```bash
git diff --check
test -z "$(git status --porcelain=v1)"
git rev-parse HEAD
git merge-base HEAD origin/master
```

Record exact HEAD/base outside Git. Do not make another tracked-file commit after this point unless all following steps are rerun for the new HEAD.

**Step 2: Reset local DB and run all DB suites**

```bash
cd community-app
npm run db:reset
npm run db:test
npm run db:test:benefit-title-upgrade
npm run db:test:benefit-title-upgrade-isolation
npm run db:test:benefit-seed-importer
npm run db:test:opendart-benefit-importer
npm run db:test:operator-benefit-importer
npm run db:lint
```

Expected: PASS with positive counts.

**Step 3: Rebuild real artifacts from bound inputs and apply locally**

Re-run real candidate compile, independent receipt validation, and import build from their authoritative independent inputs. Run local dry-run, assert zero residue, then local apply/read-back. Verify exact rows in both directions, four-tier v3 counts/categories, CJ alias pagination, v1/v2 snapshots, and zero private fields.

Do not call hosted Supabase.

**Step 4: Run all tracked Python and Node tests deterministically**

```bash
cd ..
python3 -m unittest scripts.tests.test_operator_benefit_custody scripts.tests.test_operator_benefit_candidates scripts.tests.test_operator_benefit_review scripts.tests.test_operator_benefit_import -v
python3 -m unittest scripts.tests.test_generate_company_benefits_artifacts_redaction -v
mapfile -t NODE_TESTS < <(git ls-files 'scripts/*.test.mjs' | LC_ALL=C sort)
node --test "${NODE_TESTS[@]}"
```

Expected: PASS; the external handoff records the exact sorted test inventory and counts.

**Step 5: Run complete frontend and privacy verification**

```bash
cd community-app
npm run check
npm run build
cd ..
node scripts/verify-benefits-artifacts.mjs
node scripts/verify-operator-benefit-release.mjs
node scripts/verify-benefit-claims-release.mjs
git diff --check
test -z "$(git status --porcelain=v1)"
```

Expected: PASS and clean tree on the same HEAD from Step 1.

**Step 6: Perform independent spec and security/code-quality reviews**

Resolve every Critical/Important finding with tests. Any tracked change invalidates the frozen HEAD: commit it and restart Task 14 from Step 1.

**Step 7: Write external revision-bound handoff**

Record outside Git:

- exact branch, HEAD, base, migration names/hashes;
- candidate inventory/artifact digests, reviewer receipt/decision digest, import digest, and DB read-back digest without sensitive contents;
- exact commands, test inventories, and counts;
- local dry-run/apply/read-back state;
- remote push, PR, merge, hosted migration/import/read-back, Pages deploy, and composite release states separately as `NOT RUN` unless separately authorized and executed.

Do not push until explicitly requested.
