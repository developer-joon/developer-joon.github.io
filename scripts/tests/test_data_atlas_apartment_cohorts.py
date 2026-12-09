import contextlib
import copy
from decimal import Decimal, ROUND_HALF_UP
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest import mock

import jsonschema

from scripts.data_atlas import apartments
from scripts.data_atlas import apartment_cohorts as cohorts

ROOT = Path(__file__).resolve().parents[2]
FIXTURE = ROOT / "scripts/fixtures/data-atlas/apartments/synthetic-golden-apartments.json"
REGISTRY = ROOT / "data/data-atlas/sources.json"
REGISTRY_SHA256 = "79b420d9740cb5bde407262600d206f46089ece34fb9214b404846862436b679"
GENERATED = "2026-12-01T00:00:00+09:00"


class ApartmentCohortCompilerTests(unittest.TestCase):
    """Freeze exact Task19a-derived comparison dimensions and wire contract.

    Cohorts use only referenceMonth, region, householdCount, floorArea,
    heatingType, and useApprovalDate. They are descriptive comparisons, not
    quality, efficiency, legal-compliance, recommendation, or ranking claims.
    """

    @classmethod
    def setUpClass(cls):
        cls.base_record = apartments.compile_fixture(
            FIXTURE, "fixture", GENERATED, REGISTRY, REGISTRY_SHA256,
            accept_synthetic=True,
        )[0][0]

    def record(self, index, *, region="Synthetic Seoul", statuses=None,
               totals=None, floor="1000.00"):
        record = copy.deepcopy(self.base_record)
        code = f"SYNTH-COHORT-{index:04d}"
        record["kaptCode"] = code
        record["id"] = f"kapt:{code}:{record['referenceMonth']}"
        record["complex"]["region"] = region
        record["complex"]["floorArea"] = {"value": floor, "unit": "m2"}
        statuses = statuses or ["reported_value", "reported_zero", "missing"]
        totals = totals or [f"{100000 + index * 1000}.00", "0.00", None]
        floor_number = Decimal(floor)
        for cost, status, total in zip(record["costs"], statuses, totals, strict=True):
            cost["status"] = status
            cost["denominatorArea"] = {"value": floor, "unit": "m2"}
            if status in {"reported_value", "reported_zero"}:
                value = Decimal(total)
                per = (value / floor_number).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
                cost["amountTotal"] = {"value": f"{value:.2f}", "unit": "KRW"}
                cost["amountPerArea"] = {"value": f"{per:.2f}", "unit": "KRW/m2"}
            else:
                cost["amountTotal"] = None
                cost["amountPerArea"] = None
        projection = {key: record[key] for key in
                      ("kaptCode", "identityScope", "referenceMonth", "complex", "costs", "freshness")}
        record["projectionSha256"] = hashlib.sha256(apartments.canonical_bytes(projection)).hexdigest()
        apartments.validate_record(record)
        return record

    def records(self, count, **kwargs):
        return [self.record(index, **kwargs) for index in range(count)]

    def rehash_projection(self, record):
        projection = {key: record[key] for key in
                      ("kaptCode", "identityScope", "referenceMonth", "complex", "costs", "freshness")}
        record["projectionSha256"] = hashlib.sha256(apartments.canonical_bytes(projection)).hexdigest()
        apartments.validate_record(record)

    def expected_complete_input_digest(self, records):
        entries = []
        for record in sorted(records, key=lambda item: item["id"]):
            digest = hashlib.sha256(
                b"breadlab:data-atlas:apartment-cohort-input-record:v1\0"
                + apartments.canonical_bytes(record)
            ).hexdigest()
            entries.append({"id": record["id"], "sha256": digest})
        payload = {"recordCount": len(entries), "records": entries}
        return hashlib.sha256(
            b"breadlab:data-atlas:apartment-cohort-input-set:v1\0"
            + apartments.canonical_bytes(payload)
        ).hexdigest()

    def test_ten_exact_comparables_emit_one_cohort_with_frozen_provenance(self):
        document, receipt = cohorts.compile_cohorts(self.records(10))
        self.assertEqual(document["schemaVersion"], "apartment-comparable-cohorts-v1")
        self.assertEqual(len(document["cohorts"]), 1)
        cohort = document["cohorts"][0]
        self.assertEqual(cohort["conditions"], {
            "referenceMonth": "2026-10", "region": "Synthetic Seoul",
            "householdCount": 10, "floorArea": {"value": "1000.00", "unit": "m2"},
            "heatingType": "district", "useApprovalDate": "2020-01-02",
        })
        self.assertEqual(cohort["memberCount"], 10)
        self.assertEqual(document["provenance"], cohorts.ALGORITHM_PROVENANCE)
        self.assertEqual(receipt["provenance"], cohorts.ALGORITHM_PROVENANCE)
        self.assertEqual(receipt["publishableCohortCount"], 1)
        cohorts.validate_compilation(document, receipt, self.records(10))

    def test_nine_records_are_suppressed_and_cannot_use_declared_counts(self):
        document, receipt = cohorts.compile_cohorts(self.records(9))
        self.assertEqual(document["cohorts"], [])
        self.assertEqual(receipt["suppressed"], [{
            "conditionsSha256": receipt["suppressed"][0]["conditionsSha256"],
            "reason": "minimum-valid-sample-not-met", "maximumValidSampleSize": 9,
        }])
        changed = copy.deepcopy(receipt)
        changed["inputRecordCount"] = 10
        with self.assertRaises(cohorts.CohortError):
            cohorts.validate_compilation(document, changed, self.records(9))

    def test_condition_mismatch_partitions_without_borrowing(self):
        records = self.records(9) + self.records(9, region="Synthetic Busan")
        for index, record in enumerate(records):
            code = f"PARTITION-{index:04d}"
            record["kaptCode"] = code
            record["id"] = f"kapt:{code}:{record['referenceMonth']}"
            projection = {key: record[key] for key in
                          ("kaptCode", "identityScope", "referenceMonth", "complex", "costs", "freshness")}
            record["projectionSha256"] = hashlib.sha256(apartments.canonical_bytes(projection)).hexdigest()
        document, receipt = cohorts.compile_cohorts(records)
        self.assertEqual(document["cohorts"], [])
        self.assertEqual(len(receipt["suppressed"]), 2)

    def test_multiple_publishable_cohorts_use_one_canonical_id_order(self):
        records = self.records(10, region="A") + self.records(10, region="B")
        for index, record in enumerate(records):
            code = f"MULTI-{index:04d}"
            record["kaptCode"] = code
            record["id"] = f"kapt:{code}:{record['referenceMonth']}"
            projection = {key: record[key] for key in
                          ("kaptCode", "identityScope", "referenceMonth", "complex", "costs", "freshness")}
            record["projectionSha256"] = hashlib.sha256(apartments.canonical_bytes(projection)).hexdigest()
        document, receipt = cohorts.compile_cohorts(records)
        self.assertEqual(len(document["cohorts"]), 2)
        self.assertEqual([row["cohortId"] for row in document["cohorts"]],
                         sorted(row["cohortId"] for row in document["cohorts"]))
        cohorts.validate_compilation(document, receipt, records)

    def test_cost_kind_must_remain_bound_to_one_exact_source(self):
        records = self.records(10)
        for record in records[5:]:
            record["costs"][0]["kind"], record["costs"][1]["kind"] = (
                record["costs"][1]["kind"], record["costs"][0]["kind"])
            projection = {key: record[key] for key in
                          ("kaptCode", "identityScope", "referenceMonth", "complex", "costs", "freshness")}
            record["projectionSha256"] = hashlib.sha256(apartments.canonical_bytes(projection)).hexdigest()
            apartments.validate_record(record)
        with self.assertRaises(cohorts.CohortError):
            cohorts.compile_cohorts(records)

    def test_status_counts_zero_inclusion_and_absence_exclusion_are_exact(self):
        records = self.records(10)
        extras = [
            self.record(100 + i, statuses=[status, "missing", "missing"], totals=[None, None, None])
            for i, status in enumerate(("missing", "withheld", "invalid", "out_of_range"))
        ]
        zero = self.record(200, statuses=["reported_zero", "missing", "missing"], totals=["0.00", None, None])
        document, _ = cohorts.compile_cohorts(records + extras + [zero])
        row = next(row for row in document["cohorts"][0]["statistics"]
                   if row["costKind"] == "common-management" and row["metric"] == "amountTotal")
        self.assertEqual(row["sampleSize"], 11)
        self.assertEqual(row["statusCounts"], {
            "reported_value": 10, "reported_zero": 1, "missing": 1,
            "withheld": 1, "invalid": 1, "out_of_range": 1,
        })
        self.assertEqual(len(row["memberIds"]), 11)
        self.assertEqual(row["mean"], "95000.00")
        self.assertEqual(row["median"], "104000.00")

    def test_total_and_per_area_are_independent_decimal_half_up_statistics(self):
        records = []
        values = ["0.01"] * 9 + ["0.06"]
        for i, total in enumerate(values):
            records.append(self.record(i, floor="1.00", totals=[total, "0.00", None]))
        document, receipt = cohorts.compile_cohorts(records)
        rows = {(row["costKind"], row["metric"]): row
                for row in document["cohorts"][0]["statistics"]}
        total = rows[("common-management", "amountTotal")]
        per_area = rows[("common-management", "amountPerArea")]
        self.assertEqual((total["unit"], total["mean"], total["median"]), ("KRW", "0.02", "0.01"))
        self.assertEqual((per_area["unit"], per_area["mean"], per_area["median"]), ("KRW/m2", "0.02", "0.01"))
        changed = copy.deepcopy(document)
        changed["cohorts"][0]["statistics"][0]["mean"] = "999.99"
        with self.assertRaises(cohorts.CohortError):
            cohorts.validate_compilation(changed, receipt, records)

    def test_duplicate_identity_and_duplicate_membership_fail_closed(self):
        records = self.records(10)
        duplicate = copy.deepcopy(records[0])
        duplicate["complex"]["name"] = "different payload same identity"
        projection = {key: duplicate[key] for key in
                      ("kaptCode", "identityScope", "referenceMonth", "complex", "costs", "freshness")}
        duplicate["projectionSha256"] = hashlib.sha256(apartments.canonical_bytes(projection)).hexdigest()
        with self.assertRaises(cohorts.CohortError):
            cohorts.compile_cohorts(records + [duplicate])
        document, receipt = cohorts.compile_cohorts(records)
        changed = copy.deepcopy(document)
        changed["cohorts"].append(copy.deepcopy(changed["cohorts"][0]))
        with self.assertRaises(cohorts.CohortError):
            cohorts.validate_compilation(changed, receipt, records)

    def test_generic_unknown_and_invalid_status_value_records_are_rejected_upstream(self):
        records = self.records(10)
        generic = copy.deepcopy(records[0]); generic["unknown"] = True
        with self.assertRaises(cohorts.CohortError): cohorts.compile_cohorts([generic] + records[1:])
        invalid = copy.deepcopy(records[0]); invalid["costs"][0]["status"] = "missing"
        with self.assertRaises(cohorts.CohortError): cohorts.compile_cohorts([invalid] + records[1:])
        with mock.patch.object(cohorts.apartments, "validate_record", wraps=apartments.validate_record) as validator:
            cohorts.compile_cohorts(records)
        self.assertEqual(validator.call_count, 10)

    def test_tampered_conditions_provenance_hash_count_statistic_and_unknown_keys_reject(self):
        records = self.records(10)
        document, receipt = cohorts.compile_cohorts(records)
        mutations = (
            lambda d, r: d["cohorts"][0]["conditions"].update(region="Other"),
            lambda d, r: d["provenance"].update(algorithmVersion="override"),
            lambda d, r: d["inputBinding"].update(projectionSha256="0" * 64),
            lambda d, r: d["cohorts"][0].update(memberCount=99),
            lambda d, r: d["cohorts"][0]["statistics"][0].update(mean="0.00"),
            lambda d, r: d.update(unknown=True),
            lambda d, r: r.update(unknown=True),
            lambda d, r: r.update(publishableCohortCount=True),
        )
        for mutation in mutations:
            changed_document, changed_receipt = copy.deepcopy(document), copy.deepcopy(receipt)
            mutation(changed_document, changed_receipt)
            with self.subTest(mutation=mutation.__code__.co_firstlineno), self.assertRaises(cohorts.CohortError):
                cohorts.validate_compilation(changed_document, changed_receipt, records)

    def test_schema_runtime_parity_and_input_order_determinism(self):
        records = self.records(10)
        first = cohorts.compile_cohorts(records)
        second = cohorts.compile_cohorts(list(reversed(records)))
        self.assertEqual(apartments.canonical_bytes(first), apartments.canonical_bytes(second))
        validator = jsonschema.Draft202012Validator(cohorts.contract_schema())
        self.assertFalse(list(validator.iter_errors(first[0])))
        changed = copy.deepcopy(first[0])
        row = changed["cohorts"][0]["statistics"][0]
        row["unit"] = "KRW" if row["metric"] == "amountPerArea" else "KRW/m2"
        self.assertTrue(list(validator.iter_errors(changed)))
        with self.assertRaises(cohorts.CohortError): cohorts.validate_compilation(changed, first[1], records)

    def test_binding_hashes_complete_validated_record_bytes(self):
        records = self.records(10)
        document, receipt = cohorts.compile_cohorts(records)
        expected = self.expected_complete_input_digest(records)
        self.assertEqual(document["inputBinding"]["projectionSha256"], expected)
        self.assertEqual(receipt["inputProjectionSha256"], expected)

    def test_every_semantic_input_change_updates_document_and_receipt_binding(self):
        records = self.records(10)
        baseline_document, baseline_receipt = cohorts.compile_cohorts(records)
        mutations = []

        renamed = copy.deepcopy(records)
        renamed[0]["complex"]["name"] += "x"
        self.rehash_projection(renamed[0])
        mutations.append(("complex.name", renamed))

        observed = copy.deepcopy(records)
        observed[0]["costs"][0]["sourceObservedAt"] = "2026-11-19T12:00:00+09:00"
        self.rehash_projection(observed[0])
        mutations.append(("cost.sourceObservedAt", observed))

        refreshed = copy.deepcopy(records)
        refreshed[0]["referenceMonth"] = "2026-11"
        refreshed[0]["id"] = f"kapt:{refreshed[0]['kaptCode']}:2026-11"
        refreshed[0]["freshness"]["freshThrough"] = "2027-01-01T00:00:00+09:00"
        self.rehash_projection(refreshed[0])
        mutations.append(("freshness", refreshed))

        payload_bound = copy.deepcopy(records)
        payload_bound[0]["sourcePayloadSha256"] = "f" * 64
        apartments.validate_record(payload_bound[0])
        mutations.append(("sourcePayloadSha256", payload_bound))

        for field, changed_records in mutations:
            with self.subTest(field=field):
                changed_document, changed_receipt = cohorts.compile_cohorts(changed_records)
                expected = self.expected_complete_input_digest(changed_records)
                self.assertEqual(changed_document["inputBinding"]["projectionSha256"], expected)
                self.assertEqual(changed_receipt["inputProjectionSha256"], expected)
                self.assertNotEqual(changed_document["inputBinding"], baseline_document["inputBinding"])
                self.assertNotEqual(changed_receipt["inputProjectionSha256"], baseline_receipt["inputProjectionSha256"])
                self.assertNotEqual(changed_receipt["outputSha256"], baseline_receipt["outputSha256"])

    def test_condition_schema_matches_representable_runtime_constraints(self):
        records = self.records(10)
        document, receipt = cohorts.compile_cohorts(records)
        validator = jsonschema.Draft202012Validator(cohorts.contract_schema())

        for floor in ("0.00", "-1.00"):
            changed = copy.deepcopy(document)
            changed["cohorts"][0]["conditions"]["floorArea"]["value"] = floor
            with self.subTest(floor=floor):
                self.assertTrue(list(validator.iter_errors(changed)))
                with self.assertRaises(cohorts.CohortError):
                    cohorts.validate_compilation(changed, receipt, records)

        for invalid_date in ("2026-00-01", "2026-99-99", "2026-01-00", "2026-01-32"):
            changed = copy.deepcopy(document)
            changed["cohorts"][0]["conditions"]["useApprovalDate"] = invalid_date
            with self.subTest(invalid_date=invalid_date):
                self.assertTrue(list(validator.iter_errors(changed)))
                with self.assertRaises(cohorts.CohortError):
                    cohorts.validate_compilation(changed, receipt, records)

    def test_real_calendar_validity_is_a_documented_runtime_refinement(self):
        records = self.records(10)
        document, receipt = cohorts.compile_cohorts(records)
        validator = jsonschema.Draft202012Validator(cohorts.contract_schema())
        changed = copy.deepcopy(document)
        changed["cohorts"][0]["conditions"]["useApprovalDate"] = "2026-02-30"
        self.assertFalse(list(validator.iter_errors(changed)))
        with self.assertRaises(cohorts.CohortError):
            cohorts.validate_compilation(changed, receipt, records)

        for record in records:
            record["complex"]["useApprovalDate"] = "2020-02-29"
            self.rehash_projection(record)
        valid_document, valid_receipt = cohorts.compile_cohorts(records)
        self.assertFalse(list(validator.iter_errors(valid_document)))
        cohorts.validate_compilation(valid_document, valid_receipt, records)

    def test_resource_limit_is_checked_before_iteration_sort_hash_or_validation(self):
        records = self.records(cohorts.MAX_RECORDS)
        with mock.patch.object(cohorts, "sorted", wraps=sorted) as sorter, \
             mock.patch.object(cohorts.hashlib, "sha256", wraps=hashlib.sha256) as digest:
            cohorts.compile_cohorts(records, record_limit=cohorts.MAX_RECORDS)
            self.assertTrue(sorter.called); self.assertTrue(digest.called)
        oversized = records + [records[0]]
        with mock.patch.object(cohorts, "sorted", side_effect=AssertionError("sort")), \
             mock.patch.object(cohorts.hashlib, "sha256", side_effect=AssertionError("hash")), \
             mock.patch.object(cohorts.apartments, "validate_record", side_effect=AssertionError("validate")):
            with self.assertRaises(cohorts.CohortError):
                cohorts.compile_cohorts(oversized, record_limit=cohorts.MAX_RECORDS)

    def test_decimal_string_limit_precedes_validation_decimal_sort_and_hash(self):
        record = self.record(1)
        oversized = "1" * 63 + ".00"
        record["complex"]["floorArea"]["value"] = oversized
        for cost in record["costs"]:
            cost["denominatorArea"]["value"] = oversized
            cost["status"] = "reported_zero"
            cost["amountTotal"] = {"value": "0.00", "unit": "KRW"}
            cost["amountPerArea"] = {"value": "0.00", "unit": "KRW/m2"}
        projection = {key: record[key] for key in
                      ("kaptCode", "identityScope", "referenceMonth", "complex", "costs", "freshness")}
        record["projectionSha256"] = hashlib.sha256(apartments.canonical_bytes(projection)).hexdigest()
        apartments.validate_record(record)
        with mock.patch.object(cohorts, "sorted", side_effect=AssertionError("sort")), \
             mock.patch.object(cohorts.hashlib, "sha256", side_effect=AssertionError("hash")), \
             mock.patch.object(cohorts.apartments, "validate_record", side_effect=AssertionError("validate")):
            with self.assertRaises(cohorts.CohortError):
                cohorts.compile_cohorts([record])

    def test_pure_files_are_private_intermediate_and_strip_sensitive_input_fields(self):
        records = self.records(10)
        original = apartments.canonical_bytes(records)
        files = cohorts.build_cohort_files(records)
        self.assertEqual({item["path"] for item in files}, {
            "cohorts/apartment-cohorts.json",
            "compilation/apartment-cohorts-receipt.json",
            "schemas/apartment-comparable-cohorts-v1.schema.json",
        })
        joined = b"".join(item["bytes"] for item in files)
        for forbidden in (b"sourcePayloadSha256", b"custody", b"credential", b"manifest", b"pointer"):
            self.assertNotIn(forbidden, joined)
        self.assertEqual(apartments.canonical_bytes(records), original)

    def test_cli_writes_deterministic_caller_owned_output_for_two_orders(self):
        records = self.records(10)
        root = Path(tempfile.mkdtemp(prefix="apt-cohort-", dir=os.environ.get("TMPDIR")))
        self.addCleanup(shutil.rmtree, root, True)
        inventories = []
        for name, ordered in (("a", records), ("b", list(reversed(records)))):
            input_path = root / f"{name}.json"
            input_path.write_bytes(apartments.canonical_bytes({
                "schemaVersion": "shard-v1", "service": "apartments",
                "datasetVersion": "synthetic", "shard": "0000", "records": ordered,
            }))
            output_parent = root / name; output_parent.mkdir(mode=0o700)
            args = ["--input", str(input_path), "--output-parent", str(output_parent)]
            stderr = io.StringIO()
            with contextlib.redirect_stderr(stderr): self.assertEqual(cohorts.main(args), 0)
            self.assertEqual(stderr.getvalue(), "")
            inventory = {path.relative_to(output_parent).as_posix(): path.read_bytes()
                         for path in output_parent.rglob("*") if path.is_file()}
            inventories.append(inventory)
        self.assertEqual(inventories[0], inventories[1])
        self.assertEqual(set(inventories[0]), {
            "cohorts/apartment-cohorts.json",
            "compilation/apartment-cohorts-receipt.json",
            "schemas/apartment-comparable-cohorts-v1.schema.json",
        })

    def test_cli_rejects_symlink_or_non_private_output_parent(self):
        records = self.records(10)
        root = Path(tempfile.mkdtemp(prefix="apt-cohort-private-", dir=os.environ.get("TMPDIR")))
        self.addCleanup(shutil.rmtree, root, True)
        input_path = root / "input.json"
        input_path.write_bytes(apartments.canonical_bytes({
            "schemaVersion": "shard-v1", "service": "apartments",
            "datasetVersion": "synthetic", "shard": "0000", "records": records,
        }))
        private = root / "private"; private.mkdir(mode=0o700)
        public = root / "public"; public.mkdir(mode=0o755)
        link = root / "link"; link.symlink_to(private, target_is_directory=True)
        for output in (public, link):
            with self.subTest(output=output), contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(cohorts.main(["--input", str(input_path), "--output-parent", str(output)]), 1)
            self.assertEqual(list(private.iterdir()), [])

    def test_cli_rolls_back_every_moved_directory_on_commit_failure(self):
        records = self.records(10)
        root = Path(tempfile.mkdtemp(prefix="apt-cohort-rollback-", dir=os.environ.get("TMPDIR")))
        self.addCleanup(shutil.rmtree, root, True)
        input_path = root / "input.json"
        input_path.write_bytes(apartments.canonical_bytes({
            "schemaVersion": "shard-v1", "service": "apartments",
            "datasetVersion": "synthetic", "shard": "0000", "records": records,
        }))
        output = root / "out"; output.mkdir(mode=0o700)
        real_replace = os.replace
        calls = 0
        def fail_second(source, target):
            nonlocal calls
            calls += 1
            if calls == 2:
                raise OSError("injected commit failure")
            return real_replace(source, target)
        with mock.patch.object(cohorts.os, "replace", side_effect=fail_second), \
             contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(cohorts.main(["--input", str(input_path), "--output-parent", str(output)]), 1)
        self.assertEqual(list(output.iterdir()), [])

    def test_cli_rejects_input_contract_version_mismatch_without_output(self):
        root = Path(tempfile.mkdtemp(prefix="apt-cohort-bad-", dir=os.environ.get("TMPDIR")))
        self.addCleanup(shutil.rmtree, root, True)
        input_path = root / "input.json"
        input_path.write_bytes(apartments.canonical_bytes({
            "schemaVersion": "wrong", "service": "apartments", "datasetVersion": "synthetic",
            "shard": "0000", "records": self.records(10),
        }))
        output = root / "out"
        stderr = io.StringIO()
        with contextlib.redirect_stderr(stderr):
            self.assertEqual(cohorts.main(["--input", str(input_path), "--output-parent", str(output)]), 1)
        self.assertEqual(stderr.getvalue(), "apartment-cohorts: compilation-failed\n")
        self.assertFalse(output.exists())


if __name__ == "__main__":
    unittest.main()
