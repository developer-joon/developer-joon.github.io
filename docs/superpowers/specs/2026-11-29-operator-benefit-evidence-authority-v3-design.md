# Operator-benefit Evidence Authority v3 Design

## Status and decision

This design records the approved bounded lane for the **235 currently claimed company-owned candidate-eligible leads** in the aggregate-v2 evidence. The number 235 describes an untrusted priority selection, not 235 approved, official, verified, or publishable sources. Each selected lead remains reject/rework until evidence authority v3 independently proves every required fact.

The original aggregate-v2 population of 1,205 source bindings remains the immutable audit baseline. Evidence authority v3 does not rewrite, upgrade, or replace the v2 authority package. It creates a new immutable revision for an exact digest-selected subset. The other 970 v2 bindings retain their existing rework/discovery state.

## Goals

1. Select exactly the 235 aggregate-v2 bindings currently classified as company-owned and candidate-eligible, using a deterministic selection digest.
2. Acquire bounded credential-free HTTPS evidence without treating acquisition as adjudication.
3. Fetch transiently by default and, only under claim-specific snapshot permission, retain the full bounded response bytes needed to prove benefit-span entailment, exact legal-entity scope, source ownership or public-agency relation, and the separately adjudicated reuse basis.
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

1. **Private acquisition package** — a transport receipt and, only when the claim-specific retention policy permits a private snapshot, the full bounded response bytes plus deterministic extraction records produced by an acquisition observer. It is evidence input, never canonical authority.
2. **Canonical v3 authority package** — independently adjudicated rows bound to retained private bytes, the selected-set digest, and external immutable pins. This package sets the maximum decision permitted downstream.
3. **Public priority-lane registry** — a privacy-safe projection derived mechanically from complete v3 authority rows. It contains only the schema-aware public allowlist defined below; it is not governed by a generic name/text ban.

This separation prevents a network observer from self-approving evidence and prevents public artifacts from becoming a covert evidence store.

### Rejected alternatives

- **Rewrite v2 in place:** rejected because it destroys the original 1,205-row rework audit and makes later conclusions impossible to attribute to a revision.
- **Let source reviewers supply live digests and approve:** rejected because a self-consistent reviewer package cannot prove what bytes were observed or retained.
- **Retain full response bodies by default:** rejected because it exceeds the minimum evidence need and expands private-data and rights risk. Full bounded response retention is exceptional, claim-specific, private, and limited to the exact 235 lane.
- **Treat company hostname as legal-entity proof:** rejected because brands, groups, subsidiaries, franchises, and regional affiliates can share domains.
- **Call a partial 235 aggregate “complete”:** rejected because it falsely implies all 1,205 bindings were adjudicated.

## Roles and separation of duties

### Acquisition observer

The acquisition observer receives the exact selected-set manifest and fixed external pins. It may perform bounded HTTPS requests, apply the claim-specific retention decision, and extract deterministic evidence offsets. It records transport facts and, only when permitted, the full bounded private response plus normalized extraction. It cannot set any canonical authority field, source eligibility, candidate status, or registry disposition.

### Independent evidence adjudicator

The independent adjudicator must have an identity distinct from the acquisition observer. It independently opens the retained private bytes and transport receipt, recomputes all digests and bindings, and decides the authority fields. It cannot rely on observer-authored conclusions, a hostname inference, or narrative approval.

The package builder rejects equal observer/adjudicator IDs, missing adjudication coverage, duplicate decisions, unknown decisions, changed evidence bytes, and any accepted row that exceeds the evidence contract. No row can self-approve.

Adjudication is a fixed two-command handoff, never one build operation. `adjudication-init --shard XX` writes only the deterministic reject-by-default draft at `${OPERATOR_PRIORITY_ADJUDICATION_ROOT}/shard-XX/draft.jsonl`; it cannot read decisions, seal authority, or publish an authority package. A separately identified adjudicator copies and completes the exact `${OPERATOR_PRIORITY_ADJUDICATION_ROOT}/shard-XX/decisions.jsonl` input and gives the sealing caller its exact lowercase SHA-256 out of band. `adjudication-seal --shard XX --decision-sha256 <64lowerhex>` is the only sealing command. The Task 1–9 CLI accepts no adjudication path, root option, command, argv, or manifest and retains its existing `OPERATOR_PRIORITY_ADJUDICATION_ROOT` environment API. Task 10 does not expose that name to callers: its fixed child environment maps it to the already-validated `OPERATOR_PRIORITY_HANDOFF_ROOT` value.

