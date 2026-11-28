"""Canonical, mechanically enforced operator-benefit source review protocol."""
from __future__ import annotations

from dataclasses import dataclass
import hashlib
import os
from pathlib import Path
import re
from typing import NoReturn

from .authority_package import validate_authority_binding_id
from .schema import (
    SchemaError,
    canonical_json_bytes,
    expected_source_binding_id,
    require_canonical_timestamp,
    validate_source_record,
)
from .source_review_aggregate import (
    AggregateError,
    InputBudget,
    _exact_package,
    _json,
    _jsonl,
    _read,
    publish_immutable_package,
)
from .source_review_authority import (
    BODY_REVIEWS,
    CHECK_TIME_REVIEWS,
    ENTITY_REVIEWS,
    REVIEW_STATUSES,
    RIGHTS_REVIEWS,
    SOURCE_KIND_REVIEWS,
    SOURCE_REVIEW_FLAGS,
    registry_decision_is_within_authority,
)

DECISION_SCHEMA = "operator-benefit-source-review-decision-v2"
POLICY_VERSION = "operator-benefit-source-review-policy-v2"
PACKAGE_SCHEMA = "operator-benefit-source-review-package-v2"
HEX = re.compile(r"[0-9a-f]{64}\Z")
IDENTIFIER = re.compile(r"[A-Z0-9](?:[A-Z0-9._:-]{0,198}[A-Z0-9])?\Z")
REVIEWER = re.compile(r"independent-shard-(0[0-9])\Z")
AUTHORITY_KEYS = frozenset({
    "binding_id", "binding_sha256", "blocked_occurrence_count", "body_integrity_review",
    "check_time_review", "company_id", "duplicate_occurrence_count", "entity_review",
    "flag_occurrence_counts", "flags", "private_origins", "projected_url", "review_status",
    "rights_review", "schema_version", "source_kind_review", "source_url", "source_url_sha256",
})
DECISION_KEYS = frozenset({
    "schema_version", "binding_id", "input_binding_sha256", "decision", "http_reachability",
    "retained_span_entailment", "entity_evidence_result", "rights_basis", "source_kind_basis",
    "source_kind", "entity_scope", "rights_status", "checked_at", "observed_final_url_sha256",
    "observed_content_sha256", "reason_codes", "reviewer",
})
REACHABILITY = frozenset({
    "reachable_2xx", "non_2xx", "network_failure", "unsafe_redirect", "unsafe_transport",
    "oversized", "not_checked",
})
ENTAILMENT = frozenset({"exact_match", "no_match", "not_checked"})
ENTITY_EVIDENCE = frozenset({
    "exact_entity", "public_agency_exact_record", "group_only", "third_party", "unresolved",
})
RIGHTS_BASIS = frozenset({
    "official_factual_paraphrase_policy", "explicit_permissive_reuse", "explicit_quote_permission",
    "public_access_only", "explicit_prohibition", "unavailable",
})
KIND_BASIS = frozenset({"company_owned_page", "public_agency_record", "third_party_page", "unresolved"})
SOURCE_KINDS = frozenset({"company_owned", "public_agency", "third_party_public"})
ENTITY_SCOPES = frozenset({"exact_entity", "public_agency_exact_record", "group_only", "third_party", "unresolved"})
RIGHTS_STATUSES = frozenset({"paraphrase_allowed", "quote_allowed", "discovery_only", "prohibited"})
REASON_CODES = frozenset({
    "official_exact_factual_paraphrase", "official_explicit_quote_permission",
    "third_party_explicit_permissive_reuse", "third_party_discovery_only",
    "source_not_reachable", "retained_span_no_match", "entity_not_exact",
    "source_kind_unresolved", "reuse_explicitly_prohibited", "reuse_basis_unavailable",
    "public_access_only", "review_not_checked",
})
MAX_ROWS = 256
MAX_TOTAL = 8 * 1024 * 1024


