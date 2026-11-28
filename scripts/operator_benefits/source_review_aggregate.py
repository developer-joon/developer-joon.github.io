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

from .schema import canonical_json_bytes, validate_source_record, SchemaError

SCHEMA = "operator-benefit-source-review-aggregate-v1"
CANONICAL_DECISION_SCHEMA = "operator-benefit-canonical-source-decision-v1"
EXPECTED_SHARDS = tuple(f"{i:02d}" for i in range(10))
EXPECTED_FILES = frozenset({"manifest.json", "decisions.jsonl", "registry.jsonl", "SHA256SUMS"})
MAX_FILE = 8 * 1024 * 1024
MAX_TOTAL = 96 * 1024 * 1024
HEX = re.compile(r"[0-9a-f]{64}\Z")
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


def _read(path: Path, *, allow_empty: bool = False) -> bytes:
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


def _exact_package(root: Path) -> dict[str, bytes]:
    root = _strict_root(root)
    names = set()
    with os.scandir(root) as entries:
        for entry in entries:
            info = entry.stat(follow_symlinks=False)
            if not stat.S_ISREG(info.st_mode):
                raise AggregateError("package-inventory")
            names.add(entry.name)
    if names != EXPECTED_FILES:
        raise AggregateError("package-inventory")
    blobs = {name: _read(root / name, allow_empty=(name == "registry.jsonl")) for name in EXPECTED_FILES}
    checksum_rows = {}
    for line in blobs["SHA256SUMS"].decode("ascii", "strict").splitlines():
        parts = line.split("  ")
        if len(parts) != 2 or not HEX.fullmatch(parts[0]) or PurePosixPath(parts[1]).name != parts[1]:
            raise AggregateError("checksums")
        checksum_rows[parts[1]] = parts[0]
    if set(checksum_rows) != EXPECTED_FILES - {"SHA256SUMS"}:
        raise AggregateError("checksums")
    for name, expected in checksum_rows.items():
        verify_pin(blobs[name], expected, "checksums")
    return blobs


def _authority_inputs(root: Path, pins: Pins) -> tuple[dict, dict[str, list[dict]], dict[str, str]]:
    root = _strict_root(root)
    manifest_bytes = _read(root / "manifest.json")
    verify_pin(manifest_bytes, pins.authority_manifest_sha256, "authority-manifest-pin")
    package_manifest = _json(manifest_bytes)
    if package_manifest.get("assignment_sha256") != pins.assignment_sha256:
        raise AggregateError("assignment-pin")
    source_root = root / "source-review"
    if source_root.resolve(strict=True) != source_root or stat.S_IMODE(source_root.stat().st_mode) != 0o700:
        raise AggregateError("unsafe-root")
    names = {e.name for e in os.scandir(source_root)}
    expected_names = {"manifest.json"} | {f"shard-{x}.jsonl" for x in EXPECTED_SHARDS}
    if names != expected_names:
        raise AggregateError("authority-inventory")
    review_manifest = _json(_read(source_root / "manifest.json"))
    if review_manifest.get("binding_count") != 1205 or review_manifest.get("shard_count") != 10:
        raise AggregateError("authority-manifest")
    shards, shard_hashes, ordered = {}, {}, []
    total = 0
    declared = review_manifest.get("shards")
    if not isinstance(declared, list) or len(declared) != 10:
        raise AggregateError("authority-manifest")
    for shard_id, descriptor in zip(EXPECTED_SHARDS, declared, strict=True):
        expected_path = f"source-review/shard-{shard_id}.jsonl"
        if descriptor != {"count": 121 if int(shard_id) % 2 == 0 else 120, "path": expected_path}:
            raise AggregateError("authority-manifest")
        data = _read(root / expected_path)
        rows = _jsonl(data)
        if len(rows) != descriptor["count"]:
            raise AggregateError("authority-count")
        ids = []
        for row in rows:
            if set(row) != {"binding_id", "binding_sha256", "blocked_occurrence_count", "body_integrity_review", "check_time_review", "company_id", "duplicate_occurrence_count", "entity_review", "flag_occurrence_counts", "flags", "private_origins", "projected_url", "review_status", "rights_review", "schema_version", "source_kind_review", "source_url", "source_url_sha256"}:
                raise AggregateError("authority-schema")
            if row["binding_sha256"] != expected_authority_binding_digest(row["company_id"], row["source_url"]):
                raise AggregateError("authority-row-digest")
            ids.append(row["binding_id"])
        if len(ids) != len(set(ids)):
            raise AggregateError("authority-duplicate")
        shards[shard_id] = rows; shard_hashes[shard_id] = _sha(data); ordered.extend(ids); total += len(rows)
    if total != 1205 or len(set(ordered)) != 1205 or _sha("\n".join(ordered).encode() + b"\n") != review_manifest["ordered_binding_ids_sha256"]:
        raise AggregateError("authority-union")
    return package_manifest, shards, shard_hashes


