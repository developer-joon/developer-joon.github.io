"""Descriptor-relative custody for retained operator-benefit inputs."""

from __future__ import annotations

from dataclasses import dataclass, field
import hashlib
import os
from pathlib import PurePosixPath
import stat

from .schema import (
    SchemaError,
    classify_source_authority,
    expected_source_binding_id,
    parse_json_bytes,
    parse_jsonl_bytes,
    require_https_url,
    require_identifier,
    require_lower_sha256,
    validate_source_record,
)


MANIFEST_NAME = "retained-manifest.json"
MANIFEST_VERSION = "operator-benefit-retained-manifest-v1"
COMPANY_INDEX_VERSION = "operator-benefit-company-index-v1"
REQUIRED_FILES = frozenset(
    {"company-index.json", "observations.jsonl", "public-leads.jsonl", "source-registry.jsonl"}
)
MAX_MANIFEST_BYTES = 64 * 1024
MAX_FILES = 32
MAX_FILE_BYTES = 256 * 1024
MAX_AGGREGATE_BYTES = 768 * 1024
MAX_ROWS = 1000
_STABLE_FIELDS = ("st_dev", "st_ino", "st_mode", "st_size", "st_mtime_ns", "st_ctime_ns")
_OBSERVATION_KEYS = frozenset(
    {
        "category_guess",
        "company_id",
        "eligibility_note",
        "evidence_level",
        "legal_name",
        "quote",
        "reviewer_needed",
        "source_url",
        "statement",
    }
)
_LEAD_KEYS = frozenset(
    {
        "batch_id",
        "category_guess",
        "claim_eligible",
        "company_id",
        "evidence_level",
        "legal_name",
        "private_origin",
        "producer_scope_note_sha256",
        "producer_statement_sha256",
        "row_number",
        "source_rights_status",
        "source_transport",
        "source_url",
        "source_url_sha256",
    }
)


class CustodyError(ValueError):
    """A bounded, content-free custody rejection."""

    def __init__(self, reason: str):
        self.reason = reason
        super().__init__(f"custody:{reason}")


@dataclass(frozen=True)
class SourceRecord:
    source_binding_id: str
    company_id: str
    url: str
    source_kind: str
    ownership_scope: str
    rights_status: str
    record_digest: str
    checked_at: str


@dataclass(frozen=True)
class RetainedObservation:
    record_id: str
    company_id: str
    category_guess: str
    source_url: str
    statement_sha256: str
    source_binding_id: str
    source_record_digest: str
    authority: str | None
    statement: str = field(repr=False)
    eligibility_note: str = field(repr=False)


@dataclass(frozen=True)
class CustodyResult:
    observations: tuple[RetainedObservation, ...]
    source_records: tuple[SourceRecord, ...]
    source_registry_sha256: str
    manifest_sha256: str
    inventory_sha256: tuple[tuple[str, str], ...]


def _reject(reason: str):
    raise CustodyError(reason)


def _safe_os(reason: str, operation):
    try:
        return operation()
    except CustodyError:
        raise
    except OSError as exc:
        raise CustodyError(reason) from exc


def _open_root(path) -> int:
    raw = os.fspath(path)
    if not isinstance(raw, str) or not raw or "\x00" in raw:
        _reject("unsafe-root")
    absolute = os.path.abspath(raw)
    parts = absolute.split(os.sep)[1:]
    flags = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0)
    opened = []
    try:
        current = _safe_os("unsafe-root", lambda: os.open(os.sep, flags))
        opened.append(current)
        for part in parts:
            if not part or part in {".", ".."}:
                _reject("unsafe-root")
            current = _safe_os(
                "unsafe-root", lambda part=part, current=current: os.open(part, flags, dir_fd=current)
            )
            opened.append(current)
        result = opened.pop()
        return result
    finally:
        for descriptor in reversed(opened):
            os.close(descriptor)


def _canonical_path(value: object) -> str:
    if not isinstance(value, str) or not value or "\\" in value or "\x00" in value:
        _reject("manifest-path")
    try:
        value.encode("ascii")
    except UnicodeEncodeError:
        _reject("manifest-path")
    parsed = PurePosixPath(value)
    if parsed.is_absolute() or str(parsed) != value:
        _reject("manifest-path")
    parts = value.split("/")
    if any(part in {"", ".", ".."} for part in parts):
        _reject("manifest-path")
    return value