Before either command reads or writes a handoff file, it requires the root and `shard-XX` parent to be owned by the current UID and mode `0700`. Before seal, `decisions.jsonl` must be a regular current-UID-owned `0600` file with link count one, opened no-follow with stable descriptor identity; symlinks, hard links, moved shard rows, and an adjudicator identity equal to the observer are rejected. Seal requires the external decision-file pin, safely reads the decision input once, validates exact shard assignment and eventual exact 235-row union, exact-key schema, policy ceiling, and retained evidence bytes, then publishes and reads back the immutable authority package under the existing evidence workspace root. Only after seal does the controller compute the external authority package-tree pin and pass it to a separate fixed verify operation and the later aggregate; seal neither accepts nor stores that pin. Draft and decision input remain unchanged under audit custody. Re-running init or seal never overwrites a draft, decision input, or sealed output; an existing target is a no-clobber failure.

Candidate review remains a later independent role. Evidence adjudication proves source authority; it does not approve the producer-authored public benefit paraphrase.

## Exact selection of the priority lane

The selector consumes all of the following as separately opened, externally pinned inputs:

- authority-v5 root, authority package `manifest.json` SHA-256, and assignment SHA-256;
- aggregate-v2 root, aggregate `manifest.json` SHA-256, and `canonical-decisions.jsonl` SHA-256;
- reviewer package roots `00` through `09`, each paired with its own reviewer `manifest.json` SHA-256, in shard order;
- the expected v2 baseline count of 1,205.

The ten historical reviewer packages are mandatory because selection must recompute, rather than trust, the exact historical policy-v1 candidate-eligible classification and its claimed 235-row company-owned subset. Policy-v1 is accepted only by this read-only discovery-selection verifier: the normal source-review aggregator continues to reject it under the current maximum-authority ceiling, and no policy-v1 decision, registry row, or conclusion becomes current registry, candidate, import, or publication authority. The verifier reopens the exact authority-v5 tree, externally pinned aggregate and decisions, and all ten externally pinned reviewer trees; checks their manifests, checksums, shard union, aggregate references, and exact decision/rework parity; then rebinds company-owned rows to canonical authority company+URL bytes and formulas as untrusted acquisition leads. `inspect`, `build`, and `verify` all require the complete authority, aggregate, assignment, canonical-decisions, and ten reviewer root/pin surface; no command may infer a pin from a package or accept only the already-produced aggregate.

It selects only rows whose aggregate-v2 classification currently claims:

- candidate eligible;
- source kind `company_owned`;
- exact canonical authority binding resolution;
- no third-party source kind.

The selector does **not** trust the claimed classification as proof. It merely prioritizes acquisition. Its private `priority-selection.jsonl` contains exactly 235 locator-bearing rows. Each exact-key row stores `canonical_url_utf8_b64`, `company_id_utf8_b64`, and `binding_material_b64` as canonical padded RFC 4648 base64 of the exact bytes (no whitespace), plus `binding_id`, `binding_sha256`, `source_url_sha256`, and the authority-v5 source-review shard/row digest from which those bytes were opened. `binding_material_b64` must decode byte-for-byte to `company_id_utf8 + b"\\0" + canonical_url_utf8`; it is not reconstructed from normalized text. The selector must recompute and compare:

- `binding_id = "binding-" + sha256(b"operator-benefit-source-binding-v1\\0" + company_id_utf8 + b"\\0" + canonical_url_utf8)`; and
- `binding_sha256 = sha256(company_id_utf8 + b"\\0" + canonical_url_utf8)` and `source_url_sha256 = sha256(canonical_url_utf8)`.

Malformed UTF-8, a URL over 2,048 UTF-8 bytes, any formula mismatch, or a byte/digest disagreement rejects the package. The locator-bearing selection package is private `0600` custody and is a lead-priority input only: it grants no evidence, authority, candidate, import, or publication status. Public projections and every terminal surface expose only counts and digests. `manifest.json` contains:

- schema and policy versions;
- exact authority root/manifest/assignment, aggregate root/manifest/canonical-decisions, and ordered reviewer `00`–`09` root/manifest pins;
- baseline count `1205`;
- selected count `235`;
- unselected count `970`;
- ordered selected binding-ID digest;
- ordered selected input-binding digest;
- exact file inventory and digests;
- status `untrusted_priority_leads`.

