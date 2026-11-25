"""Losslessly transform verified Task 5 artifacts into the raw apply RPC envelope."""
from __future__ import annotations

from dataclasses import dataclass
import hashlib
import json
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
_TASK5_POLICY = (
    tuple(_TASK5_IMPORT_INVENTORY),
    _TASK5_IMPORT_SCHEMA_VERSION,
    _TASK5_IMPORT_CONTRACT_SHA256,
)


class ApplyEnvelopeError(ValueError):
    def __init__(self, reason: str):
        self.reason = reason
        super().__init__(f"apply-envelope:{reason}")


def _reject(reason: str) -> NoReturn:
    raise ApplyEnvelopeError(reason) from None


def _canonical_line(value: object) -> bytes:
    return canonical_json_bytes(value) + b"\n"


def _read_exact_bundle(root: Path) -> tuple[dict[str, bytes], dict[str, object]]:
    try:
        inventory, schema_version, contract_sha256 = _TASK5_POLICY
        raw = _read_task5_import(root)
        if frozenset(raw) != frozenset(inventory):
            _reject("artifact-inventory")
        expected_sums = b"".join(
            f"{hashlib.sha256(raw[name]).hexdigest()}  {name}\n".encode("ascii")
            for name in sorted(_ARTIFACTS, key=lambda value: value.encode("utf-8"))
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
    except ApplyEnvelopeError:
        raise
    except _Task5ImportError:
        _reject("artifact-inventory")
    except (OSError, UnicodeError, ValueError, TypeError, json.JSONDecodeError):
        _reject("artifact-invalid")
    if batch.get("schema_version") != schema_version or batch.get("import_contract_sha256") != contract_sha256:
        _reject("artifact-contract")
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
    envelope = {
        "schema_version": "operator-benefit-apply-envelope-v1",
        "action": action,
        "batch_id": canonical_batch_id,
        "bundle": bundle,
        "transitions": transitions,
    }
    envelope_text = canonical_json_bytes(envelope).decode("utf-8")
    sha256s = {name: hashlib.sha256(raw[name]).hexdigest() for name in _ARTIFACTS}
    arguments = (
        request_key, envelope_text, sha256s[_ARTIFACTS[0]], sha256s[_ARTIFACTS[1]],
        sha256s[_ARTIFACTS[2]], sha256s[_ARTIFACTS[3]],
    )
    return ApplyEnvelope(envelope, sha256s, arguments)
