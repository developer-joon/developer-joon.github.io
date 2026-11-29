"""Fail-closed neutral aggregation of private source-review shards."""
from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass
import ctypes
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import uuid

from .authority_package import validate_authority_binding_id
from .schema import (
    canonical_json_bytes,
    classify_source_eligibility,
    expected_source_binding_id,
    validate_source_record,
    SchemaError,
)
from .source_review_authority import derive_authority_maximum

SCHEMA = "operator-benefit-source-review-aggregate-v2"
CANONICAL_DECISION_SCHEMA = "operator-benefit-canonical-source-decision-v2"
EXPECTED_SHARDS = tuple(f"{i:02d}" for i in range(10))
EXPECTED_FILES = frozenset({"manifest.json", "decisions.jsonl", "registry.jsonl", "SHA256SUMS"})
MAX_FILE = 8 * 1024 * 1024
MAX_TOTAL = 96 * 1024 * 1024
MAX_DIRECTORY_ENTRIES = 64
MAX_AUTHORITY_ENTRIES = 1024
MAX_AUTHORITY_DEPTH = 12
HEX = re.compile(r"[0-9a-f]{64}\Z")
RFC3339 = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z\Z")
RENAME_NOREPLACE = 1
AT_FDCWD = -100


class AggregateError(ValueError):
    def __init__(self, code: str):
        self.code = code
        super().__init__(f"source-review-aggregate:{code}")


@dataclass(frozen=True)
class Pins:
    authority_manifest_sha256: str
    assignment_sha256: str
    reviewer_manifest_sha256s: tuple[str, ...]


@dataclass
class InputBudget:
    limit: int = MAX_TOTAL
    consumed: int = 0

    def consume(self, amount: int) -> None:
        if not isinstance(amount, int) or amount < 0 or amount > self.limit - self.consumed:
            raise AggregateError("total-bounds")
        self.consumed += amount


@dataclass
class StageCustody:
    path: Path
    fd: int
    identity: tuple[int, int]
    entries: dict[str, tuple[int, int, int, int, int, int]]


def _sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _json_bytes(value: object) -> bytes:
    return canonical_json_bytes(value) + b"\n"


def _json(data: bytes):
    def pairs(items):
        out = {}
        for key, value in items:
            if key in out:
                raise AggregateError("duplicate-json-key")
            out[key] = value
        return out
    try:
        return json.loads(data.decode("utf-8", "strict"), object_pairs_hook=pairs)
    except AggregateError:
        raise
    except (UnicodeError, json.JSONDecodeError, ValueError, TypeError) as exc:
        raise AggregateError("json") from exc


def _jsonl(data: bytes, *, allow_empty: bool = False) -> list[dict]:
    if not data:
        if allow_empty:
            return []
        raise AggregateError("jsonl")
    if not data.endswith(b"\n") or b"\r" in data:
        raise AggregateError("jsonl")
    rows = []
    for line in data.splitlines():
        row = _json(line)
        if not isinstance(row, dict):
            raise AggregateError("jsonl-shape")
        rows.append(row)
    return rows


def expected_authority_binding_digest(company_id: str, url: str) -> str:
    return _sha((company_id + "\0" + url).encode("utf-8"))


def verify_pin(data: bytes, expected: str, code: str) -> None:
    if not isinstance(expected, str) or not HEX.fullmatch(expected) or _sha(data) != expected:
        raise AggregateError(code)


def _strict_root(path: Path) -> Path:
    try:
        path = Path(path)
        if not path.is_absolute() or path.resolve(strict=True) != path:
            raise AggregateError("unsafe-root")
        info = path.stat(follow_symlinks=False)
    except (OSError, RuntimeError, ValueError, TypeError) as exc:
        if isinstance(exc, AggregateError):
            raise
        raise AggregateError("unsafe-root") from exc
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) != 0o700:
        raise AggregateError("unsafe-root")
    return path


def inventory_directory(path: Path, *, max_entries: int = MAX_DIRECTORY_ENTRIES) -> dict[str, os.stat_result]:
    """Stream one directory without following entries or allocating an unbounded list."""
    root = _strict_root(path)
    before = root.stat(follow_symlinks=False)
    result: dict[str, os.stat_result] = {}
    try:
        with os.scandir(root) as entries:
            for count, entry in enumerate(entries, 1):
                if count > max_entries:
                    raise AggregateError("entry-bounds")
                if entry.name in result or entry.name in {".", ".."}:
                    raise AggregateError("package-inventory")
                result[entry.name] = entry.stat(follow_symlinks=False)
    except AggregateError:
        raise
    except OSError as exc:
        raise AggregateError("package-inventory") from exc
    after = root.stat(follow_symlinks=False)
    fields = ("st_dev", "st_ino", "st_mode", "st_uid", "st_nlink", "st_mtime_ns", "st_ctime_ns")
    if any(getattr(before, field) != getattr(after, field) for field in fields):
        raise AggregateError("directory-changed")
    return result


def _read(path: Path, *, allow_empty: bool = False, budget: InputBudget | None = None) -> bytes:
    fd = None
    try:
        fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0))
        before = os.fstat(fd)
        named = path.stat(follow_symlinks=False)
        if not stat.S_ISREG(before.st_mode) or (before.st_dev, before.st_ino) != (named.st_dev, named.st_ino):
            raise AggregateError("non-regular")
        if before.st_uid != os.getuid() or before.st_nlink != 1 or stat.S_IMODE(before.st_mode) != 0o600:
            raise AggregateError("unsafe-file")
        if before.st_size > MAX_FILE or (before.st_size == 0 and not allow_empty):
            raise AggregateError("file-bounds")
        if budget is not None:
            budget.consume(before.st_size)
        chunks, total = [], 0
        while True:
            chunk = os.read(fd, min(65536, MAX_FILE + 1 - total))
            if not chunk:
                break
            chunks.append(chunk); total += len(chunk)
            if total > MAX_FILE:
                raise AggregateError("file-bounds")
        after = os.fstat(fd); named2 = path.stat(follow_symlinks=False)
        fields = ("st_dev", "st_ino", "st_mode", "st_uid", "st_nlink", "st_size", "st_mtime_ns", "st_ctime_ns")
        if any(getattr(before, f) != getattr(after, f) or getattr(before, f) != getattr(named2, f) for f in fields) or total != before.st_size:
            raise AggregateError("file-changed")
        return b"".join(chunks)
    except AggregateError:
        raise
    except OSError as exc:
        raise AggregateError("file-read") from exc
    finally:
        if fd is not None:
            os.close(fd)


def _exact_package(root: Path, *, budget: InputBudget | None = None) -> dict[str, bytes]:
    root = _strict_root(root)
    entries = inventory_directory(root, max_entries=len(EXPECTED_FILES) + 1)
    names = set(entries)
    if any(not stat.S_ISREG(info.st_mode) for info in entries.values()):
        raise AggregateError("package-inventory")
    if names != EXPECTED_FILES:
        raise AggregateError("package-inventory")
    blobs = {name: _read(root / name, allow_empty=(name == "registry.jsonl"), budget=budget) for name in EXPECTED_FILES}
    checksum_rows = {}
    try:
        checksum_lines = blobs["SHA256SUMS"].decode("ascii", "strict").splitlines()
    except UnicodeError as exc:
        raise AggregateError("checksums") from exc
    for line in checksum_lines:
        parts = line.split("  ")
        if len(parts) != 2 or not HEX.fullmatch(parts[0]) or PurePosixPath(parts[1]).name != parts[1]:
            raise AggregateError("checksums")
        checksum_rows[parts[1]] = parts[0]
    if set(checksum_rows) != EXPECTED_FILES - {"SHA256SUMS"}:
        raise AggregateError("checksums")
    for name, expected in checksum_rows.items():
        verify_pin(blobs[name], expected, "checksums")
    return blobs


