#!/usr/bin/env python3
"""Build the fail-closed OpenDART/company identity ledger.

The accepted JSON shapes are deliberately normalized and are not OpenDART API
response envelopes.  Names are only used to emit review candidates.  A link
requires an exact, typed BIZ, CRN, or stock-code match.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import sys
import tempfile
import unicodedata


MAX_BYTES = 16 * 1024 * 1024
MAX_RECORDS = 1_000_000
MAX_REVIEW_CANDIDATES = 10_000
MAX_JSON_DEPTH = 32
MAX_STRING = 4096
NORMALIZATION = "unicode_nfkc_remove_fixed_corporate_designators_and_ascii_space_v1"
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


def load_json(path: Path, label: str):
    try:
        info = os.lstat(path)
        if not stat.S_ISREG(info.st_mode):
            raise IdentityError(f"{label}: input must be a regular file")
        if info.st_size > MAX_BYTES:
            raise IdentityError(f"{label}: size limit exceeded")
        data = path.read_bytes()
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
        return value, data
    except IdentityError:
        raise
    except OSError:
        raise IdentityError(f"{label}: invalid JSON") from None


def _object(value, keys, label):
    if not isinstance(value, dict) or set(value) != set(keys):
        raise IdentityError(f"{label}: expected exact object keys {sorted(keys)}")


def _string(value, label, pattern=None):
    if not isinstance(value, str) or not value or len(value) > MAX_STRING:
        raise IdentityError(f"{label}: invalid string")
    if value != value.strip() or any(unicodedata.category(char) in {"Cc", "Cf", "Cs", "Co", "Cn"} for char in value):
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
    if value["fixtureKind"] not in {"synthetic", "production"}:
        raise IdentityError(f"{label}: invalid fixtureKind")
    _string(value["sourceId"], f"{label}.sourceId")
    if value["mode"] not in {"synthetic", "production"}:
        raise IdentityError(f"{label}: invalid mode")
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


def _validate_benefit(value):
    _object(value, ("schemaVersion", "fixtureKind", "sourceId", "companies"), "benefit")
    if value["schemaVersion"] != "benefit-company-identities-v1" or value["fixtureKind"] not in {"synthetic", "production"}:
        raise IdentityError("benefit: invalid schema marker")
    _string(value["sourceId"], "benefit.sourceId")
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
        if len(aliases) != len(set(aliases)):
            raise IdentityError(f"{label}: duplicate alias")
        for alias in aliases:
            _string(alias, f"{label}.aliases")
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


def _validate_opendart(value, accept_production=False):
    _object(value, ("schemaVersion", "fixtureKind", "sourceId", "companies"), "opendart")
    if value["schemaVersion"] != "opendart-company-identities-v1" or value["fixtureKind"] not in {"synthetic", "production"}:
        raise IdentityError("opendart: invalid schema marker")
    if value["fixtureKind"] == "production" and not accept_production:
        raise IdentityError("opendart: production input requires explicit acceptance")
    source_id = _string(value["sourceId"], "opendart.sourceId")
    if source_id != "opendart-employees":
        raise IdentityError("opendart: unexpected sourceId")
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
    if "fixtureKind" in value and value["fixtureKind"] != "synthetic":
        raise IdentityError("previous: fixtureKind must be synthetic")
    if value["schemaVersion"] != "company-identity-ledger-v1":
        raise IdentityError("previous: invalid schemaVersion")
    generated = value["generatedFrom"]
    _object(generated, ("status", "benefit", "opendart"), "previous.generatedFrom")
    if generated["status"] == "not_acquired":
        if generated["benefit"] is not None or generated["opendart"] is not None:
            raise IdentityError("previous.generatedFrom: not_acquired requires null sources")
    elif generated["status"] == "generated":
        for source in ("benefit", "opendart"):
            item = generated[source]
            _object(item, ("sourceId", "sha256", "count"), f"previous.generatedFrom.{source}")
            _string(item["sourceId"], f"previous.generatedFrom.{source}.sourceId")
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
        if len(aliases) != len(set(aliases)):
            raise IdentityError(f"{label}: duplicate alias")
        for alias in aliases:
            _string(alias, f"{label}.aliases")
        identifiers = _validate_identifiers(item["identifiers"], f"{label}.identifiers")
        _validate_canonical_typed_identifier(cid, identifiers)
        _string(item["corpName"], f"{label}.corpName")
        if not _valid_calendar_date(_string(item["modifyDate"], f"{label}.modifyDate", DATE)):
            raise IdentityError(f"{label}: invalid modifyDate")
        _validate_source_receipt(item["sourceReceipt"], f"{label}.sourceReceipt")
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
        if item["nameNormalizationMethod"] != NORMALIZATION or item["status"] != "review_required":
            raise IdentityError(f"{label}: invalid review state")
    for index, item in enumerate(value["quarantined"]):
        label = f"previous.quarantined[{index}]"
        _object(item, ("canonicalCompanyIds", "corpCodes", "reason", "evidence"), label)
        cids = _array(item["canonicalCompanyIds"], f"{label}.canonicalCompanyIds")
        codes = _array(item["corpCodes"], f"{label}.corpCodes")
        evidence = _array(item["evidence"], f"{label}.evidence")
        if not cids and not codes:
            raise IdentityError(f"{label}: quarantine must identify an identity")
        if len(cids) != len(set(cids)) or len(codes) != len(set(codes)) or len(evidence) != len(set(evidence)):
            raise IdentityError(f"{label}: duplicate quarantine evidence")
        for cid in cids: _string(cid, f"{label}.canonicalCompanyIds", CANONICAL)
        for code in codes: _string(code, f"{label}.corpCodes", CORP_CODE)
        _string(item["reason"], f"{label}.reason")
        for evidence_item in evidence: _string(evidence_item, f"{label}.evidence")
    for index, item in enumerate(value["unmatched"]):
        label = f"previous.unmatched[{index}]"
        if not isinstance(item, dict) or item.get("kind") not in {"benefit", "opendart"}:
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


def _ordered_union(*sequences):
    result, seen = [], set()
    for sequence in sequences:
        for value in sequence:
            if value not in seen:
                result.append(value); seen.add(value)
    return result


def _quarantine(cids, codes, reason, evidence):
    return {"canonicalCompanyIds": sorted(cids), "corpCodes": sorted(codes), "reason": reason, "evidence": sorted(set(evidence))}


def build_ledger(benefit_value, opendart_value, previous_value, benefit_bytes, opendart_bytes, accept_production=False):
    benefit_value = _validate_benefit(benefit_value)
    opendart_value = _validate_opendart(opendart_value, accept_production)
    previous_value = _validate_prior(previous_value)
    benefits = {item["canonicalCompanyId"]: item for item in benefit_value["companies"]}
    darts = {item["corpCode"]: item for item in opendart_value["companies"]}
    prior_by_cid = {item["canonicalCompanyId"]: item for item in previous_value["linked"]}

    adjacency = {}
    def connect(left, right):
        adjacency.setdefault(left, set()).add(right)
        adjacency.setdefault(right, set()).add(left)
    def add_identity(node, identifiers):
        adjacency.setdefault(node, set())
        for kind, identifier in identifiers.items():
            connect(node, ("I", kind, identifier))

    for cid, item in benefits.items():
        add_identity(("B", cid), _strong(item, True))
    for code, item in darts.items():
        add_identity(("D", code), _strong(item))
    for item in previous_value["linked"]:
        identifiers = _strong(item, True)
        add_identity(("B", item["canonicalCompanyId"]), identifiers)
        add_identity(("D", item["corpCode"]), identifiers)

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
    for node in tombstones:
        adjacency.setdefault(node, set())

    components, component_by_node = [], {}
    unseen = set(adjacency)
    while unseen:
        component, stack = set(), [min(unseen)]
        while stack:
            node = stack.pop()
            if node not in component:
                component.add(node)
                stack.extend(adjacency.get(node, ()))
        unseen.difference_update(component)
        components.append(component)
        component_by_node.update((node, component) for node in component)

    conflict_groups, bad_cids, bad_codes = [], set(), set()
    prior_pairs = {(item["canonicalCompanyId"], item["corpCode"]) for item in previous_value["linked"]}
    for component in components:
        cids = {node[1] for node in component if node[0] == "B"}
        codes = {node[1] for node in component if node[0] == "D"}
        current_cids, current_codes = cids & set(benefits), codes & set(darts)
        disagreements = []
        for cid in current_cids:
            bstrong = _strong(benefits[cid], True)
            for code in current_codes:
                dstrong = _strong(darts[code])
                disagreements.extend(
                    f"{kind}:{bstrong[kind]}!={dstrong[kind]}"
                    for kind in set(bstrong) & set(dstrong) if bstrong[kind] != dstrong[kind]
                )
        ambiguous = len(cids) > 1 or len(codes) > 1 or bool(disagreements)
        is_tombstoned = bool(component & tombstones)
        if ambiguous or is_tombstoned:
            bad_cids.update(cids); bad_codes.update(codes)
        if ambiguous:
            evidence = [f"{node[1]}:{node[2]}" for node in component if node[0] == "I"] + disagreements
            if any(cid in cids and code in codes for cid, code in prior_pairs):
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
        reproduced = cid in benefits and code in darts and ("D", code) in component
        if not reproduced and cid not in bad_cids and code not in bad_codes:
            conflict_groups.append(_quarantine([cid], [code], "previous_binding_missing", ["prior_link_not_reproduced_by_current_strong_identifiers"]))
            bad_cids.add(cid); bad_codes.add(code)

    edges = {}
    for cid in benefits:
        component = component_by_node.get(("B", cid), set())
        codes = sorted(node[1] for node in component if node[0] == "D" and node[1] in darts)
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

    new_pairs = set()
    for normalized in sorted(set(normalized_benefits) & set(normalized_darts)):
        for cid in sorted(normalized_benefits[normalized]):
            for code in sorted(normalized_darts[normalized]):
                pair = (cid, code)
                if pair not in review_keys:
                    new_pairs.add(pair)
                    if len(review) + len(new_pairs) > MAX_REVIEW_CANDIDATES:
                        raise IdentityError("review candidate limit exceeded")
    for cid, code in sorted(new_pairs):
        bitem, ditem = benefits[cid], darts[code]
        review.append({"canonicalCompanyId": cid, "corpCode": code, "legalName": bitem["legalName"], "corpName": ditem["corpName"], "normalizedName": _normalize_name(ditem["corpName"]), "nameNormalizationMethod": NORMALIZATION, "status": "review_required"})

    quarantined = list(previous_value["quarantined"])
    seen_q = {json.dumps(item, ensure_ascii=False, sort_keys=True) for item in quarantined}
    for item in sorted(conflict_groups, key=lambda value: (value["reason"], value["canonicalCompanyIds"], value["corpCodes"])):
        marker = json.dumps(item, ensure_ascii=False, sort_keys=True)
        if marker not in seen_q:
            quarantined.append(item); seen_q.add(marker)
    candidate_cids = {item["canonicalCompanyId"] for item in review}
    candidate_codes = {item["corpCode"] for item in review}
    unmatched = [{"kind": "benefit", "canonicalCompanyId": cid} for cid in sorted(set(benefits) - linked_cids - bad_cids - candidate_cids)]
    unmatched.extend({"kind": "opendart", "corpCode": code} for code in sorted(set(darts) - linked_codes - bad_codes - candidate_codes))
    generated = {"status": "generated", "benefit": {"sourceId": benefit_value["sourceId"], "sha256": hashlib.sha256(benefit_bytes).hexdigest(), "count": len(benefits)}, "opendart": {"sourceId": opendart_value["sourceId"], "sha256": hashlib.sha256(opendart_bytes).hexdigest(), "count": len(darts)}}
    return {"schemaVersion": "company-identity-ledger-v1", "generatedFrom": generated, "linked": linked, "reviewCandidates": sorted(review, key=lambda item: (item["canonicalCompanyId"], item["corpCode"])), "quarantined": quarantined, "unmatched": unmatched}


def _validate_output_ancestors(path):
    absolute = path.absolute()
    current = Path(absolute.anchor)
    for part in absolute.parent.parts[1:]:
        current = current / part
        info = os.lstat(current)
        if stat.S_ISLNK(info.st_mode) or not stat.S_ISDIR(info.st_mode):
            raise IdentityError("output ancestor must be a real directory")


def _write_atomic(path: Path, payload: bytes, inputs):
    if len(payload) > MAX_BYTES:
        raise IdentityError("output size limit exceeded")
    temporary = backup = rollback = None
    temporary_identity = backup_identity = rollback_identity = None
    directory_fd = backup_fd = None
    installed_identity = None
    old_mode = None
    had_old = False
    committed = False

    def identity(name):
        info = os.lstat(name)
        return info.st_dev, info.st_ino

    def unlink_owned(name, expected):
        if name is None or expected is None:
            return
        try:
            if identity(name) != expected:
                return
        except FileNotFoundError:
            return
        last = None
        for _ in range(2):
            try:
                os.unlink(name)
                return
            except FileNotFoundError:
                return
            except OSError as error:
                last = error
        raise last

    def restore_installed_output():
        nonlocal backup, backup_identity, rollback, rollback_identity
        try:
            current_identity = identity(path)
        except FileNotFoundError:
            current_identity = None
        if current_identity != installed_identity:
            return
        if not had_old:
            os.unlink(path)
            os.fsync(directory_fd)
            return
        if backup is not None and identity(backup) == backup_identity:
            os.fchmod(backup_fd, old_mode)
            os.fsync(backup_fd)
            os.replace(backup, path)
            backup = backup_identity = None
            os.fsync(directory_fd)
            return
        fd, rollback = tempfile.mkstemp(prefix=f".{path.name}.tmp.", dir=path.parent)
        rollback_identity = identity(rollback)
        try:
            os.lseek(backup_fd, 0, os.SEEK_SET)
            while True:
                chunk = os.read(backup_fd, 1024 * 1024)
                if not chunk:
                    break
                view = memoryview(chunk)
                while view:
                    written = os.write(fd, view)
                    view = view[written:]
            os.fchmod(fd, old_mode)
            os.fsync(fd)
        finally:
            try:
                os.close(fd)
            except OSError:
                pass
        os.replace(rollback, path)
        rollback = rollback_identity = None
        os.fsync(directory_fd)

    try:
        _validate_output_ancestors(path)
        try:
            info = os.lstat(path)
        except FileNotFoundError:
            info = None
        if info is not None:
            if not stat.S_ISREG(info.st_mode):
                raise IdentityError("output must be a regular file")
            if info.st_nlink != 1:
                raise IdentityError("output must not be hard-linked")
            if (info.st_dev, info.st_ino) in inputs:
                raise IdentityError("output aliases an input")
            had_old = True
            old_mode = stat.S_IMODE(info.st_mode)
        else:
            old_mode = 0o644

        directory_fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        fd, temporary = tempfile.mkstemp(prefix=f".{path.name}.tmp.", dir=path.parent)
        temporary_identity = identity(temporary)
        try:
            with os.fdopen(fd, "wb") as handle:
                handle.write(payload)
                handle.flush()
                os.fchmod(handle.fileno(), old_mode)
                os.fsync(handle.fileno())
        finally:
            try:
                os.close(fd)
            except OSError:
                pass

        if had_old:
            backup_fd, backup = tempfile.mkstemp(prefix=f".{path.name}.bak.", dir=path.parent)
            backup_identity = identity(backup)
            old_fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
            try:
                old_info = os.fstat(old_fd)
                if (old_info.st_dev, old_info.st_ino) != (info.st_dev, info.st_ino) or old_info.st_nlink != 1:
                    raise OSError("output identity changed")
                while True:
                    chunk = os.read(old_fd, 1024 * 1024)
                    if not chunk:
                        break
                    view = memoryview(chunk)
                    while view:
                        written = os.write(backup_fd, view)
                        view = view[written:]
                os.fsync(backup_fd)
            finally:
                try:
                    os.close(old_fd)
                except OSError:
                    pass
            os.fsync(directory_fd)

        os.replace(temporary, path)
        temporary = temporary_identity = None
        installed_identity = identity(path)
        os.fsync(directory_fd)

        if backup is not None:
            os.unlink(backup)
            backup = backup_identity = None
            os.fsync(directory_fd)
        committed = True
    except IdentityError:
        raise
    except OSError as primary:
        if installed_identity is not None and not committed:
            try:
                restore_installed_output()
            except OSError:
                pass
        raise IdentityError("atomic output failed") from primary
    finally:
        for name, expected in ((temporary, temporary_identity), (rollback, rollback_identity), (backup, backup_identity)):
            try:
                unlink_owned(name, expected)
            except OSError:
                pass
        for fd in (backup_fd, directory_fd):
            if fd is not None:
                try:
                    os.close(fd)
                except OSError:
                    pass


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--benefit-companies", type=Path, required=True)
    parser.add_argument("--opendart-companies", type=Path, required=True)
    parser.add_argument("--previous-ledger", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--accept-production-input", action="store_true", help="explicitly accept a validated production OpenDART envelope")
    args = parser.parse_args(argv)
    try:
        paths = [args.benefit_companies, args.opendart_companies, args.previous_ledger]
        identities = []
        for path in paths:
            info = os.lstat(path); identities.append((info.st_dev, info.st_ino))
        benefit_value, benefit_bytes = load_json(args.benefit_companies, "benefit")
        dart_value, dart_bytes = load_json(args.opendart_companies, "opendart")
        prior_value, _ = load_json(args.previous_ledger, "previous")
        ledger = build_ledger(benefit_value, dart_value, prior_value, benefit_bytes, dart_bytes, args.accept_production_input)
        payload = (json.dumps(ledger, ensure_ascii=False, indent=2, separators=(",", ": ")) + "\n").encode("utf-8")
        _write_atomic(args.output, payload, set(identities))
        return 0
    except (OSError, RecursionError, UnicodeError, IdentityError):
        print("company-identity: compilation-failed", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
