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
