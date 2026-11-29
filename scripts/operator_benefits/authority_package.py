"""Deterministic private authority-package preparation.

This module creates consistency-bound drafts only.  It never grants source or
publication authority.
"""

from __future__ import annotations

from collections import Counter, defaultdict
import ctypes
import errno
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
from typing import NoReturn
from urllib.parse import urlsplit
import uuid


BATCHES = tuple(f"{group}-{number:02d}" for group in ("domestic", "international") for number in range(1, 41))
SCHEMA = "operator-benefit-authority-assignment-v1"
PACKAGE_SCHEMA = "operator-benefit-authority-package-v1"
MAX_FILES = 400
MAX_BYTES = 64 * 1024 * 1024
MAX_FILE_BYTES = 24 * 1024 * 1024
MAX_DEPTH = 4
MAX_ENTRIES = 800
EXPECTED_COMPANIES = 2000
EXPECTED_DOMESTIC = 1000
EXPECTED_INTERNATIONAL = 1000
EXPECTED_OCCURRENCES = 7340
EXPECTED_COMPATIBLE = 7328
EXPECTED_BLOCKED = 12
EXPECTED_BINDINGS = 1205
EXPECTED_SHARDS = 10
AUTHORITY_BINDING_ID = re.compile(r"binding-[0-9a-f]{64}\Z")
SOURCE_REVIEW_FLAGS = (
    "entity_binding_non_proven",
    "entity_binding_unresolved",
    "entity_binding_conflict",
    "historical_marker",
    "binding_source_missing_or_null",
    "non_null_reason",
    "unsafe_transport",
    "blocked_required_fields",
    "duplicate_occurrence",
)
_AT_FDCWD = -100
_RENAME_NOREPLACE = 1


class AuthorityPackageError(ValueError):
    """A fixed-code rejection that never includes private values."""

    def __init__(self, reason: str):
        self.reason = reason
        super().__init__(f"authority:{reason}")


def _reject(reason: str) -> NoReturn:
    raise AuthorityPackageError(reason)


def _sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _canonical(value: object) -> bytes:
    try:
        return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("utf-8") + b"\n"
    except (TypeError, ValueError, UnicodeError):
        _reject("json")


def _json(data: bytes):
    try:
        text = data.decode("utf-8", "strict")
        value = json.loads(text, object_pairs_hook=_pairs)
    except (UnicodeError, json.JSONDecodeError, AuthorityPackageError):
        _reject("json")
    return value


def _pairs(items):
    result = {}
    for key, value in items:
        if key in result:
            _reject("json-duplicate-key")
        result[key] = value
    return result


def _jsonl(data: bytes) -> list[dict]:
    rows = []
    try:
        lines = data.decode("utf-8", "strict").splitlines()
    except UnicodeError:
        _reject("json")
    for line in lines:
        if not line:
            _reject("jsonl")
        row = _json(line.encode("utf-8"))
        if not isinstance(row, dict):
            _reject("jsonl")
        rows.append(row)
    return rows


def _safe_identifier(value: object) -> str:
    if not isinstance(value, str) or not value or len(value.encode("utf-8")) > 256 or any(ord(c) < 32 or 0xD800 <= ord(c) <= 0xDFFF for c in value):
        _reject("identifier")
    return value


def _safe_text(value: object, limit: int) -> str:
    if not isinstance(value, str) or not value or len(value.encode("utf-8")) > limit or any(ord(c) < 9 or 0xD800 <= ord(c) <= 0xDFFF for c in value):
        _reject("text")
    return value


def _lower_digest(value: object) -> str:
    if not isinstance(value, str) or len(value) != 64 or any(c not in "0123456789abcdef" for c in value):
        _reject("digest")
    return value


def _strict_root(path, *, private: bool) -> Path:
    try:
        raw = os.fspath(path)
        candidate = Path(raw)
        if not candidate.is_absolute() or candidate.resolve(strict=True) != candidate:
            _reject("unsafe-root")
        info = candidate.stat(follow_symlinks=False)
    except (OSError, TypeError, ValueError):
        _reject("unsafe-root")
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or (private and info.st_mode & 0o077):
        _reject("unsafe-root")
    return candidate


def _read_regular(path: Path, *, private: bool, limit: int = MAX_FILE_BYTES) -> bytes:
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    descriptor = None
    try:
        descriptor = os.open(path, flags)
        before = os.fstat(descriptor)
        named = path.stat(follow_symlinks=False)
        if (before.st_dev, before.st_ino) != (named.st_dev, named.st_ino):
            _reject("file-changed")
        if not stat.S_ISREG(before.st_mode):
            _reject("non-regular")
        if before.st_uid != os.getuid() or before.st_nlink != 1 or (private and before.st_mode & 0o077):
            _reject("unsafe-file")
        if before.st_size < 1 or before.st_size > limit:
            _reject("file-bounds")
        chunks = []
        remaining = limit + 1
        while remaining:
            chunk = os.read(descriptor, min(65536, remaining))
            if not chunk:
                break
            chunks.append(chunk)
            remaining -= len(chunk)
        data = b"".join(chunks)
        after = os.fstat(descriptor)
        named_after = path.stat(follow_symlinks=False)
        stable = ("st_dev", "st_ino", "st_mode", "st_uid", "st_nlink", "st_size", "st_mtime_ns", "st_ctime_ns")
        if any(getattr(before, key) != getattr(after, key) or getattr(before, key) != getattr(named_after, key) for key in stable) or len(data) != before.st_size:
            _reject("file-changed")
        return data
    except AuthorityPackageError:
        raise
    except (OSError, TypeError, ValueError):
        _reject("file-read")
    finally:
        if descriptor is not None:
            try:
                os.close(descriptor)
            except OSError:
                pass


