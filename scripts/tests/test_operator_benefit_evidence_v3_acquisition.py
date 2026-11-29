"""Acquisition fanout and publisher contract."""
import unittest
from scripts.operator_benefits import evidence_v3_acquisition as acquisition

class AcquisitionTests(unittest.TestCase):
    def test_fanout(self):
        assignments = acquisition.shard_assignments([str(i) for i in range(235)])
        self.assertEqual([len(assignments[f'{i:02}']) for i in range(10)], [24]*5+[23]*5)
        self.assertEqual(assignments['00'], [str(i) for i in range(0, 235, 10)])

    def test_v3_publisher_bounds_and_no_clobber(self):
        import tempfile
        from pathlib import Path
        from scripts.operator_benefits.evidence_v3_schema import BOUNDS
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'package'
            payload = b'x' * BOUNDS['decoded_bytes']
            acquisition.publish_package(path, {'bodies/example': payload})
            self.assertEqual((path / 'bodies/example').read_bytes(), payload)
            with self.assertRaises(Exception):
                acquisition.publish_package(path, {'bodies/example': b'other'})
            self.assertEqual((path / 'bodies/example').read_bytes(), payload)
            with self.assertRaises(ValueError):
                acquisition.package_files({'body': b'x' * (BOUNDS['decoded_bytes'] + 1)})

    def test_wire_budget_boundary(self):
        from scripts.operator_benefits.evidence_v3_transport import AcquisitionBudget, TransportError
        budget = AcquisitionBudget()
        budget.add_wire(128 * 1024 * 1024)
        with self.assertRaises(TransportError):
            budget.add_wire(1)

    def test_package_total_includes_checksums(self):
        from unittest.mock import patch
        from scripts.operator_benefits.evidence_v3_schema import BOUNDS
        files = {'body': b'x' * 100}
        total = sum(map(len, acquisition.package_files(files).values()))
        with patch.dict(BOUNDS, {'package_bytes': total}):
            acquisition.package_files(files)
        with patch.dict(BOUNDS, {'package_bytes': total - 1}):
            with self.assertRaises(ValueError):
                acquisition.package_files(files)