class ReviewError(ValueError):
    """Fixed-code protocol error which never includes private input."""

    def __init__(self, code: str):
        self.code = code
        super().__init__(f"source-review:{code}")


def _reject(code: str) -> NoReturn:
    raise ReviewError(code)


def _sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _json_line(value: object) -> bytes:
    return canonical_json_bytes(value) + b"\n"


def _digest(value: object, *, nullable: bool = False) -> None:
    if value is None and nullable:
        return
    if not isinstance(value, str) or not HEX.fullmatch(value):
        _reject("decision-schema")


def _reviewer_shard(reviewer: str) -> str:
    matched = REVIEWER.fullmatch(reviewer) if isinstance(reviewer, str) else None
    if matched is None:
        _reject("reviewer")
    return matched.group(1)


def _check_shard_name(path: Path, reviewer: str) -> None:
    shard = _reviewer_shard(reviewer)
    matched = re.search(r"shard-([0-9]{2})\.jsonl\Z", path.name)
    if matched is None or matched.group(1) != shard:
        _reject("reviewer")


def validate_authority_rows(rows: list[dict]) -> None:
    if not 1 <= len(rows) <= MAX_ROWS:
        _reject("input-count")
    ids = []
    for row in rows:
        if not isinstance(row, dict) or set(row) != AUTHORITY_KEYS or row.get("schema_version") != "operator-benefit-source-review-assignment-v1":
            _reject("authority-schema")
        if not isinstance(row["company_id"], str) or not IDENTIFIER.fullmatch(row["company_id"]):
            _reject("authority-schema")
        if (
            not isinstance(row["review_status"], str) or row["review_status"] not in REVIEW_STATUSES
            or not isinstance(row["body_integrity_review"], str) or row["body_integrity_review"] not in BODY_REVIEWS
            or not isinstance(row["check_time_review"], str) or row["check_time_review"] not in CHECK_TIME_REVIEWS
            or not isinstance(row["entity_review"], str) or row["entity_review"] not in ENTITY_REVIEWS
            or not isinstance(row["rights_review"], str) or row["rights_review"] not in RIGHTS_REVIEWS
            or not isinstance(row["source_kind_review"], str) or row["source_kind_review"] not in SOURCE_KIND_REVIEWS
            or not isinstance(row["blocked_occurrence_count"], int)
            or isinstance(row["blocked_occurrence_count"], bool)
            or row["blocked_occurrence_count"] < 0
            or not isinstance(row["duplicate_occurrence_count"], int)
            or isinstance(row["duplicate_occurrence_count"], bool)
            or row["duplicate_occurrence_count"] < 0
            or not isinstance(row["flags"], list)
            or any(not isinstance(flag, str) or flag not in SOURCE_REVIEW_FLAGS for flag in row["flags"])
            or len(row["flags"]) != len(set(row["flags"]))
            or not isinstance(row["flag_occurrence_counts"], dict)
            or any(not isinstance(flag, str) or flag not in SOURCE_REVIEW_FLAGS for flag in row["flag_occurrence_counts"])
            or set(row["flag_occurrence_counts"]) != set(row["flags"])
            or any(not isinstance(count, int) or isinstance(count, bool) or count < 1 for count in row["flag_occurrence_counts"].values())
            or not isinstance(row["private_origins"], list)
            or (row["projected_url"] is not None and not isinstance(row["projected_url"], str))
        ):
            _reject("authority-schema")
        source_url = row["source_url"]
        if not isinstance(source_url, str) or not 1 <= len(source_url) <= 2048 or any(ord(character) < 0x20 or 0xD800 <= ord(character) <= 0xDFFF for character in source_url):
            _reject("authority-schema")
        try:
            source_url_bytes = source_url.encode("utf-8", "strict")
            material = row["company_id"].encode("utf-8", "strict") + b"\0" + source_url_bytes
        except UnicodeError as exc:
            raise ReviewError("authority-schema") from exc
        if len(source_url_bytes) > 8192:
            _reject("authority-schema")
        try:
            validate_authority_binding_id(row["binding_id"], row["company_id"], source_url)
        except ValueError as exc:
            raise ReviewError("authority-binding-id") from exc
        _digest(row["binding_sha256"])
        _digest(row["source_url_sha256"])
        if row["binding_sha256"] != _sha(material) or row["source_url_sha256"] != _sha(source_url_bytes):
            _reject("authority-digest")
        ids.append(row["binding_id"])
    if len(ids) != len(set(ids)):
        _reject("authority-duplicate")


