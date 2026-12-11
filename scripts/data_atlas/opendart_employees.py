#!/usr/bin/env python3
"""Compile bounded OpenDART employee responses into review candidates."""

from __future__ import annotations

import argparse
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
import hashlib
import hmac
import json
import math
import os
from pathlib import Path
import re
import shutil
import stat
import sys
import time
import unicodedata
import urllib.parse
import uuid
from typing import Any

from jsonschema import Draft202012Validator, FormatChecker

if __package__ in {None, ""}:
    # Direct execution gets only this file's directory on sys.path. Bootstrap
    # the repository package from this file's location, never from cwd.
    _REPOSITORY_ROOT = Path(__file__).resolve().parents[2]
    if str(_REPOSITORY_ROOT) not in sys.path:
        sys.path.insert(0, str(_REPOSITORY_ROOT))
    from scripts.data_atlas.company_identity import _validate_prior, IdentityError
    from scripts.data_atlas.collect import (ADAPTERS, CollectionError, HTTPStatusError,
                                            TransientCollectionError,
                                            _canonical_private_directory, _rename_noreplace)
    from scripts.data_atlas.http_transport import TransportError
else:
    from .company_identity import _validate_prior, IdentityError
    from .collect import (ADAPTERS, CollectionError, HTTPStatusError,
                          TransientCollectionError,
                          _canonical_private_directory, _rename_noreplace)
    from .http_transport import TransportError

SOURCE_ID = "opendart-employees"
SERVICE = "company-employment"
ENDPOINT = "https://opendart.fss.or.kr/api/empSttus.json"
REPORT_CODE = "11011"
MAX_BYTES = 16 * 1024 * 1024
MAX_ROWS = 1_000_000
SERVICE_MAX_ROWS = 1_000
MAX_DEPTH = 32
TENURE_MAX = Decimal("999999999.999999")
SHA256 = re.compile(r"[a-f0-9]{64}\Z")
CORP_CODE = re.compile(r"[0-9]{8}\Z")
DATASET_VERSION = re.compile(r"([0-9]{4})-[0-9]{2}-[0-9]{2}(?:[._-][A-Za-z0-9._-]+)?\Z")
RFC3339 = re.compile(r"\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)\Z")
YEAR = re.compile(r"[0-9]{4}\Z")
REPORT_ID = re.compile(r"[0-9]{14}\Z")
INTEGER = re.compile(r"(?:0|[1-9][0-9]*|[1-9][0-9]{0,2}(?:,[0-9]{3})+)\Z")
DECIMAL = re.compile(r"(?:0|[1-9][0-9]*)(?:\.[0-9]+)?\Z")
MISSING = frozenset({"", "-"})
ROW_KEYS = frozenset({
    "rcept_no", "corp_cls", "corp_code", "corp_name", "sexdstn", "fo_bbm",
    "reform_bfe_emp_co_rgllbr", "reform_bfe_emp_co_cnttk", "reform_bfe_emp_co_etc",
    "rgllbr_co", "rgllbr_abacpt_labrr_co", "cnttk_co", "cnttk_abacpt_labrr_co",
    "sm", "avrg_cnwk_sdytrn", "fyer_salary_totamt", "jan_salary_am", "rm",
})
FIXTURE_KEYS = frozenset({"schemaVersion", "fixtureKind", "mode", "sourceId", "observedAt", "requests"})
REQUEST_KEYS = frozenset({"corpCode", "businessYear", "reprtCode", "response"})


class EmployeesError(ValueError):
    """A sanitized employee compilation failure."""


def _pairs(pairs):
    value = {}
    for key, item in pairs:
        if key in value:
            raise EmployeesError("invalid response")
        value[key] = item
    return value


def _depth(value):
    pending = [(value, 1)]
    while pending:
        item, depth = pending.pop()
        if isinstance(item, (dict, list)):
            if depth > MAX_DEPTH:
                raise EmployeesError("invalid response")
            pending.extend((child, depth + 1) for child in (item.values() if isinstance(item, dict) else item))


def _unsafe_string(value: str) -> bool:
    return (len(value) > 4096 or any(unicodedata.category(char) in {"Cc", "Cf", "Cs", "Co", "Cn", "Zl", "Zp"}
                                    for char in value))


def _walk_strings(value):
    pending = [value]
    while pending:
        item = pending.pop()
        if isinstance(item, str):
            if _unsafe_string(item):
                raise EmployeesError("invalid response")
        elif isinstance(item, dict):
            pending.extend(item.keys()); pending.extend(item.values())
        elif isinstance(item, list):
            pending.extend(item)


def _decode(data: bytes, label="response"):
    if not isinstance(data, bytes) or len(data) > MAX_BYTES or data.startswith(b"\xef\xbb\xbf"):
        raise EmployeesError(f"invalid {label}")
    try:
        value = json.loads(data.decode("utf-8", "strict"), object_pairs_hook=_pairs)
    except EmployeesError:
        raise EmployeesError(f"invalid {label}") from None
    except (UnicodeError, json.JSONDecodeError, RecursionError):
        raise EmployeesError(f"invalid {label}") from None
    _depth(value); _walk_strings(value)
    return value


def _read_regular(path: Path, label: str) -> bytes:
    descriptor = None
    try:
        descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
        info = os.fstat(descriptor)
        if not stat.S_ISREG(info.st_mode) or info.st_size > MAX_BYTES:
            raise EmployeesError(f"invalid {label}")
        chunks, remaining = [], MAX_BYTES + 1
        while remaining:
            chunk = os.read(descriptor, min(65536, remaining))
            if not chunk:
                break
            chunks.append(chunk); remaining -= len(chunk)
        data = b"".join(chunks)
        if len(data) > MAX_BYTES or len(data) != info.st_size:
            raise EmployeesError(f"invalid {label}")
        return data
    except EmployeesError:
        raise
    except OSError:
        raise EmployeesError(f"invalid {label}") from None
    finally:
        if descriptor is not None:
            os.close(descriptor)


