#!/usr/bin/env python3
"""Build the fail-closed OpenDART/company identity ledger.

The accepted JSON shapes are deliberately normalized and are not OpenDART API
response envelopes. Names are only used to emit review candidates. A link
requires an exact current typed BIZ, CRN, or stock-code match; prior ledgers
provide invariants and tombstones, never current-link evidence.

Output is a new, non-authoritative review candidate created exclusively with
Linux O_TMPFILE/linkat. The successful link is the commit point. The parent is
not synced afterward because power-loss disappearance is safe; Task 9 performs
reviewed immutable publication. Existing paths are never changed or removed.
"""

from __future__ import annotations

import argparse
import ctypes
import errno
import hmac
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import sys
import unicodedata


MAX_BYTES = 16 * 1024 * 1024
MAX_RECORDS = 1_000_000
MAX_REVIEW_CANDIDATES = 10_000
MAX_JSON_DEPTH = 32
MAX_STRING = 4096
MAX_QUARANTINES = 10_000
MAX_QUARANTINE_EVIDENCE = 64
NORMALIZATION = "unicode_nfkc_remove_fixed_corporate_designators_and_ascii_space_v1"
BENEFIT_SOURCE_IDS = {
    "synthetic": "synthetic-benefit-identities-golden-v1",
    "production": "domestic-search-index-v1",
}
OPENDART_SOURCE_ID = "opendart-employees"
ID_PATTERNS = {
    "businessRegistrationNumber": re.compile(r"[0-9]{10}\Z"),
    "corporateRegistrationNumber": re.compile(r"[0-9]{13}\Z"),
    "stockCode": re.compile(r"[0-9]{6}\Z"),
}
CANONICAL = re.compile(r"KR-(?:BIZ-[0-9]{10}|CRN-[0-9]{13})\Z")
CORP_CODE = re.compile(r"[0-9]{8}\Z")
DATE = re.compile(r"[0-9]{8}\Z")
SHA256 = re.compile(r"[0-9a-f]{64}\Z")
DESIGNATORS = ("주식회사", "유한회사", "(주)", "㈜", "(유)")


class IdentityError(ValueError):
    """The ledger cannot be safely generated."""


def _pairs(pairs):
    value = {}
    for key, item in pairs:
        if key in value:
            raise IdentityError("duplicate JSON key")
        value[key] = item
    return value


def _check_json_depth(value):
    stack = [(value, 1)]
    while stack:
        item, depth = stack.pop()
        if isinstance(item, (dict, list)):
            if depth > MAX_JSON_DEPTH:
                raise IdentityError("JSON nesting limit exceeded")
            children = item.values() if isinstance(item, dict) else item
            stack.extend((child, depth + 1) for child in children)


def _decode_json(data: bytes, label: str):
    if len(data) > MAX_BYTES or data.startswith(b"\xef\xbb\xbf"):
        raise IdentityError(f"{label}: size limit or BOM violation")
    try:
        value = json.loads(data.decode("utf-8", "strict"), object_pairs_hook=_pairs)
    except IdentityError as error:
        raise IdentityError(f"{label}: {error}") from None
    except (UnicodeError, json.JSONDecodeError, RecursionError):
        raise IdentityError(f"{label}: invalid JSON") from None
    try:
        _check_json_depth(value)
    except IdentityError as error:
        raise IdentityError(f"{label}: {error}") from None
    return value


def load_json(path: Path, label: str):
    try:
        info = os.lstat(path)
        if not stat.S_ISREG(info.st_mode):
            raise IdentityError(f"{label}: input must be a regular file")
        if info.st_size > MAX_BYTES:
            raise IdentityError(f"{label}: size limit exceeded")
        data = path.read_bytes()
        return _decode_json(data, label), data
    except IdentityError:
        raise
    except OSError:
        raise IdentityError(f"{label}: invalid JSON") from None


def load_verified_previous(path: Path, expected_sha256: str):
    """Read bounded prior bytes once and authenticate before parsing them."""
    if not isinstance(expected_sha256, str) or SHA256.fullmatch(expected_sha256) is None:
        raise IdentityError("previous: malformed sha256 pin")
    descriptor = None
    try:
        descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
        info = os.fstat(descriptor)
        if not stat.S_ISREG(info.st_mode) or info.st_size > MAX_BYTES:
            raise IdentityError("previous: invalid JSON")
        chunks, remaining = [], MAX_BYTES + 1
        while remaining:
            chunk = os.read(descriptor, min(65536, remaining))
            if not chunk:
                break
            chunks.append(chunk)
            remaining -= len(chunk)
        data = b"".join(chunks)
        if len(data) > MAX_BYTES:
            raise IdentityError("previous: invalid JSON")
    except IdentityError:
        raise
    except OSError:
        raise IdentityError("previous: invalid JSON") from None
    finally:
        if descriptor is not None:
            try:
                os.close(descriptor)
            except OSError:
                pass
    actual = hashlib.sha256(data).hexdigest()
    if not hmac.compare_digest(actual, expected_sha256):
        raise IdentityError("previous: sha256 mismatch")
    return _decode_json(data, "previous"), data