The selected-set digest is `priority_selection_sha256 = sha256(priority-selection.jsonl exact bytes)`. The file is canonical JSONL: selected rows are in binding-ID byte order, every line is one canonical JSON object followed by LF, and the file has a final LF. The selection manifest records this value as a caller-owned pin to those selection-input bytes; it is not a digest of the manifest or of a container that stores the field. Every acquisition shard, adjudication package, aggregate, candidate artifact, and review receipt binds this digest. Public registry rows omit it.

## Acyclic digest lineage

Pins are computed only after the bytes in their scope are immutable. No artifact contains its own digest, and no earlier artifact contains a digest first produced by a later stage.

| Stage | Digest and exact scope | Stored by the stage | First consumer |
| --- | --- | --- | --- |
| Selection | `priority_selection_sha256 = sha256(priority-selection.jsonl exact canonical-JSONL bytes, including every LF and the final LF)` | Selection manifest records this input-file pin; the selected rows and manifest contain no selection-package self-digest. | Acquisition and authority manifests |
| Authority row | `evidence_authority_row_sha256 = sha256(canonical_json_bytes(authority_row))`; the canonical row has no digest field and no trailing LF in this hash scope. | `authority-row-ledger.jsonl` maps each `binding_id` to its row digest in binding-ID byte order. Authority row bytes contain no sibling/self digest. This exact key and every per-row value are forbidden from the entire later aggregate output tree. | Candidate compilation's per-item private envelope, by reopening the exact shard ledger rather than copying an aggregate join |
| Authority row ledger | `authority_row_ledger_sha256 = sha256(authority-row-ledger.jsonl exact canonical-JSONL bytes, including every LF and the final LF)` | The sealed authority manifest records this digest and the exact ledger row count, plus selection, acquisition/snapshot, and adjudication-input pins. It records neither `evidence_authority_package_sha256` nor `priority_registry_sha256`. The caller also supplies this exact shard-ledger pin independently to candidate compilation. | External authority-package hashing, aggregate verification without projection, and later candidate ledger reopening |
| Sealed authority package | `evidence_authority_package_sha256 = sha256(domain || ordered tree records)` after atomic seal/read-back, where `domain = b"operator-benefit-evidence-authority-v3-package\\0"` and each bytewise-path-sorted regular-file record is `path_utf8 || b"\\0" || raw_sha256(file_bytes) || b"\\n"`. The ordered tree includes every published regular file, including `manifest.json` and `SHA256SUMS`. | Stored outside the package as a caller-owned immutable pin. With ten shards, the caller keeps ten ordered `(shard_id, evidence_authority_package_sha256)` pins; the per-item envelope uses the pin for the shard containing that row. | Priority aggregate/registry builder |
| Priority registry | `priority_registry_sha256 = sha256(priority-source-registry.jsonl exact canonical-JSONL bytes, including every LF and the final LF)` after immutable aggregate publication/read-back. Registry rows have no self-hash and contain none of the four private v3 bindings. | The aggregate manifest may record the registry-file digest because that manifest is outside the digest scope. The digest is also held externally and supplied to later stages; no registry row or registry-digest sidecar inside the hashed file stores it. | Candidate/review/import private envelope |

The dependency graph is therefore `selection input → acquisition/snapshot + adjudication input → authority rows → row ledger → sealed authority package → external authority-package and exact shard-ledger pins → aggregate/registry bytes (package-level pins only; no per-row digest join) → external registry pin → candidate reopens the pinned shard ledger and digest-free row → candidate/review/import envelope`. Builders never write a placeholder digest and later finalize or rewrite it. In particular, the aggregate cannot become an early row-digest join surface.

## Bounded acquisition protocol

Acquisition uses a new fixed Python CLI and standard-library HTTPS client. It accepts no executable path, arbitrary command manifest, browser profile, cookie jar, header file, proxy command, or plugin.

### Frozen URL, network, parser, and package bounds