def _decision_binding_digest(row: dict) -> object:
    for key in ("input_binding_sha256", "binding_sha256", "input_digest"):
        if key in row:
            return row[key]
    return None


def validate_exact_union(assignments: dict[str, dict[str, str]], decisions: dict[str, list[dict]]) -> None:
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
    if len(seen) != 1205:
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
    variants, findings, by_shard = set(), [], {}
    evidence_outcomes = defaultdict(lambda: defaultdict(int))
    rework = 0
    for shard_id, decisions, registry in shards:
        counters = {key: Counter() for key in ("decision", "reachability", "reason", "kind", "scope", "rights")}
        for row in decisions:
            variants.add(tuple(sorted((k, type(v).__name__) for k, v in row.items())))
            n = _normalized(row)
            for key in ("decision", "reachability", "kind", "scope", "rights"):
                counters[key][str(n[key])] += 1
            for reason in n["reason_codes"]: counters["reason"][str(reason)] += 1
            evidence_class = (n["reachability"], n["kind"], n["scope"], n["rights"], bool(n["content"]))
            evidence_outcomes[evidence_class][str(n["decision"])] += 1
            required = (n["checked_at"], n["final"], n["content"])
            missing_live = n["decision"] == "registry_row" and any(x is None for x in required)
            missing_authority = not all(k in row for k in ("retained_span_entailment", "entity_evidence_result", "rights_basis", "source_kind_basis"))
            if missing_live or missing_authority: rework += 1
            reasons = set(map(str, n["reason_codes"]))
            if n["decision"] == "registry_row" and ("public_access_paraphrase_only" in reasons or (n["kind"] == "third_party_public" and n["rights"] == "paraphrase_allowed")):
                findings.append({"severity": "Important", "code": "important_public_access_only_rights", "shard_id": shard_id})
        by_shard[shard_id] = {key: dict(sorted(value.items())) for key, value in counters.items()} | {"registry_rows": len(registry)}
    rates = []
    for shard_id, values in by_shard.items():
        decision_total = sum(values["decision"].values())
        accepted = values["decision"].get("registry_row", 0)
        reachable = values["reachability"].get("reachable_2xx", 0)
        if decision_total and reachable:
            rates.append((shard_id, accepted / decision_total))
    if rates and min(rate for _, rate in rates) == 0 and max(rate for _, rate in rates) >= 0.20:
        findings.append({"severity": "Important", "code": "important_blanket_acceptance_divergence", "shard_count": len(rates)})
    for evidence_class, outcomes in sorted(evidence_outcomes.items(), key=lambda x: repr(x[0])):
        if outcomes.get("registry_row") and outcomes.get("reject"):
            findings.append({"severity": "Important", "code": "important_comparable_evidence_policy_divergence", "class_digest": _sha(canonical_json_bytes(evidence_class))})
    if len(variants) > 1:
        findings.append({"severity": "Important", "code": "important_heterogeneous_decision_schemas", "variant_count": len(variants)})
    findings = sorted({canonical_json_bytes(x): x for x in findings}.values(), key=lambda x: canonical_json_bytes(x))
    return {"schema_variant_count": len(variants), "rework_row_count": rework, "by_shard": by_shard, "findings": findings, "publication_blocked": any(x["severity"] == "Important" for x in findings) or rework > 0}