def _object(value, keys, label):
    if not isinstance(value, dict) or set(value) != set(keys):
        raise IdentityError(f"{label}: expected exact object keys {sorted(keys)}")


def _string(value, label, pattern=None):
    if not isinstance(value, str) or not value or len(value) > MAX_STRING:
        raise IdentityError(f"{label}: invalid string")
    if value != value.strip() or any(unicodedata.category(char) in {"Cc", "Cf", "Cs", "Co", "Cn", "Zl", "Zp"} for char in value):
        raise IdentityError(f"{label}: whitespace/control characters forbidden")
    if pattern is not None and pattern.fullmatch(value) is None:
        raise IdentityError(f"{label}: malformed value")
    return value


def _array(value, label):
    if not isinstance(value, list) or len(value) > MAX_RECORDS:
        raise IdentityError(f"{label}: invalid or oversized array")
    return value


def _validate_source_receipt(value, label, fixture_kind=None, source_id=None):
    _object(value, ("fixtureKind", "sourceId", "mode"), label)
    _string(value["fixtureKind"], f"{label}.fixtureKind")
    if value["fixtureKind"] not in {"synthetic", "production"}:
        raise IdentityError(f"{label}: invalid fixtureKind")
    _string(value["sourceId"], f"{label}.sourceId")
    _string(value["mode"], f"{label}.mode")
    if value["mode"] not in {"synthetic", "production"}:
        raise IdentityError(f"{label}: invalid mode")
    if value["fixtureKind"] != value["mode"]:
        raise IdentityError(f"{label}: receipt mode mismatch")
    if fixture_kind is not None and (value["fixtureKind"] != fixture_kind or value["mode"] != fixture_kind):
        raise IdentityError(f"{label}: receipt mode mismatch")
    if source_id is not None and value["sourceId"] != source_id:
        raise IdentityError(f"{label}: receipt source mismatch")


def _validate_identifiers(value, label):
    if not isinstance(value, dict) or not set(value).issubset(ID_PATTERNS):
        raise IdentityError(f"{label}: invalid identifier object")
    for key, item in value.items():
        _string(item, f"{label}.{key}", ID_PATTERNS[key])
    return value


def _validate_canonical_typed_identifier(cid, identifiers):
    if cid.startswith("KR-BIZ-"):
        key, expected = "businessRegistrationNumber", cid[7:]
    else:
        key, expected = "corporateRegistrationNumber", cid[7:]
    if key in identifiers and identifiers[key] != expected:
        raise IdentityError("canonical typed identifier contradiction")


def _validate_envelope_provenance(value, label, source_ids):
    fixture_kind = _string(value["fixtureKind"], f"{label}.fixtureKind")
    mode = _string(value["mode"], f"{label}.mode")
    if fixture_kind not in {"synthetic", "production"} or mode != fixture_kind:
        raise IdentityError(f"{label}: envelope mode mismatch")
    source_id = _string(value["sourceId"], f"{label}.sourceId")
    expected = source_ids[mode] if isinstance(source_ids, dict) else source_ids
    if source_id != expected:
        raise IdentityError(f"{label}: unexpected sourceId")
    return mode


def _validate_benefit(value):
    _object(value, ("schemaVersion", "fixtureKind", "mode", "sourceId", "companies"), "benefit")
    _string(value["schemaVersion"], "benefit.schemaVersion")
    if value["schemaVersion"] != "benefit-company-identities-v1":
        raise IdentityError("benefit: invalid schema marker")
    _validate_envelope_provenance(value, "benefit", BENEFIT_SOURCE_IDS)
    seen = set()
    for index, company in enumerate(_array(value["companies"], "benefit.companies")):
        label = f"benefit.companies[{index}]"
        _object(company, ("canonicalCompanyId", "legalName", "aliases", "identifiers"), label)
        cid = _string(company["canonicalCompanyId"], f"{label}.canonicalCompanyId", CANONICAL)
        if cid in seen:
            raise IdentityError("benefit: duplicate canonicalCompanyId")
        seen.add(cid)
        _string(company["legalName"], f"{label}.legalName")
        aliases = _array(company["aliases"], f"{label}.aliases")
        for alias in aliases:
            _string(alias, f"{label}.aliases")
        if len(aliases) != len(set(aliases)):
            raise IdentityError(f"{label}: duplicate alias")
        identifiers = _validate_identifiers(company["identifiers"], f"{label}.identifiers")
        _validate_canonical_typed_identifier(cid, identifiers)
    return value


