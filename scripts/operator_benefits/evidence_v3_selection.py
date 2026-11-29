"""Read-only inputs for priority evidence selection.

The semantic aggregate manifest pin refers to the existing v2 filename.
"""
from pathlib import Path

from . import source_review as current_review
from . import source_review_aggregate as v2
from .evidence_v3_schema import VERSIONS
from .schema import SchemaError, expected_source_binding_id, require_canonical_timestamp, validate_source_record

AGGREGATE_MANIFEST = "aggregate-manifest.json"
AGGREGATE_FILES = frozenset({
    AGGREGATE_MANIFEST, "aggregate-report.json", "canonical-decisions.jsonl",
    "candidate-registry.jsonl", "rework-assignments.jsonl",
    "review-consistency-findings.json", "SHA256SUMS",
})


def read_pinned_aggregate(root, manifest_sha256, decisions_sha256):
    """Reopen the exact frozen v2 inventory without modifying its bytes."""
    root = v2._strict_root(Path(root))
    before = root.stat(follow_symlinks=False)
    entries = v2.inventory_directory(root, max_entries=len(AGGREGATE_FILES))
    if set(entries) != AGGREGATE_FILES:
        raise v2.AggregateError("aggregate-inventory")
    budget = v2.InputBudget()
    files = {name: v2._read(root / name, allow_empty=True, budget=budget)
             for name in AGGREGATE_FILES}
    # The directory must remain the same throughout the individual file reads.
    # Checking only before reading permits a concurrent extra entry or replacement
    # to evade the exact-tree check.
    after_entries = v2.inventory_directory(root, max_entries=len(AGGREGATE_FILES))
    after = root.stat(follow_symlinks=False)
    fields = ("st_dev", "st_ino", "st_mode", "st_uid", "st_nlink", "st_mtime_ns", "st_ctime_ns")
    if (set(after_entries) != set(entries)
            or any(getattr(before, field) != getattr(after, field) for field in fields)
            or any((entries[name].st_dev, entries[name].st_ino) !=
                   (after_entries[name].st_dev, after_entries[name].st_ino)
                   for name in entries)):
        raise v2.AggregateError("aggregate-changed")
    v2.verify_pin(files[AGGREGATE_MANIFEST], manifest_sha256, "aggregate-manifest-pin")
    v2.verify_pin(files["canonical-decisions.jsonl"], decisions_sha256, "canonical-decisions-pin")
    sums = v2._parse_checksums(files["SHA256SUMS"], set(AGGREGATE_FILES) - {"SHA256SUMS"})
    for name, expected in sums.items():
        v2.verify_pin(files[name], expected, "aggregate-checksums")
    manifest = v2._json(files[AGGREGATE_MANIFEST])
    if not isinstance(manifest, dict) or manifest.get("schema_version") != v2.SCHEMA:
        raise v2.AggregateError("aggregate-schema")
    return files

import base64
from dataclasses import dataclass

SCHEMA = VERSIONS["selection"]
STATUS = "untrusted_priority_leads"


@dataclass(frozen=True)
class SelectionCounts:
    baseline: int = 1205
    selected: int = 235
    unselected: int = 970

    def __post_init__(self):
        if any(type(x) is not int or x < 0 for x in (self.baseline, self.selected, self.unselected)) or self.selected + self.unselected != self.baseline:
            raise ValueError("selection-counts")


