"""Fail-closed dispatcher for approved Data Atlas source adapters."""

from __future__ import annotations

import argparse
from dataclasses import dataclass, field
from datetime import datetime, timezone
import hashlib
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

from .http_transport import PinnedHTTPSConnection, TransportError, bounded_json_loads, validate_limits

SERVICES = frozenset({"company-employment", "certifications", "apartments", "support-programs", "medical-costs"})
ADAPTERS: dict[str, Any] = {}
_SAFE_SEGMENT = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,126}[A-Za-z0-9])?$")
_ENV_NAME = re.compile(r"^[A-Z][A-Z0-9_]{0,127}$")
_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
_REGISTRY_BYTES = 1024 * 1024


class CollectionError(RuntimeError):
    """Sanitized collection contract failure."""


class TransientCollectionError(CollectionError):
    pass


class HTTPStatusError(CollectionError):
    def __init__(self, status: int):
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
    if not isinstance(value, str):
        raise CollectionError(f"invalid {label}")
    try:
        PinnedHTTPSConnection(value)
    except TransportError as exc:
        raise CollectionError(f"invalid {label}") from None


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
    for key in ("requestPath", "reviewerActor", "decidedAt", "reviewRuleVersion", "attribution"):
        _text(seal[key], 1000, key)
    if seal["notes"] is not None:
        _text(seal["notes"], 4000, "notes")


def _validate_source(value: Any) -> None:
    _exact(value, {"sourceId", "service", "officialDatasetId", "provider", "canonicalDocumentUrl", "endpoints",
                   "collection", "license", "status", "reviewSeal"}, "source")
    for key in ("sourceId", "officialDatasetId"):
        if not isinstance(value[key], str) or not _ID.fullmatch(value[key]):
            raise CollectionError("invalid source identifier")
    if value["service"] not in SERVICES:
        raise CollectionError("invalid source service")
    _text(value["provider"], 512, "provider")
    _https_url(value["canonicalDocumentUrl"], "canonical document URL")
    endpoints = value["endpoints"]
    if not isinstance(endpoints, list) or not 1 <= len(endpoints) <= 16:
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
    if collection["pagination"] not in {"page", "cursor", "none"} or collection["closure"] not in {"total-count", "next-cursor", "empty-page", "single-response"}:
        raise CollectionError("invalid collection")
    statuses = collection["retryableStatuses"]
    if (not isinstance(statuses, list) or len(statuses) > 16 or statuses != sorted(set(statuses))
            or any(isinstance(item, bool) or not isinstance(item, int) or not 400 <= item <= 599 for item in statuses)):
        raise CollectionError("invalid retry statuses")
    _exact(value["license"], {"type", "termsUrl", "attribution", "rawRetentionDays", "correctionUrl"}, "license")
    license_value = value["license"]
    _text(license_value["type"], 512, "license type")
    _https_url(license_value["termsUrl"], "license URL")
    _text(license_value["attribution"], 1000, "attribution")
    _integer(license_value["rawRetentionDays"], 0, 3650, "retention")
    if license_value["correctionUrl"] is not None:
        _https_url(license_value["correctionUrl"], "correction URL")
    if value["status"] not in {"research", "approved", "blocked", "retired"}:
        raise CollectionError("invalid source status")
    if value["status"] == "research":
        if value["reviewSeal"] is not None:
            raise CollectionError("invalid research source")
    else:
        _validate_seal(value["reviewSeal"])


def _load_registry(path: str) -> dict[str, Any]:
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
        value = json.loads(data.decode("utf-8", "strict"))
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
               sleep: Callable[[float], None] = time.sleep) -> Any:
    """Run at most three total attempts; only explicit transient failures retry."""
    for attempt in range(3):
        try:
            return operation()
        except BaseException as exc:
            retryable_status = (isinstance(exc, HTTPStatusError) and exc.status in retryable_statuses
                                and (exc.status == 429 or 500 <= exc.status <= 599))
            retryable = isinstance(exc, TransientCollectionError) or retryable_status
            if not retryable or attempt == 2:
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

    def credential_for(self, source_id: str, endpoint: str) -> str | None:
        return self._credentials.get((source_id, endpoint))

    def transport(self, source_id: str, endpoint: str, **limits: int):
        if self.mode != "live" or not any(source["sourceId"] == source_id and any(item["url"] == endpoint for item in source["endpoints"]) for source in self.sources):
            raise CollectionError("transport endpoint rejected")
        return self._transport_factory(endpoint, **limits)

    def fetch_page(self, operation: Callable[[], Any], source_id: str) -> Any:
        source = next((item for item in self.sources if item["sourceId"] == source_id), None)
        if source is None:
            raise CollectionError("unknown source")
        return retry_page(operation, retryable_statuses=set(source["collection"]["retryableStatuses"]))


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
    expected = Path(os.path.realpath(os.environ.get("TMPDIR", "/tmp"))) / "data-atlas-candidates" / args.service / args.dataset_version
    if candidate != expected or candidate != Path(os.path.realpath(candidate.parent)) / candidate.name:
        raise CollectionError("invalid candidate namespace")
    _canonical_private_directory(candidate.parent, "candidate parent")
    if receipt != Path(os.path.realpath(receipt.parent)) / receipt.name:
        raise CollectionError("invalid receipt path")
    _canonical_private_directory(receipt.parent, "receipt parent")
    if raw_root.name != "raw" or receipt.parent != raw_root.parent or receipt.name != "collection-receipt.json":
        raise CollectionError("invalid external run layout")
    raw_target = raw_root / args.service / args.dataset_version
    paths = (raw_root, raw_target, candidate, receipt, repo)
    if any(_within(path, repo) for path in (raw_root, raw_target, candidate, receipt)):
        raise CollectionError("repository output rejected")
    if candidate.exists() or raw_target.exists() or receipt.exists():
        raise CollectionError("output collision")
    if any(_within(a, b) or _within(b, a) for index, a in enumerate((raw_target, candidate, receipt)) for b in (raw_target, candidate, receipt)[index + 1:]):
        raise CollectionError("overlapping outputs")
    return paths


