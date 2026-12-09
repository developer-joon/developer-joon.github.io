#!/usr/bin/env python3
"""Derive deterministic, descriptive apartment comparison cohorts.

The compiler consumes only records validated against Task19a's
``apartment-management-cost-v1`` contract.  Cohorts describe exact comparable
facts and cost distributions; they do not claim management quality,
efficiency, legal appropriateness, recommendation, or ranking.
"""
from __future__ import annotations

import argparse
import copy
from decimal import Decimal, ROUND_HALF_UP
import hashlib
import json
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
else:
    from . import apartments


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
    "inputProjectionSha256", "outputSha256", "publishableCohortCount", "suppressed",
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


def _input_projection(record: dict[str, Any]) -> dict[str, Any]:
    """Return the pathless, non-custody projection used to bind inputs."""
    return {
        "schemaVersion": record["schemaVersion"],
        "id": record["id"],
        "kaptCode": record["kaptCode"],
        "identityScope": record["identityScope"],
        "conditions": _conditions(record),
        "costs": [
            {
                "kind": cost["kind"],
                "sourceId": cost["sourceId"],
                "status": cost["status"],
                "amountTotal": cost["amountTotal"],
                "amountPerArea": cost["amountPerArea"],
                "denominatorArea": cost["denominatorArea"],
            }
            for cost in record["costs"]
        ],
    }


def _binding(records: list[dict[str, Any]]) -> dict[str, Any]:
    ordered = sorted(records, key=lambda record: record["id"])
    ids = [record["id"] for record in ordered]
    projections = [_input_projection(record) for record in ordered]
    digest = hashlib.sha256(apartments.canonical_bytes(projections)).hexdigest()
    return {"recordCount": len(ids), "recordIds": ids, "projectionSha256": digest}


def _quantized(value: Decimal) -> str:
    return f"{value.quantize(Decimal('0.01'), rounding=ROUND_HALF_UP):.2f}"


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
                values.append((record_id, Decimal(amount["value"])))
            maximum = max(maximum, len(values))
            if len(values) < MIN_SAMPLE_SIZE:
                continue
            values = sorted(values, key=lambda item: (item[1], item[0]))
            numbers = [item[1] for item in values]
            mean = sum(numbers, Decimal(0)) / Decimal(len(numbers))
            midpoint = len(numbers) // 2
            median = numbers[midpoint] if len(numbers) % 2 else (numbers[midpoint - 1] + numbers[midpoint]) / Decimal(2)
            rows.append({
                "sourceId": source_id,
                "costKind": kind,
                "metric": metric,
                "unit": unit,
                "sampleSize": len(values),
                "memberIds": sorted(item[0] for item in values),
                "statusCounts": status_counts,
                "mean": _quantized(mean),
                "median": _quantized(median),
                "conditions": copy.deepcopy(conditions),
            })
    rows = sorted(rows, key=lambda row: (row["sourceId"], row["costKind"], row["metric"]))
    return rows, maximum


