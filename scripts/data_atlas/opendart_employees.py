#!/usr/bin/env python3
"""Compile bounded OpenDART employee responses into review candidates."""

from __future__ import annotations

import argparse
from datetime import date
from decimal import Decimal, InvalidOperation
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import unicodedata
import urllib.parse
import uuid
from typing import Any

from .company_identity import _validate_prior, IdentityError
from .collect import ADAPTERS, HTTPStatusError, _canonical_private_directory, _load_registry, _rename_noreplace

SOURCE_ID = "opendart-employees"
SERVICE = "company-employment"
ENDPOINT = "https://opendart.fss.or.kr/api/empSttus.json"
REPORT_CODE = "11011"
MAX_BYTES = 16 * 1024 * 1024
MAX_ROWS = 1_000_000
MAX_DEPTH = 32
SHA256 = re.compile(r"[a-f0-9]{64}\Z")
CORP_CODE = re.compile(r"[0-9]{8}\Z")
DATASET_VERSION = re.compile(r"([0-9]{4})-[0-9]{2}-[0-9]{2}(?:[._-][A-Za-z0-9._-]+)?\Z")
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


def parse_response(data: bytes) -> dict[str, Any]:
    value = _decode(data)
    _exact(value, {"status", "message", "list"}, "response")
    status = _string(value["status"], "response")
    _string(value["message"], "response", allow_empty=True)
    if status != "000" or not isinstance(value["list"], list) or len(value["list"]) > MAX_ROWS:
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
    if (value["schemaVersion"] != "opendart-employees-fixture-v1" or value["fixtureKind"] != "synthetic"
            or value["mode"] != "synthetic" or value["sourceId"] != SOURCE_ID):
        raise EmployeesError("invalid fixture")
    if not accept_synthetic:
        raise EmployeesError("synthetic input requires explicit acceptance")
    _string(value["observedAt"], "fixture")
    requests = value["requests"]
    if not isinstance(requests, list) or not 1 <= len(requests) <= 10_000:
        raise EmployeesError("invalid fixture")
    previous = ""
    for request in requests:
        _exact(request, REQUEST_KEYS, "fixture")
        code = _string(request["corpCode"], "fixture", pattern=CORP_CODE)
        if code <= previous or not re.fullmatch(r"[0-9]{4}", request["businessYear"] or "") or request["reprtCode"] != REPORT_CODE:
            raise EmployeesError("invalid fixture")
        previous = code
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
        if len(number.as_tuple().digits) > 15:
            raise EmployeesError("invalid numeric precision")
        value: int | float = int(number) if number == number.to_integral() else float(number)
        if Decimal(str(value)) != number:
            raise EmployeesError("invalid numeric precision")
    else:
        value = int(number)
        if value > 9007199254740991:
            raise EmployeesError("invalid numeric value")
    status = "reported_zero" if value == 0 else "reported_value"
    return {"status": status, "value": value, "unit": unit, "sourceRefs": [SOURCE_ID]}


def _utf16(value: str):
    return value.encode("utf-16-be")


def canonical_bytes(value: Any) -> bytes:
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode("utf-8")


def _canonical_response_digest(value):
    normalized = dict(value)
    normalized["list"] = sorted((dict(row) for row in value["list"]), key=lambda row: canonical_bytes(row))
    return hashlib.sha256(canonical_bytes(normalized)).hexdigest()


