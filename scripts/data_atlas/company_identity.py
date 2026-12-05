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
            raise IdentityError(f"duplicate JSON key: {key}")
        value[key] = item
    return value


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
        return json.loads(data.decode("utf-8", "strict"), object_pairs_hook=_pairs), data
    except IdentityError:
        raise
    except (OSError, UnicodeError, json.JSONDecodeError) as error:
        raise IdentityError(f"{label}: invalid JSON: {error}") from error


def _object(value, keys, label):
    if not isinstance(value, dict) or set(value) != set(keys):
        raise IdentityError(f"{label}: expected exact object keys {sorted(keys)}")


def _string(value, label, pattern=None):
    if not isinstance(value, str) or not value or len(value) > MAX_STRING:
        raise IdentityError(f"{label}: invalid string")
    if value != value.strip() or any(unicodedata.category(char) == "Cc" for char in value):
        raise IdentityError(f"{label}: whitespace/control characters forbidden")
    if pattern is not None and pattern.fullmatch(value) is None:
        raise IdentityError(f"{label}: malformed value")
    return value


def _array(value, label):
    if not isinstance(value, list) or len(value) > MAX_RECORDS:
        raise IdentityError(f"{label}: invalid or oversized array")
    return value


def _validate_source_receipt(value, label):
    _object(value, ("fixtureKind", "sourceId"), label)
    if value["fixtureKind"] not in {"synthetic", "production"}:
        raise IdentityError(f"{label}: invalid fixtureKind")
    _string(value["sourceId"], f"{label}.sourceId")


def _validate_identifiers(value, label):
    if not isinstance(value, dict) or not set(value).issubset(ID_PATTERNS):
        raise IdentityError(f"{label}: invalid identifier object")
    for key, item in value.items():
        _string(item, f"{label}.{key}", ID_PATTERNS[key])
    return value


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
        _validate_identifiers(company["identifiers"], f"{label}.identifiers")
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
    _object(value, ("schemaVersion", "fixtureKind", "sourceId", "companies"), "opendart")
    if value["schemaVersion"] != "opendart-company-identities-v1" or value["fixtureKind"] not in {"synthetic", "production"}:
        raise IdentityError("opendart: invalid schema marker")
    _string(value["sourceId"], "opendart.sourceId")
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
        _validate_source_receipt(company["sourceReceipt"], f"{label}.sourceReceipt")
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
        _validate_identifiers(item["identifiers"], f"{label}.identifiers")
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
    return value.replace(" ", "")


def _ordered_union(*sequences):
    result, seen = [], set()
    for sequence in sequences:
        for value in sequence:
            if value not in seen:
                result.append(value); seen.add(value)
    return result


def _quarantine(cids, codes, reason, evidence):
    return {"canonicalCompanyIds": sorted(cids), "corpCodes": sorted(codes), "reason": reason, "evidence": sorted(set(evidence))}