def _exact(value, keys, label):
    if not isinstance(value, dict) or set(value) != set(keys):
        raise EmployeesError(f"invalid {label}")


def _string(value, label, *, pattern=None, allow_empty=False):
    if (not isinstance(value, str) or (not allow_empty and not value) or len(value) > 4096
            or _unsafe_string(value) or value != value.strip()):
        raise EmployeesError(f"invalid {label}")
    if pattern is not None and pattern.fullmatch(value) is None:
        raise EmployeesError(f"invalid {label}")
    return value


def _timestamp(value, label):
    value = _string(value, label, pattern=RFC3339)
    try:
        datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        raise EmployeesError(f"invalid {label}") from None
    return value


def _response_preflight(data: bytes, max_rows: int) -> None:
    if (not isinstance(data, bytes) or len(data) > MAX_BYTES or isinstance(max_rows, bool)
            or not isinstance(max_rows, int) or not 1 <= max_rows <= min(MAX_ROWS, SERVICE_MAX_ROWS)):
        raise EmployeesError("invalid response")
    frames: list[dict[str, Any]] = []
    in_string = escape = False
    for byte in data:
        char = chr(byte)
        if in_string:
            if escape:
                escape = False
            elif char == "\\":
                escape = True
            elif char == '"':
                in_string = False
            continue
        if char == '"':
            if frames and frames[-1]["kind"] == "[" and not frames[-1]["value"]:
                frames[-1]["value"] = True
            in_string = True
        elif char in "[{":
            if frames and frames[-1]["kind"] == "[" and not frames[-1]["value"]:
                frames[-1]["value"] = True
            frames.append({"kind": char, "count": 0, "value": False})
            if len(frames) > MAX_DEPTH:
                raise EmployeesError("invalid response")
        elif char in "]}":
            if not frames or (char == "]") != (frames[-1]["kind"] == "["):
                raise EmployeesError("invalid response")
            frame = frames.pop()
            if frame["kind"] == "[" and frame["value"] and frame["count"] + 1 > max_rows:
                raise EmployeesError("OpenDART response rejected")
        elif char == "," and frames and frames[-1]["kind"] == "[":
            frame = frames[-1]
            if frame["value"]:
                frame["count"] += 1
                if frame["count"] + 1 > max_rows:
                    raise EmployeesError("OpenDART response rejected")
                frame["value"] = False
        elif not char.isspace() and char not in ":," and frames and frames[-1]["kind"] == "[":
            frames[-1]["value"] = True
    if frames or in_string or escape:
        raise EmployeesError("invalid response")


def parse_response(data: bytes, *, max_rows: int = SERVICE_MAX_ROWS) -> dict[str, Any]:
    _response_preflight(data, max_rows)
    value = _decode(data)
    _exact(value, {"status", "message", "list"}, "response")
    status = _string(value["status"], "response")
    _string(value["message"], "response", allow_empty=True)
    if status != "000" or not isinstance(value["list"], list) or len(value["list"]) > max_rows:
        raise EmployeesError("OpenDART response rejected")
    for row in value["list"]:
        _exact(row, ROW_KEYS, "employee row")
        for key, item in row.items():
            _string(item, "employee row", allow_empty=key in {"rm", "reform_bfe_emp_co_rgllbr", "reform_bfe_emp_co_cnttk", "reform_bfe_emp_co_etc"})
        _string(row["corp_code"], "employee row", pattern=CORP_CODE)
        _string(row["rcept_no"], "employee row", pattern=REPORT_ID)
    return value


def load_fixture(path: Path, accept_synthetic=False) -> dict[str, Any]:
    value = _decode(_read_regular(path, "fixture"), "fixture")
    _exact(value, FIXTURE_KEYS, "fixture")
    schema_version = _string(value["schemaVersion"], "fixture")
    fixture_kind = _string(value["fixtureKind"], "fixture")
    mode = _string(value["mode"], "fixture")
    source_id = _string(value["sourceId"], "fixture")
    if (schema_version != "opendart-employees-fixture-v1" or fixture_kind != "synthetic"
            or mode != "synthetic" or source_id != SOURCE_ID):
        raise EmployeesError("invalid fixture")
    if not accept_synthetic:
        raise EmployeesError("synthetic input requires explicit acceptance")
    _timestamp(value["observedAt"], "fixture")
    requests = value["requests"]
    if not isinstance(requests, list) or not 1 <= len(requests) <= 10_000:
        raise EmployeesError("invalid fixture")
    previous = ""
    for request in requests:
        _exact(request, REQUEST_KEYS, "fixture")
        code = _string(request["corpCode"], "fixture", pattern=CORP_CODE)
        _string(request["businessYear"], "fixture", pattern=YEAR)
        report_code = _string(request["reprtCode"], "fixture")
        if code <= previous or report_code != REPORT_CODE:
            raise EmployeesError("invalid fixture")
        previous = code
        if not isinstance(request["response"], dict):
            raise EmployeesError("invalid fixture")
        parsed = parse_response(canonical_bytes(request["response"]))
        if any(row["corp_code"] != code for row in parsed["list"]):
            raise EmployeesError("invalid fixture")
    return value


