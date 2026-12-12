"""Fail-closed dispatcher for approved Data Atlas source adapters.

Publication relies on Linux ``renameat2`` with ``RENAME_NOREPLACE`` and
``RENAME_EXCHANGE``, stable device/inode identities, and Python's Linux
``dir_fd``/``O_NOFOLLOW`` filesystem APIs.  Rollback mutation tests assume a
frozen cooperating same-UID actor; continuous adversarial same-UID mutation is
outside this module's supported boundary.
"""

from __future__ import annotations

import argparse
import ctypes
import errno
from dataclasses import dataclass, field
from datetime import datetime, timezone
import hashlib
import inspect
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import subprocess
import time
import urllib.parse
import uuid
from typing import Any, Callable, Mapping

from .http_transport import (
    CONNECT_TIMEOUT,
    READ_TIMEOUT,
    ROWS,
    PinnedHTTPSConnection,
    TransportError,
    bounded_json_loads,
    validate_limits,
)

SERVICES = frozenset({"company-employment", "certifications", "apartments", "support-programs", "medical-costs"})
ADAPTERS: dict[str, Any] = {}
_SAFE_SEGMENT = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,126}[A-Za-z0-9])?$")
_ENV_NAME = re.compile(r"^[A-Z][A-Z0-9_]{0,127}$")
_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
_RULE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
_REQUEST_PATH = re.compile(r"^data/data-atlas/source-reviews/[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.request\.json$")
_REGISTRY_BYTES = 1024 * 1024
_RFC3339 = re.compile(r"^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$")
_RESERVED_OUTPUT_COMPONENTS = frozenset({"public", "custody", "raw"})


class CollectionError(RuntimeError):
    """Sanitized collection contract failure."""


class TransientCollectionError(CollectionError):
    pass


class HTTPStatusError(CollectionError):
    def __init__(self, status: int):
        if isinstance(status, bool) or not isinstance(status, int) or not 100 <= status <= 599:
            raise CollectionError("invalid HTTP status")
        self.status = status
        super().__init__(f"HTTP status {status}")


def _exact(value: Any, keys: set[str], label: str) -> None:
    if not isinstance(value, dict) or set(value) != keys:
        raise CollectionError(f"invalid {label}")


def _text(value: Any, maximum: int, label: str) -> None:
    if not isinstance(value, str) or not value or len(value) > maximum or value != value.strip() or "\0" in value:
        raise CollectionError(f"invalid {label}")


def _integer(value: Any, low: int, high: int, label: str) -> None:
    if isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high:
        raise CollectionError(f"invalid {label}")


def _https_url(value: Any, label: str) -> None:
    if not isinstance(value, str) or len(value) > 2048:
        raise CollectionError(f"invalid {label}")
    try:
        PinnedHTTPSConnection(value)
    except TransportError as exc:
        raise CollectionError(f"invalid {label}") from None


def _timestamp_value(value: Any, label: str) -> datetime:
    if not isinstance(value, str) or len(value) > 40 or not _RFC3339.fullmatch(value):
        raise CollectionError(f"invalid {label}")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        raise CollectionError(f"invalid {label}") from None
    if parsed.utcoffset() is None:
        raise CollectionError(f"invalid {label}")
    return parsed.astimezone(timezone.utc)


def _reject_duplicate_keys(pairs):
    value = {}
    for key, item in pairs:
        if key in value:
            raise CollectionError("invalid source registry")
        value[key] = item
    return value


def _validate_seal(seal: Any) -> None:
    _exact(seal, {"requestPath", "requestSha256", "snapshotSha256", "decisionSha256", "reviewerActor", "decidedAt",
                  "reviewRuleVersion", "permissions", "terms", "attribution", "notes"}, "review seal")
    for key in ("requestSha256", "snapshotSha256", "decisionSha256"):
        if not isinstance(seal[key], str) or not re.fullmatch(r"[a-f0-9]{64}", seal[key]):
            raise CollectionError("invalid review seal")
    _exact(seal["permissions"], {"storeRaw", "quote", "summarize", "normalize", "derive", "redistribute"}, "permissions")
    if any(type(value) is not bool for value in seal["permissions"].values()):
        raise CollectionError("invalid permissions")
    _exact(seal["terms"], {"url", "observedAt", "bodySha256"}, "terms")
    _https_url(seal["terms"]["url"], "terms URL")
    if not isinstance(seal["terms"]["bodySha256"], str) or not re.fullmatch(r"[a-f0-9]{64}", seal["terms"]["bodySha256"]):
        raise CollectionError("invalid terms")
    if not isinstance(seal["requestPath"], str) or not _REQUEST_PATH.fullmatch(seal["requestPath"]):
        raise CollectionError("invalid request path")
    if not isinstance(seal["reviewerActor"], str) or not _ID.fullmatch(seal["reviewerActor"]):
        raise CollectionError("invalid reviewer actor")
    if not isinstance(seal["reviewRuleVersion"], str) or not _RULE.fullmatch(seal["reviewRuleVersion"]):
        raise CollectionError("invalid review rule")
    _text(seal["attribution"], 1000, "attribution")
    if seal["notes"] is not None:
        _text(seal["notes"], 4000, "notes")
    observed = _timestamp_value(seal["terms"]["observedAt"], "terms timestamp")
    decided = _timestamp_value(seal["decidedAt"], "decision timestamp")
    if observed > decided:
        raise CollectionError("invalid review chronology")


def _validate_source(value: Any) -> None:
    _exact(value, {"sourceId", "service", "officialDatasetId", "provider", "canonicalDocumentUrl", "endpoints",
                   "collection", "license", "status", "reviewSeal"}, "source")
    for key in ("sourceId", "officialDatasetId"):
        if not isinstance(value[key], str) or not _ID.fullmatch(value[key]):
            raise CollectionError("invalid source identifier")
    if not isinstance(value["service"], str) or value["service"] not in SERVICES:
        raise CollectionError("invalid source service")
    _text(value["provider"], 512, "provider")
    _https_url(value["canonicalDocumentUrl"], "canonical document URL")
    endpoints = value["endpoints"]
    if not isinstance(endpoints, list) or not 1 <= len(endpoints) <= 32:
        raise CollectionError("invalid endpoints")
    previous = ""
    for endpoint in endpoints:
        _exact(endpoint, {"url", "credentialEnv", "maxRequestsPerMinute", "maxPageSize"}, "endpoint")
        _https_url(endpoint["url"], "endpoint URL")
        if endpoint["url"] <= previous:
            raise CollectionError("invalid endpoint ordering")
        previous = endpoint["url"]
        credential = endpoint["credentialEnv"]
        if credential is not None and (not isinstance(credential, str) or not _ENV_NAME.fullmatch(credential)):
            raise CollectionError("invalid credential reference")
        _integer(endpoint["maxRequestsPerMinute"], 1, 100000, "request rate")
        _integer(endpoint["maxPageSize"], 1, 100000, "page size")
    _exact(value["collection"], {"pagination", "closure", "retryableStatuses"}, "collection")
    collection = value["collection"]
    if (not isinstance(collection["pagination"], str)
            or collection["pagination"] not in {"page", "cursor", "none"}
            or not isinstance(collection["closure"], str)
            or collection["closure"] not in {"total-count", "next-cursor", "empty-page", "single-response"}):
        raise CollectionError("invalid collection")
    statuses = collection["retryableStatuses"]
    if (not isinstance(statuses, list) or len(statuses) > 16
            or any(isinstance(item, bool) or not isinstance(item, int) or not 400 <= item <= 599
                   for item in statuses)
            or statuses != sorted(set(statuses))):
        raise CollectionError("invalid retry statuses")
    _exact(value["license"], {"type", "termsUrl", "attribution", "rawRetentionDays", "correctionUrl"}, "license")
    license_value = value["license"]
    _text(license_value["type"], 512, "license type")
    _https_url(license_value["termsUrl"], "license URL")
    _text(license_value["attribution"], 1000, "attribution")
    _integer(license_value["rawRetentionDays"], 0, 3650, "retention")
    if license_value["correctionUrl"] is not None:
        _https_url(license_value["correctionUrl"], "correction URL")
    if not isinstance(value["status"], str) or value["status"] not in {"research", "approved", "blocked", "retired"}:
        raise CollectionError("invalid source status")
    if value["status"] == "research":
        if value["reviewSeal"] is not None:
            raise CollectionError("invalid source status")
    else:
        _validate_seal(value["reviewSeal"])