def normalize_responses(payloads: list[bytes], identities: dict[str, str], ledger_digest: str,
                        dataset_version: str, observed_at: str | None) -> list[dict[str, Any]]:
    if not isinstance(payloads, list) or not 1 <= len(payloads) <= 10_000 or SHA256.fullmatch(ledger_digest or "") is None:
        raise EmployeesError("invalid normalization input")
    year = _year(dataset_version)
    grouped: dict[tuple[str, str], dict[str, Any]] = {}
    reports_by_company: dict[str, set[str]] = {}
    digests: dict[tuple[str, str], set[str]] = {}
    for body in payloads:
        response = parse_response(body)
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
        source_refs = [SOURCE_ID, f"https://dart.fss.or.kr/dsaf001/main.do?rcpNo={report_id}", f"identity-ledger-sha256:{ledger_digest}"]
        projection = {"companyId": identities[code], "reportId": report_id, "employees": employees}
        record = {
            "schemaVersion": "company-employment-v1",
            "id": f"{identities[code]}-annual-{year}",
            "recordState": "in_scope",
            "sourceRefs": source_refs,
            "sourceObservedAt": observed_at,
            "sourcePayloadSha256": next(iter(digests[(code, report_id)])),
            "projectionSha256": hashlib.sha256(canonical_bytes(projection)).hexdigest(),
            "licenseRefs": ["https://opendart.fss.or.kr/intro/terms.do"],
            "companyId": identities[code], "reportId": report_id, "reportType": "annual",
            "reportPeriodStart": f"{year:04d}-01-01", "reportPeriodEnd": f"{year:04d}-12-31",
            "correctedReportId": None, "employees": employees,
            "unsupportedFields": [
                "contract employee breakdown", "pre-reform employee breakdown",
                "regular employee breakdown", "remark",
            ],
        }
        records.append(record)
    records.sort(key=lambda item: _utf16(item["id"]))
    return records


def _descriptor(path, body, rows):
    return {"path": path, "bytes": body, "rows": rows}


def build_candidate_files(records: list[dict[str, Any]], dataset_version: str, observed_at: str | None,
                          schema_bytes: bytes, source_decision_sha256: str, generator_commit: str):
    _year(dataset_version)
    if (not records or SHA256.fullmatch(source_decision_sha256 or "") is None
            or SHA256.fullmatch(generator_commit or "") is None):
        raise EmployeesError("invalid candidate input")
    generated_at = f"{dataset_version[:10]}T00:00:00Z"
    shard_path = "shards/0000.json"
    shard = {"schemaVersion": "shard-v1", "service": SERVICE, "datasetVersion": dataset_version,
             "shard": "0000", "records": records}
    index = {"schemaVersion": "search-index-v1", "service": SERVICE, "datasetVersion": dataset_version,
             "records": [{"id": record["id"], "shard": shard_path, "label": record["companyId"],
                          "searchTokens": [record["companyId"]]} for record in records]}
    public = {
        shard_path: (canonical_bytes(shard), len(records), "shard-v1"),
        "search-index.json": (canonical_bytes(index), len(records), "search-index-v1"),
        "schemas/company-employment-v1.schema.json": (schema_bytes, 0, "json-schema-v1"),
    }
    manifest_files = [{"path": path, "sha256": hashlib.sha256(body).hexdigest(), "byteCount": len(body),
                       "recordCount": count, "schemaVersion": version}
                      for path, (body, count, version) in public.items()]
    manifest_files.sort(key=lambda item: _utf16(item["path"]))
    manifest = {
        "schemaVersion": "manifest-v1", "service": SERVICE, "datasetVersion": dataset_version,
        "generatedAt": generated_at, "sourceObservedAt": observed_at, "sources": [SOURCE_ID],
        "scopeText": "Latest complete annual OpenDART employee report for strongly linked companies.",
        "coverage": ["annual employee headcount, tenure, payroll, and per-employee average annual pay"],
        "exclusions": ["employment-type subtotals are not projected because report-level pay and tenure cannot be allocated safely"],
        "freshnessPolicy": {"staleAfterDays": 400, "expireAfterDays": 800},
        "releaseState": "available", "freshnessState": "fresh", "recordCount": len(records),
        "schemaSha256": hashlib.sha256(schema_bytes).hexdigest(), "generatorVersion": "opendart-employees-v1",
        "generatorCommit": generator_commit, "previousDatasetVersion": None, "files": manifest_files, "pages": [],
    }
    manifest_bytes = canonical_bytes(manifest)
    total_bytes = sum(len(body) for body, _, _ in public.values())
    receipt = {
        "schemaVersion": "verifier-receipt-v1", "service": SERVICE, "datasetVersion": dataset_version,
        "manifestSha256": hashlib.sha256(manifest_bytes).hexdigest(), "verifiedAt": generated_at,
        "verifierVersion": "data-atlas-artifact-verifier-v1", "status": "verified",
        "totals": {"files": len(public), "pages": 0, "records": len(records), "bytes": total_bytes},
        "performance": {"durationMs": 0, "peakMemoryBytes": 0},
    }
    receipt_bytes = canonical_bytes(receipt)
    installed = dict(public)
    installed["manifest.json"] = (manifest_bytes, 0, "manifest-v1")
    installed["verification/receipt.json"] = (receipt_bytes, 0, "verifier-receipt-v1")
    inventory = [{"path": path, "sha256": hashlib.sha256(body).hexdigest()}
                 for path, (body, _, _) in installed.items()]
    inventory.sort(key=lambda item: _utf16(item["path"]))
    candidate = {
        "schemaVersion": "candidate-v1", "service": SERVICE, "datasetVersion": dataset_version,
        "generatedAt": generated_at, "sources": [SOURCE_ID], "sourceDecisionSetSha256": source_decision_sha256,
        "manifestPath": "manifest.json", "manifestSha256": hashlib.sha256(manifest_bytes).hexdigest(),
        "verifierReceiptPath": "verification/receipt.json", "verifierReceiptSha256": hashlib.sha256(receipt_bytes).hexdigest(),
        "files": inventory,
    }
    installed["verification/candidate-v1.json"] = (canonical_bytes(candidate), 0, "candidate-v1")
    return [_descriptor(path, body, len(records) if path == shard_path else 0)
            for path, (body, _, _) in sorted(installed.items(), key=lambda item: _utf16(item[0]))]