def _inputs(authority_root, authority_manifest_sha256, assignment_sha256, aggregate_root,
            aggregate_manifest_sha256, canonical_decisions_sha256, reviewer_roots, reviewer_manifest_sha256s):
    if len(reviewer_roots) != 10 or len(reviewer_manifest_sha256s) != 10:
        raise v2.AggregateError("input-count")
    roots = [authority_root, aggregate_root, *reviewer_roots]
    roots = [str(v2._strict_root(Path(root))) for root in roots]
    pins = [authority_manifest_sha256, assignment_sha256, aggregate_manifest_sha256,
            canonical_decisions_sha256, *reviewer_manifest_sha256s]
    if any(not isinstance(pin, str) or not v2.HEX.fullmatch(pin) for pin in pins):
        raise v2.AggregateError("input-pin")
    return {"authority_root": roots[0], "authority_manifest_sha256": pins[0],
            "assignment_sha256": pins[1], "aggregate_root": roots[1],
            "aggregate_manifest_sha256": pins[2], "canonical_decisions_sha256": pins[3],
            "reviewers": [{"shard_id": f"{i:02d}", "root": roots[i+2], "manifest_sha256": pins[i+4]} for i in range(10)]}


def _legacy_policy_tuple(reachability, entailment, entity, rights, kind):
    """Frozen policy-v1 classification; the result is never current authority."""
    reject = lambda reason: ("reject", None, None, None, reason)
    if reachability == "not_checked" or entailment == "not_checked":
        return reject("review_not_checked")
    if reachability != "reachable_2xx":
        return reject("source_not_reachable")
    if entailment != "exact_match":
        return reject("retained_span_no_match")
    if rights == "explicit_prohibition":
        return reject("reuse_explicitly_prohibited")
    if rights == "unavailable":
        return reject("reuse_basis_unavailable")
    pairs = {
        ("company_owned_page", "exact_entity"): ("company_owned", "exact_entity"),
        ("public_agency_record", "public_agency_exact_record"): ("public_agency", "public_agency_exact_record"),
    }
    if (kind, entity) in pairs:
        source_kind, scope = pairs[(kind, entity)]
        if rights == "explicit_quote_permission":
            return ("registry_row", source_kind, scope, "quote_allowed", "official_explicit_quote_permission")
        if rights == "public_access_only":
            return reject("public_access_only")
        if rights in {"official_factual_paraphrase_policy", "explicit_permissive_reuse"}:
            return ("registry_row", source_kind, scope, "paraphrase_allowed", "official_exact_factual_paraphrase")
    if kind == "third_party_page" and entity == "third_party":
        if rights == "explicit_permissive_reuse":
            return ("registry_row", "third_party_public", "third_party", "paraphrase_allowed", "third_party_explicit_permissive_reuse")
        return ("registry_row", "third_party_public", "third_party", "discovery_only", "third_party_discovery_only")
    if kind == "unresolved":
        return reject("source_kind_unresolved")
    return reject("entity_not_exact")