def _bytes_descriptor(item: Any, *, candidate: bool) -> tuple[str, bytes, int | None]:
    required = {"path", "bytes", "rows"} if candidate else {"path", "bytes", "sourceId", "pageIdentity"}
    _exact(item, required, "output descriptor")
    path = _safe_relative(item["path"])
    body = item["bytes"]
    if not isinstance(body, bytes):
        raise CollectionError("invalid output bytes")
    rows = item.get("rows")
    if candidate and (isinstance(rows, bool) or not isinstance(rows, int) or rows < 0):
        raise CollectionError("invalid row count")
    return path, body, rows


def _actual_candidate_rows(relative: str, body: bytes, max_rows: int) -> int:
    if relative.endswith(".json"):
        value = bounded_json_loads(body, max_rows=max_rows)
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
                 max_bytes: int, max_rows: int) -> tuple[Path, list[dict[str, Any]], int]:
    stage = parent / f".stage-{uuid.uuid4().hex}"
    stage.mkdir(mode=0o700)
    inventory, names, rows, total_bytes = [], set(), 0, 0
    try:
        for item in descriptors:
            relative, body, row_count = _bytes_descriptor(item, candidate=candidate)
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
            inventory.append({"path": relative, "sha256": hashlib.sha256(body).hexdigest(), "bytes": len(body)})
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


