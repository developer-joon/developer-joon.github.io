#!/usr/bin/env python3
"""Derive deterministic, descriptive apartment comparison cohorts.

The compiler consumes only records validated against Task19a's
``apartment-management-cost-v1`` contract.  Cohorts describe exact comparable
facts and cost distributions; they do not claim management quality,
efficiency, legal appropriateness, recommendation, or ranking.

Public compilation and validation require an independent SHA-256 pin for the
exact input shard bytes.  The CLI publishes one owner-private output root with
exactly cohort, schema, and receipt files; the receipt is the non-self-hashing
commit marker for the closed digest graph.  Task19a runtime validation refines
JSON Schema by rejecting non-scalar Unicode strings before canonicalization.
"""
from __future__ import annotations

import argparse
import copy
import hashlib
import hmac
import os
from pathlib import Path
import shutil
import stat
import sys
import uuid
from typing import Any

if __package__ in {None, ""}:
    ROOT = Path(__file__).resolve().parents[2]
    if str(ROOT) not in sys.path:
        sys.path.insert(0, str(ROOT))
    from scripts.data_atlas import apartments
    from scripts.data_atlas.collect import CollectionError, _preflight_noreplace, _rename_noreplace, _safe_output_parent
    from scripts.data_atlas.http_transport import bounded_json_loads
else:
    from . import apartments
    from .collect import CollectionError, _preflight_noreplace, _rename_noreplace, _safe_output_parent
    from .http_transport import bounded_json_loads


class CohortError(ValueError):
    pass


# Exposed as a module seam so resource-order tests can prove preflight happens
# before sorting without patching process-global builtins.
sorted = sorted

SCHEMA_VERSION = "apartment-comparable-cohorts-v1"
RECEIPT_VERSION = "apartment-cohort-compilation-receipt-v1"
ALGORITHM_VERSION = "apartment-comparable-cohorts-v1.0.0"
INPUT_CONTRACT_VERSION = "apartment-management-cost-v1"
MIN_SAMPLE_SIZE = 10
MAX_RECORDS = 1000
MAX_INPUT_BYTES = apartments.MAX_BYTES
RECORD_BINDING_DOMAIN = b"breadlab:data-atlas:apartment-cohort-input-record:v1\0"
SET_BINDING_DOMAIN = b"breadlab:data-atlas:apartment-cohort-input-set:v1\0"
CONDITION_DOMAIN = b"breadlab:data-atlas:apartment-cohort-condition:v1\0"
DIMENSION_PATHS = (
    "referenceMonth",
    "complex.region",
    "complex.householdCount",
    "complex.floorArea",
    "complex.heatingType",
    "complex.useApprovalDate",
)
STATUS_ORDER = apartments.STATUSES
VALID_STATUSES = {"reported_value", "reported_zero"}
METRICS = (("amountTotal", "KRW"), ("amountPerArea", "KRW/m2"))
ALGORITHM_PROVENANCE = {
    "algorithmVersion": ALGORITHM_VERSION,
    "inputContractVersion": INPUT_CONTRACT_VERSION,
    "dimensionDefinition": list(DIMENSION_PATHS),
    "minimumSampleSize": MIN_SAMPLE_SIZE,
    "statisticRule": "arithmetic-mean-and-median-over-valid-complex-level-values-only",
    "roundingRule": "Decimal-ROUND_HALF_UP-to-0.01",
    "statusRule": "reported_value-and-reported_zero-included;missing-withheld-invalid-out_of_range-excluded",
}

DOCUMENT_KEYS = {"schemaVersion", "provenance", "inputBinding", "cohorts"}
INPUT_BINDING_KEYS = {"recordCount", "recordIds", "projectionSha256"}
CONDITION_KEYS = {"referenceMonth", "region", "householdCount", "floorArea", "heatingType", "useApprovalDate"}
COHORT_KEYS = {"cohortId", "conditions", "memberCount", "memberIds", "statistics"}
STATISTIC_KEYS = {"sourceId", "costKind", "metric", "unit", "sampleSize", "memberIds", "statusCounts", "mean", "median", "conditions"}
RECEIPT_KEYS = {
    "schemaVersion", "provenance", "inputRecordCount", "inputRecordIds",
    "inputProjectionSha256", "inputShardSha256", "outputSha256",
    "publishableCohortCount", "suppressed", "files",
}
SUPPRESSED_KEYS = {"conditionsSha256", "reason", "maximumValidSampleSize"}