def _valid_calendar_date(text):
    if DATE.fullmatch(text) is None:
        return False
    year, month, day = int(text[:4]), int(text[4:6]), int(text[6:])
    if year < 1900 or not 1 <= month <= 12:
        return False
    days = [31, 29 if year % 4 == 0 and (year % 100 != 0 or year % 400 == 0) else 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
    return 1 <= day <= days[month - 1]


def _validate_opendart(value):
    _object(value, ("schemaVersion", "fixtureKind", "mode", "sourceId", "companies"), "opendart")
    _string(value["schemaVersion"], "opendart.schemaVersion")
    if value["schemaVersion"] != "opendart-company-identities-v1":
        raise IdentityError("opendart: invalid schema marker")
    _validate_envelope_provenance(value, "opendart", OPENDART_SOURCE_ID)
    source_id = value["sourceId"]
    seen = set()
    required = {"corpCode", "corpName", "modifyDate", "sourceReceipt"}
    optional = set(ID_PATTERNS)
    for index, company in enumerate(_array(value["companies"], "opendart.companies")):
        label = f"opendart.companies[{index}]"
        if not isinstance(company, dict) or not required.issubset(company) or not set(company).issubset(required | optional):
            raise IdentityError(f"{label}: invalid object keys")
        code = _string(company["corpCode"], f"{label}.corpCode", CORP_CODE)
        if code in seen:
            raise IdentityError("opendart: duplicate corpCode")
        seen.add(code)
        _string(company["corpName"], f"{label}.corpName")
        date = _string(company["modifyDate"], f"{label}.modifyDate", DATE)
        if not _valid_calendar_date(date):
            raise IdentityError(f"{label}.modifyDate: invalid date")
        _validate_source_receipt(company["sourceReceipt"], f"{label}.sourceReceipt", value["fixtureKind"], source_id)
        _validate_identifiers({key: company[key] for key in optional if key in company}, label)
    return value


def _validate_prior(value):
    base_keys = {"schemaVersion", "generatedFrom", "linked", "reviewCandidates", "quarantined", "unmatched"}
    if not isinstance(value, dict) or set(value) not in {frozenset(base_keys), frozenset(base_keys | {"fixtureKind"})}:
        raise IdentityError("previous: expected exact ledger object keys")
    if "fixtureKind" in value:
        fixture_kind = _string(value["fixtureKind"], "previous.fixtureKind")
        if fixture_kind != "synthetic":
            raise IdentityError("previous: fixtureKind must be synthetic")
    if _string(value["schemaVersion"], "previous.schemaVersion") != "company-identity-ledger-v1":
        raise IdentityError("previous: invalid schemaVersion")
    generated = value["generatedFrom"]
    if not isinstance(generated, dict) or "status" not in generated:
        raise IdentityError("previous.generatedFrom: invalid object")
    status = _string(generated["status"], "previous.generatedFrom.status")
    compilation_mode = None
    if status == "not_acquired":
        _object(generated, ("status", "benefit", "opendart"), "previous.generatedFrom")
        if generated["benefit"] is not None or generated["opendart"] is not None:
            raise IdentityError("previous.generatedFrom: not_acquired requires null sources")
        if any(value[key] != [] for key in ("linked", "reviewCandidates", "quarantined", "unmatched")):
            raise IdentityError("previous.generatedFrom: not_acquired requires empty ledger state")
    elif status == "generated":
        _object(generated, ("status", "compilationMode", "previousLedger", "benefit", "opendart"), "previous.generatedFrom")
        _object(generated["previousLedger"], ("sha256",), "previous.generatedFrom.previousLedger")
        _string(generated["previousLedger"]["sha256"], "previous.generatedFrom.previousLedger.sha256", SHA256)
        compilation_mode = _string(generated["compilationMode"], "previous.generatedFrom.compilationMode")
        if compilation_mode not in {"synthetic", "production"}:
            raise IdentityError("previous.generatedFrom: invalid compilationMode")
        if "fixtureKind" in value and value["fixtureKind"] != compilation_mode:
            raise IdentityError("previous: fixture mode mismatch")
        for source in ("benefit", "opendart"):
            item = generated[source]
            label = f"previous.generatedFrom.{source}"
            _object(item, ("sourceId", "fixtureKind", "mode", "sha256", "count"), label)
            expected_sources = BENEFIT_SOURCE_IDS if source == "benefit" else OPENDART_SOURCE_ID
            item_mode = _validate_envelope_provenance(item, label, expected_sources)
            if item_mode != compilation_mode:
                raise IdentityError("previous.generatedFrom: source mode mismatch")
            _string(item["sha256"], f"previous.generatedFrom.{source}.sha256", SHA256)
            if type(item["count"]) is not int or not 0 <= item["count"] <= MAX_RECORDS:
                raise IdentityError(f"previous.generatedFrom.{source}.count: invalid count")
    else:
        raise IdentityError("previous.generatedFrom: invalid status")
    for key in ("linked", "reviewCandidates", "quarantined", "unmatched"):
        _array(value[key], f"previous.{key}")
    if len(value["reviewCandidates"]) > MAX_REVIEW_CANDIDATES:
        raise IdentityError("review candidate limit exceeded")
    seen_cids, seen_codes = set(), set()
    for index, item in enumerate(value["linked"]):
        label = f"previous.linked[{index}]"
        _object(item, ("canonicalCompanyId", "legalName", "aliases", "identifiers", "corpCode", "corpName", "modifyDate", "sourceReceipt"), label)
        cid = _string(item["canonicalCompanyId"], f"{label}.canonicalCompanyId", CANONICAL)
        code = _string(item["corpCode"], f"{label}.corpCode", CORP_CODE)
        if cid in seen_cids or code in seen_codes:
            raise IdentityError("previous: duplicate linked identity")
        seen_cids.add(cid); seen_codes.add(code)
        _string(item["legalName"], f"{label}.legalName")
        aliases = _array(item["aliases"], f"{label}.aliases")
        for alias in aliases:
            _string(alias, f"{label}.aliases")
        if len(aliases) != len(set(aliases)):
            raise IdentityError(f"{label}: duplicate alias")
        identifiers = _validate_identifiers(item["identifiers"], f"{label}.identifiers")
        _validate_canonical_typed_identifier(cid, identifiers)
        _string(item["corpName"], f"{label}.corpName")
        if not _valid_calendar_date(_string(item["modifyDate"], f"{label}.modifyDate", DATE)):
            raise IdentityError(f"{label}: invalid modifyDate")
        _validate_source_receipt(item["sourceReceipt"], f"{label}.sourceReceipt", fixture_kind=compilation_mode, source_id=OPENDART_SOURCE_ID)
    seen_reviews = set()
    for index, item in enumerate(value["reviewCandidates"]):
        label = f"previous.reviewCandidates[{index}]"
        _object(item, ("canonicalCompanyId", "corpCode", "legalName", "corpName", "normalizedName", "nameNormalizationMethod", "status"), label)
        cid = _string(item["canonicalCompanyId"], f"{label}.canonicalCompanyId", CANONICAL)
        code = _string(item["corpCode"], f"{label}.corpCode", CORP_CODE)
        if (cid, code) in seen_reviews:
            raise IdentityError("previous: duplicate review candidate")
        seen_reviews.add((cid, code))
        for key in ("legalName", "corpName", "normalizedName"):
            _string(item[key], f"{label}.{key}")
        method = _string(item["nameNormalizationMethod"], f"{label}.nameNormalizationMethod")
        review_status = _string(item["status"], f"{label}.status")
        if method != NORMALIZATION or review_status != "review_required":
            raise IdentityError(f"{label}: invalid review state")
    for index, item in enumerate(value["quarantined"]):
        label = f"previous.quarantined[{index}]"
        _object(item, ("canonicalCompanyIds", "corpCodes", "reason", "evidence"), label)
        cids = _array(item["canonicalCompanyIds"], f"{label}.canonicalCompanyIds")
        codes = _array(item["corpCodes"], f"{label}.corpCodes")
        evidence = _array(item["evidence"], f"{label}.evidence")
        if not cids and not codes:
            raise IdentityError(f"{label}: quarantine must identify an identity")
        for cid in cids: _string(cid, f"{label}.canonicalCompanyIds", CANONICAL)
        for code in codes: _string(code, f"{label}.corpCodes", CORP_CODE)
        _string(item["reason"], f"{label}.reason")
        for evidence_item in evidence: _string(evidence_item, f"{label}.evidence")
        if len(cids) != len(set(cids)) or len(codes) != len(set(codes)) or len(evidence) != len(set(evidence)):
            raise IdentityError(f"{label}: duplicate quarantine evidence")
        if len(evidence) > MAX_QUARANTINE_EVIDENCE:
            raise IdentityError(f"{label}: quarantine evidence limit exceeded")
    if len(value["quarantined"]) > MAX_QUARANTINES:
        raise IdentityError("quarantine limit exceeded")
    for index, item in enumerate(value["unmatched"]):
        label = f"previous.unmatched[{index}]"
        if not isinstance(item, dict):
            raise IdentityError(f"{label}: invalid unmatched identity")
        kind = _string(item.get("kind"), f"{label}.kind")
        if kind not in {"benefit", "opendart"}:
            raise IdentityError(f"{label}: invalid unmatched identity")
        if item["kind"] == "benefit":
            _object(item, ("kind", "canonicalCompanyId"), label)
            _string(item["canonicalCompanyId"], f"{label}.canonicalCompanyId", CANONICAL)
        else:
            _object(item, ("kind", "corpCode"), label)
            _string(item["corpCode"], f"{label}.corpCode", CORP_CODE)
    return value


def _strong(company, benefit=False):
    result = dict(company.get("identifiers", {})) if benefit else {key: company[key] for key in ID_PATTERNS if key in company}
    if benefit:
        cid = company["canonicalCompanyId"]
        if cid.startswith("KR-BIZ-"):
            result.setdefault("businessRegistrationNumber", cid[7:])
        elif cid.startswith("KR-CRN-"):
            result.setdefault("corporateRegistrationNumber", cid[7:])
    return result


def _normalize_name(name):
    value = unicodedata.normalize("NFKC", name)
    for designator in DESIGNATORS:
        value = value.replace(designator, "")
    value = value.replace(" ", "")
    return value or None


def _utf16_key(value):
    """Match ECMAScript string ordering by UTF-16 code units."""
    return value.encode("utf-16-be")


def _sorted_unique_strings(values):
    return sorted(set(values), key=_utf16_key)


def _ordered_union(*sequences):
    return _sorted_unique_strings(value for sequence in sequences for value in sequence)


def _quarantine(cids, codes, reason, evidence):
    bounded = _sorted_unique_strings(evidence)
    if len(bounded) > MAX_QUARANTINE_EVIDENCE:
        raise IdentityError("quarantine evidence limit exceeded")
    return {
        "canonicalCompanyIds": _sorted_unique_strings(cids),
        "corpCodes": _sorted_unique_strings(codes),
        "reason": reason,
        "evidence": bounded,
    }


def _canonical_record_key(value):
    """Provide a total canonical JSON byte ordering over a validated record."""
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")


def canonical_source_bytes(value):
    """Canonicalize semantic source sets before provenance hashing.

    Output schemas use fixed ASCII keys, for which Python's key ordering is the
    same as ECMAScript UTF-16 ordering. String sets use explicit UTF-16 keys.
    """
    normalized = dict(value)
    companies = []
    for item in value["companies"]:
        company = dict(item)
        if value["schemaVersion"] == "benefit-company-identities-v1":
            company["aliases"] = _sorted_unique_strings(item["aliases"])
            company["identifiers"] = dict(item["identifiers"])
        else:
            company["sourceReceipt"] = dict(item["sourceReceipt"])
        companies.append(company)
    normalized["companies"] = sorted(companies, key=_canonical_record_key)
    return (json.dumps(normalized, ensure_ascii=False, sort_keys=True, indent=2, separators=(",", ": ")) + "\n").encode("utf-8")


def serialize_ledger(value):
    """Return the one canonical candidate byte representation."""
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, indent=2, separators=(",", ": ")) + "\n").encode("utf-8")