def compile_cohorts(records: Any, *, record_limit: int = MAX_RECORDS) -> tuple[dict[str, Any], dict[str, Any]]:
    """Compile validated Task19a records into deterministic intermediate data."""
    validated = _validated_records(records, record_limit)
    binding = _binding(validated)
    groups: dict[bytes, tuple[dict[str, Any], list[dict[str, Any]]]] = {}
    for record in validated:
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
        condition_digest = hashlib.sha256(key).hexdigest()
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
    receipt = {
        "schemaVersion": RECEIPT_VERSION,
        "provenance": copy.deepcopy(ALGORITHM_PROVENANCE),
        "inputRecordCount": binding["recordCount"],
        "inputRecordIds": list(binding["recordIds"]),
        "inputProjectionSha256": binding["projectionSha256"],
        "outputSha256": hashlib.sha256(apartments.canonical_bytes(document)).hexdigest(),
        "publishableCohortCount": len(cohort_rows),
        "suppressed": suppressed,
    }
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
    floor = {
        "type": "object",
        "properties": {"value": decimal, "unit": {"const": "m2"}},
        "required": ["value", "unit"],
        "additionalProperties": False,
    }
    conditions = {
        "type": "object",
        "properties": {
            "referenceMonth": _string(7, pattern=r"^\d{4}-(?:0[1-9]|1[0-2])$"),
            "region": _string(256),
            "householdCount": {"type": "integer", "minimum": 0, "maximum": 1_000_000},
            "floorArea": floor,
            "heatingType": _string(256),
            "useApprovalDate": _string(10, pattern=r"^\d{4}-\d{2}-\d{2}$"),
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


def validate_compilation(document: Any, receipt: Any, records: Any, *, record_limit: int = MAX_RECORDS) -> tuple[dict[str, Any], dict[str, Any]]:
    """Recompute every cohort, statistic, count, ownership edge, and hash."""
    _validate_runtime_shape(document, receipt)
    expected_document, expected_receipt = compile_cohorts(records, record_limit=record_limit)
    if (apartments.canonical_bytes(document) != apartments.canonical_bytes(expected_document)
            or apartments.canonical_bytes(receipt) != apartments.canonical_bytes(expected_receipt)):
        raise CohortError("cohort compilation mismatch")
    return document, receipt


def build_cohort_files(records: Any, *, record_limit: int = MAX_RECORDS) -> list[dict[str, Any]]:
    document, receipt = compile_cohorts(records, record_limit=record_limit)
    validate_compilation(document, receipt, records, record_limit=record_limit)
    payloads = {
        "cohorts/apartment-cohorts.json": apartments.canonical_bytes(document),
        "compilation/apartment-cohorts-receipt.json": apartments.canonical_bytes(receipt),
        "schemas/apartment-comparable-cohorts-v1.schema.json": apartments.canonical_bytes(contract_schema()),
    }
    return [{"path": path, "bytes": payloads[path]} for path in sorted(payloads)]


def _read_input(path: Path) -> list[dict[str, Any]]:
    fd = None
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_size > MAX_INPUT_BYTES:
            raise CohortError("invalid input")
        body = os.read(fd, MAX_INPUT_BYTES + 1)
        if len(body) != info.st_size or body.startswith(b"\xef\xbb\xbf"):
            raise CohortError("invalid input")
        def pairs(items):
            result = {}
            for key, value in items:
                if key in result:
                    raise CohortError("invalid input")
                result[key] = value
            return result
        value = json.loads(body.decode("utf-8", "strict"), object_pairs_hook=pairs)
    except CohortError:
        raise
    except (OSError, UnicodeError, json.JSONDecodeError, RecursionError):
        raise CohortError("invalid input") from None
    finally:
        if fd is not None:
            os.close(fd)
    _exact(value, {"schemaVersion", "service", "datasetVersion", "shard", "records"}, "input shard")
    if value["schemaVersion"] != "shard-v1" or value["service"] != "apartments" or value["shard"] != "0000":
        raise CohortError("input contract version mismatch")
    if not isinstance(value["datasetVersion"], str) or not apartments.DATASET.fullmatch(value["datasetVersion"]):
        raise CohortError("invalid input dataset version")
    _preflight_records(value["records"], MAX_RECORDS)
    return value["records"]


def _write_files(parent: Path, files: list[dict[str, Any]]) -> None:
    if parent.exists():
        info = parent.lstat()
        if not stat.S_ISDIR(info.st_mode) or stat.S_IMODE(info.st_mode) != 0o700 or any(parent.iterdir()):
            raise CohortError("output collision")
    else:
        parent.mkdir(mode=0o700, parents=True)
        info = parent.lstat()
        if not stat.S_ISDIR(info.st_mode) or stat.S_IMODE(info.st_mode) != 0o700:
            raise CohortError("invalid output parent")
    stage = parent / f".stage-{uuid.uuid4().hex}"
    stage.mkdir(mode=0o700)
    moved: list[Path] = []
    try:
        for item in files:
            target = stage / item["path"]
            target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            with target.open("xb") as handle:
                os.chmod(handle.fileno(), 0o600)
                handle.write(item["bytes"])
                handle.flush()
                os.fsync(handle.fileno())
        for child in sorted(stage.iterdir(), key=lambda path: path.name):
            target = parent / child.name
            os.replace(child, target)
            moved.append(target)
        stage.rmdir()
    except Exception:
        for target in moved:
            shutil.rmtree(target, ignore_errors=True)
        shutil.rmtree(stage, ignore_errors=True)
        raise


class _Parser(argparse.ArgumentParser):
    def error(self, message):
        raise CohortError("invalid arguments")


def _parser() -> argparse.ArgumentParser:
    parser = _Parser(add_help=False, allow_abbrev=False, exit_on_error=False)
    parser.add_argument("--input", required=True, type=Path)
    parser.add_argument("--output-parent", required=True, type=Path)
    return parser


def main(argv=None) -> int:
    supplied = list(sys.argv[1:] if argv is None else argv)
    try:
        options = [item.split("=", 1)[0] for item in supplied if isinstance(item, str) and item.startswith("--")]
        if len(options) != len(set(options)):
            raise CohortError("invalid arguments")
        args = _parser().parse_args(supplied)
        records = _read_input(args.input)
        files = build_cohort_files(records)
        _write_files(args.output_parent, files)
        return 0
    except Exception:
        print("apartment-cohorts: compilation-failed", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