def _exact(value: Any, keys: set[str], label: str) -> None:
    if not isinstance(value, dict) or set(value) != keys:
        raise CohortError(f"invalid {label}")


def _preflight_records(records: Any, record_limit: int) -> list[dict[str, Any]]:
    if isinstance(record_limit, bool) or not isinstance(record_limit, int) or not 1 <= record_limit <= MAX_RECORDS:
        raise CohortError("invalid record limit")
    if not isinstance(records, list) or not records or len(records) > record_limit:
        raise CohortError("invalid apartment record count")
    return records


def _preflight_record_primitives(record: dict[str, Any]) -> None:
    """Reject oversized decimal primitives before Task19a parses Decimal."""
    complex_value = record.get("complex")
    if not isinstance(complex_value, dict):
        raise CohortError("invalid apartment record")
    floor = complex_value.get("floorArea")
    if not isinstance(floor, dict) or not isinstance(floor.get("value"), str) or len(floor["value"]) > 64:
        raise CohortError("invalid apartment decimal bound")
    costs = record.get("costs")
    if not isinstance(costs, list) or len(costs) != len(apartments.COST_SOURCES):
        raise CohortError("invalid apartment record")
    for cost in costs:
        if not isinstance(cost, dict):
            raise CohortError("invalid apartment record")
        denominator = cost.get("denominatorArea")
        if not isinstance(denominator, dict) or not isinstance(denominator.get("value"), str) or len(denominator["value"]) > 64:
            raise CohortError("invalid apartment decimal bound")
        for field in ("amountTotal", "amountPerArea"):
            amount = cost.get(field)
            if amount is not None and (not isinstance(amount, dict)
                    or not isinstance(amount.get("value"), str) or len(amount["value"]) > 64):
                raise CohortError("invalid apartment decimal bound")


def _validated_records(records: Any, record_limit: int) -> list[dict[str, Any]]:
    records = _preflight_records(records, record_limit)
    seen_ids: set[str] = set()
    seen_identity: set[tuple[str, str]] = set()
    result = []
    for record in records:
        if not isinstance(record, dict):
            raise CohortError("invalid apartment record")
        _preflight_record_primitives(record)
        try:
            apartments.validate_record(record)
        except (apartments.ApartmentError, TypeError, ValueError, KeyError):
            raise CohortError("invalid apartment record") from None
        if record["schemaVersion"] != INPUT_CONTRACT_VERSION:
            raise CohortError("input contract version mismatch")
        identity = (record["kaptCode"], record["referenceMonth"])
        if record["id"] in seen_ids or identity in seen_identity:
            raise CohortError("duplicate apartment identity")
        seen_ids.add(record["id"])
        seen_identity.add(identity)
        result.append(record)
    return result


def _conditions(record: dict[str, Any]) -> dict[str, Any]:
    complex_value = record["complex"]
    return {
        "referenceMonth": record["referenceMonth"],
        "region": complex_value["region"],
        "householdCount": complex_value["householdCount"],
        "floorArea": dict(complex_value["floorArea"]),
        "heatingType": complex_value["heatingType"],
        "useApprovalDate": complex_value["useApprovalDate"],
    }


def _condition_key(conditions: dict[str, Any]) -> bytes:
    return apartments.canonical_bytes(conditions)


def _binding(records: list[dict[str, Any]]) -> dict[str, Any]:
    """Bind complete canonical Task19a records without publishing their fields."""
    ordered = sorted(records, key=lambda record: record["id"])
    ids = [record["id"] for record in ordered]
    record_digests = [
        {
            "id": record["id"],
            "sha256": hashlib.sha256(
                RECORD_BINDING_DOMAIN + apartments.canonical_bytes(record)
            ).hexdigest(),
        }
        for record in ordered
    ]
    digest_payload = {"recordCount": len(record_digests), "records": record_digests}
    digest = hashlib.sha256(
        SET_BINDING_DOMAIN + apartments.canonical_bytes(digest_payload)
    ).hexdigest()
    return {"recordCount": len(ids), "recordIds": ids, "projectionSha256": digest}