def build_ledger(benefit_value, opendart_value, previous_value, benefit_bytes, opendart_bytes, previous_ledger_sha256, accept_production=False):
    if not isinstance(previous_ledger_sha256, str) or SHA256.fullmatch(previous_ledger_sha256) is None:
        raise IdentityError("previous: malformed sha256 pin")
    benefit_value = _validate_benefit(benefit_value)
    opendart_value = _validate_opendart(opendart_value)
    compilation_mode = benefit_value["mode"]
    if opendart_value["mode"] != compilation_mode:
        raise IdentityError("input mode mismatch")
    if compilation_mode == "production" and not accept_production:
        raise IdentityError("production input requires explicit acceptance")
    previous_value = _validate_prior(previous_value)
    previous_generated = previous_value["generatedFrom"]
    if previous_generated["status"] == "generated" and previous_generated["compilationMode"] != compilation_mode:
        raise IdentityError("previous compilation mode mismatch")
    benefits = {item["canonicalCompanyId"]: item for item in benefit_value["companies"]}
    darts = {item["corpCode"]: item for item in opendart_value["companies"]}
    prior_by_cid = {item["canonicalCompanyId"]: item for item in previous_value["linked"]}

    parent = {}
    def find(node):
        root = node
        while parent[root] != root:
            root = parent[root]
        while node != root:
            node, parent[node] = parent[node], root
        return root
    def connect(left, right):
        parent.setdefault(left, left); parent.setdefault(right, right)
        left, right = find(left), find(right)
        if left != right:
            if right < left:
                left, right = right, left
            parent[right] = left
    def add_identity(node, identifiers):
        parent.setdefault(node, node)
        for kind, identifier in identifiers.items():
            connect(node, ("I", kind, identifier))

    for cid, item in benefits.items():
        add_identity(("B", cid), _strong(item, True))
    for code, item in darts.items():
        add_identity(("D", code), _strong(item))

    tombstones = set()
    retained_quarantine_cids = set()
    retained_quarantine_codes = set()
    for item in previous_value["quarantined"]:
        retained_quarantine_cids.update(item["canonicalCompanyIds"])
        retained_quarantine_codes.update(item["corpCodes"])
        tombstones.update(("B", cid) for cid in item["canonicalCompanyIds"])
        tombstones.update(("D", code) for code in item["corpCodes"])
        for evidence in item["evidence"]:
            for kind, pattern in ID_PATTERNS.items():
                prefix = f"{kind}:"
                if evidence.startswith(prefix):
                    for identifier in evidence[len(prefix):].split("!="):
                        if pattern.fullmatch(identifier):
                            tombstones.add(("I", kind, identifier))
    for prior in previous_value["linked"]:
        if prior["canonicalCompanyId"] in retained_quarantine_cids or prior["corpCode"] in retained_quarantine_codes:
            tombstones.update(("I", kind, identifier) for kind, identifier in _strong(prior, True).items())
    for node in tombstones:
        parent.setdefault(node, node)

    grouped = {}
    for node in parent:
        grouped.setdefault(find(node), set()).add(node)
    components = list(grouped.values())
    component_by_node = {node: component for component in components for node in component}

    conflict_groups, bad_cids, bad_codes, bad_roots = [], set(), set(), set()
    prior_pairs = {(item["canonicalCompanyId"], item["corpCode"]) for item in previous_value["linked"]}
    prior_code_by_cid = {cid: code for cid, code in prior_pairs}
    prior_cid_by_code = {code: cid for cid, code in prior_pairs}
    current_benefit_ids, current_dart_ids = set(benefits), set(darts)
    component_codes_by_cid = {}
    for component in components:
        cids = {node[1] for node in component if node[0] == "B"}
        codes = {node[1] for node in component if node[0] == "D"}
        current_cids, current_codes = cids & current_benefit_ids, codes & current_dart_ids
        current_code_list = sorted(current_codes)
        for cid in current_cids:
            component_codes_by_cid[cid] = current_code_list
        disagreements = []
        if len(current_cids) == len(current_codes) == 1:
            cid, code = next(iter(current_cids)), next(iter(current_codes))
            bstrong, dstrong = _strong(benefits[cid], True), _strong(darts[code])
            disagreements = [f"{kind}:{bstrong[kind]}!={dstrong[kind]}" for kind in sorted(set(bstrong) & set(dstrong)) if bstrong[kind] != dstrong[kind]]
        ambiguous = len(current_cids) > 1 or len(current_codes) > 1 or bool(disagreements)
        is_tombstoned = bool(component & tombstones)
        if ambiguous or is_tombstoned:
            bad_cids.update(cids); bad_codes.update(codes)
            bad_roots.add(find(next(iter(component))))
        if ambiguous:
            evidence = [f"{node[1]}:{node[2]}" for node in component if node[0] == "I"] + disagreements
            moved_prior = any(cid in prior_code_by_cid and prior_code_by_cid[cid] not in current_codes for cid in current_cids)
            moved_prior = moved_prior or any(code in prior_cid_by_code and prior_cid_by_code[code] not in current_cids for code in current_codes)
            if any(prior_code_by_cid.get(cid) in codes for cid in cids) or moved_prior:
                reason = "previous_binding_conflict"
            elif len(cids) > 1 and len(codes) <= 1:
                reason = "cross_pointing_strong_identifiers"
            elif len(codes) > 1 and len(cids) <= 1:
                reason = "multiple_corp_codes_for_company"
            elif disagreements:
                reason = "conflicting_shared_strong_identifiers"
            else:
                reason = "ambiguous_identity_component"
            conflict_groups.append(_quarantine(cids, codes, reason, evidence))
        elif is_tombstoned and ((current_cids - retained_quarantine_cids) or (current_codes - retained_quarantine_codes)):
            evidence = [f"{node[1]}:{node[2]}" for node in component if node[0] == "I"]
            conflict_groups.append(_quarantine(cids, codes, "retained_quarantine_component", evidence))

    for cid, prior in prior_by_cid.items():
        code = prior["corpCode"]
        component = component_by_node.get(("B", cid), set())
        prior_ids = _strong(prior, True)
        benefit_current = _strong(benefits[cid], True) if cid in benefits else None
        dart_current = _strong(darts[code]) if code in darts else None
        preserved = benefit_current is not None and dart_current is not None and all(benefit_current.get(kind) == value and dart_current.get(kind) == value for kind, value in prior_ids.items())
        reproduced = preserved and ("D", code) in component
        if not reproduced:
            implicated_cids, implicated_codes = {cid}, {code}
            for node in [("B", cid), ("D", code), *(("I", kind, identifier) for kind, identifier in prior_ids.items())]:
                if node not in parent:
                    continue
                root = find(node)
                if root in bad_roots:
                    continue
                for member in grouped[root]:
                    if member[0] == "B" and member[1] in benefits:
                        implicated_cids.add(member[1])
                    elif member[0] == "D" and member[1] in darts:
                        implicated_codes.add(member[1])
                bad_roots.add(root)
            if all(item in bad_cids for item in implicated_cids) and all(item in bad_codes for item in implicated_codes):
                continue
            reused = implicated_cids != {cid} or implicated_codes != {code}
            moved = cid in benefits and bool(component_codes_by_cid.get(cid))
            reason = "previous_binding_conflict" if reused or moved or (cid in benefits and code in darts) else "previous_binding_missing"
            prior_evidence = [f"{kind}:{identifier}" for kind, identifier in prior_ids.items()]
            prior_evidence.append("prior_link_not_reproduced_by_current_strong_identifiers")
            conflict_groups.append(_quarantine(implicated_cids, implicated_codes, reason, prior_evidence))
            bad_cids.update(implicated_cids); bad_codes.update(implicated_codes)

    edges = {}
    for cid in benefits:
        codes = component_codes_by_cid.get(cid, [])
        if len(codes) == 1 and cid not in bad_cids and codes[0] not in bad_codes:
            edges[cid] = codes

    edge_by_code = {code: cid for cid, codes in edges.items() for code in codes}
    suppressed_reviews = set()
    for item in previous_value["reviewCandidates"]:
        cid, code = item["canonicalCompanyId"], item["corpCode"]
        pair = (cid, code)
        if code in edges.get(cid, ()):
            suppressed_reviews.add(pair)
        elif edges.get(cid) or code in edge_by_code:
            implicated_cids, implicated_codes = {cid}, {code}
            implicated_codes.update(edges.get(cid, ()))
            if code in edge_by_code:
                implicated_cids.add(edge_by_code[code])
            conflict_groups.append(_quarantine(implicated_cids, implicated_codes, "previous_review_resolution_conflict", ["prior_candidate_resolved_to_different_strong_pair"]))
            bad_cids.update(implicated_cids); bad_codes.update(implicated_codes)
            suppressed_reviews.add(pair)
        elif cid in bad_cids or code in bad_codes:
            suppressed_reviews.add(pair)

    linked = []
    for cid in sorted(edges):
        code = edges[cid][0]
        if cid in bad_cids or code in bad_codes:
            continue
        bitem, ditem, prior = benefits[cid], darts[code], prior_by_cid.get(cid)
        aliases = _ordered_union(prior["aliases"] if prior else [], [bitem["legalName"]], bitem["aliases"], [ditem["corpName"]])
        identifiers = {}
        for kind in ID_PATTERNS:
            values = []
            if prior and kind in prior["identifiers"]: values.append(prior["identifiers"][kind])
            if kind in _strong(bitem, True): values.append(_strong(bitem, True)[kind])
            if kind in _strong(ditem): values.append(_strong(ditem)[kind])
            if len(set(values)) > 1:
                raise IdentityError("internal identifier conflict")
            if values: identifiers[kind] = values[0]
        linked.append({"canonicalCompanyId": cid, "legalName": bitem["legalName"], "aliases": aliases, "identifiers": identifiers, "corpCode": code, "corpName": ditem["corpName"], "modifyDate": ditem["modifyDate"], "sourceReceipt": ditem["sourceReceipt"]})

    review = [item for item in previous_value["reviewCandidates"] if (item["canonicalCompanyId"], item["corpCode"]) not in suppressed_reviews and item["canonicalCompanyId"] not in bad_cids and item["corpCode"] not in bad_codes]
    review_keys = {(item["canonicalCompanyId"], item["corpCode"]) for item in review}
    linked_cids = {item["canonicalCompanyId"] for item in linked}
    linked_codes = {item["corpCode"] for item in linked}
    normalized_benefits, normalized_darts = {}, {}
    for cid, item in benefits.items():
        if cid not in linked_cids and cid not in bad_cids:
            for name in [item["legalName"], *item["aliases"]]:
                normalized = _normalize_name(name)
                if normalized is not None:
                    normalized_benefits.setdefault(normalized, set()).add(cid)
    for code, item in darts.items():
        if code not in linked_codes and code not in bad_codes:
            normalized = _normalize_name(item["corpName"])
            if normalized is not None:
                normalized_darts.setdefault(normalized, set()).add(code)

    candidate_groups, candidate_count = [], len(review)
    retained_by_name = {}
    for item in review:
        normalized = item["normalizedName"]
        if item["canonicalCompanyId"] in normalized_benefits.get(normalized, ()) and item["corpCode"] in normalized_darts.get(normalized, ()):
            retained_by_name[normalized] = retained_by_name.get(normalized, 0) + 1
    for normalized in sorted(normalized_benefits.keys() & normalized_darts.keys()):
        cids, codes = normalized_benefits[normalized], normalized_darts[normalized]
        candidate_count += len(cids) * len(codes) - retained_by_name.get(normalized, 0)
        if candidate_count > MAX_REVIEW_CANDIDATES:
            raise IdentityError("review candidate limit exceeded")
        candidate_groups.append((normalized, sorted(cids), sorted(codes)))
    for normalized, cids, codes in candidate_groups:
        for cid in cids:
            for code in codes:
                if (cid, code) not in review_keys:
                    bitem, ditem = benefits[cid], darts[code]
                    review.append({"canonicalCompanyId": cid, "corpCode": code, "legalName": bitem["legalName"], "corpName": ditem["corpName"], "normalizedName": normalized, "nameNormalizationMethod": NORMALIZATION, "status": "review_required"})

    quarantined = [
        _quarantine(item["canonicalCompanyIds"], item["corpCodes"], item["reason"], item["evidence"])
        for item in previous_value["quarantined"]
    ]
    seen_q = {_canonical_record_key(item) for item in quarantined}
    for item in conflict_groups:
        marker = _canonical_record_key(item)
        if marker not in seen_q:
            quarantined.append(item); seen_q.add(marker)
            if len(quarantined) > MAX_QUARANTINES:
                raise IdentityError("quarantine limit exceeded")
    quarantined.sort(key=_canonical_record_key)
    candidate_cids = {item["canonicalCompanyId"] for item in review}
    candidate_codes = {item["corpCode"] for item in review}
    unmatched = [{"kind": "benefit", "canonicalCompanyId": cid} for cid in sorted(set(benefits) - linked_cids - bad_cids - candidate_cids)]
    unmatched.extend({"kind": "opendart", "corpCode": code} for code in sorted(set(darts) - linked_codes - bad_codes - candidate_codes))
    generated = {
        "status": "generated",
        "compilationMode": compilation_mode,
        "previousLedger": {"sha256": previous_ledger_sha256},
        "benefit": {
            "sourceId": benefit_value["sourceId"],
            "fixtureKind": benefit_value["fixtureKind"],
            "mode": benefit_value["mode"],
            "sha256": hashlib.sha256(canonical_source_bytes(benefit_value)).hexdigest(),
            "count": len(benefits),
        },
        "opendart": {
            "sourceId": opendart_value["sourceId"],
            "fixtureKind": opendart_value["fixtureKind"],
            "mode": opendart_value["mode"],
            "sha256": hashlib.sha256(canonical_source_bytes(opendart_value)).hexdigest(),
            "count": len(darts),
        },
    }
    return {
        "schemaVersion": "company-identity-ledger-v1",
        "generatedFrom": generated,
        "linked": sorted(linked, key=_canonical_record_key),
        "reviewCandidates": sorted(review, key=_canonical_record_key),
        "quarantined": quarantined,
        "unmatched": sorted(unmatched, key=_canonical_record_key),
    }