def load_identity_ledger(path: Path, expected_sha256: str | None, *, accept_synthetic: bool = False,
                         required_mode: str) -> tuple[dict[str, str], str]:
    if not isinstance(expected_sha256, str) or SHA256.fullmatch(expected_sha256) is None:
        raise EmployeesError("invalid identity ledger pin")
    data = _read_regular(path, "identity ledger")
    digest = hashlib.sha256(data).hexdigest()
    if not hmac.compare_digest(digest, expected_sha256):
        raise EmployeesError("identity ledger pin mismatch")
    try:
        value = _decode(data, "identity ledger")
        _validate_prior(value)
    except (EmployeesError, IdentityError):
        raise EmployeesError("invalid identity ledger") from None
    generated = value["generatedFrom"]
    if generated["status"] != "generated" or generated["compilationMode"] != required_mode:
        raise EmployeesError("identity ledger mode rejected")
    if required_mode == "synthetic" and not accept_synthetic:
        raise EmployeesError("synthetic ledger requires explicit acceptance")
    if required_mode == "production" and "fixtureKind" in value:
        raise EmployeesError("identity ledger mode rejected")
    if value["reviewCandidates"] or value["quarantined"] or value["unmatched"] or not value["linked"]:
        raise EmployeesError("identity ledger is not fully linked")
    mapping: dict[str, str] = {}
    for item in value["linked"]:
        code, company = item["corpCode"], item["canonicalCompanyId"]
        if code in mapping:
            raise EmployeesError("ambiguous identity ledger")
        mapping[code] = company
    return mapping, digest


def load_previous_employment_shard(path: Path, expected_sha256: str | None):
    if not isinstance(expected_sha256, str) or SHA256.fullmatch(expected_sha256) is None:
        raise EmployeesError("invalid previous employment shard pin")
    data = _read_regular(path, "previous employment shard")
    digest = hashlib.sha256(data).hexdigest()
    if not hmac.compare_digest(digest, expected_sha256):
        raise EmployeesError("previous employment shard pin mismatch")
    try:
        value = _decode(data, "previous employment shard")
        _exact(value, {"schemaVersion", "service", "datasetVersion", "shard", "records"},
               "previous employment shard")
        if (value["schemaVersion"] != "shard-v1" or value["service"] != SERVICE
                or not isinstance(value["datasetVersion"], str)
                or not isinstance(value["shard"], str) or not isinstance(value["records"], list)
                or len(value["records"]) > MAX_ROWS):
            raise EmployeesError("invalid previous employment shard")
        repo = Path(__file__).resolve().parents[2]
        shard_schema = _decode((repo / "data/data-atlas/schemas/shard-v1.schema.json").read_bytes(), "shard schema")
        record_schema = _decode((repo / "data/data-atlas/schemas/company-employment-v1.schema.json").read_bytes(),
                                "service schema")
        Draft202012Validator.check_schema(shard_schema)
        Draft202012Validator.check_schema(record_schema)
        checker = FormatChecker()
        if list(Draft202012Validator(shard_schema, format_checker=checker).iter_errors(value)):
            raise EmployeesError("invalid previous employment shard")
        validator = Draft202012Validator(record_schema, format_checker=checker)
        for record in value["records"]:
            if list(validator.iter_errors(record)):
                raise EmployeesError("invalid previous employment shard")
        _previous_lineage(value["records"])
    except EmployeesError:
        raise EmployeesError("invalid previous employment shard") from None
    except Exception:
        raise EmployeesError("invalid previous employment shard") from None
    return value["records"], digest, value["datasetVersion"]


def _year(dataset_version: str) -> int:
    match = DATASET_VERSION.fullmatch(dataset_version) if isinstance(dataset_version, str) else None
    if match is None:
        raise EmployeesError("invalid dataset version")
    try:
        date.fromisoformat(dataset_version[:10])
    except ValueError:
        raise EmployeesError("invalid dataset version") from None
    year = int(match.group(1)) - 1
    if year < 1900:
        raise EmployeesError("invalid dataset version")
    return year


def _metric(raw: str, unit: str, *, decimal=False):
    if raw in MISSING:
        return {"status": "missing", "value": None, "unit": unit, "sourceRefs": []}
    pattern = DECIMAL if decimal else INTEGER
    if pattern.fullmatch(raw) is None:
        raise EmployeesError("invalid numeric value")
    plain = raw.replace(",", "")
    try:
        number = Decimal(plain)
    except InvalidOperation:
        raise EmployeesError("invalid numeric value") from None
    if number < 0:
        raise EmployeesError("invalid numeric value")
    if decimal:
        integral = number == number.to_integral()
        scale = max(0, -int(number.as_tuple().exponent))
        if (len(number.as_tuple().digits) > 15 or scale > 6 or number > TENURE_MAX
                or (number != 0 and number < Decimal("0.000001"))):
            raise EmployeesError("invalid numeric precision")
        value: int | float = int(number) if integral else float(number)
        if not integral and Decimal(str(float(number))) != number:
            raise EmployeesError("invalid numeric precision")
    else:
        value = int(number)
        if value > 9007199254740991:
            raise EmployeesError("invalid numeric value")
    status = "reported_zero" if value == 0 else "reported_value"
    return {"status": status, "value": value, "unit": unit, "sourceRefs": [SOURCE_ID]}


def _utf16(value: str):
    return value.encode("utf-16-be")