def build_ledger(benefit_value, opendart_value, previous_value, benefit_bytes, opendart_bytes):
    benefit_value = _validate_benefit(benefit_value)
    opendart_value = _validate_opendart(opendart_value)
    previous_value = _validate_prior(previous_value)
    benefits = {item["canonicalCompanyId"]: item for item in benefit_value["companies"]}
    darts = {item["corpCode"]: item for item in opendart_value["companies"]}
    prior_by_cid = {item["canonicalCompanyId"]: item for item in previous_value["linked"]}
    prior_by_code = {item["corpCode"]: item for item in previous_value["linked"]}

    index = {kind: {} for kind in ID_PATTERNS}
    for cid, item in benefits.items():
        for kind, identifier in _strong(item, True).items():
            index[kind].setdefault(identifier, set()).add(cid)

    edges, conflict_groups = {}, []
    for code, dart_item in darts.items():
        hits, evidence = set(), []
        dstrong = _strong(dart_item)
        for kind, identifier in dstrong.items():
            matched = index[kind].get(identifier, set())
            hits.update(matched)
            if matched:
                evidence.append(f"{kind}:{identifier}")
        if len(hits) > 1:
            conflict_groups.append(_quarantine(hits, [code], "cross_pointing_strong_identifiers", evidence))
        elif len(hits) == 1:
            cid = next(iter(hits)); bstrong = _strong(benefits[cid], True)
            disagreements = [kind for kind in set(bstrong) & set(dstrong) if bstrong[kind] != dstrong[kind]]
            if disagreements:
                conflict_groups.append(_quarantine([cid], [code], "conflicting_shared_strong_identifiers", [f"{kind}:{bstrong[kind]}!={dstrong[kind]}" for kind in disagreements]))
            else:
                edges.setdefault(cid, []).append(code)

    for cid, codes in list(edges.items()):
        if len(codes) > 1:
            conflict_groups.append(_quarantine([cid], codes, "multiple_corp_codes_for_company", [f"corpCode:{code}" for code in codes]))
    for cid, prior in prior_by_cid.items():
        if prior["corpCode"] not in edges.get(cid, []):
            conflict_groups.append(_quarantine([cid], [prior["corpCode"]], "previous_binding_missing", ["prior_link_not_reproduced_by_current_strong_identifiers"]))

    bad_cids = {cid for group in conflict_groups for cid in group["canonicalCompanyIds"]}
    bad_codes = {code for group in conflict_groups for code in group["corpCodes"]}
    for cid, codes in edges.items():
        for code in codes:
            prior_cid = prior_by_code.get(code)
            prior_code = prior_by_cid.get(cid)
            prior_id_conflict = False
            if prior_code:
                current_ids = _strong(benefits[cid], True)
                prior_id_conflict = any(current_ids.get(kind) != value for kind, value in prior_code["identifiers"].items())
            if (prior_cid and prior_cid["canonicalCompanyId"] != cid) or (prior_code and prior_code["corpCode"] != code) or prior_id_conflict:
                implicated_cids = {cid}
                implicated_codes = {code}
                if prior_cid: implicated_cids.add(prior_cid["canonicalCompanyId"])
                if prior_code: implicated_codes.add(prior_code["corpCode"])
                conflict_groups.append(_quarantine(implicated_cids, implicated_codes, "previous_binding_conflict", ["immutable_prior_binding_or_identifier_changed"]))
                bad_cids.update(implicated_cids); bad_codes.update(implicated_codes)

    linked = []
    for cid in sorted(edges):
        codes = edges[cid]
        if len(codes) != 1 or cid in bad_cids or codes[0] in bad_codes:
            continue
        code = codes[0]; bitem = benefits[cid]; ditem = darts[code]; prior = prior_by_cid.get(cid)
        prior_aliases = prior["aliases"] if prior else []
        aliases = _ordered_union(prior_aliases, [bitem["legalName"]], bitem["aliases"], [ditem["corpName"]])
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

    review = list(previous_value["reviewCandidates"])
    review_keys = {(x.get("canonicalCompanyId"), x.get("corpCode")) for x in review if isinstance(x, dict)}
    linked_cids = {x["canonicalCompanyId"] for x in linked}; linked_codes = {x["corpCode"] for x in linked}
    normalized_benefits = {}
    for cid, item in benefits.items():
        if cid not in linked_cids and cid not in bad_cids:
            for name in [item["legalName"], *item["aliases"]]:
                normalized = _normalize_name(name)
                bucket = normalized_benefits.setdefault(normalized, [])
                if cid not in bucket:
                    bucket.append(cid)
    for code, ditem in sorted(darts.items()):
        if code in linked_codes or code in bad_codes:
            continue
        normalized = _normalize_name(ditem["corpName"])
        for cid in sorted(normalized_benefits.get(normalized, [])):
            key = (cid, code)
            if key not in review_keys:
                bitem = benefits[cid]
                review.append({"canonicalCompanyId": cid, "corpCode": code, "legalName": bitem["legalName"], "corpName": ditem["corpName"], "normalizedName": normalized, "nameNormalizationMethod": NORMALIZATION, "status": "review_required"})
                review_keys.add(key)

    quarantined = list(previous_value["quarantined"])
    seen_q = {json.dumps(item, ensure_ascii=False, sort_keys=True) for item in quarantined}
    for item in sorted(conflict_groups, key=lambda x: (x["reason"], x["canonicalCompanyIds"], x["corpCodes"])):
        marker = json.dumps(item, ensure_ascii=False, sort_keys=True)
        if marker not in seen_q:
            quarantined.append(item); seen_q.add(marker)

    candidate_cids = {x.get("canonicalCompanyId") for x in review if isinstance(x, dict)}
    candidate_codes = {x.get("corpCode") for x in review if isinstance(x, dict)}
    unmatched = []
    for cid in sorted(set(benefits) - linked_cids - bad_cids - candidate_cids):
        unmatched.append({"kind": "benefit", "canonicalCompanyId": cid})
    for code in sorted(set(darts) - linked_codes - bad_codes - candidate_codes):
        unmatched.append({"kind": "opendart", "corpCode": code})

    generated = {"status": "generated", "benefit": {"sourceId": benefit_value["sourceId"], "sha256": hashlib.sha256(benefit_bytes).hexdigest(), "count": len(benefits)}, "opendart": {"sourceId": opendart_value["sourceId"], "sha256": hashlib.sha256(opendart_bytes).hexdigest(), "count": len(darts)}}
    return {"schemaVersion": "company-identity-ledger-v1", "generatedFrom": generated, "linked": linked, "reviewCandidates": sorted(review, key=lambda x: (x.get("canonicalCompanyId", ""), x.get("corpCode", ""))), "quarantined": quarantined, "unmatched": unmatched}


