import contextlib
import copy
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import tempfile
import unittest

from scripts.data_atlas.apartments import (
    ApartmentError, SOURCE_IDS, build_candidate_files, compile_fixture,
    contract_schema, main, validate_record,
)

ROOT = Path(__file__).resolve().parents[2]
FIXTURE = ROOT / "scripts/fixtures/data-atlas/apartments/synthetic-golden-apartments.json"
REGISTRY = ROOT / "data/data-atlas/sources.json"
REGISTRY_SHA256 = "79b420d9740cb5bde407262600d206f46089ece34fb9214b404846862436b679"
GENERATED = "2026-12-01T00:00:00+09:00"


class ApartmentCompilerTests(unittest.TestCase):
    """Freeze apartment-management-cost-v1 and its intermediate inventory.

    One record is one exact source-provided kaptCode × referenceMonth partition.
    It contains complex-level facts and source-specific cost rows only. Decimal
    wire values are strings. Status is reported_value, reported_zero, missing,
    withheld, invalid, or out_of_range. KRW/m2 equals KRW divided by the same
    explicit m2 denominator, quantized to two places with ROUND_HALF_UP.
    Freshness is inclusive through 00:00 KST on the first day of the second
    month following referenceMonth. Output is exactly schema, search index,
    one shard, and a private compilation receipt—never a manifest/final receipt.
    """

    def value(self):
        return json.loads(FIXTURE.read_text())

    def fixture_file(self, value):
        fd, name = tempfile.mkstemp(prefix="apt-fixture-", suffix=".json", dir=os.environ.get("TMPDIR"))
        os.close(fd)
        path = Path(name)
        path.write_text(json.dumps(value, ensure_ascii=False))
        self.addCleanup(path.unlink, missing_ok=True)
        return path

    def compile_value(self, value, generated=GENERATED):
        return compile_fixture(self.fixture_file(value), "2026-12-01", generated,
                               REGISTRY, REGISTRY_SHA256, accept_synthetic=True)

    def test_golden_contract_counts_identity_statuses_and_exact_amounts(self):
        records, receipt, payloads = compile_fixture(
            FIXTURE, "2026-12-01", GENERATED, REGISTRY, REGISTRY_SHA256,
            accept_synthetic=True)
        self.assertEqual(len(records), 1)
        record = records[0]
        self.assertEqual(record["id"], "kapt:SYNTH-KAPT-0001:2026-10")
        self.assertEqual(record["kaptCode"], "SYNTH-KAPT-0001")
        self.assertEqual(record["identityScope"], "source-provided-kaptCode-noncanonical")
        self.assertEqual(record["sourceRefs"], list(SOURCE_IDS))
        self.assertEqual([x["status"] for x in record["costs"]],
                         ["reported_value", "reported_zero", "missing"])
        self.assertEqual(record["costs"][0]["amountTotal"], {"value":"100000.00","unit":"KRW"})
        self.assertEqual(record["costs"][0]["amountPerArea"], {"value":"100.00","unit":"KRW/m2"})
        self.assertEqual(record["costs"][0]["denominatorArea"], {"value":"1000.00","unit":"m2"})
        self.assertIsNone(record["costs"][2]["amountTotal"])
        self.assertEqual(record["freshness"]["state"], "fresh")
        validate_record(record)
        self.assertEqual(receipt["providerRowCount"], 4)
        self.assertEqual(receipt["candidateRecordCount"], 1)
        self.assertEqual({p["sourceId"] for p in payloads}, set(SOURCE_IDS))
        for source in SOURCE_IDS:
            self.assertEqual(receipt["sourceCounts"][source]["providerRowCount"], 1)
            self.assertEqual(receipt["sourceCounts"][source]["candidateRecordCount"], 1)

    def test_frozen_schema_is_generated_deterministically_and_runtime_revalidates(self):
        schema = contract_schema()
        self.assertEqual(schema["$id"], "https://breadlab.dev/data-atlas/schemas/apartment-management-cost-v1.schema.json")
        self.assertEqual(schema["properties"]["costs"]["prefixItems"][0]["properties"]["status"]["enum"],
                         ["reported_value","reported_zero","missing","withheld","invalid","out_of_range"])
        self.assertEqual(schema, contract_schema())
        record = self.compile_value(self.value())[0][0]
        for field, bad in (("sourceRefs", list(SOURCE_IDS[:-1])), ("kaptCode", 1), ("costs", [None])):
            changed=copy.deepcopy(record); changed[field]=bad
            with self.assertRaises(ApartmentError): validate_record(changed)

    def test_fixture_requires_explicit_synthetic_acceptance_and_exact_source_set(self):
        with self.assertRaises(ApartmentError):
            compile_fixture(FIXTURE,"v",GENERATED,REGISTRY,REGISTRY_SHA256)
        for mutation in (lambda v:v["sources"].pop(SOURCE_IDS[0]),
                         lambda v:v["sources"].update(extra=[]),
                         lambda v:v["sources"].update({SOURCE_IDS[1]:v["sources"][SOURCE_IDS[0]]})):
            value=self.value();mutation(value)
            with self.assertRaises(ApartmentError):self.compile_value(value)

    def test_complex_month_requires_one_row_from_each_source_without_substitution_or_duplicate(self):
        for source in SOURCE_IDS:
            for mutation in (lambda rows: rows.clear(), lambda rows: rows.append(copy.deepcopy(rows[0]))):
                value=self.value();mutation(value["sources"][source])
                with self.subTest(source=source,mutation=mutation.__code__.co_firstlineno), self.assertRaises(ApartmentError):
                    self.compile_value(value)
        for field,replacement in (("kaptCode","SYNTH-KAPT-OTHER"),("referenceMonth","2026-09")):
            value=self.value();value["sources"][SOURCE_IDS[2]][0][field]=replacement
            with self.assertRaises(ApartmentError):self.compile_value(value)

    def test_no_name_or_address_join_and_no_contact_or_household_detail_fields(self):
        value=self.value();value["sources"][SOURCE_IDS[2]][0]["kaptCode"]="SYNTH-KAPT-OTHER"
        value["sources"][SOURCE_IDS[2]][0]["name"]="Synthetic Golden Apartments"
        with self.assertRaises(ApartmentError):self.compile_value(value)
        for forbidden in ("phone","managerName","householdValues","address"):
            value=self.value();value["sources"][SOURCE_IDS[0]][0][forbidden]="secret"
            with self.assertRaises(ApartmentError):self.compile_value(value)

    def test_zero_and_absence_statuses_are_distinct_and_bad_status_value_pairs_reject(self):
        for status in ("missing","withheld","invalid","out_of_range"):
            value=self.value();row=value["sources"][SOURCE_IDS[3]][0];row["status"]=status
            record=self.compile_value(value)[0][0]
            self.assertEqual(record["costs"][2]["status"],status)
            self.assertIsNone(record["costs"][2]["amountTotal"])
        cases=(("reported_zero",None,None),("missing","0.00","0.00"),("reported_value","0.00","0.00"))
        for status,total,per_area in cases:
            value=self.value();row=value["sources"][SOURCE_IDS[1]][0]
            row.update(status=status,amountTotal=total,amountPerArea=per_area)
            with self.assertRaises(ApartmentError):self.compile_value(value)

    def test_total_per_area_contract_rejects_mismatch_unit_ambiguity_and_bad_denominator(self):
        for field,bad in (("amountPerArea","99.99"),("amountTotal","100010.00")):
            value=self.value();value["sources"][SOURCE_IDS[1]][0][field]=bad
            with self.assertRaises(ApartmentError):self.compile_value(value)
        value=self.value();value["sources"][SOURCE_IDS[0]][0]["floorArea"]="0.00"
        with self.assertRaises(ApartmentError):self.compile_value(value)
        value=self.value();value["unitContract"]["perAreaUnit"]="won-per-pyeong"
        with self.assertRaises(ApartmentError):self.compile_value(value)

    def test_month_freshness_accepts_kst_boundary_and_rejects_one_nanosecond_after(self):
        record=self.compile_value(self.value(),"2026-12-01T00:00:00+09:00")[0][0]
        self.assertEqual(record["freshness"]["freshThrough"],"2026-12-01T00:00:00+09:00")
        value=self.value()
        with self.assertRaises(ApartmentError):
            self.compile_value(value,"2026-12-01T00:00:00.000000001+09:00")
        with self.assertRaises(ApartmentError):
            self.compile_value(value,"2026-11-30T15:00:00Z")

    def test_future_observation_fixture_generation_mismatch_and_non_kst_generated_timestamp_reject(self):
        value=self.value();value["sources"][SOURCE_IDS[0]][0]["sourceObservedAt"]="2026-12-01T00:00:00.000000001+09:00"
        with self.assertRaises(ApartmentError):self.compile_value(value)
        value=self.value();value["generatedAt"]="2026-11-30T23:59:59+09:00"
        with self.assertRaises(ApartmentError):self.compile_value(value)
        with self.assertRaises(ApartmentError):self.compile_value(self.value(),"2026-12-01T00:00:00Z")

    def test_candidate_inventory_is_intermediate_only_and_schema_is_self_generated(self):
        records,receipt,_=self.compile_value(self.value())
        files=build_candidate_files(records,receipt,"2026-12-01")
        paths={f["path"] for f in files}
        self.assertEqual(paths,{"compilation/apartment-receipt.json","schemas/apartment-management-cost-v1.schema.json","search-index.json","shards/0000.json"})
        self.assertFalse(any("manifest" in p or "verification" in p or "pointer" in p for p in paths))
        private=json.loads(next(f["bytes"] for f in files if f["path"].startswith("compilation/")))
        self.assertEqual(private["inventoryTotals"],{"files":3,"candidateRecords":1,"searchRecords":1,"schemas":1})
        for item in private["files"]:
            emitted=next(f for f in files if f["path"]==item["path"])
            self.assertEqual(item["sha256"],hashlib.sha256(emitted["bytes"]).hexdigest())

    def test_direct_cli_creates_and_revalidates_private_candidate(self):
        parent=Path(tempfile.mkdtemp(prefix="apt-candidate-",dir=os.environ.get("TMPDIR")));os.chmod(parent,0o700)
        self.addCleanup(shutil.rmtree,parent,True)
        args=["--fixture",str(FIXTURE),"--source-registry",str(REGISTRY),"--source-registry-sha256",REGISTRY_SHA256,"--dataset-version","candidate","--generated-at",GENERATED,"--output-parent",str(parent),"--accept-synthetic"]
        self.assertEqual(main(args),0);self.assertEqual(main(args),0)
        output=parent/"candidate"
        self.assertEqual({p.relative_to(output).as_posix() for p in output.rglob("*") if p.is_file()},
                         {"compilation/apartment-receipt.json","schemas/apartment-management-cost-v1.schema.json","search-index.json","shards/0000.json"})
        record=json.loads((output/"shards/0000.json").read_text())["records"][0];validate_record(record)
        (output/"shards/0000.json").write_bytes((output/"shards/0000.json").read_bytes()+b" ")
        stderr=io.StringIO()
        with contextlib.redirect_stderr(stderr):self.assertEqual(main(args),1)
        self.assertEqual(stderr.getvalue(),"apartments: compilation-failed\n")

    def test_bounded_primitive_rows_and_sanitized_cli_failure(self):
        value=self.value();value["sources"][SOURCE_IDS[0]]=["sentinel-row"]
        fixture=self.fixture_file(value)
        parent=Path(tempfile.mkdtemp(prefix="apt-bad-",dir=os.environ.get("TMPDIR")));os.chmod(parent,0o700);self.addCleanup(shutil.rmtree,parent,True)
        args=["--fixture",str(fixture),"--source-registry",str(REGISTRY),"--source-registry-sha256",REGISTRY_SHA256,"--dataset-version","bad","--generated-at",GENERATED,"--output-parent",str(parent),"--accept-synthetic"]
        stderr=io.StringIO()
        with contextlib.redirect_stderr(stderr):self.assertEqual(main(args),1)
        self.assertEqual(stderr.getvalue(),"apartments: compilation-failed\n");self.assertNotIn("sentinel",stderr.getvalue());self.assertEqual(list(parent.iterdir()),[])


if __name__ == "__main__": unittest.main()