def _parse_checksums(data: bytes, expected_paths: set[str]) -> dict[str, str]:
    rows: dict[str, str] = {}
    try:
        lines = data.decode("ascii", "strict").splitlines()
    except UnicodeError as exc:
        raise AggregateError("authority-checksums") from exc
    for line in lines:
        parts = line.split("  ")
        if len(parts) != 2 or not HEX.fullmatch(parts[0]) or parts[1] in rows:
            raise AggregateError("authority-checksums")
        path = _safe_relative(parts[1])
        if path.as_posix() != parts[1]:
            raise AggregateError("authority-checksums")
        rows[parts[1]] = parts[0]
    if set(rows) != expected_paths:
        raise AggregateError("authority-checksums")
    return rows


def _verify_authority_exact_tree(root: Path, pins: Pins, *, budget: InputBudget) -> None:
    """Verify the complete authority package against inventory and checksums."""
    root = _strict_root(root)
    manifest = _read(root / "manifest.json", budget=budget)
    verify_pin(manifest, pins.authority_manifest_sha256, "authority-manifest-pin")
    inventory_bytes = _read(root / "inventory.json", budget=budget)
    sums_bytes = _read(root / "SHA256SUMS", budget=budget)
    inventory = _json(inventory_bytes)
    if set(inventory) != {"schema_version", "file_count", "files"} or not isinstance(inventory["files"], list):
        raise AggregateError("authority-inventory")
    declared: dict[str, tuple[int, str]] = {}
    for item in inventory["files"]:
        if not isinstance(item, dict) or set(item) != {"byte_count", "path", "sha256"}:
            raise AggregateError("authority-inventory")
        path = item["path"]
        if not isinstance(path, str) or _safe_relative(path).as_posix() != path:
            raise AggregateError("authority-inventory")
        size, sha = item["byte_count"], item["sha256"]
        if path in declared or not isinstance(size, int) or size < 0 or size > MAX_FILE or not isinstance(sha, str) or not HEX.fullmatch(sha):
            raise AggregateError("authority-inventory")
        declared[path] = (size, sha)
    if inventory["file_count"] != len(declared) or len(declared) > MAX_AUTHORITY_ENTRIES:
        raise AggregateError("authority-inventory")
    file_paths = set(declared) | {"inventory.json", "SHA256SUMS"}
    structural_dirs = {
        PurePosixPath(*PurePosixPath(path).parts[:index]).as_posix()
        for path in file_paths
        for index in range(1, len(PurePosixPath(path).parts))
    }
    if any(len(PurePosixPath(path).parts) > MAX_AUTHORITY_DEPTH for path in file_paths):
        raise AggregateError("authority-inventory")
    checksums = _parse_checksums(sums_bytes, set(declared) | {"inventory.json"})
    if checksums["inventory.json"] != _sha(inventory_bytes):
        raise AggregateError("authority-checksums")

    seen_files: set[str] = set()
    seen_dirs: set[str] = set()
    stack = [(root, PurePosixPath())]
    entries_seen = 0
    while stack:
        directory, relative = stack.pop()
        entries = inventory_directory(directory, max_entries=MAX_AUTHORITY_ENTRIES)
        for name, info in entries.items():
            entries_seen += 1
            if entries_seen > MAX_AUTHORITY_ENTRIES:
                raise AggregateError("authority-inventory")
            rel = (relative / name).as_posix()
            child = directory / name
            if stat.S_ISDIR(info.st_mode):
                if rel not in structural_dirs or info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) != 0o700:
                    raise AggregateError("authority-inventory")
                seen_dirs.add(rel)
                stack.append((child, relative / name))
            elif stat.S_ISREG(info.st_mode):
                if rel not in file_paths:
                    raise AggregateError("authority-inventory")
                data = _read(child, allow_empty=True, budget=budget)
                if rel in declared:
                    size, expected = declared[rel]
                    if len(data) != size or _sha(data) != expected or checksums.get(rel) != expected:
                        raise AggregateError("authority-checksums")
                elif rel == "inventory.json" and data != inventory_bytes:
                    raise AggregateError("authority-checksums")
                elif rel == "SHA256SUMS" and data != sums_bytes:
                    raise AggregateError("authority-checksums")
                seen_files.add(rel)
            else:
                raise AggregateError("authority-inventory")
    if seen_files != file_paths or seen_dirs != structural_dirs:
        raise AggregateError("authority-inventory")


