# Operator-benefit Evidence Authority v3 Design

## Status and decision

This design records the approved bounded lane for the **235 currently claimed company-owned candidate-eligible leads** in the aggregate-v2 evidence. The number 235 describes an untrusted priority selection, not 235 approved, official, verified, or publishable sources. Each selected lead remains reject/rework until evidence authority v3 independently proves every required fact.

The original aggregate-v2 population of 1,205 source bindings remains the immutable audit baseline. Evidence authority v3 does not rewrite, upgrade, or replace the v2 authority package. It creates a new immutable revision for an exact digest-selected subset. The other 970 v2 bindings retain their existing rework/discovery state.

## Goals

1. Select exactly the 235 aggregate-v2 bindings currently classified as company-owned and candidate-eligible, using a deterministic selection digest.
2. Acquire bounded credential-free HTTPS evidence without treating acquisition as adjudication.
3. Retain the minimum private bytes needed to prove benefit-span entailment, exact legal-entity scope, source ownership or public-agency relation, and the separately adjudicated reuse basis.
4. Produce an independently adjudicated canonical v3 source authority and a public, privacy-safe priority-lane registry.
5. Allow the existing candidate/reviewer/import chain to consume only v3 rows with exact candidate-to-evidence bindings.
6. Permit local database dry-run/apply/read-back for rows that pass every authority and candidate-review gate.

## Non-goals

- Re-reviewing all 1,205 aggregate-v2 bindings in this revision.
- Calling any selected lead approved, official, or verified before v3 adjudication succeeds.
- Modifying the v2 authority package, aggregate, review packages, or audit conclusions.
- Accepting third-party sources in the 235 priority lane.
- Browser login, cookies, credentials, interactive authentication, JavaScript browser automation, hosted services, or database-backed acquisition.
- Hosted migration/import, push, PR, merge, deployment, or production release.
- Publishing quotes. `quote_publication_allowed` is always `false` in this scope, including when a source has a permissive reuse basis.
- Inventing a cryptographic signer or treating a self-attested digest as evidence authority.
- Defending against an arbitrary malicious process running as the same UID.

## Existing contracts and the gap

The current chain has useful fail-closed boundaries:

- `authority_package.py` preserves all 1,205 v2 source bindings and emits pending authority assignments.
- `source_review_authority.py` defines the authority ceiling: complete independent authority, no flags, zero blocked/duplicate occurrences, exact retained span, substantive 2xx reachability, exact entity, source kind, and rights basis.
- `source_review.py` prevents a reviewer decision from exceeding the authority input.
- `source_review_aggregate.py` performs neutral union, validates registry parity, separates candidate-eligible from discovery-only rows, and emits privacy-safe aggregates.
- `custody.py`, `candidates.py`, the independent candidate reviewer, import builder, and local importer bind later artifacts to exact input digests.

All current v2 authority assignments are pending, so reviewer response digests cannot legitimately create candidate registry rows. The missing component is an independently reproducible evidence-acquisition and adjudication package that can establish complete v3 authority without mutating v2.

## Chosen architecture

Use three strictly separated artifact classes:

1. **Private acquisition package** — transport receipts and minimal retained evidence excerpts produced by an acquisition observer. It is evidence input, never canonical authority.
2. **Canonical v3 authority package** — independently adjudicated rows bound to retained private bytes, the selected-set digest, and external immutable pins. This package sets the maximum decision permitted downstream.
3. **Public priority-lane registry** — a privacy-safe projection derived mechanically from complete v3 authority rows. It contains public source metadata needed by the candidate compiler, but no names, text, quotes, bodies, private paths, or evidence locators.

This separation prevents a network observer from self-approving evidence and prevents public artifacts from becoming a covert evidence store.

### Rejected alternatives

- **Rewrite v2 in place:** rejected because it destroys the original 1,205-row rework audit and makes later conclusions impossible to attribute to a revision.
- **Let source reviewers supply live digests and approve:** rejected because a self-consistent reviewer package cannot prove what bytes were observed or retained.
- **Retain full response bodies by default:** rejected because it exceeds the minimum evidence need and expands private-data and rights risk.
- **Treat company hostname as legal-entity proof:** rejected because brands, groups, subsidiaries, franchises, and regional affiliates can share domains.
- **Call a partial 235 aggregate “complete”:** rejected because it falsely implies all 1,205 bindings were adjudicated.