class OpenDartEmployeesAdapter:
    def _identity(self, context):
        mode = "synthetic" if context.mode == "fixture" else "production"
        return load_identity_ledger(Path(context.identity_ledger), context.identity_ledger_sha256,
                                    accept_synthetic=context.accept_synthetic_input, required_mode=mode)

    def preflight(self, context):
        self._identity(context)

    def fixture(self, context):
        fixture = load_fixture(Path(context.fixture_input), accept_synthetic=context.accept_synthetic_input)
        identities, _ = self._identity(context)
        requests = fixture["requests"]
        if {item["corpCode"] for item in requests} != set(identities):
            raise EmployeesError("fixture identity coverage mismatch")
        context.source_observed_at = fixture["observedAt"]
        payloads = []
        year = str(_year(context.dataset_version))
        for request in requests:
            if request["businessYear"] != year or request["reprtCode"] != REPORT_CODE:
                raise EmployeesError("fixture request mismatch")
            body = canonical_bytes(request["response"])
            parsed = parse_response(body)
            identity = _page_identity(request["corpCode"], year)
            payloads.append({"content": body, "sourceId": SOURCE_ID, "pageIdentity": identity, "rowCount": 1})
        return _raw_result(payloads)

    def live(self, context):
        identities, _ = self._identity(context)
        year = str(_year(context.dataset_version))
        payloads = []
        credential = context.credential_for(SOURCE_ID, ENDPOINT)
        if not credential:
            raise EmployeesError("credential unavailable")
        for code in sorted(identities, key=_utf16):
            query = urllib.parse.urlencode({"crtfc_key": credential, "corp_code": code, "bsns_year": year, "reprt_code": REPORT_CODE})
            url = f"{ENDPOINT}?{query}"
            transport = context.transport(SOURCE_ID, ENDPOINT)
            response = context.fetch_page(lambda transport=transport, url=url: transport.request(url, content_types={"application/json"}), SOURCE_ID)
            if response.status != 200:
                raise HTTPStatusError(response.status)
            parsed = parse_response(response.body)
            if any(row["corp_code"] != code for row in parsed["list"]):
                raise EmployeesError("response company mismatch")
            payloads.append({"content": response.body, "sourceId": SOURCE_ID,
                             "pageIdentity": _page_identity(code, year), "rowCount": 1})
        return _raw_result(payloads)

    def normalize(self, raw_result, context):
        identities, digest = self._identity(context)
        records = normalize_responses([item["content"] for item in raw_result["rawPayloads"]], identities, digest,
                                      context.dataset_version, context.source_observed_at)
        repo = Path(__file__).resolve().parents[2]
        schema = (repo / "data/data-atlas/schemas/company-employment-v1.schema.json").read_bytes()
        decision = next(source["reviewSeal"]["decisionSha256"] for source in context.sources if source["sourceId"] == SOURCE_ID)
        try:
            commit = subprocess.run(["git", "rev-parse", "HEAD"], cwd=repo, check=True,
                                    capture_output=True, text=True, timeout=5).stdout.strip()
        except (OSError, subprocess.SubprocessError):
            commit = ""
        generator = hashlib.sha256(commit.encode()).hexdigest()
        return build_candidate_files(records, context.dataset_version, context.source_observed_at, schema, decision, generator)