def _same_stat(left, right) -> bool:
    return all(getattr(left, name) == getattr(right, name) for name in _STABLE_FIELDS)


def _read_relative(root_fd: int, relative: str, *, limit: int, expected_size: int | None = None) -> bytes:
    parts = relative.split("/")
    directory_fds = []
    leaf_fd = None
    current = root_fd
    directory_flags = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0)
    file_flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    try:
        for component in parts[:-1]:
            current = _safe_os(
                "unsafe-path",
                lambda component=component, current=current: os.open(
                    component, directory_flags, dir_fd=current
                ),
            )
            directory_fds.append(current)
        leaf_fd = _safe_os(
            "unsafe-path", lambda: os.open(parts[-1], file_flags, dir_fd=current)
        )
        before = _safe_os("unsafe-path", lambda: os.fstat(leaf_fd))
        if not stat.S_ISREG(before.st_mode):
            _reject("non-regular")
        if before.st_nlink != 1:
            _reject("hard-link")
        if before.st_size < 1 or before.st_size > limit:
            _reject("file-bounds")
        if expected_size is not None and before.st_size != expected_size:
            _reject("file-size")
        remaining = limit + 1
        chunks = []
        while remaining:
            chunk = _safe_os("file-read", lambda: os.read(leaf_fd, min(65536, remaining)))
            if not chunk:
                break
            chunks.append(chunk)
            remaining -= len(chunk)
        data = b"".join(chunks)
        if len(data) > limit:
            _reject("file-bounds")
        after = _safe_os("file-changed", lambda: os.fstat(leaf_fd))
        path_state = _safe_os(
            "file-changed",
            lambda: os.stat(parts[-1], dir_fd=current, follow_symlinks=False),
        )
        if not _same_stat(before, after) or not _same_stat(before, path_state) or len(data) != before.st_size:
            _reject("file-changed")
        return data
    finally:
        if leaf_fd is not None:
            os.close(leaf_fd)
        for descriptor in reversed(directory_fds):
            os.close(descriptor)


def _inventory(root_fd: int) -> set[str]:
    result = set()

    def walk(directory_fd: int, prefix: str) -> None:
        names = _safe_os("inventory", lambda: os.listdir(directory_fd))
        for name in names:
            if not isinstance(name, str) or name in {"", ".", ".."}:
                _reject("inventory")
            relative = f"{prefix}/{name}" if prefix else name
            info = _safe_os(
                "inventory", lambda name=name: os.stat(name, dir_fd=directory_fd, follow_symlinks=False)
            )
            if stat.S_ISREG(info.st_mode):
                result.add(relative)
            elif stat.S_ISDIR(info.st_mode):
                flags = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0)
                child = _safe_os(
                    "inventory", lambda name=name: os.open(name, flags, dir_fd=directory_fd)
                )
                try:
                    walk(child, relative)
                finally:
                    os.close(child)
            else:
                _reject("inventory")

    walk(root_fd, "")
    result.discard(MANIFEST_NAME)
    return result


def _manifest(data: bytes) -> list[dict]:
    try:
        value = parse_json_bytes(data)
    except SchemaError as exc:
        _reject(exc.code)
    if (
        not isinstance(value, dict)
        or set(value) != {"schema_version", "files"}
        or value.get("schema_version") != MANIFEST_VERSION
        or not isinstance(value.get("files"), list)
    ):
        _reject("manifest-schema")
    entries = value["files"]
    if not (1 <= len(entries) <= MAX_FILES):
        _reject("manifest-bounds")
    paths = []
    total = 0
    for entry in entries:
        if not isinstance(entry, dict) or set(entry) != {"path", "size", "sha256"}:
            _reject("manifest-schema")
        path = _canonical_path(entry["path"])
        size = entry["size"]
        if isinstance(size, bool) or not isinstance(size, int) or size < 1 or size > MAX_FILE_BYTES:
            _reject("file-bounds")
        try:
            require_lower_sha256(entry["sha256"], code="manifest-schema")
        except SchemaError:
            _reject("manifest-schema")
        paths.append(path)
        total += size
    if len(set(paths)) != len(paths):
        _reject("manifest-schema")
    if paths != sorted(paths, key=lambda value: value.encode("ascii")):
        _reject("manifest-order")
    if total > MAX_AGGREGATE_BYTES:
        _reject("aggregate-bounds")
    if set(paths) != REQUIRED_FILES:
        _reject("manifest-schema")
    return entries


