import copy
import json
import os
from pathlib import Path
import shutil
import tempfile
import unittest

import jsonschema

from scripts.data_atlas.certifications import (
    CertificationError, build_candidate_files, compile_fixture, main,
    parse_fee_rows, parse_metadata_rows, parse_schedule_rows, parse_statistics_rows,
)

ROOT = Path(__file__).resolve().parents[2]
FIXTURE = ROOT / "scripts/fixtures/data-atlas/certifications/synthetic-certifications.json"
SCHEMA = ROOT / "data/data-atlas/schemas/certification-v1.schema.json"
SOURCE_IDS = ["hrdkorea-ntq-exam-fees", "hrdkorea-ntq-exam-schedules", "hrdkorea-ntq-qualification-metadata", "hrdkorea-ntq-qualification-statistics"]


class CertificationCompilerTests(unittest.TestCase):
    def test_synthetic_golden_compiles_partitioned_record_and_private_receipt(self):
        records, receipt, payloads = compile_fixture(FIXTURE, "2026-12-07", "2026-12-07T00:00:00Z", accept_synthetic=True)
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

    def test_fixture_requires_explicit_synthetic_acceptance_and_exact_four_sources(self):
        with self.assertRaises(CertificationError): compile_fixture(FIXTURE, "2026-12-07", "2026-12-07T00:00:00Z")
        value=json.loads(FIXTURE.read_text())
        for mutate in (lambda v: v["sources"].pop(SOURCE_IDS[0]), lambda v: v["sources"].update(extra=[]), lambda v: v["sources"].update({SOURCE_IDS[1]: v["sources"][SOURCE_IDS[0]]})):
            changed=copy.deepcopy(value); mutate(changed)
            with tempfile.NamedTemporaryFile("w",suffix=".json",delete=False,dir=os.environ.get("TMPDIR")) as f: json.dump(changed,f); name=f.name
            try:
                with self.assertRaises(CertificationError): compile_fixture(Path(name), "2026-12-07", "2026-12-07T00:00:00Z", accept_synthetic=True)
            finally: Path(name).unlink()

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

    def test_direct_cli_publishes_no_clobber_external_candidate(self):
        scratch=Path(os.environ.get("TMPDIR","/tmp")).resolve(); parent=scratch/"data-atlas-candidates"/"certifications"; parent.mkdir(parents=True,exist_ok=True); os.chmod(parent,0o700)
        output=parent/"2026-12-07-direct"; shutil.rmtree(output,ignore_errors=True)
        args=["--fixture",str(FIXTURE),"--dataset-version","2026-12-07-direct","--generated-at","2026-12-07T00:00:00Z","--output",str(output),"--accept-synthetic"]
        try:
            self.assertEqual(main(args),0); self.assertEqual(main(args),0)
            actual={p.relative_to(output).as_posix() for p in output.rglob("*") if p.is_file()}
            self.assertEqual(actual,{"compilation/certification-receipt.json","schemas/certification-v1.schema.json","search-index.json","shards/0000.json"})
        finally: shutil.rmtree(output,ignore_errors=True)

if __name__ == "__main__": unittest.main()