def _read_authority(path: Path, shard_sha256: str, authority_manifest_sha256: str, reviewer: str) -> tuple[bytes, list[dict]]:
    _digest(shard_sha256)
    _digest(authority_manifest_sha256)
    path = Path(path)
    try:
        if not path.is_absolute() or path.resolve(strict=True) != path:
            _reject("unsafe-input")
        parent_info = path.parent.stat(follow_symlinks=False)
        if parent_info.st_uid != os.getuid() or parent_info.st_mode & 0o077:
            _reject("unsafe-input")
    except ReviewError:
        raise
    except (OSError, RuntimeError, ValueError) as exc:
        raise ReviewError("unsafe-input") from exc
    _check_shard_name(path, reviewer)
    try:
        data = _read(path, budget=InputBudget(MAX_TOTAL))
        if _sha(data) != shard_sha256:
            _reject("input-shard-pin")
        rows = _jsonl(data)
    except AggregateError as exc:
        raise ReviewError("input-" + exc.code) from exc
    validate_authority_rows(rows)
    return data, rows


@dataclass(frozen=True)
class PolicyResult:
    decision: str
    source_kind: str | None
    entity_scope: str | None
    rights_status: str | None
    reason_code: str


def derive_policy(reachability: str, entailment: str, entity: str, rights: str, kind: str) -> PolicyResult:
    """Apply the immutable product factual-paraphrase policy; it is not a license claim."""
    if reachability not in REACHABILITY or entailment not in ENTAILMENT or entity not in ENTITY_EVIDENCE or rights not in RIGHTS_BASIS or kind not in KIND_BASIS:
        _reject("decision-schema")
    if reachability == "not_checked" or entailment == "not_checked":
        return PolicyResult("reject", None, None, None, "review_not_checked")
    if reachability != "reachable_2xx":
        return PolicyResult("reject", None, None, None, "source_not_reachable")
    if entailment != "exact_match":
        return PolicyResult("reject", None, None, None, "retained_span_no_match")
    if rights == "explicit_prohibition":
        return PolicyResult("reject", None, None, None, "reuse_explicitly_prohibited")
    if rights == "unavailable":
        return PolicyResult("reject", None, None, None, "reuse_basis_unavailable")
    pairs = {
        ("company_owned_page", "exact_entity"): ("company_owned", "exact_entity"),
        ("public_agency_record", "public_agency_exact_record"): ("public_agency", "public_agency_exact_record"),
    }
    if (kind, entity) in pairs:
        source_kind, scope = pairs[(kind, entity)]
        if rights == "explicit_quote_permission":
            return PolicyResult("registry_row", source_kind, scope, "quote_allowed", "official_explicit_quote_permission")
        if rights == "public_access_only":
            return PolicyResult("reject", None, None, None, "public_access_only")
        if rights in {"official_factual_paraphrase_policy", "explicit_permissive_reuse"}:
            return PolicyResult("registry_row", source_kind, scope, "paraphrase_allowed", "official_exact_factual_paraphrase")
    if kind == "third_party_page" and entity == "third_party":
        if rights == "explicit_permissive_reuse":
            return PolicyResult("registry_row", "third_party_public", "third_party", "paraphrase_allowed", "third_party_explicit_permissive_reuse")
        return PolicyResult("registry_row", "third_party_public", "third_party", "discovery_only", "third_party_discovery_only")
    if kind == "unresolved":
        return PolicyResult("reject", None, None, None, "source_kind_unresolved")
    return PolicyResult("reject", None, None, None, "entity_not_exact")