def _canonical_number(value: int | float | Decimal) -> str:
    if isinstance(value, bool):
        raise EmployeesError("unsupported canonical value")
    if isinstance(value, int):
        if abs(value) > 9007199254740991:
            raise EmployeesError("unsupported canonical number")
        return str(value)
    if isinstance(value, float):
        if not math.isfinite(value) or value == 0 and math.copysign(1.0, value) < 0:
            raise EmployeesError("unsupported canonical number")
        number = Decimal(str(value))
    elif isinstance(value, Decimal):
        if not value.is_finite() or value.is_zero() and value.is_signed():
            raise EmployeesError("unsupported canonical number")
        number = value
    else:
        raise EmployeesError("unsupported canonical number")
    if number == 0:
        return "0"
    negative = number < 0
    number = abs(number).normalize()
    digits = "".join(str(item) for item in number.as_tuple().digits)
    exponent = int(number.as_tuple().exponent)
    adjusted = len(digits) + exponent - 1
    if -6 <= adjusted < 21:
        point = len(digits) + exponent
        if point <= 0:
            rendered = "0." + "0" * (-point) + digits
        elif point >= len(digits):
            rendered = digits + "0" * (point - len(digits))
        else:
            rendered = digits[:point] + "." + digits[point:]
    else:
        coefficient = digits[0] + (("." + digits[1:]) if len(digits) > 1 else "")
        rendered = coefficient + "e" + ("+" if adjusted >= 0 else "") + str(adjusted)
    return ("-" if negative else "") + rendered


def canonical_json_bytes(value: Any) -> bytes:
    visited = 0

    def serialize(current: Any, depth: int) -> str:
        nonlocal visited
        visited += 1
        if visited > MAX_ROWS or depth > MAX_DEPTH:
            raise EmployeesError("canonical JSON exceeds structural limit")
        if current is None:
            return "null"
        if isinstance(current, bool):
            return "true" if current else "false"
        if isinstance(current, str):
            if any(0xD800 <= ord(char) <= 0xDFFF for char in current):
                raise EmployeesError("unsupported canonical string")
            return json.dumps(current, ensure_ascii=False, separators=(",", ":"))
        if isinstance(current, (int, float, Decimal)):
            return _canonical_number(current)
        if isinstance(current, list):
            return "[" + ",".join(serialize(item, depth + 1) for item in current) + "]"
        if isinstance(current, dict) and all(isinstance(key, str) for key in current):
            keys = sorted(current, key=_utf16)
            return "{" + ",".join(serialize(key, depth + 1) + ":" + serialize(current[key], depth + 1)
                                    for key in keys) + "}"
        raise EmployeesError("unsupported canonical value")

    return serialize(value, 0).encode("utf-8")


def canonical_bytes(value: Any) -> bytes:
    return canonical_json_bytes(value) + b"\n"


def _canonical_response_digest(value):
    normalized = dict(value)
    normalized["list"] = sorted((dict(row) for row in value["list"]), key=lambda row: canonical_bytes(row))
    return hashlib.sha256(canonical_bytes(normalized)).hexdigest()


def _lineage_key(record):
    return (record["companyId"], record["reportType"], record["reportPeriodStart"], record["reportPeriodEnd"])


def _previous_lineage(records):
    if not isinstance(records, list):
        raise EmployeesError("invalid previous report lineage")
    indexed = {}
    report_owners = {}
    edges = {}
    for record in records:
        if not isinstance(record, dict):
            raise EmployeesError("invalid previous report lineage")
        try:
            key = _lineage_key(record)
            report_id = record["reportId"]
            corrected = record["correctedReportId"]
        except KeyError:
            raise EmployeesError("invalid previous report lineage") from None
        if (any(not isinstance(item, str) or not item for item in key)
                or not isinstance(report_id, str) or REPORT_ID.fullmatch(report_id) is None
                or (corrected is not None and (not isinstance(corrected, str)
                                               or REPORT_ID.fullmatch(corrected) is None))):
            raise EmployeesError("invalid previous report lineage")
        if corrected == report_id:
            raise EmployeesError("invalid report lineage")
        if key in indexed:
            raise EmployeesError("ambiguous previous report lineage")
        if report_id in report_owners and report_owners[report_id] != key:
            raise EmployeesError("invalid report lineage")
        indexed[key] = record
        report_owners[report_id] = key
        if corrected is not None:
            if corrected in report_owners and report_owners[corrected] != key:
                raise EmployeesError("invalid report lineage")
            report_owners[corrected] = key
            edges[report_id] = corrected
    _validate_lineage_graph(report_owners, edges)
    return indexed, report_owners, edges


def _validate_lineage_graph(report_owners, edges):
    for report_id, predecessor in edges.items():
        if predecessor == report_id:
            raise EmployeesError("invalid report lineage")
        predecessor_owner = report_owners.get(predecessor)
        if predecessor_owner is not None and predecessor_owner != report_owners[report_id]:
            raise EmployeesError("invalid report lineage")

    complete = set()
    for start in report_owners:
        if start in complete:
            continue
        path = []
        positions = set()
        node = start
        while node in report_owners and node not in complete:
            if node in positions:
                raise EmployeesError("invalid report lineage")
            positions.add(node)
            path.append(node)
            predecessor = edges.get(node)
            if predecessor is None:
                break
            node = predecessor
        complete.update(path)


