import contextlib
import copy
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

from scripts.data_atlas.opendart_employees import (
    EmployeesError,
    build_candidate_files,
    canonical_json_bytes,
    load_fixture,
    load_identity_ledger,
    load_previous_employment_shard,
    main as normalizer_main,
    normalize_responses,
    parse_response,
    _raw_result,
)


ROOT = Path(__file__).resolve().parents[2]
FIXTURE = ROOT / "scripts/fixtures/data-atlas/opendart/employees-response.json"
SCHEMA = ROOT / "data/data-atlas/schemas/company-employment-v1.schema.json"
LINKED_FIXTURE = ROOT / "scripts/fixtures/data-atlas/opendart/employees-response-linked.json"
TRACKED_LEDGER = ROOT / "scripts/fixtures/data-atlas/opendart/synthetic-previous-ledger.json"
PREVIOUS_SHARD = ROOT / "scripts/fixtures/data-atlas/opendart/previous/synthetic-previous-employment-shard.json"
PLAN = ROOT / "docs/superpowers/plans/2026-12-05-data-atlas-implementation.md"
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

    def previous_shard_with_graph(self, edges):
        shard = json.loads(PREVIOUS_SHARD.read_text())
        template = shard["records"][0]
        records = []
        for index, (report_id, corrected_report_id) in enumerate(edges):
            record = copy.deepcopy(template)
            record.update(
                id=f"KR-BIZ-GRAPH-{index}-annual-2025",
                companyId=f"KR-BIZ-GRAPH-{index}",
                reportId=report_id,
                correctedReportId=corrected_report_id,
            )
            records.append(record)
        shard["records"] = records
        return self.write_json(shard)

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

    def test_response_preflight_rejects_source_page_overflow_and_depth_before_json_loads(self):
        row = self.response["list"][0]
        accepted = copy.deepcopy(self.response); accepted["list"] = [row] * 1000
        self.assertEqual(len(parse_response(canonical(accepted), max_rows=1000)["list"]), 1000)
        rejected = copy.deepcopy(accepted); rejected["list"].append(row)
        with mock.patch("scripts.data_atlas.opendart_employees.json.loads",
                        side_effect=AssertionError("json.loads called")):
            with self.assertRaisesRegex(EmployeesError, "OpenDART response rejected"):
                parse_response(canonical(rejected), max_rows=1000)
        nested = b'{"status":"000","message":"x","list":' + b'[' * 33 + b']' * 33 + b'}'
        with mock.patch("scripts.data_atlas.opendart_employees.json.loads",
                        side_effect=AssertionError("json.loads called")):
            with self.assertRaisesRegex(EmployeesError, "invalid response"):
                parse_response(nested, max_rows=1000)

    def test_raw_result_enforces_per_page_and_aggregate_row_limits(self):
        item = {"content": b"{}", "sourceId": "opendart-employees", "pageIdentity": "page"}
        with self.assertRaisesRegex(EmployeesError, "response row limit exceeded"):
            _raw_result([{**item, "rowCount": 1001}], 1, page_limit=1000)
        boundary = [{**item, "pageIdentity": str(index), "rowCount": 1000} for index in range(1000)]
        self.assertEqual(_raw_result(boundary, 1, page_limit=1000)["rowCount"], 1_000_000)
        pages = boundary + [{**item, "pageIdentity": "overflow", "rowCount": 1}]
        with self.assertRaisesRegex(EmployeesError, "response row limit exceeded"):
            _raw_result(pages, 1, page_limit=1000)

    def test_normalization_checks_aggregate_limit_before_processing_offending_page(self):
        class OffendingRows(list):
            def __iter__(self):
                raise AssertionError("offending page processed")

        accepted = copy.deepcopy(self.response)
        offending = {"status": "000", "message": "ok", "list": OffendingRows([object()])}
        with mock.patch("scripts.data_atlas.opendart_employees.parse_response",
                        side_effect=[accepted, offending]), \
                mock.patch("scripts.data_atlas.opendart_employees._previous_lineage",
                           side_effect=AssertionError("lineage index built")), \
                mock.patch("scripts.data_atlas.opendart_employees.MAX_ROWS", len(accepted["list"])):
            with self.assertRaisesRegex(EmployeesError, "response row limit exceeded"):
                normalize_responses([b"accepted", b"offending"], {CORP_CODE: COMPANY_ID},
                                    self.digest, "2026-12-05", None)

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

    def test_previous_shard_is_pinned_and_strictly_task5_validated(self):
        pin = hashlib.sha256(PREVIOUS_SHARD.read_bytes()).hexdigest()
        records, digest, version = load_previous_employment_shard(PREVIOUS_SHARD, pin)
        self.assertEqual((digest, version), (pin, "2026-12-04"))
        self.assertEqual(records[0]["reportId"], "20991231000001")
        for bad_pin in (None, "BAD", "0" * 64):
            with self.subTest(pin=bad_pin), self.assertRaises(EmployeesError):
                load_previous_employment_shard(PREVIOUS_SHARD, bad_pin)
        shard = json.loads(PREVIOUS_SHARD.read_text())
        mutations = (
            lambda value: value.update(service="certifications"),
            lambda value: value.update(schemaVersion="shard-v2"),
            lambda value: value["records"][0].update(schemaVersion="company-employment-v2"),
            lambda value: value["records"][0].update(reportId=[]),
        )
        for mutate in mutations:
            malformed = copy.deepcopy(shard); mutate(malformed)
            path = self.write_json(malformed)
            digest = hashlib.sha256(path.read_bytes()).hexdigest()
            with self.subTest(malformed=malformed), self.assertRaisesRegex(EmployeesError, "invalid previous employment shard"):
                load_previous_employment_shard(path, digest)
        duplicate = PREVIOUS_SHARD.read_bytes().replace(b'"service": "company-employment",',
                                                         b'"service": "company-employment", "service": "company-employment",')
        path = self.write_bytes(duplicate)
        with self.assertRaisesRegex(EmployeesError, "invalid previous employment shard"):
            load_previous_employment_shard(path, hashlib.sha256(duplicate).hexdigest())

    def test_previous_shard_rejects_global_report_graph_collisions_and_cycles(self):
        invalid_graphs = (
            [("20991231000001", "20991231000002"), ("20991231000002", "20991231000001")],
            [("20991231000001", "20991231000002"), ("20991231000002", "20991231000003"),
             ("20991231000003", "20991231000001")],
            [("20991231000001", "20991231000002"), ("20991231000002", None)],
            [("20991231000001", None), ("20991231000001", None)],
        )
        for edges in invalid_graphs:
            path = self.previous_shard_with_graph(edges)
            with self.subTest(edges=edges), self.assertRaisesRegex(
                    EmployeesError, "^invalid previous employment shard$"):
                load_previous_employment_shard(path, hashlib.sha256(path.read_bytes()).hexdigest())

    def test_previous_shard_accepts_historical_leaf_outside_current_shard(self):
        path = self.previous_shard_with_graph([
            ("20991231000001", "20981231000009"),
            ("20991231000002", None),
        ])
        records, _, _ = load_previous_employment_shard(
            path, hashlib.sha256(path.read_bytes()).hexdigest())
        self.assertEqual(len(records), 2)

    def test_previous_graph_failure_has_fixed_standalone_cli_error(self):
        path = self.previous_shard_with_graph([
            ("20991231000001", "20991231000002"),
            ("20991231000002", "20991231000001"),
        ])
        ledger_pin = hashlib.sha256(TRACKED_LEDGER.read_bytes()).hexdigest()
        scratch = Path(os.environ.get("TMPDIR", "/tmp")).resolve()
        candidate = scratch / "data-atlas-candidates/company-employment/2026-12-05"
        candidate.parent.mkdir(parents=True, exist_ok=True)
        arguments = [
            "--fixture", str(LINKED_FIXTURE), "--identity-ledger", str(TRACKED_LEDGER),
            "--identity-ledger-sha256", ledger_pin, "--previous-employment-shard", str(path),
            "--previous-employment-shard-sha256", hashlib.sha256(path.read_bytes()).hexdigest(),
            "--output", str(candidate), "--accept-synthetic-input",
        ]
        for prefix in ([sys.executable, "scripts/data_atlas/opendart_employees.py"],
                       [sys.executable, "-m", "scripts.data_atlas.opendart_employees"]):
            shutil.rmtree(candidate, ignore_errors=True)
            completed = subprocess.run(prefix + arguments, cwd=ROOT, capture_output=True,
                                       text=True, timeout=20)
            self.assertEqual((completed.returncode, completed.stdout, completed.stderr),
                             (1, "", "opendart-employees: compilation-failed\n"))
            self.assertFalse(candidate.exists())

    def write_bytes(self, value):
        handle = tempfile.NamedTemporaryFile(dir=os.environ.get("TMPDIR"), delete=False)
        path = Path(handle.name); handle.write(value); handle.close()
        self.addCleanup(path.unlink, missing_ok=True)
        return path

    def test_normalization_preserves_authoritative_identity_and_value_statuses(self):
        records = normalize_responses([canonical(self.response)], {CORP_CODE: COMPANY_ID}, self.digest, "2026-12-05", "2026-12-05T00:00:00Z")
        self.assertEqual(len(records), 1)
        record = records[0]
        self.assertEqual(record["companyId"], COMPANY_ID)
        self.assertEqual(record["reportId"], "20991231000001")
        self.assertIsNone(record["correctedReportId"])
        self.assertIn(PIN + self.digest, record["sourceRefs"])
        self.assertEqual(record["sourceRefs"], sorted(record["sourceRefs"], key=lambda value: value.encode("utf-16-be")))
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

    def test_canonical_projection_bytes_match_ecmascript_number_semantics(self):
        script = (
            "const canonicalJsonBytes=value=>Buffer.from(function s(v){"
            "if(v===null||typeof v==='boolean'||typeof v==='number'||typeof v==='string')return JSON.stringify(v);"
            "if(Array.isArray(v))return '['+v.map(s).join(',')+']';"
            "return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+s(v[k])).join(',')+'}'}(value));"
            "const chunks=[];for await(const c of process.stdin)chunks.push(c);"
            "process.stdout.write(canonicalJsonBytes(JSON.parse(Buffer.concat(chunks))).toString('hex'))"
        )
        values = [0.0000001, 0.000001, 1.0, 1e20, 1e21, 9007199254740991]
        for value in values:
            python_bytes = canonical_json_bytes({"value": value, "\U00010000": 1, "\ue000": 2})
            completed = subprocess.run(["node", "--input-type=module", "-e", script], cwd=ROOT,
                                       input=python_bytes, capture_output=True, timeout=20)
            self.assertEqual(completed.returncode, 0, completed.stderr.decode())
            self.assertEqual(completed.stdout.decode(), python_bytes.hex())

        for raw in ("0.000001", "1.0", "999999999.999999"):
            response = copy.deepcopy(self.response)
            response["list"][0]["avrg_cnwk_sdytrn"] = raw
            record = normalize_responses([canonical(response)], {CORP_CODE: COMPANY_ID}, self.digest,
                                         "2026-12-05", None)[0]
            projection = {key: record[key] for key in ("companyId", "reportId", "correctedReportId", "employees")}
            projection_bytes = canonical_json_bytes(projection)
            self.assertEqual(record["projectionSha256"], hashlib.sha256(projection_bytes).hexdigest())
            completed = subprocess.run(["node", "--input-type=module", "-e", script], cwd=ROOT,
                                       input=projection_bytes, capture_output=True, timeout=20)
            self.assertEqual(completed.returncode, 0, completed.stderr.decode())
            self.assertEqual(completed.stdout.decode(), projection_bytes.hex())
        for raw in ("0.0000001", "1000000000", "1.0000001"):
            response = copy.deepcopy(self.response)
            response["list"][0]["avrg_cnwk_sdytrn"] = raw
            with self.assertRaisesRegex(EmployeesError, "invalid numeric precision"):
                normalize_responses([canonical(response)], {CORP_CODE: COMPANY_ID}, self.digest,
                                    "2026-12-05", None)

    def test_identity_miss_and_ambiguous_report_snapshots_fail(self):
        with self.assertRaisesRegex(EmployeesError, "identity link unavailable"):
            normalize_responses([canonical(self.response)], {}, self.digest, "2026-12-05", None)
        correction = copy.deepcopy(self.response); correction["list"][0]["rcept_no"] = "20991231000002"
        with self.assertRaisesRegex(EmployeesError, "ambiguous report lineage"):
            normalize_responses([canonical(self.response), canonical(correction)], {CORP_CODE: COMPANY_ID}, self.digest, "2026-12-05", None)

    def test_correction_lineage_comes_only_from_exact_previous_key(self):
        previous, _, _ = load_previous_employment_shard(
            PREVIOUS_SHARD, hashlib.sha256(PREVIOUS_SHARD.read_bytes()).hexdigest())
        fixture = load_fixture(LINKED_FIXTURE, accept_synthetic=True)
        response = fixture["requests"][0]["response"]
        records = normalize_responses([canonical(response)], {"90000001": "KR-BIZ-9000000001"},
                                      self.digest, "2026-12-05", fixture["observedAt"], previous)
        self.assertEqual(records[0]["reportId"], "20991231000002")
        self.assertEqual(records[0]["correctedReportId"], "20991231000001")
        no_match = copy.deepcopy(previous); no_match[0]["companyId"] = "KR-BIZ-IMPOSSIBLE-MISMATCH"
        unlinked = normalize_responses([canonical(response)], {"90000001": "KR-BIZ-9000000001"},
                                       self.digest, "2026-12-05", fixture["observedAt"], no_match)
        self.assertIsNone(unlinked[0]["correctedReportId"])
        self.assertNotEqual(records[0]["projectionSha256"], unlinked[0]["projectionSha256"])

    def test_current_report_cannot_reuse_report_owned_by_another_previous_lineage(self):
        previous = json.loads(PREVIOUS_SHARD.read_text())["records"]
        fixture = load_fixture(LINKED_FIXTURE, accept_synthetic=True)
        response = fixture["requests"][0]["response"]
        collision = copy.deepcopy(previous[0])
        collision.update(id="KR-BIZ-OTHER-annual-2025", companyId="KR-BIZ-OTHER",
                         reportId=response["list"][0]["rcept_no"], correctedReportId=None)
        with self.assertRaisesRegex(EmployeesError, "invalid report lineage"):
            normalize_responses([canonical(response)], {"90000001": "KR-BIZ-9000000001"},
                                self.digest, "2026-12-05", fixture["observedAt"],
                                previous + [collision])

    def test_external_predecessor_has_exactly_one_lineage_owner(self):
        previous = json.loads(PREVIOUS_SHARD.read_text())["records"]
        first = copy.deepcopy(previous[0])
        first["correctedReportId"] = "20981231000009"
        second = copy.deepcopy(first)
        second.update(id="KR-BIZ-OTHER-annual-2025", companyId="KR-BIZ-OTHER",
                      reportId="20991231000008")
        with self.assertRaisesRegex(EmployeesError, "invalid report lineage"):
            normalize_responses([canonical(self.response)], {CORP_CODE: COMPANY_ID}, self.digest,
                                "2026-12-05", None, [first, second])
        second["correctedReportId"] = "20981231000007"
        current = copy.deepcopy(self.response)
        for row in current["list"]:
            row["rcept_no"] = "20991231000006"
        records = normalize_responses([canonical(current)], {CORP_CODE: COMPANY_ID}, self.digest,
                                      "2026-12-05", None, [first, second])
        self.assertEqual(len(records), 1)

    def test_same_report_preserves_older_predecessor_and_rejects_cycles_and_duplicates(self):
        previous = json.loads(PREVIOUS_SHARD.read_text())["records"]
        fixture = load_fixture(LINKED_FIXTURE, accept_synthetic=True)
        response = fixture["requests"][0]["response"]
        for row in response["list"]: row["rcept_no"] = previous[0]["reportId"]
        previous[0]["correctedReportId"] = "20981231000009"
        records = normalize_responses([canonical(response)], {"90000001": "KR-BIZ-9000000001"},
                                      self.digest, "2026-12-05", fixture["observedAt"], previous)
        self.assertEqual(records[0]["correctedReportId"], "20981231000009")
        duplicate = previous + [copy.deepcopy(previous[0])]
        with self.assertRaisesRegex(EmployeesError, "ambiguous previous report lineage"):
            normalize_responses([canonical(response)], {"90000001": "KR-BIZ-9000000001"},
                                self.digest, "2026-12-05", fixture["observedAt"], duplicate)
        for corrected in (previous[0]["reportId"], "20991231000002"):
            cyclic = copy.deepcopy(previous); cyclic[0]["correctedReportId"] = corrected
            current = copy.deepcopy(response)
            if corrected == "20991231000002":
                for row in current["list"]: row["rcept_no"] = "20991231000002"
            with self.subTest(corrected=corrected), self.assertRaisesRegex(EmployeesError, "invalid report lineage"):
                normalize_responses([canonical(current)], {"90000001": "KR-BIZ-9000000001"},
                                    self.digest, "2026-12-05", fixture["observedAt"], cyclic)

    def test_reordered_rows_produce_deterministic_pre_render_candidate(self):
        reversed_response = copy.deepcopy(self.response); reversed_response["list"].reverse()
        left = normalize_responses([canonical(self.response)], {CORP_CODE: COMPANY_ID}, self.digest, "2026-12-05", "2026-12-05T00:00:00Z")
        right = normalize_responses([canonical(reversed_response)], {CORP_CODE: COMPANY_ID}, self.digest, "2026-12-05", "2026-12-05T00:00:00Z")
        self.assertEqual(canonical(left), canonical(right))
        files = build_candidate_files(left, "2026-12-05", "2026-12-05T00:00:00Z", SCHEMA.read_bytes())
        paths = {item["path"] for item in files}
        self.assertEqual(paths, {"compilation/lineage-receipt.json", "schemas/company-employment-v1.schema.json",
                                 "search-index.json", "shards/0000.json"})
        self.assertFalse(any(path == "manifest.json" or path.startswith("verification/")
                             or path.endswith("candidate-v1.json") or path.endswith("source-decision-set.json")
                             for path in paths))
        index = json.loads(next(item["bytes"] for item in files if item["path"] == "search-index.json"))
        shard = json.loads(next(item["bytes"] for item in files if item["path"] == "shards/0000.json"))
        self.assertEqual(index["records"], [{"id": shard["records"][0]["id"], "shard": "shards/0000.json",
                                              "label": COMPANY_ID, "searchTokens": [COMPANY_ID]}])
        self.assertIn("opendart-employees", shard["records"][0]["sourceRefs"])
        joined = b"".join(item["bytes"] for item in files)
        self.assertNotIn(b"crtfc_key", joined)
        lineage = json.loads(next(item["bytes"] for item in files if item["path"] == "compilation/lineage-receipt.json"))
        self.assertEqual(set(lineage), {"schemaVersion", "previousShardSha256", "previousDatasetVersion",
                                        "currentDatasetVersion", "records"})
        self.assertEqual(lineage["previousShardSha256"], None)
        self.assertEqual(lineage["currentDatasetVersion"], "2026-12-05")

    def test_reordered_previous_records_produce_identical_lineage_receipt(self):
        previous = json.loads(PREVIOUS_SHARD.read_text())["records"]
        unmatched = copy.deepcopy(previous[0])
        unmatched.update(id="KR-BIZ-IMPOSSIBLE-OTHER-annual-2025",
                         companyId="KR-BIZ-IMPOSSIBLE-OTHER", reportId="20991231000008")
        prior = previous + [unmatched]
        fixture = load_fixture(LINKED_FIXTURE, accept_synthetic=True)
        records = normalize_responses([canonical(fixture["requests"][0]["response"])],
                                      {"90000001": "KR-BIZ-9000000001"}, self.digest,
                                      "2026-12-05", fixture["observedAt"], prior)
        pin = hashlib.sha256(PREVIOUS_SHARD.read_bytes()).hexdigest()
        left = build_candidate_files(records, "2026-12-05", fixture["observedAt"], SCHEMA.read_bytes(),
                                     prior, pin, "2026-12-04")
        right = build_candidate_files(records, "2026-12-05", fixture["observedAt"], SCHEMA.read_bytes(),
                                      list(reversed(prior)), pin, "2026-12-04")
        self.assertEqual({item["path"]: item["bytes"] for item in left},
                         {item["path"]: item["bytes"] for item in right})

    def test_fixture_validates_primitive_types_before_operations(self):
        cases = []
        for key in ("fixtureKind", "sourceId", "observedAt", "requests"):
            for invalid in (1, [], {}, None):
                value = copy.deepcopy(self.fixture); value[key] = invalid; cases.append(value)
        for key in ("corpCode", "businessYear", "reprtCode", "response"):
            for invalid in (1, [], {}, None):
                value = copy.deepcopy(self.fixture); value["requests"][0][key] = invalid; cases.append(value)
        for value in cases:
            with self.subTest(value=value), self.assertRaises(EmployeesError):
                load_fixture(self.write_json(value), accept_synthetic=True)

    def test_observed_at_uses_strict_task5_date_time_semantics(self):
        for observed in ("2026-12-05T00:00:00Z", "2026-12-05T23:59:59.123456789+09:00",
                         "2026-02-28T00:00:00-23:59"):
            value = copy.deepcopy(self.fixture); value["observedAt"] = observed
            self.assertEqual(load_fixture(self.write_json(value), accept_synthetic=True)["observedAt"], observed)
        for observed in ("2026-02-29T00:00:00Z", "2026-13-01T00:00:00Z",
                         "2026-12-05T24:00:00Z", "2026-12-05T00:60:00Z",
                         "2026-12-05T00:00:60Z", "2026-12-05T00:00:00+24:00",
                         "2026-12-05", 1, [], {}, None):
            value = copy.deepcopy(self.fixture); value["observedAt"] = observed
            with self.subTest(observed=observed), self.assertRaises(EmployeesError):
                load_fixture(self.write_json(value), accept_synthetic=True)

    def test_normalizer_rejects_wrong_primitive_types_without_traceback(self):
        for payloads, identities, digest, observed in (
            ({}, {CORP_CODE: COMPANY_ID}, self.digest, None),
            ([canonical(self.response)], [], self.digest, None),
            ([canonical(self.response)], {CORP_CODE: COMPANY_ID}, [], None),
            ([canonical(self.response)], {CORP_CODE: COMPANY_ID}, self.digest, []),
            ([1], {CORP_CODE: COMPANY_ID}, self.digest, None),
        ):
            with self.subTest(payloads=payloads, identities=identities, observed=observed), self.assertRaises(EmployeesError):
                normalize_responses(payloads, identities, digest, "2026-12-05", observed)

    def cli_args(self, path, candidate):
        return ["--fixture", str(FIXTURE), "--identity-ledger", str(path),
                "--identity-ledger-sha256", self.digest, "--output", str(candidate),
                "--accept-synthetic-input"]

    def test_standalone_cli_writes_only_absent_synthetic_pre_render_candidate(self):
        path = self.write_ledger()
        scratch = Path(os.environ.get("TMPDIR", "/tmp")).resolve()
        parent = scratch / "data-atlas-candidates/company-employment"
        parent.mkdir(parents=True, exist_ok=True)
        candidate = parent / "2026-12-05"
        if candidate.exists():
            shutil.rmtree(candidate)
        self.addCleanup(shutil.rmtree, candidate, ignore_errors=True)
        args = self.cli_args(path, candidate)
        self.assertEqual(normalizer_main(args), 0)
        self.assertEqual({item.relative_to(candidate).as_posix() for item in candidate.rglob("*") if item.is_file()},
                         {"compilation/lineage-receipt.json", "schemas/company-employment-v1.schema.json",
                          "search-index.json", "shards/0000.json"})
        with open(os.devnull, "w") as sink, mock.patch("sys.stderr", sink):
            self.assertEqual(normalizer_main(args), 1)

    def test_direct_and_module_subprocess_invocations_match(self):
        path = self.write_ledger()
        scratch = Path(os.environ.get("TMPDIR", "/tmp")).resolve()
        candidate = scratch / "data-atlas-candidates/company-employment/2026-12-05"
        candidate.parent.mkdir(parents=True, exist_ok=True)
        for prefix in ([sys.executable, "scripts/data_atlas/opendart_employees.py"],
                       [sys.executable, "-m", "scripts.data_atlas.opendart_employees"]):
            shutil.rmtree(candidate, ignore_errors=True)
            completed = subprocess.run(prefix + self.cli_args(path, candidate), cwd=ROOT,
                                       capture_output=True, text=True, timeout=20)
            self.assertEqual((completed.returncode, completed.stdout, completed.stderr), (0, "", ""))
            self.assertTrue((candidate / "search-index.json").is_file())
        shutil.rmtree(candidate, ignore_errors=True)

    def test_documented_direct_invocation_uses_tracked_pinned_ledger(self):
        scratch = Path(os.environ.get("TMPDIR", "/tmp")).resolve()
        candidate = scratch / "data-atlas-candidates/company-employment/2026-12-05"
        candidate.parent.mkdir(parents=True, exist_ok=True)
        shutil.rmtree(candidate, ignore_errors=True)
        pin = hashlib.sha256(TRACKED_LEDGER.read_bytes()).hexdigest()
        arguments = [
            "--fixture", str(LINKED_FIXTURE),
            "--identity-ledger", str(TRACKED_LEDGER),
            "--identity-ledger-sha256", pin,
            "--previous-employment-shard", str(PREVIOUS_SHARD),
            "--previous-employment-shard-sha256", hashlib.sha256(PREVIOUS_SHARD.read_bytes()).hexdigest(),
            "--output", str(candidate), "--accept-synthetic-input",
        ]
        for prefix in ([sys.executable, "scripts/data_atlas/opendart_employees.py"],
                       [sys.executable, "-m", "scripts.data_atlas.opendart_employees"]):
            shutil.rmtree(candidate, ignore_errors=True)
            completed = subprocess.run(prefix + arguments, cwd=ROOT, capture_output=True, text=True, timeout=20)
            self.assertEqual((completed.returncode, completed.stdout, completed.stderr), (0, "", ""))
            self.assertTrue((candidate / "shards/0000.json").is_file())
            shard = json.loads((candidate / "shards/0000.json").read_text())
            self.assertEqual(shard["records"][0]["correctedReportId"], "20991231000001")
            lineage = json.loads((candidate / "compilation/lineage-receipt.json").read_text())
            self.assertEqual(lineage["previousShardSha256"], hashlib.sha256(PREVIOUS_SHARD.read_bytes()).hexdigest())
        self.addCleanup(shutil.rmtree, candidate, ignore_errors=True)

    def test_help_lists_optional_previous_shard_pair(self):
        stdout = io.StringIO()
        with contextlib.redirect_stdout(stdout):
            self.assertEqual(normalizer_main(["--help"]), 0)
        self.assertIn("--previous-employment-shard PATH", stdout.getvalue())
        self.assertIn("--previous-employment-shard-sha256 SHA256", stdout.getvalue())

    def test_standalone_previous_pair_is_all_or_nothing_and_fixed_error(self):
        path = self.write_ledger()
        scratch = Path(os.environ.get("TMPDIR", "/tmp")).resolve()
        candidate = scratch / "data-atlas-candidates/company-employment/2026-12-05"
        candidate.parent.mkdir(parents=True, exist_ok=True)
        base = self.cli_args(path, candidate)
        pin = hashlib.sha256(PREVIOUS_SHARD.read_bytes()).hexdigest()
        cases = (["--previous-employment-shard", str(PREVIOUS_SHARD)],
                 ["--previous-employment-shard-sha256", pin],
                 ["--previous-employment-shard", str(PREVIOUS_SHARD),
                  "--previous-employment-shard-sha256", "0" * 64])
        for prefix in ([sys.executable, "scripts/data_atlas/opendart_employees.py"],
                       [sys.executable, "-m", "scripts.data_atlas.opendart_employees"]):
            for extra in cases:
                shutil.rmtree(candidate, ignore_errors=True)
                completed = subprocess.run(prefix + base + list(extra), cwd=ROOT, capture_output=True, text=True, timeout=20)
                self.assertEqual((completed.returncode, completed.stdout, completed.stderr),
                                 (1, "", "opendart-employees: compilation-failed\n"))
                self.assertFalse(candidate.exists())

    def test_plan_freezes_acyclic_13a_13b_13c_contract(self):
        plan = PLAN.read_text()
        task13 = plan[plan.index("### Task 13a"):plan.index("### Task 14")]
        for phrase in ("compiled/pre-render candidate", "artifact verifier receipt", "Task 8 verifier",
                       "external `source-decision-set.json`", "sibling `<candidate-parent>/candidate-v1.json`",
                       "Individual decision digest", "private `compilation/lineage-receipt.json`",
                       "exact 4-file pre-render inventory"):
            self.assertIn(phrase, task13)
        self.assertIn("synthetic-previous-ledger.json", task13)
        self.assertIn("--accept-synthetic-input", task13)

    def test_malformed_fixture_cli_is_fixed_and_does_not_echo_path(self):
        path = self.write_ledger()
        malformed = copy.deepcopy(self.fixture)
        malformed["requests"][0]["businessYear"] = []
        fixture_path = self.write_json(malformed)
        scratch = Path(os.environ.get("TMPDIR", "/tmp")).resolve()
        candidate = scratch / "data-atlas-candidates/company-employment/2026-12-05"
        shutil.rmtree(candidate, ignore_errors=True)
        arguments = self.cli_args(path, candidate)
        arguments[arguments.index("--fixture") + 1] = str(fixture_path)
        for prefix in ([sys.executable, "scripts/data_atlas/opendart_employees.py"],
                       [sys.executable, "-m", "scripts.data_atlas.opendart_employees"]):
            completed = subprocess.run(prefix + arguments, cwd=ROOT, capture_output=True, text=True, timeout=20)
            self.assertEqual((completed.returncode, completed.stdout, completed.stderr),
                             (1, "", "opendart-employees: compilation-failed\n"))
            self.assertNotIn(str(fixture_path), completed.stderr)

    def test_cli_sanitizes_malformed_and_normalized_duplicate_options_with_entrypoint_parity(self):
        path = self.write_ledger()
        scratch = Path(os.environ.get("TMPDIR", "/tmp")).resolve()
        candidate = scratch / "data-atlas-candidates/company-employment/2026-12-05"
        tail = self.cli_args(path, candidate)[2:]
        cases = (
            ["--unknown", "raw-secret-value"],
            ["--fixture"],
            ["--"],
            ["raw-secret-value"],
            ["--fixture", "raw-secret-value", "--fixture", str(FIXTURE), *tail],
            ["--fixture", "raw-secret-value", f"--fixture={FIXTURE}", *tail],
            ["--fixture=raw-secret-value", "--fixture", str(FIXTURE), *tail],
            ["--fixture=raw-secret-value", f"--fixture={FIXTURE}", *tail],
        )
        entrypoints = ([sys.executable, "scripts/data_atlas/opendart_employees.py"],
                       [sys.executable, "-m", "scripts.data_atlas.opendart_employees"])
        for prefix in entrypoints:
            for arguments in cases:
                with self.subTest(prefix=prefix, arguments=arguments):
                    shutil.rmtree(candidate, ignore_errors=True)
                    completed = subprocess.run(prefix + list(arguments), cwd=ROOT, capture_output=True,
                                               text=True, timeout=20)
                    self.assertEqual(completed.returncode, 1)
                    self.assertEqual(completed.stdout, "")
                    self.assertEqual(completed.stderr, "opendart-employees: compilation-failed\n")
                    self.assertFalse(candidate.exists())
                    combined = completed.stdout + completed.stderr
                    self.assertNotIn("usage:", combined.lower())
                    self.assertNotIn("raw-secret-value", combined)
                    self.assertNotIn("Traceback", combined)


if __name__ == "__main__":
    unittest.main()