def _authority_inputs(root: Path, pins: Pins, *, budget: InputBudget | None = None, expected_bindings: int = 1205) -> tuple[dict, dict[str, list[dict]], dict[str, str]]:
    root = _strict_root(root)
    manifest_bytes = _read(root / "manifest.json", budget=budget)
    verify_pin(manifest_bytes, pins.authority_manifest_sha256, "authority-manifest-pin")
    package_manifest = _json(manifest_bytes)
    if package_manifest.get("assignment_sha256") != pins.assignment_sha256:
        raise AggregateError("assignment-pin")
    source_root = root / "source-review"
    if source_root.resolve(strict=True) != source_root or stat.S_IMODE(source_root.stat().st_mode) != 0o700:
        raise AggregateError("unsafe-root")
    source_entries = inventory_directory(source_root, max_entries=12)
    names = set(source_entries)
    expected_names = {"manifest.json"} | {f"shard-{x}.jsonl" for x in EXPECTED_SHARDS}
    if names != expected_names:
        raise AggregateError("authority-inventory")
    review_manifest = _json(_read(source_root / "manifest.json", budget=budget))
    if review_manifest.get("binding_count") != expected_bindings or review_manifest.get("shard_count") != 10:
        raise AggregateError("authority-manifest")
    shards, shard_hashes, ordered = {}, {}, []
    total = 0
    declared = review_manifest.get("shards")
    if not isinstance(declared, list) or len(declared) != 10:
        raise AggregateError("authority-manifest")
    for shard_id, descriptor in zip(EXPECTED_SHARDS, declared, strict=True):
        expected_path = f"source-review/shard-{shard_id}.jsonl"
        if descriptor != {"count": ((int(shard_id) + 1) * expected_bindings + 9) // 10 - (int(shard_id) * expected_bindings + 9) // 10, "path": expected_path}:
            raise AggregateError("authority-manifest")
        data = _read(root / expected_path, budget=budget)
        rows = _jsonl(data)
        if len(rows) != descriptor["count"]:
            raise AggregateError("authority-count")
        ids = []
        for row in rows:
            if set(row) != {"binding_id", "binding_sha256", "blocked_occurrence_count", "body_integrity_review", "check_time_review", "company_id", "duplicate_occurrence_count", "entity_review", "flag_occurrence_counts", "flags", "private_origins", "projected_url", "review_status", "rights_review", "schema_version", "source_kind_review", "source_url", "source_url_sha256"}:
                raise AggregateError("authority-schema")
            try:
                validate_authority_binding_id(row["binding_id"], row["company_id"], row["source_url"])
            except (TypeError, UnicodeError, ValueError) as exc:
                raise AggregateError("authority-binding-id") from exc
            if row["binding_sha256"] != expected_authority_binding_digest(row["company_id"], row["source_url"]):
                raise AggregateError("authority-row-digest")
            ids.append(row["binding_id"])
        if len(ids) != len(set(ids)):
            raise AggregateError("authority-duplicate")
        shards[shard_id] = rows; shard_hashes[shard_id] = _sha(data); ordered.extend(ids); total += len(rows)
    if total != expected_bindings or len(set(ordered)) != expected_bindings or _sha("\n".join(ordered).encode() + b"\n") != review_manifest["ordered_binding_ids_sha256"]:
        raise AggregateError("authority-union")
    return package_manifest, shards, shard_hashes


def _decision_binding_digest(row: dict) -> object:
    for key in ("input_binding_sha256", "binding_sha256", "input_digest"):
        if key in row:
            return row[key]
    return None


def validate_exact_union(assignments: dict[str, dict[str, str]], decisions: dict[str, list[dict]], *, expected_bindings: int = 1205) -> None:
    if set(assignments) != set(EXPECTED_SHARDS) or set(decisions) != set(EXPECTED_SHARDS):
        raise AggregateError("shard-set")
    seen = set()
    for shard_id in EXPECTED_SHARDS:
        expected = assignments[shard_id]
        rows = decisions[shard_id]
        ids = []
        for row in rows:
            if not isinstance(row, dict) or not isinstance(row.get("binding_id"), str):
                raise AggregateError("decision-schema")
            binding_id = row["binding_id"]
            if binding_id not in expected or _decision_binding_digest(row) != expected[binding_id]:
                raise AggregateError("decision-binding")
            ids.append(binding_id)
        if len(ids) != len(expected) or set(ids) != set(expected) or len(ids) != len(set(ids)):
            raise AggregateError("decision-union")
        if seen.intersection(ids):
            raise AggregateError("cross-shard-duplicate")
        seen.update(ids)
    if len(seen) != expected_bindings:
        raise AggregateError("decision-union")


def _field(row: dict, *names):
    for name in names:
        if name in row:
            return row[name]
    return None


def _normalized(row: dict) -> dict:
    decision = row.get("decision")
    if decision == "accept_registry": decision = "registry_row"
    reason = row.get("reason_codes", row.get("reason_code", []))
    if isinstance(reason, str): reason = [reason]
    return {
        "decision": decision,
        "reachability": _field(row, "http_reachability", "live_https_status_class"),
        "kind": _field(row, "source_kind", "source_kind_decision", "source_kind_review"),
        "scope": _field(row, "entity_scope", "entity_scope_decision", "entity_review"),
        "rights": _field(row, "rights_status", "rights_decision", "rights_review", "reuse_scope"),
        "checked_at": _field(row, "checked_at"),
        "final": _field(row, "observed_final_url_sha256", "observed_final_url_digest"),
        "content": _field(row, "observed_content_sha256", "observed_content_digest", "live_body_sha256"),
        "reason_codes": reason if isinstance(reason, list) else [],
    }


def analyze_consistency(shards: list[tuple[str, list[dict], list[dict]]]) -> dict:
    variants: defaultdict[tuple, set[str]] = defaultdict(set)
    findings: list[dict] = []
    by_shard = {}
    evidence_outcomes: defaultdict[tuple, defaultdict[str, set[str]]] = defaultdict(lambda: defaultdict(set))
    evidence_counts: defaultdict[tuple, Counter] = defaultdict(Counter)
    reason_bindings: defaultdict[str, set[str]] = defaultdict(set)
    rework_bindings: set[str] = set()
    rework_count = 0
    public_access_only_detected = False

    def add_finding(code: str, bindings: set[str], **extra) -> None:
        ordered = sorted(bindings, key=lambda value: value.encode("utf-8"))
        finding = {
            "severity": "Important",
            "code": code,
            "affected_binding_count": len(ordered),
            "affected_binding_ids_sha256": _sha(b"".join((value + "\n").encode("utf-8") for value in ordered)),
            **extra,
        }
        findings.append(finding)
        reason_bindings[code].update(ordered)

    shard_rows: dict[str, list[dict]] = {}
    for shard_id, decisions, registry in shards:
        shard_rows[shard_id] = decisions
        counters = {key: Counter() for key in ("decision", "reachability", "reason", "kind", "scope", "rights")}
        for row in decisions:
            binding_id = row.get("binding_id") if isinstance(row.get("binding_id"), str) else None
            if row.get("schema_version") == "operator-benefit-source-review-decision-v2":
                signature = ("operator-benefit-source-review-decision-v2", tuple(sorted(row)))
            else:
                signature = tuple(sorted((key, type(value).__name__) for key, value in row.items()))
            if binding_id is not None:
                variants[signature].add(binding_id)
            n = _normalized(row)
            safe_values = {
                "decision": DECISION_MAP.get(n["decision"], "invalid"),
                "reachability": n["reachability"] if n["reachability"] in STATUS_ENUM else "invalid",
                "kind": KIND_MAP.get(n["kind"], "invalid"),
                "scope": SCOPE_MAP.get(n["scope"], "invalid"),
                "rights": RIGHTS_MAP.get(n["rights"], "invalid"),
            }
            for key, value in safe_values.items():
                counters[key][value] += 1
            for reason in n["reason_codes"]:
                counters["reason"][reason if isinstance(reason, str) and reason in REVIEW_REASON_ENUM else "invalid_reason_code"] += 1
            evidence_class = (safe_values["reachability"], safe_values["kind"], safe_values["scope"], safe_values["rights"], bool(n["content"]))
            evidence_counts[evidence_class][safe_values["decision"]] += 1
            if binding_id is not None:
                evidence_outcomes[evidence_class][safe_values["decision"]].add(binding_id)
            required = (n["checked_at"], n["final"], n["content"])
            missing_live = n["decision"] == "registry_row" and any(value is None for value in required)
            missing_authority = not all(key in row for key in ("retained_span_entailment", "entity_evidence_result", "rights_basis", "source_kind_basis"))
            if (missing_live or missing_authority) and binding_id is not None:
                rework_bindings.add(binding_id)
            if missing_live or missing_authority:
                rework_count += 1
            reasons = set(map(str, n["reason_codes"]))
            public_access_only = (
                n["decision"] == "registry_row"
                and n["kind"] == "third_party_public"
                and n["rights"] in {"paraphrase_allowed", "quote_allowed"}
                and "public_access_paraphrase_only" in reasons
            )
            if public_access_only and binding_id is not None:
                reason_bindings["important_public_access_only_rights"].add(binding_id)
            public_access_only_detected = public_access_only_detected or public_access_only
        by_shard[shard_id] = {
            key: dict(sorted(value.items())) for key, value in counters.items()
        } | {"registry_rows": len(registry)}

    if public_access_only_detected:
        add_finding(
            "important_public_access_only_rights",
            reason_bindings.pop("important_public_access_only_rights", set()),
        )

    rates = []
    for shard_id, values in by_shard.items():
        decision_total = sum(values["decision"].values())
        accepted = values["decision"].get("registry_row", 0)
        reachable = values["reachability"].get("reachable_2xx", 0)
        if decision_total and reachable:
            rates.append((shard_id, accepted / decision_total))
    if rates and min(rate for _, rate in rates) == 0 and max(rate for _, rate in rates) >= 0.20:
        affected = {
            row["binding_id"] for shard_id, _ in rates for row in shard_rows[shard_id]
            if isinstance(row.get("binding_id"), str)
        }
        add_finding("important_blanket_acceptance_divergence", affected, shard_count=len(rates))

    for evidence_class, counts in sorted(evidence_counts.items(), key=lambda item: repr(item[0])):
        outcomes = evidence_outcomes[evidence_class]
        if counts.get("registry_row") and counts.get("reject"):
            affected = set().union(*outcomes.values())
            add_finding(
                "important_comparable_evidence_policy_divergence",
                affected,
                class_digest=_sha(canonical_json_bytes(evidence_class)),
            )
    if len(variants) > 1:
        add_finding(
            "important_heterogeneous_decision_schemas",
            set().union(*variants.values()) if variants else set(),
            variant_count=len(variants),
        )
    findings = sorted(
        {canonical_json_bytes(finding): finding for finding in findings}.values(),
        key=canonical_json_bytes,
    )
    return {
        "schema_variant_count": len(variants),
        "rework_row_count": rework_count,
        "by_shard": by_shard,
        "findings": findings,
        "publication_blocked": bool(findings or rework_count),
        "_reasons_by_binding": {
            binding_id: sorted(code for code, bindings in reason_bindings.items() if binding_id in bindings)
            for binding_id in sorted(set().union(*reason_bindings.values()) if reason_bindings else set())
        },
    }


def evaluate_registry_rows(decisions: list[dict], registry: list[dict], authority: dict[str, dict]) -> dict:
    """Run the production Task3 validator and bind its derived IDs to authority IDs."""
    accepted = {
        row.get("binding_id") for row in decisions
        if _normalized(row)["decision"] == "registry_row" and isinstance(row.get("binding_id"), str)
    }
    by_tuple: dict[tuple[str, str], str] = {}
    for binding_id, base in authority.items():
        key = (base.get("company_id"), base.get("source_url"))
        if not all(isinstance(value, str) for value in key) or key in by_tuple:
            raise AggregateError("authority-binding-index")
        by_tuple[key] = binding_id

    reasons: defaultdict[str, set[str]] = defaultdict(set)
    resolved_ids: list[str] = []
    mechanically_valid = candidate_eligible = discovery_only = 0
    candidate_binding_ids: set[str] = set()
    candidate_rows: list[dict] = []
    for index, row in enumerate(registry):
        fallback = row.get("binding_id") if isinstance(row, dict) else None
        binding_id = fallback if fallback in authority else None
        if isinstance(row, dict) and isinstance(row.get("company_id"), str) and isinstance(row.get("url"), str):
            tuple_binding = by_tuple.get((row["company_id"], row["url"]))
            if binding_id is not None and tuple_binding != binding_id:
                reasons[binding_id].add("registry_authority_binding_mismatch")
            binding_id = tuple_binding or binding_id
        reason_target = binding_id or (fallback if isinstance(fallback, str) else f"unresolved-registry-row-{index:04d}")
        if binding_id is not None:
            resolved_ids.append(binding_id)
        else:
            reasons[reason_target].add("registry_authority_binding_unresolved")

        schema_valid = False
        try:
            validate_source_record(row)
            schema_valid = True
        except SchemaError as exc:
            reasons[reason_target].add("registry_task3_" + exc.code.replace("-", "_"))
        if not schema_valid:
            continue

        row_valid = True
        if row["source_binding_id"] != expected_source_binding_id(row["company_id"], row["url"]):
            reasons[reason_target].add("registry_source_binding_id_formula")
            row_valid = False
        if binding_id is None:
            row_valid = False
        else:
            base = authority[binding_id]
            if row["company_id"] != base["company_id"] or row["url"] != base["source_url"]:
                reasons[binding_id].add("registry_authority_binding_mismatch")
                row_valid = False
            maximum = derive_authority_maximum(base)
            if maximum.decision != "registry_row" or (
                row["source_kind"], row["ownership_scope"], row["rights_status"]
            ) != (maximum.source_kind, maximum.entity_scope, maximum.rights_status):
                reasons[binding_id].add("registry_authority_input_incomplete")
                row_valid = False
        if row_valid:
            mechanically_valid += 1
            eligibility = classify_source_eligibility(row, row["company_id"], row["url"])
            if eligibility is not None:
                candidate_eligible += 1
                candidate_rows.append(row)
                if binding_id is None:
                    raise AggregateError("registry-authority-binding-unresolved")
                candidate_binding_ids.add(binding_id)
            elif row["rights_status"] == "discovery_only":
                discovery_only += 1
            else:
                reasons[binding_id].add("registry_policy_non_candidate")

    registry_set = set(resolved_ids)
    for binding_id in accepted - registry_set:
        reasons[binding_id].add("accepted_decision_missing_registry_row")
    for binding_id in registry_set - accepted:
        reasons[binding_id].add("registry_row_without_accepted_decision")
    duplicates = {binding_id for binding_id, count in Counter(resolved_ids).items() if count > 1}
    for binding_id in duplicates:
        reasons[binding_id].add("duplicate_registry_binding")
    exact_parity = accepted == registry_set and len(resolved_ids) == len(registry) == len(registry_set)
    reason_counts = Counter(reason for values in reasons.values() for reason in values)
    return {
        "mechanically_valid_count": mechanically_valid,
        "candidate_eligible_count": candidate_eligible,
        "discovery_only_count": discovery_only,
        "invalid_count": len(registry) - mechanically_valid,
        "exact_parity": exact_parity,
        "reason_counts": dict(sorted(reason_counts.items())),
        "reasons_by_binding": {key: sorted(values) for key, values in sorted(reasons.items())},
        "candidate_rows": sorted(candidate_rows, key=lambda row: row["source_binding_id"].encode("ascii")),
        "candidate_binding_ids": candidate_binding_ids,
    }


def validate_registry_set(decisions: list[dict], registry: list[dict], authority: dict[str, dict]) -> None:
    result = evaluate_registry_rows(decisions, registry, authority)
    if not result["exact_parity"]:
        raise AggregateError("registry-set")
    if result["invalid_count"] or result["discovery_only_count"]:
        raise AggregateError("registry-task3-schema")


def assert_emitted_privacy(value: object, *, allow_registry_urls: bool = False) -> None:
    forbidden_keys = {
        "body", "raw_body", "statement", "text", "quote", "company_name", "path",
        "private_path", "credential", "password", "token", "cookie", "authorization",
    }
    if not allow_registry_urls:
        forbidden_keys.update({"url", "source_url", "final_url"})

    def walk(item):
        if isinstance(item, dict):
            if forbidden_keys.intersection(map(str.lower, item)):
                raise AggregateError("privacy")
            for value in item.values():
                walk(value)
        elif isinstance(item, list):
            for value in item:
                walk(value)
        elif isinstance(item, str):
            encoded = item.encode("utf-8", "strict")
            lowered = item.lower()
            unsafe = (
                len(item) > 512 or len(encoded) > 1024
                or item.startswith(("/", "file:", "http://", "https://"))
                or "/home/" in item or "begin private key" in lowered
                or re.search(r"(?:password|credential|authorization|cookie|token)\s*[:=]", lowered)
            )
            if unsafe and not (allow_registry_urls and item.startswith("https://")):
                raise AggregateError("privacy")
    walk(value)


def assert_private_metadata_only(value: object) -> None:
    assert_emitted_privacy(value, allow_registry_urls=False)


DECISION_MAP = {"registry_row": "registry_row", "accept_registry": "registry_row", "reject": "reject"}
STATUS_ENUM = frozenset({
    "reachable_2xx", "non_2xx", "not_checked", "oversized", "reachable_non_2xx", "network_error", "network_failure", "timeout",
    "tls_error", "unsafe_transport", "unsafe_redirect", "unsafe", "redirect_cross_host",
    "http_4xx", "http_5xx", "http_unavailable", "body_too_large", "response_too_large",
})
KIND_MAP = {
    "company_owned": "company_owned", "company_published": "company_owned",
    "public_agency": "public_agency", "public_agency_published": "public_agency",
    "third_party_public": "third_party_public", "unresolved": "unresolved", "unproven": "unresolved",
}
SCOPE_MAP = {
    "exact_entity": "exact_entity", "exact": "exact_entity",
    "public_agency_exact_record": "public_agency_exact_record", "third_party": "third_party",
    "unresolved": "unresolved", "unproven": "unresolved",
}
RIGHTS_MAP = {
    "paraphrase_allowed": "paraphrase_allowed", "paraphrase_only": "paraphrase_allowed",
    "quote_allowed": "quote_allowed", "discovery_only": "discovery_only",
    "prohibited": "prohibited", "not_authorized": "prohibited", "unreviewed": "unreviewed",
}
BASIS_ENUMS = {
    "retained_span_entailment": frozenset({"entailed", "not_entailed", "not_reviewed", "unavailable", "exact_match", "no_match", "not_checked"}),
    "entity_evidence_result": frozenset({"exact_entity", "public_agency_exact_record", "group_only", "third_party", "mismatch", "unresolved"}),
    "rights_basis": frozenset({"explicit_paraphrase_permission", "explicit_quote_permission", "discovery_only", "prohibited", "unreviewed", "official_factual_paraphrase_policy", "explicit_permissive_reuse", "public_access_only", "explicit_prohibition", "unavailable"}),
    "source_kind_basis": frozenset({"company_published", "public_agency_published", "third_party_published", "unresolved", "company_owned_page", "public_agency_record", "third_party_page"}),
}
REVIEW_REASON_ENUM = frozenset({
    "exact_company_published_source", "unsafe_transport", "live_body_did_not_entail_retained_evidence",
    "inaccessible_live_https", "binding_source_missing", "exact_public_agency_filing_source",
    "blocked_required_fields", "entity_binding_conflict", "exact_public_agency_record",
    "third_party_reuse_not_explicit", "exact_entity_not_proven", "entity_not_proven_in_observed_content",
    "public_source_classified_conservatively", "network_error", "unsafe_redirect", "reachable_non_2xx",
    "entity_binding_unresolved", "reuse_rights_unproven", "source_kind_unproven", "live_source_not_observed",
    "entity_binding_non_proven", "entity_authority_unproven", "entity_scope_unproven", "http_unavailable",
    "exact_public_record_verified", "public_access_paraphrase_only", "response_too_large",
    "non_substantive_response", "network_failure", "synthetic_fixture",
    "official_exact_factual_paraphrase", "official_explicit_quote_permission",
    "third_party_explicit_permissive_reuse", "third_party_discovery_only",
    "source_not_reachable", "retained_span_no_match", "entity_not_exact",
    "source_kind_unresolved", "reuse_explicitly_prohibited", "reuse_basis_unavailable",
    "public_access_only", "review_not_checked",
})


def _mapped_enum(value: object, mapping: dict[str, str], reason: str, reasons: set[str]) -> str | None:
    if not isinstance(value, str) or value not in mapping:
        reasons.add(reason)
        return None
    return mapping[value]


def _canonical_decision(shard_id: str, reviewer: str, row: dict, extra_reasons=(), *, protocol_path: str = "legacy_v1") -> dict:
    n = _normalized(row)
    reasons = {reason for reason in extra_reasons if isinstance(reason, str) and re.fullmatch(r"[a-z0-9_]+", reason)}
    checked_at = n["checked_at"] if isinstance(n["checked_at"], str) and RFC3339.fullmatch(n["checked_at"]) else None
    if n["checked_at"] is None: reasons.add("missing_checked_at")
    elif checked_at is None: reasons.add("invalid_checked_at")
    disposition = _mapped_enum(n["decision"], DECISION_MAP, "invalid_decision_disposition", reasons)
    require_live_digests = disposition == "registry_row"
    for name, value in (("final_url_sha256", n["final"]), ("content_sha256", n["content"])):
        if value is None:
            if require_live_digests: reasons.add(f"missing_{name}")
        elif not isinstance(value, str) or not HEX.fullmatch(value): reasons.add(f"invalid_{name}")
    status = n["reachability"] if isinstance(n["reachability"], str) and n["reachability"] in STATUS_ENUM else None
    if status is None: reasons.add("invalid_status_category")
    if disposition == "registry_row":
        kind = _mapped_enum(n["kind"], KIND_MAP, "invalid_kind", reasons)
        scope = _mapped_enum(n["scope"], SCOPE_MAP, "invalid_scope", reasons)
        rights = _mapped_enum(n["rights"], RIGHTS_MAP, "invalid_rights", reasons)
    else:
        kind = scope = rights = None
        if any(value is not None for value in (n["kind"], n["scope"], n["rights"])):
            reasons.add("invalid_reject_registry_fields")
    bases = {}
    for name, allowed in BASIS_ENUMS.items():
        value = row.get(name)
        if value is None: reasons.add(f"missing_{name}")
        elif not isinstance(value, str) or value not in allowed: reasons.add(f"invalid_{name}")
        else: bases[name] = value
    raw_reasons = n["reason_codes"]
    if any(not isinstance(value, str) or value not in REVIEW_REASON_ENUM for value in raw_reasons):
        reasons.add("invalid_reason_code")
    canonical = {
        "schema_version": CANONICAL_DECISION_SCHEMA,
        "protocol_path": protocol_path,
        "shard_id": shard_id,
        "reviewer_id": reviewer,
        "binding_id": row["binding_id"],
        "input_binding_sha256": _decision_binding_digest(row),
        "original_decision_sha256": _sha(canonical_json_bytes(row)),
        "schema_variant_sha256": _sha(canonical_json_bytes(sorted((key, type(value).__name__) for key, value in row.items()))),
        "disposition": disposition,
        "status_category": status,
        "checked_at": checked_at,
        "final_url_sha256": n["final"] if isinstance(n["final"], str) and HEX.fullmatch(n["final"]) else None,
        "content_sha256": n["content"] if isinstance(n["content"], str) and HEX.fullmatch(n["content"]) else None,
        "source_kind": kind,
        "entity_scope": scope,
        "rights_status": rights,
        "retained_span_entailment": bases.get("retained_span_entailment"),
        "entity_evidence_result": bases.get("entity_evidence_result"),
        "rights_basis": bases.get("rights_basis"),
        "source_kind_basis": bases.get("source_kind_basis"),
        "registry_row": False,
        "review_status": "rework" if reasons else "mechanically_reviewable",
        "rework_reasons": sorted(reasons),
    }
    assert_emitted_privacy(canonical, allow_registry_urls=False)
    return canonical


def _verify_canonical_registry_parity(canonical: list[dict], candidate_binding_ids: set[str]) -> None:
    actual = {row.get("binding_id") for row in canonical if row.get("registry_row") is True}
    if actual != candidate_binding_ids or any(
        not isinstance(row.get("registry_row"), bool)
        or (row.get("registry_row") is True and row.get("review_status") != "mechanically_reviewable")
        for row in canonical
    ):
        raise AggregateError("canonical-registry-parity")


def _write_file(path: Path, data: bytes) -> None:
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0), 0o600)
    try:
        view = memoryview(data)
        while view:
            written = os.write(fd, view)
            if written <= 0:
                raise AggregateError("write")
            view = view[written:]
        os.fsync(fd)
    finally:
        os.close(fd)
    if _read(path, allow_empty=True) != data:
        raise AggregateError("readback")