def _write_atomic(path: Path, payload: bytes, inputs):
    try:
        parent_info = os.lstat(path.parent)
        if not stat.S_ISDIR(parent_info.st_mode) or stat.S_ISLNK(parent_info.st_mode):
            raise IdentityError("output parent must be a real directory")
        if path.exists() or path.is_symlink():
            info = os.lstat(path)
            if not stat.S_ISREG(info.st_mode):
                raise IdentityError("output must be a regular file")
            output_identity = (info.st_dev, info.st_ino)
            if output_identity in inputs:
                raise IdentityError("output aliases an input")
        fd, temporary = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
        try:
            with os.fdopen(fd, "wb") as handle:
                handle.write(payload); handle.flush(); os.fsync(handle.fileno())
            os.replace(temporary, path)
            directory_fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
            try: os.fsync(directory_fd)
            finally: os.close(directory_fd)
        finally:
            if os.path.exists(temporary): os.unlink(temporary)
    except IdentityError:
        raise
    except OSError as error:
        raise IdentityError(f"atomic output failed: {error}") from error


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--benefit-companies", type=Path, required=True)
    parser.add_argument("--opendart-companies", type=Path, required=True)
    parser.add_argument("--previous-ledger", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        paths = [args.benefit_companies, args.opendart_companies, args.previous_ledger]
        identities = []
        for path in paths:
            info = os.lstat(path); identities.append((info.st_dev, info.st_ino))
        benefit_value, benefit_bytes = load_json(args.benefit_companies, "benefit")
        dart_value, dart_bytes = load_json(args.opendart_companies, "opendart")
        prior_value, _ = load_json(args.previous_ledger, "previous")
        ledger = build_ledger(benefit_value, dart_value, prior_value, benefit_bytes, dart_bytes)
        payload = (json.dumps(ledger, ensure_ascii=False, indent=2, separators=(",", ": ")) + "\n").encode("utf-8")
        _write_atomic(args.output, payload, set(identities))
        return 0
    except (IdentityError, OSError) as error:
        print(f"company_identity: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
