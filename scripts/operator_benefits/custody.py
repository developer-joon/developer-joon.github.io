"""Digest-pinned custody for retained operator-benefit inputs."""

from __future__ import annotations

from dataclasses import dataclass, field
import hashlib
import os
from pathlib import PurePosixPath
import stat
from typing import NoReturn, cast

from .schema import (
    SchemaError,
    canonical_json_bytes,
    classify_source_eligibility,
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
MAX_MANIFEST_BYTES = 64 * 1024
MAX_FILES = 32
MAX_FILE_BYTES = 256 * 1024
MAX_AGGREGATE_BYTES = 768 * 1024
MAX_ROWS = 1000
MAX_MANIFEST_PATH_BYTES = 1024
MAX_MANIFEST_PATH_COMPONENTS = 64
MAX_MANIFEST_COMPONENT_BYTES = 255
_STABLE_FIELDS = (
    "st_dev", "st_ino", "st_mode", "st_uid", "st_nlink", "st_size", "st_mtime_ns", "st_ctime_ns"
)
_OBSERVATION_KEYS = frozenset(
    {
        "category_guess", "company_id", "eligibility_note", "evidence_level", "legal_name",
        "quote", "reviewer_needed", "source_url", "statement",
    }
)
_LEAD_KEYS = frozenset(
    {
        "batch_id", "category_guess", "claim_eligible", "company_id", "evidence_level",
        "legal_name", "private_origin", "producer_scope_note_sha256",
        "producer_statement_sha256", "row_number", "source_rights_status",
        "source_transport", "source_url", "source_url_sha256",
    }
)
_ORIGIN_KEYS = frozenset({"batch_id", "file", "row_number"})


class CustodyError(ValueError):
    """A bounded, content-free custody rejection."""

    def __init__(self, reason: str):
        self.reason = reason
        super().__init__(f"custody:{reason}")


def _reject(reason: str) -> NoReturn:
    raise CustodyError(reason)


def _valid_digest(value: object) -> bool:
    if not isinstance(value, str) or len(value) != 64:
        return False
    return all(character in "0123456789abcdef" for character in value)


@dataclass(frozen=True)
class CustodyPins:
    """Immutable caller-owned pins for each independent authority input."""

    retained_manifest_sha256: str
    public_leads_sha256: str
    company_index_sha256: str
    source_registry_sha256: str

    def __post_init__(self):
        if not all(_valid_digest(value) for value in (
            self.retained_manifest_sha256,
            self.public_leads_sha256,
            self.company_index_sha256,
            self.source_registry_sha256,
        )):
            _reject("custody-pin")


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
    source_eligibility: str | None
    claim_eligible: bool
    statement: str = field(repr=False)
    eligibility_note: str = field(repr=False)
    quote: str | None = field(repr=False)


@dataclass(frozen=True)
class CustodyResult:
    observations: tuple[RetainedObservation, ...]
    source_records: tuple[SourceRecord, ...]
    retained_manifest_sha256: str
    public_leads_sha256: str
    company_index_sha256: str
    source_registry_sha256: str
    inventory_sha256: tuple[tuple[str, str], ...]


def _os_call(reason: str, operation):
    failed = False
    result = None
    try:
        result = operation()
    except (OSError, TypeError, ValueError):
        failed = True
    if failed:
        _reject(reason)
    return result


def _close(descriptor: int | None) -> None:
    if descriptor is None:
        return
    try:
        os.close(descriptor)
    except OSError:
        pass


def _close_scandir(iterator) -> None:
    try:
        iterator.close()
    except (OSError, TypeError, ValueError):
        pass


def _path_text(path, reason: str) -> str:
    failed = False
    raw = None
    try:
        raw = os.fspath(path)
    except (TypeError, ValueError, OSError):
        failed = True
    if failed or not isinstance(raw, str) or not raw or "\x00" in raw:
        _reject(reason)
    return raw


def _require_independent_layout(retained_root, authority_paths) -> None:
    root = os.path.abspath(_path_text(retained_root, "unsafe-root"))
    paths = [os.path.abspath(_path_text(path, "unsafe-path")) for path in authority_paths]
    if len(set(paths)) != len(paths):
        _reject("authority-layout")
    if any(os.path.commonpath((root, path)) == root for path in paths):
        _reject("authority-layout")


def _open_root(path) -> int:
    raw = _path_text(path, "unsafe-root")
    absolute = os.path.abspath(raw)
    parts = absolute.split(os.sep)[1:]
    flags = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0)
    opened = []
    try:
        current = _os_call("unsafe-root", lambda: os.open(os.sep, flags))
        opened.append(current)
        for part in parts:
            if not part or part in {".", ".."}:
                _reject("unsafe-root")
            current = _os_call(
                "unsafe-root", lambda part=part, current=current: os.open(part, flags, dir_fd=current)
            )
            opened.append(current)
        return opened.pop()
    finally:
        for descriptor in reversed(opened):
            _close(descriptor)


