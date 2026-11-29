# Operator-benefit source review protocol

This protocol is a private, fail-closed review boundary. It classifies factual-source reuse for the product; `official_factual_paraphrase_policy` permits only a factual paraphrase and is neither quote permission nor a legal-license claim. The CLI never fetches a URL and never stores response bodies.

## Inputs

Use the exact authority shard, its SHA-256, the caller-owned authority-package manifest pin, and the reviewer assigned to that shard. Authority-package v5 binding IDs are exact lowercase `binding-<64 lowercase hex>` values recomputed from the canonical company ID and source URL; arbitrary lowercase IDs and the older uppercase synthetic IDs are rejected. Reviewer IDs are fixed as `independent-shard-00` through `independent-shard-09`; `canonical-v2-*` is a protocol-path label, not a reviewer identity, and is rejected. Task3 registry `source_binding_id` values remain the existing uppercase `SRC-<32 uppercase hex>` formula. Input/output directories must be owned by the current user and mode `0700`; input files must be mode `0600`, single-link regular files.

Set these shell variables to the real private paths and fixed pins:

```sh
REPO=/absolute/path/to/developer-joon.github.io
PRIVATE=/absolute/private/review-root
SHARD=00
SHARD_SHA256=<64-lowercase-hex-shard-digest>
AUTHORITY_MANIFEST_SHA256=<64-lowercase-hex-authority-package-pin>
REVIEWER=independent-shard-00
```

Create the deterministic reject-by-default skeleton:

```sh
python3 "$REPO/scripts/review-operator-benefit-sources.py" init \
  --authority-shard "$PRIVATE/authority/source-review/shard-$SHARD.jsonl" \
  --shard-sha256 "$SHARD_SHA256" \
  --authority-manifest-sha256 "$AUTHORITY_MANIFEST_SHA256" \
  --reviewer-id "$REVIEWER" \
  --output "$PRIVATE/decisions-$SHARD.jsonl"
```

Edit only the fixed enum, digest, timestamp, and disposition fields in the decision rows. Do not add URLs, names, text, quotes, bodies, paths, notes, or other prose. The tracked synthetic example is `scripts/fixtures/operator-benefits/source-review-decision-v2.sample.json`.

## Authority ceiling (policy v2)

A decision is classification of already-established authority, not new authority. `init`, `seal`, `verify`, and aggregation use the same immutable authority-ceiling function. A reviewer-authored `registry_row`, even with internally consistent categorical values and live-response digests, cannot fill or override an incomplete authority row. No hostname, HTTPS URL, public accessibility, or reviewer assertion implies ownership, entity identity, reuse rights, retained-span entailment, or substantive reachability.

The authority assignment schema inventory used by this gate is exact:

| Authority field | Pending/non-permitting values | Complete permitting value(s) |
| --- | --- | --- |
| `review_status` | `pending`, `pending_independent_authority` | `complete_independent_authority` |
| `body_integrity_review` | `pending`, `retained_span_no_match` | `retained_span_exact_match` |
| `check_time_review` | `pending`, `not_substantive_or_unreachable` | `substantive_reachable_2xx` |
| `entity_review` | `pending`, `group_only`, `unresolved` | `exact_entity`, `public_agency_exact_record`, or explicit `third_party` |
| `source_kind_review` | `pending`, `unresolved` | `company_owned_page`, `public_agency_record`, or explicit `third_party_page` |
| `rights_review` | `pending`, `explicit_prohibition`, `unavailable` | an exact supported basis: `official_factual_paraphrase_policy`, `explicit_permissive_reuse`, `explicit_quote_permission`, or (third-party only) `public_access_only` |
| `flags` / `flag_occurrence_counts` | any source-review flag/count is blocking | empty list and empty map |
| `blocked_occurrence_count` / `duplicate_occurrence_count` | any positive count | `0` |

`flags` is limited to the authority-package inventory: `entity_binding_non_proven`, `entity_binding_unresolved`, `entity_binding_conflict`, `historical_marker`, `binding_source_missing_or_null`, `non_null_reason`, `unsafe_transport`, `blocked_required_fields`, and `duplicate_occurrence`. Missing, null, pending, unresolved, conflicting, non-proven, or binding-source-missing authority therefore remains reject/rework. Decision evidence fields for an accepted row must exactly repeat the authority row's entity, source-kind, and rights conclusions; they cannot select a more favorable category.

A third-party row with explicit complete `third_party` / `third_party_page` / `public_access_only` authority may produce only a `discovery_only` registry record. It is never candidate eligible. Official rows with public-access-only evidence remain rejected.

The semantic contract is `operator-benefit-source-review-policy-v2`; the decision and package wire schemas remain v2. Packages sealed under policy v1 are rejected by the manifest check and must be reworked, not grandfathered.

All current 1,205 authority assignments are `pending_independent_authority`, so this contract necessarily yields zero candidate registry rows for that authority package regardless of reviewer conclusions. A future nonzero result requires a new independently produced, immutable, hash-pinned authority package (not a rewritten reviewer package) whose exact shard row records `complete_independent_authority`, retained-span exact-match evidence, the selected exact entity (or explicit third-party scope), source ownership/public-agency kind (or explicit third-party kind), an exact reuse basis, a substantive reachable check, zero blocked occurrences, and no flags. The new authority manifest and shard digests are the external evidence artifact consumed by review; response digests inside a v2 decision alone are insufficient.

Seal once to an absent output path:

```sh
python3 "$REPO/scripts/review-operator-benefit-sources.py" seal \
  --authority-shard "$PRIVATE/authority/source-review/shard-$SHARD.jsonl" \
  --shard-sha256 "$SHARD_SHA256" \
  --authority-manifest-sha256 "$AUTHORITY_MANIFEST_SHA256" \
  --reviewer-id "$REVIEWER" \
  --decisions "$PRIVATE/decisions-$SHARD.jsonl" \
  --output "$PRIVATE/sealed-$SHARD"
```

Independently verify the exact package and fixed pins:

```sh
python3 "$REPO/scripts/review-operator-benefit-sources.py" verify \
  --package "$PRIVATE/sealed-$SHARD" \
  --authority-shard "$PRIVATE/authority/source-review/shard-$SHARD.jsonl" \
  --shard-sha256 "$SHARD_SHA256" \
  --authority-manifest-sha256 "$AUTHORITY_MANIFEST_SHA256" \
  --reviewer-id "$REVIEWER"
```

The sealed v2 package contains exactly `decisions.jsonl`, mechanically constructed `registry.jsonl`, `manifest.json`, and `SHA256SUMS`. It is directly accepted by `aggregate-operator-benefit-source-reviews.py`; no adapter or reviewer-authored registry data is permitted.
