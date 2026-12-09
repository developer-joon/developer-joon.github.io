import argparse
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
from scripts.data_atlas.apartments import ApartmentAdapter, ADAPTER, LIVE_UNAVAILABLE_REASON, SOURCE_IDS
from scripts.data_atlas.http_transport import BoundedResponse

ROOT=Path(__file__).resolve().parents[2]
FIXTURE=ROOT/"scripts/fixtures/data-atlas/apartments/synthetic-golden-apartments.json"
REGISTRY=ROOT/"data/data-atlas/sources.json"
PIN="79b420d9740cb5bde407262600d206f46089ece34fb9214b404846862436b679"
VERSION="2026-12-01-apartments"


class MockTransport:
    def __init__(self, endpoint, bodies, calls, **limits):
        self.endpoint=endpoint;self.bodies=bodies;self.calls=calls;self.limits=limits
    def request(self, url, **kwargs):
        self.calls.append((self.endpoint,url,kwargs,self.limits))
        return BoundedResponse(200,(),self.bodies[self.endpoint],"application/json","utf-8")


class ApartmentCollectorTests(unittest.TestCase):
    def setUp(self):
        self.base=Path(tempfile.mkdtemp(prefix="atlas-apt-",dir=os.environ.get("TMPDIR")));os.chmod(self.base,0o700)
        self.run_root=self.base/"run";self.run_root.mkdir(mode=0o700);self.raw=self.run_root/"raw";self.raw.mkdir(mode=0o700);(self.raw/"apartments").mkdir(mode=0o700)
        self.parent=self.base/"candidates";self.parent.mkdir(mode=0o700);self.candidate=self.parent/VERSION;self.receipt=self.run_root/"collection-receipt.json"
    def tearDown(self):shutil.rmtree(self.base,ignore_errors=True)
    def args(self,mode="fixture"):
        return argparse.Namespace(service="apartments",mode=mode,source_registry=str(REGISTRY),source_registry_sha256=PIN,dataset_version=VERSION,raw_root=str(self.raw),candidate=str(self.candidate),output_parent=str(self.parent),receipt=str(self.receipt),fixture_input=str(FIXTURE),accept_synthetic_input=True,generated_at="2026-12-01T00:00:00+09:00")

    def test_common_collector_fixture_counts_raw_rows_separately_and_emits_intermediate(self):
        result=collector.collect(self.args(),adapters={"apartments":ADAPTER})
        self.assertEqual(result["rowCount"],4);self.assertEqual(len(result["sources"]),4)
        self.assertEqual([x["sourceId"] for x in result["sources"]],list(SOURCE_IDS))
        shard=json.loads((self.candidate/"shards/0000.json").read_text())
        self.assertEqual(len(shard["records"]),1)
        private=json.loads((self.candidate/"compilation/apartment-receipt.json").read_text())
        self.assertEqual(private["providerRowCount"],4);self.assertEqual(private["candidateRecordCount"],1)
        self.assertFalse(any("manifest" in p.as_posix() or "verification" in p.as_posix() for p in self.candidate.rglob("*")))

    def test_mock_live_uses_real_common_collector_transport_and_same_normalizer(self):
        fixture=json.loads(FIXTURE.read_text());registry=json.loads(REGISTRY.read_text())
        sources={x["sourceId"]:x for x in registry["sources"] if x["service"]=="apartments"}
        bodies={sources[source]["endpoints"][0]["url"]:(json.dumps({"rows":fixture["sources"][source]},sort_keys=True,separators=(",",":")).encode()+b"\n") for source in SOURCE_IDS}
        calls=[];adapter=ApartmentAdapter(mock_live=True)
        factory=lambda endpoint,**limits:MockTransport(endpoint,bodies,calls,**limits)
        with mock.patch.dict(os.environ,{"DATA_GO_KR_SERVICE_KEY":"mock-only-not-a-real-credential"}):
            result=collector.collect(self.args("live"),adapters={"apartments":adapter},transport_factory=factory)
        self.assertEqual(len(calls),4);self.assertEqual(result["rowCount"],4)
        fixture_record=json.loads((self.candidate/"shards/0000.json").read_text())["records"][0]
        shutil.rmtree(self.candidate);shutil.rmtree(self.raw/"apartments"/VERSION);self.receipt.unlink()
        fixture_result=collector.collect(self.args(),adapters={"apartments":ApartmentAdapter()})
        self.assertEqual(fixture_result["rowCount"],4)
        self.assertEqual(json.loads((self.candidate/"shards/0000.json").read_text())["records"], [fixture_record])

    def test_live_default_adapter_fails_closed_before_credential_transport_or_output(self):
        guarded=self.args("live")
        real_get=os.environ.get
        def env(name,default=None):
            if name=="DATA_GO_KR_SERVICE_KEY":raise AssertionError("credential read")
            return real_get(name,default)
        with mock.patch("scripts.data_atlas.collect.os.environ.get",side_effect=env), \
             mock.patch("scripts.data_atlas.collect._preflight_noreplace",side_effect=AssertionError("output preflight")), \
             mock.patch("scripts.data_atlas.collect.AdapterContext.transport",side_effect=AssertionError("transport")):
            with self.assertRaises(collector.CollectionError):collector.collect(guarded,adapters={"apartments":ADAPTER})
        self.assertFalse(self.candidate.exists());self.assertFalse(self.receipt.exists())
        for source in SOURCE_IDS:
            self.assertEqual(ADAPTER.source_status(source),{"sourceId":source,"registered":True,"operational":False,"reason":LIVE_UNAVAILABLE_REASON})

    def test_cli_registers_adapter_and_sanitizes_failure(self):
        args=["--service","apartments","--mode","fixture","--source-registry",str(REGISTRY),"--source-registry-sha256",PIN,"--dataset-version",VERSION,"--raw-root",str(self.raw),"--candidate",str(self.candidate),"--output-parent",str(self.parent),"--receipt",str(self.receipt),"--fixture-input",str(FIXTURE),"--generated-at","2026-12-01T00:00:00+09:00","--accept-synthetic"]
        self.assertEqual(collector.main(args),0)
        self.assertTrue((self.candidate/"shards/0000.json").is_file())
        shutil.rmtree(self.candidate);shutil.rmtree(self.raw/"apartments"/VERSION);self.receipt.unlink()
        args[args.index(str(FIXTURE))]=str(self.base/"missing-secret-name")
        stderr=io.StringIO()
        with contextlib.redirect_stderr(stderr):self.assertEqual(collector.main(args),1)
        self.assertEqual(stderr.getvalue(),"data-atlas-collector: collection-failed\n")


if __name__=="__main__":unittest.main()