def _open_output_parent(path):
    """Pin and validate every existing root-to-parent directory component."""
    absolute = Path(os.path.abspath(path))
    if absolute.name in {"", ".", ".."}:
        raise IdentityError("output basename must be a direct child")
    descriptor = None
    try:
        descriptor = os.open(absolute.anchor, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC)
        for part in absolute.parent.parts[1:]:
            child = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=descriptor)
            try:
                info = os.fstat(child)
                if not stat.S_ISDIR(info.st_mode):
                    raise OSError(errno.ENOTDIR, "not a directory")
            except BaseException:
                try:
                    os.close(child)
                except OSError:
                    pass
                raise
            old, descriptor = descriptor, child
            try:
                os.close(old)
            except OSError:
                pass
        return absolute, descriptor
    except OSError:
        if descriptor is not None:
            try:
                os.close(descriptor)
            except OSError:
                pass
        raise IdentityError("output ancestor must be a real directory") from None


def _validate_output_ancestors(path):
    absolute, descriptor = _open_output_parent(path)
    try:
        os.close(descriptor)
    except OSError:
        pass
    return absolute


def _link_tmpfile(fd, directory_fd, basename):
    """Exclusively link an anonymous inode; EEXIST is the no-clobber gate."""
    libc = ctypes.CDLL(None, use_errno=True)
    linkat = libc.linkat
    linkat.argtypes = (ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_int)
    linkat.restype = ctypes.c_int
    if linkat(fd, b"", directory_fd, os.fsencode(basename), 0x1000) != 0:  # AT_EMPTY_PATH
        number = ctypes.get_errno()
        raise OSError(number, os.strerror(number))