## Roles and separation of duties

### Acquisition observer

The acquisition observer receives the exact selected-set manifest and fixed external pins. It may perform bounded HTTPS requests and extract minimal evidence. It records transport facts and retained evidence bytes. It cannot set any canonical authority field, source eligibility, candidate status, or registry disposition.

### Independent evidence adjudicator

The independent adjudicator must have an identity distinct from the acquisition observer. It independently opens the retained private bytes and transport receipt, recomputes all digests and bindings, and decides the authority fields. It cannot rely on observer-authored conclusions, a hostname inference, or narrative approval.

The package builder rejects equal observer/adjudicator IDs, missing adjudication coverage, duplicate decisions, unknown decisions, changed evidence bytes, and any accepted row that exceeds the evidence contract. No row can self-approve.

Candidate review remains a later independent role. Evidence adjudication proves source authority; it does not approve the producer-authored public benefit paraphrase.

## Exact selection of the priority lane

The selector consumes, as separately pinned inputs:

- the immutable aggregate-v2 package;
- the immutable v2 authority package and assignment pin;
- the aggregate-v2 canonical decisions and candidate registry projection;
- the expected v2 baseline count of 1,205.

It selects only rows whose aggregate-v2 classification currently claims:

- candidate eligible;
- source kind `company_owned`;
- exact canonical authority binding resolution;
- no third-party source kind.

The selector does **not** trust the claimed classification as proof. It merely prioritizes acquisition. It emits `priority-selection.jsonl` with exactly 235 digest-only rows and `manifest.json` containing:

- schema and policy versions;
- exact aggregate-v2, authority-v2, assignment, and registry pins;
- baseline count `1205`;
- selected count `235`;
- unselected count `970`;
- ordered selected binding-ID digest;
- ordered selected input-binding digest;
- exact file inventory and digests;
- status `untrusted_priority_leads`.

The selected-set digest is the SHA-256 of canonical selection bytes, not a caller-supplied label. Every acquisition shard, adjudication package, aggregate, registry row, candidate artifact, and review receipt binds this digest.

## Bounded acquisition protocol

Acquisition uses a new fixed Python CLI and standard-library HTTPS client. It accepts no executable path, arbitrary command manifest, browser profile, cookie jar, header file, proxy command, or plugin.

### URL and network rules

- Only canonical credential-free `https://` URLs from the selected authority binding are requested.
- Reject userinfo, fragments, malformed ports, IP-literal hosts, localhost, single-label hosts, and non-ASCII/control characters.
- Resolve each hop and reject if any address is loopback, private, link-local, multicast, reserved, unspecified, documentation-only, carrier-grade NAT, or otherwise non-global.
- Connect only to the validated resolved addresses while preserving TLS SNI and hostname verification.
- Revalidate every redirect target before following it.
- Permit at most 3 redirects and reject HTTPS downgrade, credential injection, unsupported schemes, and redirect loops.
- Use fixed connect/read/total timeouts and a fixed small user agent.
- Accept only an explicit allowlist of textual HTML/plain/PDF content types required by the extractor. Reject archives, executable content, media, multipart responses, and missing/ambiguous types.
- Bound headers, compressed and decompressed bytes, expansion ratio, per-response bytes, total bytes, DNS answers, and elapsed time before semantic parsing.
- A 2xx response is substantive only when the permitted decoder yields non-empty evidence-bearing content; login pages, consent walls, generic error shells, and empty documents fail.
- No browser login, JavaScript execution, credentials, cookies, authorization headers, or hosted/DB service is permitted.

Acquisition fanout uses fixed deterministic shards over the 235 selected binding IDs. The implementation plan uses 10 shards (`00`–`09`) to align with existing review operations, with counts derived from the selected manifest rather than assumed equal. Each shard is independently retryable, but output is immutable and no-clobber; a retry uses a new output leaf.

## Minimal private capture policy

