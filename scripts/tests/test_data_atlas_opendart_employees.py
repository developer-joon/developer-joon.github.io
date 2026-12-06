import copy
import hashlib
import json
import os
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest import mock

from scripts.data_atlas.opendart_employees import (
    EmployeesError,
    build_candidate_files,
    load_fixture,
    load_identity_ledger,
    main as normalizer_main,
    normalize_responses,
    parse_response,
)


ROOT = Path(__file__).resolve().parents[2]
FIXTURE = ROOT / "scripts/fixtures/data-atlas/opendart/employees-response.json"
SCHEMA = ROOT / "data/data-atlas/schemas/company-employment-v1.schema.json"
CORP_CODE = "00000000"
COMPANY_ID = "KR-BIZ-0000000000"
PIN = "identity-ledger-sha256:"


def canonical(value):
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode()


def ledger(mode="synthetic", linked=True):
    source_receipt = {"fixtureKind": mode, "sourceId": "opendart-employees", "mode": mode}
    item = {
        "canonicalCompanyId": COMPANY_ID,
        "legalName": "Impossible Nebula Holdings",
        "aliases": [],
        "identifiers": {"businessRegistrationNumber": "0000000000"},
        "corpCode": CORP_CODE,
        "corpName": "Impossible Nebula Employment Test Corporation",
        "modifyDate": "20991231",
        "sourceReceipt": source_receipt,
    }
    return {
        "schemaVersion": "company-identity-ledger-v1",
        "fixtureKind": mode if mode == "synthetic" else None,
        "generatedFrom": {
            "status": "generated",
            "compilationMode": mode,
            "previousLedger": {"sha256": "a" * 64},
            "benefit": {"sourceId": "synthetic-benefit-identities-golden-v1" if mode == "synthetic" else "domestic-search-index-v1", "fixtureKind": mode, "mode": mode, "sha256": "b" * 64, "count": 1},
            "opendart": {"sourceId": "opendart-employees", "fixtureKind": mode, "mode": mode, "sha256": "c" * 64, "count": 1},
        },
        "linked": [item] if linked else [],
        "reviewCandidates": [], "quarantined": [], "unmatched": [],
    }


def clean_ledger(value):
    value = copy.deepcopy(value)
    if value.get("fixtureKind") is None:
        value.pop("fixtureKind", None)
    return value


