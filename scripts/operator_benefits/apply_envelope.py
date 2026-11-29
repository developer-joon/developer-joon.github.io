"""Losslessly transform verified Task 5 artifacts into the raw apply RPC envelope."""
from __future__ import annotations

from dataclasses import dataclass
import hashlib
import json
import os
from pathlib import Path
from typing import NoReturn
import uuid

from .import_bundle import (
    ImportError as _Task5ImportError,
    _IMPORT_CONTRACT_SHA256 as _TASK5_IMPORT_CONTRACT_SHA256,
    _IMPORT_INVENTORY as _TASK5_IMPORT_INVENTORY,
    _IMPORT_SCHEMA_VERSION as _TASK5_IMPORT_SCHEMA_VERSION,
    _read_import as _read_task5_import,
)
from .schema import canonical_json_bytes, parse_jsonl_bytes


_ARTIFACTS = (
    "import-batch.json",
    "reviewed-items.jsonl",
    "operator-publications.jsonl",
    "operator-publication-sources.jsonl",
)
_KEYS = (
    "import_batch", "reviewed_items", "operator_publications",
    "operator_publication_sources",
)
_TASK5_POLICY = (tuple(_TASK5_IMPORT_INVENTORY), _TASK5_IMPORT_SCHEMA_VERSION,
                 _TASK5_IMPORT_CONTRACT_SHA256)
_V3_ARTIFACTS = _ARTIFACTS + ("private-envelope.jsonl",)
_V3_INVENTORY = _V3_ARTIFACTS + ("SHA256SUMS",)
_V3_PRIVATE_PINS = ("priority_selection_sha256", "priority_registry_sha256",
                    "evidence_authority_package_sha256", "evidence_authority_row_sha256")


class ApplyEnvelopeError(ValueError):
    def __init__(self, reason: str):
        self.reason = reason
        super().__init__(f"apply-envelope:{reason}")


def _reject(reason: str) -> NoReturn:
    raise ApplyEnvelopeError(reason) from None


def _canonical_line(value: object) -> bytes:
    return canonical_json_bytes(value) + b"\n"


def _read_exact_bundle(root: Path) -> tuple[dict[str, bytes], dict[str, object]]:
    """Read either the immutable public-v1 bundle or schema-aware v3 bundle."""
    try:
        is_v3 = os.path.lexists(root / "private-envelope.jsonl")
        inventory = _V3_INVENTORY if is_v3 else tuple(_TASK5_IMPORT_INVENTORY)
        raw = _read_task5_import(root, inventory)
        if frozenset(raw) != frozenset(inventory):
            _reject("artifact-inventory")
        artifacts = _V3_ARTIFACTS if is_v3 else _ARTIFACTS
        expected_sums = b"".join(
            f"{hashlib.sha256(raw[name]).hexdigest()}  {name}\n".encode("ascii")
            for name in sorted(artifacts, key=lambda value: value.encode("utf-8"))
        )
        if raw["SHA256SUMS"] != expected_sums:
            _reject("artifact-checksum")
        batch = json.loads(raw["import-batch.json"])
        if raw["import-batch.json"] != _canonical_line(batch):
            _reject("artifact-canonical")
        rows: dict[str, object] = {"import_batch": batch}
        for filename, key in zip(_ARTIFACTS[1:], _KEYS[1:], strict=True):
            parsed = parse_jsonl_bytes(raw[filename], max_rows=8000)
            if raw[filename] != b"".join(_canonical_line(row) for row in parsed):
                _reject("artifact-canonical")
            rows[key] = parsed
        if is_v3:
            from . import evidence_v3_schema as v3
            bindings = parse_jsonl_bytes(raw["private-envelope.jsonl"], max_rows=1000)
            if raw["private-envelope.jsonl"] != b"".join(_canonical_line(row) for row in bindings):
                _reject("artifact-canonical")
            if batch != {"schema_version": "operator-benefit-import-v3", "counts": {
                    "approved": len(rows["reviewed_items"]),
                    "rejected": batch.get("counts", {}).get("rejected"),
                    "publications": len(rows["operator_publications"]),
                    "sources": len(rows["operator_publication_sources"])}}:
                _reject("artifact-contract")
            if len(bindings) != len(rows["reviewed_items"]):
                _reject("artifact-contract")
            for binding in bindings:
                v3.validate_envelope(binding)
            for kind, key in (("reviewed_item", "reviewed_items"),
                              ("publication", "operator_publications"),
                              ("publication_source", "operator_publication_sources")):
                for row in rows[key]: v3.validate_public_projection(kind, row)
            candidate_ids = [row.get("candidate_id") for row in rows["reviewed_items"]]
            if len(set(candidate_ids)) != len(candidate_ids) or any(not value for value in candidate_ids):
                _reject("artifact-contract")
            rows["private_bindings"] = bindings
            rows["schema_version"] = "operator-benefit-import-v3"
        elif batch.get("schema_version") != _TASK5_IMPORT_SCHEMA_VERSION or batch.get("import_contract_sha256") != _TASK5_IMPORT_CONTRACT_SHA256:
            _reject("artifact-contract")
    except ApplyEnvelopeError:
        raise
    except _Task5ImportError:
        _reject("artifact-inventory")
    except (OSError, UnicodeError, ValueError, TypeError, json.JSONDecodeError):
        _reject("artifact-invalid")
    return raw, rows


