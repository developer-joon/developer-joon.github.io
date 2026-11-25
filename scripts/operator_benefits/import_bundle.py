"""Public-only operator-benefit import bundle builder and verifier."""
from __future__ import annotations

from dataclasses import dataclass
import errno
import hashlib
import os
from pathlib import Path
import secrets
from typing import NoReturn

from .candidates import _publish_no_replace, _safe_leaf, _safe_parent
from .schema import canonical_json_bytes, parse_jsonl_bytes
from .review import (
    REVIEW_INVENTORY,
    _digest,
    _expected as _expected_review,
    _expected_bindings,
    _read_dir,
    verify_review_output,
)

SCHEMA_VERSION = "operator-benefit-import-v1"
IMPORT_CONTRACT_VERSION = "operator-benefit-public-import-v1"
IMPORT_INVENTORY = (
    "import-batch.json", "reviewed-items.jsonl", "operator-publications.jsonl",
    "operator-publication-sources.jsonl", "SHA256SUMS",
)
CONTRACT = {
    "schema_version": SCHEMA_VERSION,
    "authority_transition": {
        "official_source_candidate": "official_source_reviewed",
        "operator_review_candidate": "operator_reviewed",
    },
    "inventory": list(IMPORT_INVENTORY),
    "approved_only": True,
    "max_sources_per_publication": 8,
}
IMPORT_CONTRACT_SHA256 = hashlib.sha256(canonical_json_bytes(CONTRACT)).hexdigest()
FORBIDDEN = (
    b'"quote"', b'"body"', b'"private_origin"', b'"eligibility_note"', b'"business_number"',
    b'"representative"', b'"open_date"', b"file://", b"/home/", b"/Users/",
)


class ImportError(ValueError):
    def __init__(self, reason: str):
        self.reason = reason
        super().__init__(f"import:{reason}")


def _reject(reason: str) -> NoReturn:
    raise ImportError(reason) from None


def _jsonl(rows):
    return b"".join(canonical_json_bytes(row) + b"\n" for row in rows)


def _review_inventory(receipt_dir):
    payloads = _read_dir(receipt_dir, REVIEW_INVENTORY)
    descriptors = [{"filename": name, "byte_count": len(payloads[name]),
                    "sha256": hashlib.sha256(payloads[name]).hexdigest()}
                   for name in REVIEW_INVENTORY]
    return payloads, _digest(b"operator-benefit-inventory-v1", descriptors)