def _cents(value: str) -> int:
    whole, fraction = value.split(".")
    return int(whole) * 100 + int(fraction)


def _round_ratio(numerator: int, denominator: int) -> int:
    """Round one non-negative exact rational to an integer, HALF_UP."""
    return (2 * numerator + denominator) // (2 * denominator)


def _money(cents: int) -> str:
    return f"{cents // 100}.{cents % 100:02d}"


def _statistics(records: list[dict[str, Any]], conditions: dict[str, Any]) -> tuple[list[dict[str, Any]], int]:
    rows: list[dict[str, Any]] = []
    maximum = 0
    for source_id in apartments.COST_SOURCES:
        costs = []
        for record in records:
            matches = [cost for cost in record["costs"] if cost["sourceId"] == source_id]
            if len(matches) != 1:
                raise CohortError("cost source compatibility mismatch")
            costs.append((record["id"], matches[0]))
        kinds = {cost["kind"] for _, cost in costs}
        if len(kinds) != 1:
            raise CohortError("cost kind compatibility mismatch")
        kind = next(iter(kinds))
        status_counts = {status: 0 for status in STATUS_ORDER}
        for _, cost in costs:
            status_counts[cost["status"]] += 1
        for metric, unit in METRICS:
            values = []
            for record_id, cost in costs:
                if cost["status"] not in VALID_STATUSES:
                    continue
                amount = cost[metric]
                if not isinstance(amount, dict) or amount.get("unit") != unit:
                    raise CohortError("amount unit compatibility mismatch")
                if cost["denominatorArea"].get("unit") != "m2":
                    raise CohortError("denominator unit compatibility mismatch")
                values.append((record_id, _cents(amount["value"])))
            maximum = max(maximum, len(values))
            if len(values) < MIN_SAMPLE_SIZE:
                continue
            values = sorted(values, key=lambda item: (item[1], item[0]))
            numbers = [item[1] for item in values]
            mean = _round_ratio(sum(numbers), len(numbers))
            midpoint = len(numbers) // 2
            median = numbers[midpoint] if len(numbers) % 2 else _round_ratio(numbers[midpoint - 1] + numbers[midpoint], 2)
            rows.append({
                "sourceId": source_id,
                "costKind": kind,
                "metric": metric,
                "unit": unit,
                "sampleSize": len(values),
                "memberIds": sorted(item[0] for item in values),
                "statusCounts": status_counts,
                "mean": _money(mean),
                "median": _money(median),
                "conditions": copy.deepcopy(conditions),
            })
    rows = sorted(rows, key=lambda row: (row["sourceId"], row["costKind"], row["metric"]))
    return rows, maximum


def _input_pin(value: Any) -> str:
    if not isinstance(value, str) or apartments.SHA256.fullmatch(value) is None:
        raise CohortError("invalid input shard digest")
    return value


def _verified_input_records(input_shard_bytes: Any, expected_input_sha256: str,
                            record_limit: int) -> tuple[list[dict[str, Any]], str]:
    """Authenticate exact shard bytes before parsing and validating records."""
    if not isinstance(input_shard_bytes, bytes) or not input_shard_bytes \
            or len(input_shard_bytes) > MAX_INPUT_BYTES:
        raise CohortError("invalid input shard bytes")
    input_pin = _input_pin(expected_input_sha256)
    actual_pin = hashlib.sha256(input_shard_bytes).hexdigest()
    if not hmac.compare_digest(actual_pin, input_pin):
        raise CohortError("input authority mismatch")
    if isinstance(record_limit, bool) or not isinstance(record_limit, int) \
            or not 1 <= record_limit <= MAX_RECORDS:
        raise CohortError("invalid record limit")
    try:
        shard: Any = bounded_json_loads(input_shard_bytes, max_depth=32,
                                        max_rows=record_limit,
                                        max_bytes=MAX_INPUT_BYTES)
        _exact(shard, {"schemaVersion", "service", "datasetVersion", "shard", "records"},
               "input shard")
        if (shard["schemaVersion"] != "shard-v1" or shard["service"] != "apartments"
                or shard["shard"] != "0000"):
            raise CohortError("input contract version mismatch")
        if (not isinstance(shard["datasetVersion"], str)
                or apartments.DATASET.fullmatch(shard["datasetVersion"]) is None):
            raise CohortError("invalid input dataset version")
        records = _validated_records(shard["records"], record_limit)
    except CohortError:
        raise
    except Exception:
        raise CohortError("invalid input shard") from None
    return records, input_pin


