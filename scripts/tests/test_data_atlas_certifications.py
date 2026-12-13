import contextlib
import copy
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import stat
import tempfile
import unittest
from unittest import mock

import jsonschema

from scripts.data_atlas import collect as collector
from scripts.data_atlas.certifications import (
    CertificationError, build_candidate_files, canonical_bytes, compile_fixture, main,
    load_fixture, parse_current_metadata_csv_bytes, parse_current_metadata_rows, parse_fee_rows, parse_general_schedule_rows,
    parse_metadata_rows, parse_schedule_rows, parse_statistics_rows, preflight_production,
    _select_production_sources,
)

ROOT = Path(__file__).resolve().parents[2]
FIXTURE = ROOT / "scripts/fixtures/data-atlas/certifications/synthetic-certifications.json"
SCHEMA = ROOT / "data/data-atlas/schemas/certification-v1.schema.json"
STAGED_METADATA_SCHEMA = ROOT / "data/data-atlas/schemas/certification-staged-metadata-v1.schema.json"
GENERAL_CALENDAR_SCHEMA = ROOT / "data/data-atlas/schemas/certification-general-calendar-v1.schema.json"
REGISTRY = ROOT / "data/data-atlas/sources.json"
REGISTRY_SHA256 = "5efffc8fa65aecc9365405b0c2d9506ce6d2474ce693a56eb5288944bab9ba77"
SOURCE_IDS = ["hrdkorea-ntq-exam-fees", "hrdkorea-ntq-exam-schedules", "hrdkorea-ntq-qualification-metadata", "hrdkorea-ntq-qualification-statistics"]
PRODUCTION_SOURCE_IDS = ["hrdkorea-ntq-current-items-file", "hrdkorea-ntq-general-schedule-2026"]
OFFICIAL_METADATA_ENV = os.environ.get("DATA_ATLAS_OFFICIAL_METADATA_FIXTURE")
OFFICIAL_METADATA = Path(OFFICIAL_METADATA_ENV).resolve() if OFFICIAL_METADATA_ENV else None
OFFICIAL_METADATA_SHA256 = "256691f1b8e1efd9e8b2be03e74b45f9cda550009a575182468c30ea372ce6a5"

def empty_checked_production_metadata():
    body=b'{}'
    return ({"records":[],"sourceObservedAt":"2026-01-01T00:00:00Z","providerRowCount":0,"candidateRecordCount":0,"excludedProfessionalCount":0,"payloadSha256":hashlib.sha256(body).hexdigest()},body)