def normalize_responses(payloads: list[bytes], identities: dict[str, str], ledger_digest: str,
                        dataset_version: str, observed_at: str | None,
                        previous_records: list[dict[str, Any]] | None = None,
                        *, max_rows: int = SERVICE_MAX_ROWS) -> list[dict[str, Any]]:
    if (not isinstance(payloads, list) or not 1 <= len(payloads) <= 10_000
            or any(not isinstance(item, bytes) for item in payloads)
            or not isinstance(identities, dict)
            or any(not isinstance(key, str) or CORP_CODE.fullmatch(key) is None
                   or not isinstance(value, str) or not value for key, value in identities.items())
            or not isinstance(ledger_digest, str) or SHA256.fullmatch(ledger_digest) is None):
        raise EmployeesError("invalid normalization input")
    if observed_at is not None:
        _timestamp(observed_at, "observed timestamp")
    year = _year(dataset_version)
    raw_rows = 0
    for body in payloads:
        response = parse_response(body, max_rows=max_rows)
        page_rows = len(response["list"])
        if raw_rows > MAX_ROWS - page_rows:
            raise EmployeesError("response row limit exceeded")
        raw_rows += page_rows
    previous, report_owners, previous_edges = _previous_lineage(
        [] if previous_records is None else previous_records)
    grouped: dict[tuple[str, str], dict[str, Any]] = {}
    reports_by_company: dict[str, set[str]] = {}
    digests: dict[tuple[str, str], set[str]] = {}
    for body in payloads:
        response = parse_response(body, max_rows=max_rows)
        response_digest = _canonical_response_digest(response)
        for row in response["list"]:
            code = row["corp_code"]
            if code not in identities:
                raise EmployeesError("identity link unavailable")
            key = (code, row["rcept_no"])
            grouped.setdefault(key, {"rows": [], "corpNames": set()})["rows"].append(row)
            grouped[key]["corpNames"].add(row["corp_name"])
            digests.setdefault(key, set()).add(response_digest)
            reports_by_company.setdefault(code, set()).add(row["rcept_no"])
    if any(len(reports) != 1 for reports in reports_by_company.values()):
        raise EmployeesError("ambiguous report lineage")
    records = []
    current_owners = dict(report_owners)
    current_edges = dict(previous_edges)
    generated_reports = set()
    for (code, report_id), group in grouped.items():
        if len(group["corpNames"]) != 1 or len(digests[(code, report_id)]) != 1:
            raise EmployeesError("ambiguous report lineage")
        employees, seen = [], set()
        for row in group["rows"]:
            identity = (row["fo_bbm"], row["sexdstn"], "all")
            if identity in seen:
                raise EmployeesError("duplicate employee row")
            seen.add(identity)
            employees.append({
                "gender": row["sexdstn"], "businessSegment": row["fo_bbm"], "employmentType": "all",
                "employeeCount": _metric(row["sm"], "people"),
                "averageTenureYears": _metric(row["avrg_cnwk_sdytrn"], "years", decimal=True),
                "annualPayroll": _metric(row["fyer_salary_totamt"], "KRW"),
                "averageAnnualPay": _metric(row["jan_salary_am"], "KRW"),
            })
        employees.sort(key=lambda item: tuple(_utf16(item[key]) for key in ("businessSegment", "gender", "employmentType")))
        source_refs = sorted([SOURCE_ID, f"https://dart.fss.or.kr/dsaf001/main.do?rcpNo={report_id}",
                              f"identity-ledger-sha256:{ledger_digest}"], key=_utf16)
        lineage_key = (identities[code], "annual", f"{year:04d}-01-01", f"{year:04d}-12-31")
        owner = current_owners.get(report_id)
        if owner is not None and owner != lineage_key:
            raise EmployeesError("invalid report lineage")
        if report_id in generated_reports:
            raise EmployeesError("ambiguous report lineage")
        generated_reports.add(report_id)
        current_owners[report_id] = lineage_key
        prior = previous.get(lineage_key)
        corrected_report_id = None
        if prior is not None:
            if prior["correctedReportId"] == report_id:
                raise EmployeesError("invalid report lineage")
            corrected_report_id = (prior["correctedReportId"] if prior["reportId"] == report_id
                                   else prior["reportId"])
        if corrected_report_id is None:
            current_edges.pop(report_id, None)
        else:
            predecessor_owner = current_owners.get(corrected_report_id)
            if predecessor_owner is not None and predecessor_owner != lineage_key:
                raise EmployeesError("invalid report lineage")
            current_owners[corrected_report_id] = lineage_key
            current_edges[report_id] = corrected_report_id
        projection = {"companyId": identities[code], "reportId": report_id,
                      "correctedReportId": corrected_report_id, "employees": employees}
        record = {
            "schemaVersion": "company-employment-v1",
            "id": f"{identities[code]}-annual-{year}",
            "recordState": "in_scope",
            "sourceRefs": source_refs,
            "sourceObservedAt": observed_at,
            "sourcePayloadSha256": next(iter(digests[(code, report_id)])),
            "projectionSha256": hashlib.sha256(canonical_json_bytes(projection)).hexdigest(),
            "licenseRefs": ["https://opendart.fss.or.kr/intro/terms.do"],
            "companyId": identities[code], "reportId": report_id, "reportType": "annual",
            "reportPeriodStart": f"{year:04d}-01-01", "reportPeriodEnd": f"{year:04d}-12-31",
            "correctedReportId": corrected_report_id, "employees": employees,
            "unsupportedFields": [
                "contract employee breakdown", "pre-reform employee breakdown",
                "regular employee breakdown", "remark",
            ],
        }
        records.append(record)
    _validate_lineage_graph(current_owners, current_edges)
    records.sort(key=lambda item: _utf16(item["id"]))
    return records


def _descriptor(path, body, rows):
    return {"path": path, "bytes": body, "rows": rows}


