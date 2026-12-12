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
import copy

from scripts.data_atlas import collect as collector
from scripts.data_atlas.apartments import ApartmentAdapter, ADAPTER, LIVE_UNAVAILABLE_REASON, SOURCE_IDS
from scripts.data_atlas.http_transport import BoundedResponse

ROOT=Path(__file__).resolve().parents[2]
FIXTURE=ROOT/"scripts/fixtures/data-atlas/apartments/synthetic-golden-apartments.json"
REGISTRY=ROOT/"data/data-atlas/sources.json"
PIN="0aaafccf26041c2dfd32e3a57afaf20919d05302420556c59802553ce36fe208"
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

    def test_exact_provider_row_limit_accepts_metadata_arrays_larger_than_row_count(self):
        result=collector.collect(self.args(),adapters={"apartments":ApartmentAdapter()},limits={"rows":4})
        self.assertEqual(result["rowCount"],4)
        self.assertEqual(json.loads((self.candidate/"compilation/apartment-receipt.json").read_text())["candidateRecordCount"],1)

    def test_caller_row_limit_rejects_before_record_construction_or_normalizer(self):
        value=json.loads(FIXTURE.read_text())
        for source in SOURCE_IDS:
            second=copy.deepcopy(value["sources"][source][0]);second["kaptCode"]="SYNTH-KAPT-0002"
            value["sources"][source].append(second)
        fixture=self.base/"two-rows-each.json";fixture.write_text(json.dumps(value))
        args=self.args();args.fixture_input=str(fixture)
        with mock.patch("scripts.data_atlas.apartments.validate_record",side_effect=AssertionError("record construction")) as construct, \
             mock.patch.object(ApartmentAdapter,"normalize",side_effect=AssertionError("normalizer")) as normalize:
            with self.assertRaises(collector.CollectionError):
                collector.collect(args,adapters={"apartments":ApartmentAdapter()},limits={"rows":1})
        construct.assert_not_called();normalize.assert_not_called()

    def test_programmatic_mock_live_requires_explicit_test_transport_before_network_constructor(self):
        adapter=ApartmentAdapter(mock_live=True)
        with mock.patch.dict(os.environ,{"DATA_GO_KR_SERVICE_KEY":"mock-only-not-a-real-credential"}), \
             mock.patch.object(collector.AdapterContext,"transport",side_effect=AssertionError("network constructor")) as constructor:
            with self.assertRaises(collector.CollectionError):collector.collect(self.args("live"),adapters={"apartments":adapter})
        constructor.assert_not_called()

    def _rehash_receipt_descriptor(self,stage,relative):
        receipt_path=stage/"compilation/apartment-receipt.json";receipt=json.loads(receipt_path.read_text());body=(stage/relative).read_bytes()
        descriptor=next(item for item in receipt["files"] if item["path"]==relative)
        descriptor["sha256"]=hashlib.sha256(body).hexdigest();descriptor["byteCount"]=len(body)
        receipt_path.write_bytes((json.dumps(receipt,ensure_ascii=False,sort_keys=True,separators=(",",":"))+"\n").encode())

    def _run_staged_mutation(self,mutate):
        fired=False
        def hook(event):
            nonlocal fired
            if event!="during_candidate_staging" or fired:return
            stages=list(self.parent.glob(".stage-*"))
            if not stages:return
            stage=stages[0]
            required=(stage/"compilation/apartment-receipt.json",stage/"search-index.json",stage/"shards/0000.json",stage/"schemas/apartment-management-cost-v1.schema.json")
            if all(path.exists() for path in required):fired=True;mutate(stage)
        with self.assertRaises(collector.CollectionError):collector.collect(self.args(),adapters={"apartments":ApartmentAdapter()},mutation_hook=hook)
        self.assertTrue(fired);self.assertFalse(self.candidate.exists());self.assertFalse(self.receipt.exists())

    def test_staged_candidate_exact_semantic_closure_mutation_matrix(self):
        def schema(stage):
            path=stage/"schemas/apartment-management-cost-v1.schema.json";path.write_bytes(b'{"type":"null"}\n');self._rehash_receipt_descriptor(stage,"schemas/apartment-management-cost-v1.schema.json")
        def index_extra(stage):
            path=stage/"search-index.json";value=json.loads(path.read_text());value["records"].append(copy.deepcopy(value["records"][0]));path.write_text(json.dumps(value));self._rehash_receipt_descriptor(stage,"search-index.json")
        def index_route(stage):
            path=stage/"search-index.json";value=json.loads(path.read_text());value["records"][0]["shard"]="shards/9999.json";path.write_text(json.dumps(value));self._rehash_receipt_descriptor(stage,"search-index.json")
        def index_missing(stage):
            path=stage/"search-index.json";value=json.loads(path.read_text());value["records"].clear();path.write_text(json.dumps(value));self._rehash_receipt_descriptor(stage,"search-index.json")
        def index_duplicate_id(stage):
            path=stage/"search-index.json";value=json.loads(path.read_text());value["records"].append(copy.deepcopy(value["records"][0]));path.write_text(json.dumps(value));self._rehash_receipt_descriptor(stage,"search-index.json")
        def extra_shard(stage):(stage/"shards/9999.json").write_bytes(b'{}\n')
        def missing_shard_record(stage):
            path=stage/"shards/0000.json";value=json.loads(path.read_text());value["records"].clear();path.write_text(json.dumps(value));self._rehash_receipt_descriptor(stage,"shards/0000.json")
        def source_digest(stage):
            path=stage/"shards/0000.json";value=json.loads(path.read_text());value["records"][0]["sourcePayloadSha256"]="0"*64;path.write_text(json.dumps(value));self._rehash_receipt_descriptor(stage,"shards/0000.json")
        def receipt(stage):
            path=stage/"compilation/apartment-receipt.json";value=json.loads(path.read_text());value["sourceCounts"][SOURCE_IDS[0]]["payloadSha256"]="0"*64;value["providerRowCount"]+=1;value["candidateRecordCount"]+=1;value["files"][0]["recordCount"]+=1;value["inventoryTotals"]["files"]+=1;path.write_text(json.dumps(value))
        for name,mutation in (("schema",schema),("index-extra",index_extra),("index-missing",index_missing),("index-duplicate-id",index_duplicate_id),("index-route",index_route),("extra-shard",extra_shard),("missing-shard-record",missing_shard_record),("source-digest",source_digest),("receipt",receipt)):
            with self.subTest(name=name):
                self._run_staged_mutation(mutation)
                (self.raw/"apartments").mkdir(exist_ok=True)


if __name__=="__main__":unittest.main()