def _load_registry(path: str, expected_sha256: str | None = None) -> dict[str, Any]:
    if expected_sha256 is not None and (not isinstance(expected_sha256, str) or not re.fullmatch(r"[a-f0-9]{64}", expected_sha256)):
        raise CollectionError("invalid source registry pin")
    supplied = Path(path)
    try:
        lexical = supplied if supplied.is_absolute() else Path.cwd() / supplied
        if lexical != Path(os.path.realpath(lexical)):
            raise CollectionError("noncanonical registry path")
        registry_path = lexical
        info = registry_path.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_size > _REGISTRY_BYTES:
            raise CollectionError("invalid source registry")
        data = registry_path.read_bytes()
        if len(data) > _REGISTRY_BYTES or data.startswith(b"\xef\xbb\xbf"):
            raise CollectionError("invalid source registry")
        if expected_sha256 is not None and hashlib.sha256(data).hexdigest() != expected_sha256:
            raise CollectionError("source registry pin mismatch")
        value = json.loads(data.decode("utf-8", "strict"), object_pairs_hook=_reject_duplicate_keys)
    except CollectionError:
        raise
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        raise CollectionError("invalid source registry") from None
    _exact(value, {"schemaVersion", "sources"}, "registry")
    if value["schemaVersion"] != "source-registry-v1" or not isinstance(value["sources"], list) or len(value["sources"]) > 64:
        raise CollectionError("invalid source registry")
    previous = ""
    for source in value["sources"]:
        _validate_source(source)
        if source["sourceId"] <= previous:
            raise CollectionError("invalid source ordering")
        previous = source["sourceId"]
    return value


def retry_page(operation: Callable[[], Any], *, retryable_statuses: set[int] | frozenset[int],
               sleep: Callable[[float], None] = time.sleep, max_attempts: int = 3) -> Any:
    """Run at most three total attempts; only explicit transient failures retry."""
    if isinstance(max_attempts, bool) or not isinstance(max_attempts, int) or not 1 <= max_attempts <= 3:
        raise CollectionError("invalid retry attempts")
    for attempt in range(max_attempts):
        try:
            return operation()
        except BaseException as exc:
            retryable_status = (isinstance(exc, HTTPStatusError) and exc.status in retryable_statuses
                                and (exc.status == 429 or 500 <= exc.status <= 599))
            retryable = isinstance(exc, TransientCollectionError) or retryable_status
            if not retryable or attempt == max_attempts - 1:
                raise
            sleep(2 ** attempt)
    raise AssertionError("unreachable")


@dataclass(repr=False)
class AdapterContext:
    service: str
    mode: str
    dataset_version: str
    sources: tuple[dict[str, Any], ...]
    _credentials: dict[tuple[str, str], str] = field(default_factory=dict, repr=False)
    _transport_factory: Callable[..., Any] = field(default=PinnedHTTPSConnection, repr=False)
    _connect_timeout: int = field(default=CONNECT_TIMEOUT, repr=False)
    _read_timeout: int = field(default=READ_TIMEOUT, repr=False)
    identity_ledger: str | None = None
    identity_ledger_sha256: str | None = None
    previous_employment_shard: str | None = None
    previous_employment_shard_sha256: str | None = None
    metadata_input: str | None = None
    metadata_input_sha256: str | None = None
    metadata_observed_at: str | None = None
    fixture_input: str | None = None
    accept_synthetic_input: bool = False
    source_observed_at: str | None = None
    decoded_bytes_limit: int | None = field(default=None, repr=False)
    effective_row_limit: int | None = field(default=None, repr=False)
    transport_injected: bool = field(default=False, repr=False)
    generated_at: str | None = None
    source_registry: str | None = None
    source_registry_sha256: str | None = None
    _monotonic: Callable[[], float] = field(default=time.monotonic, repr=False)
    _sleep: Callable[[float], None] = field(default=time.sleep, repr=False)

    def credential_for(self, source_id: str, endpoint: str) -> str | None:
        if not isinstance(source_id, str):
            raise CollectionError("invalid source identifier")
        if not isinstance(endpoint, str):
            raise CollectionError("invalid endpoint")
        return self._credentials.get((source_id, endpoint))

    def transport(self, source_id: str, endpoint: str, **overrides: int):
        if self.mode != "live" or not any(source["sourceId"] == source_id and any(item["url"] == endpoint for item in source["endpoints"]) for source in self.sources):
            raise CollectionError("transport endpoint rejected")
        if set(overrides) - {"connect_timeout", "read_timeout"}:
            raise CollectionError("invalid transport limits")
        effective = {
            "connect_timeout": overrides.get("connect_timeout", self._connect_timeout),
            "read_timeout": overrides.get("read_timeout", self._read_timeout),
        }
        for name, ceiling in (("connect_timeout", self._connect_timeout),
                              ("read_timeout", self._read_timeout)):
            value = effective[name]
            if isinstance(value, bool) or not isinstance(value, int) or value <= 0 or value > ceiling:
                raise CollectionError("invalid transport limits")
        return self._transport_factory(endpoint, **effective)

    def fetch_page(self, operation: Callable[[], Any], source_id: str, *, max_attempts: int = 3) -> Any:
        source = next((item for item in self.sources if item["sourceId"] == source_id), None)
        if source is None:
            raise CollectionError("unknown source")
        return retry_page(operation, retryable_statuses=set(source["collection"]["retryableStatuses"]), sleep=self._sleep, max_attempts=max_attempts)


def _canonical_private_directory(path: Path, label: str) -> Path:
    if not path.is_absolute() or path != Path(os.path.realpath(path)):
        raise CollectionError(f"invalid {label}")
    try:
        info = path.stat()
    except OSError as exc:
        raise CollectionError(f"invalid {label}") from None
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise CollectionError(f"invalid {label}")
    return path


def _within(path: Path, root: Path) -> bool:
    try:
        path.relative_to(root)
        return True
    except ValueError:
        return False