class EndToEndTests(unittest.TestCase):
    def setUp(self):
        import tempfile, base64
        from pathlib import Path
        from scripts.operator_benefits import evidence_v3_schema as v3
        from scripts.operator_benefits.schema import canonical_json_bytes
        self.temp = tempfile.TemporaryDirectory(); self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name); self.selection = self.root/'selection'; self.policy = self.root/'policy'
        self.body = b'Synthetic company provides a clearly described employee benefit.'
        rows = []
        for i in range(235):
            company = f'COMPANY-{i:03}'.encode(); url = f'https://example.com/{i}'.encode(); material = company+b'\0'+url
            enc = lambda x: base64.b64encode(x).decode()
            rows.append({'binding_id':'binding-'+v3.digest(b'operator-benefit-source-binding-v1\0'+material), 'binding_sha256':v3.digest(material), 'source_url_sha256':v3.digest(url), 'canonical_url_utf8_b64':enc(url), 'company_id_utf8_b64':enc(company), 'binding_material_b64':enc(material), 'source_review_shard':'00', 'source_review_row_sha256':'a'*64})
        self.rows = sorted(rows, key=lambda x:x['binding_id'])
        data = b''.join(canonical_json_bytes(r)+b'\n' for r in self.rows); self.pin = v3.digest(data)
        acquisition.publish_package(self.selection, {'priority-selection.jsonl':data, 'manifest.json':canonical_json_bytes({'schema_version':v3.VERSIONS['selection'], 'priority_selection_sha256':self.pin, 'selected_set_sha256':self.pin})+b'\n'})
        span = {'original_offset':0, 'original_length':len(self.body), 'original_sha256':v3.digest(self.body), 'normalized_offset':0, 'normalized_length':len(self.body), 'normalized_sha256':v3.digest(self.body)}
        decisions = [{'binding_id':self.rows[0]['binding_id'], 'snapshot_permission':'allowed', 'spans':{k:span.copy() for k in ('benefit','entity','ownership','rights')}}, {'binding_id':self.rows[10]['binding_id'], 'snapshot_permission':'denied', 'spans':{}}]
        data = canonical_json_bytes({'version':'POLICY-1', 'decisions':decisions}); self.policy_pin = v3.digest(data)
        self.policy.mkdir(mode=0o700); (self.policy/'policy.json').write_bytes(data); (self.policy/'policy.json').chmod(0o600)
    def fetch(self, url, *, budget):
        return self.body, {'status_code':200, 'content_type':'text/plain', 'wire_bytes':len(self.body), 'decoded_bytes':len(self.body), 'credential_free_https':True, 'substantive':True}
    def args(self, shard='00'):
        return dict(selection_root=self.selection, selection_sha256=self.pin, shard_id=shard, observer_id='OBSERVER', retention_policy_root=self.policy, retention_policy_sha256=self.policy_pin)
    def acquire(self, shard='00'):
        return acquisition.acquire_shard(**self.args(shard), output_parent=self.root, output_leaf='out'+shard, fetcher=self.fetch, checked_at='2026-11-29T00:00:00Z')
    def verify(self, shard='00'):
        return acquisition.verify_shard(**self.args(shard), shard_root=self.root/('out'+shard))
    def test_permit_and_deny(self):
        result=self.acquire(); self.assertEqual(result['retained_count'],1); self.assertEqual(self.verify(),result)
    def test_privacy(self):
        self.acquire(); self.assertEqual(len(list((self.root/'out00'/'bodies').iterdir())),1)
        self.assertNotIn(self.body, (self.root/'out00'/'evidence-records.jsonl').read_bytes())
    def test_body_tamper(self):
        self.acquire(); p=next((self.root/'out00'/'bodies').iterdir()); p.write_bytes(b'tamper')
        with self.assertRaises(Exception): self.verify()
    def test_extra_file(self):
        self.acquire(); (self.root/'out00'/'extra').write_bytes(b'x')
        with self.assertRaises(Exception): self.verify()
    def test_policy_pin(self):
        self.policy_pin='0'*64
        with self.assertRaises(Exception): self.acquire()
    def test_selection_pin(self):
        self.pin='0'*64
        with self.assertRaises(Exception): self.acquire()
    def test_no_clobber(self):
        self.acquire()
        with self.assertRaises(Exception): self.acquire()
    def test_partial(self):
        self.acquire('09'); self.assertEqual(self.verify('09')['row_count'],23); self.assertFalse((self.root/'out00').exists())
    def test_all_shards(self):
        results=[self.acquire(f'{i:02}') for i in range(10)]
        self.assertEqual([r['row_count'] for r in results],[24]*5+[23]*5)
        ids=[]
        import json
        for i in range(10): ids.extend(json.loads(line)['binding_id'] for line in (self.root/f'out{i:02}'/'evidence-records.jsonl').read_text().splitlines())
        self.assertEqual(set(ids),{r['binding_id'] for r in self.rows}); self.assertEqual(len(ids),235)
    def test_cli_verify(self):
        import subprocess, sys
        self.acquire(); args=self.args(); cmd=[sys.executable,'scripts/acquire-operator-benefit-evidence-v3.py','verify-shard']
        for k,v in args.items(): cmd.extend(['--'+k.replace('_','-'),str(v)])
        cmd.extend(['--shard-root',str(self.root/'out00')]); result=subprocess.run(cmd,capture_output=True,text=True)
        self.assertEqual(result.returncode,0,result.stderr); self.assertNotIn('https://',result.stdout+result.stderr)
    def test_bad_span_fails_without_publication(self):
        self.body=b'changed response body'
        with self.assertRaises(Exception): self.acquire()
        self.assertFalse((self.root/'out00').exists())
    def test_transport_failure_is_unavailable(self):
        import json
        from scripts.operator_benefits.evidence_v3_transport import TransportError
        def failed(url, *, budget): raise TransportError('connect_failed')
        result=acquisition.acquire_shard(**self.args(), output_parent=self.root, output_leaf='out00', fetcher=failed, checked_at='2026-11-29T00:00:00Z')
        self.assertEqual(result['retained_count'],0)
        records=[json.loads(x) for x in (self.root/'out00'/'evidence-records.jsonl').read_text().splitlines()]
        self.assertTrue(all(x['snapshot_permission']=='unavailable' for x in records))
        self.verify()
    def test_pdf_extraction(self):
        from scripts.operator_benefits import evidence_v3_schema as v3
        body=b'%PDF-1.4\nBT (Some employee benefit text) Tj ET\n%%EOF'
        extracted, version=acquisition._extraction(body,'application/pdf')
        self.assertEqual((extracted,version),(b'Some employee benefit text','EXTRACT-PDF-1'))
        span={'original_offset':0,'original_length':len(body),'original_sha256':v3.digest(body),'normalized_offset':0,'normalized_length':len(extracted),'normalized_sha256':v3.digest(extracted)}
        bid=self.rows[0]['binding_id']
        record={'binding_id':bid,'snapshot_permission':'allowed','retention_policy_version':'POLICY-1','body_sha256':v3.digest(body),'extraction_sha256':v3.digest(extracted),'extraction_version':version,'spans':{k:span for k in ('benefit','entity','ownership','rights')}}
        receipt={'binding_id':bid,'checked_at':'2026-11-29T00:00:00Z','response_sha256':v3.digest(body),'status_code':200,'substantive':True,'credential_free_https':True}
        v3.verify_retained_bytes(record,receipt,body,extracted)