def _compile_validated_records(records: list[dict[str, Any]]) -> tuple[dict[str, Any], dict[str, Any]]:
    """Pure deterministic compilation; does not establish input authority."""
    binding = _binding(records)
    groups: dict[bytes, tuple[dict[str, Any], list[dict[str, Any]]]] = {}
    for record in records:
        conditions = _conditions(record)
        key = _condition_key(conditions)
        if key not in groups:
            groups[key] = (conditions, [])
        groups[key][1].append(record)

    cohort_rows = []
    suppressed = []
    owned: set[str] = set()
    for key in sorted(groups):
        conditions, members = groups[key]
        members = sorted(members, key=lambda record: record["id"])
        member_ids = [record["id"] for record in members]
        if owned.intersection(member_ids):
            raise CohortError("multiple cohort ownership")
        owned.update(member_ids)
        statistics, maximum = _statistics(members, conditions)
        condition_digest = hashlib.sha256(CONDITION_DOMAIN + key).hexdigest()
        if not statistics:
            suppressed.append({
                "conditionsSha256": condition_digest,
                "reason": "minimum-valid-sample-not-met",
                "maximumValidSampleSize": maximum,
            })
            continue
        cohort_rows.append({
            "cohortId": f"apartment-cohort:{condition_digest}",
            "conditions": conditions,
            "memberCount": len(member_ids),
            "memberIds": member_ids,
            "statistics": statistics,
        })

    cohort_rows = sorted(cohort_rows, key=lambda row: row["cohortId"])
    suppressed = sorted(suppressed, key=lambda row: row["conditionsSha256"])

    document = {
        "schemaVersion": SCHEMA_VERSION,
        "provenance": copy.deepcopy(ALGORITHM_PROVENANCE),
        "inputBinding": binding,
        "cohorts": cohort_rows,
    }
    document_bytes = apartments.canonical_bytes(document)
    schema_bytes = apartments.canonical_bytes(contract_schema())
    files = [
        {"path": "cohorts/apartment-cohorts.json", "role": "cohort-document",
         "schemaVersion": SCHEMA_VERSION, "sha256": hashlib.sha256(document_bytes).hexdigest(),
         "bytes": len(document_bytes), "recordCount": len(cohort_rows)},
        {"path": "compilation/apartment-cohorts-receipt.json", "role": "commit-marker",
         "schemaVersion": RECEIPT_VERSION},
        {"path": "schemas/apartment-comparable-cohorts-v1.schema.json", "role": "schema",
         "schemaVersion": "json-schema-2020-12", "sha256": hashlib.sha256(schema_bytes).hexdigest(),
         "bytes": len(schema_bytes)},
    ]
    receipt = {
        "schemaVersion": RECEIPT_VERSION,
        "provenance": copy.deepcopy(ALGORITHM_PROVENANCE),
        "inputRecordCount": binding["recordCount"],
        "inputRecordIds": list(binding["recordIds"]),
        "inputProjectionSha256": binding["projectionSha256"],
        "outputSha256": hashlib.sha256(document_bytes).hexdigest(),
        "publishableCohortCount": len(cohort_rows),
        "suppressed": suppressed,
        "files": files,
    }
    return document, receipt


def compile_cohorts(input_shard_bytes: bytes, *, expected_input_sha256: str,
                    record_limit: int = MAX_RECORDS) -> tuple[dict[str, Any], dict[str, Any]]:
    """Compile one exact, caller-pinned Task19a shard into cohort data."""
    records, input_pin = _verified_input_records(
        input_shard_bytes, expected_input_sha256, record_limit)
    document, receipt = _compile_validated_records(records)
    receipt["inputShardSha256"] = input_pin
    return document, receipt


def _string(max_length: int, *, pattern: str | None = None, const: str | None = None) -> dict[str, Any]:
    result: dict[str, Any] = {"type": "string", "minLength": 1, "maxLength": max_length}
    if pattern is not None:
        result["pattern"] = pattern
    if const is not None:
        result["const"] = const
    return result