- Only canonical credential-free `https://` URLs from the selected authority binding are requested.
- Reject userinfo, fragments, malformed ports, IP-literal hosts, localhost, single-label hosts, and non-ASCII/control characters.
- Resolve each hop and reject if any address is loopback, private, link-local, multicast, reserved, unspecified, documentation-only, carrier-grade NAT, or otherwise non-global.
- Connect only to the validated resolved addresses while preserving TLS SNI and hostname verification.
- Revalidate every redirect target before following it.
- Permit at most **4 redirects** and reject HTTPS downgrade, credential injection, unsupported schemes, and redirect loops.
- Transport is credential-free HTTPS on default port **443 only**. A non-443 explicit port is rejected.
- Permit at most **16 DNS answers per host**. Response headers are at most **64 KiB total and 128 fields**.
- Per response, compressed/wire bytes are at most **8 MiB**, decoded/decompressed bytes are at most **16 MiB**, and expansion is at most **20:1**. Overflow at any stage rejects the row; the client never truncates into a permitting result.
- Per request, connect timeout is **5 s**, read-idle timeout is **10 s**, and total timeout is **30 s starting before DNS** and covering DNS, connect, TLS, redirects, body read, decoding, and cleanup.
- Per acquisition shard, cumulative wire bytes are at most **128 MiB** and the published retained package is at most **256 MiB**.
- Accept only `text/html`, `text/plain`, and PDF (`application/pdf`) after unambiguous parameter parsing and sniff consistency. PDF uses the same wire, decoded, ratio, time, text, and package limits. Reject archives, executables, media, multipart, active browser content, missing types, and ambiguous types.
- JSONL lines are at most **64 KiB** including the newline. Scalar text is at most **4,096 Unicode scalars and 16 KiB UTF-8**, except fixed-format IDs/digests/timestamps and URL fields; URLs are at most **2,048 UTF-8 bytes**.
- Input/package readers allow tree depth at most **8**, at most **128 entries per shard**, and at most **1,024 entries in an aggregate package**.
- A 2xx response is substantive only when the permitted decoder yields non-empty evidence-bearing content; login pages, consent walls, generic error shells, and empty documents fail.
- No browser login, JavaScript execution, credentials, cookies, authorization headers, or hosted/DB service is permitted.

Acquisition fanout uses fixed deterministic shards over the ordered 235 selected binding IDs: exactly ten shards (`00`–`09`), no more than 25 rows per shard, with counts `24,24,24,24,24,23,23,23,23,23` in shard order. The assignment is `index % 10`; it sums to 235 and is part of the selected-set digest. Each shard is independently retryable, but output is immutable and no-clobber; a retry uses a new output leaf.

On total/read-idle/connect timeout, parent `SIGINT`/`SIGTERM`, output overflow, parser failure, or child failure, the controller closes sockets and pipes, sends `SIGTERM` to the fixed child process group, waits one second, sends `SIGKILL` if any group member remains, drains for 250 ms, verifies the group is gone, and removes only its identity-checked unpublished stage. A published or indeterminate package is preserved for read-only reconciliation. Failure to prove cleanup is a distinct fail-closed result; it is never reported as a normal rejection.

## Exceptional private snapshot policy

The fetcher may hold a bounded response transiently while checking transport, type, and retention policy. A row can become permitting authority only when the claim-specific retention decision, under an exact retention-policy version, explicitly allows a private snapshot. For such a row the package retains the **entire bounded response body bytes**, not merely excerpts, together with the separate transport receipt. This exception exists only for the exact 235 lane and does not establish a general capture policy.

From those retained full bytes, the fixed extractor produces a deterministic normalized extraction and records its algorithm/version and digest. Benefit, exact-entity, ownership/public-agency, and rights evidence each carry exact original-body and normalized-extraction offsets, lengths, and digests. Overlapping spans may share ranges, but no excerpt-only file is authority. The verifier independently reopens the full body, recomputes response and extraction digests, and verifies every original and normalized offset.

When snapshot permission is absent, denied, ambiguous, or the full bounded bytes cannot be retained, the fetch body is discarded after the transient decision: no body and no excerpt is retained, and the row is classified reject/rework with a fixed reason code. An observer-authored digest, retained excerpt, normalized text without its full source body, or transport receipt alone is never authority. Public quote remains prohibited: `quote_publication_allowed` is always `false`.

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
- response digest, canonical-locator digest, checked-at, full-body snapshot binding, deterministic extraction binding, exact evidence offsets/digests, and extraction version;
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
- fixed reason codes. The canonical row contains no row-digest field; its digest is held in the separate authority-row ledger defined above.

A row is candidate-permitting only when all of the following hold:

- every field is explicit and schema-valid;
- `review_status == complete_independent_authority`;
- the observer and adjudicator differ;
- selected-set and all external pins match;
- `flags == []` and `flag_occurrence_counts == {}`;
- blocked and duplicate occurrence counts are both zero;
- substantive credential-free HTTPS reachability is independently verified as 2xx;
- the exact retained benefit span is entailed;
- independently retained full response bytes, deterministic extraction, and all evidence offset/digest bindings verify;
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