def _canonical_path(value: object) -> str:
    if not isinstance(value, str) or not value or "\\" in value or "\x00" in value:
        _reject("manifest-path")
    ascii_failed = False
    try:
        value.encode("ascii")
    except UnicodeEncodeError:
        ascii_failed = True
    if ascii_failed:
        _reject("manifest-path")
    parts = value.split("/")
    if (
        len(value.encode("ascii")) > MAX_MANIFEST_PATH_BYTES
        or len(parts) > MAX_MANIFEST_PATH_COMPONENTS
        or any(len(part.encode("ascii")) > MAX_MANIFEST_COMPONENT_BYTES for part in parts)
    ):
        _reject("manifest-path")
    parsed = PurePosixPath(value)
    if parsed.is_absolute() or str(parsed) != value:
        _reject("manifest-path")
    if any(part in {"", ".", ".."} for part in value.split("/")):
        _reject("manifest-path")
    return value


def _same_stat(left, right) -> bool:
    return all(getattr(left, name) == getattr(right, name) for name in _STABLE_FIELDS)


def _validate_fd(
    leaf_fd: int,
    parent_fd: int,
    leaf_name: str,
    *,
    limit: int,
    expected_size: int | None = None,
    expected_stat=None,
    private_mode: bool = False,
) -> os.stat_result:
    before = cast(os.stat_result, _os_call("unsafe-path", lambda: os.fstat(leaf_fd)))
    named_before = cast(
        os.stat_result,
        _os_call(
            "file-changed",
            lambda: os.stat(leaf_name, dir_fd=parent_fd, follow_symlinks=False),
        ),
    )
    if not _same_stat(before, named_before):
        _reject("file-changed")
    if expected_stat is not None and not _same_stat(before, expected_stat):
        _reject("file-changed")
    if not stat.S_ISREG(before.st_mode):
        _reject("non-regular")
    forbidden_mode = 0o077 if private_mode else 0o022
    if before.st_uid != os.getuid() or before.st_mode & forbidden_mode:
        _reject("unsafe-mode")
    if before.st_nlink != 1:
        _reject("hard-link")
    if before.st_size < 1 or before.st_size > limit:
        _reject("file-bounds")
    if expected_size is not None and before.st_size != expected_size:
        _reject("file-size")
    return before


def _read_fd(
    leaf_fd: int,
    parent_fd: int,
    leaf_name: str,
    *,
    limit: int,
    expected_size: int | None = None,
    expected_stat=None,
    private_mode: bool = False,
) -> bytes:
    before = _validate_fd(
        leaf_fd,
        parent_fd,
        leaf_name,
        limit=limit,
        expected_size=expected_size,
        expected_stat=expected_stat,
        private_mode=private_mode,
    )
    chunks = []
    remaining = limit + 1
    while remaining:
        chunk = _os_call("file-read", lambda: os.read(leaf_fd, min(65536, remaining)))
        if not chunk:
            break
        chunks.append(chunk)
        remaining -= len(chunk)
    data = b"".join(chunks)
    if len(data) > limit:
        _reject("file-bounds")
    after = _os_call("file-changed", lambda: os.fstat(leaf_fd))
    path_state = _os_call(
        "file-changed", lambda: os.stat(leaf_name, dir_fd=parent_fd, follow_symlinks=False)
    )
    if not _same_stat(before, after) or not _same_stat(before, path_state) or len(data) != before.st_size:
        _reject("file-changed")
    return data


