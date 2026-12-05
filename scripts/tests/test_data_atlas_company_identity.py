import copy
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest import mock

from scripts.data_atlas import company_identity
from scripts.data_atlas.company_identity import IdentityError, build_ledger, load_json


ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts" / "data_atlas" / "company_identity.py"
FIXTURES = ROOT / "scripts" / "fixtures" / "data-atlas" / "opendart"
PRODUCTION = ROOT / "data" / "data-atlas" / "company-identity-ledger.json"


def benefit(*companies):
    return {"schemaVersion": "benefit-company-identities-v1", "fixtureKind": "synthetic", "sourceId": "synthetic-benefits-golden-v1", "companies": list(companies)}


def company(cid="KR-BIZ-9000000001", name="가상새벽 주식회사", aliases=None, identifiers=None):
    if identifiers is None:
        identifiers = {"businessRegistrationNumber": cid[-10:]}
    return {"canonicalCompanyId": cid, "legalName": name, "aliases": aliases or [], "identifiers": identifiers}


def dart(code="90000001", name="(주)가상새벽", **ids):
    value = {"corpCode": code, "corpName": name, "modifyDate": "20260101", "sourceReceipt": {"fixtureKind": "synthetic", "sourceId": "opendart-employees", "mode": "synthetic"}}
    value.update(ids)
    return value


def opendart(*companies):
    return {"schemaVersion": "opendart-company-identities-v1", "fixtureKind": "synthetic", "sourceId": "opendart-employees", "companies": list(companies)}


def empty_previous():
    return {"schemaVersion": "company-identity-ledger-v1", "generatedFrom": {"status": "not_acquired", "benefit": None, "opendart": None}, "linked": [], "reviewCandidates": [], "quarantined": [], "unmatched": []}