def _safe_relative(name: str) -> PurePosixPath:
    path = PurePosixPath(name)
    if not name or path.is_absolute() or ".." in path.parts or "." in path.parts or len(path.parts) > 8:
        raise AggregateError("output-path")
    return path


def _fsync_directory(path: Path) -> None:
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | getattr(os, "O_NOFOLLOW", 0))
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def _fsync_tree(root: Path) -> None:
    directories = [root]
    for current, child_dirs, _ in os.walk(root, topdown=True, followlinks=False):
        current_path = Path(current)
        for name in child_dirs:
            child = current_path / name
            info = child.stat(follow_symlinks=False)
            if not stat.S_ISDIR(info.st_mode) or stat.S_IMODE(info.st_mode) != 0o700:
                raise AggregateError("output-mode")
            directories.append(child)
    for directory in sorted(directories, key=lambda value: len(value.parts), reverse=True):
        _fsync_directory(directory)


def _remove_tree(root: Path) -> None:
    info = root.stat(follow_symlinks=False)
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid():
        raise AggregateError("cleanup")
    entries = inventory_directory(root, max_entries=MAX_DIRECTORY_ENTRIES)
    for name, expected in entries.items():
        child = root / name
        current = child.stat(follow_symlinks=False)
        if (current.st_dev, current.st_ino, current.st_mode) != (expected.st_dev, expected.st_ino, expected.st_mode):
            raise AggregateError("cleanup")
        if stat.S_ISDIR(current.st_mode):
            _remove_tree(child)
        elif stat.S_ISREG(current.st_mode) and current.st_nlink == 1 and current.st_uid == os.getuid():
            child.unlink()
        else:
            raise AggregateError("cleanup")
    root.rmdir()