def _read_relative(root_fd: int, relative: str, *, limit: int, expected_size=None) -> bytes:
    parts = relative.split("/")
    directory_fds = []
    leaf_fd = None
    current = root_fd
    directory_flags = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0)
    file_flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    try:
        for component in parts[:-1]:
            current = _os_call(
                "unsafe-path",
                lambda component=component, current=current: os.open(
                    component, directory_flags, dir_fd=current
                ),
            )
            directory_fds.append(current)
        leaf_fd = _os_call(
            "unsafe-path", lambda: os.open(parts[-1], file_flags, dir_fd=current)
        )
        return _read_fd(
            leaf_fd, current, parts[-1], limit=limit, expected_size=expected_size
        )
    finally:
        _close(leaf_fd)
        for descriptor in reversed(directory_fds):
            _close(descriptor)


def _read_absolute(path, *, limit: int) -> bytes:
    leaf_fd, parent_fd, leaf_name, directory_fds = _open_strict_absolute(path)
    try:
        return _read_fd(cast(int, leaf_fd), parent_fd, leaf_name, limit=limit)
    finally:
        _close(leaf_fd)
        for descriptor in reversed(directory_fds):
            _close(descriptor)


def _open_strict_absolute(path) -> tuple[int, int, str, list[int]]:
    raw = _path_text(path, "unsafe-path")
    absolute = os.path.abspath(raw)
    parts = absolute.split(os.sep)[1:]
    if not parts or any(not part or part in {".", ".."} for part in parts):
        _reject("unsafe-path")
    directory_flags = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0)
    file_flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    directory_fds = []
    leaf_fd = None
    try:
        current = _os_call("unsafe-path", lambda: os.open(os.sep, directory_flags))
        directory_fds.append(current)
        for component in parts[:-1]:
            current = _os_call(
                "unsafe-path",
                lambda component=component, current=current: os.open(
                    component, directory_flags, dir_fd=current
                ),
            )
            directory_fds.append(current)
        leaf_fd = _os_call(
            "unsafe-path", lambda: os.open(parts[-1], file_flags, dir_fd=current)
        )
        return cast(int, leaf_fd), cast(int, current), parts[-1], directory_fds
    except BaseException:
        _close(leaf_fd)
        for descriptor in reversed(directory_fds):
            _close(descriptor)
        raise


def read_strict_files(
    paths, *, file_limit: int = MAX_FILE_BYTES, aggregate_limit: int = MAX_AGGREGATE_BYTES
) -> tuple[bytes, ...]:
    """Preflight and read private authority files under one aggregate budget."""
    if (
        not isinstance(file_limit, int)
        or file_limit < 1
        or file_limit > MAX_AGGREGATE_BYTES
        or not isinstance(aggregate_limit, int)
        or aggregate_limit < 1
        or aggregate_limit > MAX_AGGREGATE_BYTES
    ):
        _reject("file-bounds")
    try:
        authority_paths = tuple(paths)
    except (TypeError, ValueError):
        _reject("unsafe-path")
    if not authority_paths or len(authority_paths) > MAX_FILES:
        _reject("aggregate-bounds")

    opened = []
    try:
        aggregate_size = 0
        for path in authority_paths:
            leaf_fd, parent_fd, leaf_name, directory_fds = _open_strict_absolute(path)
            leaf_fd = cast(int, leaf_fd)
            entry = [leaf_fd, parent_fd, leaf_name, directory_fds, None]
            opened.append(entry)
            before = _validate_fd(
                leaf_fd,
                parent_fd,
                leaf_name,
                limit=file_limit,
                private_mode=True,
            )
            aggregate_size += before.st_size
            if aggregate_size > aggregate_limit:
                _reject("aggregate-bounds")
            entry[4] = before

        return tuple(
            _read_fd(
                leaf_fd,
                parent_fd,
                leaf_name,
                limit=file_limit,
                expected_stat=before,
                private_mode=True,
            )
            for leaf_fd, parent_fd, leaf_name, _directory_fds, before in opened
        )
    finally:
        for leaf_fd, _parent_fd, _leaf_name, directory_fds, _before in reversed(opened):
            _close(leaf_fd)
            for descriptor in reversed(directory_fds):
                _close(descriptor)