def _safe_output_parent(path: Path, *, protected_roots: tuple[Path, ...] = ()) -> Path:
    """Validate one caller-owned private candidate parent without disclosing it."""
    parent = Path(path)
    if not parent.is_absolute() or parent != Path(os.path.realpath(parent)):
        raise CollectionError("invalid candidate parent")
    if any(component in _RESERVED_OUTPUT_COMPONENTS for component in parent.parts[1:]):
        raise CollectionError("invalid candidate parent")
    current = Path(parent.anchor)
    try:
        for component in parent.parts[1:]:
            current /= component
            info = current.lstat()
            if not stat.S_ISDIR(info.st_mode) or stat.S_ISLNK(info.st_mode):
                raise CollectionError("invalid candidate parent")
        info = parent.lstat()
    except CollectionError:
        raise
    except OSError:
        raise CollectionError("invalid candidate parent") from None
    if (not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid()
            or stat.S_IMODE(info.st_mode) != 0o700):
        raise CollectionError("invalid candidate parent")

    repo = Path(__file__).resolve().parents[2]
    roots = (repo, repo / "public", repo / "data/data-atlas/source-reviews", *protected_roots)
    for root in roots:
        resolved_root = Path(os.path.realpath(root))
        if _within(parent, resolved_root) or _within(resolved_root, parent):
            raise CollectionError("invalid candidate parent")
    return parent


def _safe_relative(value: Any) -> str:
    if not isinstance(value, str) or not value or "\\" in value:
        raise CollectionError("invalid output path")
    path = PurePosixPath(value)
    if path.is_absolute() or any(part in {"", ".", ".."} for part in path.parts) or path.as_posix() != value:
        raise CollectionError("invalid output path")
    return value


def _prepare_paths(args) -> tuple[Path, Path, Path, Path, Path]:
    if not isinstance(args.dataset_version, str) or not _SAFE_SEGMENT.fullmatch(args.dataset_version):
        raise CollectionError("invalid dataset version")
    repo = Path(__file__).resolve().parents[2]
    raw_root = _canonical_private_directory(Path(args.raw_root), "raw root")
    candidate = Path(args.candidate)
    receipt = Path(args.receipt)
    if not candidate.is_absolute() or not receipt.is_absolute():
        raise CollectionError("output paths must be absolute")
    output_parent = getattr(args, "output_parent", None)
    expected_parent = (Path(output_parent) if output_parent is not None
                       else Path(os.environ.get("TMPDIR", "/tmp")) / "data-atlas-candidates" / args.service)
    expected_parent = _safe_output_parent(
        expected_parent, protected_roots=(raw_root, raw_root.parent))
    expected = expected_parent / args.dataset_version
    if candidate != expected or candidate != Path(os.path.realpath(candidate.parent)) / candidate.name:
        raise CollectionError("invalid candidate namespace")
    if receipt != Path(os.path.realpath(receipt.parent)) / receipt.name:
        raise CollectionError("invalid receipt path")
    _canonical_private_directory(receipt.parent, "receipt parent")
    if raw_root.name != "raw" or receipt.parent != raw_root.parent or receipt.name != "collection-receipt.json":
        raise CollectionError("invalid external run layout")
    raw_target = raw_root / args.service / args.dataset_version
    _canonical_private_directory(raw_target.parent, "raw service parent")
    paths = (raw_root, raw_target, candidate, receipt, repo)
    if any(_within(path, repo) for path in (raw_root, raw_target, candidate, receipt)):
        raise CollectionError("repository output rejected")
    if any(_within(a, b) or _within(b, a) for index, a in enumerate((raw_target, candidate, receipt)) for b in (raw_target, candidate, receipt)[index + 1:]):
        raise CollectionError("overlapping outputs")
    if candidate.exists() or raw_target.exists() or receipt.exists():
        raise CollectionError("output collision")
    return paths


def _bytes_descriptor(item: Any, *, candidate: bool, raw_index: int = 0) -> tuple[str, bytes, int]:
    required = {"path", "bytes", "rows"} if candidate else {"sourceId", "pageIdentity", "content", "rowCount"}
    _exact(item, required, "output descriptor")
    path = _safe_relative(item["path"]) if candidate else f"page-{raw_index:06d}.payload"
    body = item["bytes"] if candidate else item["content"]
    if not isinstance(body, bytes):
        raise CollectionError("invalid output bytes")
    rows = item["rows"] if candidate else item["rowCount"]
    if isinstance(rows, bool) or not isinstance(rows, int) or rows < 0:
        raise CollectionError("invalid row count")
    return path, body, rows


def _actual_candidate_rows(relative: str, body: bytes, max_rows: int) -> int:
    if relative.endswith(".json"):
        metadata_json = (relative in {"manifest.json", "compilation/lineage-receipt.json", "compilation/certification-receipt.json", "compilation/apartment-receipt.json", "verification/receipt.json", "verification/candidate-v1.json"}
                         or relative.startswith("schemas/"))
        value = bounded_json_loads(body, max_rows=ROWS if metadata_json else max_rows)
        if relative == "shards/0000.json" and isinstance(value, dict) and isinstance(value.get("records"), list):
            return len(value["records"])
        if (relative in {"manifest.json", "search-index.json", "calendar/general-2026.json", "compilation/lineage-receipt.json", "compilation/certification-receipt.json", "compilation/apartment-receipt.json", "verification/receipt.json",
                         "verification/candidate-v1.json"}
                or relative.startswith("schemas/")):
            return 0
        if isinstance(value, list):
            return len(value)
        if isinstance(value, dict):
            for key in ("rows", "items", "data", "records"):
                if isinstance(value.get(key), list):
                    return len(value[key])
            return 1
    if relative.endswith((".jsonl", ".ndjson")):
        count = 0
        for line in body.splitlines():
            if not line.strip():
                continue
            count += 1
            if count > max_rows:
                raise CollectionError("candidate row limit exceeded")
            bounded_json_loads(line, max_rows=max_rows)
        return count
    raise CollectionError("unsupported candidate file")


def _write_stage(parent: Path, descriptors: list[Any], *, candidate: bool,
                 max_bytes: int, max_rows: int,
                 stage_hook: Callable[[], None] | None = None) -> tuple[Path, list[dict[str, Any]], int]:
    stage = parent / f".stage-{uuid.uuid4().hex}"
    stage.mkdir(mode=0o700)
    inventory, names, rows, total_bytes = [], set(), 0, 0
    try:
        for index, item in enumerate(descriptors, 1):
            relative, body, row_count = _bytes_descriptor(item, candidate=candidate, raw_index=index)
            total_bytes += len(body)
            if len(body) > max_bytes or total_bytes > max_bytes:
                raise CollectionError("output byte limit exceeded")
            actual = 0
            if candidate:
                actual = _actual_candidate_rows(relative, body, max_rows)
                if actual != row_count:
                    raise CollectionError("candidate row count mismatch")
            if relative in names:
                raise CollectionError("duplicate output path")
            names.add(relative)
            target = stage / relative
            target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            if target.exists():
                raise CollectionError("output collision")
            with target.open("xb") as handle:
                os.chmod(handle.fileno(), 0o600)
                handle.write(body)
                handle.flush()
                os.fsync(handle.fileno())
            if stage_hook is not None:
                stage_hook()
            entry = {"path": relative, "sha256": hashlib.sha256(body).hexdigest(), "bytes": len(body)}
            if candidate:
                entry["recordCount"] = row_count
            else:
                entry.update(sourceId=item["sourceId"], pageIdentity=item["pageIdentity"], rowCount=row_count)
            inventory.append(entry)
            rows += actual
            if rows > max_rows:
                raise CollectionError("candidate row limit exceeded")
        inventory.sort(key=lambda item: item["path"])
        return stage, inventory, rows
    except BaseException:
        shutil.rmtree(stage, ignore_errors=True)
        raise


def _timestamp() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _generator_commit(repo: Path) -> str | None:
    try:
        value = subprocess.run(["git", "rev-parse", "HEAD"], cwd=repo, check=True, capture_output=True, text=True, timeout=5).stdout.strip()
        return value if re.fullmatch(r"[a-f0-9]{40}", value) else None
    except (OSError, subprocess.SubprocessError):
        return None