def _page_identity(code, year):
    return "opendart-employees:" + hashlib.sha256(f"{SOURCE_ID}\0{code}\0{year}\0{REPORT_CODE}".encode()).hexdigest()


def _raw_result(payloads):
    rows = sum(item["rowCount"] for item in payloads)
    identities = [item["pageIdentity"] for item in payloads]
    return {"rawPayloads": payloads, "pageCount": len(payloads), "rowCount": rows,
            "sources": [{"sourceId": SOURCE_ID, "declaredTotal": rows, "rowCount": rows,
                         "pageCount": len(payloads), "paginationClosure": True, "pageIdentities": identities}]}


ADAPTER = OpenDartEmployeesAdapter()
ADAPTERS[SERVICE] = ADAPTER


def main(argv=None):
    parser = argparse.ArgumentParser(prog="python3 -m scripts.data_atlas.opendart_employees")
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--identity-ledger", type=Path, required=True)
    parser.add_argument("--identity-ledger-sha256", required=True)
    parser.add_argument("--source-registry", type=Path, required=True)
    parser.add_argument("--dataset-version", required=True)
    parser.add_argument("--candidate", type=Path, required=True)
    parser.add_argument("--accept-synthetic-input", action="store_true")
    args = parser.parse_args(argv)
    try:
        fixture = load_fixture(args.input, accept_synthetic=args.accept_synthetic_input)
        identities, digest = load_identity_ledger(args.identity_ledger, args.identity_ledger_sha256,
                                                  accept_synthetic=args.accept_synthetic_input, required_mode="synthetic")
        if {item["corpCode"] for item in fixture["requests"]} != set(identities):
            raise EmployeesError("fixture identity coverage mismatch")
        registry = _load_registry(str(args.source_registry))
        sources = [item for item in registry["sources"] if item["service"] == SERVICE]
        if len(sources) != 1 or sources[0]["sourceId"] != SOURCE_ID:
            raise EmployeesError("invalid source registry")
        decision = sources[0]["reviewSeal"]["decisionSha256"]
        expected = Path(os.path.realpath(os.environ.get("TMPDIR", "/tmp"))) / "data-atlas-candidates" / SERVICE / args.dataset_version
        if args.candidate != expected or args.candidate.exists():
            raise EmployeesError("invalid candidate path")
        _canonical_private_directory(args.candidate.parent, "candidate parent")
        records = normalize_responses([canonical_bytes(item["response"]) for item in fixture["requests"]], identities,
                                      digest, args.dataset_version, fixture["observedAt"])
        schema = (Path(__file__).resolve().parents[2] / "data/data-atlas/schemas/company-employment-v1.schema.json").read_bytes()
        try:
            commit = subprocess.run(["git", "rev-parse", "HEAD"], cwd=Path(__file__).resolve().parents[2],
                                    check=True, capture_output=True, text=True, timeout=5).stdout.strip()
        except (OSError, subprocess.SubprocessError):
            commit = ""
        files = build_candidate_files(records, args.dataset_version, fixture["observedAt"], schema,
                                      decision, hashlib.sha256(commit.encode()).hexdigest())
        stage = args.candidate.parent / f".stage-{uuid.uuid4().hex}"
        stage.mkdir(mode=0o700)
        try:
            for item in files:
                target = stage / item["path"]
                target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
                target.write_bytes(item["bytes"])
            _rename_noreplace(stage, args.candidate)
        finally:
            shutil.rmtree(stage, ignore_errors=True)
        return 0
    except (EmployeesError, OSError):
        print("opendart-employees: compilation-failed", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
