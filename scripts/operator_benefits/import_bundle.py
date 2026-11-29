"""Public-only operator-benefit import bundle builder and verifier."""
from __future__ import annotations

from dataclasses import dataclass
import errno
import hashlib
import os
from pathlib import Path
import secrets
import stat
from types import MappingProxyType
from typing import NoReturn

from .candidates import (
    MAX_FILE_BYTES as _CANDIDATE_MAX_FILE_BYTES,
    MAX_OUTPUT_BYTES as _CANDIDATE_MAX_OUTPUT_BYTES,
    _publish_no_replace,
    _safe_leaf,
    _safe_parent,
    PriorityV3CandidateInputs, verify_priority_v3_candidate_output, _load_candidate_inputs,
)
from .custody import _close, _open_root, _same_stat
from .schema import canonical_json_bytes, parse_jsonl_bytes
from .review import (
    _REVIEW_INVENTORY,
    _digest,
    _domain,
    _expected as _expected_review,
    _expected_bindings,
    _read_dir,
    _remove_owned_stage,
    _target_absent,
    verify_review_output,
)

_IMPORT_SCHEMA_VERSION = "operator-benefit-import-v1"
_IMPORT_CONTRACT_VERSION = "operator-benefit-public-import-v1"
_IMPORT_INVENTORY = (
    "import-batch.json", "reviewed-items.jsonl", "operator-publications.jsonl",
    "operator-publication-sources.jsonl", "SHA256SUMS",
)
_AUTHORITY_TRANSITIONS = MappingProxyType({
    "official_source_candidate": "official_source_reviewed",
    "operator_review_candidate": "operator_reviewed",
})
_MAX_SOURCES_PER_PUBLICATION = 8
_MAX_REVIEW_DECISIONS = 1000
_MAX_CANDIDATE_SOURCE_ROWS = 8000
_IMPORT_MAX_FILE_BYTES = _CANDIDATE_MAX_FILE_BYTES
_IMPORT_MAX_AGGREGATE_BYTES = _CANDIDATE_MAX_OUTPUT_BYTES
_IMPORT_MAX_ENTRIES = len(_IMPORT_INVENTORY)
_IMPORT_MAX_DEPTH = 1
_FORBIDDEN_PUBLIC_TOKENS = (
    b'"quote"', b'"body"', b'"private_origin"', b'"eligibility_note"', b'"business_number"',
    b'"representative"', b'"open_date"', b"file://", b"/home/", b"/Users/",
)
_IMPORT_CONTRACT_BYTES = canonical_json_bytes({
    "schema_version": _IMPORT_SCHEMA_VERSION,
    "authority_transition": dict(_AUTHORITY_TRANSITIONS),
    "inventory": list(_IMPORT_INVENTORY),
    "approved_only": True,
    "max_sources_per_publication": _MAX_SOURCES_PER_PUBLICATION,
})
_IMPORT_CONTRACT_SHA256 = hashlib.sha256(_IMPORT_CONTRACT_BYTES).hexdigest()

# Immutable compatibility snapshots; runtime never consults these aliases.
SCHEMA_VERSION = _IMPORT_SCHEMA_VERSION
IMPORT_CONTRACT_VERSION = _IMPORT_CONTRACT_VERSION
IMPORT_INVENTORY = _IMPORT_INVENTORY
FORBIDDEN = _FORBIDDEN_PUBLIC_TOKENS
IMPORT_CONTRACT_BYTES = _IMPORT_CONTRACT_BYTES
IMPORT_CONTRACT_SHA256 = _IMPORT_CONTRACT_SHA256


class ImportError(ValueError):
    def __init__(self, reason: str):
        self.reason = reason
        super().__init__(f"import:{reason}")


def _reject(reason: str) -> NoReturn:
    raise ImportError(reason) from None


def _jsonl(rows):
    return b"".join(canonical_json_bytes(row) + b"\n" for row in rows)


def _review_inventory(receipt_dir):
    payloads = _read_dir(receipt_dir, _REVIEW_INVENTORY)
    descriptors = [{"filename": name, "byte_count": len(payloads[name]),
                    "sha256": hashlib.sha256(payloads[name]).hexdigest()}
                   for name in _REVIEW_INVENTORY]
    return payloads, _digest(_domain("inventory"), descriptors)


