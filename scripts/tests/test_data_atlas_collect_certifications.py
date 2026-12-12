import contextlib
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest import mock

from scripts.data_atlas import collect as collector
from scripts.data_atlas.certifications import ADAPTER, LIVE_UNAVAILABLE_REASON

ROOT=Path(__file__).resolve().parents[2]
REGISTRY=ROOT/"data/data-atlas/sources.json"
REGISTRY_SHA256="0aaafccf26041c2dfd32e3a57afaf20919d05302420556c59802553ce36fe208"
FIXTURE=ROOT/"scripts/fixtures/data-atlas/certifications/synthetic-certifications.json"
SERVICE="certifications"
VERSION="2026-12-07-collector"
SOURCE_IDS=["hrdkorea-ntq-exam-fees","hrdkorea-ntq-exam-schedules","hrdkorea-ntq-qualification-metadata","hrdkorea-ntq-qualification-statistics"]
PRODUCTION_SOURCE_IDS=["hrdkorea-ntq-current-items-file","hrdkorea-ntq-general-schedule-2026"]

class CertificationCollectorTests(unittest.TestCase):
    def setUp(self):
        scratch=Path(os.environ.get("TMPDIR","/tmp")).resolve(); self.base=Path(tempfile.mkdtemp(prefix="atlas-cert-",dir=scratch)); os.chmod(self.base,0o700)
        self.run_root=self.base/"run"; self.run_root.mkdir(mode=0o700); self.raw=self.run_root/"raw"; self.raw.mkdir(mode=0o700); (self.raw/SERVICE).mkdir(mode=0o700)
        self.parent=self.base/"candidates"; self.parent.mkdir(mode=0o700)
        self.candidate=self.parent/VERSION; shutil.rmtree(self.candidate,ignore_errors=True); self.receipt=self.run_root/"collection-receipt.json"
    def tearDown(self): shutil.rmtree(self.base,ignore_errors=True); shutil.rmtree(self.candidate,ignore_errors=True)
    def cli(self, registry=REGISTRY):
        digest=hashlib.sha256(Path(registry).read_bytes()).hexdigest()
        return ["--service",SERVICE,"--mode","fixture","--source-registry",str(registry),"--source-registry-sha256",digest,"--dataset-version",VERSION,"--raw-root",str(self.raw),"--candidate",str(self.candidate),"--output-parent",str(self.parent),"--receipt",str(self.receipt),"--fixture-input",str(FIXTURE),"--generated-at","2026-12-07T00:00:00Z","--accept-synthetic"]
    def test_fixture_collector_accounts_each_source_and_emits_only_intermediate(self):
        self.assertEqual(collector.main(self.cli()),0)
        receipt=json.loads(self.receipt.read_text())
        self.assertEqual(receipt["sourceIds"],SOURCE_IDS); self.assertEqual(len(receipt["sources"]),4)
        self.assertEqual(sum(x["rowCount"] for x in receipt["sources"]),7)
        shard=json.loads((self.candidate/"shards/0000.json").read_text()); self.assertEqual(len(shard["records"]),1)
        private=json.loads((self.candidate/"compilation/certification-receipt.json").read_text())
        self.assertEqual(private["candidateRecordCount"],1); self.assertEqual(set(private["sourceCounts"]),set(SOURCE_IDS))
        self.assertEqual([x["path"] for x in private["files"]],["schemas/certification-v1.schema.json","search-index.json","shards/0000.json"])
        actual={p.relative_to(self.candidate).as_posix() for p in self.candidate.rglob("*") if p.is_file()}
        self.assertFalse(any("manifest" in p or "verification" in p or "candidate-v1" in p or "page" in p for p in actual))
    def test_permission_and_source_registry_mutations_fail_before_output(self):
        registry=json.loads(REGISTRY.read_text()); certifications=[s for s in registry["sources"] if s["sourceId"] in SOURCE_IDS]
        cases=[]
        missing={"schemaVersion":"source-registry-v1","sources":certifications[1:]}; cases.append(missing)
        blocked=json.loads(json.dumps(certifications)); blocked[0]["reviewSeal"]["permissions"]["redistribute"]=False; cases.append({"schemaVersion":"source-registry-v1","sources":blocked})
        for value in cases:
            path=self.base/f"registry-{len(list(self.base.glob('registry-*')))}.json"; path.write_text(json.dumps(value))
            stderr=io.StringIO()
            with contextlib.redirect_stderr(stderr): self.assertEqual(collector.main(self.cli(path)),1)
            self.assertEqual(stderr.getvalue(),"data-atlas-collector: collection-failed\n"); self.assertFalse(self.candidate.exists()); self.assertFalse(self.receipt.exists())
    def test_live_is_operationally_blocked_before_credential_or_transport(self):
        args=self.cli(); args[args.index("fixture") ]="live"
        real_get=os.environ.get
        def guarded(name,default=None):
            if name=="DATA_GO_KR_SERVICE_KEY": raise AssertionError("credential read")
            return real_get(name,default)
        with mock.patch("scripts.data_atlas.collect.os.environ.get",side_effect=guarded), \
             mock.patch("scripts.data_atlas.collect._preflight_noreplace",side_effect=AssertionError("output preflight")), \
             mock.patch("scripts.data_atlas.collect.AdapterContext.transport",side_effect=AssertionError("transport")), \
             mock.patch("scripts.data_atlas.collect.AdapterContext.fetch_page",side_effect=AssertionError("page/retry")), \
             contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(collector.main(args),1)
        self.assertFalse(self.candidate.exists())
        for source_id in SOURCE_IDS:
            self.assertEqual(ADAPTER.source_status(source_id),{"sourceId":source_id,"registered":True,"operational":False,"reason":LIVE_UNAVAILABLE_REASON})
        for source_id in PRODUCTION_SOURCE_IDS:
            self.assertEqual(ADAPTER.source_status(source_id),{"sourceId":source_id,"registered":True,"operational":False,"reason":"independent-authority-required"})

if __name__=="__main__": unittest.main()