def _load_json(data: bytes):
    try:
        return parse_json_bytes(data)
    except SchemaError as exc:
        _reject(exc.code)


def _load_jsonl(data: bytes):
    try:
        return parse_jsonl_bytes(data, max_rows=MAX_ROWS)
    except SchemaError as exc:
        _reject(exc.code)


def _text(value: object, minimum: int, maximum: int, *, code: str) -> str:
    if not isinstance(value, str) or not (minimum <= len(value) <= maximum):
        _reject(code)
    if len(value.encode("utf-8")) > maximum * 4:
        _reject(code)
    return value


def _validate_company_index(value: object) -> tuple[str, ...]:
    if (
        not isinstance(value, dict)
        or set(value) != {"schema_version", "company_ids"}
        or value.get("schema_version") != COMPANY_INDEX_VERSION
        or not isinstance(value.get("company_ids"), list)
        or not (1 <= len(value["company_ids"]) <= MAX_ROWS)
    ):
        _reject("company-index-schema")
    ids = value["company_ids"]
    try:
        for company_id in ids:
            require_identifier(company_id)
    except SchemaError:
        _reject("company-index-schema")
    if ids != sorted(set(ids), key=lambda value: value.encode("ascii")):
        _reject("company-index-order")
    return tuple(ids)


def _validate_observation(row: object, company_ids: set[str]) -> dict:
    if not isinstance(row, dict) or set(row) != _OBSERVATION_KEYS:
        _reject("observation-schema")
    if row["company_id"] not in company_ids:
        _reject("company-membership")
    _text(row["category_guess"], 1, 100, code="observation-schema")
    _text(row["legal_name"], 1, 300, code="observation-schema")
    _text(row["evidence_level"], 1, 100, code="observation-schema")
    _text(row["eligibility_note"], 1, 2000, code="observation-schema")
    _text(row["statement"], 1, 5000, code="observation-schema")
    if row["quote"] is not None and not isinstance(row["quote"], str):
        _reject("observation-schema")
    if row["reviewer_needed"] is not True:
        _reject("observation-schema")
    try:
        require_https_url(row["source_url"])
    except SchemaError:
        _reject("url")
    return row


def _validate_lead(row: object) -> dict:
    if not isinstance(row, dict) or set(row) != _LEAD_KEYS:
        _reject("lead-schema")
    if (
        not isinstance(row["batch_id"], str)
        or not row["batch_id"]
        or len(row["batch_id"]) > 100
        or any(character not in "abcdefghijklmnopqrstuvwxyz0123456789-" for character in row["batch_id"])
        or isinstance(row["row_number"], bool)
        or not isinstance(row["row_number"], int)
        or row["row_number"] < 1
        or row["claim_eligible"] is not True
        or row["source_transport"] != "https"
    ):
        _reject("lead-schema")
    for key in ("producer_scope_note_sha256", "producer_statement_sha256", "source_url_sha256"):
        try:
            require_lower_sha256(row[key], code="lead-schema")
        except SchemaError:
            _reject("lead-schema")
    try:
        require_https_url(row["source_url"])
    except SchemaError:
        _reject("url")
    return row