def _legacy_review_rows(blobs, authority_rows, shard_id, authority_manifest_sha256, shard_sha256):
    """Validate frozen policy-v1 bytes without granting current authority."""
    manifest = v2._json(blobs["manifest.json"])
    reviewer = f"independent-shard-{shard_id}"
    expected_manifest_keys = {
        "schema_version", "policy_version", "reviewer", "authority_package_manifest_sha256",
        "input_shard_sha256", "decision_count", "registry_count", "files",
    }
    if (not isinstance(manifest, dict) or set(manifest) != expected_manifest_keys
            or manifest.get("schema_version") != current_review.PACKAGE_SCHEMA
            or manifest.get("policy_version") != "operator-benefit-source-review-policy-v1"
            or manifest.get("reviewer") != reviewer
            or manifest.get("authority_package_manifest_sha256") != authority_manifest_sha256
            or manifest.get("input_shard_sha256") != shard_sha256):
        raise v2.AggregateError("legacy-review-manifest")
    current_review.validate_authority_rows(authority_rows)
    decisions = v2._jsonl(blobs["decisions.jsonl"])
    registry = v2._jsonl(blobs["registry.jsonl"], allow_empty=True)
    if len(decisions) != len(authority_rows):
        raise v2.AggregateError("legacy-decision-union")
    expected_registry = []
    seen = set()
    for base, row in zip(authority_rows, decisions, strict=True):
        if (not isinstance(row, dict) or set(row) != current_review.DECISION_KEYS
                or row.get("schema_version") != current_review.DECISION_SCHEMA
                or row.get("binding_id") != base["binding_id"]
                or row.get("input_binding_sha256") != base["binding_sha256"]
                or row.get("reviewer") != reviewer
                or row.get("decision") not in {"registry_row", "reject"}
                or row.get("http_reachability") not in current_review.REACHABILITY
                or row.get("retained_span_entailment") not in current_review.ENTAILMENT
                or row.get("entity_evidence_result") not in current_review.ENTITY_EVIDENCE
                or row.get("rights_basis") not in current_review.RIGHTS_BASIS
                or row.get("source_kind_basis") not in current_review.KIND_BASIS
                or not isinstance(row.get("reason_codes"), list)
                or len(row["reason_codes"]) != 1
                or row["reason_codes"][0] not in current_review.REASON_CODES):
            raise v2.AggregateError("legacy-decision-schema")
        try:
            require_canonical_timestamp(row["checked_at"])
        except SchemaError as exc:
            raise v2.AggregateError("legacy-decision-schema") from exc
        for key in ("observed_final_url_sha256", "observed_content_sha256"):
            value = row[key]
            if value is not None and (not isinstance(value, str) or not v2.HEX.fullmatch(value)):
                raise v2.AggregateError("legacy-decision-schema")
        if (row["http_reachability"] == "reachable_2xx"
                and (row["observed_final_url_sha256"] is None or row["observed_content_sha256"] is None)):
            raise v2.AggregateError("legacy-decision-schema")
        if (row["http_reachability"] == "not_checked"
                and (row["observed_final_url_sha256"] is not None or row["observed_content_sha256"] is not None)):
            raise v2.AggregateError("legacy-decision-schema")
        expected = _legacy_policy_tuple(
            row["http_reachability"], row["retained_span_entailment"],
            row["entity_evidence_result"], row["rights_basis"], row["source_kind_basis"],
        )
        actual = (row["decision"], row["source_kind"], row["entity_scope"],
                  row["rights_status"], row["reason_codes"][0])
        if actual != expected or row["binding_id"] in seen:
            raise v2.AggregateError("legacy-decision-policy")
        seen.add(row["binding_id"])
        if expected[0] == "registry_row":
            candidate = {
                "source_binding_id": expected_source_binding_id(base["company_id"], base["source_url"]),
                "company_id": base["company_id"], "url": base["source_url"],
                "source_kind": row["source_kind"], "ownership_scope": row["entity_scope"],
                "rights_status": row["rights_status"], "checked_at": row["checked_at"],
            }
            candidate["record_digest"] = v2._sha(v2.canonical_json_bytes(candidate))
            try:
                validate_source_record(candidate)
            except SchemaError as exc:
                raise v2.AggregateError("legacy-registry-schema") from exc
            expected_registry.append(candidate)
    expected_registry.sort(key=lambda row: row["source_binding_id"].encode("ascii"))
    expected_registry_bytes = b"".join(v2._json_bytes(row) for row in expected_registry)
    expected_files = {
        "decisions.jsonl": {"sha256": v2._sha(blobs["decisions.jsonl"])},
        "registry.jsonl": {"sha256": v2._sha(expected_registry_bytes)},
    }
    if (registry != expected_registry or blobs["registry.jsonl"] != expected_registry_bytes
            or manifest["decision_count"] != len(decisions)
            or manifest["registry_count"] != len(registry)
            or manifest["files"] != expected_files):
        raise v2.AggregateError("legacy-review-parity")
    return decisions, registry, manifest