class CertificationCompilerTests(unittest.TestCase):
    def csv_bytes(self, rows, header=("자격구분코드", "자격구분명", "계열명", "종목명")):
        import csv
        text=io.StringIO(newline="")
        writer=csv.writer(text,lineterminator="\r\n")
        writer.writerow(header);writer.writerows(rows)
        return text.getvalue().encode("cp949")

    def parse_csv(self, data, pin=None, row_limit=10000):
        pin=pin or hashlib.sha256(data).hexdigest()
        return parse_current_metadata_csv_bytes(data,pin,"2026-06-22T00:00:00Z",row_limit=row_limit)

    def test_checked_cp949_csv_transform_filters_professional_rows_and_preserves_original_digest(self):
        data=self.csv_bytes([("S","국가전문자격","전문","전문 시험"),("T","국가기술자격","기사","정보처리기사"),("T","국가기술자격","기술사","정보관리기술사")])
        result=self.parse_csv(data)
        self.assertEqual({r["name"] for r in result["records"]},{"정보관리기술사","정보처리기사"})
        self.assertEqual((result["providerRowCount"],result["candidateRecordCount"],result["excludedProfessionalCount"]),(3,2,1))
        self.assertEqual(result["payloadSha256"],hashlib.sha256(data).hexdigest())

    def test_checked_cp949_csv_rejects_rewrite_under_old_pin_before_decode(self):
        data=self.csv_bytes([("T","국가기술자격","기사","정보처리기사")]);changed=bytearray(data);changed[-3]^=1
        with mock.patch("scripts.data_atlas.certifications.codecs.decode",side_effect=AssertionError("decode reached")):
            with self.assertRaisesRegex(CertificationError,"invalid production metadata input"):
                self.parse_csv(bytes(changed),hashlib.sha256(data).hexdigest())

    def test_checked_cp949_csv_rejects_schema_encoding_population_and_limit_mutations(self):
        valid=("T","국가기술자격","기사","정보처리기사")
        cases={
            "wrong-header":self.csv_bytes([valid],("종목명","계열명","자격구분명","자격구분코드")),
            "malformed-cp949":self.csv_bytes([valid])+b"\x81",
            "duplicate-full-key":self.csv_bytes([valid,valid]),
            "duplicate-t-name":self.csv_bytes([valid,("T","국가기술자격","기술사","정보처리기사")]),
            "wrong-code-name":self.csv_bytes([("T","국가전문자격","기사","정보처리기사")]),
            "blank-cell":self.csv_bytes([("T","국가기술자격","","정보처리기사")]),
            "extra-field":self.csv_bytes([(*valid,"extra")]),
            "bom":b"\xef\xbb\xbf"+self.csv_bytes([valid]),
        }
        for name,data in cases.items():
            with self.subTest(name=name),self.assertRaises(CertificationError):self.parse_csv(data)
        over=self.csv_bytes([valid,("S","국가전문자격","전문","전문 시험")])
        with self.assertRaises(CertificationError):self.parse_csv(over,row_limit=1)

    @unittest.skipUnless(OFFICIAL_METADATA is not None and OFFICIAL_METADATA.exists(),"private bounded official fixture unavailable")
    def test_bounded_official_cp949_csv_fixture_has_expected_population_and_unique_records(self):
        assert OFFICIAL_METADATA is not None
        data=OFFICIAL_METADATA.read_bytes();result=self.parse_csv(data,OFFICIAL_METADATA_SHA256,row_limit=613)
        self.assertEqual(len(data),24570)
        self.assertEqual((result["providerRowCount"],result["candidateRecordCount"],result["excludedProfessionalCount"]),(613,513,100))
        self.assertEqual(len({record["id"] for record in result["records"]}),513)
        self.assertEqual(len({record["name"] for record in result["records"]}),513)

    def test_production_source_projection_requires_exact_approved_staged_set(self):
        sources=[s for s in json.loads(REGISTRY.read_text())["sources"] if s["service"]=="certifications"]
        for source in sources:
            if source["sourceId"] in PRODUCTION_SOURCE_IDS:
                source["status"]="approved"
        selected=_select_production_sources(sources)
        self.assertEqual([source["sourceId"] for source in selected],PRODUCTION_SOURCE_IDS)
        mutations=(
            lambda value: value.__setitem__(slice(None),[s for s in value if s["sourceId"]!=PRODUCTION_SOURCE_IDS[0]]),
            lambda value: value.insert(1,copy.deepcopy(next(s for s in value if s["sourceId"]==PRODUCTION_SOURCE_IDS[0]))),
            lambda value: next(s for s in value if s["sourceId"]==PRODUCTION_SOURCE_IDS[1]).__setitem__("status","research"),
        )
        for mutate in mutations:
            changed=copy.deepcopy(sources);mutate(changed)
            with self.assertRaisesRegex(CertificationError,"production source authority rejected"):
                _select_production_sources(changed)

    def test_production_candidate_keeps_calendar_separate_and_searchable_metadata(self):
        from scripts.data_atlas.certifications import build_production_candidate_files
        rows=[{"자격구분코드":"T","자격구분명":"국가기술자격","계열명":"기술사","종목명":"시험"}]
        records=parse_current_metadata_rows(rows,"2026-06-22T00:00:00Z")
        calendar=parse_general_schedule_rows([],"2026-06-22T00:00:00Z")
        files=build_production_candidate_files(records,calendar,{},"2026-12-07")
        by_path={item["path"]:item["bytes"] for item in files}
        self.assertIn("calendar/general-2026.json",by_path)
        self.assertEqual(json.loads(by_path["shards/0000.json"])["records"],records)
        self.assertIn("시험",json.loads(by_path["search-index.json"])["records"][0]["searchTokens"])
        self.assertNotIn("schedulePartitions",records[0])

    def compile(self, fixture=FIXTURE, registry=REGISTRY, pin=REGISTRY_SHA256):
        return compile_fixture(fixture, "2026-12-07", "2026-12-07T00:00:00Z", registry, pin, accept_synthetic=True)

    def fixture_file(self, value):
        path=Path(tempfile.mkstemp(prefix="cert-fixture-",suffix=".json",dir=os.environ.get("TMPDIR"))[1])
        path.write_text(json.dumps(value,ensure_ascii=False))
        self.addCleanup(path.unlink, missing_ok=True)
        return path

    def compile_value(self, value, generated_at="2026-12-07T00:00:00Z"):
        return compile_fixture(self.fixture_file(value),"2026-12-07",generated_at,REGISTRY,REGISTRY_SHA256,accept_synthetic=True)

    def test_synthetic_golden_compiles_partitioned_record_and_private_receipt(self):
        records, receipt, payloads = self.compile()
        self.assertEqual(len(records), 1)
        record = records[0]
        self.assertEqual(record["qualificationId"], "T100")
        self.assertEqual([(p["year"], p["round"], p["stage"]) for p in record["schedulePartitions"]], [(2026,1,"written"),(2026,1,"practical"),(2027,2,"interview")])
        self.assertEqual(record["statisticsPartitions"][1]["passRate"]["status"], "missing")
        self.assertEqual(record["fees"][0]["amount"]["unit"], "KRW")
        self.assertEqual(set(receipt["sourceCounts"]), set(SOURCE_IDS))
        self.assertEqual(receipt["candidateRecordCount"], 1)
        self.assertEqual(len(payloads), 4)
        jsonschema.Draft202012Validator(json.loads(SCHEMA.read_text()), format_checker=jsonschema.FormatChecker()).validate(record)
        files = build_candidate_files(records, receipt, "2026-12-07", SCHEMA.read_bytes())
        self.assertEqual({f["path"] for f in files}, {"compilation/certification-receipt.json","schemas/certification-v1.schema.json","search-index.json","shards/0000.json"})
        self.assertFalse(any("manifest" in f["path"] or "verification" in f["path"] or "candidate-v1" in f["path"] for f in files))
        self.assertEqual(files, build_candidate_files(records, receipt, "2026-12-07", SCHEMA.read_bytes()))
        private=json.loads(next(f["bytes"] for f in files if f["path"]=="compilation/certification-receipt.json"))
        self.assertEqual(private["receiptExclusion"], "compilation/certification-receipt.json")
        self.assertEqual([x["path"] for x in private["files"]], ["schemas/certification-v1.schema.json","search-index.json","shards/0000.json"])
        for item in private["files"]:
            emitted=next(f for f in files if f["path"]==item["path"])
            self.assertEqual(item["sha256"],hashlib.sha256(emitted["bytes"]).hexdigest())
            self.assertEqual(item["byteCount"],len(emitted["bytes"]))
            expected_records=len(records) if item["path"] in {"search-index.json","shards/0000.json"} else 0
            self.assertEqual(item["recordCount"],expected_records)

    def test_fixture_requires_explicit_synthetic_acceptance_and_exact_four_sources(self):
        with self.assertRaises(CertificationError): compile_fixture(FIXTURE, "2026-12-07", "2026-12-07T00:00:00Z", REGISTRY, REGISTRY_SHA256)
        value=json.loads(FIXTURE.read_text())
        for mutate in (lambda v: v["sources"].pop(SOURCE_IDS[0]), lambda v: v["sources"].update(extra=[]), lambda v: v["sources"].update({SOURCE_IDS[1]: v["sources"][SOURCE_IDS[0]]})):
            changed=copy.deepcopy(value); mutate(changed)
            with tempfile.NamedTemporaryFile("w",suffix=".json",delete=False,dir=os.environ.get("TMPDIR")) as f: json.dump(changed,f); name=f.name
            try:
                with self.assertRaises(CertificationError): compile_fixture(Path(name), "2026-12-07", "2026-12-07T00:00:00Z", REGISTRY, REGISTRY_SHA256, accept_synthetic=True)
            finally: Path(name).unlink()

    def test_checked_schema_rejects_exact_duplicates(self):
        record=self.compile()[0][0]
        validator=jsonschema.Draft202012Validator(json.loads(SCHEMA.read_text()),format_checker=jsonschema.FormatChecker())
        for field in ("schedulePartitions","statisticsPartitions","fees","sourceRefs"):
            changed=copy.deepcopy(record);changed[field].append(copy.deepcopy(changed[field][0]))
            self.assertTrue(list(validator.iter_errors(changed)),field)

    def test_provider_semantics_filter_and_quarantine_without_inference(self):
        metadata=parse_metadata_rows([{"qualgbcd":"T","qualgbnm":"기술","seriescd":"1","seriesnm":"기술사","jmcd":"T100","jmfldnm":"Synthetic","obligfldcd":"1","obligfldnm":"Field","mdobligfldcd":"1","mdobligfldnm":"Major"}])
        self.assertEqual(metadata[0]["qualificationId"], "T100")
        for code in ("S","P","W","?"):
            row={"qualgbcd":code,"qualgbnm":"x","seriescd":"1","seriesnm":"x","jmcd":"X","jmfldnm":"x","obligfldcd":"1","obligfldnm":"x","mdobligfldcd":"1","mdobligfldnm":"x"}
            with self.assertRaises(CertificationError): parse_metadata_rows([row])
        self.assertEqual(parse_fee_rows([{"jmfldnm":"x","infogb":"fee","contents":"1차:18800, 2차:20200","obligfldcd":"1","obligfldnm":"x","mdobligfldcd":"1","mdobligfldnm":"x"}]), {"rows":[],"quarantined":1})
        stats=parse_statistics_rows([{"examPassCnt":"0","examTypCcd":"1","grdNm":"x","implSeq":"1","implYy":"2025","jmFldNm":"x","passRate":"0","recptNoCnt":"0"}])
        self.assertEqual(stats, {"rows":[],"quarantined":1,"zeroDenominatorRows":1})

    def test_provider_schedule_maps_only_documented_written_and_practical_groups(self):
        row={"jmfldmm":"Synthetic","implplannm":"2026년 1회","docregstartdt":"20260101","docregenddt":"20260105","docexamstartdt":"20260201","docexamenddt":"20260201","docpassdt":"20260215","docsubmitstartdt":"20260216","docsubmitenddt":"20260217","pracregstartdt":"20260301","pracregenddt":"20260305","pracexamstartdt":"20260401","pracexamenddt":"20260405","pracpassstartdt":"20260420","pracpassenddt":"20260420","obligfldcd":"1","obligfldnm":"x","mdobligfldcd":"1","mdobligfldnm":"x"}
        parsed=parse_schedule_rows([row], qualification_id="T100", source_observed_at="2026-01-01T00:00:00Z")
        self.assertEqual([x["stage"] for x in parsed], ["written","practical"])

    def test_staged_metadata_uses_derived_identity_and_marks_partial_coverage(self):
        rows=[{"자격구분코드":"T","자격구분명":"국가기술자격","계열명":"기사","종목명":"정보처리기사"}]
        records=parse_current_metadata_rows(rows,"2026-06-22T00:00:00Z")
        self.assertEqual(records,[{
            "schemaVersion":"certification-staged-metadata-v1","id":records[0]["id"],
            "identifierKind":"derived-source-row-key-v1","name":"정보처리기사","qualificationType":"국가기술자격","seriesName":"기사",
            "sourceRefs":["hrdkorea-ntq-current-items-file"],"sourceObservedAt":"2026-06-22T00:00:00Z",
            "coverage":{"metadata":"collected","itemSchedules":"not_collected","fees":"not_collected","statistics":"not_collected"},
        }])
        self.assertRegex(records[0]["id"],r"^hrdkorea-15082998-[a-f0-9]{32}$")
        jsonschema.Draft202012Validator(json.loads(STAGED_METADATA_SCHEMA.read_text()),format_checker=jsonschema.FormatChecker()).validate(records[0])
        with self.assertRaisesRegex(CertificationError,"excluded qualification population"):
            parse_current_metadata_rows([{**rows[0],"자격구분코드":"S","자격구분명":"국가전문자격"}],"2026-06-22T00:00:00Z")

    def test_general_schedule_preserves_blank_dates_as_unavailable_without_item_binding_or_interview_inference(self):
        row={"description":"국가기술자격 기사 제1회","implYy":"2026","implSeq":"1","qualgbCd":"T","qualgbNm":"국가기술자격",
             "docRegStartDt":"","docRegEndDt":"20260110","docExamStartDt":"20260201","docExamEndDt":"20260208","docPassDt":"20260313",
             "pracRegStartDt":"20260316","pracRegEndDt":"20260317","pracExamStartDt":"20260321","pracExamEndDt":"20260324","pracPassDt":""}
        calendar=parse_general_schedule_rows([row],"2026-12-01T00:00:00Z")
        self.assertEqual(calendar["schemaVersion"],"certification-general-calendar-v1")
        self.assertEqual(calendar["year"],2026)
        self.assertIsNone(calendar["entries"][0]["written"]["registrationStart"])
        self.assertIsNone(calendar["entries"][0]["practicalOrInterview"]["resultDate"])
        encoded=json.dumps(calendar,ensure_ascii=False)
        self.assertNotIn("qualificationId",encoded);self.assertNotIn("jmCd",encoded);self.assertNotIn('"interview"',encoded)
        jsonschema.Draft202012Validator(json.loads(GENERAL_CALENDAR_SCHEMA.read_text()),format_checker=jsonschema.FormatChecker()).validate(calendar)

    def test_general_schedule_preserves_provider_round_domain_and_distinct_date_variants(self):
        base={"description":"국가기술자격 기능사 (2026년도 제0회)","implYy":"2026","implSeq":"0","qualgbCd":"T","qualgbNm":"국가기술자격",
              "docRegStartDt":"20260101","docRegEndDt":"20260102","docExamStartDt":"20260103","docExamEndDt":"20260104","docPassDt":"20260103",
              "pracRegStartDt":"","pracRegEndDt":"","pracExamStartDt":"","pracExamEndDt":"","pracPassDt":""}
        rows=[base,{**base,"description":"국가기술자격 기술사 (2026년도 제140회)","implSeq":"140","docRegStartDt":"20260201","docRegEndDt":"20260202","docExamStartDt":"20260203","docExamEndDt":"20260204","docPassDt":"20260205"},
              {**base,"description":"국가기술자격 기능사 (2026년도 제201회)","implSeq":"201","docRegStartDt":"20260301","docRegEndDt":"20260302","docExamStartDt":"20260303","docExamEndDt":"20260304","docPassDt":"20260305"},
              {**base,"docRegStartDt":"20260401","docRegEndDt":"20260402","docExamStartDt":"20260403","docExamEndDt":"20260404","docPassDt":"20260405"}]
        calendar=parse_general_schedule_rows(rows,"2026-12-01T00:00:00Z")
        self.assertEqual([entry["round"] for entry in calendar["entries"]],[0,0,140,201])
        jsonschema.Draft202012Validator(json.loads(GENERAL_CALENDAR_SCHEMA.read_text()),format_checker=jsonschema.FormatChecker()).validate(calendar)
        with self.assertRaisesRegex(CertificationError,"duplicate general schedule row"):
            parse_general_schedule_rows([base,copy.deepcopy(base)],"2026-12-01T00:00:00Z")

    def test_production_preflight_rejects_research_authority_before_metadata_input(self):
        registry=json.loads(REGISTRY.read_text())
        sources=copy.deepcopy([s for s in registry["sources"] if s["sourceId"] in PRODUCTION_SOURCE_IDS])
        for source in sources:
            source["status"]="research"
            source["reviewSeal"]=None
        with mock.patch("scripts.data_atlas.certifications._read_regular",side_effect=AssertionError("metadata input read")):
            with self.assertRaisesRegex(CertificationError,"production source authority rejected"):
                preflight_production(sources,Path("/production-metadata-must-not-be-read"))
        self.assertEqual([s["status"] for s in sources],["research","research"])
        for source in sources:
            self.assertTrue(source["canonicalDocumentUrl"].startswith("https://"))
            self.assertTrue(all(endpoint["url"].startswith("https://") for endpoint in source["endpoints"]))

    def test_production_preflight_rejects_fabricated_seal_without_external_custody(self):
        registry=json.loads(REGISTRY.read_text())
        sources=copy.deepcopy([s for s in registry["sources"] if s["sourceId"] in PRODUCTION_SOURCE_IDS])
        for source in sources:
            source["status"]="approved"
            source["reviewSeal"]={"requestPath":f"data/data-atlas/source-reviews/{source['sourceId']}.request.json",
                "requestSha256":"1"*64,"snapshotSha256":"2"*64,"decisionSha256":"3"*64,
                "reviewerActor":"independent-test-reviewer","decidedAt":"2026-12-02T00:00:00Z","reviewRuleVersion":"source-review-v1",
                "permissions":{"storeRaw":False,"quote":False,"summarize":True,"normalize":True,"derive":False,"redistribute":True},
                "terms":{"url":"https://www.data.go.kr/ugs/selectPortalPolicyView.do","observedAt":"2026-12-01T00:00:00Z","bodySha256":"4"*64},
                "attribution":source["license"]["attribution"],"notes":"Synthetic authority shape for preflight test only; not a production decision."}
        with mock.patch.dict(os.environ, {}, clear=True):
            with mock.patch("scripts.data_atlas.certifications._read_json", side_effect=AssertionError("metadata opened before custody verification")):
                with self.assertRaises(CertificationError):
                    preflight_production(sources, Path("/metadata-must-not-be-opened"))

    def test_direct_cli_publishes_no_clobber_external_candidate(self):
        scratch=Path(os.environ.get("TMPDIR","/tmp")).resolve(); parent=Path(tempfile.mkdtemp(prefix="cert-output-",dir=scratch)); os.chmod(parent,0o700)
        output=parent/"2026-12-07-direct"
        args=["--fixture",str(FIXTURE),"--source-registry",str(REGISTRY),"--source-registry-sha256",REGISTRY_SHA256,"--dataset-version","2026-12-07-direct","--generated-at","2026-12-07T00:00:00Z","--output-parent",str(parent),"--accept-synthetic"]
        try:
            self.assertEqual(main(args),0); self.assertEqual(main(args),0)
            actual={p.relative_to(output).as_posix() for p in output.rglob("*") if p.is_file()}
            self.assertEqual(actual,{"compilation/certification-receipt.json","schemas/certification-v1.schema.json","search-index.json","shards/0000.json"})
            shard=output/"shards/0000.json";shard.write_bytes(shard.read_bytes()+b" ")
            self.assertEqual(main(args),1)
            self.assertEqual(list(parent.glob(".stage-*")),[])
        finally: shutil.rmtree(parent,ignore_errors=True)

    def test_registry_pin_and_every_policy_field_are_authoritative_before_fixture(self):
        registry=json.loads(REGISTRY.read_text())
        certification=[s for s in registry["sources"] if s["sourceId"] in SOURCE_IDS]
        mutations=[
            lambda s: s[0]["reviewSeal"].__setitem__("decisionSha256","0"*64),
            lambda s: s[0]["reviewSeal"].__setitem__("requestSha256","0"*64),
            lambda s: s[0]["reviewSeal"].__setitem__("snapshotSha256","0"*64),
            lambda s: s[0]["reviewSeal"].__setitem__("reviewerActor","other-reviewer"),
            lambda s: s[0].__setitem__("status","blocked"),
            lambda s: s[0]["reviewSeal"]["permissions"].__setitem__("quote",True),
            lambda s: s[0]["reviewSeal"]["permissions"].__setitem__("storeRaw",False),
            lambda s: s[0]["reviewSeal"]["permissions"].__setitem__("summarize",False),
            lambda s: s[0]["reviewSeal"]["permissions"].__setitem__("normalize",False),
            lambda s: s[0]["reviewSeal"]["permissions"].__setitem__("derive",False),
            lambda s: s[0]["reviewSeal"]["permissions"].__setitem__("redistribute",False),
            lambda s: s[0]["endpoints"][0].__setitem__("credentialEnv","OTHER_KEY"),
            lambda s: s[0]["endpoints"][0].__setitem__("maxRequestsPerMinute",11),
            lambda s: s[0]["endpoints"][0].__setitem__("maxPageSize",2),
            lambda s: s[0]["endpoints"][0].__setitem__("url","https://example.com/wrong"),
            lambda s: s[0]["collection"].__setitem__("pagination","page"),
            lambda s: s[0]["collection"].__setitem__("closure","empty-page"),
            lambda s: s[0]["collection"].__setitem__("retryableStatuses",[429]),
            lambda s: s[0]["license"].__setitem__("rawRetentionDays",31),
            lambda s: s[0]["license"].__setitem__("type","other"),
            lambda s: s[0]["license"].__setitem__("termsUrl","https://example.com/terms"),
            lambda s: s[0]["license"].__setitem__("attribution","other"),
            lambda s: s[0]["license"].__setitem__("correctionUrl","https://example.com/correct"),
            lambda s: s[0].__setitem__("canonicalDocumentUrl","https://example.com/document"),
            lambda s: s[0].__setitem__("officialDatasetId","changed"),
            lambda s: s.pop(), lambda s: s.append(copy.deepcopy(s[0])),
        ]
        for index,mutate in enumerate(mutations):
            changed=copy.deepcopy(certification); mutate(changed)
            candidate={"schemaVersion":"source-registry-v1","sources":changed}
            path=Path(tempfile.mkstemp(prefix=f"registry-{index}-",suffix=".json",dir=os.environ.get("TMPDIR"))[1]); path.write_text(json.dumps(candidate))
            try:
                repin=hashlib.sha256(path.read_bytes()).hexdigest()
                with self.assertRaisesRegex(CertificationError,"certification source authority rejected"):
                    compile_fixture(Path("/fixture-must-not-be-read"),"v","2026-12-07T00:00:00Z",path,repin,accept_synthetic=True)
            finally:path.unlink()

        changed=copy.deepcopy(registry); target=next(s for s in changed["sources"] if s["service"]=="certifications"); target["license"]["rawRetentionDays"]=31
        path=Path(tempfile.mkstemp(prefix="registry-repinned-",suffix=".json",dir=os.environ.get("TMPDIR"))[1]); path.write_text(json.dumps(changed))
        try:
            repin=hashlib.sha256(path.read_bytes()).hexdigest()
            with self.assertRaises(CertificationError): compile_fixture(Path("/fixture-must-not-be-read"),"v","2026-12-07T00:00:00Z",path,repin,accept_synthetic=True)
        finally:path.unlink()

    def test_output_parent_rejections_happen_without_staging(self):
        scratch=Path(tempfile.mkdtemp(prefix="cert-parents-",dir=os.environ.get("TMPDIR"))); os.chmod(scratch,0o700)
        permissive=scratch/"permissive";permissive.mkdir();os.chmod(permissive,0o755)
        symlink=scratch/"link";symlink.symlink_to(scratch)
        for parent in [ROOT, scratch/"missing", permissive, symlink]:
            args=["--fixture",str(FIXTURE),"--source-registry",str(REGISTRY),"--source-registry-sha256",REGISTRY_SHA256,"--dataset-version","rejected","--generated-at","2026-12-07T00:00:00Z","--output-parent",str(parent),"--accept-synthetic"]
            self.assertEqual(main(args),1)
            self.assertFalse((parent/"rejected").exists())
        shutil.rmtree(scratch,ignore_errors=True)

    def test_repinned_registry_rejects_every_previously_unbound_seal_field(self):
        registry=json.loads(REGISTRY.read_text())
        mutations={"requestPath":"data/data-atlas/source-reviews/other.request.json","requestSha256":"0"*64,
                   "snapshotSha256":"0"*64,"decisionSha256":"0"*64,"notes":"changed but structurally valid notes"}
        for source_id in SOURCE_IDS:
            for field,replacement in mutations.items():
                with self.subTest(source=source_id,field=field):
                    changed=copy.deepcopy(registry)
                    next(s for s in changed["sources"] if s["sourceId"]==source_id)["reviewSeal"][field]=replacement
                    path=self.fixture_file(changed);repin=hashlib.sha256(path.read_bytes()).hexdigest()
                    with self.assertRaisesRegex(CertificationError,"certification source authority rejected"):
                        compile_fixture(Path("/fixture-must-not-be-read"),"v","2026-12-07T00:00:00Z",path,repin,accept_synthetic=True)

    def test_observation_equal_to_generation_is_accepted(self):
        value=json.loads(FIXTURE.read_text())
        for rows in value["sources"].values():
            for row in rows: row["sourceObservedAt"]="2026-12-07T00:00:00Z"
        records,_,_=self.compile_value(value)
        self.assertEqual(records[0]["sourceObservedAt"],"2026-12-07T00:00:00Z")

    def test_smallest_supported_future_observation_is_rejected_without_output(self):
        value=json.loads(FIXTURE.read_text());value["sources"][SOURCE_IDS[2]][0]["sourceObservedAt"]="2026-12-07T00:00:00.000000001Z"
        fixture=self.fixture_file(value);parent=Path(tempfile.mkdtemp(prefix="cert-future-",dir=os.environ.get("TMPDIR")));os.chmod(parent,0o700)
        self.addCleanup(shutil.rmtree,parent,True)
        args=["--fixture",str(fixture),"--source-registry",str(REGISTRY),"--source-registry-sha256",REGISTRY_SHA256,"--dataset-version","future","--generated-at","2026-12-07T00:00:00Z","--output-parent",str(parent),"--accept-synthetic"]
        stderr=io.StringIO()
        with contextlib.redirect_stderr(stderr): self.assertEqual(main(args),1)
        self.assertEqual(stderr.getvalue(),"certifications: compilation-failed\n");self.assertEqual(list(parent.iterdir()),[])

    def test_freshness_boundaries_use_exact_nanoseconds_for_every_partition_policy(self):
        policies={
            SOURCE_IDS[1]:("schedulePartitions",[(48,"2026-12-05"),(168,"2026-11-30")]),
            SOURCE_IDS[3]:("statisticsPartitions",[(9600,"2025-11-02"),(19200,"2024-09-28")]),
        }
        representations=[
            ("2026-12-07T00:00:00.000000001Z","T00:00:00", "Z"),
            ("2026-12-07T09:00:00.000000001+09:00","T09:00:00", "+09:00"),
        ]
        for source,(field,thresholds) in policies.items():
            for generated_at,time,zone in representations:
                for threshold,date_value in thresholds:
                    for suffix,expected in ((".000000001","fresh" if threshold in (48,9600) else "stale"),
                                            ("","stale" if threshold in (48,9600) else "expired")):
                        with self.subTest(source=source,threshold=threshold,zone=zone,suffix=suffix):
                            value=json.loads(FIXTURE.read_text())
                            observed=f"{date_value}{time}{suffix}{zone}"
                            for row in value["sources"][source]:row["sourceObservedAt"]=observed
                            records,_,_=self.compile_value(value,generated_at)
                            for partition in records[0][field]:
                                self.assertEqual(partition["freshness"]["state"],expected)
                                self.assertEqual(partition["sourceObservedAt"],observed)

    def test_rfc3339_precision_offsets_leap_day_and_top_level_chronology_are_preserved(self):
        accepted=[
            "2024-02-29T12:34:56.1Z",
            "2024-02-29T21:34:56.123456+09:00",
            "2024-02-29T07:34:56.123456789-05:00",
        ]
        for timestamp in accepted:
            with self.subTest(timestamp=timestamp):
                value=json.loads(FIXTURE.read_text())
                for rows in value["sources"].values():
                    for row in rows:row["sourceObservedAt"]=timestamp
                records,receipt,_=self.compile_value(value,timestamp)
                self.assertEqual(receipt["generatedAt"],timestamp)
                self.assertEqual(records[0]["sourceObservedAt"],timestamp)
                self.assertTrue(all(p["sourceObservedAt"]==timestamp for p in records[0]["schedulePartitions"]+records[0]["statisticsPartitions"]+records[0]["fees"]))

        value=json.loads(FIXTURE.read_text())
        for rows in value["sources"].values():
            for row in rows:row["sourceObservedAt"]="2026-12-06T23:59:59Z"
        value["sources"][SOURCE_IDS[2]][0]["sourceObservedAt"]="2026-12-07T08:59:59.000000001+09:00"
        value["sources"][SOURCE_IDS[0]][0]["sourceObservedAt"]="2026-12-06T23:59:59.000000002Z"
        record=self.compile_value(value,"2026-12-07T00:00:00Z")[0][0]
        self.assertEqual(record["sourceObservedAt"],"2026-12-06T23:59:59.000000002Z")

    def test_timestamp_precision_changes_projection_hash_without_normalizing_raw_values(self):
        hashes=[];payload_hashes=[];receipt_hashes=[]
        for observed in ("2026-12-05T00:00:00.000000001Z","2026-12-05T00:00:00.000000002Z"):
            value=json.loads(FIXTURE.read_text())
            value["sources"][SOURCE_IDS[1]][0]["sourceObservedAt"]=observed
            record,receipt,_=self.compile_value(value,"2026-12-07T00:00:00.000000002Z")
            self.assertEqual(record[0]["schedulePartitions"][0]["sourceObservedAt"],observed)
            self.assertEqual(receipt["generatedAt"],"2026-12-07T00:00:00.000000002Z")
            hashes.append(record[0]["projectionSha256"])
            payload_hashes.append(record[0]["sourcePayloadSha256"])
            receipt_hashes.append(receipt["sourceCounts"][SOURCE_IDS[1]]["payloadSha256"])
        self.assertNotEqual(*hashes)
        self.assertNotEqual(*payload_hashes)
        self.assertNotEqual(*receipt_hashes)

    def test_malformed_timestamp_precision_and_calendar_are_rejected_by_compiler(self):
        malformed=[
            ("generated","2026-12-07T00:00:00.0000000001Z"),
            ("generated","2026-02-29T00:00:00Z"),
            ("observed","2026-12-01T00:00:00.0000000001Z"),
            ("observed","2026-02-29T00:00:00Z"),
        ]
        for target,timestamp in malformed:
            with self.subTest(target=target,timestamp=timestamp):
                value=json.loads(FIXTURE.read_text())
                generated="2026-12-07T00:00:00Z"
                if target=="generated":generated=timestamp
                else:value["sources"][SOURCE_IDS[1]][0]["sourceObservedAt"]=timestamp
                with self.assertRaises(CertificationError):self.compile_value(value,generated)

    def test_record_lineage_and_receipt_counts_only_actual_contributors(self):
        value=json.loads(FIXTURE.read_text())
        cases=[
            ({SOURCE_IDS[0]:[],SOURCE_IDS[1]:[],SOURCE_IDS[3]:[]},[SOURCE_IDS[2]],{SOURCE_IDS[0]:(0,0),SOURCE_IDS[1]:(0,0),SOURCE_IDS[2]:(1,1),SOURCE_IDS[3]:(0,0)}),
            ({SOURCE_IDS[0]:[],SOURCE_IDS[3]:[]},[SOURCE_IDS[1],SOURCE_IDS[2]],{SOURCE_IDS[0]:(0,0),SOURCE_IDS[1]:(1,3),SOURCE_IDS[2]:(1,1),SOURCE_IDS[3]:(0,0)}),
            ({},SOURCE_IDS,{SOURCE_IDS[0]:(1,1),SOURCE_IDS[1]:(1,3),SOURCE_IDS[2]:(1,1),SOURCE_IDS[3]:(1,2)}),
        ]
        for emptied,refs,counts in cases:
            with self.subTest(refs=refs):
                changed=copy.deepcopy(value)
                for source,rows in emptied.items(): changed["sources"][source]=rows
                records,receipt,_=self.compile_value(changed)
                self.assertEqual(records[0]["sourceRefs"],refs)
                for source,(candidate_count,partition_count) in counts.items():
                    self.assertEqual(receipt["sourceCounts"][source]["candidateRecordCount"],candidate_count)
                    self.assertEqual(receipt["sourceCounts"][source]["partitionCount"],partition_count)
                self.assertEqual(receipt["authorizedSources"],SOURCE_IDS);self.assertEqual(records,self.compile_value(changed)[0])
                index=json.loads(next(f["bytes"] for f in build_candidate_files(records,receipt,"2026-12-07",SCHEMA.read_bytes()) if f["path"]=="search-index.json"))
                self.assertNotIn("sourceRefs",index["records"][0])

    def test_fixture_rejects_non_object_metadata_row_with_certification_error(self):
        value=json.loads(FIXTURE.read_text());value["sources"][SOURCE_IDS[2]]=[1]
        with self.assertRaises(CertificationError): self.compile_value(value)

    def test_fixture_rejects_non_object_rows_in_every_collection(self):
        value=json.loads(FIXTURE.read_text())
        for source in SOURCE_IDS:
            for malformed in (None,[],"row"):
                with self.subTest(source=source,malformed=type(malformed).__name__):
                    changed=copy.deepcopy(value);changed["sources"][source]=[malformed]
                    with self.assertRaises(CertificationError): self.compile_value(changed)

    def test_direct_cli_sanitizes_row_primitives_and_wrong_nested_types(self):
        base=json.loads(FIXTURE.read_text())
        cases=[]
        for source in SOURCE_IDS:
            for malformed in (None,[],"sentinel-row"):
                changed=copy.deepcopy(base);changed["sources"][source]=[malformed];cases.append(changed)
        for source,key,value in ((SOURCE_IDS[0],"amount",[]),(SOURCE_IDS[1],"year","2026"),
                                 (SOURCE_IDS[2],"name",1),(SOURCE_IDS[3],"passRate",{})):
            changed=copy.deepcopy(base);changed["sources"][source][0][key]=value;cases.append(changed)
        parent=Path(tempfile.mkdtemp(prefix="cert-malformed-",dir=os.environ.get("TMPDIR")));os.chmod(parent,0o700);self.addCleanup(shutil.rmtree,parent,True)
        for index,value in enumerate(cases):
            with self.subTest(index=index):
                fixture=self.fixture_file(value)
                args=["--fixture",str(fixture),"--source-registry",str(REGISTRY),"--source-registry-sha256",REGISTRY_SHA256,
                      "--dataset-version",f"malformed-{index}","--generated-at","2026-12-07T00:00:00Z","--output-parent",str(parent),"--accept-synthetic"]
                stderr=io.StringIO()
                with contextlib.redirect_stderr(stderr):self.assertEqual(main(args),1)
                self.assertEqual(stderr.getvalue(),"certifications: compilation-failed\n")
                self.assertNotIn("sentinel",stderr.getvalue());self.assertEqual(list(parent.iterdir()),[])

    def test_cli_sanitizes_deep_json_and_cleans_output(self):
        fixture=self.fixture_file({"x":0});fixture.write_text("["*1100+"0"+"]"*1100)
        parent=Path(tempfile.mkdtemp(prefix="cert-deep-",dir=os.environ.get("TMPDIR")));os.chmod(parent,0o700);self.addCleanup(shutil.rmtree,parent,True)
        args=["--fixture",str(fixture),"--source-registry",str(REGISTRY),"--source-registry-sha256",REGISTRY_SHA256,"--dataset-version","deep","--generated-at","2026-12-07T00:00:00Z","--output-parent",str(parent),"--accept-synthetic"]
        stderr=io.StringIO()
        with contextlib.redirect_stderr(stderr): self.assertEqual(main(args),1)
        self.assertEqual(stderr.getvalue(),"certifications: compilation-failed\n");self.assertNotIn(str(fixture),stderr.getvalue());self.assertEqual(list(parent.iterdir()),[])

    def test_read_json_closes_descriptor_when_regular_file_check_fails(self):
        opened=[];real_open=os.open
        def tracking_open(*args,**kwargs):
            fd=real_open(*args,**kwargs);opened.append(fd);return fd
        with mock.patch("scripts.data_atlas.certifications.os.open",side_effect=tracking_open), \
             mock.patch("scripts.data_atlas.certifications.stat.S_ISREG",return_value=False), \
             mock.patch("scripts.data_atlas.certifications.os.close",wraps=os.close) as close:
            with self.assertRaises(CertificationError): load_fixture(FIXTURE,accept_synthetic=True)
        self.assertEqual(close.call_args_list,[mock.call(opened[0])])

    def test_existing_tree_rejects_extra_empty_and_nested_directories_modes_and_symlinks(self):
        parent=Path(tempfile.mkdtemp(prefix="cert-tree-",dir=os.environ.get("TMPDIR")));os.chmod(parent,0o700);self.addCleanup(shutil.rmtree,parent,True)
        args=["--fixture",str(FIXTURE),"--source-registry",str(REGISTRY),"--source-registry-sha256",REGISTRY_SHA256,"--dataset-version","tree","--generated-at","2026-12-07T00:00:00Z","--output-parent",str(parent),"--accept-synthetic"]
        self.assertEqual(main(args),0);output=parent/"tree"
        pristine={p.relative_to(output).as_posix():p.read_bytes() for p in output.rglob("*") if p.is_file()}
        def replace_file_with_directory():
            (output/"search-index.json").unlink();(output/"search-index.json").mkdir()
        def replace_directory_with_file():
            shutil.rmtree(output/"shards");(output/"shards").write_bytes(b"replacement")
        mutations=[
            lambda:(output/"empty").mkdir(),lambda:(output/"nested/empty").mkdir(parents=True),
            lambda:os.chmod(output/"shards",0o755),lambda:os.chmod(output/"search-index.json",0o644),
            lambda:(output/"link").symlink_to("shards"),lambda:os.mkfifo(output/"special"),
            lambda:(output/"search-index.json").unlink(),lambda:shutil.rmtree(output/"shards"),
            replace_file_with_directory,replace_directory_with_file,
        ]
        for index,mutate in enumerate(mutations):
            with self.subTest(index=index):
                if index: shutil.rmtree(output);self.assertEqual(main(args),0)
                mutate();before={p.relative_to(output).as_posix():p.read_bytes() for p in output.rglob("*") if p.is_file()}
                self.assertEqual(main(args),1)
                self.assertEqual({p.relative_to(output).as_posix():p.read_bytes() for p in output.rglob("*") if p.is_file()},before)
                self.assertEqual(list(parent.glob(".stage-*")),[])
        shutil.rmtree(output);self.assertEqual(main(args),0);self.assertEqual(main(args),0)
        self.assertEqual({p.relative_to(output).as_posix():p.read_bytes() for p in output.rglob("*") if p.is_file()},pristine)