def contract_schema() -> dict[str, Any]:
    """Build the strict output schema deterministically from frozen constants."""
    decimal = _string(64, pattern=r"^(?:0|[1-9]\d*)\.\d{2}$")
    complex_properties = apartments.complex_schema_properties()
    conditions = {
        "type": "object",
        "properties": {
            "referenceMonth": _string(7, pattern=r"^\d{4}-(?:0[1-9]|1[0-2])$"),
            **{key: complex_properties[key] for key in
               ("region", "householdCount", "floorArea", "heatingType", "useApprovalDate")},
        },
        "required": ["referenceMonth", "region", "householdCount", "floorArea", "heatingType", "useApprovalDate"],
        "additionalProperties": False,
    }
    status_counts = {
        "type": "object",
        "properties": {status: {"type": "integer", "minimum": 0, "maximum": MAX_RECORDS} for status in STATUS_ORDER},
        "required": list(STATUS_ORDER),
        "additionalProperties": False,
    }
    statistic_properties = {
        "sourceId": {"enum": list(apartments.COST_SOURCES)},
        "costKind": _string(128),
        "metric": {"enum": [metric for metric, _ in METRICS]},
        "unit": {"enum": [unit for _, unit in METRICS]},
        "sampleSize": {"type": "integer", "minimum": MIN_SAMPLE_SIZE, "maximum": MAX_RECORDS},
        "memberIds": {"type": "array", "minItems": MIN_SAMPLE_SIZE, "maxItems": MAX_RECORDS, "uniqueItems": True, "items": _string(128)},
        "statusCounts": status_counts,
        "mean": decimal,
        "median": decimal,
        "conditions": conditions,
    }
    statistic = {
        "type": "object",
        "properties": statistic_properties,
        "required": ["sourceId", "costKind", "metric", "unit", "sampleSize", "memberIds", "statusCounts", "mean", "median", "conditions"],
        "additionalProperties": False,
        "oneOf": [
            {"properties": {"metric": {"const": metric}, "unit": {"const": unit}}}
            for metric, unit in METRICS
        ],
    }
    provenance_properties = {
        key: ({"const": value} if not isinstance(value, list) else {
            "type": "array", "prefixItems": [{"const": item} for item in value],
            "items": False, "minItems": len(value), "maxItems": len(value),
        })
        for key, value in ALGORITHM_PROVENANCE.items()
    }
    provenance = {
        "type": "object", "properties": provenance_properties,
        "required": list(ALGORITHM_PROVENANCE), "additionalProperties": False,
    }
    binding = {
        "type": "object",
        "properties": {
            "recordCount": {"type": "integer", "minimum": 1, "maximum": MAX_RECORDS},
            "recordIds": {"type": "array", "minItems": 1, "maxItems": MAX_RECORDS, "uniqueItems": True, "items": _string(128)},
            "projectionSha256": _string(64, pattern=r"^[a-f0-9]{64}$"),
        },
        "required": ["recordCount", "recordIds", "projectionSha256"],
        "additionalProperties": False,
    }
    cohort = {
        "type": "object",
        "properties": {
            "cohortId": _string(83, pattern=r"^apartment-cohort:[a-f0-9]{64}$"),
            "conditions": conditions,
            "memberCount": {"type": "integer", "minimum": MIN_SAMPLE_SIZE, "maximum": MAX_RECORDS},
            "memberIds": {"type": "array", "minItems": MIN_SAMPLE_SIZE, "maxItems": MAX_RECORDS, "uniqueItems": True, "items": _string(128)},
            "statistics": {"type": "array", "minItems": 1, "maxItems": 6, "items": statistic},
        },
        "required": ["cohortId", "conditions", "memberCount", "memberIds", "statistics"],
        "additionalProperties": False,
    }
    properties = {
        "schemaVersion": {"const": SCHEMA_VERSION},
        "provenance": provenance,
        "inputBinding": binding,
        "cohorts": {"type": "array", "maxItems": MAX_RECORDS // MIN_SAMPLE_SIZE, "items": cohort},
    }
    return {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "$id": "https://breadlab.dev/data-atlas/schemas/apartment-comparable-cohorts-v1.schema.json",
        "title": SCHEMA_VERSION,
        "type": "object",
        "properties": properties,
        "required": ["schemaVersion", "provenance", "inputBinding", "cohorts"],
        "additionalProperties": False,
    }


def _validate_runtime_shape(document: Any, receipt: Any) -> None:
    _exact(document, DOCUMENT_KEYS, "cohort document")
    _exact(document["inputBinding"], INPUT_BINDING_KEYS, "input binding")
    if document["schemaVersion"] != SCHEMA_VERSION or document["provenance"] != ALGORITHM_PROVENANCE:
        raise CohortError("invalid cohort provenance")
    if not isinstance(document["cohorts"], list):
        raise CohortError("invalid cohorts")
    owners: set[str] = set()
    previous_id = ""
    for cohort in document["cohorts"]:
        _exact(cohort, COHORT_KEYS, "cohort")
        _exact(cohort["conditions"], CONDITION_KEYS, "conditions")
        if not isinstance(cohort["memberIds"], list) or cohort["memberCount"] != len(cohort["memberIds"]):
            raise CohortError("invalid cohort members")
        if cohort["cohortId"] <= previous_id or owners.intersection(cohort["memberIds"]):
            raise CohortError("invalid cohort ownership")
        previous_id = cohort["cohortId"]
        owners.update(cohort["memberIds"])
        if not isinstance(cohort["statistics"], list):
            raise CohortError("invalid cohort statistics")
        for row in cohort["statistics"]:
            _exact(row, STATISTIC_KEYS, "statistic")
            _exact(row["conditions"], CONDITION_KEYS, "statistic conditions")
            _exact(row["statusCounts"], set(STATUS_ORDER), "status counts")
    _exact(receipt, RECEIPT_KEYS, "cohort receipt")
    if receipt["schemaVersion"] != RECEIPT_VERSION or receipt["provenance"] != ALGORITHM_PROVENANCE:
        raise CohortError("invalid receipt provenance")
    if not isinstance(receipt["suppressed"], list):
        raise CohortError("invalid suppressed cohorts")
    for item in receipt["suppressed"]:
        _exact(item, SUPPRESSED_KEYS, "suppressed cohort")
    if not isinstance(receipt["files"], list) or len(receipt["files"]) != 3:
        raise CohortError("invalid output inventory")


def validate_compilation(document: Any, receipt: Any, input_shard_bytes: bytes, *,
                         expected_input_sha256: str,
                         record_limit: int = MAX_RECORDS) -> tuple[dict[str, Any], dict[str, Any]]:
    """Recompute every cohort, statistic, count, ownership edge, and hash."""
    records, input_pin = _verified_input_records(
        input_shard_bytes, expected_input_sha256, record_limit)
    _validate_runtime_shape(document, receipt)
    if receipt.get("inputShardSha256") != input_pin:
        raise CohortError("input authority mismatch")
    expected_document, expected_receipt = _compile_validated_records(records)
    expected_receipt["inputShardSha256"] = input_pin
    try:
        mismatch = (apartments.canonical_bytes(document) != apartments.canonical_bytes(expected_document)
                    or apartments.canonical_bytes(receipt) != apartments.canonical_bytes(expected_receipt))
    except (apartments.ApartmentError, TypeError, ValueError):
        raise CohortError("cohort compilation mismatch") from None
    if mismatch:
        raise CohortError("cohort compilation mismatch")
    return document, receipt


def build_cohort_files(input_shard_bytes: bytes, *, expected_input_sha256: str,
                       record_limit: int = MAX_RECORDS) -> list[dict[str, Any]]:
    document, receipt = compile_cohorts(
        input_shard_bytes, expected_input_sha256=expected_input_sha256, record_limit=record_limit)
    validate_compilation(document, receipt, input_shard_bytes,
                         expected_input_sha256=expected_input_sha256,
                         record_limit=record_limit)
    payloads = {
        "cohorts/apartment-cohorts.json": apartments.canonical_bytes(document),
        "compilation/apartment-cohorts-receipt.json": apartments.canonical_bytes(receipt),
        "schemas/apartment-comparable-cohorts-v1.schema.json": apartments.canonical_bytes(contract_schema()),
    }
    return [{"path": path, "bytes": payloads[path]} for path in sorted(payloads)]


def _read_input(path: Path) -> bytes:
    """Read one bounded regular input file exactly once without following links."""
    fd = None
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or not 0 < info.st_size <= MAX_INPUT_BYTES:
            raise CohortError("invalid input")
        body = os.read(fd, MAX_INPUT_BYTES + 1)
        if len(body) != info.st_size:
            raise CohortError("invalid input")
    except CohortError:
        raise
    except Exception:
        raise CohortError("invalid input") from None
    finally:
        if fd is not None:
            os.close(fd)
    return body


def _write_file(path: Path, body: bytes) -> None:
    with path.open("xb") as handle:
        os.chmod(handle.fileno(), 0o600)
        handle.write(body)
        handle.flush()
        os.fsync(handle.fileno())


def _fsync_directory(path: Path) -> None:
    descriptor = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_CLOEXEC)
    try: os.fsync(descriptor)
    finally: os.close(descriptor)