def _write_receipt(path: Path, receipt: dict[str, Any]) -> None:
    body = (json.dumps(receipt, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode("utf-8")
    temporary = path.parent / f".stage-{uuid.uuid4().hex}"
    try:
        with temporary.open("xb") as handle:
            os.chmod(handle.fileno(), 0o600)
            handle.write(body)
            handle.flush()
            os.fsync(handle.fileno())
        os.link(temporary, path)  # atomic and no-replace
        if path.read_bytes() != body:
            path.unlink(missing_ok=True)
            raise CollectionError("receipt verification failed")
    except FileExistsError as exc:
        raise CollectionError("output collision") from None
    finally:
        temporary.unlink(missing_ok=True)


def _verify_inventory(root: Path, expected: list[dict[str, Any]]) -> None:
    actual: list[dict[str, Any]] = []
    for path in sorted(root.rglob("*")):
        info = path.lstat()
        if stat.S_ISDIR(info.st_mode):
            continue
        if not stat.S_ISREG(info.st_mode):
            raise CollectionError("published output is not regular")
        body = path.read_bytes()
        actual.append({"path": path.relative_to(root).as_posix(), "sha256": hashlib.sha256(body).hexdigest(), "bytes": len(body)})
    if actual != expected:
        raise CollectionError("published inventory mismatch")


def collect(args, *, adapters=ADAPTERS, transport_factory=PinnedHTTPSConnection, limits: Mapping[str, int] | None = None):
    """Collect one service using an explicitly injected, registered adapter."""
    started = _timestamp()
    if args.service not in SERVICES or args.mode not in {"fixture", "live"}:
        raise CollectionError("invalid collection selection")
    adapter = adapters.get(args.service)
    if adapter is None:
        raise CollectionError("service adapter is not registered")
    try:
        validated_limits = validate_limits(**dict(limits or {}))
    except TransportError as exc:
        raise CollectionError("invalid collection limits") from None
    registry = _load_registry(args.source_registry)
    service_sources = [item for item in registry["sources"] if item["service"] == args.service]
    if not service_sources or any(item["status"] != "approved" for item in service_sources):
        raise CollectionError("service sources are not fully approved")
    raw_root, raw_target, candidate, receipt_path, repo = _prepare_paths(args)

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
    context = AdapterContext(args.service, args.mode, args.dataset_version, tuple(service_sources), credentials, transport_factory)
    raw_stage = candidate_stage = None
    installed: list[Path] = []
    try:
        producer = getattr(adapter, args.mode, None)
        normalizer = getattr(adapter, "normalize", None)
        if not callable(producer) or not callable(normalizer):
            raise CollectionError("invalid service adapter")
        raw_result = producer(context)
        _exact(raw_result, {"rawPayloads", "pageCount", "rowCount", "sourceTotal", "paginationClosure", "pageIdentities"}, "adapter result")
        for key in ("pageCount", "rowCount", "sourceTotal"):
            if isinstance(raw_result[key], bool) or not isinstance(raw_result[key], int) or raw_result[key] < 0:
                raise CollectionError("invalid adapter counts")
        if (raw_result["pageCount"] > validated_limits["pages"] or raw_result["rowCount"] > validated_limits["rows"]
                or raw_result["sourceTotal"] != raw_result["rowCount"] or raw_result["paginationClosure"] is not True):
            raise CollectionError("collection closure failed")
        payloads = raw_result["rawPayloads"]
        identities = raw_result["pageIdentities"]
        if (not isinstance(payloads, list) or not isinstance(identities, list) or len(payloads) != raw_result["pageCount"]
                or len(identities) != raw_result["pageCount"] or len(set(identities)) != len(identities)
                or any(not isinstance(item, str) or not item for item in identities)):
            raise CollectionError("invalid page inventory")
        known_sources = {item["sourceId"] for item in service_sources}
        secret_bytes = tuple(value.encode("utf-8") for value in credentials.values())
        for item in payloads:
            relative, body, _ = _bytes_descriptor(item, candidate=False)
            if any(secret in body or secret in relative.encode("utf-8") for secret in secret_bytes):
                raise CollectionError("credential echo rejected")
            if item["sourceId"] not in known_sources or item["pageIdentity"] not in identities:
                raise CollectionError("invalid raw provenance")
        candidates = normalizer(raw_result, context)
        if not isinstance(candidates, list) or not candidates:
            raise CollectionError("invalid candidate output")
        for item in candidates:
            relative, body, _ = _bytes_descriptor(item, candidate=True)
            if any(secret in body or secret in relative.encode("utf-8") for secret in secret_bytes):
                raise CollectionError("credential echo rejected")

        raw_parent = raw_target.parent
        if raw_parent.exists():
            _canonical_private_directory(raw_parent, "raw service parent")
        else:
            if raw_parent.parent != raw_root:
                raise CollectionError("invalid raw namespace")
            raw_parent.mkdir(mode=0o700)
        raw_stage, raw_inventory, _ = _write_stage(raw_parent, payloads, candidate=False,
                                                    max_bytes=validated_limits["decoded_bytes"], max_rows=validated_limits["rows"])
        candidate_stage, candidate_inventory, actual_rows = _write_stage(candidate.parent, candidates, candidate=True,
                                                                          max_bytes=validated_limits["decoded_bytes"], max_rows=validated_limits["rows"])
        if actual_rows != raw_result["rowCount"]:
            raise CollectionError("candidate row count mismatch")

        os.rename(raw_stage, raw_target)
        raw_stage = None
        installed.append(raw_target)
        os.rename(candidate_stage, candidate)
        candidate_stage = None
        installed.append(candidate)
        _verify_inventory(raw_target, raw_inventory)
        _verify_inventory(candidate, candidate_inventory)
        receipt = {
            "schemaVersion": "collection-receipt-v1", "service": args.service, "mode": args.mode,
            "datasetVersion": args.dataset_version, "sourceIds": sorted(known_sources),
            "endpointOrigins": sorted({urllib.parse.urlunsplit(("https", urllib.parse.urlsplit(endpoint["url"]).netloc, "", "", "")) for source in service_sources for endpoint in source["endpoints"]}),
            "startedAt": started, "finishedAt": _timestamp(), "pageCount": raw_result["pageCount"],
            "rowCount": actual_rows, "rawFiles": raw_inventory, "candidateFiles": candidate_inventory,
            "paginationClosure": True, "failedPages": [], "generatorCommit": _generator_commit(repo),
        }
        _write_receipt(receipt_path, receipt)
        return receipt
    except (KeyboardInterrupt, SystemExit):
        raise
    except CollectionError:
        raise
    except BaseException as exc:
        raise CollectionError("collection failed") from None
    finally:
        if raw_stage is not None:
            shutil.rmtree(raw_stage, ignore_errors=True)
        if candidate_stage is not None:
            shutil.rmtree(candidate_stage, ignore_errors=True)
        if not receipt_path.exists():
            for path in reversed(installed):
                shutil.rmtree(path, ignore_errors=True)


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="python3 -m scripts.data_atlas.collect")
    parser.add_argument("--service", required=True, choices=sorted(SERVICES))
    parser.add_argument("--mode", required=True, choices=("fixture", "live"))
    parser.add_argument("--source-registry", required=True)
    parser.add_argument("--dataset-version", required=True)
    parser.add_argument("--raw-root", required=True)
    parser.add_argument("--candidate", required=True)
    parser.add_argument("--receipt", required=True)
    return parser


def main(argv: list[str] | None = None) -> int:
    try:
        collect(_parser().parse_args(argv))
        return 0
    except (CollectionError, TransportError):
        import sys
        sys.stderr.write("data-atlas-collector: collection-failed\n")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