Full response bodies are not retained by default. For each observed response, the private acquisition package retains only:

1. the exact minimal excerpt bytes needed to determine whether the retained benefit span is entailed;
2. the exact minimal excerpt bytes needed to prove the selected legal entity and its scope;
3. the exact minimal excerpt bytes needed to prove company ownership or the public-agency relation;
4. the exact minimal excerpt bytes needed to adjudicate the rights/reuse basis, when that basis appears in the response;
5. a response digest and transport receipt.

Excerpts may overlap and are deduplicated by byte range. Each excerpt has a purpose enum, byte digest, length, media type/decoder, and either:

- exact byte offsets into independently retained response bytes; or
- an exact normalized-span binding containing normalization algorithm/version, normalized response digest, start/end offsets, and exact excerpt digest.

The package also records canonical locator, redirect-hop digests, final-locator digest, response digest, status, checked-at timestamp, content type, content length observed, TLS/transport outcome category, and extraction algorithm version.

If the response bytes needed to recompute the response digest and verify the excerpt binding cannot be retained under the applicable policy, the row is rejected or sent to rework. An observer-authored digest without independently reopenable retained bytes is not authority.

The normal acquisition projection retains only the minimal excerpts. A row cannot become permitting, however, unless the verifier can recompute the source response digest from independently retained private bytes. In practice that requires retaining the exact bounded response body privately for a permitting row; if policy or storage constraints prevent that retention, the row is rejected/reworked. A segment set that cannot reproduce the full response digest and a “digest recorded by the fetcher” are never sufficient.

### Rights and quote policy

Public accessibility is not reuse permission. Rights/reuse basis is a separate policy fact adjudicated from retained private evidence and an exact policy version. Allowed v3 values are bounded enums such as `official_factual_paraphrase_policy`, `explicit_permissive_reuse`, `public_access_only`, `explicit_prohibition`, and `unavailable`.

For this priority lane:

- `public_access_only`, `explicit_prohibition`, and `unavailable` reject candidate eligibility;
- an allowed factual-paraphrase basis may permit `paraphrase_allowed`;
- `quote_publication_allowed` is always `false` regardless of evidence;
- explicit quote permission, if encountered, is recorded only as private policy evidence and does not enable quote publication in this scope.

## Exact legal-entity proof

A company-owned hostname, brand, logo, group name, or “about us” claim is insufficient. A complete row requires retained evidence that binds the source and benefit statement to the exact selected legal entity.

Permitting outcomes are:

- `exact_entity` for a company-owned source; or
- `public_agency_exact_record` for an exact public-agency record.

`group_only`, `affiliate_only`, `brand_only`, `regional_entity_only`, `third_party`, `conflict`, and `unresolved` are reject/rework outcomes. If the benefit applies to a parent, subsidiary, affiliate, group, franchise, or different jurisdiction and the selected legal entity is not explicit, the row is rejected. The adjudicator cannot infer identity from matching hostname or brand.

## Canonical v3 authority row

A canonical v3 authority row is exact-key and complete. It binds:

- v2 authority `binding_id`, `binding_sha256`, company ID, and source-URL digest;
- priority selected-set digest and source selection-row digest;
- private acquisition package manifest digest, transport-receipt digest, and retained-evidence record digest;
- response digest, canonical-locator digest, checked-at, excerpt bindings, and extraction version;
- observer ID and distinct adjudicator ID;
- `review_status`;
- `body_integrity_review`;
- `check_time_review`;
- `retained_span_entailment`;
- `entity_review`;
- `source_kind_review`;
- `rights_review` and rights-evidence binding;
- `quote_publication_allowed: false`;
- `flags`, `flag_occurrence_counts`, `blocked_occurrence_count`, and `duplicate_occurrence_count`;
- fixed reason codes and row digest.

A row is candidate-permitting only when all of the following hold:

- every field is explicit and schema-valid;
- `review_status == complete_independent_authority`;
- the observer and adjudicator differ;
- selected-set and all external pins match;
- `flags == []` and `flag_occurrence_counts == {}`;
- blocked and duplicate occurrence counts are both zero;
- substantive credential-free HTTPS reachability is independently verified as 2xx;
- the exact retained benefit span is entailed;
- independently retained bytes and excerpt bindings verify;
- legal-entity scope is exact;
- source kind is `company_owned_page` or `public_agency_record` with the matching exact-entity relation;
- rights policy permits factual paraphrase;
- quote publication remains false.

