"""Deterministic, pending-only operator-benefit candidate compilation.

Candidate identities are UUID-shaped SHA-256 derivations over the domain
``operator-benefit-proposition-v1\\0`` and canonical JSON of company, category,
action, scope, and conditions. Canonical text validates Unicode scalar values,
collapses only ASCII whitespace (U+0009..U+000D and U+0020), and never applies
Unicode normalization or locale rules. Source IDs remain the Task 3
company+URL binding IDs, whose independent domain is documented in schema.py.
"""

from __future__ import annotations

from dataclasses import dataclass
import ctypes
import errno
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import stat
from typing import NoReturn
import uuid

from .custody import (
    CustodyError,
    CustodyPins,
    MAX_ROWS,
    _close,
    _open_root,
    load_retained_custody,
)
from .schema import (
    SchemaError,
    canonical_json_bytes,
    classify_source_eligibility,
    expected_source_binding_id,
    parse_json_bytes,
    parse_jsonl_bytes,
    validate_source_record,
)


SCHEMA_VERSION = "operator-benefit-candidate-v1"
COMPILER_CONTRACT_VERSION = "operator-benefit-candidate-compiler-v1"
STATUS = "pending_independent_review"
CATEGORIES = ("leave", "family", "health", "growth", "housing", "commute", "remote", "retirement", "meals", "inclusion")
INVENTORY = (
    "candidate.json",
    "operator-publications.jsonl",
    "operator-publication-sources.jsonl",
    "source-registry.jsonl",
    "exclusions.json",
    "SHA256SUMS",
)
ARTIFACT_NAMES = INVENTORY[1:5]
MAX_PUBLICATIONS = 1000
MAX_SOURCES = 8000
MAX_EXCLUSIONS = 1000
MAX_FILE_BYTES = 4 * 1024 * 1024
MAX_OUTPUT_BYTES = 12 * 1024 * 1024
MAX_SOURCES_PER_PUBLICATION = 8
ASCII_WHITESPACE = frozenset(" \t\n\v\f\r")
ECMASCRIPT_TRIM_CHARACTERS = frozenset(
    "\u0009\u000a\u000b\u000c\u000d\u0020\u00a0\u1680"
    "\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a"
    "\u2028\u2029\u202f\u205f\u3000\ufeff"
)
PUBLICATION_KEYS = frozenset({
    "candidate_id", "status", "company_id", "category_id", "title", "description",
    "eligibility_text", "condition_text", "source_eligibility", "currentness",
    "limitation_codes",
})
PUBLICATION_SOURCE_KEYS = frozenset({"candidate_id", "source_id"})
REGISTRY_KEYS = frozenset({
    "source_binding_id", "company_id", "url", "source_kind", "ownership_scope",
    "rights_status", "record_digest", "checked_at",
})
EXCLUSION_KEYS = frozenset({"record_id", "reason_code"})
REASON_CODES = frozenset({
    "producer_ineligible", "unknown_category", "source_ineligible", "blank_statement",
    "oversized_statement", "category_or_title_only", "generic_statement",
    "unsafe_statement", "unsafe_source", "verbatim_quote_not_permitted", "compound_statement",
    "untrimmed_statement", "grouped_source_limit",
})
_GENERIC_RE = re.compile(
    r"(?:\bwelfare\b|\bculture\b|\bbenefits?\b|search results?|click here|learn more)", re.I
)
_UNSAFE_RE = re.compile(
    r"(?:https?://|file://|(?:^|[\s'\"])/(?:home|Users|var|tmp)/|\b\d{3}-\d{2}-\d{5}\b)", re.I
)
_UNSAFE_SOURCE_RE = re.compile(r"(?:/(?:home|Users|var|tmp)/|\b\d{3}-\d{2}-\d{5}\b)", re.I)
_COMPOUND_RE = re.compile(
    r"\b(?:provides?|offers?|pays?|reimburses?|grants?)\b[^.!?]{0,180}\band\b[^.!?]{0,100}\b(?:provides?|offers?|pays?|reimburses?|grants?|costs?|allowance|stipend)\b",
    re.I,
)
CONTRACT = {
    "categories": list(CATEGORIES),
    "candidate_identity_domain": "operator-benefit-proposition-v1",
    "status": STATUS,
    "currentness_matrix": {"unknown": ["currentness_unknown"]},
    "source_eligibilities": ["official_source_candidate", "operator_review_candidate"],
    "canonicalization": "unicode-scalars+ecmascript-trim-required+ascii-whitespace-collapse+utf8-byte-sort",
    "max_sources_per_publication": MAX_SOURCES_PER_PUBLICATION,
    "inventory": list(INVENTORY),
}
COMPILER_CONTRACT_SHA256 = hashlib.sha256(canonical_json_bytes(CONTRACT)).hexdigest()


class CandidateError(ValueError):
    """A bounded candidate compiler/verifier rejection."""

    def __init__(self, reason: str):
        self.reason = reason
        super().__init__(f"candidate:{reason}")


def _reject(reason: str) -> NoReturn:
    raise CandidateError(reason) from None


@dataclass(frozen=True)
class CompileResult:
    candidate_sha256: str
    counts: dict[str, int]
    reason_counts: dict[str, int]
    digests: dict[str, str]


@dataclass(frozen=True)
class CandidateInputs:
    """Frozen independent authority needed to reproduce a candidate."""

    retained_root: str | Path
    retained_manifest_path: str | Path
    retained_batch_id: str
    public_leads_path: str | Path
    company_index_path: str | Path
    source_registry_path: str | Path
    pins: CustodyPins