class CertificationOutputParentPolicyTests(unittest.TestCase):
    def setUp(self):
        scratch = Path(os.environ.get("TMPDIR", "/tmp")).resolve()
        self.root = Path(tempfile.mkdtemp(prefix="output-policy-", dir=scratch))
        os.chmod(self.root, 0o700)
        (self.root / "foreign.bin").write_bytes(b"foreign bytes must survive")
        self.permissive_root = Path(tempfile.mkdtemp(prefix="output-policy-permissive-", dir="/tmp"))
        os.chmod(self.permissive_root, 0o755)
        (self.permissive_root / "foreign.bin").write_bytes(b"foreign bytes must survive")

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)
        shutil.rmtree(self.permissive_root, ignore_errors=True)

    def snapshot(self):
        result = []
        for label, root in (("private", self.root), ("permissive", self.permissive_root)):
            for path in [root, *sorted(root.rglob("*"))]:
                info = path.lstat()
                kind = "link" if path.is_symlink() else "dir" if path.is_dir() else "file"
                body = os.readlink(path) if kind == "link" else path.read_bytes() if kind == "file" else None
                result.append((label, path.relative_to(root).as_posix(), kind,
                               stat.S_IMODE(info.st_mode), body))
        return result

    def make_private(self, relative):
        path = self.root / relative
        path.mkdir(parents=True)
        current = self.root
        for component in path.relative_to(self.root).parts:
            current /= component
            os.chmod(current, 0o700)
        return path

    def make_permissive_ancestry_private_final(self, relative):
        path = self.permissive_root / relative
        path.mkdir(parents=True)
        current = self.permissive_root
        for component in path.relative_to(self.permissive_root).parts[:-1]:
            current /= component
            os.chmod(current, 0o755)
        os.chmod(path, 0o700)
        return path

    def direct_args(self, parent, version):
        return ["--fixture", str(FIXTURE), "--source-registry", str(REGISTRY),
                "--source-registry-sha256", REGISTRY_SHA256, "--dataset-version", version,
                "--generated-at", "2026-12-07T00:00:00Z", "--output-parent", str(parent),
                "--accept-synthetic"]

    def collector_args(self, parent, version, invocation):
        run = self.make_private(f"runs/{invocation}")
        raw = self.make_private(f"runs/{invocation}/raw")
        self.make_private(f"runs/{invocation}/raw/certifications")
        return ["--service", "certifications", "--mode", "fixture",
                "--source-registry", str(REGISTRY), "--source-registry-sha256", REGISTRY_SHA256,
                "--dataset-version", version, "--raw-root", str(raw),
                "--candidate", str(parent / version), "--output-parent", str(parent),
                "--receipt", str(run / "collection-receipt.json"), "--fixture-input", str(FIXTURE),
                "--generated-at", "2026-12-07T00:00:00Z", "--accept-synthetic"]

    def test_shared_output_parent_policy_matrix_through_both_entry_points(self):
        safe = self.make_private("arbitrary/isolated")
        publication = self.make_private("publication")
        draw = self.make_private("draw")
        custodial = self.make_private("custodial")
        case_distinct = self.make_private("Public")
        reserved = {}
        for name in ("public", "custody", "raw"):
            reserved[f"{name}-root"] = self.make_private(name)
            reserved[f"{name}-nested"] = self.make_private(f"nested/{name}/isolated")
            reserved[f"{name}-after-permissive-root"] = self.make_permissive_ancestry_private_final(
                f"{name}/isolated")
            reserved[f"{name}-after-permissive-nested"] = self.make_permissive_ancestry_private_final(
                f"outer/{name}/isolated")
        permissive_publication = self.make_permissive_ancestry_private_final("publication/isolated")
        permissive_draw = self.make_permissive_ancestry_private_final("draw/isolated")
        permissive = self.make_private("permissive")
        os.chmod(permissive, 0o755)
        wrong_private_mode = self.make_private("wrong-private-mode")
        os.chmod(wrong_private_mode, 0o500)
        real_parent = self.make_private("real-parent")
        parent_link = self.root / "parent-link"
        parent_link.symlink_to(real_parent, target_is_directory=True)
        real_intermediate = self.make_private("real-intermediate/output")
        intermediate_link = self.root / "intermediate-link"
        intermediate_link.symlink_to(real_intermediate.parent, target_is_directory=True)
        cases = [
            ("safe", safe, True),
            ("publication", publication, True),
            ("draw", draw, True),
            ("custodial", custodial, True),
            ("case-distinct", case_distinct, True),
            ("publication-after-permissive", permissive_publication, True),
            ("draw-after-permissive", permissive_draw, True),
            *((name, path, False) for name, path in reserved.items()),
            ("repository-public", ROOT / "public", False),
            ("symlink-parent", parent_link, False),
            ("symlink-intermediate", intermediate_link / "output", False),
            ("permissive", permissive, False),
            ("wrong-private-mode", wrong_private_mode, False),
            ("nonexistent", self.root / "missing", False),
            ("noncanonical", safe / ".." / "isolated", False),
        ]
        for entry, invoke in (("direct", main), ("collector", collector.main)):
            for index, (name, parent, accepted) in enumerate(cases):
                with self.subTest(entry=entry, case=name):
                    version = f"policy-{entry}-{index}"
                    args = (self.direct_args(parent, version) if entry == "direct" else
                            self.collector_args(parent, version, f"{entry}-{index}"))
                    before = self.snapshot()
                    if accepted:
                        self.assertEqual(invoke(args), 0)
                        self.assertTrue((parent / version).is_dir())
                    else:
                        guarded = ("scripts.data_atlas.certifications.compile_fixture" if entry == "direct"
                                   else "scripts.data_atlas.collect._load_registry")
                        stderr = io.StringIO()
                        with mock.patch(guarded, side_effect=AssertionError("input read before output validation")), \
                                contextlib.redirect_stderr(stderr):
                            self.assertEqual(invoke(args), 1)
                        expected_error = ("certifications: compilation-failed\n" if entry == "direct"
                                          else "data-atlas-collector: collection-failed\n")
                        self.assertEqual(stderr.getvalue(), expected_error)
                        self.assertNotIn(str(parent), stderr.getvalue())
                        self.assertEqual(self.snapshot(), before)

    def test_reserved_component_policy_is_independent_of_ancestor_modes(self):
        paths = []
        for root, mode in ((self.root, 0o700), (self.permissive_root, 0o755)):
            ancestor = root / f"mode-{mode:o}"
            parent = ancestor / "public" / "isolated"
            parent.mkdir(parents=True)
            os.chmod(ancestor, mode)
            os.chmod(ancestor / "public", mode)
            os.chmod(parent, 0o700)
            paths.append(parent)
        outcomes = []
        for parent in paths:
            before = self.snapshot()
            with self.assertRaises(collector.CollectionError) as raised:
                collector._safe_output_parent(parent)
            self.assertEqual(str(raised.exception), "invalid candidate parent")
            self.assertNotIn(str(parent), str(raised.exception))
            self.assertEqual(self.snapshot(), before)
            outcomes.append(type(raised.exception))
        self.assertEqual(outcomes, [collector.CollectionError, collector.CollectionError])