def _remove_owned_regular_name(path: Path, identity: tuple[int, int]) -> bool:
    """Unlink a collector-unique regular-file name only if identity still binds."""
    try:
        parent_fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    except OSError:
        return False
    try:
        try:
            info = os.stat(path.name, dir_fd=parent_fd, follow_symlinks=False)
        except FileNotFoundError:
            return True
        if ((info.st_dev, info.st_ino) != identity or not stat.S_ISREG(info.st_mode)):
            return False
        os.unlink(path.name, dir_fd=parent_fd)
        os.fsync(parent_fd)
        return True
    except OSError:
        return False
    finally:
        os.close(parent_fd)


def _rollback_owned_receipt(path: Path, identity: tuple[int, int],
                            restore_noreplace: Callable[[Path, Path], None]) -> bool:
    """Quarantine the canonical name, deleting owned or restoring foreign."""
    quarantine = path.parent / f".receipt-rollback-{uuid.uuid4().hex}"
    try:
        parent_fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    except OSError:
        return False
    try:
        try:
            _rename_noreplace(path, quarantine)
            os.fsync(parent_fd)
        except (CollectionError, OSError):
            return False
        try:
            quarantined = quarantine.lstat()
        except OSError:
            return False
        quarantined_identity = (quarantined.st_dev, quarantined.st_ino)
        if quarantined_identity == identity and stat.S_ISREG(quarantined.st_mode):
            return _remove_owned_regular_name(quarantine, identity)

        # The canonical name held foreign bytes.  Put that exact inode back
        # without replacing anything that appeared at the canonical name.
        try:
            restore_noreplace(quarantine, path)
            os.fsync(parent_fd)
            restored = path.lstat()
        except (CollectionError, OSError):
            return False
        if ((restored.st_dev, restored.st_ino) != quarantined_identity
                or stat.S_IFMT(restored.st_mode) != stat.S_IFMT(quarantined.st_mode)
                or quarantine.exists()):
            return False
        return True
    finally:
        os.close(parent_fd)