def _expected(*, candidate_dir, candidate_inputs, decision_path, decision_sha256,
              producer_id, reviewer_id, reviewed_at, receipt_dir):
    if isinstance(candidate_inputs, PriorityV3CandidateInputs):
        return _expected_v3_import(candidate_dir, candidate_inputs, decision_path, decision_sha256, producer_id, reviewer_id, reviewed_at, receipt_dir)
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
        decisions = parse_jsonl_bytes(
            expected_review_payloads["reviewed-decisions.jsonl"],
            max_rows=_MAX_REVIEW_DECISIONS,
        )
    except ValueError:
        _reject("review-authority")
    _, candidate_payloads, _, candidate_inventory, bindings = _expected_bindings(candidate_dir, candidate_inputs)
    try:
        links = parse_jsonl_bytes(
            candidate_payloads["operator-publication-sources.jsonl"],
            max_rows=_MAX_CANDIDATE_SOURCE_ROWS,
        )
        registry = parse_jsonl_bytes(
            candidate_payloads["source-registry.jsonl"],
            max_rows=_MAX_CANDIDATE_SOURCE_ROWS,
        )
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
    for decision in decisions:
        publication, source_binding_digest, reviewed_candidate_digest = binding_by_id[decision["candidate_id"]]
        decision_digest = _digest(_domain("decision"), decision)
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
            "import_schema_version": _IMPORT_SCHEMA_VERSION,
        }
        final_authority = _AUTHORITY_TRANSITIONS[publication["source_eligibility"]]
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
        if not (1 <= len(linked) <= _MAX_SOURCES_PER_PUBLICATION):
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
        "schema_version": _IMPORT_SCHEMA_VERSION,
        "import_contract_version": _IMPORT_CONTRACT_VERSION,
        "import_contract_sha256": _IMPORT_CONTRACT_SHA256,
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
        if any(token in raw for token in _FORBIDDEN_PUBLIC_TOKENS):
            _reject("private-content")
    payloads["SHA256SUMS"] = b"".join(
        f"{hashlib.sha256(payloads[name]).hexdigest()}  {name}\n".encode("ascii")
        for name in sorted(payloads, key=lambda item: item.encode("utf-8"))
    )
    return payloads, counts


def _read_import(root, inventory=_IMPORT_INVENTORY):
    """Return bytes from the exact immutable, bounded Task 5 import tree."""
    root_fd = None
    descriptors = {}
    payloads = {}
    failed = False
    try:
        root_fd = _open_root(root)
        expected = frozenset(inventory)
        if (
            len(expected) != len(inventory)
            or _IMPORT_MAX_DEPTH != 1
            or any("/" in name or name in {"", ".", ".."} for name in expected)
        ):
            _reject("output-inventory")

        # Reconcile the complete flat tree and all byte ceilings before any
        # payload allocation. Consuming one entry past the cap fails closed.
        preflight = {}
        aggregate = 0
        with os.scandir(root_fd) as entries:
            for entry in entries:
                if len(preflight) == len(inventory):
                    _reject("output-inventory")
                name = entry.name
                if name not in expected or name in preflight:
                    _reject("output-inventory")
                info = entry.stat(follow_symlinks=False)
                if (
                    not stat.S_ISREG(info.st_mode)
                    or info.st_nlink != 1
                    or info.st_size < 0
                    or info.st_size > _IMPORT_MAX_FILE_BYTES
                ):
                    _reject("output-inventory")
                aggregate += info.st_size
                if aggregate > _IMPORT_MAX_AGGREGATE_BYTES:
                    _reject("output-inventory")
                preflight[name] = info
        if frozenset(preflight) != expected:
            _reject("output-inventory")

        identities = {}
        flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
        for name in inventory:
            fd = None
            try:
                fd = os.open(name, flags, dir_fd=root_fd)
                before = os.fstat(fd)
                named = os.stat(name, dir_fd=root_fd, follow_symlinks=False)
                if (
                    not _same_stat(preflight[name], before)
                    or not _same_stat(before, named)
                    or not stat.S_ISREG(before.st_mode)
                    or before.st_nlink != 1
                ):
                    _reject("output-inventory")
                chunks = []
                remaining = _IMPORT_MAX_FILE_BYTES + 1
                while remaining:
                    chunk = os.read(fd, min(65536, remaining))
                    if not chunk:
                        break
                    chunks.append(chunk)
                    remaining -= len(chunk)
                data = b"".join(chunks)
                after = os.fstat(fd)
                named_after = os.stat(name, dir_fd=root_fd, follow_symlinks=False)
                if (
                    len(data) != before.st_size
                    or len(data) > _IMPORT_MAX_FILE_BYTES
                    or not _same_stat(before, after)
                    or not _same_stat(before, named_after)
                ):
                    _reject("output-inventory")
                payloads[name] = data
                identities[name] = before
                descriptors[name] = fd
                fd = None
            finally:
                _close(fd)

        # Inventory again only after every expected payload has been read. Keep
        # each byte-bearing descriptor pinned so this scan cannot bless a path
        # replacement that was not the source of the returned bytes.
        postflight = {}
        aggregate = 0
        with os.scandir(root_fd) as entries:
            for entry in entries:
                if len(postflight) == len(inventory):
                    _reject("output-inventory")
                name = entry.name
                if name not in expected or name in postflight:
                    _reject("output-inventory")
                info = entry.stat(follow_symlinks=False)
                if (
                    not stat.S_ISREG(info.st_mode)
                    or info.st_nlink != 1
                    or info.st_size < 0
                    or info.st_size > _IMPORT_MAX_FILE_BYTES
                ):
                    _reject("output-inventory")
                aggregate += info.st_size
                if aggregate > _IMPORT_MAX_AGGREGATE_BYTES:
                    _reject("output-inventory")
                postflight[name] = info
        if frozenset(postflight) != expected:
            _reject("output-inventory")

        for name in inventory:
            identity = identities[name]
            pinned = os.fstat(descriptors[name])
            named = os.stat(name, dir_fd=root_fd, follow_symlinks=False)
            if (
                not _same_stat(identity, pinned)
                or not _same_stat(identity, named)
                or not _same_stat(identity, postflight[name])
            ):
                _reject("output-inventory")
    except ImportError:
        raise
    except (OSError, TypeError, ValueError):
        failed = True
    finally:
        for descriptor in descriptors.values():
            _close(descriptor)
        _close(root_fd)
    if failed:
        _reject("output-inventory")
    return payloads