def _reopen_legacy_discovery(authority_root, reviewer_roots, pins, aggregate, *, expected_bindings):
    """Reopen frozen policy-v1 review bytes solely as untrusted leads."""
    budget = v2.InputBudget(v2.MAX_TOTAL)
    v2._verify_authority_exact_tree(Path(authority_root), pins, budget=budget)
    _, authority_shards, authority_hashes = v2._authority_inputs(
        Path(authority_root), pins, budget=budget, expected_bindings=expected_bindings)
    aggregate_manifest = v2._json(aggregate[AGGREGATE_MANIFEST])
    aggregate_report = v2._json(aggregate["aggregate-report.json"])
    package_refs = aggregate_manifest.get("reviewer_packages") if isinstance(aggregate_manifest, dict) else None
    expected_aggregate_keys = {
        "schema_version", "status", "authority_manifest_sha256", "assignment_sha256",
        "reviewer_packages", "counts", "candidate_registry_authoritative", "input_bytes_read",
    }
    if (set(aggregate_manifest) != expected_aggregate_keys
            or aggregate_manifest.get("schema_version") != v2.SCHEMA
            or aggregate_manifest.get("authority_manifest_sha256") != pins.authority_manifest_sha256
            or aggregate_manifest.get("assignment_sha256") != pins.assignment_sha256
            or not isinstance(package_refs, list) or len(package_refs) != 10):
        raise v2.AggregateError("legacy-aggregate-manifest")
    decisions_by_shard = {}
    packages = []
    eligible = []
    eligible_binding_ids = set()
    for shard_id, root, pin, reference in zip(
            v2.EXPECTED_SHARDS, reviewer_roots, pins.reviewer_manifest_sha256s, package_refs, strict=True):
        blobs = v2._exact_package(Path(root), budget=budget)
        v2.verify_pin(blobs["manifest.json"], pin, "reviewer-manifest-pin")
        decisions, registry, manifest = _legacy_review_rows(
            blobs, authority_shards[shard_id], shard_id,
            pins.authority_manifest_sha256, authority_hashes[shard_id])
        expected_reference = {
            "shard_id": shard_id, "protocol_path": "canonical_v2",
            "reviewer_id": f"independent-shard-{shard_id}",
            "manifest_sha256": pin,
            "package_sha256": v2._sha(b"".join(blobs[name] for name in sorted(blobs))),
        }
        if reference != expected_reference or manifest["reviewer"] != expected_reference["reviewer_id"]:
            raise v2.AggregateError("legacy-aggregate-reference")
        authority = {row["binding_id"]: row for row in authority_shards[shard_id]}
        authority_by_tuple = {(row["company_id"], row["source_url"]): row for row in authority.values()}
        if len(authority_by_tuple) != len(authority):
            raise v2.AggregateError("legacy-authority-duplicate")
        for row in registry:
            base = authority_by_tuple.get((row["company_id"], row["url"]))
            if base is None:
                raise v2.AggregateError("legacy-registry-binding")
            if v2.classify_source_eligibility(row, base["company_id"], base["source_url"]) is not None:
                eligible.append(row)
                eligible_binding_ids.add(base["binding_id"])
        decisions_by_shard[shard_id] = decisions
        packages.append((shard_id, decisions, registry))
    assignments = {shard: {row["binding_id"]: row["binding_sha256"] for row in rows}
                   for shard, rows in authority_shards.items()}
    v2.validate_exact_union(assignments, decisions_by_shard, expected_bindings=expected_bindings)
    analysis = v2.analyze_consistency(packages)
    consistency_reasons = analysis.pop("_reasons_by_binding")
    expected_canonical = [
        v2._canonical_decision(
            shard_id, f"independent-shard-{shard_id}", row,
            consistency_reasons.get(row["binding_id"], ()), protocol_path="canonical_v2")
        for shard_id in v2.EXPECTED_SHARDS for row in decisions_by_shard[shard_id]
    ]
    expected_rework_rows = [
        {"binding_id": row["binding_id"], "shard_id": row["shard_id"],
         "reason_codes": row["rework_reasons"]}
        for row in expected_canonical if row["review_status"] == "rework"
    ]
    expected_status = "rework_required" if analysis["publication_blocked"] or expected_rework_rows else "publishable"
    authoritative_ids = eligible_binding_ids if expected_status == "publishable" else set()
    for row in expected_canonical:
        row["registry_row"] = row["binding_id"] in authoritative_ids
    expected_candidate_rows = eligible if expected_status == "publishable" else []
    expected_candidate_bytes = b"".join(v2._json_bytes(row) for row in expected_candidate_rows)
    if (aggregate["canonical-decisions.jsonl"] != b"".join(v2._json_bytes(row) for row in expected_canonical)
            or aggregate["rework-assignments.jsonl"] != b"".join(v2._json_bytes(row) for row in expected_rework_rows)
            or aggregate["candidate-registry.jsonl"] != expected_candidate_bytes
            or aggregate["review-consistency-findings.json"] != v2._json_bytes(analysis)
            or aggregate_manifest.get("status") != expected_status):
        raise v2.AggregateError("legacy-aggregate-recomputation")
    canonical = v2._jsonl(aggregate["canonical-decisions.jsonl"])
    rework = v2._jsonl(aggregate["rework-assignments.jsonl"], allow_empty=True)
    expected_rework = expected_bindings if aggregate_manifest.get("status") == "rework_required" else 0
    if (len(canonical) != expected_bindings or len(rework) != expected_rework
            or {row.get("binding_id") for row in canonical} != set().union(*[set(x) for x in assignments.values()])
            or (rework and {row.get("binding_id") for row in rework} != {row.get("binding_id") for row in canonical})
            or aggregate_report.get("binding_count") != expected_bindings
            or aggregate_report.get("rework_row_count") != expected_rework
            or aggregate_report.get("candidate_eligible_registry_row_count") != len(eligible)
            or aggregate_report.get("accepted_registry_row_count") != len(v2._jsonl(
                aggregate["candidate-registry.jsonl"], allow_empty=True))):
        raise v2.AggregateError("legacy-aggregate-parity")
    return authority_shards, eligible