The v3 aggregator consumes the exact selection package, all acquisition packages, all sealed adjudication packages, and the caller-owned external package-tree SHA-256 for each sealed authority shard. It reopens every package, recomputes its row-ledger digest/count and package-tree digest, and requires exact union over the 235 selected bindings: no omission, duplicate, extra, or cross-shard movement.

It emits two classes of output:

- private canonical decisions/rework records and aggregate-only diagnostics, none of which carry per-row authority digests;
- a separately named public `operator-benefit-priority-source-registry-v3` containing only complete, candidate-permitting company-owned/public-agency rows.

The sealed authority package's row ledger carries `evidence_authority_row_sha256` and its manifest carries `priority_selection_sha256`; neither may carry `priority_registry_sha256` or `evidence_authority_package_sha256`. No file anywhere in the aggregate output tree may carry the exact key `evidence_authority_row_sha256` or any per-row authority-digest value: this prohibition covers canonical decisions, priority rework, reports, summaries, manifest, registry, and sidecars. `SHA256SUMS` remains ordinary checksum text for aggregate files; that does not authorize a row-digest field, mapping, sidecar, alias, or copied row-digest value. The aggregate may carry package-level external authority-package and shard-ledger pins and counts only. The private candidate/review/import event and envelope created later carry all four exact names: `priority_selection_sha256`, externally supplied `priority_registry_sha256`, the externally supplied `evidence_authority_package_sha256` for the row's authority shard, and the per-item `evidence_authority_row_sha256` obtained only after the candidate compiler independently reopens the caller-pinned exact shard ledger and recomputes the digest-free row. All are required exact 64-character lowercase hexadecimal. These names are exhaustive: there is no generic `authority_digest`, generic authority-digest exception, alias, or wildcard.

It must never name this output as the completion registry for all 1,205. Its manifest declares:

- `baseline_v2_binding_count: 1205`;
- `priority_selected_count: 235`;
- `priority_adjudicated_count: 235` only when exact union is complete;
- accepted/rework/rejected counts within the priority lane;
- `unselected_v2_rework_count: 970`;
- `full_v2_completion: false`;
- exact selected-set digest, ordered package-level external authority-package pins, authority row-ledger digest/counts, and the registry-file digest. It carries no ledger rows, per-binding row-digest map, or per-row authority digest. It does not put a registry digest in any registry row, and authority-package manifests do not contain this later digest.

The other 970 remain unchanged in v2 rework/discovery. The aggregator cannot reinterpret their absence as acceptance, rejection, or completion.

## Schema-aware public/import boundary

The import validator uses exact keys, not a generic ban on words such as “name” or “text.” The current `operator-benefit-public-import-v1` schema permits these approved public product fields and bounded metadata only:

- publication: `candidate_id`, `company_id`, `category_id`, `title`, `description`, `eligibility_text`, `condition_text`, `currentness`, `limitation_codes`, `authority`;
- publication source: `candidate_id`, `source_id`, `company_id`, `url`, `source_kind`, `ownership_scope`, `rights_status`, `record_digest`, `checked_at`;
- reviewed item: `candidate_id`, `category`, `currentness`, `limitation_codes`, `final_authority`;
- nonpublic import/apply-envelope bindings consumed for verification but never persisted or projected publicly: `candidate_inventory_sha256`, `reviewed_candidate_digest`, `source_registry_input_sha256`, `source_binding_digest`, `decision_digest`, `decision_input_sha256`, `reviewer_receipt_sha256`, `review_inventory_sha256`, `producer_id`, `reviewer_id`, `reviewed_at`, `import_schema_version`, `priority_selection_sha256`, `priority_registry_sha256`, `evidence_authority_package_sha256`, and `evidence_authority_row_sha256`.

For this envelope, `priority_selection_sha256` and externally supplied `priority_registry_sha256` are identical across every item in one verified import. `evidence_authority_package_sha256` is the externally supplied package-tree pin for the sealed authority shard containing that item and therefore may differ across items; `evidence_authority_row_sha256` is the per-item digest looked up in that package's verified row ledger and recomputed over canonical row bytes that contain no digest field. The candidate/review/import nonpublic envelope is the first artifact allowed to carry all four together. They are consumed to re-open and verify the exact selection, registry bytes, package tree, ledger entry, and item row; they are omitted from persisted public product/source rows, every public database projection, RPC result, DOM value/attribute, public artifact, and terminal output. No generic authority digest field is accepted.