def _scalar_text(value: object, *, minimum: int = 1, maximum: int, max_bytes: int) -> str:
    if not isinstance(value, str) or not (minimum <= len(value) <= maximum):
        _reject("output-schema")
    try:
        encoded = value.encode("utf-8")
    except UnicodeEncodeError:
        _reject("output-schema")
    if len(encoded) > max_bytes:
        _reject("output-schema")
    return value


def canonical_identity_text(value: str) -> str:
    """Canonicalize identity text without Unicode normalization or locale rules."""
    _scalar_text(value, maximum=5000, max_bytes=20000)
    pieces = []
    pending_space = False
    for character in value:
        if character in ASCII_WHITESPACE:
            pending_space = bool(pieces)
        else:
            if pending_space:
                pieces.append(" ")
                pending_space = False
            pieces.append(character)
    return "".join(pieces)


def _candidate_id(company: str, category: str, action: str) -> str:
    proposition = {
        "action": canonical_identity_text(action),
        "category": category,
        "company": company,
        "conditions": None,
        "scope": None,
    }
    hashed = bytearray(hashlib.sha256(
        b"operator-benefit-proposition-v1\0" + canonical_json_bytes(proposition)
    ).digest()[:16])
    hashed[6] = (hashed[6] & 0x0F) | 0x50
    hashed[8] = (hashed[8] & 0x3F) | 0x80
    return str(uuid.UUID(bytes=bytes(hashed)))


def _statement_reason(observation) -> str | None:
    if not observation.claim_eligible:
        return "producer_ineligible"
    if observation.category_guess not in CATEGORIES:
        return "unknown_category"
    if observation.source_eligibility not in {"official_source_candidate", "operator_review_candidate"}:
        return "source_ineligible"
    if _UNSAFE_SOURCE_RE.search(observation.source_url):
        return "unsafe_source"
    statement = observation.statement
    if not isinstance(statement, str) or not statement or not statement.strip(" \t\n\v\f\r"):
        return "blank_statement"
    try:
        encoded = statement.encode("utf-8")
    except UnicodeEncodeError:
        return "oversized_statement"
    if len(statement) > 200 or len(encoded) > 800:
        return "oversized_statement"
    if statement[0] in ECMASCRIPT_TRIM_CHARACTERS or statement[-1] in ECMASCRIPT_TRIM_CHARACTERS:
        return "untrimmed_statement"
    collapsed = canonical_identity_text(statement)
    if _UNSAFE_RE.search(statement):
        return "unsafe_statement"
    if len(collapsed.split(" ")) <= 2:
        return "category_or_title_only"
    if _GENERIC_RE.search(statement):
        return "generic_statement"
    if observation.quote == statement:
        return "verbatim_quote_not_permitted"
    if _COMPOUND_RE.search(collapsed):
        return "compound_statement"
    return None


def _json_line(value: object) -> bytes:
    return canonical_json_bytes(value) + b"\n"


def _jsonl(rows: list[dict]) -> bytes:
    return b"".join(_json_line(row) for row in rows)


def _build(custody) -> tuple[dict[str, bytes], dict[str, int], dict[str, int]]:
    propositions: dict[str, dict] = {}
    proposition_sources: dict[str, set[str]] = {}
    proposition_records: dict[str, list[str]] = {}
    exclusions = []
    reason_counts: dict[str, int] = {}

    for observation in custody.observations:
        reason = _statement_reason(observation)
        if reason is not None:
            reason_counts[reason] = reason_counts.get(reason, 0) + 1
            exclusions.append({"record_id": observation.record_id, "reason_code": reason})
            continue
        candidate_id = _candidate_id(
            observation.company_id, observation.category_guess, observation.statement
        )
        publication = {
            "candidate_id": candidate_id,
            "status": STATUS,
            "company_id": observation.company_id,
            "category_id": observation.category_guess,
            "title": observation.statement,
            "description": observation.statement,
            "eligibility_text": None,
            "condition_text": None,
            "source_eligibility": observation.source_eligibility,
            "currentness": "unknown",
            "limitation_codes": ["currentness_unknown"],
        }
        existing = propositions.get(candidate_id)
        if existing is None:
            propositions[candidate_id] = publication
        else:
            # Canonically equivalent producer-authored forms stay verbatim; the
            # byte-minimal form makes the representative independent of row order.
            eligibility_order = {"official_source_candidate": 0, "operator_review_candidate": 1}
            propositions[candidate_id] = min(
                (existing, publication),
                key=lambda row: (
                    eligibility_order[row["source_eligibility"]],
                    row["description"].encode("utf-8"),
                ),
            )
        proposition_sources.setdefault(candidate_id, set()).add(observation.source_binding_id)
        proposition_records.setdefault(candidate_id, []).append(observation.record_id)

    for candidate_id in sorted(proposition_sources, key=lambda item: item.encode("ascii")):
        if len(proposition_sources[candidate_id]) <= MAX_SOURCES_PER_PUBLICATION:
            continue
        propositions.pop(candidate_id, None)
        proposition_sources.pop(candidate_id)
        for record_id in proposition_records[candidate_id]:
            exclusions.append({"record_id": record_id, "reason_code": "grouped_source_limit"})
            reason_counts["grouped_source_limit"] = reason_counts.get("grouped_source_limit", 0) + 1

    category_order = {category: index for index, category in enumerate(CATEGORIES)}
    publications = sorted(
        propositions.values(),
        key=lambda row: (
            row["company_id"].encode("utf-8"), category_order[row["category_id"]],
            row["title"].encode("utf-8"), row["candidate_id"].encode("ascii"),
        ),
    )
    publication_sources = sorted(
        (
            {"candidate_id": candidate_id, "source_id": source_id}
            for candidate_id, source_ids in proposition_sources.items()
            for source_id in source_ids
        ),
        key=lambda row: (row["candidate_id"].encode("ascii"), row["source_id"].encode("ascii")),
    )
    used_ids = {row["source_id"] for row in publication_sources}
    registry = [
        {
            "source_binding_id": row.source_binding_id,
            "company_id": row.company_id,
            "url": row.url,
            "source_kind": row.source_kind,
            "ownership_scope": row.ownership_scope,
            "rights_status": row.rights_status,
            "record_digest": row.record_digest,
            "checked_at": row.checked_at,
        }
        for row in custody.source_records if row.source_binding_id in used_ids
    ]
    registry.sort(key=lambda row: row["source_binding_id"].encode("ascii"))
    exclusions.sort(key=lambda row: row["record_id"].encode("utf-8"))
    reason_counts = dict(sorted(reason_counts.items(), key=lambda item: item[0].encode("ascii")))

    counts = {
        "input_records": len(custody.observations),
        "publications": len(publications),
        "publication_sources": len(publication_sources),
        "registry_sources": len(registry),
        "exclusions": len(exclusions),
    }
    if (
        counts["input_records"] > MAX_ROWS or counts["publications"] > MAX_PUBLICATIONS
        or counts["publication_sources"] > MAX_SOURCES or counts["registry_sources"] > MAX_SOURCES
        or counts["exclusions"] > MAX_EXCLUSIONS
    ):
        _reject("record-bounds")

    payloads = {
        "operator-publications.jsonl": _jsonl(publications),
        "operator-publication-sources.jsonl": _jsonl(publication_sources),
        "source-registry.jsonl": _jsonl(registry),
        "exclusions.json": _json_line({
            "schema_version": SCHEMA_VERSION,
            "reason_counts": reason_counts,
            "records": exclusions,
        }),
    }
    return payloads, counts, reason_counts