def _write_receipt(path: Path, receipt: dict[str, Any], mutation_hook: Callable[[str], None] | None = None,
                   *, restore_noreplace: Callable[[Path, Path], None] | None = None) -> None:
    body = (json.dumps(receipt, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode("utf-8")
    temporary = path.parent / f".stage-{uuid.uuid4().hex}"
    staged_identity: tuple[int, int] | None = None
    linked = False
    try:
        with temporary.open("xb") as handle:
            os.chmod(handle.fileno(), 0o600)
            handle.write(body)
            handle.flush()
            os.fsync(handle.fileno())
            staged_identity = (os.fstat(handle.fileno()).st_dev, os.fstat(handle.fileno()).st_ino)
        os.link(temporary, path)  # atomic and no-replace
        linked = True
        parent_fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            os.fsync(parent_fd)
        finally:
            os.close(parent_fd)
        if mutation_hook:
            mutation_hook("after_receipt_link_before_verify")
        try:
            installed = path.lstat()
        except OSError:
            raise CollectionError("receipt ownership indeterminate") from None
        if (installed.st_dev, installed.st_ino) != staged_identity or not stat.S_ISREG(installed.st_mode):
            raise CollectionError("receipt ownership indeterminate")
    except BaseException as exc:
        restore = _rename_noreplace if restore_noreplace is None else restore_noreplace
        if linked and staged_identity is not None and not _rollback_owned_receipt(path, staged_identity, restore):
            raise CollectionError("receipt rollback ownership indeterminate") from None
        if isinstance(exc, FileExistsError):
            raise CollectionError("output collision") from None
        raise
    finally:
        if staged_identity is not None:
            _remove_owned_regular_name(temporary, staged_identity)


def _verify_inventory(root: Path, expected: dict[str, tuple[Any, ...]]) -> None:
    """Verify the installed name still binds the exact staged tree closure."""
    parent_fd = root_fd = None
    try:
        parent_fd = os.open(root.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        named = os.stat(root.name, dir_fd=parent_fd, follow_symlinks=False)
        root_fd = _open_directory_at(parent_fd, root.name)
        opened = os.fstat(root_fd)
        expected_root = expected.get(".")
        if (expected_root is None or expected_root[0] != "directory"
                or not _same_inode_type(named, opened)
                or (opened.st_dev, opened.st_ino) != (expected_root[1], expected_root[2])
                or not _tree_matches_inventory(root_fd, expected)):
            raise CollectionError("published inventory mismatch")
        rebound = os.stat(root.name, dir_fd=parent_fd, follow_symlinks=False)
        if not _same_inode_type(rebound, opened):
            raise CollectionError("published inventory mismatch")
    except CollectionError:
        raise
    except OSError:
        raise CollectionError("published inventory mismatch") from None
    finally:
        if root_fd is not None:
            os.close(root_fd)
        if parent_fd is not None:
            os.close(parent_fd)


def _rename_noreplace(source: Path, target: Path) -> None:
    """Atomically install one directory without replacing any target inode."""
    libc = ctypes.CDLL(None, use_errno=True)
    function = getattr(libc, "renameat2", None)
    if function is None:
        raise CollectionError("atomic no-replace unavailable")
    function.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
    function.restype = ctypes.c_int
    result = function(-100, os.fsencode(source), -100, os.fsencode(target), 1)
    if result:
        error = ctypes.get_errno()
        if error == errno.EEXIST:
            raise CollectionError("output collision")
        if error in {errno.ENOSYS, errno.EINVAL, errno.EOPNOTSUPP}:
            raise CollectionError("atomic no-replace unavailable")
        raise CollectionError("atomic install failed")


def _rename_exchange_at(left_fd: int, left: str | Path, right_fd: int, right: str | Path) -> None:
    """Atomically exchange two names without an identity race."""
    libc = ctypes.CDLL(None, use_errno=True)
    function = getattr(libc, "renameat2", None)
    if function is None:
        raise CollectionError("atomic exchange unavailable")
    function.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
    function.restype = ctypes.c_int
    if function(left_fd, os.fsencode(left), right_fd, os.fsencode(right), 2):
        raise CollectionError("atomic exchange failed")


def _rename_exchange(left: Path, right: Path) -> None:
    _rename_exchange_at(-100, left, -100, right)


def _preflight_noreplace(parent: Path, install: Callable[[Path, Path], None]) -> None:
    token = uuid.uuid4().hex
    source = parent / f".noreplace-source-{token}"
    target = parent / f".noreplace-target-{token}"
    source.mkdir(mode=0o700)
    target.mkdir(mode=0o700)
    target_inode = (target.stat().st_dev, target.stat().st_ino)
    try:
        try:
            install(source, target)
        except CollectionError as exc:
            if str(exc) != "output collision":
                raise
        else:
            raise CollectionError("atomic no-replace unavailable")
        if not source.is_dir() or (target.stat().st_dev, target.stat().st_ino) != target_inode:
            raise CollectionError("atomic no-replace unavailable")
        target.rmdir()
        install(source, target)
        if source.exists() or not target.is_dir():
            raise CollectionError("atomic no-replace unavailable")
    finally:
        shutil.rmtree(source, ignore_errors=True)
        shutil.rmtree(target, ignore_errors=True)


def _same_inode_type(left: os.stat_result, right: os.stat_result) -> bool:
    return ((left.st_dev, left.st_ino) == (right.st_dev, right.st_ino)
            and stat.S_IFMT(left.st_mode) == stat.S_IFMT(right.st_mode))


def _open_directory_at(parent_fd: int, name: str) -> int:
    return os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_NONBLOCK,
                   dir_fd=parent_fd)


def _inventory_from_fd(root_fd: int, *, max_entries: int, max_bytes: int) -> dict[str, tuple[Any, ...]]:
    """Inventory one tree; bound every descendant entry, excluding its root."""
    inventory: dict[str, tuple[Any, ...]] = {}
    descendant_entries = 0
    total_bytes = 0

    def count_descendant() -> None:
        nonlocal descendant_entries
        descendant_entries += 1
        if descendant_entries > max_entries:
            raise CollectionError("output entry limit exceeded")

    def add_directory(directory_fd: int, relative: str) -> None:
        nonlocal total_bytes
        opened = os.fstat(directory_fd)
        if not stat.S_ISDIR(opened.st_mode):
            raise CollectionError("invalid staged tree")
        inventory[relative] = ("directory", opened.st_dev, opened.st_ino)
        if relative != ".":
            count_descendant()
        try:
            names = sorted(os.listdir(directory_fd))
        except OSError:
            raise CollectionError("invalid staged tree") from None
        for name in names:
            child_relative = name if relative == "." else f"{relative}/{name}"
            try:
                before = os.stat(name, dir_fd=directory_fd, follow_symlinks=False)
                if stat.S_ISDIR(before.st_mode):
                    child_fd = _open_directory_at(directory_fd, name)
                    try:
                        if not _same_inode_type(before, os.fstat(child_fd)):
                            raise CollectionError("invalid staged tree")
                        add_directory(child_fd, child_relative)
                    finally:
                        os.close(child_fd)
                elif stat.S_ISREG(before.st_mode):
                    child_fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK,
                                       dir_fd=directory_fd)
                    try:
                        opened_child = os.fstat(child_fd)
                        if not _same_inode_type(before, opened_child):
                            raise CollectionError("invalid staged tree")
                        digest = hashlib.sha256()
                        size = 0
                        while True:
                            chunk = os.read(child_fd, min(64 * 1024, max_bytes - total_bytes - size + 1))
                            if not chunk:
                                break
                            size += len(chunk)
                            if total_bytes + size > max_bytes:
                                raise CollectionError("output byte limit exceeded")
                            digest.update(chunk)
                        if size != opened_child.st_size:
                            raise CollectionError("invalid staged tree")
                        inventory[child_relative] = ("regular", opened_child.st_dev,
                                                     opened_child.st_ino, size, digest.hexdigest())
                        total_bytes += size
                        count_descendant()
                    finally:
                        os.close(child_fd)
                else:
                    raise CollectionError("invalid staged tree")
            except OSError:
                raise CollectionError("invalid staged tree") from None

    add_directory(root_fd, ".")
    return inventory


def _staged_tree_inventory(path: Path, *, max_entries: int,
                           max_bytes: int) -> dict[str, tuple[Any, ...]]:
    try:
        root_fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except OSError:
        raise CollectionError("invalid staged tree") from None
    try:
        return _inventory_from_fd(root_fd, max_entries=max_entries, max_bytes=max_bytes)
    finally:
        os.close(root_fd)


def _tree_matches_inventory(root_fd: int, expected: dict[str, tuple[Any, ...]]) -> bool:
    expected_bytes = sum(entry[3] for entry in expected.values() if entry[0] == "regular")
    expected_descendants = len(expected) - (1 if "." in expected else 0)
    try:
        return _inventory_from_fd(root_fd, max_entries=expected_descendants,
                                  max_bytes=expected_bytes) == expected
    except (CollectionError, OSError):
        return False


def _delete_inventory_tree_contents(directory_fd: int, relative: str,
                                    inventory: dict[str, tuple[Any, ...]]) -> bool:
    """Delete only names still bound to the exact pre-install inventory."""
    try:
        names = sorted(os.listdir(directory_fd))
    except OSError:
        return False
    for name in names:
        child_relative = name if relative == "." else f"{relative}/{name}"
        expected = inventory.get(child_relative)
        if expected is None:
            return False
        try:
            before = os.stat(name, dir_fd=directory_fd, follow_symlinks=False)
            if (before.st_dev, before.st_ino) != (expected[1], expected[2]):
                return False
            if expected[0] == "directory" and stat.S_ISDIR(before.st_mode):
                child_fd = _open_directory_at(directory_fd, name)
                try:
                    opened = os.fstat(child_fd)
                    if (not _same_inode_type(before, opened)
                            or not _delete_inventory_tree_contents(child_fd, child_relative, inventory)):
                        return False
                    bound = os.stat(name, dir_fd=directory_fd, follow_symlinks=False)
                    if not _same_inode_type(bound, opened):
                        return False
                    os.rmdir(name, dir_fd=directory_fd)
                finally:
                    os.close(child_fd)
            elif expected[0] == "regular" and stat.S_ISREG(before.st_mode):
                bound = os.stat(name, dir_fd=directory_fd, follow_symlinks=False)
                if (bound.st_dev, bound.st_ino) != (expected[1], expected[2]):
                    return False
                os.unlink(name, dir_fd=directory_fd)
            else:
                return False
        except OSError:
            return False
    return True


def _remove_empty_owned_name(parent_fd: int, name: str, identity: tuple[int, int]) -> bool:
    """Remove an empty directory name only while it binds the opened inode."""
    try:
        directory_fd = _open_directory_at(parent_fd, name)
        try:
            opened = os.fstat(directory_fd)
            if ((opened.st_dev, opened.st_ino) != identity or not stat.S_ISDIR(opened.st_mode)
                    or os.listdir(directory_fd)):
                return False
            bound = os.stat(name, dir_fd=parent_fd, follow_symlinks=False)
            if not _same_inode_type(bound, opened):
                return False
            os.rmdir(name, dir_fd=parent_fd)
            return True
        finally:
            os.close(directory_fd)
    except OSError:
        return False


def _remove_owned_directory(path: Path, inode: tuple[int, int],
                            inventory: dict[str, tuple[Any, ...]], *, label: str,
                            mutation_hook: Callable[[str], None] | None = None) -> bool:
    sentinel_name = f".rollback-{uuid.uuid4().hex}"
    parent_fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    root_fd: int | None = None
    sentinel_identity: tuple[int, int] | None = None
    exchanged = False
    try:
        os.mkdir(sentinel_name, mode=0o700, dir_fd=parent_fd)
        sentinel_info = os.stat(sentinel_name, dir_fd=parent_fd, follow_symlinks=False)
        sentinel_identity = (sentinel_info.st_dev, sentinel_info.st_ino)
        if mutation_hook:
            mutation_hook(f"before_{label}_rollback_exchange")
        try:
            _rename_exchange_at(parent_fd, path.name, parent_fd, sentinel_name)
        except CollectionError:
            return False
        exchanged = True
        if mutation_hook:
            mutation_hook(f"after_{label}_rollback_exchange_before_verify")
        try:
            exchanged_info = os.stat(sentinel_name, dir_fd=parent_fd, follow_symlinks=False)
        except OSError:
            return False
        if ((exchanged_info.st_dev, exchanged_info.st_ino) != inode
                or not stat.S_ISDIR(exchanged_info.st_mode)):
            try:
                current_path = os.stat(path.name, dir_fd=parent_fd, follow_symlinks=False)
                current_sentinel = os.stat(sentinel_name, dir_fd=parent_fd, follow_symlinks=False)
                if (sentinel_identity == (current_path.st_dev, current_path.st_ino)
                        and _same_inode_type(current_sentinel, exchanged_info)):
                    _rename_exchange_at(parent_fd, path.name, parent_fd, sentinel_name)
            except (CollectionError, OSError):
                pass
            return False
        if mutation_hook:
            mutation_hook(f"after_{label}_rollback_identity_check_before_open")
        try:
            root_fd = _open_directory_at(parent_fd, sentinel_name)
        except OSError:
            return False
        opened_root = os.fstat(root_fd)
        expected_root = inventory.get(".")
        if (expected_root is None or expected_root[0] != "directory"
                or (opened_root.st_dev, opened_root.st_ino) != (expected_root[1], expected_root[2])
                or (opened_root.st_dev, opened_root.st_ino) != inode
                or not stat.S_ISDIR(opened_root.st_mode)):
            return False
        if mutation_hook:
            mutation_hook(f"after_{label}_rollback_root_open_before_delete")
        try:
            current_path = os.stat(path.name, dir_fd=parent_fd, follow_symlinks=False)
            current_sentinel = os.stat(sentinel_name, dir_fd=parent_fd, follow_symlinks=False)
        except OSError:
            return False
        names_still_bound = (sentinel_identity == (current_path.st_dev, current_path.st_ino)
                             and _same_inode_type(current_sentinel, opened_root))
        if not names_still_bound or not _tree_matches_inventory(root_fd, inventory):
            if names_still_bound:
                try:
                    _rename_exchange_at(parent_fd, path.name, parent_fd, sentinel_name)
                    exchanged = False
                except (CollectionError, OSError):
                    pass
            return False
        if not _delete_inventory_tree_contents(root_fd, ".", inventory):
            return False
        try:
            bound_root = os.stat(sentinel_name, dir_fd=parent_fd, follow_symlinks=False)
        except OSError:
            return False
        if not _same_inode_type(bound_root, opened_root):
            return False
        os.rmdir(sentinel_name, dir_fd=parent_fd)
        exchanged = False
        if not _remove_empty_owned_name(parent_fd, path.name, sentinel_identity):
            return False
        os.fsync(parent_fd)
        return True
    finally:
        if root_fd is not None:
            os.close(root_fd)
        if sentinel_identity is not None:
            # The original empty sentinel may be at either name after an exchange.
            _remove_empty_owned_name(parent_fd, sentinel_name, sentinel_identity)
            if exchanged:
                _remove_empty_owned_name(parent_fd, path.name, sentinel_identity)
        os.close(parent_fd)


def _reject_credentials(value: Any, secrets: tuple[bytes, ...]) -> None:
    """Reject a credential in any adapter-controlled value without echoing it."""
    if not secrets:
        return
    if isinstance(value, bytes):
        if any(secret in value for secret in secrets):
            raise CollectionError("credential echo rejected")
    elif isinstance(value, str):
        encoded = value.encode("utf-8")
        if any(secret in encoded for secret in secrets):
            raise CollectionError("credential echo rejected")
    elif isinstance(value, dict):
        for key, item in value.items():
            _reject_credentials(key, secrets)
            _reject_credentials(item, secrets)
    elif isinstance(value, (list, tuple)):
        for item in value:
            _reject_credentials(item, secrets)


def _invoke_staged_verifier(verifier: Callable[..., Any], stage: Path, context: AdapterContext) -> None:
    """Pass context when supported without breaking the legacy one-arg hook."""
    try:
        signature = inspect.signature(verifier)
        signature.bind(stage, context)
    except (TypeError, ValueError):
        try:
            inspect.signature(verifier).bind(stage)
        except (TypeError, ValueError):
            raise CollectionError("invalid service adapter") from None
        verifier(stage)
    else:
        verifier(stage, context)


def _select_service_sources(adapter: Any, registry: dict[str, Any], service: str, mode: str) -> list[dict[str, Any]]:
    sources = [
        item for item in registry["sources"]
        if item["service"] == service and item["status"] == "approved"
    ]
    selector_name = "select_production_sources" if mode == "live" else "select_fixture_sources"
    selector = getattr(adapter, selector_name, None)
    if selector is not None:
        if not callable(selector):
            raise CollectionError("invalid service adapter")
        try:
            projected = selector(registry["sources"])
            if not isinstance(projected, (list, tuple)):
                raise CollectionError("invalid service adapter")
            sources = list(projected)
        except (KeyboardInterrupt, SystemExit):
            raise
        except BaseException:
            raise CollectionError("service sources are not fully approved") from None
    if not sources:
        raise CollectionError("service sources are not fully approved")
    return sources


def collect(args, *, adapters=ADAPTERS, transport_factory: Callable[..., Any] | None = None,
            limits: Mapping[str, int] | None = None,
            rename_noreplace: Callable[[Path, Path], None] = _rename_noreplace,
            receipt_rename_noreplace: Callable[[Path, Path], None] = _rename_noreplace,
            mutation_hook: Callable[[str], None] | None = None):
    """Collect one service using an explicitly injected, registered adapter."""
    transport_injected = transport_factory is not None
    if transport_factory is None:
        transport_factory = PinnedHTTPSConnection
    started = _timestamp()
    if (not isinstance(args.service, str) or args.service not in SERVICES
            or not isinstance(args.mode, str) or args.mode not in {"fixture", "live"}):
        raise CollectionError("invalid collection selection")
    metadata_input = getattr(args, "metadata_input", None)
    metadata_pin = getattr(args, "metadata_input_sha256", None)
    metadata_observed_at = getattr(args, "metadata_observed_at", None)
    if args.mode == "fixture" and (metadata_input is not None or metadata_pin is not None or metadata_observed_at is not None):
        raise CollectionError("invalid metadata input")
    if args.service == "certifications" and args.mode == "live" and (not metadata_input or not metadata_pin or not metadata_observed_at):
        raise CollectionError("production metadata input required")
    adapter = adapters.get(args.service)
    if adapter is None:
        raise CollectionError("service adapter is not registered")
    try:
        validated_limits = validate_limits(**dict(limits or {}))
    except TransportError as exc:
        raise CollectionError("invalid collection limits") from None
    registry_pin = getattr(args, "source_registry_sha256", None)
    if args.service in {"certifications", "apartments"}:
        if registry_pin is None:
            raise CollectionError("source registry pin required")
        if getattr(args, "output_parent", None) is None:
            raise CollectionError("candidate output parent required")
    raw_root, raw_target, candidate, receipt_path, repo = _prepare_paths(args)
    registry = _load_registry(args.source_registry, registry_pin)
    service_sources = _select_service_sources(adapter, registry, args.service, args.mode)
    context = AdapterContext(
        args.service, args.mode, args.dataset_version, tuple(service_sources),
        identity_ledger=getattr(args, "identity_ledger", None),
        identity_ledger_sha256=getattr(args, "identity_ledger_sha256", None),
        previous_employment_shard=getattr(args, "previous_employment_shard", None),
        previous_employment_shard_sha256=getattr(args, "previous_employment_shard_sha256", None),
        metadata_input=getattr(args, "metadata_input", None),
        metadata_input_sha256=getattr(args, "metadata_input_sha256", None),
        metadata_observed_at=metadata_observed_at,
        fixture_input=getattr(args, "fixture_input", None),
        accept_synthetic_input=getattr(args, "accept_synthetic_input", False),
        _transport_factory=transport_factory,
        _connect_timeout=validated_limits["connect_timeout"],
        _read_timeout=validated_limits["read_timeout"],
        decoded_bytes_limit=validated_limits["decoded_bytes"],
        effective_row_limit=validated_limits["rows"],
        transport_injected=transport_injected,
        generated_at=getattr(args, "generated_at", None),
        source_registry=args.source_registry,
        source_registry_sha256=registry_pin,
    )
    try:
        preflight = getattr(adapter, "preflight", None)
        if preflight is not None:
            if not callable(preflight):
                raise CollectionError("invalid service adapter")
            preflight(context)
    except (KeyboardInterrupt, SystemExit):
        raise
    except BaseException:
        raise CollectionError("adapter collection failed") from None

    # Prove the actual target filesystems support atomic no-replace only after
    # adapter policy/readiness preflight has rejected unavailable live routes.
    _preflight_noreplace(raw_target.parent, rename_noreplace)
    _preflight_noreplace(candidate.parent, rename_noreplace)

    credentials: dict[tuple[str, str], str] = {}
    if args.mode == "live":
        for source in service_sources:
            for endpoint in source["endpoints"]:
                name = endpoint["credentialEnv"]
                if name is not None:
                    secret = os.environ.get(name)
                    if not secret:
                        raise CollectionError("required credential is unavailable")
                    credentials[(source["sourceId"], endpoint["url"])] = secret
    context._credentials = credentials
    raw_stage = candidate_stage = None
    raw_parent = raw_target.parent
    installed: list[tuple[Path, tuple[int, int], dict[str, tuple[Any, ...]], str]] = []
    cleanup_indeterminate = False
    receipt_committed = False
    primary_error: BaseException | None = None
    try:
        try:
            producer = getattr(adapter, args.mode, None)
            normalizer = getattr(adapter, "normalize", None)
        except (KeyboardInterrupt, SystemExit):
            raise
        except BaseException:
            raise CollectionError("adapter collection failed") from None
        if not callable(producer) or not callable(normalizer):
            raise CollectionError("invalid service adapter")
        try:
            raw_result = producer(context)
        except (KeyboardInterrupt, SystemExit):
            raise
        except BaseException:
            raise CollectionError("adapter collection failed") from None

        secret_bytes = tuple(value.encode("utf-8") for value in credentials.values())
        _reject_credentials(raw_result, secret_bytes)

        if not isinstance(raw_result, dict):
            raise CollectionError("invalid adapter result")
        _exact(raw_result, {"rawPayloads", "pageCount", "rowCount", "candidateRecordCount", "sources"},
               "adapter result")
        for key in ("pageCount", "rowCount", "candidateRecordCount"):
            _integer(raw_result[key], 0, validated_limits["pages" if key == "pageCount" else "rows"], "adapter count")
        payloads = raw_result["rawPayloads"]
        summaries = raw_result["sources"]
        if not isinstance(payloads, list) or not isinstance(summaries, list):
            raise CollectionError("invalid adapter result")

        known_sources = {item["sourceId"] for item in service_sources}
        source_rules = {item["sourceId"]: item["collection"]["closure"] for item in service_sources}
        summary_by_id: dict[str, dict[str, Any]] = {}
        expected_pages: set[tuple[str, str]] = set()
        for summary in summaries:
            _exact(summary, {"sourceId", "declaredTotal", "rowCount", "pageCount", "paginationClosure", "pageIdentities"}, "source summary")
            source_id = summary["sourceId"]
            if (not isinstance(source_id, str) or source_id not in known_sources
                    or source_id in summary_by_id):
                raise CollectionError("invalid source closure")
            for key in ("declaredTotal", "rowCount", "pageCount"):
                if key == "declaredTotal" and summary[key] is None and args.service == "certifications" and source_id == "hrdkorea-ntq-general-schedule-2026":
                    continue
                _integer(summary[key], 0, validated_limits["pages" if key == "pageCount" else "rows"], "source count")
            identities = summary["pageIdentities"]
            valid_identities = (isinstance(identities, list)
                                and all(isinstance(identity, str) and identity and len(identity) <= 512
                                        for identity in identities))
            if (summary["paginationClosure"] is not True or not valid_identities
                    or len(identities) != summary["pageCount"]
                    or len(set(identities)) != len(identities)
                    or (summary["declaredTotal"] is not None and summary["declaredTotal"] != summary["rowCount"])):
                raise CollectionError("invalid source closure")
            if summary["pageCount"] == 0 and (summary["rowCount"] != 0 or source_rules[source_id] not in {"total-count", "next-cursor", "empty-page"}):
                raise CollectionError("invalid zero-row closure")
            summary_by_id[source_id] = summary
            expected_pages.update((source_id, identity) for identity in identities)
        if set(summary_by_id) != known_sources:
            raise CollectionError("incomplete source closure")

        actual_pages: set[tuple[str, str]] = set()
        source_rows = {source_id: 0 for source_id in known_sources}
        for index, item in enumerate(payloads, 1):
            relative, body, rows = _bytes_descriptor(item, candidate=False, raw_index=index)
            source_id = item["sourceId"]
            page_identity = item["pageIdentity"]
            if (not isinstance(source_id, str) or not isinstance(page_identity, str)
                    or not page_identity or len(page_identity) > 512):
                raise CollectionError("invalid page closure")
            identity = (source_id, page_identity)
            if identity in actual_pages or identity not in expected_pages:
                raise CollectionError("invalid page closure")
            actual_pages.add(identity)
            source_rows[source_id] += rows
            if any(secret in body or secret in relative.encode("utf-8") for secret in secret_bytes):
                raise CollectionError("credential echo rejected")
        for source_id, summary in summary_by_id.items():
            if summary["declaredTotal"] is None:
                pages = [p for p in payloads if p["sourceId"] == source_id]
                if not pages or len(pages) > 100 or any(p["rowCount"] != 50 for p in pages[:-1]) or not 0 <= pages[-1]["rowCount"] < 50:
                    raise CollectionError("invalid source closure")
        if actual_pages != expected_pages or len(payloads) != raw_result["pageCount"]:
            raise CollectionError("invalid page closure")
        if any(source_rows[source_id] != summary_by_id[source_id]["rowCount"] for source_id in known_sources):
            raise CollectionError("source row total mismatch")
        if sum(source_rows.values()) != raw_result["rowCount"] or len(actual_pages) != raw_result["pageCount"]:
            raise CollectionError("global collection total mismatch")

        try:
            candidates = normalizer(raw_result, context)
        except (KeyboardInterrupt, SystemExit):
            raise
        except BaseException:
            raise CollectionError("adapter collection failed") from None
        if not isinstance(candidates, list) or not candidates:
            raise CollectionError("invalid candidate output")
        _reject_credentials(candidates, secret_bytes)
        for item in candidates:
            relative, body, _ = _bytes_descriptor(item, candidate=True)
            if any(secret in body or secret in relative.encode("utf-8") for secret in secret_bytes):
                raise CollectionError("credential echo rejected")

        _canonical_private_directory(raw_parent, "raw service parent")
        payloads = sorted(payloads, key=lambda item: (item["sourceId"], item["pageIdentity"]))
        raw_stage, raw_inventory, _ = _write_stage(raw_parent, payloads, candidate=False,
                                                    max_bytes=validated_limits["decoded_bytes"], max_rows=validated_limits["rows"])
        if mutation_hook:
            mutation_hook("after_raw_staging")
        candidate_stage, candidate_inventory, actual_rows = _write_stage(candidate.parent, candidates, candidate=True,
                                                                          max_bytes=validated_limits["decoded_bytes"], max_rows=validated_limits["rows"],
                                                                          stage_hook=(lambda: mutation_hook("during_candidate_staging")) if mutation_hook else None)
        staged_verifier = getattr(adapter, "verify_staged_candidate", None)
        if staged_verifier is not None:
            if not callable(staged_verifier):
                raise CollectionError("invalid service adapter")
            try:
                _invoke_staged_verifier(staged_verifier, candidate_stage, context)
            except (KeyboardInterrupt, SystemExit):
                raise
            except BaseException:
                raise CollectionError("adapter collection failed") from None
        if mutation_hook:
            mutation_hook("after_candidate_staging")
        if actual_rows != raw_result["candidateRecordCount"]:
            raise CollectionError("candidate row count mismatch")

        source_receipts = [dict(summary_by_id[source_id]) for source_id in sorted(known_sources)]
        endpoint_origins = set()
        for source in service_sources:
            for endpoint in source["endpoints"]:
                parsed = urllib.parse.urlsplit(endpoint["url"])
                authority = parsed.hostname.lower()
                if parsed.port not in {None, 443}:
                    authority += f":{parsed.port}"
                endpoint_origins.add(f"https://{authority}")
        receipt = {
            "schemaVersion": "collection-receipt-v1", "service": args.service, "mode": args.mode,
            "datasetVersion": args.dataset_version, "sourceIds": sorted(known_sources), "sources": source_receipts,
            "endpointOrigins": sorted(endpoint_origins),
            "startedAt": started, "finishedAt": _timestamp(), "pageCount": len(actual_pages),
            "rowCount": raw_result["rowCount"], "rawFiles": raw_inventory, "candidateFiles": candidate_inventory,
            "failedPages": [], "generatorCommit": _generator_commit(repo),
        }
        _reject_credentials(receipt, secret_bytes)

        raw_tree_inventory = _staged_tree_inventory(
            raw_stage, max_entries=validated_limits["archive_entries"],
            max_bytes=validated_limits["decoded_bytes"])
        candidate_tree_inventory = _staged_tree_inventory(
            candidate_stage, max_entries=validated_limits["archive_entries"],
            max_bytes=validated_limits["decoded_bytes"])

        if mutation_hook:
            mutation_hook("before_raw_install")
        raw_info = raw_stage.lstat()
        raw_identity = (raw_info.st_dev, raw_info.st_ino)
        rename_noreplace(raw_stage, raw_target)
        raw_stage = None
        installed.append((raw_target, raw_identity, raw_tree_inventory, "raw"))
        if mutation_hook:
            mutation_hook("after_raw_rename_before_verify")
        info = raw_target.lstat()
        if (info.st_dev, info.st_ino) != raw_identity or not stat.S_ISDIR(info.st_mode):
            raise CollectionError("publication ownership indeterminate")
        if mutation_hook:
            mutation_hook("after_raw_install")
            mutation_hook("before_candidate_install")
        candidate_info = candidate_stage.lstat()
        candidate_identity = (candidate_info.st_dev, candidate_info.st_ino)
        rename_noreplace(candidate_stage, candidate)
        candidate_stage = None
        installed.append((candidate, candidate_identity, candidate_tree_inventory, "candidate"))
        if mutation_hook:
            mutation_hook("after_candidate_rename_before_verify")
        info = candidate.lstat()
        if (info.st_dev, info.st_ino) != candidate_identity or not stat.S_ISDIR(info.st_mode):
            raise CollectionError("publication ownership indeterminate")
        _verify_inventory(raw_target, raw_tree_inventory)
        _verify_inventory(candidate, candidate_tree_inventory)
        _write_receipt(receipt_path, receipt, mutation_hook, restore_noreplace=receipt_rename_noreplace)
        receipt_committed = True
        return receipt
    except (KeyboardInterrupt, SystemExit) as exc:
        primary_error = exc
        raise
    except CollectionError as exc:
        primary_error = exc
        raise
    except BaseException:
        primary_error = CollectionError("collection failed")
        raise primary_error from None
    finally:
        if raw_stage is not None:
            shutil.rmtree(raw_stage, ignore_errors=True)
        if candidate_stage is not None:
            shutil.rmtree(candidate_stage, ignore_errors=True)
        if not receipt_committed:
            for path, inode, tree_inventory, label in reversed(installed):
                try:
                    removed = _remove_owned_directory(path, inode, tree_inventory, label=label,
                                                      mutation_hook=mutation_hook)
                except BaseException:
                    removed = False
                if not removed:
                    cleanup_indeterminate = True
            if cleanup_indeterminate:
                if primary_error is not None:
                    primary_error.add_note("publication rollback ownership indeterminate")
                else:
                    raise CollectionError("publication ownership indeterminate") from None


class _SanitizedParser(argparse.ArgumentParser):
    def error(self, message):
        raise CollectionError("invalid arguments")


def _parser() -> argparse.ArgumentParser:
    parser = _SanitizedParser(prog="python3 -m scripts.data_atlas.collect", add_help=False,
                              allow_abbrev=False, exit_on_error=False)
    parser.add_argument("--service", required=True, choices=sorted(SERVICES))
    parser.add_argument("--mode", required=True, choices=("fixture", "live"))
    parser.add_argument("--source-registry", required=True)
    parser.add_argument("--source-registry-sha256")
    parser.add_argument("--dataset-version", required=True)
    parser.add_argument("--raw-root", required=True)
    parser.add_argument("--candidate", required=True)
    parser.add_argument("--output-parent")
    parser.add_argument("--receipt", required=True)
    parser.add_argument("--identity-ledger")
    parser.add_argument("--identity-ledger-sha256")
    parser.add_argument("--previous-employment-shard")
    parser.add_argument("--previous-employment-shard-sha256")
    parser.add_argument("--metadata-input")
    parser.add_argument("--metadata-input-sha256")
    parser.add_argument("--metadata-observed-at")
    parser.add_argument("--fixture-input")
    parser.add_argument("--accept-synthetic-input", action="store_true")
    parser.add_argument("--accept-synthetic", action="store_true", dest="accept_synthetic_input")
    parser.add_argument("--generated-at")
    return parser


def _reject_duplicate_options(argv: list[str]) -> None:
    options = [item.split("=", 1)[0] for item in argv
               if isinstance(item, str) and item.startswith("--")]
    if len(options) != len(set(options)):
        raise CollectionError("invalid arguments")


def main(argv: list[str] | None = None) -> int:
    import sys
    supplied = list(sys.argv[1:] if argv is None else argv)
    if supplied == ["--help"]:
        sys.stdout.write("data-atlas-collector: --service SERVICE --mode MODE --source-registry PATH [--source-registry-sha256 SHA256] --dataset-version VERSION --raw-root PATH --candidate PATH [--output-parent PATH] --receipt PATH\n")
        return 0
    try:
        _reject_duplicate_options(supplied)
        args = _parser().parse_args(supplied)
        if args.service == "company-employment" and args.service not in ADAPTERS:
            from . import opendart_employees
            ADAPTERS[args.service] = opendart_employees.ADAPTER
        if args.service == "certifications" and args.service not in ADAPTERS:
            from . import certifications
            ADAPTERS[args.service] = certifications.ADAPTER
        if args.service == "apartments" and args.service not in ADAPTERS:
            from . import apartments
            ADAPTERS[args.service] = apartments.ADAPTER
        collect(args)
        return 0
    except (CollectionError, TransportError, argparse.ArgumentError):
        sys.stderr.write("data-atlas-collector: collection-failed\n")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