def _safe_relative(value: object) -> str:
    if not isinstance(value, str):
        _reject("tree-path")
    path = PurePosixPath(value)
    if not value or path.is_absolute() or any(part in {"", ".", ".."} for part in path.parts) or "\\" in value:
        _reject("tree-path")
    if len(path.parts) > MAX_DEPTH + 1:
        _reject("tree-bounds")
    return value


def _structural_directories(files: set[str]) -> set[str]:
    result = set()
    for filename in files:
        parts = PurePosixPath(filename).parts[:-1]
        for depth in range(1, len(parts) + 1):
            result.add("/".join(parts[:depth]))
    return result


def _walk_exact(root: Path, expected_files: set[str], *, reason: str) -> dict[str, bytes]:
    if len(expected_files) > MAX_FILES:
        _reject("tree-bounds")
    expected_files = {_safe_relative(value) for value in expected_files}
    expected_directories = _structural_directories(expected_files)
    result = {}
    stack = [(root, "", 0)]
    seen_directories = set()
    entries_seen = 0
    total = 0
    while stack:
        directory, prefix, depth = stack.pop()
        if depth > MAX_DEPTH:
            _reject("tree-bounds")
        try:
            entries = os.scandir(directory)
        except (OSError, UnicodeError):
            _reject("tree-read")
        try:
            for entry in entries:
                entries_seen += 1
                if entries_seen > MAX_ENTRIES:
                    _reject("tree-bounds")
                if entry.name in {"", ".", ".."} or "/" in entry.name or "\\" in entry.name:
                    _reject("tree-path")
                relative = f"{prefix}/{entry.name}" if prefix else entry.name
                try:
                    info = entry.stat(follow_symlinks=False)
                except OSError:
                    _reject("tree-read")
                if stat.S_ISDIR(info.st_mode):
                    if relative not in expected_directories:
                        _reject(reason)
                    if info.st_uid != os.getuid() or info.st_mode & 0o077:
                        _reject("unsafe-file")
                    seen_directories.add(relative)
                    stack.append((Path(entry.path), relative, depth + 1))
                elif stat.S_ISREG(info.st_mode):
                    if relative not in expected_files:
                        _reject(reason)
                    if len(result) >= MAX_FILES:
                        _reject("tree-bounds")
                    data = _read_regular(Path(entry.path), private=True)
                    total += len(data)
                    if total > MAX_BYTES:
                        _reject("tree-bounds")
                    result[relative] = data
                else:
                    _reject("non-regular")
        finally:
            entries.close()
    if set(result) != expected_files or seen_directories != expected_directories:
        _reject(reason)
    return dict(sorted(result.items(), key=lambda pair: pair[0].encode("utf-8")))


def _manifest_expected_files(manifest: dict) -> set[str]:
    expected = {"manifest.json"}
    for name in _declared_digests(manifest):
        if "." in PurePosixPath(name).name:
            expected.add(_safe_relative(name))
    shards = manifest.get("source_shards")
    if shards is not None:
        if not isinstance(shards, list):
            _reject("bundle-files")
        expected.add("aggregate.py")
        for shard in shards:
            if not isinstance(shard, dict):
                _reject("bundle-files")
            expected.add(_safe_relative(shard.get("manifest")))
            digests = shard.get("files_sha256")
            if not isinstance(digests, dict):
                _reject("bundle-files")
            expected.update(_safe_relative(name) for name in digests)
    return expected


def _declared_digests(manifest: dict) -> dict[str, str]:
    result = {}
    for key in ("files_sha256", "file_sha256", "outputs_sha256", "sha256"):
        value = manifest.get(key)
        if isinstance(value, dict):
            for name, digest in value.items():
                if isinstance(name, str) and isinstance(digest, str):
                    result[name] = digest
    files = manifest.get("files")
    if isinstance(files, dict):
        for name, value in files.items():
            digest = value.get("sha256") if isinstance(value, dict) else value
            if isinstance(name, str) and isinstance(digest, str):
                result[name] = digest
    return result


def _find_digest(declared: dict[str, str], filename: str) -> str | None:
    aliases = {filename, filename.split(".")[0], filename.replace(".jsonl", "_sha256")}
    for key, value in declared.items():
        if key in aliases or key.endswith("/" + filename):
            return value
    return None


def _declared_observation_count(manifest: dict):
    for value in (
        manifest.get("observation_count"), manifest.get("atomic_lead_count"),
        manifest.get("research_only_atomic_leads"),
        manifest.get("counts", {}).get("observations") if isinstance(manifest.get("counts"), dict) else None,
        manifest.get("files", {}).get("observations.jsonl", {}).get("rows")
        if isinstance(manifest.get("files"), dict) and isinstance(manifest.get("files", {}).get("observations.jsonl"), dict) else None,
    ):
        if isinstance(value, int) and not isinstance(value, bool):
            return value
    return None


def _declared_company_count(manifest: dict):
    for value in (
        manifest.get("company_count"), manifest.get("selected_company_count"), manifest.get("member_count"),
        manifest.get("selected_companies"), manifest.get("coverage_count"),
        manifest.get("counts", {}).get("companies") if isinstance(manifest.get("counts"), dict) else None,
    ):
        if isinstance(value, int) and not isinstance(value, bool):
            return value
    return None