def _compute(*, authority_root, authority_manifest_sha256, assignment_sha256, aggregate_root,
             aggregate_manifest_sha256, canonical_decisions_sha256, reviewer_roots,
             reviewer_manifest_sha256s, counts=SelectionCounts()):
    inputs = _inputs(authority_root, authority_manifest_sha256, assignment_sha256, aggregate_root,
                     aggregate_manifest_sha256, canonical_decisions_sha256, reviewer_roots, reviewer_manifest_sha256s)
    aggregate = read_pinned_aggregate(aggregate_root, aggregate_manifest_sha256, canonical_decisions_sha256)
    pins = v2.Pins(authority_manifest_sha256, assignment_sha256, tuple(reviewer_manifest_sha256s))
    shards, eligible = _reopen_legacy_discovery(
        authority_root, reviewer_roots, pins, aggregate, expected_bindings=counts.baseline)
    authority = {}
    for shard, rows in shards.items():
        for row in rows:
            company = row["company_id"].encode("utf-8", "strict")
            url = row["source_url"].encode("utf-8", "strict")
            material = company + b"\0" + url
            if not company or not url or len(url) > 2048 or row["binding_id"] != "binding-" + v2._sha(b"operator-benefit-source-binding-v1\0" + material) or row["binding_sha256"] != v2._sha(material) or row["source_url_sha256"] != v2._sha(url):
                raise v2.AggregateError("authority-binding")
            if row["binding_id"] in authority:
                raise v2.AggregateError("authority-duplicate")
            authority[row["binding_id"]] = (row, shard, company, url, material)
    by_tuple = {(x[0]["company_id"], x[0]["source_url"]): key for key, x in authority.items()}
    if len(by_tuple) != len(authority):
        raise v2.AggregateError("authority-duplicate")
    selected = []
    seen = set()
    for candidate in eligible:
        if candidate["source_kind"] != "company_owned":
            continue
        binding_id = by_tuple.get((candidate["company_id"], candidate["url"]))
        if binding_id is None or binding_id in seen:
            raise v2.AggregateError("selection-binding")
        seen.add(binding_id)
        row, shard, company, url, material = authority[binding_id]
        b64 = lambda data: base64.b64encode(data).decode("ascii")
        selected.append({"binding_id": binding_id, "binding_sha256": row["binding_sha256"],
                         "source_url_sha256": row["source_url_sha256"],
                         "canonical_url_utf8_b64": b64(url), "company_id_utf8_b64": b64(company),
                         "binding_material_b64": b64(material), "source_review_shard": shard,
                         "source_review_row_sha256": v2._sha(v2.canonical_json_bytes(row))})
    selected.sort(key=lambda row: row["binding_id"].encode("utf-8"))
    if len(authority) != counts.baseline or len(selected) != counts.selected or len(authority) - len(selected) != counts.unselected:
        raise v2.AggregateError("selection-count")
    data = b"".join(v2._json_bytes(row) for row in selected)
    ids = b"".join((row["binding_id"] + "\n").encode() for row in selected)
    bindings = b"".join((row["binding_sha256"] + "\n").encode() for row in selected)
    summary = {"baseline_v2_binding_count": counts.baseline, "priority_selected_count": counts.selected,
               "unselected_v2_rework_count": counts.unselected, "selected_set_sha256": v2._sha(data), "status": STATUS}
    manifest = {"schema_version": SCHEMA, "policy_version": "operator-benefit-evidence-v3-priority-v1", **summary,
                "priority_selection_sha256": v2._sha(data), "ordered_selected_binding_ids_sha256": v2._sha(ids),
                "ordered_selected_input_bindings_sha256": v2._sha(bindings), "inputs": inputs,
                "files": {"priority-selection.jsonl": v2._sha(data)}}
    return summary, {"priority-selection.jsonl": data, "manifest.json": v2._json_bytes(manifest)}