def read_strict_bytes(path, *, limit: int = MAX_FILE_BYTES) -> bytes:
    """Bounded no-follow private authority read for fixture/orchestration producers."""
    if not isinstance(limit, int) or limit < 1 or limit > MAX_AGGREGATE_BYTES:
        _reject("file-bounds")
    return read_strict_files((path,), file_limit=limit, aggregate_limit=limit)[0]


def _inventory(root_fd: int, manifest_files: set[str]) -> tuple[set[str], set[str]]:
    files = set()
    directories = set()
    allowed_directories = {
        "/".join(PurePosixPath(path).parts[:depth])
        for path in manifest_files
        for depth in range(1, len(PurePosixPath(path).parts))
    }
    max_entries = MAX_FILES + len(allowed_directories) + 1
    entry_count = 0
    directory_count = 0
    flags = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0)
    stack = []
    root_iterator = _os_call("inventory", lambda: os.scandir(root_fd))
    stack.append((root_fd, "", root_iterator, False))
    try:
        while stack:
            directory_fd, prefix, iterator, owned = stack[-1]
            entry = None
            failed = False
            exhausted = False
            try:
                entry = next(iterator)
            except StopIteration:
                exhausted = True
            except (OSError, TypeError, ValueError):
                failed = True
            if failed:
                _reject("inventory")
            if exhausted:
                stack.pop()
                _close_scandir(iterator)
                if owned:
                    _close(directory_fd)
                continue
            if entry is None:
                _reject("inventory")

            entry_count += 1
            if entry_count > max_entries:
                _reject("inventory")
            name = entry.name
            if not isinstance(name, str) or name in {"", ".", ".."}:
                _reject("inventory")
            relative = f"{prefix}/{name}" if prefix else name
            info = cast(
                os.stat_result,
                _os_call("inventory", lambda entry=entry: entry.stat(follow_symlinks=False)),
            )
            if stat.S_ISREG(info.st_mode):
                if relative != MANIFEST_NAME and relative not in manifest_files:
                    _reject("inventory")
                files.add(relative)
                continue
            if not stat.S_ISDIR(info.st_mode) or relative not in allowed_directories:
                _reject("inventory")

            directory_count += 1
            if directory_count > len(allowed_directories):
                _reject("inventory")
            directories.add(relative)
            child = cast(
                int,
                _os_call(
                    "inventory", lambda name=name, directory_fd=directory_fd: os.open(
                        name, flags, dir_fd=directory_fd
                    )
                ),
            )
            pushed = False
            try:
                opened = cast(
                    os.stat_result, _os_call("inventory", lambda child=child: os.fstat(child))
                )
                if not stat.S_ISDIR(opened.st_mode) or not _same_stat(info, opened):
                    _reject("inventory")
                child_iterator = _os_call("inventory", lambda child=child: os.scandir(child))
                stack.append((child, relative, child_iterator, True))
                pushed = True
            finally:
                if not pushed:
                    _close(child)
    finally:
        for directory_fd, _prefix, iterator, owned in reversed(stack):
            _close_scandir(iterator)
            if owned:
                _close(directory_fd)
    files.discard(MANIFEST_NAME)
    return files, directories


def _schema_call(operation):
    failed_code = None
    result = None
    try:
        result = operation()
    except SchemaError as error:
        failed_code = error.code
    if failed_code is not None:
        _reject(failed_code)
    return result


def _load_json(data: bytes):
    return _schema_call(lambda: parse_json_bytes(data))


def _load_jsonl(data: bytes):
    return _schema_call(lambda: parse_jsonl_bytes(data, max_rows=MAX_ROWS))