def _owned_stat(info: os.stat_result) -> tuple[int, int, int, int, int, int]:
    return (info.st_dev, info.st_ino, info.st_mode, info.st_uid, info.st_nlink, info.st_size)


def _record_stage_entry(custody: StageCustody, relative: str) -> None:
    info = os.stat(relative, dir_fd=custody.fd, follow_symlinks=False)
    custody.entries[relative] = _owned_stat(info)


def _cleanup_owned_stage(custody: StageCustody) -> None:
    """Delete only the unchanged descriptor-bound stage inventory."""
    try:
        root_now = custody.path.stat(follow_symlinks=False)
    except OSError as exc:
        raise AggregateError("cleanup") from exc
    if (root_now.st_dev, root_now.st_ino) != custody.identity:
        raise AggregateError("cleanup")
    descriptor_root = os.fstat(custody.fd)
    if (descriptor_root.st_dev, descriptor_root.st_ino) != custody.identity:
        raise AggregateError("cleanup")

    def remove_directory(fd: int, prefix: str) -> None:
        try:
            names = []
            with os.scandir(fd) as iterator:
                for count, entry in enumerate(iterator, 1):
                    if count > MAX_DIRECTORY_ENTRIES:
                        raise AggregateError("cleanup")
                    names.append(entry.name)
            expected_names = {
                path[len(prefix):].split("/", 1)[0]
                for path in custody.entries
                if path.startswith(prefix) and path[len(prefix):]
            }
            if set(names) != expected_names:
                raise AggregateError("cleanup")
            for name in sorted(names):
                relative = prefix + name
                current = os.stat(name, dir_fd=fd, follow_symlinks=False)
                if _owned_stat(current) != custody.entries.get(relative):
                    raise AggregateError("cleanup")
                if stat.S_ISDIR(current.st_mode):
                    child_fd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | getattr(os, "O_NOFOLLOW", 0), dir_fd=fd)
                    try:
                        remove_directory(child_fd, relative + "/")
                    finally:
                        os.close(child_fd)
                    os.rmdir(name, dir_fd=fd)
                elif stat.S_ISREG(current.st_mode) and current.st_uid == os.getuid() and current.st_nlink == 1:
                    os.unlink(name, dir_fd=fd)
                else:
                    raise AggregateError("cleanup")
        except AggregateError:
            raise
        except OSError as exc:
            raise AggregateError("cleanup") from exc

    remove_directory(custody.fd, "")
    parent_fd = os.open(custody.path.parent, os.O_RDONLY | os.O_DIRECTORY | getattr(os, "O_NOFOLLOW", 0))
    try:
        final = os.stat(custody.path.name, dir_fd=parent_fd, follow_symlinks=False)
        if (final.st_dev, final.st_ino) != custody.identity:
            raise AggregateError("cleanup")
        os.rmdir(custody.path.name, dir_fd=parent_fd)
        os.fsync(parent_fd)
    finally:
        os.close(parent_fd)