def validate_registry_set(decisions: list[dict], registry: list[dict], authority: dict[str, dict]) -> None:
    accepted = {_normalized(row)["decision"] == "registry_row" and row.get("binding_id") or None for row in decisions} - {None}
    registry_ids = {row.get("source_binding_id", row.get("binding_id")) for row in registry}
    if accepted != registry_ids or len(registry_ids) != len(registry):
        raise AggregateError("registry-set")
    for row in registry:
        source_id = row.get("source_binding_id", row.get("binding_id"))
        base = authority.get(source_id)
        if base is None:
            raise AggregateError("registry-binding")
        # Only the frozen Task3 schema can be authoritative; alternate schemas remain rework.
        try:
            validate_source_record(row)
        except SchemaError as exc:
            raise AggregateError("registry-task3-schema") from exc
        if row["company_id"] != base["company_id"] or row["url"] != base["source_url"]:
            raise AggregateError("registry-binding")


def assert_private_metadata_only(value: object) -> None:
    forbidden_keys = {"body", "text", "quote", "company_name", "url", "path", "source_url"}
    def walk(item):
        if isinstance(item, dict):
            if forbidden_keys.intersection(item): raise AggregateError("privacy")
            for v in item.values(): walk(v)
        elif isinstance(item, list):
            for v in item: walk(v)
        elif isinstance(item, str) and (item.startswith(("/", "file:", "http://", "https://")) or "/home/" in item):
            raise AggregateError("privacy")
    walk(value)


def _canonical_decision(shard_id: str, reviewer: str, row: dict) -> dict:
    n = _normalized(row)
    missing = [name for name, val in (("checked_at", n["checked_at"]), ("final_url_sha256", n["final"]), ("content_sha256", n["content"]), ("retained_span_entailment", row.get("retained_span_entailment")), ("entity_evidence_result", row.get("entity_evidence_result")), ("rights_basis", row.get("rights_basis")), ("source_kind_basis", row.get("source_kind_basis"))) if val is None]
    return {
        "schema_version": CANONICAL_DECISION_SCHEMA,
        "shard_id": shard_id,
        "reviewer_id": reviewer,
        "binding_id": row["binding_id"],
        "input_binding_sha256": _decision_binding_digest(row),
        "original_decision_sha256": _sha(canonical_json_bytes(row)),
        "schema_variant_sha256": _sha(canonical_json_bytes(sorted((k, type(v).__name__) for k, v in row.items()))),
        "disposition": n["decision"],
        "status_category": n["reachability"],
        "checked_at": n["checked_at"],
        "final_url_sha256": n["final"],
        "content_sha256": n["content"],
        "retained_span_entailment": row.get("retained_span_entailment"),
        "entity_evidence_result": row.get("entity_evidence_result"),
        "rights_basis": row.get("rights_basis"),
        "source_kind_basis": row.get("source_kind_basis"),
        "registry_row": False,
        "review_status": "rework" if missing else "mechanically_reviewable",
        "rework_reasons": [f"missing_{x}" for x in missing],
    }


def _write_file(path: Path, data: bytes) -> None:
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        view = memoryview(data)
        while view:
            n = os.write(fd, view); view = view[n:]
        os.fsync(fd)
    finally: os.close(fd)
    if _read(path, allow_empty=True) != data: raise AggregateError("readback")


def _remove_stage(stage: Path) -> None:
    if not stage.exists(): return
    for child in stage.iterdir():
        if child.is_dir(): _remove_stage(child)
        else: child.unlink()
    stage.rmdir()


def _rename_noreplace(source: Path, target: Path) -> None:
    libc = ctypes.CDLL(None, use_errno=True)
    result = libc.renameat2(AT_FDCWD, os.fsencode(source), AT_FDCWD, os.fsencode(target), RENAME_NOREPLACE)
    if result != 0:
        raise AggregateError("output-exists" if ctypes.get_errno() == 17 else "publish")