def _manifest(custody, payloads: dict[str, bytes], counts: dict[str, int]) -> bytes:
    artifacts = []
    row_counts = {
        "operator-publications.jsonl": counts["publications"],
        "operator-publication-sources.jsonl": counts["publication_sources"],
        "source-registry.jsonl": counts["registry_sources"],
        "exclusions.json": counts["exclusions"],
    }
    for name in sorted(payloads, key=lambda item: item.encode("utf-8")):
        raw = payloads[name]
        artifacts.append({
            "filename": name,
            "byte_count": len(raw),
            "row_count": row_counts[name],
            "sha256": hashlib.sha256(raw).hexdigest(),
        })
    value = {
        "schema_version": SCHEMA_VERSION,
        "status": STATUS,
        "compiler_contract_version": COMPILER_CONTRACT_VERSION,
        "compiler_contract_sha256": COMPILER_CONTRACT_SHA256,
        "input_authority_digests": {
            "retained_manifest_sha256": custody.retained_manifest_sha256,
            "public_leads_sha256": custody.public_leads_sha256,
            "company_index_sha256": custody.company_index_sha256,
            "source_registry_sha256": custody.source_registry_sha256,
        },
        "retained_inventory_sha256": [
            {"path": path, "sha256": sha256} for path, sha256 in custody.inventory_sha256
        ],
        "counts": counts,
        "artifacts": artifacts,
    }
    return _json_line(value)


def _complete_payloads(custody):
    payloads, counts, reasons = _build(custody)
    payloads["candidate.json"] = _manifest(custody, payloads, counts)
    checksum_lines = []
    for name in sorted(payloads, key=lambda item: item.encode("utf-8")):
        checksum_lines.append(
            f"{hashlib.sha256(payloads[name]).hexdigest()}  {name}\n".encode("ascii")
        )
    payloads["SHA256SUMS"] = b"".join(checksum_lines)
    if any(len(raw) > MAX_FILE_BYTES for raw in payloads.values()) or sum(map(len, payloads.values())) > MAX_OUTPUT_BYTES:
        _reject("output-bounds")
    return payloads, counts, reasons


def _safe_parent(path) -> Path:
    descriptor = None
    try:
        raw = os.fspath(path)
        descriptor = _open_root(raw)
        info = os.fstat(descriptor)
        path_info = os.lstat(raw)
    except (CustodyError, OSError, TypeError, ValueError):
        _reject("output-parent")
    finally:
        _close(descriptor)
    if (
        not stat.S_ISDIR(info.st_mode) or stat.S_ISLNK(path_info.st_mode)
        or info.st_dev != path_info.st_dev or info.st_ino != path_info.st_ino
        or info.st_uid != os.geteuid() or info.st_mode & 0o077
    ):
        _reject("output-parent")
    return Path(raw)


def _safe_leaf(value: object) -> str:
    if not isinstance(value, str) or not value or len(value.encode("utf-8", "strict")) > 200:
        _reject("output-leaf")
    if value in {".", ".."} or "/" in value or "\\" in value or "\0" in value:
        _reject("output-leaf")
    return value