def _validate_row(row: dict, authority: dict, reviewer: str) -> PolicyResult:
    if not isinstance(row, dict) or set(row) != DECISION_KEYS or row.get("schema_version") != DECISION_SCHEMA:
        _reject("decision-schema")
    if row["binding_id"] != authority["binding_id"] or row["input_binding_sha256"] != authority["binding_sha256"]:
        _reject("decision-binding")
    if row["reviewer"] != reviewer:
        _reject("reviewer")
    if row["decision"] not in {"registry_row", "reject"}:
        _reject("decision-schema")
    if row["http_reachability"] not in REACHABILITY or row["retained_span_entailment"] not in ENTAILMENT or row["entity_evidence_result"] not in ENTITY_EVIDENCE or row["rights_basis"] not in RIGHTS_BASIS or row["source_kind_basis"] not in KIND_BASIS:
        _reject("decision-schema")
    try:
        require_canonical_timestamp(row["checked_at"])
    except SchemaError as exc:
        raise ReviewError("decision-schema") from exc
    _digest(row["observed_final_url_sha256"], nullable=True)
    _digest(row["observed_content_sha256"], nullable=True)
    if row["http_reachability"] == "reachable_2xx" and (row["observed_final_url_sha256"] is None or row["observed_content_sha256"] is None):
        _reject("decision-schema")
    if row["http_reachability"] == "not_checked" and (row["observed_final_url_sha256"] is not None or row["observed_content_sha256"] is not None):
        _reject("decision-schema")
    if not isinstance(row["reason_codes"], list) or len(row["reason_codes"]) != 1 or row["reason_codes"][0] not in REASON_CODES:
        _reject("decision-schema")
    result = derive_policy(row["http_reachability"], row["retained_span_entailment"], row["entity_evidence_result"], row["rights_basis"], row["source_kind_basis"])
    actual = (row["decision"], row["source_kind"], row["entity_scope"], row["rights_status"], row["reason_codes"][0])
    expected = (result.decision, result.source_kind, result.entity_scope, result.rights_status, result.reason_code)
    if actual != expected:
        _reject("policy-mismatch")
    if result.decision == "registry_row":
        if not registry_decision_is_within_authority(authority, row):
            _reject("authority-decision-exceeds-input")
        if row["source_kind"] not in SOURCE_KINDS or row["entity_scope"] not in ENTITY_SCOPES or row["rights_status"] not in RIGHTS_STATUSES:
            _reject("decision-schema")
    elif any(row[key] is not None for key in ("source_kind", "entity_scope", "rights_status")):
        _reject("decision-schema")
    return result


def _registry_record(authority: dict, decision: dict) -> dict:
    row = {
        "source_binding_id": expected_source_binding_id(authority["company_id"], authority["source_url"]),
        "company_id": authority["company_id"],
        "url": authority["source_url"],
        "source_kind": decision["source_kind"],
        "ownership_scope": decision["entity_scope"],
        "rights_status": decision["rights_status"],
        "checked_at": decision["checked_at"],
    }
    row["record_digest"] = _sha(canonical_json_bytes(row))
    try:
        validate_source_record(row)
    except SchemaError as exc:
        raise ReviewError("registry-schema") from exc
    return row


def validate_decisions(authority_rows: list[dict], decisions: list[dict], reviewer: str) -> tuple[list[dict], list[dict]]:
    _reviewer_shard(reviewer)
    if len(decisions) != len(authority_rows):
        _reject("decision-union")
    by_id = {row["binding_id"]: row for row in authority_rows}
    if len(by_id) != len(authority_rows):
        _reject("authority-duplicate")
    ids = []
    registry = []
    for index, row in enumerate(decisions):
        if not isinstance(row, dict) or not isinstance(row.get("binding_id"), str):
            _reject("decision-schema")
        binding_id = row["binding_id"]
        if binding_id not in by_id:
            _reject("decision-union")
        if binding_id != authority_rows[index]["binding_id"]:
            _reject("decision-order")
        result = _validate_row(row, by_id[binding_id], reviewer)
        ids.append(binding_id)
        if result.decision == "registry_row":
            registry.append(_registry_record(by_id[binding_id], row))
    if len(ids) != len(set(ids)) or set(ids) != set(by_id):
        _reject("decision-union")
    registry.sort(key=lambda row: row["source_binding_id"].encode("ascii"))
    return decisions, registry