def _rename_noreplace(source: Path, target: Path) -> None:
    libc = ctypes.CDLL(None, use_errno=True)
    result = libc.renameat2(AT_FDCWD, os.fsencode(source), AT_FDCWD, os.fsencode(target), RENAME_NOREPLACE)
    if result != 0:
        raise AggregateError("output-exists" if ctypes.get_errno() == 17 else "publish")


def _expected_output(files: dict[str, bytes]) -> dict[str, bytes]:
    if "SHA256SUMS" in files:
        raise AggregateError("output-inventory")
    output: dict[str, bytes] = {}
    total = 0
    for name, data in files.items():
        path = _safe_relative(name)
        canonical_name = path.as_posix()
        if canonical_name in output or not isinstance(data, bytes) or len(data) > MAX_FILE:
            raise AggregateError("output-inventory")
        total += len(data)
        if total > MAX_TOTAL:
            raise AggregateError("total-bounds")
        output[canonical_name] = data
    sums = b"".join(f"{_sha(output[name])}  {name}\n".encode("ascii") for name in sorted(output))
    structural = {
        PurePosixPath(*PurePosixPath(name).parts[:index]).as_posix()
        for name in output
        for index in range(1, len(PurePosixPath(name).parts))
    }
    if len(output) + len(structural) + 1 > MAX_DIRECTORY_ENTRIES:
        raise AggregateError("entry-bounds")
    if total + len(sums) > MAX_TOTAL:
        raise AggregateError("total-bounds")
    output["SHA256SUMS"] = sums
    return output