def aggregate_source_reviews(authority_root, reviewer_roots, output: Path, pins: Pins, *, inject_failure: str | None = None) -> dict:
    output = Path(output)
    if output.exists(): raise AggregateError("output-exists")
    if authority_root is None or len(reviewer_roots) != 10 or len(pins.reviewer_manifest_sha256s) != 10:
        raise AggregateError("input-count")
    if output.parent.resolve(strict=True) != output.parent or stat.S_IMODE(output.parent.stat().st_mode) != 0o700:
        raise AggregateError("unsafe-output-parent")
    _, authority_shards, authority_hashes = _authority_inputs(Path(authority_root), pins)
    decisions, packages, inputs = {}, [], []
    for shard_id, package_root, pin in zip(EXPECTED_SHARDS, reviewer_roots, pins.reviewer_manifest_sha256s, strict=True):
        blobs = _exact_package(Path(package_root)); verify_pin(blobs["manifest.json"], pin, "reviewer-manifest-pin")
        manifest = _json(blobs["manifest.json"]); reviewer = manifest.get("reviewer")
        if reviewer != f"independent-shard-{shard_id}": raise AggregateError("reviewer-identity")
        rows = _jsonl(blobs["decisions.jsonl"]); registry = _jsonl(blobs["registry.jsonl"], allow_empty=True)
        declared_input = manifest.get("input_shard_sha256", manifest.get("input_sha256"))
        if declared_input != authority_hashes[shard_id]: raise AggregateError("input-shard-pin")
        decisions[shard_id] = rows
        packages.append((shard_id, rows, registry))
        inputs.append({"shard_id": shard_id, "reviewer_id": reviewer, "manifest_sha256": pin, "package_sha256": _sha(b"".join(blobs[n] for n in sorted(blobs)))})
    assignments = {sid: {r["binding_id"]: r["binding_sha256"] for r in rows} for sid, rows in authority_shards.items()}
    validate_exact_union(assignments, decisions)
    analysis = analyze_consistency(packages)
    canonical = [_canonical_decision(sid, f"independent-shard-{sid}", row) for sid in EXPECTED_SHARDS for row in decisions[sid]]
    # Current shards omit mandatory evidence bases and use non-Task3 registries: no row is authoritative.
    rework_assignments = [{"binding_id": row["binding_id"], "shard_id": row["shard_id"], "reason_codes": row["rework_reasons"]} for row in canonical if row["review_status"] == "rework"]
    status = "rework_required" if analysis["publication_blocked"] or rework_assignments else "publishable"
    candidate_registry: list[dict] = []
    summary = {
        "schema_version": SCHEMA, "status": status, "binding_count": len(canonical),
        "accepted_registry_row_count": 0, "rework_row_count": len(rework_assignments),
        "rework_shard_count": len({x["shard_id"] for x in rework_assignments}),
        "schema_variant_count": analysis["schema_variant_count"],
        "consistency_finding_count": len(analysis["findings"]), "registry_authority_publishable": False,
    }
    manifest = {"schema_version": SCHEMA, "status": status, "authority_manifest_sha256": pins.authority_manifest_sha256, "assignment_sha256": pins.assignment_sha256, "reviewer_packages": inputs, "counts": summary, "candidate_registry_authoritative": False}
    files = {
        "canonical-decisions.jsonl": b"".join(_json_bytes(x) for x in canonical),
        "candidate-registry.jsonl": b"",
        "rework-assignments.jsonl": b"".join(_json_bytes(x) for x in rework_assignments),
        "review-consistency-findings.json": _json_bytes(analysis),
        "aggregate-manifest.json": _json_bytes(manifest),
        "aggregate-report.json": _json_bytes(summary),
    }
    assert_private_metadata_only(manifest); assert_private_metadata_only(summary)
    stage = output.parent / f".{output.name}.stage-{uuid.uuid4().hex}"
    try:
        stage.mkdir(mode=0o700)
        for name, data in files.items(): _write_file(stage / name, data)
        sums = b"".join(f"{_sha(files[name])}  {name}\n".encode() for name in sorted(files))
        _write_file(stage / "SHA256SUMS", sums)
        dfd = os.open(stage, os.O_RDONLY | os.O_DIRECTORY); os.fsync(dfd); os.close(dfd)
        if inject_failure == "before_publish": raise AggregateError("injected")
        _rename_noreplace(stage, output)
        pfd = os.open(output.parent, os.O_RDONLY | os.O_DIRECTORY); os.fsync(pfd); os.close(pfd)
        if {p.name for p in output.iterdir()} != set(files) | {"SHA256SUMS"}: raise AggregateError("readback")
        return summary
    except BaseException:
        if stage.exists(): _remove_stage(stage)
        raise