`title`, `description`, `eligibility_text`, and `condition_text` are the exact independently approved public paraphrase/product fields. `url`, `source_kind`, `ownership_scope`, `rights_status`, and `checked_at` are the separately permitted bounded public source metadata already required by the current import schema; they may enter only after source policy and candidate review permit their publication. Business display/legal names are never taken from a v3 evidence, candidate, reviewer, or import payload: the importer joins `company_id` to the canonical 40,053-company table and preserves that table’s business name.

The recursive denylist applies to every key not in the exact schema and, regardless of key spelling, forbids source/final locator data outside the permitted public `url`, retained evidence statement/text/excerpt/quote/body, raw or decoded response data, transport receipts/headers/addresses, private origin/path, credentials, and authority/reviewer identifiers or digests. The only digest/identity exception is the exact nonpublic envelope binding set above; those values are consumed by the importer’s verification transaction and must never be persisted in public product/source rows or emitted publicly. The v3 priority registry and any public pre-import candidate projection remain digest/enums only and omit all four named v3 pins; the schema allowlist applies when constructing the reviewed import bundle.

Every CLI follows an aggregate-only terminal protocol: fixed status/reason codes, counts, and digests. Commands never print private root/pin environment values or input content, and exceptions never interpolate them.

## Candidate compilation and review

Candidate and candidate-review inputs use Task 10's single fixed external handoff root: `OPERATOR_PRIORITY_HANDOFF_ROOT`. The controller also maps that validated value to the existing Task 1–9 adjudication CLI's `OPERATOR_PRIORITY_ADJUDICATION_ROOT` child environment, so there is one caller-owned handoff root without changing the implemented CLI API. `OPERATOR_PRIORITY_HANDOFF_ROOT` is the only caller-visible candidate/adjudication handoff environment channel. The value must be an absolute canonical path outside the repository and evidence workspace, owned by the current UID, mode `0700`, and opened component-by-component without following symlinks. There is no candidate path/root option and no second environment root.

The fixed leaves are:

- `inputs.json` and `pins/inputs.sha256`;
- `candidate/paraphrases.jsonl` and `pins/paraphrases.sha256`;
- `candidate/review-decisions.jsonl` and `pins/review-decisions.sha256`;
- the existing evidence-adjudication `shard-XX/draft.jsonl` and `shard-XX/decisions.jsonl` leaves.

`inputs.json` has schema `operator-benefit-priority-candidate-inputs/v1` and exactly these top-level keys: `schema`, `retained`, `public_leads`, `company_index`, `source_registry`, `priority_selection`, `priority_registry`, and `authority_shards`. `retained` has exactly `root`, `manifest`, `batch_id`, and `manifest_sha256`. Each of `public_leads`, `company_index`, `source_registry`, and `priority_registry` has exactly `path` and `sha256`. `priority_selection` has exactly `root` and `sha256`. `authority_shards` has exactly ten entries, byte-sorted by `shard_id` in the exact sequence `00`, `01`, `02`, `03`, `04`, `05`, `06`, `07`, `08`, `09`. Every ID appears exactly once: a missing, duplicate, extra, or reordered entry is invalid even when the registry does not reference that shard. Each entry has exactly `shard_id`, `package_root`, `package_sha256`, and `authority_row_ledger_sha256` and supplies the exact sealed authority-package root, caller-owned package-tree pin, and caller-owned row-ledger pin for that ID. No object permits an extra or omitted key.

Every path in `inputs.json` is absolute, canonical, external to the repository and handoff root, and names the exact private input expected by the existing candidate CLI: retained root/manifest and batch ID, public leads, canonical company index, v2 source registry, v3 selection root, v3 priority registry, and each sealed v3 authority package. Every `sha256`, `package_sha256`, and `authority_row_ledger_sha256` value is exactly 64 lowercase hexadecimal characters and is caller-owned. `inputs.json`, each fixed pin file, each producer/reviewer JSONL input, and every file target named by a descriptor must be a current-UID-owned regular file, mode `0600`, link count one, opened no-follow, and unchanged across descriptor-identity checks. Directory targets must be current-UID-owned canonical `0700` directories. Each target is independently reopened and verified against its caller pin; a self-consistent rewrite of a package and its internal manifest does not replace the external package-tree or row-ledger pin. The controller never derives an authority pin from a package declaration. `pins/inputs.sha256` is the exact externally supplied digest of canonical `inputs.json`, not a pin inferred from that file; pin files contain one 64-lowerhex digest plus LF, are no-clobber audit records, and are never treated as authority for a different byte object.

The candidate compiler may consume the v3 priority registry only after verifying exact:

- priority selected-set and registry package pins;
- candidate observation to v2 authority binding;
- caller-owned external package-tree and `authority_row_ledger_sha256` pins for the exact shard, then reopening that package's ledger entry and digest-free authority row to derive and verify the candidate's v3 evidence-authority row digest;
- source binding to company ID;
- retained producer statement digest and exact evidence-span binding;
- source policy `paraphrase_allowed` and `quote_publication_allowed == false`.

Producer authorship is a fixed two-command handoff. `candidate-input-init` verifies `inputs.json` against `pins/inputs.sha256` and every descriptor target, then creates only an absent reject-by-default template at `candidate/paraphrases.jsonl`; it does not compile or seal candidates. The separately identified fixed producer edits only that file and hands its immutable digest to the caller. `candidate-input-seal --input-sha256 <64lowerhex>` safely reopens the fixed file, matches the out-of-band caller pin, records that same value no-clobber in `pins/paraphrases.sha256`, re-verifies `inputs.json` and every target, then invokes the existing candidate compiler with controller-constructed fixed argv and publishes the immutable candidate package. A reject-by-default draft is never implicitly accepted or auto-sealed.

A candidate is a concrete atomic employer action. Category labels, page titles, generic culture/welfare prose, search snippets, and non-actions are excluded. The compiler does not copy the original sentence or excerpt. It accepts only an explicit producer-authored paraphrase field that differs from retained evidence and passes bounded similarity/verbatim checks. No LLM or heuristic text generation occurs in the authority pipeline.

The compiler must not accept a row digest from any aggregate file. It selects the shard from the verified binding assignment, reopens the exact sealed package under its caller-owned package-tree pin, verifies the independently supplied exact `authority_row_ledger_sha256` against both ledger bytes and the sealed manifest, looks up the binding exactly once, reopens the digest-free row, and recomputes the per-item digest before emitting the private join. The compiler emits pending candidates only.

Candidate review is another fixed two-command handoff. `candidate-review-init` re-verifies the sealed candidate package, `inputs.json`, paraphrase pin, registry, packages, ledgers, and rows, then writes only an absent reject-by-default template at `candidate/review-decisions.jsonl`. A separately identified fixed reviewer edits only that file and gives its immutable digest to the caller. `candidate-review-seal --decision-sha256 <64lowerhex>` safely reopens the fixed decision file, matches the out-of-band pin, records it no-clobber in `pins/review-decisions.sha256`, requires the fixed reviewer identity to differ from the fixed producer identity, captures `reviewed_at` once from the controller's trusted UTC clock (a fixed clock only in the synthetic harness), and invokes the existing review CLI with controller-constructed fixed argv. It never derives a decision pin from current mutable bytes and never auto-seals the draft. Import reads the sealed receipt's exact `reviewed_at` rather than accepting a new time or status, and independently reopens the candidate package, review receipt, both fixed handoff inputs, `inputs.json`, and all external authority pins; only approved rows enter import.

The private candidate/review/import authority event ledger is the first artifact to use the four exact names together and preserves this closure. Public candidate projections, reviewed public rows, database projections, RPCs, and DOM output omit them; implementations must not replace them with a generic authority digest.

## Local database authorization and release boundary

The user authorizes local database dry-run/apply/read-back for rows that pass all evidence-authority and candidate-review gates. The importer must still verify local Supabase identity, loopback target, project/config/container/migration identity, exact input pins, and zero private fields. Dry-run proves rollback and zero residue. Apply is followed by bidirectional read-back. Local Supabase ports are stopped after verification.

This authorization does not include hosted migration/import, hosted read-back, push, PR, merge, deployment, or production release.

## Final production authority descriptor

Production authority is selected only by the canonical external
`operator-benefit-v3-release-execution/v1` descriptor at the fixed
`${OPERATOR_PRIORITY_HANDOFF_ROOT}/release/descriptor.json` leaf and the separately
supplied `OPERATOR_BENEFIT_V3_RELEASE_DESCRIPTOR_SHA256`.  The descriptor is an
exact-key execution boundary, not an evidence declaration: it contains only
`schema`, canonical external `workspace_root` and `handoff_root`, the exact external
`inputs_sha256`, exact committed `head`, and pinned `rpc` and `dom` proof leaves.
It contains no status, count, artifact-list, or caller-declared adjudication fields.
The exact full `head` and the descriptor digest are independently reviewed external
inputs. A standalone or release-gate CLI may derive current HEAD for ordinary routing,
but the central verifier never derives, substitutes, or repins the expected revision
from the mutable checkout.
The handoff's independently pinned `inputs.json` remains the sole inventory for the
retained/source/selection/registry inputs and the ordered ten external authority
package roots, package-tree pins, and row-ledger pins.