def _readback_output(root: Path, expected: dict[str, bytes]) -> None:
    root_info = root.stat(follow_symlinks=False)
    if not stat.S_ISDIR(root_info.st_mode) or stat.S_IMODE(root_info.st_mode) != 0o700 or root_info.st_uid != os.getuid():
        raise AggregateError("readback")
    seen: set[str] = set()
    stack = [(root, PurePosixPath())]
    entry_count = 0
    while stack:
        directory, relative = stack.pop()
        entries = inventory_directory(directory, max_entries=MAX_DIRECTORY_ENTRIES)
        for name, info in entries.items():
            entry_count += 1
            if entry_count > MAX_DIRECTORY_ENTRIES:
                raise AggregateError("entry-bounds")
            child = directory / name
            rel = relative / name
            if stat.S_ISDIR(info.st_mode):
                if stat.S_IMODE(info.st_mode) != 0o700 or info.st_uid != os.getuid():
                    raise AggregateError("readback")
                stack.append((child, rel))
            elif stat.S_ISREG(info.st_mode):
                key = rel.as_posix()
                if key not in expected or stat.S_IMODE(info.st_mode) != 0o600:
                    raise AggregateError("readback")
                if _read(child, allow_empty=True) != expected[key]:
                    raise AggregateError("readback")
                seen.add(key)
            else:
                raise AggregateError("readback")
    if seen != set(expected):
        raise AggregateError("readback")


def _durable_rollback(output: Path, *, inject_failure: str | None = None) -> None:
    rollback = output.parent / f".{output.name}.rollback-{uuid.uuid4().hex}"
    try:
        _rename_noreplace(output, rollback)
        if inject_failure == "rollback_parent_fsync":
            raise OSError("injected rollback parent fsync")
        _fsync_directory(output.parent)
        if output.exists():
            raise OSError("target remains")
        _remove_tree(rollback)
        _fsync_directory(output.parent)
        if rollback.exists() or output.exists():
            raise OSError("rollback residue")
    except BaseException as exc:
        raise AggregateError("indeterminate") from exc


def publish_immutable_package(output: Path, files: dict[str, bytes], *, inject_failure: str | None = None, publish_barrier=None) -> None:
    output = Path(output)
    if not output.is_absolute():
        output = output.resolve(strict=False)
    parent = _strict_root(output.parent)
    if output.parent != parent or output.exists():
        raise AggregateError("output-exists" if output.exists() else "unsafe-output-parent")
    expected = _expected_output(files)
    stage = parent / f".{output.name}.stage-{uuid.uuid4().hex}"
    renamed = False
    custody = None
    try:
        stage.mkdir(mode=0o700)
        stage_fd = os.open(stage, os.O_RDONLY | os.O_DIRECTORY | getattr(os, "O_NOFOLLOW", 0))
        stage_info = os.fstat(stage_fd)
        custody = StageCustody(stage, stage_fd, (stage_info.st_dev, stage_info.st_ino), {})
        directories = {PurePosixPath()}
        for name in expected:
            path = _safe_relative(name)
            for index in range(1, len(path.parts)):
                directories.add(PurePosixPath(*path.parts[:index]))
        for directory in sorted(directories - {PurePosixPath()}, key=lambda value: (len(value.parts), value.as_posix())):
            (stage / directory).mkdir(mode=0o700)
            _record_stage_entry(custody, directory.as_posix())
        for name, data in expected.items():
            _write_file(stage / name, data)
            _record_stage_entry(custody, name)
        for directory in sorted(directories - {PurePosixPath()}, key=lambda value: (len(value.parts), value.as_posix()), reverse=True):
            _record_stage_entry(custody, directory.as_posix())
        _fsync_tree(stage)
        if inject_failure == "before_publish":
            raise AggregateError("injected")
        if inject_failure == "foreign_stage_replacement":
            owned_residue = parent / f".{output.name}.owned-{uuid.uuid4().hex}"
            stage.rename(owned_residue)
            stage.mkdir(mode=0o700)
            _write_file(stage / "foreign", b"foreign")
            raise AggregateError("injected")
        if publish_barrier is not None:
            publish_barrier.wait(timeout=10)
        _rename_noreplace(stage, output)
        renamed = True
        if inject_failure in {"after_rename", "rollback_parent_fsync"}:
            raise AggregateError("injected")
        if inject_failure == "keyboard_after_rename":
            raise KeyboardInterrupt()
        if inject_failure == "parent_fsync":
            raise OSError("injected parent fsync")
        _fsync_directory(parent)
        if inject_failure == "readback":
            raise AggregateError("readback")
        _readback_output(output, expected)
        _fsync_tree(output)
        _fsync_directory(parent)
    except BaseException as original:
        if renamed:
            _durable_rollback(output, inject_failure=inject_failure)
        else:
            try:
                winner_before = None
                if isinstance(original, AggregateError) and original.code == "output-exists" and output.exists():
                    winner_before = output.stat(follow_symlinks=False)
                    if not stat.S_ISDIR(winner_before.st_mode) or winner_before.st_uid != os.getuid():
                        raise AggregateError("indeterminate")
                if custody is not None:
                    _cleanup_owned_stage(custody)
                _fsync_directory(parent)
                if winner_before is not None:
                    winner_after = output.stat(follow_symlinks=False)
                    fields = ("st_dev", "st_ino", "st_mode", "st_uid", "st_ctime_ns")
                    if any(getattr(winner_before, field) != getattr(winner_after, field) for field in fields):
                        raise AggregateError("indeterminate")
            except BaseException as cleanup_error:
                raise AggregateError("indeterminate") from cleanup_error
        if isinstance(original, (AggregateError, KeyboardInterrupt, SystemExit)):
            raise original
        raise AggregateError("publish") from original
    finally:
        if custody is not None:
            os.close(custody.fd)