Missing, null, pending, group-only, conflicting, inaccessible, unverifiable, non-substantive, public-access-only, or self-attested evidence is reject/rework. Third-party rows are excluded from this lane even if the v2 lead claimed otherwise.

## Immutable package custody

All private roots and output roots are absolute, canonical, current-user-owned, and mode `0700`; files are mode `0600`, regular, single-link, and opened no-follow. Readers enforce exact bounded trees, fixed depth/file/byte/row limits, descriptor identity stability, and external caller-owned SHA-256 pins.

Builders write to an owned `0700` stage, create files with `O_EXCL` mode `0600`, fsync files and directories, verify the stage against independent inputs, then publish with atomic no-clobber rename. They read back the final package. Concurrent losers clean only their own identity-checked stage. Existing output is never overwritten.

These controls address cooperating processes and accidental mutation. They do not claim protection from an arbitrary attacker with the same UID, who can inspect process memory or mutate user-owned state outside these assumptions.

No cryptographic signing key is introduced. Authority comes from independently reopened retained bytes, distinct-role adjudication, exact external pins, deterministic verification, and a separate transport receipt—not from a signature-shaped field or self-attested digest.

## Neutral union and priority-lane registry

The v3 aggregator consumes the exact selection package, all acquisition packages, all adjudication packages, and their external pins. It requires exact union over the 235 selected bindings: no omission, duplicate, extra, or cross-shard movement.

It emits two classes of output:

- private canonical decisions/rework records and aggregate-only diagnostics;
- a separately named public `operator-benefit-priority-source-registry-v3` containing only complete, candidate-permitting company-owned/public-agency rows.

It must never name this output as the completion registry for all 1,205. Its manifest declares:

- `baseline_v2_binding_count: 1205`;
- `priority_selected_count: 235`;
- `priority_adjudicated_count: 235` only when exact union is complete;
- accepted/rework/rejected counts within the priority lane;
- `unselected_v2_rework_count: 970`;
- `full_v2_completion: false`;
- exact selected-set digest and external pins.

The other 970 remain unchanged in v2 rework/discovery. The aggregator cannot reinterpret their absence as acceptance, rejection, or completion.

## Public privacy boundary

Public candidate projections, the priority registry, logs, errors, CLI stdout/stderr, and local-import protocol output must not contain:

- source URL or final URL;
- company or legal name;
- retained statement, excerpt text, source text, quote, or body;
- private origin or path;
- credentials, cookies, tokens, headers, or network addresses.

The priority registry uses opaque source binding IDs and digests, canonical company IDs, bounded enums, timestamps, and policy/version identifiers only. The candidate working package is private `0600` custody because it contains the producer-authored paraphrase; any public candidate projection before import is digest/enums only and contains no text. Candidate compilation joins the priority registry to separately pinned private working inputs through exact digest bindings and may not leak a locator, name, evidence text, or paraphrase through logs. Only an independently approved paraphrase enters the local import payload as product data.

Every CLI follows an aggregate-only terminal protocol: fixed status/reason codes, counts, and digests. Exceptions never interpolate input content. Privacy scanners recursively reject forbidden keys and URL/path-like string values.

## Candidate compilation and review

The candidate compiler may consume the v3 priority registry only after verifying exact:

- priority selected-set and registry package pins;
- candidate observation to v2 authority binding;
- candidate to v3 evidence-authority row digest;
- source binding to company ID;
- retained producer statement digest and exact evidence-span binding;
- source policy `paraphrase_allowed` and `quote_publication_allowed == false`.

A candidate is a concrete atomic employer action. Category labels, page titles, generic culture/welfare prose, search snippets, and non-actions are excluded. The compiler does not copy the original sentence or excerpt. It accepts only an explicit producer-authored paraphrase field that differs from retained evidence and passes bounded similarity/verbatim checks. No LLM or heuristic text generation occurs in the authority pipeline.