The production verifier opens the externally pinned descriptor and invokes the
isolated repository-owned Python verifier. That verifier uses Task 14's exact
descriptor loader, aggregate reconstruction, candidate/review/import verifiers, and
local result-chain validators rather than accepting descriptor leaf substitutes. It derives
counts, status, IDs, digests, revisions, public/privacy conclusions, and exact HEAD
parity independently.  Missing or optional entries, empty digest inventories,
self-consistent substitute trees without the external pins, and revision drift are
rejected. Node separately safe-opens the pinned RPC and DOM proofs and requires
their decoded canonical revision count and digest to equal the DB result derived by
Python. The tracked synthetic regression chain remains a separately labelled
constituent check and is never reported as real v3 proof.

Before the descriptor is opened, immediately before Python is spawned, after the
child completes, and again after RPC and DOM validation immediately before success,
the central verifier requires exact `git rev-parse HEAD` equality with the external
head and an empty `git status --porcelain=v1 -z --untracked-files=all`. Both tracked
and untracked changes fail closed. Git is a canonical absolute, permission-checked,
identity-pinned executable invoked with fixed argv, no shell, and an allowlisted
environment. Git and Python executable identities are both rechecked after child
completion and at the final return boundary. Therefore the standalone verifier and
release gate share the same clean externally reviewed revision boundary.

## Fixed process and Node identity

Every controller subprocess uses the shared bounded process-group runner: a new
session, independent stdout/stderr and combined byte caps, one deadline, TERM to
the group, bounded grace, KILL to the group, direct-child reap, bounded pipe drain,
and a final no-descendant/no-group proof.  Diagnostics are fixed and sanitized.
The controller never uses `subprocess.run` for a production child.

Node is selected only from `OPERATOR_PRIORITY_NODE_BIN` and
`OPERATOR_PRIORITY_NODE_SHA256`.  The path must be absolute and canonical, outside
the repository, a non-symlink single-link regular executable owned by root or the
current UID with no group/other write bit, and its exact bytes must match the
caller pin.  PATH lookup and an assumed `/usr/bin/node` are forbidden.  Both names
are part of the fixed controller environment contract.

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
- The exact key `evidence_authority_row_sha256`, a copied per-row authority-digest value, or an alias/mapping for it appears anywhere in an aggregate output tree: release blocker; ordinary aggregate-file checksum text in `SHA256SUMS` is not a row-digest transport exception.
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
- independent adjudication, digest-free row/separate-ledger verification, post-seal external package-tree hashing, and immutable package verification;
- fixed init → separately authored decision input → decision-pinned seal → external package pin → verify handoff, including ownership/mode/link/symlink/shard/identity checks, audit preservation, and rerun no-clobber;
- neutral priority aggregation followed by external registry-file hashing/verification, with `full_v2_completion: false` and a recursive exact-key/value scan proving the entire aggregate tree has no per-row authority digest;
- exact candidate-to-evidence binding and paraphrase-only compilation by reopening the externally pinned exact shard row ledger rather than consuming a digest from the aggregate;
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
6. Digest lineage is acyclic: digest-free authority rows are indexed by a separate ledger; authority manifests contain selection/snapshot/adjudication and row-ledger digest/count but no package or registry digest; authority package pins and the registry pin are computed externally only after immutable publication; every aggregate output omits the row-digest key and per-row values while retaining only package-level pins; candidate compilation reopens the externally pinned exact shard ledger and is the first four-field join; no placeholder/finalization rewrite exists.
7. Public candidate projections and the priority registry remain digest/enums only and omit the four exact v3 import pins; logs and CLI are aggregate-only. Reviewed import/DB rows contain only the named schema-allowed product fields and permitted public source metadata; the exact nonpublic envelope bindings, including `priority_selection_sha256`, `priority_registry_sha256`, `evidence_authority_package_sha256`, and per-item `evidence_authority_row_sha256`, are consumed but not persisted or exposed through public DB projections, RPC, or DOM, business names come only from the canonical 40,053-company table, and retained evidence/response/transport/private-origin data never enters public or persisted rows.
8. Candidate output contains only concrete employer-action paraphrases exactly bound to v3 evidence authority.
9. Local Supabase dry-run/apply/read-back succeeds for fully gated rows and local ports are stopped afterward.
10. Hosted migration/import, push, PR, merge, deploy, and production release remain `NOT RUN`.