if __name__ == "__main__": unittest.main()

class ProductionTransportTests(unittest.TestCase):
    def test_provider_envelopes_preserve_empty_dates(self):
        from scripts.data_atlas.certifications import _schedule_envelope
        xml=b'<response><header><resultCode>00</resultCode></header><body><items><item><docPassDt/></item></items><totalCount>1</totalCount></body></response>'
        self.assertEqual(_schedule_envelope(xml), ([{'docPassDt': ''}], 1))
        body=b'{"response":{"header":{"resultCode":"00"},"body":{"items":{"item":{"docPassDt":null}},"totalCount":1}}}'
        self.assertEqual(_schedule_envelope(body), ([{'docPassDt': ''}], 1))
        with self.assertRaises(CertificationError):
            _schedule_envelope(body.replace(b'"00"', b'"99"'))

    def test_schedule_closure_and_credential_echo_are_checked(self):
        from types import SimpleNamespace
        from unittest import mock
        from scripts.data_atlas.certifications import _collect_production
        context=SimpleNamespace(sources=[{'sourceId':PRODUCTION_SOURCE_IDS[1],'endpoints':[{'url':'https://apis.data.go.kr/B490007/qualExamSchd/getQualExamSchdList','maxRequestsPerMinute':10}]}],_certification_metadata=empty_checked_production_metadata(),generated_at='2026-12-01T00:00:00Z',dataset_version='test',decoded_bytes_limit=100000,effective_row_limit=1000,credential_for=lambda *_:'secret-token',fetch_page=lambda operation,*_:operation())
        def envelope(total):
            return json.dumps({'response':{'header':{'resultCode':'00'},'body':{'items':{},'totalCount':total}}}).encode()
        with mock.patch('scripts.data_atlas.certifications._schedule_transport',return_value=envelope(0)):
            result=_collect_production(context)
            self.assertTrue(result['sources'][1]['paginationClosure'])
            self.assertEqual(context._certification_receipt['calendarEntryCount'],0)
        with mock.patch('scripts.data_atlas.certifications._schedule_transport',return_value=envelope(1)):
            with self.assertRaises(CertificationError):_collect_production(context)
        with mock.patch('scripts.data_atlas.certifications._schedule_transport',return_value=b'secret-token'):
            with self.assertRaises(CertificationError):_collect_production(context)