def _build_candidate_files(records: list[dict[str, Any]], dataset_version: str, observed_at: str | None,
                           schema_bytes: bytes, previous_records: list[dict[str, Any]] | None = None,
                           previous_shard_sha256: str | None = None,
                           previous_dataset_version: str | None = None, *, synthetic: bool):
    _year(dataset_version)
    if not isinstance(records, list) or not records or not isinstance(schema_bytes, bytes) or not isinstance(synthetic, bool):
        raise EmployeesError("invalid candidate input")
    if observed_at is not None:
        _timestamp(observed_at, "observed timestamp")
    if ((previous_shard_sha256 is None) != (previous_dataset_version is None)
            or (previous_shard_sha256 is not None and SHA256.fullmatch(previous_shard_sha256) is None)):
        raise EmployeesError("invalid lineage authority")
    previous, _, _ = _previous_lineage([] if previous_records is None else previous_records)
    try:
        schema = _decode(schema_bytes, "service schema")
        if (not isinstance(schema, dict) or schema.get("title") != "company-employment-v1"
                or schema.get("type") != "object" or schema.get("additionalProperties") is not False):
            raise EmployeesError("invalid service schema")
        Draft202012Validator.check_schema(schema)
        validator = Draft202012Validator(schema, format_checker=FormatChecker())
        for record in records:
            if list(validator.iter_errors(record)):
                raise EmployeesError("invalid service record")
    except EmployeesError:
        raise
    except Exception:
        raise EmployeesError("invalid service schema") from None

    shard_path = "shards/0000.json"
    shard = {"schemaVersion": "shard-v1", "service": SERVICE, "datasetVersion": dataset_version,
             "shard": "0000", "records": records}
    index = {"schemaVersion": "search-index-v1", "service": SERVICE, "datasetVersion": dataset_version,
             "records": [{"id": record["id"], "shard": shard_path, "label": record["companyId"],
                          "searchTokens": [record["companyId"]]} for record in records]}
    lineage_records = []
    for record in records:
        prior = previous.get(_lineage_key(record))
        lineage_records.append({
            "companyId": record["companyId"], "reportType": record["reportType"],
            "reportPeriodStart": record["reportPeriodStart"], "reportPeriodEnd": record["reportPeriodEnd"],
            "currentReportId": record["reportId"],
            "previousReportId": None if prior is None else prior["reportId"],
            "correctedReportId": record["correctedReportId"],
        })
    lineage = {"schemaVersion": "company-employment-lineage-receipt-v1", "synthetic": synthetic,
               "previousShardSha256": previous_shard_sha256,
               "previousDatasetVersion": previous_dataset_version,
               "currentDatasetVersion": dataset_version, "records": lineage_records}
    compiled = {
        "compilation/lineage-receipt.json": (canonical_bytes(lineage), 0, "private-lineage-receipt-v1"),
        shard_path: (canonical_bytes(shard), len(records), "shard-v1"),
        "search-index.json": (canonical_bytes(index), len(records), "search-index-v1"),
        "schemas/company-employment-v1.schema.json": (schema_bytes, 0, "json-schema-v1"),
    }
    return [_descriptor(path, body, len(records) if path == shard_path else 0)
            for path, (body, _, _) in sorted(compiled.items(), key=lambda item: _utf16(item[0]))]


def _build_fixture_candidate_files(records, dataset_version, observed_at, schema_bytes,
                                   previous_records=None, previous_shard_sha256=None,
                                   previous_dataset_version=None):
    return _build_candidate_files(records, dataset_version, observed_at, schema_bytes,
                                  previous_records, previous_shard_sha256, previous_dataset_version,
                                  synthetic=True)


def _build_live_candidate_files(records, dataset_version, observed_at, schema_bytes,
                                previous_records=None, previous_shard_sha256=None,
                                previous_dataset_version=None):
    return _build_candidate_files(records, dataset_version, observed_at, schema_bytes,
                                  previous_records, previous_shard_sha256, previous_dataset_version,
                                  synthetic=False)


def _response_byte_limit(context) -> int:
    limit = getattr(context, "decoded_bytes_limit", None)
    if isinstance(limit, bool) or not isinstance(limit, int) or limit <= 0:
        raise EmployeesError("invalid response byte limit")
    return limit


def _bounded_aggregate_bytes(running_bytes: int, body: bytes, limit: int) -> int:
    if not isinstance(body, bytes) or len(body) > limit or running_bytes > limit - len(body):
        raise EmployeesError("response byte limit exceeded")
    return running_bytes + len(body)