def _numbered_uuid(namespace: str, number: int) -> str:
    value = f"{namespace}-{number:012d}"
    try:
        return str(uuid.UUID(value))
    except (ValueError, AttributeError):
        _reject("transition-uuid")


@dataclass(frozen=True)
class ApplyEnvelope:
    envelope: dict[str, object]
    sha256s: dict[str, str]
    rpc_arguments: tuple[str, str, str, str, str, str]


def build_apply_envelope(import_dir: str | Path, *, action: str, batch_id: str,
                         reviewed_item_namespace: str, publication_namespace: str,
                         request_key: str = "task5-compatibility") -> ApplyEnvelope:
    """Read exact Task 5 bytes and create the lossless six-text RPC arguments."""
    if action != "approve":
        _reject("transition-action")
    try:
        canonical_batch_id = str(uuid.UUID(batch_id))
    except (ValueError, AttributeError):
        _reject("transition-uuid")
    raw, bundle = _read_exact_bundle(Path(import_dir))
    items = bundle["reviewed_items"]
    publications = bundle["operator_publications"]
    if not isinstance(items, list) or not isinstance(publications, list) or len(items) != len(publications):
        _reject("transition-cardinality")
    transitions = []
    for number, (item, publication) in enumerate(zip(items, publications, strict=True), 1):
        if item.get("candidate_id") != publication.get("candidate_id"):
            _reject("transition-binding")
        transitions.append({
            "candidate_id": item["candidate_id"],
            "predecessor_publication_id": None,
            "publication_id": _numbered_uuid(publication_namespace, number),
            "reviewed_item_id": _numbered_uuid(reviewed_item_namespace, number),
            "revision": 1,
        })
    private_bindings = bundle.pop("private_bindings", None)
    bundle.pop("schema_version", None)
    envelope = {
        "schema_version": "operator-benefit-apply-envelope-v3" if private_bindings is not None else "operator-benefit-apply-envelope-v1",
        "action": action,
        "batch_id": canonical_batch_id,
        "bundle": bundle,
        "transitions": transitions,
        **({"private_bindings": private_bindings} if private_bindings is not None else {}),
    }
    envelope_text = canonical_json_bytes(envelope).decode("utf-8")
    sha256s = {name: hashlib.sha256(raw[name]).hexdigest() for name in _ARTIFACTS}
    arguments = (
        request_key, envelope_text, sha256s[_ARTIFACTS[0]], sha256s[_ARTIFACTS[1]],
        sha256s[_ARTIFACTS[2]], sha256s[_ARTIFACTS[3]],
    )
    return ApplyEnvelope(envelope, sha256s, arguments)