def _write_candidate(path: Path, payload: bytes):
    """Create one immutable candidate; linkat is the commit point.

    The parent is intentionally not synced after linking: this is a review
    candidate, not publication authority, so power-loss disappearance is safe.
    There is no pathname residue because staging uses Linux O_TMPFILE.
    """
    if len(payload) > MAX_BYTES:
        raise IdentityError("output size limit exceeded")
    directory_fd = file_fd = None
    linked = False
    try:
        absolute, directory_fd = _open_output_parent(path)
        flags = os.O_RDWR | os.O_CLOEXEC | getattr(os, "O_TMPFILE", 0)
        if not getattr(os, "O_TMPFILE", 0):
            raise OSError(errno.EOPNOTSUPP, "O_TMPFILE unavailable")
        file_fd = os.open(".", flags, 0o600, dir_fd=directory_fd)
        view = memoryview(payload)
        while view:
            written = os.write(file_fd, view)
            if written <= 0:
                raise OSError(errno.EIO, "short write")
            view = view[written:]
        os.fdatasync(file_fd)
        os.fchmod(file_fd, 0o644)
        _link_tmpfile(file_fd, directory_fd, absolute.name)
        linked = True
    except OSError as error:
        if error.errno == errno.EEXIST:
            raise IdentityError("candidate output exists") from None
        raise IdentityError("candidate output failed") from None
    finally:
        for descriptor in (file_fd, directory_fd):
            if descriptor is not None:
                try:
                    os.close(descriptor)
                except OSError:
                    pass
    if not linked:
        raise IdentityError("candidate output failed")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--benefit-companies", type=Path, required=True)
    parser.add_argument("--opendart-companies", type=Path, required=True)
    parser.add_argument("--previous-ledger", type=Path, required=True)
    parser.add_argument("--previous-ledger-sha256")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--accept-production-input", action="store_true", help="explicitly accept matching validated production benefit and OpenDART envelopes")
    args = parser.parse_args(argv)
    try:
        paths = [args.benefit_companies, args.opendart_companies, args.previous_ledger]
        for path in paths:
            os.lstat(path)
        prior_value, _ = load_verified_previous(args.previous_ledger, args.previous_ledger_sha256)
        benefit_value, benefit_bytes = load_json(args.benefit_companies, "benefit")
        dart_value, dart_bytes = load_json(args.opendart_companies, "opendart")
        ledger = build_ledger(
            benefit_value, dart_value, prior_value, benefit_bytes, dart_bytes,
            args.previous_ledger_sha256, args.accept_production_input,
        )
        payload = serialize_ledger(ledger)
        _write_candidate(args.output, payload)
        return 0
    except (OSError, RecursionError, UnicodeError, IdentityError):
        print("company-identity: compilation-failed", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