def _projected_https(url: str) -> str | None:
    try:
        parsed = urlsplit(url)
        _ = parsed.port
        raw_authority = parsed.netloc
        valid = (
            parsed.scheme == "https" and bool(parsed.hostname) and parsed.username is None and parsed.password is None
            and "@" not in raw_authority and not any(ord(c) < 33 or ord(c) == 127 for c in raw_authority)
        )
    except (ValueError, UnicodeError):
        valid = False
    return url if valid else None


def _scope_note(row: dict) -> str:
    value = row.get("eligibility_note")
    return value if isinstance(value, str) else ""


def _load_seed(seed_manifest_path, seed_companies_path) -> dict:
    manifest_data = _read_regular(Path(seed_manifest_path), private=False)
    companies_data = _read_regular(Path(seed_companies_path), private=False)
    manifest = _json(manifest_data)
    if not isinstance(manifest, dict) or manifest.get("schema_version") != "benefit-directory-seed-v1" or manifest.get("company_count") != 40053:
        _reject("seed-manifest")
    company_info = manifest.get("companies")
    if not isinstance(company_info, dict) or _lower_digest(company_info.get("sha256")) != _sha(companies_data):
        _reject("seed-digest")
    rows = _jsonl(companies_data)
    ids = []
    names = {}
    for row in rows:
        company_id = _safe_identifier(row.get("company_id"))
        name = _safe_identifier(row.get("display_name"))
        if company_id in names:
            _reject("seed-duplicate")
        ids.append(company_id)
        names[company_id] = name
    if len(ids) != 40053:
        _reject("seed-count")
    ordered = _sha(b"".join((company_id + "\n").encode("utf-8") for company_id in ids))
    if _lower_digest(manifest.get("ordered_id_set_sha256")) != ordered:
        _reject("seed-order")
    artifact = manifest.get("source_artifact")
    if not isinstance(artifact, dict):
        _reject("seed-manifest")
    return {
        "manifest_sha256": _sha(manifest_data), "companies_sha256": _sha(companies_data),
        "edition": _safe_identifier(artifact.get("edition")), "source_digest": _lower_digest(artifact.get("sha256")),
        "ordered_id_set_sha256": ordered, "ids": tuple(ids), "names": names,
    }


def _scan(input_root, seed_manifest_path, seed_companies_path):
    root = _strict_root(input_root, private=True)
    seed = _load_seed(seed_manifest_path, seed_companies_path)
    top_names = set()
    try:
        entries = os.scandir(root)
    except OSError:
        _reject("tree-read")
    try:
        for entry in entries:
            if len(top_names) >= len(BATCHES):
                _reject("bundle-set")
            if entry.name not in BATCHES or not entry.is_dir(follow_symlinks=False):
                _reject("bundle-set")
            info = entry.stat(follow_symlinks=False)
            if info.st_uid != os.getuid() or info.st_mode & 0o077:
                _reject("unsafe-file")
            top_names.add(entry.name)
    except OSError:
        _reject("tree-read")
    finally:
        entries.close()
    if top_names != set(BATCHES):
        _reject("bundle-set")
    bundles = []
    coverage_ids = set()
    observations = []
    existing = reconstructed = 0
    for batch_id in BATCHES:
        manifest_data = _read_regular(root / batch_id / "manifest.json", private=True)
        manifest = _json(manifest_data)
        if not isinstance(manifest, dict):
            _reject("batch-id")
        expected_tree = _manifest_expected_files(manifest)
        if not {"manifest.json", "coverage.jsonl", "observations.jsonl"}.issubset(expected_tree):
            _reject("bundle-files")
        tree = _walk_exact(root / batch_id, expected_tree, reason="bundle-files")
        if not isinstance(manifest, dict) or manifest.get("batch_id") != batch_id:
            _reject("batch-id")
        declared = _declared_digests(manifest)
        for filename in ("coverage.jsonl", "observations.jsonl"):
            expected = _find_digest(declared, filename)
            if expected is None or _lower_digest(expected) != _sha(tree[filename]):
                _reject("historical-digest")
        coverage = _jsonl(tree["coverage.jsonl"])
        batch_ids = []
        names = {}
        for row in coverage:
            company_id = _safe_identifier(row.get("company_id"))
            legal_name = _safe_identifier(row.get("legal_name"))
            if company_id in names or company_id in coverage_ids:
                _reject("coverage-duplicate")
            names[company_id] = legal_name
            batch_ids.append(company_id)
            coverage_ids.add(company_id)
        if len(batch_ids) != 25 or _declared_company_count(manifest) != 25:
            _reject("coverage-count")
        rows = _jsonl(tree["observations.jsonl"])
        if _declared_observation_count(manifest) != len(rows):
            _reject("observation-count")
        for row_number, row in enumerate(rows, 1):
            company_id = _safe_identifier(row.get("company_id"))
            if company_id not in names or _safe_identifier(row.get("legal_name")) != names[company_id]:
                _reject("observation-company")
            _safe_text(row.get("statement"), 128 * 1024)
            url = _safe_text(row.get("source_url"), 8192)
            parsed = urlsplit(url)
            if parsed.username is not None or parsed.password is not None or "@" in parsed.netloc:
                _reject("credential-url")
            observations.append({"namespace": batch_id.split("-", 1)[0], "batch_id": batch_id, "row_number": row_number, "row": row})
        inventory_status = "validated_historical_inventory" if expected_tree == {"manifest.json", "coverage.jsonl", "observations.jsonl"} else "reconstructed_new_authority"
        existing += inventory_status.startswith("validated")
        reconstructed += inventory_status.startswith("reconstructed")
        tree_inventory = [{"path": name, "byte_count": len(data), "sha256": _sha(data)} for name, data in tree.items()]
        bundles.append({
            "batch_id": batch_id, "namespace": batch_id.split("-", 1)[0], "company_count": 25,
            "ordered_company_ids_sha256": _sha(b"".join((value + "\n").encode() for value in batch_ids)),
            "observation_count": len(rows), "original_manifest_sha256": _sha(tree["manifest.json"]),
            "inventory_status": inventory_status, "tree": tree, "tree_inventory": tree_inventory,
            "company_names": names,
        })
    if len(coverage_ids) != EXPECTED_COMPANIES:
        _reject("coverage-count")
    domestic = {value for bundle in bundles if bundle["namespace"] == "domestic" for value in bundle["company_names"]}
    international = coverage_ids - domestic
    if len(domestic) != EXPECTED_DOMESTIC or len(international) != EXPECTED_INTERNATIONAL or not domestic.issubset(set(seed["ids"])):
        _reject("company-authority")
    compatible = []
    blocked = []
    for origin in observations:
        row = origin["row"]
        required = (
            isinstance(row.get("category_guess"), str) and bool(row["category_guess"])
            and isinstance(row.get("eligibility_note"), str)
            and isinstance(row.get("evidence_level"), str) and bool(row["evidence_level"])
            and isinstance(row.get("reviewer_needed"), bool)
        )
        (compatible if required else blocked).append(origin)
    if len(observations) != EXPECTED_OCCURRENCES or len(compatible) != EXPECTED_COMPATIBLE or len(blocked) != EXPECTED_BLOCKED:
        _reject("occurrence-count")
    exact = Counter(_canonical(origin["row"]) for origin in observations)
    if sum(count - 1 for count in exact.values()) != 1:
        _reject("duplicate-count")
    binding_keys = {(origin["row"]["company_id"], origin["row"]["source_url"]) for origin in observations}
    if len(binding_keys) != EXPECTED_BINDINGS:
        _reject("binding-count")
    if existing != 79 or reconstructed != 1:
        _reject("inventory-semantics")
    return root, seed, bundles, observations, compatible, blocked