def _skeleton(authority: dict, reviewer: str) -> dict:
    return {
        "schema_version": DECISION_SCHEMA,
        "binding_id": authority["binding_id"],
        "input_binding_sha256": authority["binding_sha256"],
        "decision": "reject",
        "http_reachability": "not_checked",
        "retained_span_entailment": "not_checked",
        "entity_evidence_result": "unresolved",
        "rights_basis": "unavailable",
        "source_kind_basis": "unresolved",
        "source_kind": None,
        "entity_scope": None,
        "rights_status": None,
        "checked_at": None,
        "observed_final_url_sha256": None,
        "observed_content_sha256": None,
        "reason_codes": ["review_not_checked"],
        "reviewer": reviewer,
    }


def _write_private_file(path: Path, data: bytes) -> None:
    path = Path(path)
    if not path.is_absolute() or path.exists():
        _reject("output-exists")
    parent = path.parent
    try:
        info = parent.stat(follow_symlinks=False)
        if not parent.is_dir() or info.st_uid != os.getuid() or info.st_mode & 0o077:
            _reject("unsafe-output-parent")
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0), 0o600)
        try:
            view = memoryview(data)
            while view:
                written = os.write(fd, view)
                if written <= 0:
                    _reject("write")
                view = view[written:]
            os.fsync(fd)
        finally:
            os.close(fd)
        if _read(path, allow_empty=True) != data:
            _reject("readback")
    except ReviewError:
        raise
    except (OSError, AggregateError) as exc:
        raise ReviewError("write") from exc


def init_decisions(authority_shard: Path, shard_sha256: str, authority_manifest_sha256: str, reviewer: str, output: Path) -> dict:
    _, authority = _read_authority(authority_shard, shard_sha256, authority_manifest_sha256, reviewer)
    data = b"".join(_json_line(_skeleton(row, reviewer)) for row in authority)
    _write_private_file(Path(output), data)
    return {"status": "initialized", "decision_count": len(authority), "decisions_sha256": _sha(data)}


def _read_decisions(path: Path) -> tuple[bytes, list[dict]]:
    path = Path(path)
    try:
        if not path.is_absolute() or path.resolve(strict=True) != path:
            _reject("unsafe-input")
        parent_info = path.parent.stat(follow_symlinks=False)
        if parent_info.st_uid != os.getuid() or parent_info.st_mode & 0o077:
            _reject("unsafe-input")
        data = _read(path, budget=InputBudget(MAX_TOTAL))
        return data, _jsonl(data)
    except ReviewError:
        raise
    except AggregateError as exc:
        raise ReviewError("decisions-" + exc.code) from exc
    except (OSError, RuntimeError, ValueError) as exc:
        raise ReviewError("unsafe-input") from exc


def _package_files(authority_data: bytes, authority_pin: str, reviewer: str, decisions_data: bytes, decisions: list[dict], registry: list[dict]) -> dict[str, bytes]:
    registry_data = b"".join(_json_line(row) for row in registry)
    manifest = {
        "schema_version": PACKAGE_SCHEMA,
        "policy_version": POLICY_VERSION,
        "reviewer": reviewer,
        "authority_package_manifest_sha256": authority_pin,
        "input_shard_sha256": _sha(authority_data),
        "decision_count": len(decisions),
        "registry_count": len(registry),
        "files": {
            "decisions.jsonl": {"sha256": _sha(decisions_data)},
            "registry.jsonl": {"sha256": _sha(registry_data)},
        },
    }
    return {"decisions.jsonl": decisions_data, "registry.jsonl": registry_data, "manifest.json": _json_line(manifest)}