class OpenDartEmployeesAdapter:
    def __init__(self, *, monotonic=time.monotonic, sleep=time.sleep):
        self._monotonic = monotonic
        self._sleep = sleep

    def _request_interval(self, context):
        rate = None
        for source in getattr(context, "sources", ()):
            if source.get("sourceId") != SOURCE_ID:
                continue
            for endpoint in source.get("endpoints", ()):
                if endpoint.get("url") == ENDPOINT:
                    rate = endpoint.get("maxRequestsPerMinute")
        if isinstance(rate, bool) or not isinstance(rate, int) or rate <= 0:
            raise EmployeesError("invalid source request rate")
        return 60.0 / rate

    def _pace(self, previous_start, interval):
        try:
            now = self._monotonic()
        except BaseException:
            raise EmployeesError("request pacing failed") from None
        if isinstance(now, bool) or not isinstance(now, (int, float)) or not math.isfinite(now):
            raise EmployeesError("request pacing failed")
        if previous_start is None:
            return float(now)
        safe_now = max(float(now), previous_start)
        target = previous_start + interval
        remaining = target - safe_now
        if remaining > 0:
            try:
                self._sleep(remaining)
                after = self._monotonic()
            except BaseException:
                raise EmployeesError("request pacing failed") from None
            if (isinstance(after, bool) or not isinstance(after, (int, float))
                    or not math.isfinite(after) or after < target):
                raise EmployeesError("request pacing failed")
            return float(after)
        return safe_now

    def _page_limit(self, context):
        configured = SERVICE_MAX_ROWS
        for source in getattr(context, "sources", ()):
            if source.get("sourceId") != SOURCE_ID:
                continue
            for endpoint in source.get("endpoints", ()):
                if endpoint.get("url") == ENDPOINT:
                    configured = endpoint.get("maxPageSize")
        if isinstance(configured, bool) or not isinstance(configured, int) or configured <= 0:
            raise EmployeesError("invalid source page limit")
        return min(MAX_ROWS, SERVICE_MAX_ROWS, configured)

    def _identity(self, context):
        mode = "synthetic" if context.mode == "fixture" else "production"
        return load_identity_ledger(Path(context.identity_ledger), context.identity_ledger_sha256,
                                    accept_synthetic=context.accept_synthetic_input, required_mode=mode)

    def preflight(self, context):
        self._identity(context)
        self._previous(context)

    def _previous(self, context):
        cached = getattr(context, "_employment_previous", None)
        if cached is not None:
            return cached
        path = getattr(context, "previous_employment_shard", None)
        pin = getattr(context, "previous_employment_shard_sha256", None)
        if (path is None) != (pin is None):
            raise EmployeesError("invalid previous employment shard arguments")
        value = ([], None, None) if path is None else load_previous_employment_shard(Path(path), pin)
        context._employment_previous = value
        return value

    def fixture(self, context):
        fixture = load_fixture(Path(context.fixture_input), accept_synthetic=context.accept_synthetic_input)
        identities, _ = self._identity(context)
        requests = fixture["requests"]
        if {item["corpCode"] for item in requests} != set(identities):
            raise EmployeesError("fixture identity coverage mismatch")
        context.source_observed_at = fixture["observedAt"]
        payloads = []
        candidate_keys = set()
        raw_rows = 0
        running_bytes = 0
        byte_limit = _response_byte_limit(context)
        page_limit = self._page_limit(context)
        year = str(_year(context.dataset_version))
        for request in requests:
            if request["businessYear"] != year or request["reprtCode"] != REPORT_CODE:
                raise EmployeesError("fixture request mismatch")
            body = canonical_bytes(request["response"])
            running_bytes = _bounded_aggregate_bytes(running_bytes, body, byte_limit)
            parsed = parse_response(body, max_rows=page_limit)
            page_rows = len(parsed["list"])
            if raw_rows > MAX_ROWS - page_rows:
                raise EmployeesError("response row limit exceeded")
            raw_rows += page_rows
            candidate_keys.update((row["corp_code"], row["rcept_no"]) for row in parsed["list"])
            identity = _page_identity(request["corpCode"], year)
            payloads.append({"content": body, "sourceId": SOURCE_ID, "pageIdentity": identity,
                             "rowCount": page_rows})
        return _raw_result(payloads, len(candidate_keys), page_limit=page_limit,
                           provenance=_FIXTURE_PROVENANCE)

    def live(self, context):
        identities, _ = self._identity(context)
        year = str(_year(context.dataset_version))
        payloads = []
        candidate_keys = set()
        raw_rows = 0
        running_bytes = 0
        byte_limit = _response_byte_limit(context)
        page_limit = self._page_limit(context)
        request_interval = self._request_interval(context)
        previous_attempt_start = None
        credential = context.credential_for(SOURCE_ID, ENDPOINT)
        if not credential:
            raise EmployeesError("credential unavailable")
        for code in sorted(identities, key=_utf16):
            query = urllib.parse.urlencode({"crtfc_key": credential, "corp_code": code, "bsns_year": year, "reprt_code": REPORT_CODE})
            url = f"{ENDPOINT}?{query}"

            def attempt():
                nonlocal previous_attempt_start
                transport = response = None
                try:
                    previous_attempt_start = self._pace(previous_attempt_start, request_interval)
                    transport = context.transport(SOURCE_ID, ENDPOINT)
                    response = transport.request(url, content_types={"application/json"})
                    if response.status != 200:
                        raise HTTPStatusError(response.status)
                    _bounded_aggregate_bytes(running_bytes, response.body, byte_limit)
                    parsed = parse_response(response.body, max_rows=page_limit)
                    page_rows = len(parsed["list"])
                    if raw_rows > MAX_ROWS - page_rows:
                        raise EmployeesError("response row limit exceeded")
                    if any(row["corp_code"] != code for row in parsed["list"]):
                        raise EmployeesError("response company mismatch")
                    return response.body, parsed
                except TransportError:
                    raise TransientCollectionError("transient transport failure") from None
                finally:
                    for resource in (response, transport):
                        close = getattr(resource, "close", None)
                        if callable(close):
                            try:
                                close()
                            except Exception:
                                pass

            body, parsed = context.fetch_page(attempt, SOURCE_ID)
            running_bytes = _bounded_aggregate_bytes(running_bytes, body, byte_limit)
            page_rows = len(parsed["list"])
            raw_rows += page_rows
            candidate_keys.update((row["corp_code"], row["rcept_no"]) for row in parsed["list"])
            payloads.append({"content": body, "sourceId": SOURCE_ID,
                             "pageIdentity": _page_identity(code, year),
                             "rowCount": page_rows})
        return _raw_result(payloads, len(candidate_keys), page_limit=page_limit,
                           provenance=_LIVE_PROVENANCE)

    def normalize(self, raw_result, context):
        if context.mode == "fixture":
            expected = _FIXTURE_PROVENANCE
        elif context.mode == "live":
            expected = _LIVE_PROVENANCE
        else:
            raise EmployeesError("collection provenance mismatch")
        provenance = getattr(raw_result, "_collection_provenance", None)
        if provenance is not expected:
            raise EmployeesError("collection provenance mismatch")
        identities, digest = self._identity(context)
        previous, previous_digest, previous_version = self._previous(context)
        records = normalize_responses([item["content"] for item in raw_result["rawPayloads"]], identities, digest,
                                      context.dataset_version, context.source_observed_at, previous,
                                      max_rows=self._page_limit(context))
        repo = Path(__file__).resolve().parents[2]
        schema = (repo / "data/data-atlas/schemas/company-employment-v1.schema.json").read_bytes()
        builder = (_build_fixture_candidate_files if provenance is _FIXTURE_PROVENANCE
                   else _build_live_candidate_files)
        return builder(records, context.dataset_version, context.source_observed_at, schema,
                       previous, previous_digest, previous_version)


