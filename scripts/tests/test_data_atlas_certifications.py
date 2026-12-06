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
    CertificationError, build_candidate_files, compile_fixture, main,
    parse_fee_rows, parse_metadata_rows, parse_schedule_rows, parse_statistics_rows,
)

ROOT = Path(__file__).resolve().parents[2]
FIXTURE = ROOT / "scripts/fixtures/data-atlas/certifications/synthetic-certifications.json"
SCHEMA = ROOT / "data/data-atlas/schemas/certification-v1.schema.json"
REGISTRY = ROOT / "data/data-atlas/sources.json"
REGISTRY_SHA256 = "be9f002f1211984f9ca92345464446c13ff1cb3fbff00266128be19cb7bdc393"
SOURCE_IDS = ["hrdkorea-ntq-exam-fees", "hrdkorea-ntq-exam-schedules", "hrdkorea-ntq-qualification-metadata", "hrdkorea-ntq-qualification-statistics"]


class CertificationCompilerTests(unittest.TestCase):
    def compile(self, fixture=FIXTURE, registry=REGISTRY, pin=REGISTRY_SHA256):
        return compile_fixture(fixture, "2026-12-07", "2026-12-07T00:00:00Z", registry, pin, accept_synthetic=True)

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
        certification=[s for s in registry["sources"] if s["service"]=="certifications"]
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
                with self.assertRaises(CertificationError): compile_fixture(Path("/fixture-must-not-be-read"),"v","2026-12-07T00:00:00Z",path,REGISTRY_SHA256,accept_synthetic=True)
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