def _publish_no_replace(source: Path, target: Path) -> None:
    """Publish a directory with Linux renameat2(RENAME_NOREPLACE)."""
    libc = ctypes.CDLL(None, use_errno=True)
    renameat2 = getattr(libc, "renameat2", None)
    if renameat2 is None:
        raise OSError(errno.ENOSYS, "renameat2 unavailable")
    renameat2.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
    result = renameat2(-100, os.fsencode(source), -100, os.fsencode(target), 1)
    if result != 0:
        code = ctypes.get_errno()
        raise OSError(code, os.strerror(code))


def _rename_leaf_no_replace(parent_fd: int, source: str, target: str) -> None:
    """Rename one owned leaf without replacing a cooperating publisher's leaf."""
    libc = ctypes.CDLL(None, use_errno=True)
    renameat2 = getattr(libc, "renameat2", None)
    if renameat2 is None:
        raise OSError(errno.ENOSYS, "renameat2 unavailable")
    renameat2.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
    result = renameat2(parent_fd, os.fsencode(source), parent_fd, os.fsencode(target), 1)
    if result != 0:
        code = ctypes.get_errno()
        raise OSError(code, os.strerror(code))


def _fsync_parent(parent: Path) -> None:
    parent_fd = os.open(parent, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
    try:
        os.fsync(parent_fd)
    finally:
        os.close(parent_fd)


def _remove_owned_stage(parent: Path, stage: Path) -> None:
    """Durably remove one generated flat stage through its parent descriptor."""
    parent_fd = None
    stage_fd = None
    try:
        parent_fd = os.open(parent, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
        try:
            stage_info = os.stat(stage.name, dir_fd=parent_fd, follow_symlinks=False)
        except FileNotFoundError:
            os.fsync(parent_fd)
            return
        if not stat.S_ISDIR(stage_info.st_mode):
            raise OSError(errno.ENOTDIR, "stage is not a directory")
        stage_fd = os.open(
            stage.name,
            os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0),
            dir_fd=parent_fd,
        )
        opened_info = os.fstat(stage_fd)
        if (opened_info.st_dev, opened_info.st_ino) != (stage_info.st_dev, stage_info.st_ino):
            raise OSError(errno.ESTALE, "stage changed during cleanup")
        names = set()
        with os.scandir(stage_fd) as iterator:
            for entry in iterator:
                if entry.name in names or entry.name not in INVENTORY:
                    raise OSError(errno.ENOTEMPTY, "unexpected stage member")
                info = entry.stat(follow_symlinks=False)
                if not stat.S_ISREG(info.st_mode):
                    raise OSError(errno.EINVAL, "stage member is not a regular file")
                names.add(entry.name)
        for name in INVENTORY:
            if name in names:
                os.unlink(name, dir_fd=stage_fd)
        os.fsync(stage_fd)
        os.close(stage_fd)
        stage_fd = None
        os.rmdir(stage.name, dir_fd=parent_fd)
        os.fsync(parent_fd)
        try:
            os.stat(stage.name, dir_fd=parent_fd, follow_symlinks=False)
        except FileNotFoundError:
            return
        raise OSError(errno.EEXIST, "stage removal not confirmed")
    finally:
        _close(stage_fd)
        _close(parent_fd)


def _leaf_has_identity(parent: Path, leaf: str, identity: tuple[int, int]) -> bool:
    parent_fd = None
    try:
        parent_fd = os.open(parent, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
        try:
            info = os.stat(leaf, dir_fd=parent_fd, follow_symlinks=False)
        except FileNotFoundError:
            return False
        return stat.S_ISDIR(info.st_mode) and (info.st_dev, info.st_ino) == identity
    finally:
        _close(parent_fd)


def _write_private_stage(parent: Path, leaf: str, payloads: dict[str, bytes]) -> Path:
    stage = parent / f".{leaf}.stage-{os.getpid()}-{secrets.token_hex(8)}"
    try:
        os.mkdir(stage, 0o700)
        for name in INVENTORY:
            raw = payloads[name]
            fd = os.open(stage / name, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            try:
                written = 0
                while written < len(raw):
                    written += os.write(fd, raw[written:])
                os.fsync(fd)
            finally:
                os.close(fd)
        directory_fd = os.open(stage, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
        try:
            os.fsync(directory_fd)
        finally:
            os.close(directory_fd)
        return stage
    except (OSError, ValueError):
        try:
            _remove_owned_stage(parent, stage)
        except BaseException:
            _reject("indeterminate")
        _reject("staging")
    except BaseException:
        try:
            _remove_owned_stage(parent, stage)
        except BaseException:
            _reject("indeterminate")
        raise


def _load_candidate_inputs(inputs: CandidateInputs):
    if not isinstance(inputs, CandidateInputs) or not isinstance(inputs.pins, CustodyPins):
        _reject("input-pins")
    try:
        expected_manifest = os.path.abspath(
            os.path.join(os.fspath(inputs.retained_root), "retained-manifest.json")
        )
        supplied_manifest = os.path.abspath(os.fspath(inputs.retained_manifest_path))
    except (OSError, TypeError, ValueError):
        _reject("manifest-path")
    if supplied_manifest != expected_manifest:
        _reject("manifest-path")
    try:
        return load_retained_custody(
            inputs.retained_root,
            retained_batch_id=inputs.retained_batch_id,
            pins=inputs.pins,
            public_leads_path=inputs.public_leads_path,
            company_index_path=inputs.company_index_path,
            source_registry_path=inputs.source_registry_path,
        )
    except CustodyError as error:
        _reject(error.reason)


def compile_candidates(
    *, retained_root, retained_manifest_path, retained_batch_id: str,
    public_leads_path, company_index_path, source_registry_path, pins: CustodyPins,
    output_parent=None, output_leaf=None, dry_run: bool = False,
) -> CompileResult:
    """Compile and optionally atomically publish one immutable candidate directory."""
    inputs = CandidateInputs(
        retained_root=retained_root,
        retained_manifest_path=retained_manifest_path,
        retained_batch_id=retained_batch_id,
        public_leads_path=public_leads_path,
        company_index_path=company_index_path,
        source_registry_path=source_registry_path,
        pins=pins,
    )
    custody = _load_candidate_inputs(inputs)
    payloads, counts, reasons = _complete_payloads(custody)
    digests = {
        name: hashlib.sha256(payloads[name]).hexdigest()
        for name in sorted(payloads, key=lambda item: item.encode("utf-8"))
    }
    result = CompileResult(digests["candidate.json"], counts, reasons, digests)
    if dry_run:
        print(json.dumps({
            "schema_version": SCHEMA_VERSION,
            "status": STATUS,
            "counts": counts,
            "reason_counts": reasons,
            "digests": digests,
        }, sort_keys=True, separators=(",", ":")))
        return result

    parent = _safe_parent(output_parent)
    leaf = _safe_leaf(output_leaf)
    target = parent / leaf
    if target.exists() or target.is_symlink():
        _reject("output-exists")
    stage = _write_private_stage(parent, leaf, payloads)
    stage_identity = None
    renamed = False
    try:
        stage_info = os.stat(stage, follow_symlinks=False)
        stage_identity = (stage_info.st_dev, stage_info.st_ino)
        # Validate exact staged bytes before the single publication commit.
        verify_candidate_output(stage, inputs)
        _publish_no_replace(stage, target)
        renamed = True
        _fsync_parent(parent)
    except BaseException as error:
        if stage_identity is not None and not renamed:
            try:
                renamed = _leaf_has_identity(parent, target.name, stage_identity)
            except BaseException:
                _reject("indeterminate")
        if renamed:
            parent_fd = None
            try:
                parent_fd = os.open(parent, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
                _rename_leaf_no_replace(parent_fd, target.name, stage.name)
            except BaseException:
                _reject("indeterminate")
            finally:
                _close(parent_fd)
            try:
                _fsync_parent(parent)
            except BaseException:
                _reject("indeterminate")
        try:
            _remove_owned_stage(parent, stage)
        except BaseException:
            _reject("indeterminate")
        if isinstance(error, CandidateError):
            raise
        if isinstance(error, OSError):
            if not renamed and error.errno == errno.EEXIST:
                _reject("output-exists")
            _reject("publish")
        raise
    return result


def _parse_json(data: bytes):
    try:
        return parse_json_bytes(data)
    except ValueError:
        _reject("output-json")


def _parse_jsonl(data: bytes):
    if not data:
        return []
    try:
        return parse_jsonl_bytes(data, max_rows=MAX_SOURCES)
    except ValueError:
        _reject("output-json")


def _read_output(root) -> dict[str, bytes]:
    root_fd = None
    try:
        root_fd = _open_root(root)
        names = set()
        with os.scandir(root_fd) as iterator:
            for entry in iterator:
                if len(names) >= len(INVENTORY) or entry.name in names:
                    _reject("output-inventory")
                names.add(entry.name)
        if names != set(INVENTORY):
            _reject("output-inventory")
        payloads = {}
        total = 0
        for name in INVENTORY:
            fd = None
            try:
                fd = os.open(
                    name,
                    os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0),
                    dir_fd=root_fd,
                )
                before = os.fstat(fd)
                path_state = os.stat(name, dir_fd=root_fd, follow_symlinks=False)
                if (
                    not stat.S_ISREG(before.st_mode) or before.st_nlink != 1
                    or before.st_ino != path_state.st_ino or before.st_dev != path_state.st_dev
                    or before.st_size > MAX_FILE_BYTES
                ):
                    _reject("output-inventory")
                chunks = []
                remaining = MAX_FILE_BYTES + 1
                while remaining:
                    chunk = os.read(fd, min(65536, remaining))
                    if not chunk:
                        break
                    chunks.append(chunk)
                    remaining -= len(chunk)
                data = b"".join(chunks)
                after = os.fstat(fd)
                if (
                    len(data) != before.st_size or after.st_size != before.st_size
                    or after.st_mtime_ns != before.st_mtime_ns or after.st_ctime_ns != before.st_ctime_ns
                ):
                    _reject("output-inventory")
            finally:
                _close(fd)
            total += len(data)
            if total > MAX_OUTPUT_BYTES:
                _reject("output-bounds")
            payloads[name] = data
        return payloads
    except CandidateError:
        raise
    except (CustodyError, OSError, TypeError, ValueError):
        _reject("output-inventory")
    finally:
        _close(root_fd)


def _validate_publication(row: object) -> dict:
    if not isinstance(row, dict) or set(row) != PUBLICATION_KEYS:
        _reject("publication-schema")
    if row["status"] != STATUS or row["category_id"] not in CATEGORIES:
        _reject("publication-schema")
    if row["currentness"] != "unknown" or row["limitation_codes"] != ["currentness_unknown"]:
        _reject("currentness")
    if row["source_eligibility"] not in {"official_source_candidate", "operator_review_candidate"}:
        _reject("publication-schema")
    if row["eligibility_text"] is not None or row["condition_text"] is not None:
        _reject("publication-schema")
    for key, maximum, byte_max in (
        ("candidate_id", 36, 36), ("company_id", 200, 800),
        ("title", 200, 800), ("description", 5000, 20000),
    ):
        _scalar_text(row[key], maximum=maximum, max_bytes=byte_max)
    try:
        if str(uuid.UUID(row["candidate_id"])) != row["candidate_id"]:
            _reject("publication-schema")
    except (ValueError, AttributeError):
        _reject("publication-schema")
    if row["candidate_id"] != _candidate_id(row["company_id"], row["category_id"], row["description"]):
        _reject("candidate-identity")
    if row["title"] != row["description"] or _UNSAFE_RE.search(row["description"]):
        _reject("private-content")
    if (
        row["title"][0] in ECMASCRIPT_TRIM_CHARACTERS
        or row["title"][-1] in ECMASCRIPT_TRIM_CHARACTERS
    ):
        _reject("publication-schema")
    return row


def _verify_candidate_output(root, inputs: CandidateInputs) -> dict:
    """Independently reopen and verify an immutable candidate directory."""
    custody = _load_candidate_inputs(inputs)
    expected_payloads, expected_counts, expected_reasons = _complete_payloads(custody)
    payloads = _read_output(root)
    if payloads != expected_payloads:
        _reject("authority-mismatch")
    candidate_digest = hashlib.sha256(payloads["candidate.json"]).hexdigest()

    try:
        checksum_lines = payloads["SHA256SUMS"].decode("ascii", "strict").splitlines()
    except UnicodeDecodeError:
        _reject("checksums")
    expected_names = sorted(INVENTORY[:-1], key=lambda item: item.encode("utf-8"))
    if len(checksum_lines) != len(expected_names):
        _reject("checksums")
    for line, name in zip(checksum_lines, expected_names):
        if line != f"{hashlib.sha256(payloads[name]).hexdigest()}  {name}":
            _reject("checksums")

    manifest = _parse_json(payloads["candidate.json"])
    manifest_keys = {
        "schema_version", "status", "compiler_contract_version", "compiler_contract_sha256",
        "input_authority_digests", "retained_inventory_sha256", "counts", "artifacts",
    }
    if not isinstance(manifest, dict) or set(manifest) != manifest_keys:
        _reject("candidate-schema")
    if (
        manifest["schema_version"] != SCHEMA_VERSION or manifest["status"] != STATUS
        or manifest["compiler_contract_version"] != COMPILER_CONTRACT_VERSION
        or manifest["compiler_contract_sha256"] != COMPILER_CONTRACT_SHA256
    ):
        _reject("candidate-schema")
    expected_pins = {
        "retained_manifest_sha256": inputs.pins.retained_manifest_sha256,
        "public_leads_sha256": inputs.pins.public_leads_sha256,
        "company_index_sha256": inputs.pins.company_index_sha256,
        "source_registry_sha256": inputs.pins.source_registry_sha256,
    }
    if manifest["input_authority_digests"] != expected_pins:
        _reject("input-pins")

    publications = [_validate_publication(row) for row in _parse_jsonl(payloads["operator-publications.jsonl"])]
    links = _parse_jsonl(payloads["operator-publication-sources.jsonl"])
    registry = _parse_jsonl(payloads["source-registry.jsonl"])
    exclusions = _parse_json(payloads["exclusions.json"])
    for row in links:
        if not isinstance(row, dict) or set(row) != PUBLICATION_SOURCE_KEYS:
            _reject("source-link-schema")
        _scalar_text(row["candidate_id"], maximum=36, max_bytes=36)
        _scalar_text(row["source_id"], maximum=200, max_bytes=800)
    for row in registry:
        if not isinstance(row, dict) or set(row) != REGISTRY_KEYS:
            _reject("registry-schema")
        try:
            validate_source_record(row)
        except SchemaError:
            _reject("registry-schema")
        if row["source_binding_id"] != expected_source_binding_id(row["company_id"], row["url"]):
            _reject("registry-schema")
    if (
        not isinstance(exclusions, dict)
        or set(exclusions) != {"schema_version", "reason_counts", "records"}
        or exclusions["schema_version"] != SCHEMA_VERSION
        or not isinstance(exclusions["records"], list)
        or not isinstance(exclusions["reason_counts"], dict)
    ):
        _reject("exclusion-schema")
    for row in exclusions["records"]:
        if (
            not isinstance(row, dict) or set(row) != EXCLUSION_KEYS
            or not isinstance(row["reason_code"], str) or row["reason_code"] not in REASON_CODES
            or not isinstance(row["record_id"], str)
        ):
            _reject("exclusion-schema")

    publication_ids = [row["candidate_id"] for row in publications]
    source_ids = [row["source_binding_id"] for row in registry]
    if len(set(publication_ids)) != len(publication_ids) or len(set(source_ids)) != len(source_ids):
        _reject("duplicate-id")
    category_order = {category: index for index, category in enumerate(CATEGORIES)}
    if publications != sorted(
        publications,
        key=lambda row: (
            row["company_id"].encode("utf-8"), category_order[row["category_id"]],
            row["title"].encode("utf-8"), row["candidate_id"].encode("ascii"),
        ),
    ):
        _reject("output-order")
    if source_ids != sorted(source_ids, key=lambda item: item.encode("ascii")):
        _reject("output-order")
    if links != sorted(links, key=lambda row: (row["candidate_id"].encode(), row["source_id"].encode())):
        _reject("output-order")
    if len({(row["candidate_id"], row["source_id"]) for row in links}) != len(links):
        _reject("duplicate-id")
    by_publication = {item for item in publication_ids}
    by_source = {item for item in source_ids}
    if {row["candidate_id"] for row in links} != by_publication or {row["source_id"] for row in links} != by_source:
        _reject("closure")
    registry_by_id = {row["source_binding_id"]: row for row in registry}
    publication_by_id = {row["candidate_id"]: row for row in publications}
    for link in links:
        publication = publication_by_id[link["candidate_id"]]
        source = registry_by_id[link["source_id"]]
        if source["company_id"] != publication["company_id"]:
            _reject("source-rebinding")
    for publication_id, publication in publication_by_id.items():
        linked = [registry_by_id[row["source_id"]] for row in links if row["candidate_id"] == publication_id]
        if not (1 <= len(linked) <= MAX_SOURCES_PER_PUBLICATION):
            _reject("source-bounds")
        if publication["source_eligibility"] not in {
            classify_source_eligibility(source, publication["company_id"], source["url"])
            for source in linked
        }:
            _reject("source-rebinding")

    actual_reasons = {}
    for row in exclusions["records"]:
        actual_reasons[row["reason_code"]] = actual_reasons.get(row["reason_code"], 0) + 1
    actual_reasons = dict(sorted(actual_reasons.items()))
    if exclusions["reason_counts"] != actual_reasons:
        _reject("exclusion-counts")
    counts = {
        # Input cardinality is authority-derived; deduplicated accepted rows cannot
        # be reconstructed from the public projection alone.
        "input_records": expected_counts["input_records"],
        "publications": len(publications),
        "publication_sources": len(links),
        "registry_sources": len(registry),
        "exclusions": len(exclusions["records"]),
    }
    declared_counts = manifest["counts"]
    if (
        not isinstance(declared_counts, dict) or set(declared_counts) != set(counts)
        or any(isinstance(value, bool) or not isinstance(value, int) or value < 0 for value in declared_counts.values())
        or declared_counts["input_records"] < counts["input_records"]
        or declared_counts["input_records"] > MAX_ROWS
        or any(declared_counts[key] != counts[key] for key in counts if key != "input_records")
    ):
        _reject("counts")

    row_counts = {
        "operator-publications.jsonl": len(publications),
        "operator-publication-sources.jsonl": len(links),
        "source-registry.jsonl": len(registry),
        "exclusions.json": len(exclusions["records"]),
    }
    expected_artifacts = []
    for name in sorted(ARTIFACT_NAMES, key=lambda item: item.encode()):
        expected_artifacts.append({
            "filename": name, "byte_count": len(payloads[name]),
            "row_count": row_counts[name], "sha256": hashlib.sha256(payloads[name]).hexdigest(),
        })
    if manifest["artifacts"] != expected_artifacts:
        _reject("artifacts")

    forbidden_tokens = (b'"quote"', b'"body"', b'"eligibility_note"', b'"private_origin"', b"file://", b"/home/", b"/Users/")
    for name in ("operator-publications.jsonl", "operator-publication-sources.jsonl", "source-registry.jsonl"):
        if any(token in payloads[name] for token in forbidden_tokens):
            _reject("private-content")
    if counts != expected_counts or actual_reasons != expected_reasons:
        _reject("authority-mismatch")
    return {"candidate_sha256": candidate_digest, "counts": counts, "reason_counts": actual_reasons}


def verify_candidate_output(root, inputs: CandidateInputs) -> dict:
    """Total public wrapper that exposes only stable, content-free failures."""
    try:
        return _verify_candidate_output(root, inputs)
    except CandidateError:
        raise
    except (OSError, TypeError, ValueError, KeyError, UnicodeError):
        _reject("output-invalid")


@dataclass(frozen=True)
class PriorityV3CandidateInputs:
    """Explicit v3 inputs; v1 candidate compilation retains its original contract."""

    candidate_inputs: CandidateInputs
    authority: object
    paraphrases_path: str | Path
    paraphrases_sha256: str


def compile_priority_v3_candidates(inputs: PriorityV3CandidateInputs, *, output_parent=None,
                                   output_leaf=None, dry_run=False) -> CompileResult:
    """Compile producer-authored paraphrases into a private v3 candidate package."""
    from dataclasses import replace
    from .custody import V3AuthorityInputs, read_strict_bytes, reopen_priority_v3_authority
    from . import evidence_v3_acquisition as acq, evidence_v3_schema as v3
    try:
        if not isinstance(inputs, PriorityV3CandidateInputs) or not isinstance(inputs.authority, V3AuthorityInputs):
            _reject('v3-input')
        v3.require_lower_sha256(inputs.paraphrases_sha256)
        raw = read_strict_bytes(inputs.paraphrases_path)
        if v3.digest(raw) != inputs.paraphrases_sha256:
            _reject('v3-paraphrases')
        rows = v3.parse_canonical_jsonl(raw)
        if not rows or len(rows) > MAX_ROWS:
            _reject('v3-paraphrases')
        observations = {o.record_id: o for o in _load_candidate_inputs(inputs.candidate_inputs).observations}
        events, seen = [], set()
        for item in rows:
            if not isinstance(item, dict) or set(item) != {'record_id', 'public_paraphrase'}:
                _reject('v3-paraphrases')
            record_id = item['record_id']
            if not isinstance(record_id, str) or record_id in seen or record_id not in observations:
                _reject('v3-record')
            seen.add(record_id)
            observation = observations[record_id]
            material = observation.company_id.encode('utf-8') + b'\0' + observation.source_url.encode('utf-8')
            v3_binding = 'binding-' + v3.digest(b'operator-benefit-source-binding-v1\0' + material)
            _, authority_row, pins = reopen_priority_v3_authority(inputs.authority, v3_binding)
            if (authority_row['company_id'] != observation.company_id
                    or authority_row['source_url_sha256'] != hashlib.sha256(observation.source_url.encode()).hexdigest()
                    or observation.statement_sha256 != authority_row['spans']['benefit']['original_sha256']
                    or v3.digest(' '.join(observation.statement.split()).encode('utf-8')) != authority_row['spans']['benefit']['normalized_sha256']):
                _reject('v3-binding')
            paraphrase = item['public_paraphrase']
            if not isinstance(paraphrase, str):
                _reject('v3-paraphrase')
            proposal = replace(observation, statement=paraphrase)
            if (_statement_reason(proposal) is not None
                    or re.search(r'\b(?:and|plus|as well as)\b|[;；]|(?:및|또한|하며)', paraphrase, re.I)):
                _reject('v3-paraphrase')
            # Require an explicit employer action, and reject copied spans even after
            # case, punctuation and whitespace normalization.
            if not re.search(r'\b(?:employer|company|organization)\b.{0,80}\b(?:provides?|offers?|pays?|reimburses?|grants?|covers?|funds?)\b\s+\S+|(?:회사|기업|고용주).{0,80}(?:지원|제공|지급|부담|보조)\s*(?:한다|합니다|해요|하며|하는)', paraphrase, re.I):
                _reject('v3-paraphrase')
            def normalized(text):
                return ''.join(c.casefold() for c in text if c.isalnum())
            candidate_text = normalized(paraphrase)
            for source in (observation.statement, observation.quote):
                if source:
                    original = normalized(source)
                    if original and (candidate_text in original or original in candidate_text):
                        _reject('v3-verbatim')
                    words = re.findall(r'[^\W_]+', source.casefold())
                    candidate_words = re.findall(r'[^\W_]+', paraphrase.casefold())
                    spans = {tuple(words[i:i+5]) for i in range(max(0, len(words)-4))}
                    if any(tuple(candidate_words[i:i+5]) in spans for i in range(max(0, len(candidate_words)-4))):
                        _reject('v3-verbatim')
            candidate_id = _candidate_id(observation.company_id, observation.category_guess, paraphrase)
            if any(event['candidate_id'] == candidate_id for event in events):
                _reject('v3-replay')
            events.append({'candidate_id': candidate_id, 'record_id': record_id,
                           'company_id': observation.company_id, 'category': observation.category_guess,
                           'source_binding_id': observation.source_binding_id, 'source_record_digest': observation.source_record_digest,
                           'v3_binding_id': v3_binding,
                           'statement_sha256': observation.statement_sha256,
                           'public_paraphrase': paraphrase, **pins})
        events.sort(key=lambda row: row['candidate_id'])
        private = _jsonl(events)
        projection = _jsonl([{'candidate_id': e['candidate_id'], 'category': e['category'],
                              'currentness': 'unknown'} for e in events])
        files = {'candidate-events.jsonl': private, 'candidate-projection.jsonl': projection}
        files['manifest.json'] = canonical_json_bytes({'schema_version': 'operator-benefit-priority-candidate-v3',
                                                        'count': len(events), 'paraphrases_sha256': inputs.paraphrases_sha256,
                                                        'retained_manifest_sha256': inputs.candidate_inputs.pins.retained_manifest_sha256,
                                                        'public_leads_sha256': inputs.candidate_inputs.pins.public_leads_sha256,
                                                        'company_index_sha256': inputs.candidate_inputs.pins.company_index_sha256,
                                                        'source_registry_sha256': inputs.candidate_inputs.pins.source_registry_sha256})
        full = acq.package_files(files)
        digests = {name: v3.digest(data) for name, data in full.items()}
        counts = {'input_records': len(rows), 'candidates': len(events)}
        if not dry_run:
            parent = _safe_parent(output_parent)
            leaf = _safe_leaf(output_leaf)
            acq.publish_package(parent / leaf, files)
            # Reopen all authorities and producer inputs before accepting publication.
            rebuilt = compile_priority_v3_candidates(inputs, dry_run=True)
            if rebuilt.digests != digests:
                _reject('v3-input-changed')
        return CompileResult(digests['manifest.json'], counts, {}, digests)
    except CandidateError:
        raise
    except (CustodyError, OSError, TypeError, ValueError, KeyError, UnicodeError):
        _reject('v3-invalid')


def verify_priority_v3_candidate_output(root, inputs: PriorityV3CandidateInputs) -> dict:
    """Rebuild a v3 package from independently pinned inputs and verify its bytes."""
    from . import evidence_v3_acquisition as acq
    from .custody import read_strict_bytes
    try:
        if not isinstance(inputs, PriorityV3CandidateInputs):
            _reject('v3-input')
        rebuilt = compile_priority_v3_candidates(inputs, dry_run=True)
        names = tuple(rebuilt.digests)
        directory = Path(root)
        if {entry.name for entry in directory.iterdir()} != set(names):
            _reject('v3-output')
        payloads = {name: read_strict_bytes(directory / name) for name in names}
        if any(hashlib.sha256(data).hexdigest() != rebuilt.digests[name]
               for name, data in payloads.items()):
            _reject('v3-output')
        acq._readback(directory, payloads)
        return {'candidate_sha256': rebuilt.candidate_sha256, 'counts': rebuilt.counts,
                'payloads': payloads}
    except CandidateError:
        raise
    except (OSError, TypeError, ValueError):
        _reject('v3-output')
