import contextlib
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import tempfile
import unittest
import urllib.parse
from unittest import mock

from scripts.data_atlas import collect as collector
from scripts.data_atlas.certifications import ADAPTER, LIVE_UNAVAILABLE_REASON

ROOT=Path(__file__).resolve().parents[2]
REGISTRY=ROOT/"data/data-atlas/sources.json"
REGISTRY_SHA256="5efffc8fa65aecc9365405b0c2d9506ce6d2474ce693a56eb5288944bab9ba77"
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
    def test_live_cli_accepts_independent_metadata_file_and_pin_options(self):
        args = self.cli()
        args[args.index("fixture")] = "live"
        args += ["--metadata-input", str(self.base / "metadata.csv"),
                 "--metadata-input-sha256", "a" * 64,
                 "--metadata-observed-at", "2026-01-01T00:00:00Z"]
        parsed = collector._parser().parse_args(args)
        self.assertEqual(parsed.metadata_input, str(self.base / "metadata.csv"))
        self.assertEqual(parsed.metadata_input_sha256, "a" * 64)
        self.assertEqual(parsed.metadata_observed_at, "2026-01-01T00:00:00Z")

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


class ProductionAuthorityIntegrationTests(unittest.TestCase):
    """Exercise copied production code against independently sealed external evidence."""
    def setUp(self):
        import importlib.util
        import subprocess
        self.base=Path(tempfile.mkdtemp(prefix='atlas-authority-',dir=os.environ.get('TMPDIR','/tmp'))).resolve()
        self.mini=self.base/'mini'; self.authority=self.base/'authority'
        for path in [self.mini/'scripts/data_atlas', self.mini/'data/data-atlas/source-reviews', self.mini/'data/data-atlas/schemas', self.authority/'snapshots', self.authority/'decisions']:
            path.mkdir(parents=True,exist_ok=True,mode=0o700)
        self.authority.chmod(0o700)
        for name in ['data-atlas-source-review.mjs','verify-data-atlas-sources.mjs']:
            shutil.copy(ROOT/'scripts'/name,self.mini/'scripts'/name)
        shutil.copy(ROOT/'scripts/data_atlas/certifications.py',self.mini/'scripts/data_atlas/certifications.py')
        shutil.copy(ROOT/'data/data-atlas/source-registry.schema.json',self.mini/'data/data-atlas/source-registry.schema.json')
        for name in ['certification-staged-metadata-v1','certification-general-calendar-v1']:
            shutil.copy(ROOT/'data/data-atlas/schemas'/(name+'.schema.json'),self.mini/'data/data-atlas/schemas'/(name+'.schema.json'))
        spec=importlib.util.spec_from_file_location('scripts.data_atlas.certifications_isolated',self.mini/'scripts/data_atlas/certifications.py')
        self.module=importlib.util.module_from_spec(spec)
        previous=collector.ADAPTERS.get(SERVICE)
        try: spec.loader.exec_module(self.module)
        finally:
            if previous is None: collector.ADAPTERS.pop(SERVICE, None)
            else: collector.ADAPTERS[SERVICE]=previous
        self.registry=self.mini/'data/data-atlas/sources.json'
        sources=[s for s in json.loads(REGISTRY.read_text())['sources'] if s['service']==SERVICE]
        self.assertEqual([s['sourceId'] for s in sources],sorted([*SOURCE_IDS,*PRODUCTION_SOURCE_IDS]))
        for source in sources:
            source['status']='research'; source['reviewSeal']=None
        self.registry.write_text(json.dumps({'schemaVersion':'source-registry-v1','sources':sources}))
        self.env={'DATA_ATLAS_REVIEW_ROOT':str(self.authority),'DATA_ATLAS_REVIEW_ROOTS_JSON':'','DATA_ATLAS_IMPLEMENTER_ACTOR':'impl','DATA_ATLAS_REVIEW_RULE_VERSION':'r1'}
        terms=self.authority/'snapshots/terms.bin'; terms.write_bytes(b'independent terms'); terms.chmod(0o600)
        sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
        review=self.mini/'scripts/data-atlas-source-review.mjs'
        for source in sources:
            sid=source['sourceId']; snapshot=self.authority/'snapshots'/f'{sid}.bin'; snapshot.write_bytes(('evidence '+sid).encode()); snapshot.chmod(0o600)
            request=f'data/data-atlas/source-reviews/{sid}.request.json'
            def run(*args):
                result=subprocess.run(['node',str(review),*args],cwd=self.mini,env={**os.environ,**self.env},capture_output=True,text=True)
                self.assertEqual(result.returncode,0,result.stderr)
            run('init','--source',sid,'--locator',source['canonicalDocumentUrl'],'--snapshot',str(snapshot),'--request',request,'--observed-at','2026-01-01T00:00:00Z')
            decision={'schemaVersion':'source-review-decision-v1','sourceId':sid,'requestSha256':sha(self.mini/request),'snapshotSha256':sha(snapshot),'reviewerActor':'reviewer','decidedAt':'2026-01-02T00:00:00Z','reviewRuleVersion':'r1','status':'approved','permissions':{'storeRaw':True,'quote':False,'summarize':True,'normalize':True,'derive':True,'redistribute':True},'terms':{'url':source['license']['termsUrl'],'observedAt':'2026-01-01T00:00:00Z','bodySha256':sha(terms)},'attribution':source['license']['attribution'],'notes':None}
            decision_path=self.authority/'decisions'/f'{sid}.json'; decision_path.write_text(json.dumps(decision)); decision_path.chmod(0o600)
            run('seal','--request',request,'--decision',str(decision_path),'--decision-sha256',sha(decision_path),'--registry','data/data-atlas/sources.json')
        self.pin=sha(self.registry)
        self.metadata=self.base/'metadata.csv'; self.metadata.write_bytes('자격구분코드,자격구분명,계열명,종목명\r\nT,국가기술자격,기술사,시험\r\nS,국가전문자격,전문,전문 시험\r\n'.encode('cp949'))
        self.metadata_pin=sha(self.metadata)
        run_root=self.base/'run'; run_root.mkdir(mode=0o700); self.raw=run_root/'raw'; self.raw.mkdir(mode=0o700); (self.raw/SERVICE).mkdir(mode=0o700)
        self.parent=self.base/'candidates'; self.parent.mkdir(mode=0o700)
        self.candidate=self.parent/VERSION; self.receipt=run_root/'collection-receipt.json'
        self.args=collector._parser().parse_args(['--service',SERVICE,'--mode','live','--source-registry',str(self.registry),'--source-registry-sha256',self.pin,'--dataset-version',VERSION,'--raw-root',str(self.raw),'--candidate',str(self.candidate),'--output-parent',str(self.parent),'--receipt',str(self.receipt),'--metadata-input',str(self.metadata),'--metadata-input-sha256',self.metadata_pin,'--metadata-observed-at','2026-01-01T00:00:00Z','--generated-at','2026-12-07T00:00:00Z'])
    def tearDown(self): shutil.rmtree(self.base,ignore_errors=True)
    def invoke(self,body=None):
        body=body or b'{"header":{"resultCode":"00"},"body":{"items":[],"totalCount":0}}'
        with mock.patch.dict(os.environ,{**self.env,'DATA_GO_KR_SERVICE_KEY':'credential-sentinel'}), mock.patch.object(self.module,'_schedule_transport',return_value=body) as transport:
            collector.collect(self.args,adapters={SERVICE:self.module.ADAPTER})
            self.last_schedule_url=transport.call_args.args[2]
            return transport.call_count
    def test_live_request_includes_required_data_format(self):
        self.invoke()
        query=urllib.parse.parse_qs(urllib.parse.urlsplit(self.last_schedule_url).query)
        self.assertEqual(query['dataFormat'],['json'])
    def test_real_registry_projects_only_staged_production_authorities(self):
        stderr=io.StringIO()
        with contextlib.redirect_stderr(stderr): self.assertEqual(self.invoke(),1)
        receipt=json.loads(self.receipt.read_text())
        self.assertEqual(receipt['sourceIds'],PRODUCTION_SOURCE_IDS)
        self.assertEqual([source['sourceId'] for source in receipt['sources']],PRODUCTION_SOURCE_IDS)
        self.assertEqual(len(json.loads((self.candidate/'shards/0000.json').read_text())['records']),1)
        self.assertTrue(self.receipt.exists())
        for data in [stderr.getvalue().encode(),self.receipt.read_bytes(),*[p.read_bytes() for p in self.candidate.rglob('*') if p.is_file()]]:
            self.assertNotIn(b'credential-sentinel',data)
    def test_generic_collector_records_no_total_honestly(self):
        body=b'{"header":{"resultCode":"00"},"body":{"items":[]}}'
        self.invoke(body)
        receipt=json.loads(self.receipt.read_text())
        schedule=next(s for s in receipt['sources'] if s['sourceId']==PRODUCTION_SOURCE_IDS[1])
        self.assertIsNone(schedule['declaredTotal'])
        self.assertTrue(schedule['paginationClosure'])
        from jsonschema import Draft202012Validator
        compilation=json.loads((self.candidate/'compilation/certification-receipt.json').read_text())
        schema=json.loads((ROOT/'data/data-atlas/schemas/certification-production-compilation-receipt-v1.schema.json').read_text())
        Draft202012Validator(schema).validate(compilation)
        current=compilation['sourceCounts'][PRODUCTION_SOURCE_IDS[0]]
        self.assertEqual((current['providerRowCount'],current['candidateRecordCount'],current['excludedProfessionalCount']),(2,1,1))
        self.assertEqual(current['payloadSha256'],self.metadata_pin)

    def test_production_vertical_through_immutable_publisher(self):
        import subprocess
        row={key:'' for key in ('description','implYy','implSeq','qualgbCd','qualgbNm','docRegStartDt','docRegEndDt','docExamStartDt','docExamEndDt','docPassDt','pracRegStartDt','pracRegEndDt','pracExamStartDt','pracExamEndDt','pracPassDt')}
        row.update(description='일반 일정',implYy='2026',implSeq='1',qualgbCd='T',qualgbNm='국가기술자격')
        body=json.dumps({'header':{'resultCode':'00'},'body':{'items':[row]}},ensure_ascii=False).encode()
        self.invoke(body)
        env={**os.environ,**self.env,'DATA_ATLAS_NOW':'2026-12-07T01:00:00Z'}
        stderr=[]
        def run(*args):
            result=subprocess.run(list(map(str,args)),cwd=ROOT,env=env,capture_output=True,text=True)
            stderr.append(result.stderr)
            self.assertEqual(result.returncode,0,result.stderr)
            return result
        decisions=self.base/'decision-sets'; decisions.mkdir(mode=0o700)
        decision_set=decisions/'certifications.json'
        args=['node',ROOT/'scripts/data-atlas-decision-set.mjs','--service',SERVICE]
        for sid in PRODUCTION_SOURCE_IDS:
            decision=self.authority/'decisions'/f'{sid}.json'
            args.extend(['--entry',f'{sid}={decision}:{hashlib.sha256(decision.read_bytes()).hexdigest()}'])
        run(*args,'--output',decision_set)
        rendered=self.base/f'{VERSION}-rendered'
        run('node',ROOT/'scripts/renderers/certification.mjs','--input',self.candidate,'--output',rendered,'--generated-at','2026-12-07T00:00:00Z')
        final_parent=self.base/'final'; final_parent.mkdir(mode=0o700)
        final=final_parent/VERSION
        run('node',ROOT/'scripts/finalize-certification-data-atlas-candidate.mjs','--rendered',rendered,'--decision-set',decision_set,'--source-registry',self.registry,'--output',final,'--previous-dataset-version','none')
        manifest=json.loads((final/'manifest.json').read_text())
        self.assertEqual(manifest['exclusions'], ['fees', 'item schedules', 'statistics'])
        self.assertEqual((manifest['sourceObservedAt'],manifest['freshnessState']),('2026-01-01T00:00:00Z','expired'))
        projection=json.loads((final/'verification/certification.json').read_text())
        self.assertEqual(projection['sourcePayloadPins'],[
            {'sourceId':PRODUCTION_SOURCE_IDS[0],'payloadSha256':self.metadata_pin},
            {'sourceId':PRODUCTION_SOURCE_IDS[1],'payloadSha256s':[hashlib.sha256(body).hexdigest()]},
        ])
        run('node','--input-type=module','-e',"import {verifyDataAtlasArtifact} from './scripts/verify-data-atlas-artifacts.mjs'; await verifyDataAtlasArtifact(process.argv[1],{candidatePath:process.argv[2],sourceDecisionSetPath:process.argv[3],sourceRegistryPath:process.argv[4]})",final,final_parent/'candidate-v1.json',decision_set,self.registry)
        public=self.base/'public'; public.mkdir(mode=0o700); (public/SERVICE).mkdir(mode=0o700)
        publish_receipt=self.base/'publish-receipt.json'
        run('node',ROOT/'scripts/publish-data-atlas-artifact.mjs','--candidate',final,'--public-root',public,'--source-registry',self.registry,'--decision-set',decision_set,'--receipt-out',publish_receipt)
        run('node',ROOT/'scripts/verify-data-atlas-artifacts.mjs','--service-root',public/SERVICE,'--decision-set',decision_set,'--source-registry',self.registry)
        record=json.loads((self.candidate/'shards/0000.json').read_text())['records'][0]
        self.assertEqual(record['identifierKind'],'derived-source-row-key-v1')
        self.assertTrue(record['id'].startswith('hrdkorea-15082998-'))
        self.assertNotIn('schedulePartitions',record)
        self.assertEqual(len(json.loads((self.candidate/'calendar/general-2026.json').read_text())['entries']),1)
        self.assertIsNone(json.loads((self.candidate/'compilation/certification-receipt.json').read_text())['sourceCounts'][PRODUCTION_SOURCE_IDS[1]]['declaredTotal'])
        for data in [*map(str.encode,stderr),self.receipt.read_bytes(),publish_receipt.read_bytes(),*[p.read_bytes() for p in public.rglob('*') if p.is_file()]]:
            self.assertNotIn(self.metadata.read_bytes(),data)
            for forbidden in [b'credential-sentinel',b'T100',b'legacy-value']:
                self.assertNotIn(forbidden,data)

    def test_standalone_rejects_credential_in_metadata_and_candidate_before_writes(self):
        for location in ('metadata','candidate'):
            with self.subTest(location=location):
                original_metadata=self.metadata.read_bytes()
                if location=='metadata':
                    self.metadata.write_bytes(original_metadata.replace('시험'.encode('cp949'),b'credential-sentinel'))
                pin=hashlib.sha256(self.metadata.read_bytes()).hexdigest()
                argv=['--metadata-input',str(self.metadata),'--metadata-input-sha256',pin,'--metadata-observed-at','2026-01-01T00:00:00Z','--source-registry',str(self.registry),'--source-registry-sha256',self.pin,'--dataset-version',VERSION,'--generated-at','2026-12-07T00:00:00Z','--output-parent',str(self.parent)]
                original=self.module.ADAPTER.normalize
                def normalize(raw,context):
                    files=original(raw,context)
                    if location=='candidate':files[0]['bytes']+=b'credential-sentinel'
                    return files
                body=b'{"header":{"resultCode":"00"},"body":{"items":[],"totalCount":0}}'
                stderr=io.StringIO()
                with mock.patch.dict(os.environ,{**self.env,'DATA_GO_KR_SERVICE_KEY':'credential-sentinel'}), mock.patch.object(self.module,'_schedule_transport',return_value=body), mock.patch.object(self.module.ADAPTER,'normalize',side_effect=normalize), contextlib.redirect_stderr(stderr):
                    self.assertEqual(self.module.main(argv),1)
                self.assertNotIn('credential-sentinel',stderr.getvalue())
                self.assertEqual(list(self.parent.iterdir()),[])
                if location=='metadata':
                    self.metadata.write_bytes(original_metadata)

    def test_custody_and_metadata_fail_before_sensitive_work(self):
        for mutation in ['missing-custody','wrong-custody','metadata-rewrite','source-set']:
            with self.subTest(mutation=mutation):
                decision=self.authority/'decisions'/f'{PRODUCTION_SOURCE_IDS[0]}.json'; original=decision.read_bytes(); metadata=self.metadata.read_bytes(); registry=self.registry.read_bytes()
                if mutation=='missing-custody': decision.unlink()
                elif mutation=='wrong-custody': decision.write_bytes(b'wrong')
                elif mutation=='metadata-rewrite': self.metadata.write_bytes(b'{invalid rewritten bytes')
                else:
                    value=json.loads(registry); value['sources'].pop(); self.registry.write_text(json.dumps(value)); self.args.source_registry_sha256=hashlib.sha256(self.registry.read_bytes()).hexdigest()
                real_get=os.environ.get; credential_lookups=[]
                def guarded_get(key, default=None):
                    if key=='DATA_GO_KR_SERVICE_KEY':
                        credential_lookups.append(key); raise AssertionError('credential lookup')
                    return real_get(key, default)
                with mock.patch.dict(os.environ,{**self.env,'DATA_GO_KR_SERVICE_KEY':'credential-sentinel'}), mock.patch.object(collector.os.environ,'get',side_effect=guarded_get), mock.patch.object(self.module,'_schedule_transport',side_effect=AssertionError('network')) as transport, mock.patch.object(collector.AdapterContext,'credential_for',side_effect=AssertionError('credential')) as credential, mock.patch.object(self.module.codecs,'decode',side_effect=AssertionError('metadata decoded')) as decode:
                    if mutation!='metadata-rewrite':
                        with mock.patch.object(self.module,'_read_regular',side_effect=AssertionError('metadata opened')) as opened:
                            with self.assertRaises(collector.CollectionError): collector.collect(self.args,adapters={SERVICE:self.module.ADAPTER})
                            opened.assert_not_called()
                    else:
                        with self.assertRaises(collector.CollectionError): collector.collect(self.args,adapters={SERVICE:self.module.ADAPTER})
                    decode.assert_not_called(); transport.assert_not_called(); credential.assert_not_called(); self.assertEqual(credential_lookups,[])
                self.assertFalse(self.candidate.exists()); self.assertFalse(self.receipt.exists())
                decision.write_bytes(original); decision.chmod(0o600); self.metadata.write_bytes(metadata); self.registry.write_bytes(registry); self.args.source_registry_sha256=self.pin

if __name__=="__main__": unittest.main()