def _page_identity(code, year):
    return "opendart-employees:" + hashlib.sha256(f"{SOURCE_ID}\0{code}\0{year}\0{REPORT_CODE}".encode()).hexdigest()


class _CollectedResult(dict):
    __slots__ = ("_collection_provenance",)

    def __init__(self, value, provenance):
        super().__init__(value)
        self._collection_provenance = provenance


_FIXTURE_PROVENANCE = object()
_LIVE_PROVENANCE = object()


def _raw_result(payloads, candidate_record_count, *, page_limit=SERVICE_MAX_ROWS, provenance=None):
    rows = 0
    for item in payloads:
        count = item.get("rowCount") if isinstance(item, dict) else None
        if (isinstance(count, bool) or not isinstance(count, int) or count < 0
                or count > page_limit or rows > MAX_ROWS - count):
            raise EmployeesError("response row limit exceeded")
        rows += count
    identities = [item["pageIdentity"] for item in payloads]
    value = {"rawPayloads": payloads, "pageCount": len(payloads), "rowCount": rows,
             "candidateRecordCount": candidate_record_count,
             "sources": [{"sourceId": SOURCE_ID, "declaredTotal": rows, "rowCount": rows,
                          "pageCount": len(payloads), "paginationClosure": True, "pageIdentities": identities}]}
    return _CollectedResult(value, provenance)


ADAPTER = OpenDartEmployeesAdapter()
ADAPTERS[SERVICE] = ADAPTER


class _SanitizedParser(argparse.ArgumentParser):
    def error(self, message):
        raise EmployeesError("invalid arguments")


def _parser():
    parser = _SanitizedParser(prog="opendart-employees", add_help=False, allow_abbrev=False,
                              exit_on_error=False)
    parser.add_argument("--fixture", type=Path, required=True)
    parser.add_argument("--identity-ledger", type=Path, required=True)
    parser.add_argument("--identity-ledger-sha256", required=True)
    parser.add_argument("--previous-employment-shard", type=Path)
    parser.add_argument("--previous-employment-shard-sha256")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--accept-synthetic-input", action="store_true")
    return parser


def _reject_duplicate_options(argv):
    options = [item.split("=", 1)[0] for item in argv if isinstance(item, str) and item.startswith("--")]
    if len(options) != len(set(options)):
        raise EmployeesError("invalid arguments")


def main(argv=None):
    supplied = list(sys.argv[1:] if argv is None else argv)
    if supplied == ["--help"]:
        print("opendart-employees: --fixture PATH --identity-ledger PATH --identity-ledger-sha256 SHA256 --previous-employment-shard PATH --previous-employment-shard-sha256 SHA256 --output PATH --accept-synthetic-input")
        return 0
    try:
        _reject_duplicate_options(supplied)
        args = _parser().parse_args(supplied)
        if (args.previous_employment_shard is None) != (args.previous_employment_shard_sha256 is None):
            raise EmployeesError("invalid previous employment shard arguments")
        fixture = load_fixture(args.fixture, accept_synthetic=args.accept_synthetic_input)
        dataset_version = fixture["observedAt"][:10]
        identities, digest = load_identity_ledger(args.identity_ledger, args.identity_ledger_sha256,
                                                  accept_synthetic=args.accept_synthetic_input, required_mode="synthetic")
        previous, previous_digest, previous_version = (([], None, None) if args.previous_employment_shard is None
            else load_previous_employment_shard(args.previous_employment_shard,
                                                args.previous_employment_shard_sha256))
        if {item["corpCode"] for item in fixture["requests"]} != set(identities):
            raise EmployeesError("fixture identity coverage mismatch")
        expected = Path(os.path.realpath(os.environ.get("TMPDIR", "/tmp"))) / "data-atlas-candidates" / SERVICE / dataset_version
        if args.output != expected or args.output.exists():
            raise EmployeesError("invalid candidate path")
        _canonical_private_directory(args.output.parent, "candidate parent")
        records = normalize_responses([canonical_bytes(item["response"]) for item in fixture["requests"]], identities,
                                      digest, dataset_version, fixture["observedAt"], previous)
        schema = (Path(__file__).resolve().parents[2] / "data/data-atlas/schemas/company-employment-v1.schema.json").read_bytes()
        files = _build_fixture_candidate_files(records, dataset_version, fixture["observedAt"], schema,
                                               previous, previous_digest, previous_version)
        stage = args.output.parent / f".stage-{uuid.uuid4().hex}"
        stage.mkdir(mode=0o700)
        try:
            for item in files:
                target = stage / item["path"]
                target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
                target.write_bytes(item["bytes"])
            _rename_noreplace(stage, args.output)
        finally:
            shutil.rmtree(stage, ignore_errors=True)
        return 0
    except (EmployeesError, CollectionError, OSError, argparse.ArgumentError):
        print("opendart-employees: compilation-failed", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