def seal_review(authority_shard: Path, shard_sha256: str, authority_manifest_sha256: str, reviewer: str, decisions_path: Path, output: Path) -> dict:
    authority_data, authority = _read_authority(authority_shard, shard_sha256, authority_manifest_sha256, reviewer)
    decisions_data, raw = _read_decisions(decisions_path)
    decisions, registry = validate_decisions(authority, raw, reviewer)
    files = _package_files(authority_data, authority_manifest_sha256, reviewer, decisions_data, decisions, registry)
    try:
        publish_immutable_package(Path(output), files)
    except AggregateError as exc:
        raise ReviewError(exc.code) from exc
    return {"status": "sealed", "decision_count": len(decisions), "registry_count": len(registry), "manifest_sha256": _sha(files["manifest.json"])}


def validate_review_package_blobs(
    blobs: dict[str, bytes], authority: list[dict], shard_sha256: str,
    authority_manifest_sha256: str, reviewer: str,
) -> tuple[list[dict], list[dict]]:
    """Validate already-custodied package bytes with the production v2 contract."""
    if set(blobs) != {"manifest.json", "decisions.jsonl", "registry.jsonl", "SHA256SUMS"}:
        _reject("package-inventory")
    _digest(shard_sha256)
    _digest(authority_manifest_sha256)
    validate_authority_rows(authority)
    try:
        manifest = _json(blobs["manifest.json"])
        decisions = _jsonl(blobs["decisions.jsonl"])
        registry = _jsonl(blobs["registry.jsonl"], allow_empty=True)
    except AggregateError as exc:
        raise ReviewError("package-" + exc.code) from exc
    expected_keys = {"schema_version", "policy_version", "reviewer", "authority_package_manifest_sha256", "input_shard_sha256", "decision_count", "registry_count", "files"}
    if set(manifest) != expected_keys or manifest["schema_version"] != PACKAGE_SCHEMA or manifest["policy_version"] != POLICY_VERSION or manifest["reviewer"] != reviewer or manifest["authority_package_manifest_sha256"] != authority_manifest_sha256 or manifest["input_shard_sha256"] != shard_sha256:
        _reject("manifest")
    validated, expected_registry = validate_decisions(authority, decisions, reviewer)
    expected_registry_bytes = b"".join(_json_line(row) for row in expected_registry)
    if registry != expected_registry or blobs["registry.jsonl"] != expected_registry_bytes or manifest["decision_count"] != len(validated) or manifest["registry_count"] != len(registry):
        _reject("package-parity")
    expected_files = {"decisions.jsonl": {"sha256": _sha(blobs["decisions.jsonl"])}, "registry.jsonl": {"sha256": _sha(blobs["registry.jsonl"])}}
    if manifest["files"] != expected_files:
        _reject("manifest")
    return validated, expected_registry


def verify_review_package(package: Path, authority_shard: Path | None = None, shard_sha256: str | None = None, authority_manifest_sha256: str | None = None, reviewer: str | None = None) -> dict:
    if authority_shard is None or shard_sha256 is None or authority_manifest_sha256 is None or reviewer is None:
        _reject("verify-arguments")
    _, authority = _read_authority(authority_shard, shard_sha256, authority_manifest_sha256, reviewer)
    try:
        blobs = _exact_package(Path(package), budget=InputBudget(MAX_TOTAL))
    except AggregateError as exc:
        raise ReviewError("package-" + exc.code) from exc
    validated, registry = validate_review_package_blobs(
        blobs, authority, shard_sha256, authority_manifest_sha256, reviewer,
    )
    return {"status": "verified", "decision_count": len(validated), "registry_count": len(registry), "manifest_sha256": _sha(blobs["manifest.json"])}