class ProductionPaginationRegressionTests(unittest.TestCase):
    def test_short_page_without_total_closes_and_records_counts(self):
        from types import SimpleNamespace
        from unittest import mock
        from scripts.data_atlas.certifications import _collect_production
        endpoint='https://apis.data.go.kr/B490007/qualExamSchd/getQualExamSchdList'
        source={'sourceId':PRODUCTION_SOURCE_IDS[1],'endpoints':[{'url':endpoint,'maxRequestsPerMinute':10}]}
        clock=[0.0]
        context=SimpleNamespace(sources=[source],_certification_metadata=empty_checked_production_metadata(),generated_at='2026-12-01T00:00:00Z',dataset_version='test',decoded_bytes_limit=100000,effective_row_limit=1000,credential_for=lambda *_:'secret-token',fetch_page=lambda f,*_:f(),_monotonic=lambda:clock[0],_sleep=lambda n:clock.__setitem__(0,clock[0]+n))
        def envelope(n):return json.dumps({'response':{'header':{'resultCode':'00'},'body':{'items':{'item':[{}]*n}}}}).encode()
        with mock.patch('scripts.data_atlas.certifications._schedule_transport',side_effect=[envelope(50),envelope(24)]), mock.patch('scripts.data_atlas.certifications.parse_general_schedule_rows',return_value={'entries':[{}]*74}):
            result=_collect_production(context)
        closure=context._certification_receipt['sourceCounts'][PRODUCTION_SOURCE_IDS[1]]
        self.assertEqual(closure['pageRowCounts'],[50,24])
        self.assertIsNone(result['sources'][1]['declaredTotal'])
        self.assertEqual(closure['closureKind'],'terminal-short-page')

    def test_provider_total_mode_cannot_begin_after_an_unbounded_page(self):
        from types import SimpleNamespace
        from unittest import mock
        from scripts.data_atlas.certifications import _collect_production
        endpoint='https://apis.data.go.kr/B490007/qualExamSchd/getQualExamSchdList'
        source={'sourceId':PRODUCTION_SOURCE_IDS[1],'endpoints':[{'url':endpoint,'maxRequestsPerMinute':10}]}
        clock=[0.0]
        context=SimpleNamespace(sources=[source],_certification_metadata=empty_checked_production_metadata(),generated_at='2026-12-01T00:00:00Z',dataset_version='test',decoded_bytes_limit=100000,effective_row_limit=1000,credential_for=lambda *_:'secret-token',fetch_page=lambda f,*_:f(),_monotonic=lambda:clock[0],_sleep=lambda n:clock.__setitem__(0,clock[0]+n))
        first=json.dumps({'response':{'header':{'resultCode':'00'},'body':{'items':{'item':[{}]*50}}}}).encode()
        second=json.dumps({'response':{'header':{'resultCode':'00'},'body':{'items':{'item':[{}]*24},'totalCount':74}}}).encode()
        with mock.patch('scripts.data_atlas.certifications._schedule_transport',side_effect=[first,second]), mock.patch('scripts.data_atlas.certifications.parse_general_schedule_rows',return_value={'entries':[]}):
            with self.assertRaisesRegex(CertificationError,'schedule closure rejected'):_collect_production(context)

    def test_attempts_are_spaced_and_no_total_is_recorded(self):
        from unittest import mock
        from scripts.data_atlas.certifications import _collect_production
        from scripts.data_atlas.collect import AdapterContext, HTTPStatusError
        source={"sourceId":PRODUCTION_SOURCE_IDS[1],"endpoints":[{"url":"https://apis.data.go.kr/B490007/qualExamSchd/getQualExamSchdList","maxRequestsPerMinute":10}],"collection":{"retryableStatuses":[429]}}
        context=AdapterContext('certifications','live','test',(source,),generated_at='2026-12-01T00:00:00Z',decoded_bytes_limit=100000,effective_row_limit=1000)
        context._certification_metadata=empty_checked_production_metadata()
        context._credentials={(source['sourceId'],source['endpoints'][0]['url']):'secret-token'}
        clock=[0.0]; starts=[]
        context._monotonic=lambda:clock[0]
        context._sleep=lambda seconds:clock.__setitem__(0,clock[0]+seconds)
        def transport(*args):
            starts.append(clock[0])
            if len(starts)==1: raise HTTPStatusError(429)
            return b'{"response":{"header":{"resultCode":"00"},"body":{"items":{}}}}'
        with mock.patch('scripts.data_atlas.certifications._schedule_transport',side_effect=transport):
            _collect_production(context)
        self.assertEqual(starts,[0.0,6.0])
        closure=context._certification_receipt['sourceCounts'][PRODUCTION_SOURCE_IDS[1]]
        self.assertIsNone(closure['declaredTotal'])
        self.assertEqual(closure['pageRowCounts'],[0])
        self.assertEqual(closure['closureKind'],'terminal-short-page')