class CompanyIdentityTests(unittest.TestCase):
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
        self.assertEqual(["가상새벽 주식회사", "가상새벽", "(주)가상새벽"], result["linked"][0]["aliases"])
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
        prior = empty_previous()
        prior["linked"] = [{"canonicalCompanyId": "KR-BIZ-9000000001", "legalName": "가상새벽 주식회사", "aliases": ["옛가상명"], "identifiers": {"businessRegistrationNumber": "9000000001"}, "corpCode": "90000001", "corpName": "가상새벽", "modifyDate": "20250101", "sourceReceipt": {"fixtureKind": "synthetic", "sourceId": "old", "mode": "synthetic"}}]
        result = build_ledger(benefit(company(aliases=["새가상명"])), opendart(dart(businessRegistrationNumber="9000000001")), prior, b"b", b"d")
        self.assertEqual("KR-BIZ-9000000001", result["linked"][0]["canonicalCompanyId"])
        self.assertEqual(["옛가상명", "가상새벽 주식회사", "새가상명", "(주)가상새벽"], result["linked"][0]["aliases"])
        changed = opendart(dart("90000002", businessRegistrationNumber="9000000001"))
        moved = build_ledger(benefit(company()), changed, prior, b"b", b"d")
        self.assertEqual([], moved["linked"])
        self.assertEqual("previous_binding_conflict", moved["quarantined"][0]["reason"])

    def test_previous_review_and_quarantine_are_retained(self):
        prior = empty_previous()
        prior["reviewCandidates"] = [{"canonicalCompanyId": "KR-BIZ-9000000098", "corpCode": "90000098", "legalName": "가상전", "corpName": "가상전", "normalizedName": "가상전", "nameNormalizationMethod": "unicode_nfkc_remove_fixed_corporate_designators_and_ascii_space_v1", "status": "review_required"}]
        prior["quarantined"] = [{"canonicalCompanyIds": ["KR-BIZ-9000000099"], "corpCodes": ["90000099"], "reason": "cross_pointing_strong_identifiers", "evidence": []}]
        result = build_ledger(benefit(), opendart(), prior, b"b", b"d")
        self.assertEqual(prior["reviewCandidates"], result["reviewCandidates"])
        self.assertEqual(prior["quarantined"], result["quarantined"])

    def test_prior_link_cannot_silently_disappear(self):
        prior = empty_previous()
        prior["linked"] = [{"canonicalCompanyId": "KR-BIZ-9000000001", "legalName": "가상새벽 주식회사", "aliases": ["옛가상명"], "identifiers": {"businessRegistrationNumber": "9000000001"}, "corpCode": "90000001", "corpName": "가상새벽", "modifyDate": "20250101", "sourceReceipt": {"fixtureKind": "synthetic", "sourceId": "old", "mode": "synthetic"}}]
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

    def test_input_order_does_not_change_output(self):
        companies = [company(), company("KR-BIZ-9000000002", "가상둘")]
        darts = [dart(businessRegistrationNumber="9000000001"), dart("90000002", "가상둘", businessRegistrationNumber="9000000002")]
        one = build_ledger(benefit(*companies), opendart(*darts), empty_previous(), b"same-b", b"same-d")
        two = build_ledger(benefit(*reversed(companies)), opendart(*reversed(darts)), empty_previous(), b"same-b", b"same-d")
        self.assertEqual(one, two)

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
        prior = empty_previous()
        tombstone = {"canonicalCompanyIds": ["KR-BIZ-9000000099"], "corpCodes": ["90000099"], "reason": "conflicting_shared_strong_identifiers", "evidence": ["businessRegistrationNumber:9000000001!=9000000002"]}
        prior["quarantined"] = [tombstone]
        result = build_ledger(
            benefit(company()),
            opendart(dart(businessRegistrationNumber="9000000001")),
            prior, b"b", b"d",
        )
        self.assertEqual([tombstone], result["quarantined"])
        self.assertEqual([[], [], []], [result[k] for k in ("linked", "reviewCandidates", "unmatched")])

    def test_prior_quarantine_inherits_strong_ids_from_prior_link(self):
        prior = empty_previous()
        prior["linked"] = [{"canonicalCompanyId": "KR-BIZ-9000000001", "legalName": "과거회사", "aliases": [], "identifiers": {"businessRegistrationNumber": "9000000001"}, "corpCode": "90000099", "corpName": "과거회사", "modifyDate": "20250101", "sourceReceipt": {"fixtureKind": "synthetic", "sourceId": "old", "mode": "synthetic"}}]
        tombstone = {"canonicalCompanyIds": ["KR-BIZ-9000000001"], "corpCodes": ["90000099"], "reason": "previous_binding_conflict", "evidence": []}
        prior["quarantined"] = [tombstone]
        current = company("KR-CRN-9000000000002", identifiers={"businessRegistrationNumber": "9000000001"})
        result = build_ledger(benefit(current), opendart(dart(businessRegistrationNumber="9000000001")), prior, b"b", b"d")
        self.assertEqual([[], [], []], [result[k] for k in ("linked", "reviewCandidates", "unmatched")])
        self.assertEqual(1, sum(item == tombstone for item in result["quarantined"]))

    def test_prior_review_candidate_is_resolved_or_quarantined_not_retained(self):
        prior = empty_previous()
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

    def test_receipts_are_exact_and_bound_to_synthetic_opendart_source(self):
        mutations = []
        for key, value in (("sourceId", "unrelated"), ("fixtureKind", "production"), ("mode", "production")):
            item = dart()
            item["sourceReceipt"][key] = value
            mutations.append(item)
        extra = dart(); extra["sourceReceipt"]["raw"] = "forbidden"; mutations.append(extra)
        for item in mutations:
            with self.subTest(item=item), self.assertRaises(IdentityError):
                build_ledger(benefit(), opendart(item), empty_previous(), b"b", b"d")
        production = opendart(); production["fixtureKind"] = "production"
        with self.assertRaisesRegex(IdentityError, "production input requires explicit acceptance"):
            build_ledger(benefit(), production, empty_previous(), b"b", b"d")

    def test_rejects_unsafe_unicode_json_depth_and_sanitizes_decode_errors(self):
        for unsafe in ("\u202e", "\ue000", "\ud800"):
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

    def test_atomic_write_rolls_back_directory_fsync_failure_and_leaves_no_residue(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get("TMPDIR")) as td:
            base = Path(td)
            for had_old in (True, False):
                output = base / f"ledger-{had_old}.json"
                if had_old:
                    output.write_bytes(b"old bytes")
                real_fsync = os.fsync
                calls = 0
                def fail_installed_directory_fsync(fd):
                    nonlocal calls
                    calls += 1
                    if calls == (3 if had_old else 2):
                        raise OSError("injected directory fsync failure")
                    return real_fsync(fd)
                with mock.patch.object(company_identity.os, "fsync", side_effect=fail_installed_directory_fsync):
                    with self.assertRaisesRegex(IdentityError, "atomic output failed"):
                        company_identity._write_atomic(output, b"new bytes", set())
                if had_old:
                    self.assertEqual(b"old bytes", output.read_bytes())
                else:
                    self.assertFalse(output.exists())
                self.assertEqual([], [p.name for p in base.iterdir() if p.name.startswith(f".{output.name}.")])

    def test_atomic_write_preserves_old_bytes_for_all_precommit_faults(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get("TMPDIR")) as td:
            base = Path(td)
            for fault in ("write", "temp_fsync", "backup_fsync", "replace"):
                with self.subTest(fault=fault):
                    output = base / f"{fault}.json"
                    output.write_bytes(b"old bytes")
                    patches = []
                    if fault == "write":
                        real_fdopen = os.fdopen
                        class FailingWrite:
                            def __init__(self, fd, mode): self.handle = real_fdopen(fd, mode)
                            def __enter__(self): return self
                            def __exit__(self, *args): self.handle.close()
                            def write(self, _payload): raise OSError("injected write failure")
                        patches.append(mock.patch.object(company_identity.os, "fdopen", side_effect=FailingWrite))
                    elif fault in {"temp_fsync", "backup_fsync"}:
                        target = 1 if fault == "temp_fsync" else 2
                        real_fsync = os.fsync
                        calls = 0
                        def fail_fsync(fd):
                            nonlocal calls
                            calls += 1
                            if calls == target: raise OSError("injected fsync failure")
                            return real_fsync(fd)
                        patches.append(mock.patch.object(company_identity.os, "fsync", side_effect=fail_fsync))
                    else:
                        patches.append(mock.patch.object(company_identity.os, "replace", side_effect=OSError("injected replace failure")))
                    with patches[0], self.assertRaisesRegex(IdentityError, "atomic output failed"):
                        company_identity._write_atomic(output, b"new bytes", set())
                    self.assertEqual(b"old bytes", output.read_bytes())
                    self.assertEqual([], [p.name for p in base.iterdir() if p.name.startswith(f".{output.name}.")])

    def test_atomic_write_does_not_report_failure_after_commit_cleanup_fsync(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get("TMPDIR")) as td:
            output = Path(td) / "ledger.json"
            output.write_bytes(b"old bytes")
            real_fsync = os.fsync
            calls = 0
            def fail_cleanup_fsync(fd):
                nonlocal calls
                calls += 1
                if calls == 4: raise OSError("injected postcommit cleanup fsync failure")
                return real_fsync(fd)
            with mock.patch.object(company_identity.os, "fsync", side_effect=fail_cleanup_fsync):
                company_identity._write_atomic(output, b"new bytes", set())
            self.assertEqual(b"new bytes", output.read_bytes())
            self.assertEqual(["ledger.json"], [p.name for p in Path(td).iterdir()])

    def test_output_rejects_symlink_ancestors_and_oversized_payload(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get("TMPDIR")) as td:
            base = Path(td)
            real = base / "real"; real.mkdir()
            alias = base / "alias"; alias.symlink_to(real, target_is_directory=True)
            with self.assertRaisesRegex(IdentityError, "output ancestor"):
                company_identity._write_atomic(alias / "ledger.json", b"x", set())
            with self.assertRaisesRegex(IdentityError, "output size limit exceeded"):
                company_identity._write_atomic(real / "ledger.json", b"x" * (16 * 1024 * 1024 + 1), set())
            self.assertEqual([], list(real.iterdir()))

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

    def test_cli_atomic_replace_and_output_symlink_fail_closed(self):
        with tempfile.TemporaryDirectory(dir=os.environ.get("TMPDIR")) as td:
            base = Path(td)
            paths = {name: base / f"{name}.json" for name in ("benefit", "opendart", "previous")}
            values = {"benefit": benefit(company()), "opendart": opendart(dart(businessRegistrationNumber="9000000001")), "previous": empty_previous()}
            for name, path in paths.items():
                path.write_text(json.dumps(values[name], ensure_ascii=False), encoding="utf-8")
            output = base / "ledger.json"
            output.write_text("old bytes", encoding="utf-8")
            command = ["python3", str(SCRIPT), "--benefit-companies", str(paths["benefit"]), "--opendart-companies", str(paths["opendart"]), "--previous-ledger", str(paths["previous"]), "--output", str(output)]
            completed = subprocess.run(command, cwd=ROOT, text=True, capture_output=True)
            self.assertEqual(0, completed.returncode, completed.stderr)
            raw = output.read_bytes()
            self.assertTrue(raw.endswith(b"\n"))
            self.assertEqual(json.loads(raw), json.loads(raw.decode("utf-8")))
            paths["benefit"].write_text('{"schemaVersion":"broken"}', encoding="utf-8")
            invalid = subprocess.run(command, cwd=ROOT, text=True, capture_output=True)
            self.assertNotEqual(0, invalid.returncode)
            self.assertEqual(raw, output.read_bytes())
            paths["benefit"].write_text(json.dumps(values["benefit"], ensure_ascii=False), encoding="utf-8")
            target = base / "target"; target.write_text("protected", encoding="utf-8")
            output.unlink(); output.symlink_to(target)
            failed = subprocess.run(command, cwd=ROOT, text=True, capture_output=True)
            self.assertNotEqual(0, failed.returncode)
            self.assertEqual("protected", target.read_text(encoding="utf-8"))

    def test_generated_hashes_and_counts_are_exact(self):
        result = build_ledger(benefit(), opendart(), empty_previous(), b"benefit-bytes", b"dart-bytes")
        self.assertEqual(hashlib.sha256(b"benefit-bytes").hexdigest(), result["generatedFrom"]["benefit"]["sha256"])
        self.assertEqual(0, result["generatedFrom"]["opendart"]["count"])


if __name__ == "__main__":
    unittest.main()