def inventory_assignment(input_root, seed_manifest_path, seed_companies_path):
    """Return proposed canonical assignment bytes without writing anything."""
    _, seed, bundles, observations, compatible, blocked = _scan(input_root, seed_manifest_path, seed_companies_path)
    manifest = {
        "schema_version": SCHEMA,
        "bundle_count": len(bundles), "coverage_company_count": EXPECTED_COMPANIES,
        "occurrence_count": len(observations), "compatible_occurrence_count": len(compatible),
        "blocked_required_fields_count": len(blocked), "source_binding_count": EXPECTED_BINDINGS,
        "existing_inventory_count": 79, "reconstructed_inventory_count": 1,
        "seed_authority": {
            "manifest_sha256": seed["manifest_sha256"], "companies_sha256": seed["companies_sha256"],
            "edition": seed["edition"], "source_digest": seed["source_digest"],
            "ordered_id_set_sha256": seed["ordered_id_set_sha256"], "company_count": 40053,
        },
        "bundles": [{key: bundle[key] for key in ("batch_id", "namespace", "company_count", "ordered_company_ids_sha256", "observation_count", "original_manifest_sha256", "inventory_status", "tree_inventory")} for bundle in bundles],
    }
    data = _canonical(manifest)
    summary = {key: manifest[key] for key in ("bundle_count", "coverage_company_count", "occurrence_count", "compatible_occurrence_count", "blocked_required_fields_count", "source_binding_count", "existing_inventory_count", "reconstructed_inventory_count")}
    summary["assignment_sha256"] = _sha(data)
    return data, summary


def _origin_pointer(origin: dict) -> dict:
    return {"batch_id": origin["batch_id"], "file": "observations.jsonl", "row_number": origin["row_number"]}


def _occurrence_id(origin: dict) -> str:
    pointer = f"{origin['batch_id']}\0observations.jsonl\0{origin['row_number']}".encode()
    return "occ-" + _sha(pointer)


def expected_authority_binding_id(company_id: str, url: str) -> str:
    return "binding-" + _sha(b"operator-benefit-source-binding-v1\0" + company_id.encode() + b"\0" + url.encode())


def validate_authority_binding_id(value: object, company_id: str, url: str) -> str:
    """Require the exact authority-v5 source binding identity and formula."""
    if (
        not isinstance(value, str)
        or not isinstance(company_id, str)
        or not isinstance(url, str)
        or not AUTHORITY_BINDING_ID.fullmatch(value)
    ):
        raise ValueError("authority-binding-id")
    if value != expected_authority_binding_id(company_id, url):
        raise ValueError("authority-binding-id")
    return value


def _jsonl_bytes(rows) -> bytes:
    return b"".join(_canonical(row) for row in rows)


def _entity_assertions(row: dict) -> set[str]:
    result = set()
    for key in ("entity_binding", "producer_entity_binding"):
        value = row.get(key)
        if isinstance(value, dict):
            value = value.get("legal_entity_binding")
        if value in {"proven", "proven_exact_legal_name", "proven_report_named_exact_legal_entity"}:
            result.add("proven")
        elif value in {"unproven", "historical", "producer_claimed_proven"}:
            result.add(value)
    return result