def _expected(*, candidate_dir, candidate_inputs, decision_path, decision_sha256,
              producer_id, reviewer_id, reviewed_at, receipt_dir):
    verify_review_output(
        candidate_dir=candidate_dir, candidate_inputs=candidate_inputs,
        decision_path=decision_path, decision_sha256=decision_sha256,
        producer_id=producer_id, reviewer_id=reviewer_id, reviewed_at=reviewed_at,
        receipt_dir=receipt_dir,
    )
    expected_review_payloads, review_manifest = _expected_review(
        candidate_dir, candidate_inputs, decision_path, decision_sha256,
        producer_id, reviewer_id, reviewed_at,
    )
    receipt_payloads, review_inventory_sha256 = _review_inventory(receipt_dir)
    if receipt_payloads != expected_review_payloads:
        _reject("review-authority")
    reviewer_receipt_sha256 = hashlib.sha256(receipt_payloads["reviewer-receipt.json"]).hexdigest()
    try:
        decisions = parse_jsonl_bytes(expected_review_payloads["reviewed-decisions.jsonl"], max_rows=1000)
    except ValueError:
        _reject("review-authority")
    _, candidate_payloads, _, candidate_inventory, bindings = _expected_bindings(candidate_dir, candidate_inputs)
    try:
        links = parse_jsonl_bytes(candidate_payloads["operator-publication-sources.jsonl"], max_rows=8000)
        registry = parse_jsonl_bytes(candidate_payloads["source-registry.jsonl"], max_rows=8000)
    except ValueError:
        _reject("candidate-authority")
    binding_by_id = {publication["candidate_id"]: (publication, source_digest, reviewed_digest)
                     for publication, source_digest, reviewed_digest in bindings}
    registry_by_id = {row["source_binding_id"]: row for row in registry}
    links_by_id = {}
    for link in links:
        links_by_id.setdefault(link["candidate_id"], []).append(registry_by_id[link["source_id"]])
    items, publications, sources = [], [], []
    rejected_digests, decision_bindings = [], []
    authority_map = CONTRACT["authority_transition"]
    for decision in decisions:
        publication, source_binding_digest, reviewed_candidate_digest = binding_by_id[decision["candidate_id"]]
        decision_digest = _digest(b"operator-benefit-decision-v1", decision)
        decision_bindings.append({
            "candidate_id": decision["candidate_id"], "decision": decision["decision"],
            "reviewed_candidate_digest": reviewed_candidate_digest,
            "source_binding_digest": source_binding_digest, "decision_digest": decision_digest,
        })
        if decision["decision"] == "rejected":
            rejected_digests.append({"candidate_id": decision["candidate_id"], "decision_digest": decision_digest})
            continue
        common = {
            "candidate_inventory_sha256": candidate_inventory,
            "reviewed_candidate_digest": reviewed_candidate_digest,
            "source_registry_input_sha256": candidate_inputs.pins.source_registry_sha256,
            "source_binding_digest": source_binding_digest,
            "decision_digest": decision_digest,
            "decision_input_sha256": decision_sha256,
            "reviewer_receipt_sha256": reviewer_receipt_sha256,
            "review_inventory_sha256": review_inventory_sha256,
            "producer_id": producer_id,
            "reviewer_id": reviewer_id,
            "reviewed_at": reviewed_at,
            "import_schema_version": SCHEMA_VERSION,
        }
        final_authority = authority_map[publication["source_eligibility"]]
        items.append({
            "candidate_id": decision["candidate_id"], "category": publication["category_id"],
            "currentness": decision["currentness"], "limitation_codes": decision["limitation_codes"],
            "final_authority": final_authority, **common,
        })
        publications.append({
            "candidate_id": decision["candidate_id"], "company_id": publication["company_id"],
            "category_id": publication["category_id"], "title": publication["title"],
            "description": publication["description"], "eligibility_text": publication["eligibility_text"],
            "condition_text": publication["condition_text"], "currentness": decision["currentness"],
            "limitation_codes": decision["limitation_codes"], "authority": final_authority, **common,
        })
        linked = sorted(links_by_id[decision["candidate_id"]], key=lambda row: row["source_binding_id"].encode("ascii"))
        if not (1 <= len(linked) <= 8):
            _reject("source-bounds")
        for source in linked:
            sources.append({
                "candidate_id": decision["candidate_id"], "source_id": source["source_binding_id"],
                "company_id": source["company_id"], "url": source["url"],
                "source_kind": source["source_kind"], "ownership_scope": source["ownership_scope"],
                "rights_status": source["rights_status"], "record_digest": source["record_digest"],
                "checked_at": source["checked_at"], **common,
            })
    candidate_order = [decision["candidate_id"] for decision in decisions if decision["decision"] == "approved"]
    if [row["candidate_id"] for row in items] != candidate_order:
        _reject("order")
    sources.sort(key=lambda row: (candidate_order.index(row["candidate_id"]), row["source_id"].encode("ascii")))
    counts = {"approved": len(items), "publications": len(publications),
              "rejected": len(rejected_digests), "sources": len(sources)}
    batch = {
        "schema_version": SCHEMA_VERSION,
        "import_contract_version": IMPORT_CONTRACT_VERSION,
        "import_contract_sha256": IMPORT_CONTRACT_SHA256,
        "candidate_inventory_sha256": candidate_inventory,
        "candidate_manifest_sha256": review_manifest["candidate_manifest_sha256"],
        "source_registry_input_sha256": candidate_inputs.pins.source_registry_sha256,
        "decision_input_sha256": decision_sha256,
        "reviewer_receipt_sha256": reviewer_receipt_sha256,
        "review_inventory_sha256": review_inventory_sha256,
        "producer_id": producer_id, "reviewer_id": reviewer_id, "reviewed_at": reviewed_at,
        "approved_ids": candidate_order,
        "decision_bindings": decision_bindings,
        "rejected_decisions": rejected_digests,
        "counts": counts,
    }
    payloads = {
        "import-batch.json": canonical_json_bytes(batch) + b"\n",
        "reviewed-items.jsonl": _jsonl(items),
        "operator-publications.jsonl": _jsonl(publications),
        "operator-publication-sources.jsonl": _jsonl(sources),
    }
    for raw in payloads.values():
        if any(token in raw for token in FORBIDDEN):
            _reject("private-content")
    payloads["SHA256SUMS"] = b"".join(
        f"{hashlib.sha256(payloads[name]).hexdigest()}  {name}\n".encode("ascii")
        for name in sorted(payloads, key=lambda item: item.encode("utf-8"))
    )
    return payloads, counts