def inspect(**kwargs):
    return _compute(**kwargs)[0]


def build_package(*, output_parent, output_leaf, **kwargs):
    if not isinstance(output_leaf, str) or output_leaf in ("", ".", "..") or Path(output_leaf).name != output_leaf:
        raise v2.AggregateError("output-leaf")
    summary, files = _compute(**kwargs)
    output = Path(output_parent) / output_leaf
    v2.publish_immutable_package(output, files)
    try:
        _verify_inventory(output, files, v2._sha(files["manifest.json"]))
    except (OSError, v2.AggregateError) as exc:
        raise v2.AggregateError("indeterminate") from exc
    return summary


def _verify_inventory(selection_root, files, selection_manifest_sha256):
    root = v2._strict_root(Path(selection_root))
    expected = v2._expected_output(files)
    before = root.stat(follow_symlinks=False)
    entries = v2.inventory_directory(root, max_entries=3)
    if set(entries) != set(expected):
        raise v2.AggregateError("selection-inventory")
    v2._readback_output(root, expected)
    after_entries = v2.inventory_directory(root, max_entries=3)
    after = root.stat(follow_symlinks=False)
    fields = ("st_dev", "st_ino", "st_mode", "st_uid", "st_nlink", "st_mtime_ns", "st_ctime_ns")
    if (set(after_entries) != set(entries)
            or any(getattr(before, field) != getattr(after, field) for field in fields)
            or any((entries[name].st_dev, entries[name].st_ino) !=
                   (after_entries[name].st_dev, after_entries[name].st_ino) for name in entries)):
        raise v2.AggregateError("selection-changed")
    v2.verify_pin(files["manifest.json"], selection_manifest_sha256, "selection-manifest-pin")


def verify_package(*, selection_root, selection_manifest_sha256, **kwargs):
    summary, files = _compute(**kwargs)
    _verify_inventory(selection_root, files, selection_manifest_sha256)
    return summary