def _manifest(data: bytes) -> list[dict]:
    value = _load_json(data)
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
        _schema_call(lambda entry=entry: require_lower_sha256(entry["sha256"], code="manifest-schema"))
        paths.append(path)
        total += size
    if len(set(paths)) != len(paths):
        _reject("manifest-schema")
    if paths != sorted(paths, key=lambda item: item.encode("ascii")):
        _reject("manifest-order")
    if total > MAX_AGGREGATE_BYTES:
        _reject("aggregate-bounds")
    if sum(PurePosixPath(path).name == "observations.jsonl" for path in paths) != 1:
        _reject("manifest-schema")
    return entries


def _text(value: object, minimum: int, maximum: int, *, code: str) -> str:
    if not isinstance(value, str) or not (minimum <= len(value) <= maximum):
        _reject(code)
    encoded = None
    try:
        encoded = value.encode("utf-8")
    except UnicodeEncodeError:
        pass
    if encoded is None or len(encoded) > maximum * 4:
        _reject(code)
    return value


def _batch_id(value: object, *, code: str) -> str:
    if (
        not isinstance(value, str) or not value or len(value) > 100
        or any(character not in "abcdefghijklmnopqrstuvwxyz0123456789-" for character in value)
    ):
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
    for company_id in ids:
        failed = False
        try:
            require_identifier(company_id)
        except SchemaError:
            failed = True
        if failed:
            _reject("company-index-schema")
    if ids != sorted(set(ids), key=lambda item: item.encode("ascii")):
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
    if row["quote"] is not None:
        _text(row["quote"], 0, 5000, code="observation-schema")
    if row["reviewer_needed"] is not True:
        _reject("observation-schema")
    _schema_call(lambda: require_https_url(row["source_url"]))
    return row


def _positive_row_number(value: object) -> bool:
    return not isinstance(value, bool) and isinstance(value, int) and value >= 1


def _validate_lead(row: object) -> dict:
    if not isinstance(row, dict) or set(row) != _LEAD_KEYS:
        _reject("lead-schema")
    _batch_id(row["batch_id"], code="lead-schema")
    if not _positive_row_number(row["row_number"]) or not isinstance(row["claim_eligible"], bool):
        _reject("lead-schema")
    origin = row["private_origin"]
    if not isinstance(origin, dict) or set(origin) != _ORIGIN_KEYS:
        _reject("lead-schema")
    _batch_id(origin["batch_id"], code="lead-schema")
    if (
        origin["batch_id"] != row["batch_id"]
        or origin["file"] not in {"observations.jsonl", "coverage.jsonl"}
        or not _positive_row_number(origin["row_number"])
    ):
        _reject("lead-schema")
    for key in ("company_id", "legal_name", "category_guess", "evidence_level", "source_transport", "source_rights_status"):
        _text(row[key], 1, 300, code="lead-schema")
    for key in ("producer_scope_note_sha256", "producer_statement_sha256"):
        _schema_call(lambda key=key: require_lower_sha256(row[key], code="lead-schema"))
    if row["source_url"] is not None:
        _schema_call(lambda: require_https_url(row["source_url"]))
    if row["source_url_sha256"] is not None:
        _schema_call(lambda: require_lower_sha256(row["source_url_sha256"], code="lead-schema"))
    return row


def _validate_sources(rows: list[object]) -> list[dict]:
    validated = []
    for row in rows:
        source = cast(dict, _schema_call(lambda row=row: validate_source_record(row)))
        if source["source_binding_id"] != expected_source_binding_id(
            source["company_id"], source["url"]
        ):
            _reject("source-binding")
        validated.append(source)
    ids = [row["source_binding_id"] for row in validated]
    if ids != sorted(ids, key=lambda item: item.encode("ascii")) or len(set(ids)) != len(ids):
        _reject("source-order")
    return validated


def _pin(data: bytes, expected: str, reason: str) -> None:
    if hashlib.sha256(data).hexdigest() != expected:
        _reject(reason)