def _publish(payloads, output_parent, output_leaf, post_verify):
    inventory = tuple(payloads)
    parent, leaf = _safe_parent(output_parent), _safe_leaf(output_leaf)
    target = parent / leaf
    if target.exists() or target.is_symlink(): _reject("output-exists")
    stage_name = f".{leaf}.stage-{os.getpid()}-{secrets.token_hex(8)}"
    stage = parent / stage_name
    parent_fd = stage_fd = None
    stage_identity = None
    renamed = False
    try:
        parent_fd = os.open(parent, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
        os.mkdir(stage_name, 0o700, dir_fd=parent_fd)
        stage_info = os.stat(stage_name, dir_fd=parent_fd, follow_symlinks=False)
        stage_identity = (stage_info.st_dev, stage_info.st_ino)
        stage_fd = os.open(stage_name, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0)
                           | getattr(os, "O_NOFOLLOW", 0), dir_fd=parent_fd)
        for name in inventory:
            fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=stage_fd)
            try:
                view = memoryview(payloads[name]); written = 0
                while written < len(view): written += os.write(fd, view[written:])
                os.fsync(fd)
            finally: os.close(fd)
        os.fsync(stage_fd)
        _close(stage_fd); stage_fd = None
        if _read_import(stage, inventory) != payloads: _reject("staging")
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
                _remove_owned_stage(parent_fd, stage_name, stage_identity, inventory)
            if not _target_absent(parent_fd, leaf) or not _target_absent(parent_fd, stage_name):
                raise OSError("rollback absence not confirmed")
        except BaseException:
            _reject("indeterminate")
        if isinstance(error, ImportError): raise
        if isinstance(error, OSError):
            if error.errno == errno.EEXIST: _reject("output-exists")
            _reject("publish")
        raise
    finally:
        _close(stage_fd)
        _close(parent_fd)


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
    _publish(payloads, output_parent, output_leaf, lambda target: verify_import_output(
        candidate_dir=candidate_dir, candidate_inputs=candidate_inputs,
        decision_path=decision_path, decision_sha256=decision_sha256,
        producer_id=producer_id, reviewer_id=reviewer_id,
        reviewed_at=reviewed_at, receipt_dir=receipt_dir,
        import_dir=target,
    ))
    return ImportResult(hashlib.sha256(payloads["import-batch.json"]).hexdigest(), counts)


def verify_import_output(*, candidate_dir, candidate_inputs, decision_path, decision_sha256,
                         producer_id, reviewer_id, reviewed_at, receipt_dir, import_dir):
    expected, counts = _expected(candidate_dir=candidate_dir, candidate_inputs=candidate_inputs,
                                 decision_path=decision_path, decision_sha256=decision_sha256,
                                 producer_id=producer_id, reviewer_id=reviewer_id,
                                 reviewed_at=reviewed_at, receipt_dir=receipt_dir)
    actual = _read_import(import_dir, tuple(expected))
    if actual != expected: _reject("authority-mismatch")
    return ImportResult(hashlib.sha256(actual["import-batch.json"]).hexdigest(), counts)