def load_retained_custody(root, *, manifest_name: str = MANIFEST_NAME) -> CustodyResult:
    """Validate and load one complete retained bundle without following links."""
    if manifest_name != MANIFEST_NAME:
        _reject("manifest-path")
    root_fd = _open_root(root)
    try:
        manifest_bytes = _read_relative(root_fd, MANIFEST_NAME, limit=MAX_MANIFEST_BYTES)
        entries = _manifest(manifest_bytes)
        if _inventory(root_fd) != {entry["path"] for entry in entries}:
            _reject("inventory")

        blobs = {}
        inventory_digests = []
        for entry in entries:
            data = _read_relative(
                root_fd,
                entry["path"],
                limit=MAX_FILE_BYTES,
                expected_size=entry["size"],
            )
            digest = hashlib.sha256(data).hexdigest()
            if digest != entry["sha256"]:
                _reject("file-digest")
            blobs[entry["path"]] = data
            inventory_digests.append((entry["path"], digest))
    finally:
        os.close(root_fd)

    company_ids = _validate_company_index(_load_json(blobs["company-index.json"]))
    company_order = {company_id: index for index, company_id in enumerate(company_ids)}
    observations = [
        _validate_observation(row, set(company_ids)) for row in _load_jsonl(blobs["observations.jsonl"])
    ]
    observation_keys = [
        (
            company_order[row["company_id"]],
            row["category_guess"].encode("utf-8"),
            row["source_url"].encode("ascii"),
            hashlib.sha256(row["statement"].encode("utf-8")).hexdigest(),
        )
        for row in observations
    ]
    if observation_keys != sorted(observation_keys) or len(set(observation_keys)) != len(observation_keys):
        _reject("observation-order")

    leads = [_validate_lead(row) for row in _load_jsonl(blobs["public-leads.jsonl"])]
    if len(leads) != len(observations):
        _reject("lead-count")
    record_ids = [f'{lead["batch_id"]}:{lead["row_number"]}' for lead in leads]
    if len(set(record_ids)) != len(record_ids) or [lead["row_number"] for lead in leads] != list(
        range(1, len(leads) + 1)
    ):
        _reject("lead-binding")

    source_rows = _load_jsonl(blobs["source-registry.jsonl"])
    try:
        source_rows = [validate_source_record(row) for row in source_rows]
    except SchemaError as exc:
        _reject(exc.code)
    source_ids = [row["source_binding_id"] for row in source_rows]
    if source_ids != sorted(source_ids, key=lambda value: value.encode("ascii")) or len(set(source_ids)) != len(
        source_ids
    ):
        _reject("source-order")

    source_by_binding = {row["source_binding_id"]: row for row in source_rows}
    retained = []
    used_sources = set()
    for index, (observation, lead) in enumerate(zip(observations, leads), start=1):
        statement_digest = hashlib.sha256(observation["statement"].encode("utf-8")).hexdigest()
        scope_digest = hashlib.sha256(observation["eligibility_note"].encode("utf-8")).hexdigest()
        url_digest = hashlib.sha256(observation["source_url"].encode("utf-8")).hexdigest()
        expected_origin = f"observations.jsonl:{index}"
        exact_fields = (
            lead["row_number"] == index,
            lead["private_origin"] == expected_origin,
            lead["producer_statement_sha256"] == statement_digest,
            lead["producer_scope_note_sha256"] == scope_digest,
            lead["source_url_sha256"] == url_digest,
            lead["company_id"] == observation["company_id"],
            lead["source_url"] == observation["source_url"],
            lead["category_guess"] == observation["category_guess"],
            lead["evidence_level"] == observation["evidence_level"],
            lead["legal_name"] == observation["legal_name"],
        )
        if not all(exact_fields):
            _reject("lead-binding")
        binding_id = expected_source_binding_id(
            observation["company_id"], observation["source_url"], statement_digest
        )
        source = source_by_binding.get(binding_id)
        if (
            source is None
            or source["company_id"] != observation["company_id"]
            or source["url"] != observation["source_url"]
        ):
            _reject("source-binding")
        authority = classify_source_authority(
            source, observation["company_id"], observation["source_url"]
        )
        used_sources.add(binding_id)
        retained.append(
            RetainedObservation(
                record_id=record_ids[index - 1],
                company_id=observation["company_id"],
                category_guess=observation["category_guess"],
                source_url=observation["source_url"],
                statement_sha256=statement_digest,
                source_binding_id=binding_id,
                source_record_digest=source["record_digest"],
                authority=authority,
                statement=observation["statement"],
                eligibility_note=observation["eligibility_note"],
            )
        )
    if used_sources != set(source_by_binding):
        _reject("source-binding")

    records = tuple(SourceRecord(**row) for row in source_rows)
    return CustodyResult(
        observations=tuple(retained),
        source_records=records,
        source_registry_sha256=hashlib.sha256(blobs["source-registry.jsonl"]).hexdigest(),
        manifest_sha256=hashlib.sha256(manifest_bytes).hexdigest(),
        inventory_sha256=tuple(inventory_digests),
    )