def load_retained_custody(
    retained_root,
    *,
    retained_batch_id: str,
    pins: CustodyPins,
    public_leads_path,
    company_index_path,
    source_registry_path,
    manifest_name: str = MANIFEST_NAME,
) -> CustodyResult:
    """Load one retained batch bound to four caller-pinned independent authorities."""
    _batch_id(retained_batch_id, code="retained-batch")
    if not isinstance(pins, CustodyPins):
        _reject("custody-pin")
    if manifest_name != MANIFEST_NAME:
        _reject("manifest-path")
    _require_independent_layout(
        retained_root, (public_leads_path, company_index_path, source_registry_path)
    )

    root_fd = _open_root(retained_root)
    manifest_bytes = b""
    entries = []
    blobs = {}
    inventory_digests = []
    try:
        manifest_bytes = _read_relative(root_fd, MANIFEST_NAME, limit=MAX_MANIFEST_BYTES)
        _pin(manifest_bytes, pins.retained_manifest_sha256, "retained-manifest-pin")
        entries = _manifest(manifest_bytes)
        for entry in entries:
            data = _read_relative(
                root_fd, entry["path"], limit=MAX_FILE_BYTES, expected_size=entry["size"]
            )
            actual = hashlib.sha256(data).hexdigest()
            if actual != entry["sha256"]:
                _reject("file-digest")
            blobs[entry["path"]] = data
            inventory_digests.append((entry["path"], actual))
        manifest_files = {entry["path"] for entry in entries}
        manifest_directories = {
            "/".join(PurePosixPath(path).parts[:depth])
            for path in manifest_files
            for depth in range(1, len(PurePosixPath(path).parts))
        }
        actual_files, actual_directories = _inventory(root_fd, manifest_files)
        if actual_files != manifest_files or actual_directories != manifest_directories:
            _reject("inventory")
    finally:
        _close(root_fd)

    public_leads_bytes = _read_absolute(public_leads_path, limit=MAX_FILE_BYTES)
    _pin(public_leads_bytes, pins.public_leads_sha256, "public-leads-pin")
    company_index_bytes = _read_absolute(company_index_path, limit=MAX_FILE_BYTES)
    _pin(company_index_bytes, pins.company_index_sha256, "company-index-pin")
    source_registry_bytes = _read_absolute(source_registry_path, limit=MAX_FILE_BYTES)
    _pin(source_registry_bytes, pins.source_registry_sha256, "source-registry-pin")

    company_ids = _validate_company_index(_load_json(company_index_bytes))
    company_order = {company_id: index for index, company_id in enumerate(company_ids)}
    observation_path = next(
        entry["path"] for entry in entries
        if PurePosixPath(entry["path"]).name == "observations.jsonl"
    )
    observation_bytes = blobs[observation_path]
    observations = [
        _validate_observation(row, set(company_ids)) for row in _load_jsonl(observation_bytes)
    ]
    observation_keys = [
        (
            company_order[row["company_id"]], row["category_guess"].encode("utf-8"),
            row["source_url"].encode("utf-8"),
            hashlib.sha256(row["statement"].encode("utf-8")).hexdigest(),
        )
        for row in observations
    ]
    if observation_keys != sorted(observation_keys) or len(set(observation_keys)) != len(observation_keys):
        _reject("observation-order")

    all_leads = [_validate_lead(row) for row in _load_jsonl(public_leads_bytes)]
    leads = [
        row for row in all_leads
        if row["private_origin"]["batch_id"] == retained_batch_id
        and row["private_origin"]["file"] == "observations.jsonl"
    ]
    by_origin = {}
    for lead in leads:
        number = lead["private_origin"]["row_number"]
        if number in by_origin:
            _reject("lead-binding")
        by_origin[number] = lead
    if set(by_origin) != set(range(1, len(observations) + 1)):
        _reject("lead-binding")

    source_rows = _validate_sources(_load_jsonl(source_registry_bytes))
    source_by_binding = {row["source_binding_id"]: row for row in source_rows}
    retained = []
    for index, observation in enumerate(observations, 1):
        lead = by_origin[index]
        statement_digest = hashlib.sha256(observation["statement"].encode("utf-8")).hexdigest()
        scope_digest = hashlib.sha256(observation["eligibility_note"].encode("utf-8")).hexdigest()
        url_digest = hashlib.sha256(observation["source_url"].encode("utf-8")).hexdigest()
        exact_fields = (
            lead["row_number"] == index,
            lead["batch_id"] == retained_batch_id,
            lead["producer_statement_sha256"] == statement_digest,
            lead["producer_scope_note_sha256"] == scope_digest,
            lead["company_id"] == observation["company_id"],
            lead["category_guess"] == observation["category_guess"],
            lead["evidence_level"] == observation["evidence_level"],
            lead["legal_name"] == observation["legal_name"],
            lead["source_url"] is None or lead["source_url"] == observation["source_url"],
            lead["source_url_sha256"] is None or lead["source_url_sha256"] == url_digest,
        )
        if not all(exact_fields):
            _reject("lead-binding")
        binding_id = expected_source_binding_id(observation["company_id"], observation["source_url"])
        source = source_by_binding.get(binding_id)
        if (
            source is None or source["company_id"] != observation["company_id"]
            or source["url"] != observation["source_url"]
        ):
            _reject("source-binding")
        retained.append(RetainedObservation(
            record_id=f"{retained_batch_id}:{index}",
            company_id=observation["company_id"],
            category_guess=observation["category_guess"],
            source_url=observation["source_url"],
            statement_sha256=statement_digest,
            source_binding_id=binding_id,
            source_record_digest=source["record_digest"],
            source_eligibility=classify_source_eligibility(
                source, observation["company_id"], observation["source_url"]
            ),
            claim_eligible=lead["claim_eligible"],
            statement=observation["statement"],
            eligibility_note=observation["eligibility_note"],
            quote=observation["quote"],
        ))

    return CustodyResult(
        observations=tuple(retained),
        source_records=tuple(SourceRecord(**row) for row in source_rows),
        retained_manifest_sha256=hashlib.sha256(manifest_bytes).hexdigest(),
        public_leads_sha256=hashlib.sha256(public_leads_bytes).hexdigest(),
        company_index_sha256=hashlib.sha256(company_index_bytes).hexdigest(),
        source_registry_sha256=hashlib.sha256(source_registry_bytes).hexdigest(),
        inventory_sha256=tuple(inventory_digests),
    )