def _expected_v3_import(candidate_dir, inputs, decision_path, decision_sha256, producer_id, reviewer_id, reviewed_at, receipt_dir):
    from . import evidence_v3_schema as v3
    from .custody import reopen_priority_v3_authority
    verify_review_output(candidate_dir=candidate_dir, candidate_inputs=inputs,
        decision_path=decision_path, decision_sha256=decision_sha256, producer_id=producer_id,
        reviewer_id=reviewer_id, reviewed_at=reviewed_at, receipt_dir=receipt_dir)
    review, receipt = _expected_review(candidate_dir, inputs, decision_path, decision_sha256,
                                       producer_id, reviewer_id, reviewed_at)
    actual, review_inventory = _review_inventory(receipt_dir)
    if actual != review:
        _reject('review-authority')
    verified = verify_priority_v3_candidate_output(candidate_dir, inputs)
    events = v3.parse_canonical_jsonl(verified['payloads']['candidate-events.jsonl'])
    decisions = v3.parse_canonical_jsonl(review['reviewed-decisions.jsonl'])
    custody = _load_candidate_inputs(inputs.candidate_inputs)
    source_by_id = {row.source_binding_id: row for row in custody.source_records}
    items, publications, sources, envelopes = [], [], [], []
    for event, decision in zip(events, decisions):
        if decision['decision'] != 'approved':
            continue
        registry, _, pins = reopen_priority_v3_authority(inputs.authority, event['v3_binding_id'])
        if any(event[key] != pins[key] or decision[key] != pins[key] for key in v3.PINS):
            _reject('authority-mismatch')
        source = source_by_id[event['source_binding_id']]
        common = {'candidate_inventory_sha256': receipt['candidate_inventory_sha256'],
                  'reviewed_candidate_digest': decision['reviewed_candidate_digest'],
                  'source_registry_input_sha256': inputs.candidate_inputs.pins.source_registry_sha256,
                  'source_binding_digest': decision['source_binding_digest'],
                  'decision_digest': _digest(_domain('decision'), decision),
                  'decision_input_sha256': decision_sha256,
                  'reviewer_receipt_sha256': hashlib.sha256(review['reviewer-receipt.json']).hexdigest(),
                  'review_inventory_sha256': review_inventory, 'producer_id': producer_id,
                  'reviewer_id': reviewer_id, 'reviewed_at': reviewed_at,
                  'import_schema_version': 'operator-benefit-public-import-v1', **pins}
        v3.validate_envelope(common)
        envelopes.append(common)
        items.append({'candidate_id': event['candidate_id'], 'category': event['category'],
                      'currentness': decision['currentness'], 'limitation_codes': decision['limitation_codes'],
                      'final_authority': 'official_source_reviewed'})
        publications.append({'candidate_id': event['candidate_id'], 'company_id': event['company_id'],
             'category_id': event['category'], 'title': event['public_paraphrase'],
             'description': event['public_paraphrase'], 'eligibility_text': 'Not specified', 'condition_text': 'Not specified',
             'currentness': decision['currentness'], 'limitation_codes': decision['limitation_codes'],
             'authority': 'official_source_reviewed'})
        sources.append({'candidate_id': event['candidate_id'], 'source_id': source.source_binding_id,
             'company_id': source.company_id, 'url': source.url, 'source_kind': registry['source_kind'],
             'ownership_scope': registry['ownership_scope'], 'rights_status': registry['rights_status'],
             'record_digest': source.record_digest, 'checked_at': registry['checked_at']})
    for kind, rows in [('reviewed_item', items), ('publication', publications), ('publication_source', sources)]:
        for row in rows:
            v3.validate_public_projection(kind, row)
    counts = {'approved': len(items), 'rejected': len(decisions)-len(items), 'publications': len(publications), 'sources': len(sources)}
    payloads = {'import-batch.json': canonical_json_bytes({'schema_version':'operator-benefit-import-v3', 'counts': counts}) + b'\n',
                'reviewed-items.jsonl': _jsonl(items), 'operator-publications.jsonl': _jsonl(publications),
                'operator-publication-sources.jsonl': _jsonl(sources), 'private-envelope.jsonl': _jsonl(envelopes)}
    payloads['SHA256SUMS'] = b''.join(f"{hashlib.sha256(payloads[name]).hexdigest()}  {name}\n".encode('ascii') for name in sorted(payloads))
    return payloads, counts