def _recompute_source_reviews(authority_root, reviewer_roots, pins: Pins, *, expected_bindings: int = 1205):
    if authority_root is None or len(reviewer_roots) != 10 or len(pins.reviewer_manifest_sha256s) != 10:
        raise AggregateError("input-count")
    budget = InputBudget(MAX_TOTAL)
    _verify_authority_exact_tree(Path(authority_root), pins, budget=budget)
    _, authority_shards, authority_hashes = _authority_inputs(Path(authority_root), pins, budget=budget, expected_bindings=expected_bindings)
    decisions: dict[str, list[dict]] = {}
    packages = []
    inputs = []
    registry_reasons: defaultdict[str, set[str]] = defaultdict(set)
    registry_totals = Counter()
    eligible_rows: list[dict] = []
    eligible_binding_ids: set[str] = set()
    protocol_paths: dict[str, str] = {}
    for shard_id, package_root, pin in zip(EXPECTED_SHARDS, reviewer_roots, pins.reviewer_manifest_sha256s, strict=True):
        blobs = _exact_package(Path(package_root), budget=budget)
        verify_pin(blobs["manifest.json"], pin, "reviewer-manifest-pin")
        manifest = _json(blobs["manifest.json"])
        reviewer = manifest.get("reviewer")
        if reviewer != f"independent-shard-{shard_id}":
            raise AggregateError("reviewer-identity")
        rows = _jsonl(blobs["decisions.jsonl"])
        registry = _jsonl(blobs["registry.jsonl"], allow_empty=True)
        declared_input = manifest.get("input_shard_sha256", manifest.get("input_sha256"))
        if declared_input != authority_hashes[shard_id]:
            raise AggregateError("input-shard-pin")
        is_v2 = (
            manifest.get("schema_version") == "operator-benefit-source-review-package-v2"
            or any(row.get("schema_version") == "operator-benefit-source-review-decision-v2" for row in rows)
        )
        protocol_paths[shard_id] = "canonical_v2" if is_v2 else "legacy_v1"
        authority = {row["binding_id"]: row for row in authority_shards[shard_id]}
        if is_v2:
            from . import source_review as canonical_review
            try:
                rows, registry = canonical_review.validate_review_package_blobs(
                    blobs, authority_shards[shard_id], authority_hashes[shard_id],
                    pins.authority_manifest_sha256, reviewer,
                )
            except canonical_review.ReviewError as exc:
                raise AggregateError("canonical-v2-" + exc.code) from exc
        decisions[shard_id] = rows
        packages.append((shard_id, rows, registry))
        inputs.append({
            "shard_id": shard_id,
            "protocol_path": protocol_paths[shard_id],
            "reviewer_id": reviewer,
            "manifest_sha256": pin,
            "package_sha256": _sha(b"".join(blobs[name] for name in sorted(blobs))),
        })
        registry_result = evaluate_registry_rows(rows, registry, authority)
        for key in ("mechanically_valid_count", "candidate_eligible_count", "discovery_only_count", "invalid_count"):
            registry_totals[key] += registry_result[key]
        registry_totals["exact_parity_shard_count"] += int(registry_result["exact_parity"])
        if is_v2:
            eligible_rows.extend(registry_result["candidate_rows"])
            eligible_binding_ids.update(registry_result["candidate_binding_ids"])
        for binding_id, reasons in registry_result["reasons_by_binding"].items():
            registry_reasons[binding_id].update(reasons)

    assignments = {
        shard_id: {row["binding_id"]: row["binding_sha256"] for row in rows}
        for shard_id, rows in authority_shards.items()
    }
    validate_exact_union(assignments, decisions, expected_bindings=expected_bindings)
    analysis = analyze_consistency(packages)
    consistency_reasons = analysis.pop("_reasons_by_binding")
    all_reasons: defaultdict[str, set[str]] = defaultdict(set)
    for source in (registry_reasons, consistency_reasons):
        for binding_id, reasons in source.items():
            all_reasons[binding_id].update(reasons)
    for shard_id, rows in decisions.items():
        if protocol_paths[shard_id] == "legacy_v1":
            for row in rows:
                all_reasons[row["binding_id"]].add("legacy_review_requires_v2_rework")

    canonical = []
    for shard_id in EXPECTED_SHARDS:
        for row in decisions[shard_id]:
            canonical.append(_canonical_decision(
                shard_id,
                f"independent-shard-{shard_id}",
                row,
                all_reasons[row["binding_id"]],
                protocol_path=protocol_paths[shard_id],
            ))
    rework_assignments = [
        {
            "binding_id": row["binding_id"],
            "shard_id": row["shard_id"],
            "reason_codes": row["rework_reasons"],
        }
        for row in canonical if row["review_status"] == "rework"
    ]
    status = "rework_required" if analysis["publication_blocked"] or rework_assignments else "publishable"
    candidate_registry = eligible_rows if status == "publishable" else []
    authoritative_candidate_ids = eligible_binding_ids if status == "publishable" else set()
    for row in canonical:
        row["registry_row"] = row["binding_id"] in authoritative_candidate_ids
    _verify_canonical_registry_parity(canonical, authoritative_candidate_ids)
    reason_counts = Counter(
        reason for assignment in rework_assignments for reason in assignment["reason_codes"]
    )
    summary = {
        "schema_version": SCHEMA,
        "status": status,
        "binding_count": len(canonical),
        "reviewer_accepted_registry_row_count": sum(
            _normalized(row)["decision"] == "registry_row"
            for shard_id in EXPECTED_SHARDS for row in decisions[shard_id]
        ),
        "mechanically_valid_registry_row_count": registry_totals["mechanically_valid_count"],
        "candidate_eligible_registry_row_count": registry_totals["candidate_eligible_count"],
        "discovery_only_registry_row_count": registry_totals["discovery_only_count"],
        "invalid_registry_row_count": registry_totals["invalid_count"],
        "exact_registry_parity_shard_count": registry_totals["exact_parity_shard_count"],
        "accepted_registry_row_count": len(candidate_registry),
        "rework_row_count": len(rework_assignments),
        "rework_shard_count": len({assignment["shard_id"] for assignment in rework_assignments}),
        "schema_variant_count": analysis["schema_variant_count"],
        "consistency_finding_count": len(analysis["findings"]),
        "registry_authority_publishable": status == "publishable",
        "rework_reason_counts": dict(sorted(reason_counts.items())),
    }
    manifest = {
        "schema_version": SCHEMA,
        "status": status,
        "authority_manifest_sha256": pins.authority_manifest_sha256,
        "assignment_sha256": pins.assignment_sha256,
        "reviewer_packages": inputs,
        "counts": summary,
        "candidate_registry_authoritative": status == "publishable",
        "input_bytes_read": budget.consumed,
    }
    for value in canonical + rework_assignments + [analysis, manifest, summary]:
        assert_emitted_privacy(value, allow_registry_urls=False)
    for row in candidate_registry:
        assert_emitted_privacy(row, allow_registry_urls=True)
    files = {
        "canonical-decisions.jsonl": b"".join(_json_bytes(row) for row in canonical),
        "candidate-registry.jsonl": b"".join(_json_bytes(row) for row in candidate_registry),
        "rework-assignments.jsonl": b"".join(_json_bytes(row) for row in rework_assignments),
        "review-consistency-findings.json": _json_bytes(analysis),
        "aggregate-manifest.json": _json_bytes(manifest),
        "aggregate-report.json": _json_bytes(summary),
    }
    return files, summary, authority_shards, eligible_rows


def aggregate_source_reviews(authority_root, reviewer_roots, output: Path, pins: Pins, *, inject_failure: str | None = None) -> dict:
    output = Path(output)
    if output.exists():
        raise AggregateError("output-exists")
    if _strict_root(output.parent) != output.parent:
        raise AggregateError("unsafe-output-parent")
    files, summary, _, _ = _recompute_source_reviews(authority_root, reviewer_roots, pins)
    publish_immutable_package(output, files, inject_failure=inject_failure)
    return summary