class OpenDartEmployeesTests(unittest.TestCase):
    def setUp(self):
        self.fixture = load_fixture(FIXTURE, accept_synthetic=True)
        self.response = self.fixture["requests"][0]["response"]
        self.ledger = clean_ledger(ledger())
        self.ledger_bytes = canonical(self.ledger)
        self.digest = hashlib.sha256(self.ledger_bytes).hexdigest()

    def write_ledger(self, value=None):
        handle = tempfile.NamedTemporaryFile(dir=os.environ.get("TMPDIR"), delete=False)
        path = Path(handle.name)
        handle.write(canonical(clean_ledger(value or self.ledger)))
        handle.close()
        self.addCleanup(path.unlink, missing_ok=True)
        return path

    def test_fixture_is_explicitly_synthetic_and_response_is_separate(self):
        self.assertEqual(self.fixture["sourceId"], "opendart-employees")
        self.assertEqual((self.fixture["fixtureKind"], self.fixture["mode"]), ("synthetic", "synthetic"))
        request = self.fixture["requests"][0]
        self.assertEqual(set(request), {"corpCode", "businessYear", "reprtCode", "response"})
        self.assertNotIn("crtfc_key", json.dumps(self.fixture))
        self.assertTrue(all("Impossible" in row["corp_name"] for row in request["response"]["list"]))

    def test_fixture_requires_explicit_acceptance_and_exact_metadata(self):
        with self.assertRaisesRegex(EmployeesError, "synthetic input requires explicit acceptance"):
            load_fixture(FIXTURE, accept_synthetic=False)
        malformed = json.loads(FIXTURE.read_text())
        malformed["extra"] = True
        path = self.write_json(malformed)
        with self.assertRaisesRegex(EmployeesError, "invalid fixture"):
            load_fixture(path, accept_synthetic=True)

    def write_json(self, value):
        handle = tempfile.NamedTemporaryFile(dir=os.environ.get("TMPDIR"), delete=False)
        path = Path(handle.name)
        handle.write(canonical(value))
        handle.close()
        self.addCleanup(path.unlink, missing_ok=True)
        return path

    def test_response_requires_exact_envelope_success_and_known_row_fields(self):
        parsed = parse_response(canonical(self.response))
        self.assertEqual(len(parsed["list"]), 2)
        for mutate in (
            lambda value: value.update(extra=True),
            lambda value: value.update(status="013"),
            lambda value: value["list"][0].update(unknown="raw"),
            lambda value: value.update(status=0),
            lambda value: value.update(list={}),
        ):
            value = copy.deepcopy(self.response); mutate(value)
            with self.subTest(value=value):
                with self.assertRaises(EmployeesError):
                    parse_response(canonical(value))

    def test_response_rejects_duplicate_keys_depth_size_and_unsafe_unicode(self):
        with self.assertRaisesRegex(EmployeesError, "invalid response"):
            parse_response(b'{"status":"000","status":"000","message":"x","list":[]}')
        nested = b'{"status":"000","message":"x","list":' + b'[' * 34 + b']' * 34 + b'}'
        with self.assertRaises(EmployeesError):
            parse_response(nested)
        with self.assertRaises(EmployeesError):
            parse_response(b" " * (16 * 1024 * 1024 + 1))
        unsafe = copy.deepcopy(self.response); unsafe["list"][0]["corp_name"] = "bad\u0001name"
        with self.assertRaises(EmployeesError):
            parse_response(canonical(unsafe))

    def test_identity_ledger_is_pinned_linked_and_mode_bound(self):
        path = self.write_ledger()
        mapping, digest = load_identity_ledger(path, self.digest, accept_synthetic=True, required_mode="synthetic")
        self.assertEqual(mapping, {CORP_CODE: COMPANY_ID})
        self.assertEqual(digest, self.digest)
        for pin in ("d" * 64, None, "BAD"):
            with self.subTest(pin=pin), self.assertRaises(EmployeesError):
                load_identity_ledger(path, pin, accept_synthetic=True, required_mode="synthetic")
        with self.assertRaisesRegex(EmployeesError, "synthetic ledger requires explicit acceptance"):
            load_identity_ledger(path, self.digest, required_mode="synthetic")

    def test_identity_ledger_rejects_empty_review_quarantine_and_missing_corp(self):
        cases = []
        empty = clean_ledger(ledger(linked=False)); cases.append(empty)
        review = copy.deepcopy(self.ledger); review["reviewCandidates"] = [{"canonicalCompanyId": COMPANY_ID, "corpCode": CORP_CODE, "legalName": "x", "corpName": "y", "normalizedName": "z", "nameNormalizationMethod": "unicode_nfkc_remove_fixed_corporate_designators_and_ascii_space_v1", "status": "review_required"}]; cases.append(review)
        quarantine = copy.deepcopy(self.ledger); quarantine["quarantined"] = [{"canonicalCompanyIds": [COMPANY_ID], "corpCodes": [CORP_CODE], "reason": "ambiguous", "evidence": []}]; cases.append(quarantine)
        for value in cases:
            path = self.write_ledger(value); digest = hashlib.sha256(path.read_bytes()).hexdigest()
            with self.subTest(value=value), self.assertRaises(EmployeesError):
                load_identity_ledger(path, digest, accept_synthetic=True, required_mode="synthetic")

    def test_normalization_preserves_authoritative_identity_and_value_statuses(self):
        records = normalize_responses([canonical(self.response)], {CORP_CODE: COMPANY_ID}, self.digest, "2026-12-05", "2026-12-05T00:00:00Z")
        self.assertEqual(len(records), 1)
        record = records[0]
        self.assertEqual(record["companyId"], COMPANY_ID)
        self.assertEqual(record["reportId"], "20991231000001")
        self.assertIsNone(record["correctedReportId"])
        self.assertIn(PIN + self.digest, record["sourceRefs"])
        self.assertTrue(any(ref == "https://dart.fss.or.kr/dsaf001/main.do?rcpNo=20991231000001" for ref in record["sourceRefs"]))
        male, female = record["employees"]
        self.assertEqual(male["employeeCount"], {"status": "reported_value", "value": 10, "unit": "people", "sourceRefs": ["opendart-employees"]})
        self.assertEqual(male["averageTenureYears"]["value"], 4.25)
        self.assertEqual(male["annualPayroll"]["value"], 1_000_000_000)
        self.assertEqual(male["averageAnnualPay"]["value"], 100_000_000)
        self.assertEqual(female["employeeCount"]["status"], "reported_zero")
        self.assertEqual(female["averageTenureYears"]["status"], "missing")

    def test_numeric_grammar_negative_and_duplicate_tuple_fail_closed(self):
        bad_values = ["01", "1,00", "-1", "1.2"]
        for raw in bad_values:
            response = copy.deepcopy(self.response); response["list"][0]["sm"] = raw
            with self.subTest(raw=raw), self.assertRaises(EmployeesError):
                normalize_responses([canonical(response)], {CORP_CODE: COMPANY_ID}, self.digest, "2026-12-05", None)
        duplicate = copy.deepcopy(self.response); duplicate["list"].append(copy.deepcopy(duplicate["list"][0]))
        with self.assertRaisesRegex(EmployeesError, "duplicate employee row"):
            normalize_responses([canonical(duplicate)], {CORP_CODE: COMPANY_ID}, self.digest, "2026-12-05", None)

    def test_identity_miss_and_ambiguous_report_snapshots_fail(self):
        with self.assertRaisesRegex(EmployeesError, "identity link unavailable"):
            normalize_responses([canonical(self.response)], {}, self.digest, "2026-12-05", None)
        correction = copy.deepcopy(self.response); correction["list"][0]["rcept_no"] = "20991231000002"
        with self.assertRaisesRegex(EmployeesError, "ambiguous report lineage"):
            normalize_responses([canonical(self.response), canonical(correction)], {CORP_CODE: COMPANY_ID}, self.digest, "2026-12-05", None)

    def test_reordered_rows_produce_deterministic_complete_candidate(self):
        reversed_response = copy.deepcopy(self.response); reversed_response["list"].reverse()
        left = normalize_responses([canonical(self.response)], {CORP_CODE: COMPANY_ID}, self.digest, "2026-12-05", "2026-12-05T00:00:00Z")
        right = normalize_responses([canonical(reversed_response)], {CORP_CODE: COMPANY_ID}, self.digest, "2026-12-05", "2026-12-05T00:00:00Z")
        self.assertEqual(canonical(left), canonical(right))
        files = build_candidate_files(left, "2026-12-05", "2026-12-05T00:00:00Z", SCHEMA.read_bytes(), "f" * 64, "e" * 64)
        paths = {item["path"] for item in files}
        self.assertEqual(paths, {"manifest.json", "schemas/company-employment-v1.schema.json", "search-index.json", "shards/0000.json", "verification/receipt.json", "verification/candidate-v1.json"})
        candidate = json.loads(next(item["bytes"] for item in files if item["path"] == "verification/candidate-v1.json"))
        self.assertNotIn("verification/candidate-v1.json", {item["path"] for item in candidate["files"]})
        joined = b"".join(item["bytes"] for item in files)
        self.assertNotIn(b"crtfc_key", joined)

    def test_standalone_cli_writes_only_absent_synthetic_candidate(self):
        path = self.write_ledger()
        scratch = Path(os.environ.get("TMPDIR", "/tmp")).resolve()
        parent = scratch / "data-atlas-candidates/company-employment"
        parent.mkdir(parents=True, exist_ok=True)
        candidate = parent / "2026-12-05"
        if candidate.exists():
            shutil.rmtree(candidate)
        self.addCleanup(shutil.rmtree, candidate, ignore_errors=True)
        args = ["--input", str(FIXTURE), "--identity-ledger", str(path),
                "--identity-ledger-sha256", self.digest,
                "--source-registry", str(ROOT / "data/data-atlas/sources.json"),
                "--dataset-version", "2026-12-05", "--candidate", str(candidate),
                "--accept-synthetic-input"]
        self.assertEqual(normalizer_main(args), 0)
        self.assertTrue((candidate / "verification/candidate-v1.json").is_file())
        with open(os.devnull, "w") as sink, mock.patch("sys.stderr", sink):
            self.assertEqual(normalizer_main(args), 1)


if __name__ == "__main__":
    unittest.main()