The compiler emits pending candidates only. A later independent candidate reviewer reopens the candidate, retained evidence authority, public priority registry, and external pins. It approves or rejects each exact candidate digest. Import contains only candidate rows approved by this second review.

## Local database authorization and release boundary

The user authorizes local database dry-run/apply/read-back for rows that pass all evidence-authority and candidate-review gates. The importer must still verify local Supabase identity, loopback target, project/config/container/migration identity, exact input pins, and zero private fields. Dry-run proves rollback and zero residue. Apply is followed by bidirectional read-back. Local Supabase ports are stopped after verification.

This authorization does not include hosted migration/import, hosted read-back, push, PR, merge, deployment, or production release.

## Failure behavior

- Selection count/digest differs from exactly 235: reject the lane.
- Aggregate-v2 baseline differs from 1,205 or selected/unselected reconciliation differs from 235/970: reject.
- Unsafe URL, DNS result, redirect, content type, size, timeout, login wall, or non-substantive response: reject/rework the row.
- Required retained bytes unavailable: reject/rework; never accept a digest-only claim.
- Excerpt offsets or normalized binding fail: reject the package.
- Exact legal entity absent or group/affiliate ambiguous: reject/rework.
- Rights basis is only public accessibility: reject.
- Observer equals adjudicator or coverage is incomplete: reject the package.
- Third-party result appears in the priority registry: reject the aggregate.
- Any private field appears in public artifacts or terminal output: release blocker.
- Output exists, changes during read, or publication/read-back is indeterminate: fail closed and preserve evidence.
- Partial 235 adjudication: report priority-lane progress only; do not emit a complete priority registry and never report full-v2 completion.

## Test strategy

### Tracked synthetic fixture

A small tracked fixture covers successful company-owned and public-agency records plus unsafe redirects, global-IP failures, oversized responses, unsupported content, offset mismatch, normalized-span mismatch, missing retained bytes, self-attested digests, exact-entity failure, affiliate ambiguity, public-access-only rights, role collision, third-party exclusion, privacy leakage, and concurrent no-clobber publication.

A local synthetic HTTPS server supplies deterministic transport cases without public network access.

### Private real-tree read-only gate

One explicit gate opens the real private v2 authority/aggregate tree read-only, verifies external pins and exact 1,205/235/970 reconciliation, computes the selected-set digest, and exits without network, output package, temp artifact, database, or file mutation. Its terminal output is aggregate-only. Ordinary CI does not require private data.

### End-to-end gates

- selection RED/GREEN and exact union;
- bounded acquisition and retention verification;
- independent adjudication and immutable package verification;
- neutral priority aggregation with `full_v2_completion: false`;
- exact candidate-to-evidence binding and paraphrase-only compilation;
- independent candidate review/import construction;
- local Supabase dry-run/apply/read-back and stopped ports;
- privacy scanners over registry, candidate, logs, database rows, and protocol output;
- two-stage review: first spec compliance, then code/security quality.

## Completion criteria

1. A deterministic, externally pinned manifest selects exactly 235 untrusted priority leads from the 1,205-row v2 baseline and preserves 970 unchanged rework/discovery rows.
2. Every permitting v3 row is independently verifiable from retained private bytes and a separate transport receipt.
3. Every permitting row proves exact retained span, exact legal entity, permitted company/public-agency kind, explicit paraphrase basis, substantive 2xx reachability, zero blockers/duplicates/flags, and quote publication false.
4. No observer self-approves; adjudication and later candidate review are distinct gates.
5. The separately named priority registry never claims completion of all 1,205.
6. Public candidate projections, the priority registry, logs, and CLI output contain no URL/name/text/quote/body/private path. Local database rows contain only independently approved product paraphrases, separately permitted public source metadata, and opaque authority bindings—never retained evidence text, excerpts, quotes, response bodies, or private paths.
7. Candidate output contains only concrete employer-action paraphrases exactly bound to v3 evidence authority.
8. Local Supabase dry-run/apply/read-back succeeds for fully gated rows and local ports are stopped afterward.
9. Hosted migration/import, push, PR, merge, deploy, and production release remain `NOT RUN`.