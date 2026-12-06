import copy
import hashlib
import json
import os
from pathlib import Path
import subprocess
import stat
import tempfile
import time
import unittest
from unittest import mock

from scripts.data_atlas import company_identity
from scripts.data_atlas.company_identity import IdentityError, build_ledger as compile_ledger, load_json


ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts" / "data_atlas" / "company_identity.py"
FIXTURES = ROOT / "scripts" / "fixtures" / "data-atlas" / "opendart"
PRODUCTION = ROOT / "data" / "data-atlas" / "company-identity-ledger.json"


def canonical_json_bytes(value):
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, indent=2, separators=(",", ": ")) + "\n").encode("utf-8")


def prior_pin(value):
    return hashlib.sha256(canonical_json_bytes(value)).hexdigest()


def build_ledger(benefit_value, opendart_value, previous_value, benefit_bytes, opendart_bytes, accept_production=False):
    """Call the production API with an independently computed prior pin."""
    return compile_ledger(
        benefit_value, opendart_value, previous_value, benefit_bytes,
        opendart_bytes, prior_pin(previous_value), accept_production,
    )


def add_previous_pin(command, path):
    return [*command, "--previous-ledger-sha256", hashlib.sha256(path.read_bytes()).hexdigest()]


def benefit(*companies, mode="synthetic"):
    source_id = "synthetic-benefit-identities-golden-v1" if mode == "synthetic" else "domestic-search-index-v1"
    return {"schemaVersion": "benefit-company-identities-v1", "fixtureKind": mode, "mode": mode, "sourceId": source_id, "companies": list(companies)}


def company(cid="KR-BIZ-9000000001", name="가상새벽 주식회사", aliases=None, identifiers=None):
    if identifiers is None:
        identifiers = {"businessRegistrationNumber": cid[-10:]}
    return {"canonicalCompanyId": cid, "legalName": name, "aliases": aliases or [], "identifiers": identifiers}


def dart(code="90000001", name="(주)가상새벽", mode="synthetic", **ids):
    value = {"corpCode": code, "corpName": name, "modifyDate": "20260101", "sourceReceipt": {"fixtureKind": mode, "sourceId": "opendart-employees", "mode": mode}}
    value.update(ids)
    return value


def opendart(*companies, mode="synthetic"):
    return {"schemaVersion": "opendart-company-identities-v1", "fixtureKind": mode, "mode": mode, "sourceId": "opendart-employees", "companies": list(companies)}


def empty_previous():
    return {"schemaVersion": "company-identity-ledger-v1", "generatedFrom": {"status": "not_acquired", "benefit": None, "opendart": None}, "linked": [], "reviewCandidates": [], "quarantined": [], "unmatched": []}


def generated_previous():
    return build_ledger(benefit(), opendart(), empty_previous(), b"prior-benefit", b"prior-opendart")