@dataclass(frozen=True)
class V3ShardInputs:
    """Caller-owned package and ledger pins for one sealed authority shard."""

    shard_id: str
    package_root: str | PurePosixPath
    evidence_authority_package_sha256: str
    authority_row_ledger_sha256: str

    def __post_init__(self):
        if (self.shard_id not in {f"{i:02}" for i in range(10)}
                or not _valid_digest(self.evidence_authority_package_sha256)
                or not _valid_digest(self.authority_row_ledger_sha256)):
            _reject("v3-pin")


@dataclass(frozen=True)
class V3AuthorityInputs:
    """Independent selection, registry and all ten sealed shard authorities."""

    selection_root: str | PurePosixPath
    priority_selection_sha256: str
    priority_registry_path: str | PurePosixPath
    priority_registry_sha256: str
    shards: tuple[V3ShardInputs, ...]

    def __post_init__(self):
        if (not _valid_digest(self.priority_selection_sha256)
                or not _valid_digest(self.priority_registry_sha256)
                or not isinstance(self.shards, tuple)
                or len(self.shards) != 10
                or any(not isinstance(s, V3ShardInputs) for s in self.shards)
                or {s.shard_id for s in self.shards} != {f"{i:02}" for i in range(10)}):
            _reject("v3-pin")