def _commit_stage(stage: Path, output_root: Path) -> None:
    try: _rename_noreplace(stage, output_root)
    except CollectionError as exc: raise CohortError(str(exc)) from None


def _verify_stage(stage: Path, files: list[dict[str, Any]]) -> None:
    expected = {item["path"]: item["bytes"] for item in files}
    actual = {}
    for entry in stage.rglob("*"):
        info = entry.lstat(); relative = entry.relative_to(stage).as_posix()
        if stat.S_ISLNK(info.st_mode): raise CohortError("output inventory mismatch")
        if stat.S_ISDIR(info.st_mode):
            if stat.S_IMODE(info.st_mode) != 0o700: raise CohortError("output inventory mismatch")
        elif stat.S_ISREG(info.st_mode):
            if stat.S_IMODE(info.st_mode) != 0o600: raise CohortError("output inventory mismatch")
            actual[relative] = entry.read_bytes()
        else: raise CohortError("output inventory mismatch")
    if actual != expected: raise CohortError("output inventory mismatch")


def _publish_output(output_root: Path, files: list[dict[str, Any]]) -> None:
    output_root = Path(output_root)
    try: parent = _safe_output_parent(output_root.parent)
    except CollectionError as exc: raise CohortError("invalid output parent") from None
    if output_root != parent / output_root.name or output_root.exists():
        raise CohortError("output collision")
    stage = parent / f".stage-{uuid.uuid4().hex}"
    stage.mkdir(mode=0o700)
    owned_stage: Path | None = stage
    try:
        for item in files:
            target = stage / item["path"]
            target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            _write_file(target, item["bytes"])
        _verify_stage(stage, files)
        directories = [path for path in stage.rglob("*") if path.is_dir()]
        for directory in sorted(directories, key=lambda path: len(path.parts), reverse=True):
            _fsync_directory(directory)
        _fsync_directory(stage)
        _commit_stage(stage, output_root)
        owned_stage = None
        _fsync_directory(parent)
    except BaseException:
        if owned_stage is not None:
            shutil.rmtree(owned_stage, ignore_errors=True)
            try: _fsync_directory(parent)
            except Exception: pass
        raise