def _read_import(root):
    # The review directory reader is generic: exact flat inventory, no links or
    # hardlinks, and bounded stable reads.
    try:
        return _read_dir(root, IMPORT_INVENTORY)
    except Exception as error:
        if hasattr(error, "reason"):
            _reject("output-inventory")
        raise


def _publish(payloads, output_parent, output_leaf):
    parent, leaf = _safe_parent(output_parent), _safe_leaf(output_leaf)
    target = parent / leaf
    if target.exists() or target.is_symlink(): _reject("output-exists")
    stage = parent / f".{leaf}.stage-{os.getpid()}-{secrets.token_hex(8)}"
    renamed = False
    try:
        os.mkdir(stage, 0o700)
        for name in IMPORT_INVENTORY:
            fd = os.open(stage / name, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            try:
                view = memoryview(payloads[name]); written = 0
                while written < len(view): written += os.write(fd, view[written:])
                os.fsync(fd)
            finally: os.close(fd)
        dir_fd = os.open(stage, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
        try: os.fsync(dir_fd)
        finally: os.close(dir_fd)
        if _read_import(stage) != payloads: _reject("staging")
        _publish_no_replace(stage, target)
        renamed = True
        parent_fd = os.open(parent, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
        try: os.fsync(parent_fd)
        finally: os.close(parent_fd)
    except BaseException as error:
        try:
            if renamed:
                os.rename(target, stage)
                parent_fd = os.open(parent, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
                try: os.fsync(parent_fd)
                finally: os.close(parent_fd)
            if stage.exists():
                for name in IMPORT_INVENTORY:
                    member = stage / name
                    if member.exists(): member.unlink()
                stage.rmdir()
                parent_fd = os.open(parent, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
                try: os.fsync(parent_fd)
                finally: os.close(parent_fd)
        except BaseException:
            _reject("indeterminate")
        if isinstance(error, ImportError): raise
        if isinstance(error, OSError):
            if error.errno == errno.EEXIST: _reject("output-exists")
            _reject("publish")
        raise


@dataclass(frozen=True)
class ImportResult:
    batch_sha256: str
    counts: dict[str, int]


def preview_import(*, candidate_dir, candidate_inputs, decision_path, decision_sha256,
                   producer_id, reviewer_id, reviewed_at, receipt_dir):
    """Recompute an import in memory without creating filesystem state."""
    payloads, counts = _expected(candidate_dir=candidate_dir, candidate_inputs=candidate_inputs,
                                 decision_path=decision_path, decision_sha256=decision_sha256,
                                 producer_id=producer_id, reviewer_id=reviewer_id,
                                 reviewed_at=reviewed_at, receipt_dir=receipt_dir)
    return ImportResult(hashlib.sha256(payloads["import-batch.json"]).hexdigest(), counts)


def create_import(*, candidate_dir, candidate_inputs, decision_path, decision_sha256,
                  producer_id, reviewer_id, reviewed_at, receipt_dir, output_parent, output_leaf):
    payloads, counts = _expected(candidate_dir=candidate_dir, candidate_inputs=candidate_inputs,
                                 decision_path=decision_path, decision_sha256=decision_sha256,
                                 producer_id=producer_id, reviewer_id=reviewer_id,
                                 reviewed_at=reviewed_at, receipt_dir=receipt_dir)
    _publish(payloads, output_parent, output_leaf)
    verify_import_output(candidate_dir=candidate_dir, candidate_inputs=candidate_inputs,
                         decision_path=decision_path, decision_sha256=decision_sha256,
                         producer_id=producer_id, reviewer_id=reviewer_id,
                         reviewed_at=reviewed_at, receipt_dir=receipt_dir,
                         import_dir=Path(output_parent) / output_leaf)
    return ImportResult(hashlib.sha256(payloads["import-batch.json"]).hexdigest(), counts)


def verify_import_output(*, candidate_dir, candidate_inputs, decision_path, decision_sha256,
                         producer_id, reviewer_id, reviewed_at, receipt_dir, import_dir):
    expected, counts = _expected(candidate_dir=candidate_dir, candidate_inputs=candidate_inputs,
                                 decision_path=decision_path, decision_sha256=decision_sha256,
                                 producer_id=producer_id, reviewer_id=reviewer_id,
                                 reviewed_at=reviewed_at, receipt_dir=receipt_dir)
    actual = _read_import(import_dir)
    if actual != expected: _reject("authority-mismatch")
    return ImportResult(hashlib.sha256(actual["import-batch.json"]).hexdigest(), counts)
