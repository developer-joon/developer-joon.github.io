"""Independent, digest-bound review receipts for operator benefits.

Digest domains are versioned and length-unambiguous through canonical JSON:
* source binding: ``operator-benefit-source-binding-v1\0`` + canonical JSON
* reviewed candidate: ``operator-benefit-reviewed-candidate-v1\0`` + canonical JSON
* inventory: ``operator-benefit-inventory-v1\0`` + canonical JSON descriptors
* per-decision: ``operator-benefit-decision-v1\0`` + canonical decision JSON
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
import errno
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import stat
from types import MappingProxyType
from typing import NoReturn

from .candidates import (
    COMPILER_CONTRACT_SHA256 as _CANDIDATE_COMPILER_CONTRACT_SHA256,
    COMPILER_CONTRACT_VERSION as _CANDIDATE_COMPILER_CONTRACT_VERSION,
    INVENTORY as _CANDIDATE_INVENTORY,
    MAX_FILE_BYTES as _MAX_OUTPUT_FILE_BYTES,
    SCHEMA_VERSION as _CANDIDATE_SCHEMA_VERSION,
    CandidateInputs, PriorityV3CandidateInputs, verify_priority_v3_candidate_output,
    _publish_no_replace,
    _read_output,
    _safe_leaf,
    _safe_parent,
    verify_candidate_output,
)
from .custody import _close, _open_root
from .schema import canonical_json_bytes, parse_jsonl_bytes

_REVIEW_SCHEMA_VERSION = "operator-benefit-review-v1"
_REVIEWER_CONTRACT_VERSION = "operator-benefit-independent-review-v1"
_REVIEW_INVENTORY = ("reviewed-decisions.jsonl", "reviewer-receipt.json", "SHA256SUMS")
_DECISION_FIELDS = frozenset({
    "candidate_id", "decision", "reason_codes", "entailment", "exact_entity_scope",
    "category", "currentness", "limitation_codes", "paraphrase_safe",
    "source_binding_digest", "reviewed_candidate_digest",
})
_REASON_CODES = (
    "insufficient_entailment", "entity_scope_mismatch", "unsafe_paraphrase",
    "category_mismatch", "currentness_unresolved", "other_review_failure",
)
_LIMITATION_CODES = ("historical", "currentness_unknown")
_CURRENTNESS_MATRIX = MappingProxyType({
    "current": (),
    "historical": (_LIMITATION_CODES[0],),
    "unknown": (_LIMITATION_CODES[1],),
})
_DIGEST_DOMAINS = MappingProxyType({
    "source_binding": "operator-benefit-source-binding-v1",
    "reviewed_candidate": "operator-benefit-reviewed-candidate-v1",
    "inventory": "operator-benefit-inventory-v1",
    "decision": "operator-benefit-decision-v1",
})
_MAX_DECISION_BYTES = 4 * 1024 * 1024
_MAX_DECISIONS = 1000
_MAX_SOURCE_ROWS = 8000
_IDENTIFIER = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$")
_SHA256 = re.compile(r"^[0-9a-f]{64}$")
_REVIEWER_CONTRACT_BYTES = canonical_json_bytes({
    "schema_version": _REVIEW_SCHEMA_VERSION,
    "decision_fields": sorted(_DECISION_FIELDS),
    "reason_codes": list(_REASON_CODES),
    "limitation_codes": list(_LIMITATION_CODES),
    "currentness_matrix": {key: list(value) for key, value in _CURRENTNESS_MATRIX.items()},
    "digest_domains": dict(_DIGEST_DOMAINS),
})
_REVIEWER_CONTRACT_SHA256 = hashlib.sha256(_REVIEWER_CONTRACT_BYTES).hexdigest()

# Immutable compatibility snapshots. Runtime policy is bound only to the
# private constants above, which also construct the advertised contract.
SCHEMA_VERSION = _REVIEW_SCHEMA_VERSION
REVIEWER_CONTRACT_VERSION = _REVIEWER_CONTRACT_VERSION
REVIEW_INVENTORY = _REVIEW_INVENTORY
DECISION_FIELDS = _DECISION_FIELDS
REASON_CODES = _REASON_CODES
LIMITATION_CODES = _LIMITATION_CODES
MAX_DECISION_BYTES = _MAX_DECISION_BYTES
MAX_DECISIONS = _MAX_DECISIONS
REVIEWER_CONTRACT_BYTES = _REVIEWER_CONTRACT_BYTES
REVIEWER_CONTRACT_SHA256 = _REVIEWER_CONTRACT_SHA256


class ReviewError(ValueError):
    def __init__(self, reason: str):
        self.reason = reason
        super().__init__(f"review:{reason}")


def _reject(reason: str) -> NoReturn:
    raise ReviewError(reason) from None


def _digest(domain: bytes, value: object) -> str:
    return hashlib.sha256(domain + b"\0" + canonical_json_bytes(value)).hexdigest()


def _domain(name: str) -> bytes:
    return _DIGEST_DOMAINS[name].encode("ascii")


def _parse_time(value: object) -> datetime:
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z", value):
        _reject("timestamp")
    try:
        parsed = datetime.strptime(value, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    except ValueError:
        _reject("timestamp")
    if parsed.strftime("%Y-%m-%dT%H:%M:%SZ") != value:
        _reject("timestamp")
    return parsed


def _identity(value: object) -> str:
    if not isinstance(value, str) or not _IDENTIFIER.fullmatch(value):
        _reject("identity")
    return value


def _read_regular(path, *, maximum: int) -> bytes:
    """Open one caller path through its parent descriptor, without following links."""
    parent_fd = fd = None
    try:
        raw = os.path.abspath(os.fspath(path))
        parent, name = os.path.split(raw)
        if not name or name in {".", ".."}:
            _reject("input-file")
        parent_fd = _open_root(parent)
        fd = os.open(name, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0), dir_fd=parent_fd)
        before = os.fstat(fd)
        named = os.stat(name, dir_fd=parent_fd, follow_symlinks=False)
        if (not stat.S_ISREG(before.st_mode) or before.st_nlink != 1 or before.st_size > maximum
                or (before.st_dev, before.st_ino) != (named.st_dev, named.st_ino)):
            _reject("input-file")
        chunks, remaining = [], maximum + 1
        while remaining:
            chunk = os.read(fd, min(65536, remaining))
            if not chunk:
                break
            chunks.append(chunk)
            remaining -= len(chunk)
        data = b"".join(chunks)
        after = os.fstat(fd)
        named_after = os.stat(name, dir_fd=parent_fd, follow_symlinks=False)
        if (len(data) != before.st_size or len(data) > maximum or after.st_size != before.st_size
                or after.st_mtime_ns != before.st_mtime_ns or after.st_ctime_ns != before.st_ctime_ns
                or (after.st_dev, after.st_ino) != (named_after.st_dev, named_after.st_ino)):
            _reject("input-file")
        return data
    except ReviewError:
        raise
    except (OSError, TypeError, ValueError):
        _reject("input-file")
    finally:
        _close(fd)
        _close(parent_fd)


def _rows(candidate_dir, inputs: CandidateInputs):
    verified = verify_candidate_output(candidate_dir, inputs)
    payloads = _read_output(candidate_dir)
    try:
        publications = parse_jsonl_bytes(payloads["operator-publications.jsonl"], max_rows=_MAX_DECISIONS)
        links = parse_jsonl_bytes(payloads["operator-publication-sources.jsonl"], max_rows=_MAX_SOURCE_ROWS)
        registry = parse_jsonl_bytes(payloads["source-registry.jsonl"], max_rows=_MAX_SOURCE_ROWS)
        manifest = json.loads(payloads["candidate.json"], object_pairs_hook=_unique_pairs)
    except (ValueError, UnicodeError, json.JSONDecodeError):
        _reject("candidate-invalid")
    by_source = {row["source_binding_id"]: row for row in registry}
    links_by_candidate = {}
    for link in links:
        links_by_candidate.setdefault(link["candidate_id"], []).append(by_source[link["source_id"]])
    descriptors = []
    for name in _CANDIDATE_INVENTORY:
        raw = payloads[name]
        row_count = None
        for artifact in manifest.get("artifacts", []):
            if artifact.get("filename") == name:
                row_count = artifact.get("row_count")
        if name == "candidate.json":
            row_count = 1
        elif name == "SHA256SUMS":
            row_count = len(raw.splitlines())
        descriptors.append({"filename": name, "byte_count": len(raw), "row_count": row_count,
                            "sha256": hashlib.sha256(raw).hexdigest()})
    inventory_digest = _digest(_domain("inventory"), descriptors)
    return verified, payloads, publications, links_by_candidate, descriptors, inventory_digest


def _unique_pairs(pairs):
    value = {}
    for key, item in pairs:
        if key in value:
            raise ValueError("duplicate key")
        value[key] = item
    return value


def _expected_bindings(candidate_dir, inputs: CandidateInputs):
    verified, payloads, publications, links_by_candidate, descriptors, inventory_digest = _rows(candidate_dir, inputs)
    result = []
    for publication in publications:
        sources = links_by_candidate[publication["candidate_id"]]
        source_value = {
            "source_registry_input_sha256": inputs.pins.source_registry_sha256,
            "sources": [{"source_id": row["source_binding_id"], "record_digest": row["record_digest"]}
                        for row in sorted(sources, key=lambda row: row["source_binding_id"].encode("ascii"))],
        }
        candidate_value = {
            "publication": publication,
            "source_rows": [
                {"candidate_id": publication["candidate_id"], "source_id": row["source_binding_id"]}
                for row in sorted(sources, key=lambda row: row["source_binding_id"].encode("ascii"))
            ],
            "authority": {
                "source_eligibility": publication["source_eligibility"],
                "currentness": publication["currentness"],
                "limitation_codes": publication["limitation_codes"],
            },
        }
        result.append((publication,
                       _digest(_domain("source_binding"), source_value),
                       _digest(_domain("reviewed_candidate"), candidate_value)))
    return verified, payloads, descriptors, inventory_digest, result


def build_decision_template(candidate_dir, candidate_inputs: CandidateInputs) -> list[dict]:
    """Return binding-complete rows; the independent reviewer supplies judgments."""
    if isinstance(candidate_inputs, PriorityV3CandidateInputs):
        return _v3_template(candidate_dir, candidate_inputs)
    _, _, _, _, bindings = _expected_bindings(candidate_dir, candidate_inputs)
    return [{
        "candidate_id": publication["candidate_id"],
        "decision": "rejected",
        "reason_codes": ["other_review_failure"],
        "entailment": False,
        "exact_entity_scope": False,
        "category": publication["category_id"],
        "currentness": publication["currentness"],
        "limitation_codes": publication["limitation_codes"],
        "paraphrase_safe": False,
        "source_binding_digest": source_digest,
        "reviewed_candidate_digest": candidate_digest,
    } for publication, source_digest, candidate_digest in bindings]


def _load_decisions(path, pin: str) -> tuple[bytes, list[dict]]:
    if not isinstance(pin, str) or not _SHA256.fullmatch(pin):
        _reject("decision-pin")
    raw = _read_regular(path, maximum=_MAX_DECISION_BYTES)
    if hashlib.sha256(raw).hexdigest() != pin:
        _reject("decision-pin")
    try:
        rows = parse_jsonl_bytes(raw, max_rows=_MAX_DECISIONS)
    except ValueError:
        _reject("decision-json")
    return raw, rows


def _validate_decisions(rows, bindings):
    expected = {publication["candidate_id"]: (publication, source, candidate)
                for publication, source, candidate in bindings}
    seen, validated = set(), []
    for row in rows:
        if not isinstance(row, dict) or set(row) != _DECISION_FIELDS:
            _reject("decision-schema")
        candidate_id = row["candidate_id"]
        if candidate_id in seen:
            _reject("duplicate-id")
        seen.add(candidate_id)
        if candidate_id not in expected:
            _reject("unknown-candidate")
        publication, source_digest, candidate_digest = expected[candidate_id]
        if row["source_binding_digest"] != source_digest or row["reviewed_candidate_digest"] != candidate_digest:
            _reject("decision-binding")
        if row["category"] != publication["category_id"]:
            _reject("decision-binding")
        limitations = _CURRENTNESS_MATRIX.get(row["currentness"])
        if limitations is None or row["limitation_codes"] != list(limitations):
            _reject("currentness")
        reasons = row["reason_codes"]
        if (not isinstance(reasons, list) or len(reasons) > len(_REASON_CODES)
                or any(reason not in _REASON_CODES for reason in reasons)
                or reasons != sorted(set(reasons), key=_REASON_CODES.index)):
            _reject("reason-codes")
        if row["decision"] not in {"approved", "rejected"} or any(
            not isinstance(row[key], bool) for key in ("entailment", "exact_entity_scope", "paraphrase_safe")
        ):
            _reject("decision-schema")
        if row["decision"] == "approved":
            if reasons or not all(row[key] for key in ("entailment", "exact_entity_scope", "paraphrase_safe")):
                _reject("approval-policy")
        elif not reasons:
            _reject("rejection-policy")
        validated.append(row)
    if seen != set(expected):
        _reject("decision-coverage")
    expected_order = [publication["candidate_id"] for publication, _, _ in bindings]
    if [row["candidate_id"] for row in validated] != expected_order:
        _reject("decision-order")
    return validated


def _latest_checked(payloads: dict[str, bytes]) -> datetime:
    try:
        rows = parse_jsonl_bytes(payloads["source-registry.jsonl"], max_rows=_MAX_SOURCE_ROWS)
        return max((_parse_time(row["checked_at"]) for row in rows), default=datetime.min.replace(tzinfo=timezone.utc))
    except (ValueError, KeyError):
        _reject("candidate-invalid")


def _expected(candidate_dir, inputs, decision_path, decision_sha256, producer_id, reviewer_id, reviewed_at):
    if isinstance(inputs, PriorityV3CandidateInputs):
        return _expected_v3(candidate_dir, inputs, decision_path, decision_sha256, producer_id, reviewer_id, reviewed_at)
    producer_id, reviewer_id = _identity(producer_id), _identity(reviewer_id)
    if producer_id == reviewer_id:
        _reject("identity-separation")
    review_time = _parse_time(reviewed_at)
    verified, candidate_payloads, descriptors, inventory_digest, bindings = _expected_bindings(candidate_dir, inputs)
    if review_time <= _latest_checked(candidate_payloads):
        _reject("chronology")
    _, rows = _load_decisions(decision_path, decision_sha256)
    rows = _validate_decisions(rows, bindings)
    decisions_raw = b"".join(canonical_json_bytes(row) + b"\n" for row in rows)
    decision_digests = [{"candidate_id": row["candidate_id"],
                         "decision_sha256": _digest(_domain("decision"), row)} for row in rows]
    approved = [row["candidate_id"] for row in rows if row["decision"] == "approved"]
    rejected = [row["candidate_id"] for row in rows if row["decision"] == "rejected"]
    receipt = {
        "schema_version": _REVIEW_SCHEMA_VERSION,
        "reviewer_contract_version": _REVIEWER_CONTRACT_VERSION,
        "reviewer_contract_sha256": _REVIEWER_CONTRACT_SHA256,
        "candidate_compiler_contract_version": _CANDIDATE_COMPILER_CONTRACT_VERSION,
        "candidate_compiler_contract_sha256": _CANDIDATE_COMPILER_CONTRACT_SHA256,
        "candidate_schema_version": _CANDIDATE_SCHEMA_VERSION,
        "candidate_inventory_sha256": inventory_digest,
        "candidate_artifacts": descriptors,
        "candidate_manifest_sha256": verified["candidate_sha256"],
        "input_authority_digests": {
            "retained_manifest_sha256": inputs.pins.retained_manifest_sha256,
            "public_leads_sha256": inputs.pins.public_leads_sha256,
            "company_index_sha256": inputs.pins.company_index_sha256,
            "source_registry_sha256": inputs.pins.source_registry_sha256,
        },
        "decision_input_sha256": decision_sha256,
        "approved_ids": approved,
        "rejected_ids": rejected,
        "decision_digests": decision_digests,
        "producer_id": producer_id,
        "reviewer_id": reviewer_id,
        "reviewed_at": reviewed_at,
        "counts": {"approved": len(approved), "candidates": len(rows), "rejected": len(rejected)},
    }
    receipt_raw = canonical_json_bytes(receipt) + b"\n"
    payloads = {"reviewed-decisions.jsonl": decisions_raw, "reviewer-receipt.json": receipt_raw}
    payloads["SHA256SUMS"] = b"".join(
        f"{hashlib.sha256(payloads[name]).hexdigest()}  {name}\n".encode("ascii")
        for name in sorted(payloads, key=lambda item: item.encode("utf-8"))
    )
    return payloads, receipt


def _read_dir(root, inventory):
    root_fd = None
    try:
        root_fd = _open_root(root)
        expected = set(inventory)
        seen = set()
        with os.scandir(root_fd) as entries:
            for entry in entries:
                name = entry.name
                if name not in expected or name in seen or len(seen) == len(expected):
                    _reject("output-inventory")
                seen.add(name)
        if seen != expected:
            _reject("output-inventory")
        payloads = {}
        for name in inventory:
            fd = None
            try:
                fd = os.open(name, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0), dir_fd=root_fd)
                info = os.fstat(fd)
                named = os.stat(name, dir_fd=root_fd, follow_symlinks=False)
                if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_size > _MAX_OUTPUT_FILE_BYTES or (info.st_dev, info.st_ino) != (named.st_dev, named.st_ino):
                    _reject("output-inventory")
                data = b""
                while len(data) <= _MAX_OUTPUT_FILE_BYTES:
                    chunk = os.read(fd, min(65536, _MAX_OUTPUT_FILE_BYTES + 1 - len(data)))
                    if not chunk:
                        break
                    data += chunk
                after = os.fstat(fd)
                named_after = os.stat(name, dir_fd=root_fd, follow_symlinks=False)
                if (len(data) != info.st_size or after.st_mtime_ns != info.st_mtime_ns
                        or after.st_ctime_ns != info.st_ctime_ns
                        or (after.st_dev, after.st_ino) != (named_after.st_dev, named_after.st_ino)):
                    _reject("output-inventory")
                payloads[name] = data
            finally:
                _close(fd)
        return payloads
    except ReviewError:
        raise
    except (OSError, TypeError, ValueError):
        _reject("output-inventory")
    finally:
        _close(root_fd)


def _remove_owned_stage(parent_fd: int, stage_name: str, identity, inventory) -> None:
    """Remove only verified members of one owned, possibly partial, flat stage."""
    stage_fd = None
    member_fds = {}
    try:
        stage_fd = os.open(stage_name, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0)
                           | getattr(os, "O_NOFOLLOW", 0), dir_fd=parent_fd)
        info = os.fstat(stage_fd)
        if not stat.S_ISDIR(info.st_mode) or (info.st_dev, info.st_ino) != identity:
            raise OSError("staging identity changed")

        expected = set(inventory)
        seen = set()
        with os.scandir(stage_fd) as entries:
            for entry in entries:
                name = entry.name
                # Consuming at most expected_count + 1 entries bounds hostile
                # directories without requiring a materialized listing.
                if name not in expected or name in seen or len(seen) == len(expected):
                    raise OSError("staging inventory changed")
                seen.add(name)

        # Validate every present member before deleting any of them.  Keeping
        # the descriptors open binds the later name checks to the exact files
        # that were inspected.
        for name in inventory:
            if name not in seen:
                continue
            fd = os.open(name, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)
                         | getattr(os, "O_NONBLOCK", 0), dir_fd=stage_fd)
            member_fds[name] = fd
            opened = os.fstat(fd)
            named = os.stat(name, dir_fd=stage_fd, follow_symlinks=False)
            if (not stat.S_ISREG(opened.st_mode) or opened.st_nlink != 1
                    or (opened.st_dev, opened.st_ino) != (named.st_dev, named.st_ino)):
                raise OSError("staging member identity changed")

        for name, fd in member_fds.items():
            opened = os.fstat(fd)
            named = os.stat(name, dir_fd=stage_fd, follow_symlinks=False)
            if (opened.st_dev, opened.st_ino) != (named.st_dev, named.st_ino):
                raise OSError("staging member identity changed")
            os.unlink(name, dir_fd=stage_fd)
        os.fsync(stage_fd)

        named_stage = os.stat(stage_name, dir_fd=parent_fd, follow_symlinks=False)
        if (named_stage.st_dev, named_stage.st_ino) != identity:
            raise OSError("staging identity changed")
        os.rmdir(stage_name, dir_fd=parent_fd)
        os.fsync(parent_fd)
        try:
            os.stat(stage_name, dir_fd=parent_fd, follow_symlinks=False)
        except FileNotFoundError:
            pass
        else:
            raise OSError("staging cleanup not confirmed")
    finally:
        for fd in member_fds.values():
            _close(fd)
        _close(stage_fd)


def _target_absent(parent_fd: int, leaf: str) -> bool:
    try:
        os.stat(leaf, dir_fd=parent_fd, follow_symlinks=False)
    except FileNotFoundError:
        return True
    return False


def _publish(payloads, output_parent, output_leaf, post_verify):
    parent, leaf = _safe_parent(output_parent), _safe_leaf(output_leaf)
    target = parent / leaf
    if target.exists() or target.is_symlink():
        _reject("output-exists")
    stage_name = f".{leaf}.stage-{os.getpid()}-{secrets.token_hex(8)}"
    stage = parent / stage_name
    parent_fd = None
    stage_fd = None
    stage_identity = None
    renamed = False
    try:
        parent_fd = os.open(parent, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
        os.mkdir(stage_name, 0o700, dir_fd=parent_fd)
        stage_info = os.stat(stage_name, dir_fd=parent_fd, follow_symlinks=False)
        stage_identity = (stage_info.st_dev, stage_info.st_ino)
        stage_fd = os.open(stage_name, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0)
                           | getattr(os, "O_NOFOLLOW", 0), dir_fd=parent_fd)
        for name in _REVIEW_INVENTORY:
            fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600,
                         dir_fd=stage_fd)
            try:
                view, written = memoryview(payloads[name]), 0
                while written < len(view):
                    written += os.write(fd, view[written:])
                os.fsync(fd)
            finally:
                os.close(fd)
        os.fsync(stage_fd)
        _close(stage_fd)
        stage_fd = None
        if _read_dir(stage, _REVIEW_INVENTORY) != payloads:
            _reject("staging")
        _publish_no_replace(stage, target)
        renamed = True
        os.fsync(parent_fd)
        post_verify(target)
        verified_name = os.stat(leaf, dir_fd=parent_fd, follow_symlinks=False)
        if (verified_name.st_dev, verified_name.st_ino) != stage_identity:
            raise OSError("verified publication identity changed")
    except BaseException as error:
        try:
            if parent_fd is None:
                raise OSError("publication parent unavailable")
            if renamed:
                named = os.stat(leaf, dir_fd=parent_fd, follow_symlinks=False)
                if (named.st_dev, named.st_ino) != stage_identity:
                    raise OSError("published identity changed")
                os.rename(leaf, stage_name, src_dir_fd=parent_fd, dst_dir_fd=parent_fd)
                os.fsync(parent_fd)
            if stage_identity is not None:
                _remove_owned_stage(parent_fd, stage_name, stage_identity, _REVIEW_INVENTORY)
            if not _target_absent(parent_fd, leaf) or not _target_absent(parent_fd, stage_name):
                raise OSError("rollback absence not confirmed")
        except BaseException:
            _reject("indeterminate")
        if isinstance(error, ReviewError):
            raise
        if isinstance(error, OSError):
            if error.errno == errno.EEXIST:
                _reject("output-exists")
            _reject("publish")
        raise
    finally:
        _close(stage_fd)
        _close(parent_fd)


@dataclass(frozen=True)
class ReviewResult:
    receipt_sha256: str
    candidate_inventory_sha256: str
    counts: dict[str, int]


def preview_review(*, candidate_dir, candidate_inputs, decision_path, decision_sha256,
                   producer_id, reviewer_id, reviewed_at) -> ReviewResult:
    """Recompute a review in memory without creating filesystem state."""
    payloads, receipt = _expected(candidate_dir, candidate_inputs, decision_path, decision_sha256,
                                  producer_id, reviewer_id, reviewed_at)
    return ReviewResult(hashlib.sha256(payloads["reviewer-receipt.json"]).hexdigest(),
                        receipt["candidate_inventory_sha256"], receipt["counts"])


def create_review(*, candidate_dir, candidate_inputs, decision_path, decision_sha256,
                  producer_id, reviewer_id, reviewed_at, output_parent, output_leaf) -> ReviewResult:
    payloads, receipt = _expected(candidate_dir, candidate_inputs, decision_path, decision_sha256,
                                  producer_id, reviewer_id, reviewed_at)
    _publish(payloads, output_parent, output_leaf, lambda target: verify_review_output(
        candidate_dir=candidate_dir, candidate_inputs=candidate_inputs,
        decision_path=decision_path, decision_sha256=decision_sha256,
        producer_id=producer_id, reviewer_id=reviewer_id, reviewed_at=reviewed_at,
        receipt_dir=target,
    ))
    return ReviewResult(hashlib.sha256(payloads["reviewer-receipt.json"]).hexdigest(),
                        receipt["candidate_inventory_sha256"], receipt["counts"])


def verify_review_output(*, candidate_dir, candidate_inputs, decision_path, decision_sha256,
                         producer_id, reviewer_id, reviewed_at, receipt_dir) -> ReviewResult:
    expected, receipt = _expected(candidate_dir, candidate_inputs, decision_path, decision_sha256,
                                  producer_id, reviewer_id, reviewed_at)
    actual = _read_dir(receipt_dir, _REVIEW_INVENTORY)
    if actual != expected:
        _reject("authority-mismatch")
    return ReviewResult(hashlib.sha256(actual["reviewer-receipt.json"]).hexdigest(),
                        receipt["candidate_inventory_sha256"], receipt["counts"])


def _v3_template(candidate_dir, inputs, verified=None):
    from . import evidence_v3_schema as v3
    if verified is None:
        verified = verify_priority_v3_candidate_output(candidate_dir, inputs)
    events = v3.parse_canonical_jsonl(verified['payloads']['candidate-events.jsonl'])
    return [{
        'candidate_id': event['candidate_id'], 'decision': 'rejected',
        'reason_codes': ['other_review_failure'], 'entailment': False,
        'exact_entity_scope': False, 'category': event['category'],
        'currentness': 'unknown', 'limitation_codes': ['currentness_unknown'],
        'paraphrase_safe': False,
        'source_binding_digest': _digest(_domain('source_binding'), {
            'source_binding_id': event['source_binding_id'],
            'source_record_digest': event['source_record_digest']}),
        'reviewed_candidate_digest': _digest(_domain('reviewed_candidate'), event),
        **{key: event[key] for key in (*v3.PINS, 'public_paraphrase', 'company_id', 'source_binding_id', 'v3_binding_id')},
    } for event in events]


def _expected_v3(candidate_dir, inputs, decision_path, decision_sha256, producer_id, reviewer_id, reviewed_at):
    from . import evidence_v3_schema as v3
    from .custody import reopen_priority_v3_authority
    producer_id, reviewer_id = _identity(producer_id), _identity(reviewer_id)
    from .evidence_v3_authority import ADJUDICATOR
    if producer_id == reviewer_id or reviewer_id == ADJUDICATOR:
        _reject('identity-separation')
    review_time = _parse_time(reviewed_at)
    verified = verify_priority_v3_candidate_output(candidate_dir, inputs)
    events = v3.parse_canonical_jsonl(verified['payloads']['candidate-events.jsonl'])
    template = _v3_template(candidate_dir, inputs, verified)
    adjudicators = set()
    for event in events:
        registry, authority_row, _ = reopen_priority_v3_authority(inputs.authority, event['v3_binding_id'])
        adjudicators.add(authority_row['adjudicator_id'])
        if review_time <= _parse_time(registry['checked_at']):
            _reject('chronology')
    if any(identity == reviewer_id for identity in adjudicators):
        _reject('identity-separation')
    _, rows = _load_decisions(decision_path, decision_sha256)
    if len(rows) != len(template):
        _reject('decision-coverage')
    bindings = []
    stripped = []
    for row, expected in zip(rows, template):
        if not isinstance(row, dict) or set(row) != set(expected):
            _reject('decision-schema')
        private_fields = (*v3.PINS, 'public_paraphrase', 'company_id', 'source_binding_id', 'v3_binding_id')
        for key in ('candidate_id', 'category', 'currentness', 'limitation_codes', 'source_binding_digest', 'reviewed_candidate_digest', *private_fields):
            if row[key] != expected[key]:
                _reject('decision-binding')
        stripped.append({k: v for k, v in row.items() if k not in private_fields})
        bindings.append(({'candidate_id': expected['candidate_id'], 'category_id': expected['category']},
                         expected['source_binding_digest'], expected['reviewed_candidate_digest']))
    _validate_decisions(stripped, bindings)
    descriptors = [{'filename': name, 'byte_count': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()}
                   for name, raw in sorted(verified['payloads'].items())]
    inventory = _digest(_domain('inventory'), descriptors)
    approved = [row['candidate_id'] for row in rows if row['decision'] == 'approved']
    rejected = [row['candidate_id'] for row in rows if row['decision'] == 'rejected']
    receipt = {'schema_version': 'operator-benefit-review-v3',
               'candidate_schema_version': 'operator-benefit-priority-candidate-v3',
               'candidate_inventory_sha256': inventory, 'candidate_artifacts': descriptors,
               'candidate_manifest_sha256': verified['candidate_sha256'],
               'decision_input_sha256': decision_sha256, 'approved_ids': approved, 'rejected_ids': rejected,
               'decision_digests': [{'candidate_id': row['candidate_id'],
                                     'decision_sha256': _digest(_domain('decision'), row)} for row in rows],
               'producer_id': producer_id, 'reviewer_id': reviewer_id,
               'evidence_adjudicator_ids': sorted(adjudicators), 'reviewed_at': reviewed_at,
               'counts': {'approved': len(approved), 'rejected': len(rejected), 'candidates': len(rows)}}
    payloads = {'reviewed-decisions.jsonl': b''.join(canonical_json_bytes(row) + b'\n' for row in rows),
                'reviewer-receipt.json': canonical_json_bytes(receipt) + b'\n'}
    payloads['SHA256SUMS'] = b''.join(f"{hashlib.sha256(payloads[name]).hexdigest()}  {name}\n".encode('ascii') for name in sorted(payloads))
    return payloads, receipt