class CompanyIdentityTests(unittest.TestCase):
    def assert_no_atomic_residue(self, base):
        self.assertEqual([], [p for p in Path(base).rglob("*") if ".tmp." in p.name or ".bak." in p.name])

    def test_strong_typed_identifiers_link_and_preserve_aliases(self):
        b = benefit(
            company(aliases=["가상새벽"], identifiers={"businessRegistrationNumber": "9000000001", "stockCode": "900001"}),
            company("KR-CRN-9000000000002", "가상푸른 유한회사", identifiers={"corporateRegistrationNumber": "9000000000002"}),
        )
        d = opendart(
            dart(businessRegistrationNumber="9000000001", stockCode="900001"),
            dart("90000002", "가상푸른(유)", corporateRegistrationNumber="9000000000002"),
        )
        result = build_ledger(b, d, empty_previous(), b"benefit", b"dart")
        self.assertEqual(["KR-BIZ-9000000001", "KR-CRN-9000000000002"], [x["canonicalCompanyId"] for x in result["linked"]])
        self.assertEqual(sorted(["가상새벽 주식회사", "가상새벽", "(주)가상새벽"], key=lambda text: text.encode("utf-16-be")), result["linked"][0]["aliases"])
        self.assertEqual([], result["quarantined"])

    def test_name_only_is_review_candidate_never_link(self):
        result = build_ledger(benefit(company(name="주식회사 가상별빛", identifiers={})), opendart(dart(name="(주)가상별빛")), empty_previous(), b"b", b"d")
        self.assertEqual([], result["linked"])
        self.assertEqual("review_required", result["reviewCandidates"][0]["status"])
        self.assertEqual("unicode_nfkc_remove_fixed_corporate_designators_and_ascii_space_v1", result["reviewCandidates"][0]["nameNormalizationMethod"])

    def test_name_candidate_search_includes_aliases_and_keeps_multiple_candidates(self):
        b = benefit(
            company("KR-BIZ-9000000001", "가상정식하나", aliases=["주식회사 가상공통"], identifiers={}),
            company("KR-BIZ-9000000002", "가상정식둘", aliases=["가상공통"], identifiers={}),
        )
        result = build_ledger(b, opendart(dart(name="(주)가상공통")), empty_previous(), b"b", b"d")
        self.assertEqual([], result["linked"])
        self.assertEqual(["KR-BIZ-9000000001", "KR-BIZ-9000000002"], [item["canonicalCompanyId"] for item in result["reviewCandidates"]])

    def test_typed_mismatch_does_not_link(self):
        result = build_ledger(benefit(company(identifiers={"businessRegistrationNumber": "9000000001"})), opendart(dart(corporateRegistrationNumber="0009000000001")), empty_previous(), b"b", b"d")
        self.assertEqual([], result["linked"])
        self.assertEqual("review_required", result["reviewCandidates"][0]["status"])

    def test_cross_pointing_ids_quarantine_every_implicated_identity(self):
        b = benefit(
            company("KR-BIZ-9000000001", "가상하나", identifiers={"businessRegistrationNumber": "9000000001", "stockCode": "900001"}),
            company("KR-BIZ-9000000002", "가상둘", identifiers={"businessRegistrationNumber": "9000000002", "stockCode": "900002"}),
        )
        d = opendart(dart(businessRegistrationNumber="9000000001", stockCode="900002"))
        result = build_ledger(b, d, empty_previous(), b"b", b"d")
        self.assertEqual([], result["linked"])
        self.assertEqual(["KR-BIZ-9000000001", "KR-BIZ-9000000002"], result["quarantined"][0]["canonicalCompanyIds"])
        self.assertEqual("cross_pointing_strong_identifiers", result["quarantined"][0]["reason"])

    def test_one_benefit_to_multiple_corp_codes_is_quarantined(self):
        b = benefit(company(identifiers={"businessRegistrationNumber": "9000000001", "stockCode": "900001"}))
        d = opendart(dart(businessRegistrationNumber="9000000001"), dart("90000002", stockCode="900001"))
        result = build_ledger(b, d, empty_previous(), b"b", b"d")
        self.assertEqual([], result["linked"])
        self.assertEqual(["90000001", "90000002"], result["quarantined"][0]["corpCodes"])

    def test_prior_binding_and_strong_ids_are_immutable_and_aliases_additive(self):
        prior = generated_previous()
        prior["linked"] = [{"canonicalCompanyId": "KR-BIZ-9000000001", "legalName": "가상새벽 주식회사", "aliases": ["옛가상명"], "identifiers": {"businessRegistrationNumber": "9000000001"}, "corpCode": "90000001", "corpName": "가상새벽", "modifyDate": "20250101", "sourceReceipt": {"fixtureKind": "synthetic", "sourceId": "opendart-employees", "mode": "synthetic"}}]
        result = build_ledger(benefit(company(aliases=["새가상명"])), opendart(dart(businessRegistrationNumber="9000000001")), prior, b"b", b"d")
        self.assertEqual("KR-BIZ-9000000001", result["linked"][0]["canonicalCompanyId"])
        self.assertEqual(sorted(["옛가상명", "가상새벽 주식회사", "새가상명", "(주)가상새벽"], key=lambda text: text.encode("utf-16-be")), result["linked"][0]["aliases"])
        changed = opendart(dart("90000002", businessRegistrationNumber="9000000001"))
        moved = build_ledger(benefit(company()), changed, prior, b"b", b"d")
        self.assertEqual([], moved["linked"])
        self.assertEqual("previous_binding_conflict", moved["quarantined"][0]["reason"])

    def test_prior_link_is_not_current_evidence_when_prior_id_is_missing_or_replaced(self):
        prior = generated_previous()
        prior["linked"] = [{"canonicalCompanyId": "KR-BIZ-9000000001", "legalName": "과거회사", "aliases": [], "identifiers": {"businessRegistrationNumber": "9000000001", "stockCode": "900001"}, "corpCode": "90000001", "corpName": "과거회사", "modifyDate": "20250101", "sourceReceipt": {"fixtureKind": "synthetic", "sourceId": "opendart-employees", "mode": "synthetic"}}]
        cases = (
            (company(identifiers={"businessRegistrationNumber": "9000000001"}), dart(businessRegistrationNumber="9000000001")),
            (company(identifiers={"businessRegistrationNumber": "9000000001", "stockCode": "900002"}), dart(businessRegistrationNumber="9000000001", stockCode="900002")),
            (company(identifiers={"businessRegistrationNumber": "9000000001", "stockCode": "900001"}), dart(businessRegistrationNumber="9000000001", stockCode="900002")),
        )
        for bitem, ditem in cases:
            with self.subTest(bitem=bitem, ditem=ditem):
                result = build_ledger(benefit(bitem), opendart(ditem), prior, b"b", b"d")
                self.assertEqual([], result["linked"])
                self.assertTrue(any(item["reason"] == "previous_binding_conflict" for item in result["quarantined"]))

    def test_failed_prior_binding_carries_typed_ids_as_future_tombstones(self):
        prior = generated_previous()
        prior["linked"] = [{"canonicalCompanyId": "KR-BIZ-9000000001", "legalName": "과거", "aliases": [], "identifiers": {"businessRegistrationNumber": "9000000001", "stockCode": "900001"}, "corpCode": "90000001", "corpName": "과거", "modifyDate": "20250101", "sourceReceipt": {"fixtureKind": "synthetic", "sourceId": "opendart-employees", "mode": "synthetic"}}]
        failed = build_ledger(benefit(), opendart(), prior, b"first-b", b"first-d")
        self.assertIn("stockCode:900001", failed["quarantined"][0]["evidence"])
        later = build_ledger(benefit(company("KR-BIZ-9000000002", identifiers={"stockCode": "900001"})), opendart(dart("90000002", stockCode="900001")), failed, b"second-b", b"second-d")
        self.assertEqual([], later["linked"])

    def test_prior_identifier_reuse_and_partial_bad_component_quarantine_all_implicated(self):
        prior = generated_previous()
        prior["linked"] = [{"canonicalCompanyId": "KR-BIZ-9000000001", "legalName": "과거", "aliases": [], "identifiers": {"businessRegistrationNumber": "9000000001", "stockCode": "900001"}, "corpCode": "90000001", "corpName": "과거", "modifyDate": "20250101", "sourceReceipt": {"fixtureKind": "synthetic", "sourceId": "opendart-employees", "mode": "synthetic"}}]
        reused = build_ledger(benefit(company("KR-BIZ-9000000002", identifiers={"stockCode": "900001"})), opendart(dart("90000002", stockCode="900001")), prior, b"b", b"d")
        self.assertEqual([], reused["linked"])
        self.assertTrue(any("KR-BIZ-9000000002" in item["canonicalCompanyIds"] and "90000002" in item["corpCodes"] for item in reused["quarantined"]))

        benefits = benefit(
            company("KR-BIZ-9000000001", identifiers={"businessRegistrationNumber": "9000000001", "stockCode": "900002"}),
            company("KR-BIZ-9000000002", identifiers={"stockCode": "900001"}),
        )
        darts = opendart(
            dart("90000001", stockCode="900001"),
            dart("90000002", businessRegistrationNumber="9000000001", stockCode="900003"),
        )
        split = build_ledger(benefits, darts, prior, b"b", b"d")
        self.assertEqual([], split["linked"])
        quarantined_cids = {cid for item in split["quarantined"] for cid in item["canonicalCompanyIds"]}
        quarantined_codes = {code for item in split["quarantined"] for code in item["corpCodes"]}
        self.assertEqual({"KR-BIZ-9000000001", "KR-BIZ-9000000002"}, quarantined_cids)
        self.assertEqual({"90000001", "90000002"}, quarantined_codes)

    def test_previous_review_and_quarantine_are_retained(self):
        prior = generated_previous()
        prior["reviewCandidates"] = [{"canonicalCompanyId": "KR-BIZ-9000000098", "corpCode": "90000098", "legalName": "가상전", "corpName": "가상전", "normalizedName": "가상전", "nameNormalizationMethod": "unicode_nfkc_remove_fixed_corporate_designators_and_ascii_space_v1", "status": "review_required"}]
        prior["quarantined"] = [{"canonicalCompanyIds": ["KR-BIZ-9000000099"], "corpCodes": ["90000099"], "reason": "cross_pointing_strong_identifiers", "evidence": []}]
        result = build_ledger(benefit(), opendart(), prior, b"b", b"d")
        self.assertEqual(prior["reviewCandidates"], result["reviewCandidates"])
        self.assertEqual(prior["quarantined"], result["quarantined"])

    def test_prior_link_cannot_silently_disappear(self):
        prior = generated_previous()
        prior["linked"] = [{"canonicalCompanyId": "KR-BIZ-9000000001", "legalName": "가상새벽 주식회사", "aliases": ["옛가상명"], "identifiers": {"businessRegistrationNumber": "9000000001"}, "corpCode": "90000001", "corpName": "가상새벽", "modifyDate": "20250101", "sourceReceipt": {"fixtureKind": "synthetic", "sourceId": "opendart-employees", "mode": "synthetic"}}]
        result = build_ledger(benefit(), opendart(), prior, b"b", b"d")
        self.assertEqual([], result["linked"])
        self.assertEqual("previous_binding_missing", result["quarantined"][0]["reason"])
        self.assertEqual(["KR-BIZ-9000000001"], result["quarantined"][0]["canonicalCompanyIds"])

    def test_previous_ledger_nested_objects_have_exact_schemas(self):
        malformed = []
        value = empty_previous(); value["generatedFrom"]["extra"] = True; malformed.append(value)
        value = empty_previous(); value["reviewCandidates"] = [{"canonicalCompanyId": "KR-BIZ-9000000001"}]; malformed.append(value)
        value = empty_previous(); value["quarantined"] = [{"canonicalCompanyIds": [], "corpCodes": [], "reason": "x", "evidence": [], "extra": 1}]; malformed.append(value)
        value = empty_previous(); value["unmatched"] = [{"kind": "unknown", "corpCode": "90000001"}]; malformed.append(value)
        for prior in malformed:
            with self.subTest(prior=prior):
                with self.assertRaises(IdentityError):
                    build_ledger(benefit(), opendart(), prior, b"b", b"d")

    def test_not_acquired_previous_rejects_linked_before_receipt_can_enter_graph(self):
        prior = empty_previous()
        prior["linked"] = [{
            "canonicalCompanyId": "KR-BIZ-9000000001", "legalName": "과거", "aliases": [],
            "identifiers": {"businessRegistrationNumber": "9000000001"}, "corpCode": "90000001",
            "corpName": "과거", "modifyDate": "20250101",
            "sourceReceipt": {"fixtureKind": "production", "sourceId": "opendart-employees", "mode": "production"},
        }]
        with self.assertRaisesRegex(IdentityError, "not_acquired requires empty ledger state"):
            build_ledger(benefit(), opendart(), prior, b"b", b"d")

    def test_not_acquired_previous_rejects_review_candidates(self):
        prior = empty_previous()
        prior["reviewCandidates"] = [{
            "canonicalCompanyId": "KR-BIZ-9000000001", "corpCode": "90000001", "legalName": "과거",
            "corpName": "과거", "normalizedName": "과거", "nameNormalizationMethod": company_identity.NORMALIZATION,
            "status": "review_required",
        }]
        with self.assertRaisesRegex(IdentityError, "not_acquired requires empty ledger state"):
            build_ledger(benefit(), opendart(), prior, b"b", b"d")

    def test_not_acquired_previous_rejects_quarantined(self):
        prior = empty_previous()
        prior["quarantined"] = [{"canonicalCompanyIds": ["KR-BIZ-9000000001"], "corpCodes": [], "reason": "history", "evidence": []}]
        with self.assertRaisesRegex(IdentityError, "not_acquired requires empty ledger state"):
            build_ledger(benefit(), opendart(), prior, b"b", b"d")

    def test_not_acquired_previous_rejects_unmatched(self):
        prior = empty_previous()
        prior["unmatched"] = [{"kind": "benefit", "canonicalCompanyId": "KR-BIZ-9000000001"}]
        with self.assertRaisesRegex(IdentityError, "not_acquired requires empty ledger state"):
            build_ledger(benefit(), opendart(), prior, b"b", b"d")

    def test_previous_generated_provenance_rejects_schema_and_mode_mismatches(self):
        prior = build_ledger(benefit(company()), opendart(dart(businessRegistrationNumber="9000000001")), empty_previous(), b"prior-benefit", b"prior-dart")
        mutations = []
        value = copy.deepcopy(prior); value["generatedFrom"]["compilationMode"] = "production"; mutations.append(value)
        value = copy.deepcopy(prior); value["generatedFrom"]["benefit"]["mode"] = "production"; mutations.append(value)
        value = copy.deepcopy(prior); value["generatedFrom"]["benefit"]["sourceId"] = "domestic-search-index-v1"; mutations.append(value)
        value = copy.deepcopy(prior); del value["generatedFrom"]["opendart"]["fixtureKind"]; mutations.append(value)
        value = copy.deepcopy(prior); value["generatedFrom"]["opendart"]["extra"] = True; mutations.append(value)
        value = copy.deepcopy(prior); value["linked"][0]["sourceReceipt"]["fixtureKind"] = "production"; value["linked"][0]["sourceReceipt"]["mode"] = "production"; mutations.append(value)
        value = copy.deepcopy(prior); value["fixtureKind"] = "synthetic"; value["generatedFrom"]["compilationMode"] = "production"
        for source in ("benefit", "opendart"):
            value["generatedFrom"][source]["fixtureKind"] = "production"; value["generatedFrom"][source]["mode"] = "production"
        value["generatedFrom"]["benefit"]["sourceId"] = "domestic-search-index-v1"
        value["linked"][0]["sourceReceipt"]["fixtureKind"] = "production"; value["linked"][0]["sourceReceipt"]["mode"] = "production"; mutations.append(value)
        for mutation in mutations:
            with self.subTest(mutation=mutation), self.assertRaises(IdentityError):
                build_ledger(benefit(), opendart(), mutation, b"b", b"d")

    def test_previous_compilation_mode_must_exactly_match_current_mode(self):
        synthetic_prior = build_ledger(benefit(), opendart(), empty_previous(), b"prior-b", b"prior-d")
        production_prior = build_ledger(
            benefit(mode="production"), opendart(mode="production"), empty_previous(),
            b"prior-production-b", b"prior-production-d", True,
        )
        for accepted in (False, True):
            with self.subTest(current="synthetic", previous="production", accepted=accepted):
                with self.assertRaisesRegex(IdentityError, "previous compilation mode mismatch"):
                    build_ledger(benefit(), opendart(), production_prior, b"b", b"d", accepted)
        with self.assertRaises(IdentityError):
            build_ledger(benefit(mode="production"), opendart(mode="production"), synthetic_prior, b"b", b"d")
        with self.assertRaisesRegex(IdentityError, "previous compilation mode mismatch"):
            build_ledger(benefit(mode="production"), opendart(mode="production"), synthetic_prior, b"b", b"d", True)

        self.assertEqual("synthetic", build_ledger(benefit(), opendart(), synthetic_prior, b"b", b"d")["generatedFrom"]["compilationMode"])
        with self.assertRaisesRegex(IdentityError, "production input requires explicit acceptance"):
            build_ledger(benefit(mode="production"), opendart(mode="production"), production_prior, b"b", b"d")
        self.assertEqual(
            "production",
            build_ledger(benefit(mode="production"), opendart(mode="production"), production_prior, b"b", b"d", True)["generatedFrom"]["compilationMode"],
        )

    def test_previous_linked_receipt_must_match_previous_and_current_mode_and_source(self):
        prior = build_ledger(
            benefit(company()), opendart(dart(businessRegistrationNumber="9000000001")),
            empty_previous(), b"prior-b", b"prior-d",
        )
        for key, value in (("fixtureKind", "production"), ("mode", "production"), ("sourceId", "other-source")):
            malformed = copy.deepcopy(prior)
            malformed["linked"][0]["sourceReceipt"][key] = value
            with self.subTest(key=key), self.assertRaises(IdentityError):
                build_ledger(benefit(), opendart(), malformed, b"b", b"d", True)

    def test_input_order_does_not_change_output(self):
        companies = [company(), company("KR-BIZ-9000000002", "가상둘")]
        darts = [dart(businessRegistrationNumber="9000000001"), dart("90000002", "가상둘", businessRegistrationNumber="9000000002")]
        one = build_ledger(benefit(*companies), opendart(*darts), empty_previous(), b"same-b", b"same-d")
        two = build_ledger(benefit(*reversed(companies)), opendart(*reversed(darts)), empty_previous(), b"same-b", b"same-d")
        self.assertEqual(one, two)

    def test_reordered_prior_quarantines_have_byte_identical_canonical_output(self):
        first = {"canonicalCompanyIds": ["KR-BIZ-9000000002", "KR-BIZ-9000000001"], "corpCodes": ["90000002", "90000001"], "reason": "z-history", "evidence": ["stockCode:900002", "stockCode:900001"]}
        second = {"canonicalCompanyIds": ["KR-BIZ-9000000003"], "corpCodes": ["90000003"], "reason": "a-history", "evidence": ["businessRegistrationNumber:9000000003"]}
        prior_one = build_ledger(benefit(), opendart(), empty_previous(), b"prior-b", b"prior-d")
        prior_one["quarantined"] = [first, second]
        prior_two = copy.deepcopy(prior_one)
        prior_two["quarantined"] = [
            {key: list(reversed(value)) if isinstance(value, list) else value for key, value in item.items()}
            for item in reversed(prior_one["quarantined"])
        ]
        one = compile_ledger(benefit(), opendart(), prior_one, b"same-b", b"same-d", "4" * 64)
        two = compile_ledger(benefit(), opendart(), prior_two, b"same-b", b"same-d", "4" * 64)
        one_bytes = (json.dumps(one, ensure_ascii=False, indent=2, separators=(",", ": ")) + "\n").encode()
        two_bytes = (json.dumps(two, ensure_ascii=False, indent=2, separators=(",", ": ")) + "\n").encode()
        self.assertEqual(hashlib.sha256(one_bytes).hexdigest(), hashlib.sha256(two_bytes).hexdigest())
        self.assertEqual(one_bytes, two_bytes)

    def test_recursive_object_key_and_set_array_reordering_is_byte_identical(self):
        benefits = benefit(company(aliases=["Zeta", "가상", "Alpha"], identifiers={"stockCode": "900001", "businessRegistrationNumber": "9000000001"}))
        darts = opendart(dart(stockCode="900001", businessRegistrationNumber="9000000001"))
        prior = generated_previous()
        prior["quarantined"] = [{
            "canonicalCompanyIds": ["KR-BIZ-9000000003", "KR-BIZ-9000000002"],
            "corpCodes": ["90000003", "90000002"],
            "reason": "history",
            "evidence": ["stockCode:900003", "stockCode:900002"],
        }]

        def reverse_objects(value):
            if isinstance(value, dict):
                return {key: reverse_objects(item) for key, item in reversed(list(value.items()))}
            if isinstance(value, list):
                return [reverse_objects(item) for item in value]
            return value

        reordered_benefits = reverse_objects(benefits)
        reordered_benefits["companies"][0]["aliases"].reverse()
        reordered_darts = reverse_objects(darts)  # Includes sourceReceipt key order.
        reordered_prior = reverse_objects(prior)
        for key in ("canonicalCompanyIds", "corpCodes", "evidence"):
            reordered_prior["quarantined"][0][key].reverse()

        pin = "0" * 64
        one = compile_ledger(benefits, darts, prior, b"ignored-one", b"ignored-two", pin)
        two = compile_ledger(reordered_benefits, reordered_darts, reordered_prior, b"different-object-order", b"different-receipt-order", pin)
        one_bytes = company_identity.serialize_ledger(one)
        two_bytes = company_identity.serialize_ledger(two)
        self.assertEqual(one_bytes, two_bytes)
        self.assertEqual(hashlib.sha256(one_bytes).digest(), hashlib.sha256(two_bytes).digest())

    def test_distinct_alias_content_changes_canonical_digest(self):
        first = benefit(company(aliases=["same"]))
        second = benefit(company(aliases=["different"]))
        darts = opendart(dart(businessRegistrationNumber="9000000001"))
        one = compile_ledger(first, darts, empty_previous(), b"first", b"dart", "1" * 64)
        two = compile_ledger(second, darts, empty_previous(), b"second", b"dart", "1" * 64)
        self.assertNotEqual(hashlib.sha256(company_identity.serialize_ledger(one)).digest(), hashlib.sha256(company_identity.serialize_ledger(two)).digest())

    def test_generated_candidate_records_exact_previous_ledger_pin(self):
        pin = "2" * 64
        result = compile_ledger(benefit(), opendart(), empty_previous(), b"b", b"d", pin)
        self.assertEqual({"sha256": pin}, result["generatedFrom"]["previousLedger"])

    def test_generated_previous_requires_parent_pin_schema(self):
        prior = generated_previous()
        del prior["generatedFrom"]["previousLedger"]
        with self.assertRaises(IdentityError):
            compile_ledger(benefit(), opendart(), prior, b"b", b"d", "3" * 64)

    def test_rejects_duplicate_json_keys_and_oversize(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get("TMPDIR")) as td:
            path = Path(td) / "bad.json"
            path.write_text('{"schemaVersion":"x","schemaVersion":"y"}', encoding="utf-8")
            with self.assertRaisesRegex(IdentityError, "duplicate JSON key"):
                load_json(path, "benefit")
            path.write_bytes(b" " * (16 * 1024 * 1024 + 1))
            with self.assertRaisesRegex(IdentityError, "size limit"):
                load_json(path, "benefit")

    def test_schema_rejects_extra_missing_wrong_malformed_whitespace_control_and_duplicates(self):
        mutations = []
        base_b = benefit(company())
        x = copy.deepcopy(base_b); x["extra"] = 1; mutations.append(x)
        x = copy.deepcopy(base_b); del x["companies"][0]["legalName"]; mutations.append(x)
        x = copy.deepcopy(base_b); x["companies"][0]["aliases"] = "bad"; mutations.append(x)
        x = copy.deepcopy(base_b); x["companies"][0]["canonicalCompanyId"] = "KR-BIZ-123"; mutations.append(x)
        x = copy.deepcopy(base_b); x["companies"][0]["legalName"] += " "; mutations.append(x)
        x = copy.deepcopy(base_b); x["companies"][0]["legalName"] += "\u0001"; mutations.append(x)
        x = copy.deepcopy(base_b); x["companies"][0]["legalName"] += "\u0080"; mutations.append(x)
        x = benefit(company(), company()); mutations.append(x)
        for mutation in mutations:
            with self.subTest(mutation=mutation):
                with self.assertRaises(IdentityError):
                    build_ledger(mutation, opendart(), empty_previous(), b"b", b"d")
        bad_date = opendart(dart()); bad_date["companies"][0]["modifyDate"] = "20261301"
        with self.assertRaises(IdentityError):
            build_ledger(benefit(), bad_date, empty_previous(), b"b", b"d")

    def test_canonical_id_is_only_corresponding_typed_strong_id(self):
        result = build_ledger(benefit(company(identifiers={})), opendart(dart(businessRegistrationNumber="9000000001")), empty_previous(), b"b", b"d")
        self.assertEqual("KR-BIZ-9000000001", result["linked"][0]["canonicalCompanyId"])
        crn = company("KR-CRN-9000000000002", identifiers={})
        result = build_ledger(benefit(crn), opendart(dart(corporateRegistrationNumber="9000000000002")), empty_previous(), b"b", b"d")
        self.assertEqual(1, len(result["linked"]))

    def test_canonical_typed_identifier_contradictions_are_rejected(self):
        contradictions = [
            company(identifiers={"businessRegistrationNumber": "9000000002"}),
            company("KR-CRN-9000000000002", identifiers={"corporateRegistrationNumber": "9000000000003"}),
        ]
        for item in contradictions:
            with self.subTest(item=item), self.assertRaisesRegex(IdentityError, "canonical typed identifier contradiction"):
                build_ledger(benefit(item), opendart(), empty_previous(), b"b", b"d")

    def test_prior_quarantine_is_an_authoritative_strong_id_tombstone(self):
        prior = generated_previous()
        tombstone = {"canonicalCompanyIds": ["KR-BIZ-9000000099"], "corpCodes": ["90000099"], "reason": "conflicting_shared_strong_identifiers", "evidence": ["businessRegistrationNumber:9000000001!=9000000002"]}
        prior["quarantined"] = [tombstone]
        result = build_ledger(
            benefit(company()),
            opendart(dart(businessRegistrationNumber="9000000001")),
            prior, b"b", b"d",
        )
        self.assertIn(tombstone, result["quarantined"])
        self.assertTrue(any(item["canonicalCompanyIds"] == ["KR-BIZ-9000000001"] and item["corpCodes"] == ["90000001"] for item in result["quarantined"]))
        self.assertEqual([[], [], []], [result[k] for k in ("linked", "reviewCandidates", "unmatched")])

    def test_prior_quarantine_inherits_strong_ids_from_prior_link(self):
        prior = generated_previous()
        prior["linked"] = [{"canonicalCompanyId": "KR-BIZ-9000000001", "legalName": "과거회사", "aliases": [], "identifiers": {"businessRegistrationNumber": "9000000001"}, "corpCode": "90000099", "corpName": "과거회사", "modifyDate": "20250101", "sourceReceipt": {"fixtureKind": "synthetic", "sourceId": "opendart-employees", "mode": "synthetic"}}]
        tombstone = {"canonicalCompanyIds": ["KR-BIZ-9000000001"], "corpCodes": ["90000099"], "reason": "previous_binding_conflict", "evidence": []}
        prior["quarantined"] = [tombstone]
        current = company("KR-CRN-9000000000002", identifiers={"businessRegistrationNumber": "9000000001"})
        result = build_ledger(benefit(current), opendart(dart(businessRegistrationNumber="9000000001")), prior, b"b", b"d")
        self.assertEqual([[], [], []], [result[k] for k in ("linked", "reviewCandidates", "unmatched")])
        self.assertEqual(1, sum(item == tombstone for item in result["quarantined"]))

    def test_prior_review_candidate_is_resolved_or_quarantined_not_retained(self):
        prior = generated_previous()
        prior["reviewCandidates"] = [{"canonicalCompanyId": "KR-BIZ-9000000001", "corpCode": "90000001", "legalName": "가상새벽 주식회사", "corpName": "(주)가상새벽", "normalizedName": "가상새벽", "nameNormalizationMethod": "unicode_nfkc_remove_fixed_corporate_designators_and_ascii_space_v1", "status": "review_required"}]
        resolved = build_ledger(benefit(company()), opendart(dart(businessRegistrationNumber="9000000001")), prior, b"b", b"d")
        self.assertEqual(1, len(resolved["linked"]))
        self.assertEqual([], resolved["reviewCandidates"])

        conflict = build_ledger(benefit(company()), opendart(dart("90000002", businessRegistrationNumber="9000000001")), prior, b"b", b"d")
        self.assertEqual([], conflict["linked"])
        self.assertEqual([], conflict["reviewCandidates"])
        self.assertEqual("previous_review_resolution_conflict", conflict["quarantined"][0]["reason"])

    def test_empty_normalized_name_never_becomes_a_candidate(self):
        result = build_ledger(benefit(company(name="(주)", identifiers={})), opendart(dart(name="주식회사")), empty_previous(), b"b", b"d")
        self.assertEqual([], result["reviewCandidates"])
        self.assertEqual(
            [{"kind": "benefit", "canonicalCompanyId": "KR-BIZ-9000000001"}, {"kind": "opendart", "corpCode": "90000001"}],
            result["unmatched"],
        )

    def test_review_candidate_cartesian_product_is_capped_before_materialization(self):
        benefits = [company(f"KR-BIZ-{9000000000 + index:010d}", "공통", identifiers={}) for index in range(1, 102)]
        darts = [dart(f"{90000000 + index:08d}", "공통") for index in range(1, 101)]
        with self.assertRaisesRegex(IdentityError, "review candidate limit exceeded"):
            build_ledger(benefit(*benefits), opendart(*darts), empty_previous(), b"b", b"d")

    def test_review_candidate_cartesian_product_accepts_exact_cap(self):
        benefits = [company(f"KR-BIZ-{9000000000 + index:010d}", "경계", identifiers={}) for index in range(1, 101)]
        darts = [dart(f"{90000000 + index:08d}", "경계") for index in range(1, 101)]
        result = build_ledger(benefit(*benefits), opendart(*darts), empty_previous(), b"b", b"d")
        self.assertEqual(10_000, len(result["reviewCandidates"]))

    def test_prior_review_candidate_cap_is_validated_and_exact_pair_is_not_recounted(self):
        candidate = {"canonicalCompanyId": "KR-BIZ-9000000001", "corpCode": "90000001", "legalName": "공통", "corpName": "공통", "normalizedName": "공통", "nameNormalizationMethod": company_identity.NORMALIZATION, "status": "review_required"}
        prior = generated_previous()
        prior["reviewCandidates"] = [dict(candidate, canonicalCompanyId=f"KR-BIZ-{9000000000 + index:010d}", corpCode=f"{90000000 + index:08d}") for index in range(1, 10_002)]
        with self.assertRaisesRegex(IdentityError, "review candidate limit exceeded"):
            build_ledger(benefit(), opendart(), prior, b"b", b"d")

        prior["reviewCandidates"] = [candidate]
        result = build_ledger(benefit(company(name="공통", identifiers={})), opendart(dart(name="공통")), prior, b"b", b"d")
        self.assertEqual([candidate], result["reviewCandidates"])

    def test_duplicate_typed_ids_quarantine_each_side_and_graph_chain(self):
        b = benefit(
            company("KR-BIZ-9000000001", "하나", identifiers={"businessRegistrationNumber": "9000000001", "stockCode": "900001"}),
            company("KR-BIZ-9000000002", "둘", identifiers={"businessRegistrationNumber": "9000000002", "stockCode": "900001"}),
            company("KR-BIZ-9000000003", "셋", identifiers={"businessRegistrationNumber": "9000000003", "stockCode": "900003"}),
        )
        d = opendart(
            dart("90000001", businessRegistrationNumber="9000000002", stockCode="900003"),
            dart("90000002", businessRegistrationNumber="9000000003"),
            dart("90000003", businessRegistrationNumber="9000000003"),
        )
        result = build_ledger(b, d, empty_previous(), b"b", b"d")
        quarantined_cids = {cid for item in result["quarantined"] for cid in item["canonicalCompanyIds"]}
        quarantined_codes = {code for item in result["quarantined"] for code in item["corpCodes"]}
        self.assertEqual(set(bc["canonicalCompanyId"] for bc in b["companies"]), quarantined_cids)
        self.assertEqual(set(dc["corpCode"] for dc in d["companies"]), quarantined_codes)
        self.assertEqual([[], [], []], [result[key] for key in ("linked", "reviewCandidates", "unmatched")])

    def test_identifier_types_never_connect(self):
        result = build_ledger(
            benefit(company(identifiers={"businessRegistrationNumber": "9000000001"})),
            opendart(dart(stockCode="000001")), empty_previous(), b"b", b"d",
        )
        self.assertEqual([], result["linked"])
        self.assertEqual([], result["quarantined"])

    def test_receipts_are_exact_and_bound_to_opendart_source_mode(self):
        mutations = []
        for key, value in (("sourceId", "unrelated"), ("fixtureKind", "production"), ("mode", "production")):
            item = dart()
            item["sourceReceipt"][key] = value
            mutations.append(item)
        extra = dart(); extra["sourceReceipt"]["raw"] = "forbidden"; mutations.append(extra)
        for item in mutations:
            with self.subTest(item=item), self.assertRaises(IdentityError):
                build_ledger(benefit(), opendart(item), empty_previous(), b"b", b"d")

    def test_mixed_input_modes_always_reject_with_or_without_acceptance(self):
        cases = (
            (benefit(mode="production"), opendart()),
            (benefit(), opendart(mode="production")),
        )
        for accepted in (False, True):
            for benefits, darts in cases:
                with self.subTest(accepted=accepted, benefit=benefits["mode"], opendart=darts["mode"]):
                    with self.assertRaisesRegex(IdentityError, "input mode mismatch"):
                        build_ledger(benefits, darts, empty_previous(), b"b", b"d", accepted)

    def test_both_production_inputs_require_acceptance_and_record_exact_provenance(self):
        benefits = benefit(mode="production")
        darts = opendart(dart(mode="production"), mode="production")
        with self.assertRaisesRegex(IdentityError, "production input requires explicit acceptance"):
            build_ledger(benefits, darts, empty_previous(), b"benefit-production", b"dart-production")
        result = build_ledger(benefits, darts, empty_previous(), b"benefit-production", b"dart-production", True)
        self.assertEqual("production", result["generatedFrom"]["compilationMode"])
        self.assertEqual(
            {
                "sourceId": "domestic-search-index-v1", "fixtureKind": "production", "mode": "production",
                "sha256": hashlib.sha256(company_identity.canonical_source_bytes(benefits)).hexdigest(), "count": 0,
            },
            result["generatedFrom"]["benefit"],
        )
        self.assertEqual(
            {
                "sourceId": "opendart-employees", "fixtureKind": "production", "mode": "production",
                "sha256": hashlib.sha256(company_identity.canonical_source_bytes(darts)).hexdigest(), "count": 1,
            },
            result["generatedFrom"]["opendart"],
        )

    def test_both_synthetic_inputs_record_exact_provenance(self):
        result = build_ledger(benefit(), opendart(), empty_previous(), b"benefit-synthetic", b"dart-synthetic")
        self.assertEqual("synthetic", result["generatedFrom"]["compilationMode"])
        self.assertEqual(
            {"sourceId": "synthetic-benefit-identities-golden-v1", "fixtureKind": "synthetic", "mode": "synthetic", "sha256": hashlib.sha256(company_identity.canonical_source_bytes(benefit())).hexdigest(), "count": 0},
            result["generatedFrom"]["benefit"],
        )
        self.assertEqual(
            {"sourceId": "opendart-employees", "fixtureKind": "synthetic", "mode": "synthetic", "sha256": hashlib.sha256(company_identity.canonical_source_bytes(opendart())).hexdigest(), "count": 0},
            result["generatedFrom"]["opendart"],
        )

    def test_envelope_modes_and_source_ids_are_exact(self):
        mutations = []
        for make, key, value in (
            (benefit, "mode", "production"),
            (opendart, "mode", "production"),
            (benefit, "sourceId", "unexpected-benefit-source"),
            (opendart, "sourceId", "unexpected-opendart-source"),
        ):
            envelope = make(); envelope[key] = value; mutations.append(envelope)
        for envelope in mutations:
            benefits, darts = (envelope, opendart()) if envelope["schemaVersion"].startswith("benefit") else (benefit(), envelope)
            with self.subTest(envelope=envelope), self.assertRaises(IdentityError):
                build_ledger(benefits, darts, empty_previous(), b"b", b"d", True)

    def test_rejects_unsafe_unicode_json_depth_and_sanitizes_decode_errors(self):
        for unsafe in ("\u202e", "\ue000", "\ud800", "\u2028", "\u2029"):
            with self.subTest(unsafe=repr(unsafe)), self.assertRaises(IdentityError):
                build_ledger(benefit(company(name="가상" + unsafe)), opendart(), empty_previous(), b"b", b"d")
        with tempfile.TemporaryDirectory(dir=os.environ.get("TMPDIR")) as td:
            path = Path(td) / "private-secret.json"
            path.write_text("[" * 33 + "0" + "]" * 33, encoding="utf-8")
            with self.assertRaisesRegex(IdentityError, "JSON nesting limit exceeded"):
                load_json(path, "input")
            secret = "DO_NOT_LEAK_THIS_KEY"
            path.write_text('{"' + secret + '":1,"' + secret + '":2}', encoding="utf-8")
            with self.assertRaises(IdentityError) as caught:
                load_json(path, "input")
            self.assertEqual("input: duplicate JSON key", str(caught.exception))
            path.write_bytes(b'{"secret":"\xff"}')
            with self.assertRaises(IdentityError) as caught:
                load_json(path, "input")
            self.assertEqual("input: invalid JSON", str(caught.exception))

    def test_schema_checks_alias_and_quarantine_evidence_element_types_before_sets(self):
        malformed_benefit = benefit(company(aliases=[{"secret": "value"}]))
        with self.assertRaises(IdentityError):
            build_ledger(malformed_benefit, opendart(), empty_previous(), b"b", b"d")
        prior = empty_previous()
        prior["quarantined"] = [{"canonicalCompanyIds": ["KR-BIZ-9000000001"], "corpCodes": [], "reason": "history", "evidence": [["not", "hashable"]]}]
        with self.assertRaises(IdentityError):
            build_ledger(benefit(), opendart(), prior, b"b", b"d")

    def test_prior_receipt_requires_exact_opendart_source_and_consistent_mode(self):
        base = {"canonicalCompanyId": "KR-BIZ-9000000001", "legalName": "가상", "aliases": [], "identifiers": {"businessRegistrationNumber": "9000000001"}, "corpCode": "90000001", "corpName": "가상", "modifyDate": "20250101"}
        receipts = (
            {"fixtureKind": "synthetic", "sourceId": "wrong", "mode": "synthetic"},
            {"fixtureKind": "synthetic", "sourceId": "opendart-employees", "mode": "production"},
        )
        for receipt in receipts:
            prior = empty_previous(); prior["linked"] = [dict(base, sourceReceipt=receipt)]
            with self.subTest(receipt=receipt), self.assertRaises(IdentityError):
                build_ledger(benefit(), opendart(), prior, b"b", b"d")

    def test_four_thousand_isolated_records_compile_near_linearly(self):
        count = 4_000
        benefits = [company(f"KR-BIZ-{9100000000 + index:010d}", f"혜택{index}", identifiers={}) for index in range(count)]
        darts = [dart(f"{91000000 + index:08d}", f"공시{index}") for index in range(count)]
        started = time.monotonic()
        result = build_ledger(benefit(*benefits), opendart(*darts), empty_previous(), b"b", b"d")
        elapsed = time.monotonic() - started
        self.assertEqual(count * 2, len(result["unmatched"]))
        self.assertLess(elapsed, 5.0)

    def test_large_ambiguous_component_is_linear_and_evidence_cap_fails_closed(self):
        count = 2_000
        benefits = [company(f"KR-BIZ-{9200000000 + index:010d}", f"충돌{index}", identifiers={"stockCode": "920001"}) for index in range(count)]
        started = time.monotonic()
        with self.assertRaisesRegex(IdentityError, "quarantine evidence limit exceeded"):
            build_ledger(benefit(*benefits), opendart(dart(stockCode="920001")), empty_previous(), b"b", b"d")
        self.assertLess(time.monotonic() - started, 3.0)

    def test_output_sets_are_mutually_disjoint_after_new_quarantine(self):
        result = build_ledger(
            benefit(company("KR-BIZ-9000000001", "공통", identifiers={"businessRegistrationNumber": "9000000001", "stockCode": "900001"}), company("KR-BIZ-9000000002", "공통", identifiers={"businessRegistrationNumber": "9000000002", "stockCode": "900002"})),
            opendart(dart(businessRegistrationNumber="9000000001", stockCode="900002")),
            empty_previous(), b"b", b"d",
        )
        linked_cids = {x["canonicalCompanyId"] for x in result["linked"]}
        review_cids = {x["canonicalCompanyId"] for x in result["reviewCandidates"]}
        quarantine_cids = {cid for x in result["quarantined"] for cid in x["canonicalCompanyIds"]}
        unmatched_cids = {x["canonicalCompanyId"] for x in result["unmatched"] if x["kind"] == "benefit"}
        self.assertEqual(sum(map(len, (linked_cids, review_cids, quarantine_cids, unmatched_cids))), len(linked_cids | review_cids | quarantine_cids | unmatched_cids))
        linked_codes = {x["corpCode"] for x in result["linked"]}
        review_codes = {x["corpCode"] for x in result["reviewCandidates"]}
        quarantine_codes = {code for x in result["quarantined"] for code in x["corpCodes"]}
        unmatched_codes = {x["corpCode"] for x in result["unmatched"] if x["kind"] == "opendart"}
        self.assertEqual(sum(map(len, (linked_codes, review_codes, quarantine_codes, unmatched_codes))), len(linked_codes | review_codes | quarantine_codes | unmatched_codes))

    def test_candidate_writer_is_exclusive_and_never_touches_existing_paths(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get("TMPDIR")) as td:
            base = Path(td)
            output = base / "ledger.json"
            output.write_bytes(b"foreign bytes")
            with self.assertRaisesRegex(IdentityError, "candidate output exists"):
                company_identity._write_candidate(output, b"new bytes")
            self.assertEqual(b"foreign bytes", output.read_bytes())
            target = base / "target.json"
            target.write_bytes(b"protected")
            output.unlink()
            output.symlink_to(target)
            with self.assertRaisesRegex(IdentityError, "candidate output exists"):
                company_identity._write_candidate(output, b"forbidden")
            self.assertEqual(b"protected", target.read_bytes())
            output.unlink()
            os.link(target, output)
            with self.assertRaisesRegex(IdentityError, "candidate output exists"):
                company_identity._write_candidate(output, b"forbidden")
            self.assertEqual(b"protected", target.read_bytes())

    def test_candidate_writer_prelink_faults_leave_no_output_or_residue(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get("TMPDIR")) as td:
            base = Path(td)
            faults = (
                ("write", company_identity.os, "write"),
                ("file_sync", company_identity.os, "fdatasync"),
                ("chmod", company_identity.os, "fchmod"),
                ("link", company_identity, "_link_tmpfile"),
            )
            for fault, owner, attribute in faults:
                with self.subTest(fault=fault):
                    output = base / f"{fault}.json"
                    with mock.patch.object(owner, attribute, side_effect=OSError("injected")):
                        with self.assertRaisesRegex(IdentityError, "candidate output failed"):
                            company_identity._write_candidate(output, b"new bytes")
                    self.assertFalse(output.exists())
                    self.assertEqual([], list(base.glob(f".{output.name}.*")))

    def test_candidate_link_is_commit_point_and_close_fault_does_not_false_fail(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get("TMPDIR")) as td:
            output = Path(td) / "ledger.json"
            real_close = os.close
            calls = 0
            def close(fd):
                nonlocal calls
                calls += 1
                real_close(fd)
                raise OSError("injected close failure")
            with mock.patch.object(company_identity.os, "close", side_effect=close):
                company_identity._write_candidate(output, b"new bytes")
            self.assertGreaterEqual(calls, 1)
            self.assertEqual(b"new bytes", output.read_bytes())
            self.assertEqual(0o644, stat.S_IMODE(output.stat().st_mode))

    def test_candidate_writer_rejects_symlink_ancestors_and_oversized_payload(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get("TMPDIR")) as td:
            base = Path(td)
            real = base / "real"; real.mkdir()
            alias = base / "alias"; alias.symlink_to(real, target_is_directory=True)
            with self.assertRaisesRegex(IdentityError, "output ancestor"):
                company_identity._write_candidate(alias / "ledger.json", b"x")
            with self.assertRaisesRegex(IdentityError, "output size limit exceeded"):
                company_identity._write_candidate(real / "ledger.json", b"x" * (16 * 1024 * 1024 + 1))
            self.assertEqual([], list(real.iterdir()))

    def test_candidate_writer_has_no_pathname_replacement_or_cleanup_primitives(self):
        source = SCRIPT.read_text(encoding="utf-8")
        writer = source[source.index("def _write_candidate"):source.index("def main")]
        for forbidden in ("os.replace", "os.rename", "os.unlink", "tempfile", ".tmp.", ".bak."):
            self.assertNotIn(forbidden, writer)
        self.assertNotIn("fsync(directory", writer)

    def test_fixtures_are_synthetic_and_production_ledger_is_honestly_empty(self):
        fixture_files = sorted(FIXTURES.glob("*.json"))
        self.assertGreaterEqual(len(fixture_files), 3)
        forbidden = ("crtfc_key", '"status"', '"message"', '"list"')
        for path in fixture_files + [PRODUCTION]:
            text = path.read_text(encoding="utf-8")
            self.assertFalse(any(token in text.lower() for token in ("crtfc_key", "api_key", "apikey")))
            self.assertNotIn("/home/", text)
            value = json.loads(text)
            if path != PRODUCTION:
                self.assertEqual("synthetic", value["fixtureKind"])
        ledger = json.loads(PRODUCTION.read_text(encoding="utf-8"))
        self.assertEqual("not_acquired", ledger["generatedFrom"]["status"])
        self.assertEqual([[], [], [], []], [ledger[k] for k in ("linked", "reviewCandidates", "quarantined", "unmatched")])

    def test_cli_writes_only_an_absent_candidate_and_existing_output_is_untouched(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get("TMPDIR")) as td:
            base = Path(td)
            paths = {name: base / f"{name}.json" for name in ("benefit", "opendart", "previous")}
            values = {"benefit": benefit(company()), "opendart": opendart(dart(businessRegistrationNumber="9000000001")), "previous": empty_previous()}
            for name, path in paths.items():
                path.write_text(json.dumps(values[name], ensure_ascii=False), encoding="utf-8")
            output = base / "ledger-candidate.json"
            command = add_previous_pin(["python3", str(SCRIPT), "--benefit-companies", str(paths["benefit"]), "--opendart-companies", str(paths["opendart"]), "--previous-ledger", str(paths["previous"]), "--output", str(output)], paths["previous"])
            completed = subprocess.run(command, cwd=ROOT, text=True, capture_output=True)
            self.assertEqual(0, completed.returncode, completed.stderr)
            raw = output.read_bytes()
            self.assertTrue(raw.endswith(b"\n"))
            second = subprocess.run(command, cwd=ROOT, text=True, capture_output=True)
            self.assertEqual(1, second.returncode)
            self.assertEqual("company-identity: compilation-failed\n", second.stderr)
            self.assertEqual(raw, output.read_bytes())

    def test_two_concurrent_cli_writers_commit_exactly_one_complete_candidate(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get("TMPDIR")) as td:
            base = Path(td)
            paths = {name: base / f"{name}.json" for name in ("benefit", "opendart", "previous")}
            values = {"benefit": benefit(company()), "opendart": opendart(dart(businessRegistrationNumber="9000000001")), "previous": empty_previous()}
            for name, path in paths.items():
                path.write_text(json.dumps(values[name], ensure_ascii=False), encoding="utf-8")
            output = base / "ledger-candidate.json"
            command = add_previous_pin(["python3", str(SCRIPT), "--benefit-companies", str(paths["benefit"]), "--opendart-companies", str(paths["opendart"]), "--previous-ledger", str(paths["previous"]), "--output", str(output)], paths["previous"])
            writers = [subprocess.Popen(command, cwd=ROOT, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE) for _ in range(2)]
            results = [writer.communicate(timeout=15) + (writer.returncode,) for writer in writers]
            self.assertEqual([0, 1], sorted(result[2] for result in results))
            self.assertEqual(1, len(json.loads(output.read_text(encoding="utf-8"))["linked"]))

    def test_cli_errors_are_fixed_and_never_leak_private_paths_or_residue_names(self):
        private = "/private/DO_NOT_LEAK/company-benefit.json"
        completed = subprocess.run(["python3", str(SCRIPT), "--benefit-companies", private, "--opendart-companies", private, "--previous-ledger", private, "--previous-ledger-sha256", "0" * 64, "--output", private], cwd=ROOT, text=True, capture_output=True)
        self.assertEqual(1, completed.returncode)
        self.assertEqual("company-identity: compilation-failed\n", completed.stderr)
        self.assertEqual("", completed.stdout)
        self.assertNotIn("private", completed.stderr)
        self.assertNotIn(".tmp.", completed.stderr)
        self.assertNotIn(".bak.", completed.stderr)

        with tempfile.TemporaryDirectory(dir=os.environ.get("TMPDIR")) as td:
            base = Path(td)
            malformed = benefit(company(aliases=[{"DO_NOT_LEAK": "secret"}]))
            paths = [base / name for name in ("benefit.json", "dart.json", "prior.json")]
            for path, value in zip(paths, (malformed, opendart(), empty_previous())):
                path.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")
            sanitized = subprocess.run(add_previous_pin(["python3", str(SCRIPT), "--benefit-companies", str(paths[0]), "--opendart-companies", str(paths[1]), "--previous-ledger", str(paths[2]), "--output", str(base / "candidate.json")], paths[2]), cwd=ROOT, text=True, capture_output=True)
            self.assertEqual(1, sanitized.returncode)
            self.assertEqual("company-identity: compilation-failed\n", sanitized.stderr)
            self.assertEqual("", sanitized.stdout)
            self.assertFalse((base / "candidate.json").exists())

    def test_cli_rejects_non_string_provenance_discriminators_without_traceback_or_leak(self):
        cases = (
            ("benefit-fixtureKind", "benefit", "fixtureKind"),
            ("benefit-mode", "benefit", "mode"),
            ("benefit-sourceId", "benefit", "sourceId"),
            ("opendart-fixtureKind", "opendart", "fixtureKind"),
            ("opendart-mode", "opendart", "mode"),
            ("opendart-sourceId", "opendart", "sourceId"),
            ("receipt-fixtureKind", "receipt", "fixtureKind"),
            ("receipt-mode", "receipt", "mode"),
            ("receipt-sourceId", "receipt", "sourceId"),
        )
        bad_values = ([], {}, None, 7)
        with tempfile.TemporaryDirectory(dir=os.environ.get("TMPDIR")) as td:
            base = Path(td)
            for case, target, key in cases:
                for index, bad in enumerate(bad_values):
                    benefits = benefit(company())
                    darts = opendart(dart(businessRegistrationNumber="9000000001"))
                    if target == "benefit":
                        benefits[key] = bad
                    elif target == "opendart":
                        darts[key] = bad
                    else:
                        darts["companies"][0]["sourceReceipt"][key] = bad
                    paths = {name: base / f"{case}-{index}-{name}.json" for name in ("benefit", "opendart", "previous")}
                    for name, value in (("benefit", benefits), ("opendart", darts), ("previous", empty_previous())):
                        paths[name].write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")
                    output = base / f"{case}-{index}-candidate.json"
                    completed = subprocess.run(add_previous_pin([
                        "python3", str(SCRIPT), "--benefit-companies", str(paths["benefit"]),
                        "--opendart-companies", str(paths["opendart"]), "--previous-ledger", str(paths["previous"]),
                        "--output", str(output),
                    ], paths["previous"]), cwd=ROOT, text=True, capture_output=True)
                    with self.subTest(case=case, bad=bad):
                        self.assertEqual(1, completed.returncode)
                        self.assertEqual("company-identity: compilation-failed\n", completed.stderr)
                        self.assertEqual("", completed.stdout)
                        self.assertNotIn(str(base), completed.stderr)
                        self.assertNotIn(repr(bad), completed.stderr)
                        self.assertNotIn("Traceback", completed.stderr)
                        self.assertFalse(output.exists())

    def test_generated_hashes_and_counts_are_exact(self):
        result = build_ledger(benefit(), opendart(), empty_previous(), b"benefit-bytes", b"dart-bytes")
        self.assertEqual(hashlib.sha256(company_identity.canonical_source_bytes(benefit())).hexdigest(), result["generatedFrom"]["benefit"]["sha256"])
        self.assertEqual(0, result["generatedFrom"]["opendart"]["count"])

    def test_cli_pin_is_required_strict_and_verified_before_prior_json_parse(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get("TMPDIR")) as td:
            base = Path(td)
            paths = {name: base / f"{name}.json" for name in ("benefit", "opendart", "previous")}
            for name, value in (("benefit", benefit()), ("opendart", opendart()), ("previous", empty_previous())):
                paths[name].write_bytes(canonical_json_bytes(value))
            output = base / "candidate.json"
            common = ["python3", str(SCRIPT), "--benefit-companies", str(paths["benefit"]), "--opendart-companies", str(paths["opendart"]), "--previous-ledger", str(paths["previous"]), "--output", str(output)]
            for pin_args in ([], ["--previous-ledger-sha256", "A" * 64], ["--previous-ledger-sha256", "g" * 64], ["--previous-ledger-sha256", "0" * 63]):
                completed = subprocess.run([*common, *pin_args], cwd=ROOT, text=True, capture_output=True)
                with self.subTest(pin_args=pin_args):
                    self.assertEqual(1, completed.returncode)
                    self.assertEqual("company-identity: compilation-failed\n", completed.stderr)
                    self.assertFalse(output.exists())

            paths["previous"].write_bytes(b"not-json-secret")
            completed = subprocess.run([*common, "--previous-ledger-sha256", "0" * 64], cwd=ROOT, text=True, capture_output=True)
            self.assertEqual("company-identity: compilation-failed\n", completed.stderr)
            self.assertFalse(output.exists())

    def test_cli_replacement_requires_new_pin_and_changes_parent_provenance(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get("TMPDIR")) as td:
            base = Path(td)
            benefit_path, dart_path, prior_path = (base / name for name in ("benefit.json", "dart.json", "prior.json"))
            benefit_path.write_bytes(canonical_json_bytes(benefit()))
            dart_path.write_bytes(canonical_json_bytes(opendart()))
            old_bytes = canonical_json_bytes(empty_previous())
            prior_path.write_bytes(old_bytes)
            old_pin = hashlib.sha256(old_bytes).hexdigest()
            common = ["python3", str(SCRIPT), "--benefit-companies", str(benefit_path), "--opendart-companies", str(dart_path), "--previous-ledger", str(prior_path)]
            old_output = base / "old.json"
            old_completed = subprocess.run([*common, "--previous-ledger-sha256", old_pin, "--output", str(old_output)], cwd=ROOT, text=True, capture_output=True)
            self.assertEqual(0, old_completed.returncode, old_completed.stderr)

            replacement = generated_previous()
            replacement_bytes = canonical_json_bytes(replacement)
            prior_path.write_bytes(replacement_bytes)
            rejected = base / "rejected.json"
            failed = subprocess.run([*common, "--previous-ledger-sha256", old_pin, "--output", str(rejected)], cwd=ROOT, text=True, capture_output=True)
            self.assertEqual(1, failed.returncode)
            self.assertFalse(rejected.exists())
            accepted = base / "accepted.json"
            new_pin = hashlib.sha256(replacement_bytes).hexdigest()
            completed = subprocess.run([*common, "--previous-ledger-sha256", new_pin, "--output", str(accepted)], cwd=ROOT, text=True, capture_output=True)
            self.assertEqual(0, completed.returncode, completed.stderr)
            old_candidate = json.loads(old_output.read_bytes())
            new_candidate = json.loads(accepted.read_bytes())
            self.assertEqual({"sha256": new_pin}, new_candidate["generatedFrom"]["previousLedger"])
            self.assertNotEqual(old_candidate["generatedFrom"], new_candidate["generatedFrom"])
            self.assertNotEqual(old_output.read_bytes(), accepted.read_bytes())
            self.assertNotEqual(old_pin, new_pin)


if __name__ == "__main__":
    unittest.main()