def _occurrence_review_flags(origin: dict, compatible_ids: set[str], duplicate_ids: set[str]) -> set[str]:
    row = origin["row"]
    assertions = _entity_assertions(row)
    flags = set()
    if not assertions:
        flags.add("entity_binding_unresolved")
    if any(value != "proven" for value in assertions):
        flags.add("entity_binding_non_proven")
    if len(assertions) > 1 or row.get("reason") is not None:
        flags.add("entity_binding_conflict")
    if row.get("historical") is True or "historical" in assertions:
        flags.add("historical_marker")
    if row.get("binding_source_url") is None:
        flags.add("binding_source_missing_or_null")
    if row.get("reason") is not None:
        flags.add("non_null_reason")
    if _projected_https(row["source_url"]) is None:
        flags.add("unsafe_transport")
    occurrence_id = _occurrence_id(origin)
    if occurrence_id not in compatible_ids:
        flags.add("blocked_required_fields")
    if occurrence_id in duplicate_ids:
        flags.add("duplicate_occurrence")
    return flags


def _prepare_files(scan, assignment_sha256: str) -> tuple[dict[str, bytes], dict]:
    _, seed, bundles, observations, compatible, blocked = scan
    files = {}
    for bundle in bundles:
        for relative, data in bundle["tree"].items():
            files[f"sidecars/original/{bundle['batch_id']}/{relative}"] = data
    exact_first = {}
    duplicate_assignments = []
    compatible_ids = {_occurrence_id(origin) for origin in compatible}
    retained = {"domestic": [], "international": []}
    leads = []
    blocked_rows = []
    by_binding = defaultdict(list)
    for origin in observations:
        row = origin["row"]
        occurrence_id = _occurrence_id(origin)
        exact_digest = _sha(_canonical(row))
        pointer = _origin_pointer(origin)
        if exact_digest in exact_first:
            duplicate_assignments.append({
                "schema_version": "operator-benefit-dedupe-review-v1", "duplicate_occurrence_id": occurrence_id,
                "canonical_occurrence_id": exact_first[exact_digest], "row_sha256": exact_digest,
                "review_status": "pending_independent_authority",
            })
        else:
            exact_first[exact_digest] = occurrence_id
        by_binding[(row["company_id"], row["source_url"])].append(origin)
        if occurrence_id in compatible_ids:
            quote = row.get("quote", row.get("source_quote"))
            retained[origin["namespace"]].append({
                "schema_version": "operator-benefit-retained-projection-v1", "occurrence_id": occurrence_id,
                "company_id": row["company_id"], "private_origin": pointer,
                "category": row["category_guess"], "eligibility_note": row["eligibility_note"],
                "evidence_level": row["evidence_level"], "statement": row["statement"], "quote": quote,
                "source_url": row["source_url"], "original_row_sha256": exact_digest,
                "original_non_target_fields": {key: value for key, value in row.items() if key not in {"category_guess", "eligibility_note", "evidence_level", "statement", "quote", "source_quote", "source_url", "company_id"}},
                "authority_status": "pending_independent_authority",
            })
            leads.append({
                "schema_version": "operator-benefit-public-lead-draft-v1", "occurrence_id": occurrence_id,
                "company_id": row["company_id"], "private_origin": pointer,
                "producer_statement_sha256": _sha(row["statement"].encode("utf-8")),
                "scope_note_sha256": _sha(_scope_note(row).encode("utf-8")),
                "source_url_sha256": _sha(row["source_url"].encode("utf-8")),
                "projected_url": _projected_https(row["source_url"]),
                "authority_status": "pending_independent_authority",
            })
        else:
            blocked_rows.append({
                "schema_version": "operator-benefit-blocked-assignment-v1", "occurrence_id": occurrence_id,
                "company_id": row["company_id"], "private_origin": pointer,
                "missing_required_fields": [name for name in ("category_guess", "eligibility_note", "evidence_level", "reviewer_needed") if name not in row or row[name] in (None, "")],
                "status": "blocked_required_fields", "original_row_sha256": exact_digest,
            })
    files["retained/domestic.jsonl"] = _jsonl_bytes(retained["domestic"])
    files["retained/international.jsonl"] = _jsonl_bytes(retained["international"])
    files["assignments/blocked-required-fields.jsonl"] = _jsonl_bytes(blocked_rows)
    files["assignments/dedupe-review.jsonl"] = _jsonl_bytes(duplicate_assignments)
    files["drafts/public-leads.jsonl"] = _jsonl_bytes(sorted(leads, key=lambda row: row["occurrence_id"].encode()))

    names = {}
    for bundle in bundles:
        names.update(bundle["company_names"])
    domestic_ids = sorted((value for bundle in bundles if bundle["namespace"] == "domestic" for value in bundle["company_names"]), key=lambda value: value.encode())
    international_ids = sorted((value for bundle in bundles if bundle["namespace"] == "international" for value in bundle["company_names"]), key=lambda value: value.encode())
    domestic_authority = [{
        "schema_version": "operator-benefit-company-authority-draft-v1", "company_id": company_id,
        "display_name": names[company_id], "identity_status": "seed_authority_bound",
        "seed_edition": seed["edition"], "seed_source_digest": seed["source_digest"],
        "seed_ordered_id_set_sha256": seed["ordered_id_set_sha256"], "authority_status": "pending_independent_authority",
    } for company_id in domestic_ids]
    international_authority = [{
        "schema_version": "operator-benefit-company-authority-draft-v1", "company_id": company_id,
        "display_name": names[company_id], "identity_status": "research_identity_only",
        "domestic_bridge": None, "local_apply_eligible": False, "authority_status": "pending_independent_authority",
    } for company_id in international_ids]
    files["drafts/company-authority-domestic.jsonl"] = _jsonl_bytes(domestic_authority)
    files["drafts/company-authority-international.jsonl"] = _jsonl_bytes(international_authority)

    source_rows = []
    duplicate_ids = {row["duplicate_occurrence_id"] for row in duplicate_assignments}
    aggregate = {flag: {"binding_count": 0, "occurrence_count": 0} for flag in SOURCE_REVIEW_FLAGS}
    for (company_id, url), origins in sorted(by_binding.items(), key=lambda pair: (pair[0][0].encode(), pair[0][1].encode())):
        occurrence_flags = [_occurrence_review_flags(origin, compatible_ids, duplicate_ids) for origin in origins]
        flags = [flag for flag in SOURCE_REVIEW_FLAGS if any(flag in values for values in occurrence_flags)]
        flag_counts = {flag: sum(flag in values for values in occurrence_flags) for flag in flags}
        for flag in flags:
            aggregate[flag]["binding_count"] += 1
            aggregate[flag]["occurrence_count"] += flag_counts[flag]
        blocked_count = sum(_occurrence_id(origin) not in compatible_ids for origin in origins)
        duplicate_count = sum(Counter(_sha(_canonical(origin["row"])) for origin in origins).values()) - len({_sha(_canonical(origin["row"])) for origin in origins})
        binding_id = expected_authority_binding_id(company_id, url)
        source_rows.append({
            "schema_version": "operator-benefit-source-review-assignment-v1", "binding_id": binding_id,
            "binding_sha256": _sha((company_id + "\0" + url).encode()), "company_id": company_id,
            "source_url": url, "source_url_sha256": _sha(url.encode()),
            "projected_url": _projected_https(url), "private_origins": [_origin_pointer(origin) for origin in origins],
            "flags": flags, "flag_occurrence_counts": flag_counts,
            "blocked_occurrence_count": blocked_count, "duplicate_occurrence_count": duplicate_count,
            "entity_review": "pending", "rights_review": "pending", "source_kind_review": "pending",
            "check_time_review": "pending", "body_integrity_review": "pending",
            "review_status": "pending_independent_authority",
        })
    source_rows.sort(key=lambda row: (row["company_id"].encode("utf-8"), row["source_url"].encode("utf-8"), row["binding_id"].encode()))
    for shard in range(EXPECTED_SHARDS):
        selected = [row for index, row in enumerate(source_rows) if index * EXPECTED_SHARDS // len(source_rows) == shard]
        files[f"source-review/shard-{shard:02d}.jsonl"] = _jsonl_bytes(selected)
    shard_manifest = {
        "schema_version": "operator-benefit-source-review-shards-v1", "shard_count": EXPECTED_SHARDS,
        "binding_count": len(source_rows), "ordered_binding_ids_sha256": _sha(b"".join((row["binding_id"] + "\n").encode() for row in source_rows)),
        "shards": [{"path": f"source-review/shard-{shard:02d}.jsonl", "count": sum(index * EXPECTED_SHARDS // len(source_rows) == shard for index in range(len(source_rows)))} for shard in range(EXPECTED_SHARDS)],
    }
    files["source-review/manifest.json"] = _canonical(shard_manifest)
    summary = {
        "schema_version": PACKAGE_SCHEMA, "assignment_sha256": assignment_sha256,
        "bundle_count": 80, "occurrence_count": len(observations), "retained_occurrence_count": len(compatible),
        "blocked_required_fields_count": len(blocked_rows), "dedupe_review_count": len(duplicate_assignments),
        "company_counts": {"domestic": len(domestic_ids), "international": len(international_ids)},
        "source_binding_count": len(source_rows), "source_review_shard_count": EXPECTED_SHARDS,
        "explicit_flag_count": sum(value["occurrence_count"] for value in aggregate.values()),
        "source_review_flag_aggregates": aggregate,
        "authority_status": "pending_independent_authority",
        "local_apply_eligible": False,
    }
    files["manifest.json"] = _canonical(summary)
    return files, summary


def _read_assignment(path, pin: str) -> bytes:
    _lower_digest(pin)
    data = _read_regular(Path(path), private=True, limit=2 * 1024 * 1024)
    if _sha(data) != pin:
        _reject("assignment-pin")
    value = _json(data)
    if not isinstance(value, dict) or value.get("schema_version") != SCHEMA:
        _reject("assignment-schema")
    return data


def _write_file(path: Path, data: bytes) -> None:
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        view = memoryview(data)
        while view:
            written = os.write(descriptor, view)
            view = view[written:]
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def _inventory_bytes(files: dict[str, bytes]) -> bytes:
    return _canonical({
        "schema_version": "operator-benefit-authority-output-inventory-v1", "file_count": len(files),
        "files": [{"path": path, "byte_count": len(data), "sha256": _sha(data)} for path, data in sorted(files.items(), key=lambda pair: pair[0].encode())],
    })


def _checksums_bytes(files: dict[str, bytes]) -> bytes:
    return b"".join(f"{_sha(data)}  {path}\n".encode("ascii") for path, data in sorted(files.items(), key=lambda pair: pair[0].encode()))


def _named_identity(path: Path) -> tuple[int, int] | None:
    try:
        info = os.lstat(path)
    except FileNotFoundError:
        return None
    except OSError:
        _reject("indeterminate")
    return info.st_dev, info.st_ino


def _remove_owned_tree(root: Path, expected_files: set[str], *, partial: bool, expected_identity: tuple[int, int] | None = None) -> None:
    """Remove only a bounded exact tree through identity-checked descriptors."""
    identity = _named_identity(root)
    if identity is None:
        return
    if expected_identity is not None and identity != expected_identity:
        _reject("indeterminate")
    allowed_directories = _structural_directories(expected_files)
    files = []
    directories = []
    descriptors = []
    parent_descriptor = None
    entries_seen = 0
    flags = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0)
    try:
        parent_descriptor = os.open(root.parent, flags)
        root_descriptor = os.open(root.name, flags, dir_fd=parent_descriptor)
        descriptors.append(root_descriptor)
        root_info = os.fstat(root_descriptor)
        if (root_info.st_dev, root_info.st_ino) != identity:
            _reject("indeterminate")
        stack = [(root_descriptor, "", 0)]
        while stack:
            directory_descriptor, prefix, depth = stack.pop()
            if depth > MAX_DEPTH:
                _reject("indeterminate")
            iterator = os.scandir(directory_descriptor)
            try:
                for entry in iterator:
                    entries_seen += 1
                    if entries_seen > MAX_ENTRIES:
                        _reject("indeterminate")
                    relative = f"{prefix}/{entry.name}" if prefix else entry.name
                    info = entry.stat(follow_symlinks=False)
                    entry_identity = (info.st_dev, info.st_ino)
                    if stat.S_ISDIR(info.st_mode) and relative in allowed_directories:
                        child_descriptor = os.open(entry.name, flags, dir_fd=directory_descriptor)
                        descriptors.append(child_descriptor)
                        child_info = os.fstat(child_descriptor)
                        if (child_info.st_dev, child_info.st_ino) != entry_identity:
                            _reject("indeterminate")
                        directories.append((relative, directory_descriptor, entry.name, child_descriptor, entry_identity))
                        stack.append((child_descriptor, relative, depth + 1))
                    elif stat.S_ISREG(info.st_mode) and relative in expected_files and info.st_uid == os.getuid() and info.st_nlink == 1:
                        files.append((relative, directory_descriptor, entry.name, entry_identity))
                    else:
                        _reject("indeterminate")
            finally:
                iterator.close()
        if not partial and {relative for relative, *_ in files} != expected_files:
            _reject("indeterminate")
        for _, directory_descriptor, name, entry_identity in files:
            current = os.stat(name, dir_fd=directory_descriptor, follow_symlinks=False)
            if (current.st_dev, current.st_ino) != entry_identity or not stat.S_ISREG(current.st_mode) or current.st_uid != os.getuid() or current.st_nlink != 1:
                _reject("indeterminate")
            os.unlink(name, dir_fd=directory_descriptor)
        for _, directory_descriptor, name, child_descriptor, entry_identity in sorted(
            directories, key=lambda value: len(PurePosixPath(value[0]).parts), reverse=True,
        ):
            current = os.stat(name, dir_fd=directory_descriptor, follow_symlinks=False)
            child_info = os.fstat(child_descriptor)
            if (current.st_dev, current.st_ino) != entry_identity or (child_info.st_dev, child_info.st_ino) != entry_identity:
                _reject("indeterminate")
            os.rmdir(name, dir_fd=directory_descriptor)
        named_root = os.stat(root.name, dir_fd=parent_descriptor, follow_symlinks=False)
        if (named_root.st_dev, named_root.st_ino) != identity or (root_info.st_dev, root_info.st_ino) != identity:
            _reject("indeterminate")
        os.rmdir(root.name, dir_fd=parent_descriptor)
    except AuthorityPackageError:
        raise
    except (OSError, ValueError):
        _reject("indeterminate")
    finally:
        for descriptor in reversed(descriptors):
            try:
                os.close(descriptor)
            except OSError:
                pass
        if parent_descriptor is not None:
            try:
                os.close(parent_descriptor)
            except OSError:
                pass


def _rename_noreplace(source: Path, destination: Path) -> None:
    try:
        libc = ctypes.CDLL(None, use_errno=True)
        operation = libc.renameat2
        operation.argtypes = (ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint)
        operation.restype = ctypes.c_int
    except (AttributeError, OSError):
        _reject("publish")
    result = operation(_AT_FDCWD, os.fsencode(source), _AT_FDCWD, os.fsencode(destination), _RENAME_NOREPLACE)
    if result != 0:
        raise OSError(ctypes.get_errno(), "renameat2")


def _sync_directory(path: Path) -> None:
    descriptor = os.open(path, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def _sync_tree_directories(stage: Path, directories: list[str]) -> None:
    for relative in sorted(directories, key=lambda value: (-value.count("/"), value.encode("utf-8"))):
        _sync_directory(stage / relative)
    _sync_directory(stage)


def _publication_committed(stage: Path, output: Path, stage_identity: tuple[int, int]) -> bool:
    stage_now = _named_identity(stage)
    output_now = _named_identity(output)
    if stage_now == stage_identity and output_now is None:
        return False
    if stage_now is None and output_now == stage_identity:
        return True
    _reject("indeterminate")


def _cleanup_concurrent_loser(stage: Path, output: Path, parent: Path, expected_files: set[str], stage_identity: tuple[int, int]) -> tuple[int, int]:
    """Delete only our exact stage while preserving a foreign rename winner."""
    winner_identity = _named_identity(output)
    if _named_identity(stage) != stage_identity or winner_identity is None or winner_identity == stage_identity:
        _reject("indeterminate")
    _remove_owned_tree(stage, expected_files, partial=False, expected_identity=stage_identity)
    _sync_directory(parent)
    if _named_identity(stage) is not None or _named_identity(output) != winner_identity:
        _reject("indeterminate")
    return winner_identity


def _rollback_publication(output: Path, stage: Path, parent: Path, expected_files: set[str], stage_identity: tuple[int, int]) -> None:
    try:
        _rename_noreplace(output, stage)
    except BaseException:
        if _publication_committed(stage, output, stage_identity):
            _reject("indeterminate")
    else:
        if _publication_committed(stage, output, stage_identity):
            _reject("indeterminate")
    _sync_directory(parent)
    _remove_owned_tree(stage, expected_files, partial=False, expected_identity=stage_identity)
    _sync_directory(parent)
    if _named_identity(output) is not None or _named_identity(stage) is not None:
        _reject("indeterminate")


def build_package(input_root, assignment_manifest, assignment_sha256, output_root, seed_manifest_path, seed_companies_path):
    assignment_data = _read_assignment(assignment_manifest, assignment_sha256)
    scan = _scan(input_root, seed_manifest_path, seed_companies_path)
    proposed, _ = inventory_assignment(input_root, seed_manifest_path, seed_companies_path)
    if proposed != assignment_data:
        _reject("assignment-mismatch")
    output = Path(output_root)
    if not output.is_absolute() or output.exists():
        _reject("output-leaf")
    parent = _strict_root(output.parent, private=True)
    files, summary = _prepare_files(scan, assignment_sha256)
    inventory = _inventory_bytes(files)
    files["inventory.json"] = inventory
    checksums = _checksums_bytes(files)
    files["SHA256SUMS"] = checksums
    stage = parent / f".{output.name}.stage-{uuid.uuid4().hex}"
    stage_identity = None
    published = False
    concurrent_winner_identity = None
    try:
        stage.mkdir(mode=0o700)
        stage_identity = _named_identity(stage)
        if stage_identity is None:
            _reject("indeterminate")
        directories = sorted(_structural_directories(set(files)), key=lambda value: (value.count("/"), value.encode("utf-8")))
        for relative in directories:
            directory = stage / relative
            directory.mkdir(mode=0o700)
            os.chmod(directory, 0o700)
        for relative, data in sorted(files.items(), key=lambda pair: pair[0].encode()):
            _write_file(stage / relative, data)
        _sync_tree_directories(stage, directories)
        try:
            try:
                _rename_noreplace(stage, output)
            except OSError as error:
                if error.errno == errno.EEXIST:
                    concurrent_winner_identity = _cleanup_concurrent_loser(
                        stage, output, parent, set(files), stage_identity,
                    )
                    _reject("output-exists")
                raise
        finally:
            if concurrent_winner_identity is None:
                published = _publication_committed(stage, output, stage_identity)
        if not published:
            _reject("publish")
        _sync_directory(parent)
        verified = verify_package(output, assignment_manifest, assignment_sha256, input_root, seed_manifest_path, seed_companies_path)
    except BaseException as primary:
        if concurrent_winner_identity is not None:
            if _named_identity(stage) is not None or _named_identity(output) != concurrent_winner_identity:
                _reject("indeterminate")
            if isinstance(primary, AuthorityPackageError):
                raise primary
            _reject("indeterminate")
        try:
            if stage_identity is not None:
                published = _publication_committed(stage, output, stage_identity)
            if published:
                if stage_identity is None:
                    _reject("indeterminate")
                _rollback_publication(output, stage, parent, set(files), stage_identity)
            else:
                _remove_owned_tree(stage, set(files), partial=True, expected_identity=stage_identity)
                _sync_directory(parent)
                if _named_identity(stage) is not None or _named_identity(output) is not None:
                    _reject("indeterminate")
        except BaseException:
            _reject("indeterminate")
        if isinstance(primary, AuthorityPackageError):
            raise primary
        if isinstance(primary, (KeyboardInterrupt, SystemExit)):
            raise primary
        _reject("publish")
    summary = dict(summary)
    summary["package_sha256"] = verified["package_sha256"]
    return summary


def _output_inventory_paths(root: Path) -> set[str]:
    inventory = _json(_read_regular(root / "inventory.json", private=True))
    if not isinstance(inventory, dict) or inventory.get("schema_version") != "operator-benefit-authority-output-inventory-v1":
        _reject("output-inventory")
    rows = inventory.get("files")
    if not isinstance(rows, list) or inventory.get("file_count") != len(rows) or len(rows) > MAX_FILES:
        _reject("output-inventory")
    paths = []
    for row in rows:
        if not isinstance(row, dict) or set(row) != {"path", "byte_count", "sha256"}:
            _reject("output-inventory")
        paths.append(_safe_relative(row["path"]))
    if len(paths) != len(set(paths)):
        _reject("output-inventory")
    return set(paths) | {"inventory.json", "SHA256SUMS"}


def verify_package(output_root, assignment_manifest, assignment_sha256, input_root, seed_manifest_path, seed_companies_path):
    _read_assignment(assignment_manifest, assignment_sha256)
    output = _strict_root(output_root, private=True)
    actual = _walk_exact(output, _output_inventory_paths(output), reason="output-inventory")
    scan = _scan(input_root, seed_manifest_path, seed_companies_path)
    proposed, _ = inventory_assignment(input_root, seed_manifest_path, seed_companies_path)
    if _sha(proposed) != assignment_sha256:
        _reject("assignment-mismatch")
    expected, summary = _prepare_files(scan, assignment_sha256)
    expected["inventory.json"] = _inventory_bytes(expected)
    expected["SHA256SUMS"] = _checksums_bytes(expected)
    if set(actual) != set(expected):
        _reject("output-inventory")
    for path in expected:
        if actual[path] != expected[path]:
            _reject("output-digest")
    return {
        "schema_version": PACKAGE_SCHEMA, "package_sha256": _sha(actual["SHA256SUMS"]),
        "file_count": len(actual), "source_binding_count": summary["source_binding_count"],
        "source_review_shard_count": summary["source_review_shard_count"],
        "authority_status": "pending_independent_authority",
    }


def package_content_digest(output_root) -> str:
    root = _strict_root(output_root, private=True)
    return _sha(_read_regular(root / "SHA256SUMS", private=True, limit=MAX_FILE_BYTES))