class _Parser(argparse.ArgumentParser):
    def error(self, message):
        raise CohortError("invalid arguments")


def _parser() -> argparse.ArgumentParser:
    parser = _Parser(add_help=False, allow_abbrev=False, exit_on_error=False)
    parser.add_argument("--input", required=True, type=Path)
    parser.add_argument("--input-shard-sha256", required=True)
    parser.add_argument("--output-root", required=True, type=Path)
    return parser


def main(argv=None) -> int:
    supplied = list(sys.argv[1:] if argv is None else argv)
    try:
        options = [item.split("=", 1)[0] for item in supplied if isinstance(item, str) and item.startswith("--")]
        if len(options) != len(set(options)):
            raise CohortError("invalid arguments")
        args = _parser().parse_args(supplied)
        pin = _input_pin(args.input_shard_sha256)
        try: parent = _safe_output_parent(args.output_root.parent)
        except CollectionError: raise CohortError("invalid output parent") from None
        if args.output_root != parent / args.output_root.name or args.output_root.exists():
            raise CohortError("output collision")
        try: _preflight_noreplace(parent, _rename_noreplace)
        except (CollectionError, CohortError): raise CohortError("atomic no-replace unavailable") from None
        input_shard_bytes = _read_input(args.input)
        files = build_cohort_files(input_shard_bytes, expected_input_sha256=pin)
        _publish_output(args.output_root, files)
        return 0
    except Exception:
        print("apartment-cohorts: compilation-failed", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