def reopen_priority_v3_authority(inputs: V3AuthorityInputs, binding_id: str) -> tuple[dict, dict, dict]:
    """Reopen exact external authority bytes and return registry, row and private pins."""
    from . import evidence_v3_acquisition as acq, evidence_v3_schema as v3
    try:
        if not isinstance(inputs, V3AuthorityInputs):
            _reject("v3-pin")
        selection = acq._selection(inputs.selection_root, inputs.priority_selection_sha256)
        assignments = {row['binding_id']: f'{i % 10:02}' for i, row in enumerate(selection)}
        if binding_id not in assignments:
            _reject("v3-binding")
        registry_bytes = read_strict_bytes(inputs.priority_registry_path, limit=MAX_AGGREGATE_BYTES)
        if v3.digest(registry_bytes) != inputs.priority_registry_sha256:
            _reject("v3-registry")
        registry = v3.parse_canonical_jsonl(registry_bytes) if registry_bytes else []
        v3.validate_aggregate_tree('priority-source-registry', registry, set())
        matches = [r for r in registry if r['binding_id'] == binding_id]
        if len(matches) != 1:
            _reject("v3-registry")
        shard = next(s for s in inputs.shards if s.shard_id == assignments[binding_id])
        names = {'manifest.json', 'authority-rows.jsonl', 'authority-row-ledger.jsonl',
                 'canonical-decisions.jsonl', 'registry-candidate.jsonl', 'SHA256SUMS'}
        files = acq._load_flat(shard.package_root, names)
        if acq.package_files({k: v for k, v in files.items() if k != 'SHA256SUMS'}) != files:
            _reject("v3-package")
        manifest = v3.parse_canonical_json(files['manifest.json'])
        rows = v3.parse_canonical_jsonl(files['authority-rows.jsonl'])
        ledger = v3.parse_canonical_jsonl(files['authority-row-ledger.jsonl'])
        entries = [entry for entry in ledger if entry.get('binding_id') == binding_id]
        if len(entries) != 1:
            _reject("v3-ledger")
        pins = {'priority_selection_sha256': inputs.priority_selection_sha256,
                'priority_registry_sha256': inputs.priority_registry_sha256,
                'evidence_authority_package_sha256': shard.evidence_authority_package_sha256,
                'evidence_authority_row_sha256': entries[0]['evidence_authority_row_sha256']}
        v3.verify_shard_join(pins, shard.shard_id, manifest, files,
                             files['authority-row-ledger.jsonl'], rows, binding_id,
                             shard.evidence_authority_package_sha256, shard.authority_row_ledger_sha256,
                             inputs.priority_selection_sha256, inputs.priority_registry_sha256, assignments)
        row = next(r for r in rows if r['binding_id'] == binding_id)
        selected = next(r for r in selection if r['binding_id'] == binding_id)
        expected = {'binding_id': binding_id, 'company_id': row['company_id'],
                    'source_kind': row['source_kind_review'], 'ownership_scope': row['entity_review'],
                    'rights_status': 'paraphrase_allowed', 'checked_at': row['checked_at'],
                    'quote_publication_allowed': False}
        if (matches[0] != expected or row['binding_sha256'] != selected['binding_sha256']
                or row['company_id'] != v3.b64(selected['company_id_utf8_b64']).decode('utf-8')
                or row['source_url_sha256'] != selected['source_url_sha256']
                or row['selection_row_sha256'] != v3.digest(canonical_json_bytes(selected))
                or row['review_status'] != 'complete_independent_authority'
                or row['body_integrity_review'] != 'verified' or row['check_time_review'] != 'verified'
                or row['retained_span_entailment'] != 'entailed'
                or (row['source_kind_review'], row['entity_review']) not in {('company_owned_page', 'exact_entity'), ('public_agency_record', 'public_agency_exact_record')}
                or row['rights_review'] not in {'official_factual_paraphrase_policy', 'explicit_permissive_reuse'}
                or row['quote_publication_allowed'] is not False or row['snapshot_permission'] != 'allowed'
                or row['flags'] or row['flag_occurrence_counts'] or row['blocked_occurrence_count'] or row['duplicate_occurrence_count']):
            _reject("v3-authority")
        return matches[0], row, pins
    except CustodyError:
        raise
    except (OSError, ValueError, TypeError, KeyError, StopIteration, UnicodeError):
        _reject("v3-invalid")
