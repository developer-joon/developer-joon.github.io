import copy
import hashlib
import json
from pathlib import Path
import unittest

from scripts.operator_benefits import evidence_v3_schema as v3
from scripts.operator_benefits.schema import SchemaError, canonical_json_bytes

ROOT = Path(__file__).resolve().parents[1] / 'fixtures/operator-benefits-evidence-v3'

def read(name):
    return (ROOT / name).read_bytes()

def rows(name):
    return v3.parse_canonical_jsonl(read(name))

class EvidenceV3ContractTest(unittest.TestCase):
    def setUp(self):
        self.selection = rows('selection-input.jsonl')[0]
        self.receipt = rows('acquisition/transport-receipts.jsonl')[0]
        self.evidence = rows('acquisition/evidence-records.jsonl')[0]
        self.decision = rows('adjudication-decisions.jsonl')[0]
        self.manifest = v3.parse_canonical_json(read('acquisition/manifest.json'))
        self.contract = v3.parse_canonical_json(read('contracts.json'))

    def rejects(self, function, value):
        with self.assertRaises(SchemaError):
            function(value)

    def test_fixture_and_exact_keys(self):
        v3.validate_selection(self.selection)
        v3.validate_receipt(self.receipt)
        v3.validate_evidence(self.evidence)
        v3.validate_decision(self.decision)
        v3.validate_acquisition_manifest(self.manifest)
        v3.validate_contract(self.contract)
        for fn, obj in ((v3.validate_selection, self.selection), (v3.validate_receipt, self.receipt), (v3.validate_evidence, self.evidence), (v3.validate_decision, self.decision), (v3.validate_acquisition_manifest, self.manifest), (v3.validate_contract, self.contract)):
            for key in obj:
                changed = copy.deepcopy(obj); del changed[key]
                self.rejects(fn, changed)
            changed = copy.deepcopy(obj); changed['extra'] = 'x'
            self.rejects(fn, changed)

    def test_json_wire_format(self):
        for data in (b'{"a":1,"a":2}', b'{ "a":1}', b'{"a":NaN}', b'\xff'):
            self.rejects(v3.parse_canonical_json, data)
        for data in (b'{"a":1}', b'{"a":1}\r\n', b'{"a":1}\n\n', b' ' * 65536 + b'\n'):
            self.rejects(v3.parse_canonical_jsonl, data)

    def test_counts_bounds_and_sharding(self):
        self.assertEqual(v3.shard_counts(), [24]*5 + [23]*5)
        for key, value in [('baseline_v2_binding_count',1204), ('priority_selected_count',234), ('unselected_v2_rework_count',969), ('full_v2_completion',True)]:
            obj = copy.deepcopy(self.contract); obj[key] = value
            self.rejects(v3.validate_contract, obj)
        self.assertEqual(self.contract['bounds'], v3.BOUNDS)

    def test_selection_binding_and_pins(self):
        for key in ('binding_id','binding_sha256','source_url_sha256','binding_material_b64','company_id_utf8_b64','canonical_url_utf8_b64','source_review_row_sha256'):
            obj = copy.deepcopy(self.selection); obj[key] = 'INVALID'
            self.rejects(v3.validate_selection, obj)
        obj = copy.deepcopy(self.receipt); obj['response_sha256'] = 'A'*64
        self.rejects(v3.validate_receipt, obj)
        obj = copy.deepcopy(self.receipt); obj['checked_at'] = '2026-11-29T00:00:00+00:00'
        self.rejects(v3.validate_receipt, obj)

    def test_snapshot_and_span_contract(self):
        for key, value in [('snapshot_permission','unknown'), ('body_sha256',None), ('extraction_sha256',None), ('extraction_version',''), ('spans',{})]:
            obj = copy.deepcopy(self.evidence); obj[key] = value
            self.rejects(v3.validate_evidence, obj)
        for purpose in ('benefit','entity','ownership','rights'):
            for key in ('original_offset','original_length','original_sha256','normalized_offset','normalized_length','normalized_sha256'):
                obj = copy.deepcopy(self.evidence); del obj['spans'][purpose][key]
                self.rejects(v3.validate_evidence, obj)
            obj = copy.deepcopy(self.evidence); obj['spans'][purpose]['original_offset'] = -1
            self.rejects(v3.validate_evidence, obj)
        obj = copy.deepcopy(self.evidence); obj['snapshot_permission'] = 'denied'
        self.rejects(v3.validate_evidence, obj)
        obj = copy.deepcopy(self.evidence); obj['body_sha256'] = None
        self.rejects(v3.validate_evidence, obj)

    def test_authority_policy_matrix(self):
        v3.require_permitting(self.decision, self.receipt, self.evidence, b'Synthetic evidence', b'Synthetic evidence')
        for key, values in {'entity_review':['hostname_only','group_only','affiliate_only'], 'source_kind_review':['third_party'], 'rights_review':['public_access_only','unavailable'], 'quote_publication_allowed':[True], 'adjudicator_id':[self.decision['observer_id']], 'review_status':['pending'], 'retained_span_entailment':['unverified'], 'blocked_occurrence_count':[1], 'flags':[['x']]}.items():
            for value in values:
                obj = copy.deepcopy(self.decision); obj[key] = value
                with self.assertRaises(SchemaError): v3.require_permitting(obj, self.receipt, self.evidence, b'Synthetic evidence', b'Synthetic evidence')
        obj = copy.deepcopy(self.decision); obj['source_kind_review'] = 'public_agency_record'; obj['entity_review'] = 'public_agency_exact_record'
        v3.require_permitting(obj, self.receipt, self.evidence, b'Synthetic evidence', b'Synthetic evidence')
        obj['entity_review'] = 'exact_entity'
        with self.assertRaises(SchemaError): v3.require_permitting(obj, self.receipt, self.evidence, b'Synthetic evidence', b'Synthetic evidence')


class ExpandedV3ContractTest(EvidenceV3ContractTest):
    def authority(self, suffix=''):
        row = copy.deepcopy(self.decision)
        if suffix: row['binding_id'] = 'binding-' + suffix * 64
        row.update({key: '1'*64 for key in v3.AUTHORITY_BINDING_KEYS - {'company_id', 'checked_at', 'extraction_version', 'spans', 'snapshot_permission'}})
        row.update(company_id='COMPANY-1', checked_at=self.receipt['checked_at'], extraction_version='EXTRACT-1', spans=copy.deepcopy(self.evidence['spans']), snapshot_permission='allowed')
        return row

    def test_unretained_authority_requires_explicit_rework_and_no_evidence(self):
        for permission in ('denied', 'unavailable'):
            row = self.authority()
            row.update(snapshot_permission=permission, review_status='pending', reason_codes=['NO_RETAINED_EVIDENCE'])
            for key in ('response_sha256', 'snapshot_sha256', 'extraction_sha256', 'extraction_version', 'spans', 'rights_evidence_sha256'): row[key] = None
            v3.validate_authority_row(row)
            for key, value in [('review_status', 'complete_independent_authority'), ('reason_codes', []), ('response_sha256', '1'*64), ('spans', {})]:
                self.rejects(v3.validate_authority_row, dict(row, **{key:value}))

    def test_authority_manifest_and_complete_row(self):
        row = self.authority()
        v3.validate_authority_row(row)
        for key in row:
            changed = copy.deepcopy(row); del changed[key]
            self.rejects(v3.validate_authority_row, changed)
        for key in ('evidence_authority_row_sha256', 'evidence_authority_package_sha256', 'priority_registry_sha256', 'authority_digest'):
            self.rejects(v3.validate_authority_row, dict(row, **{key:'a'*64}))
        manifest = dict(schema_version=v3.VERSIONS['authority'], shard_id='00', authority_row_count=2, **{k:'1'*64 for k in v3.AUTHORITY_MANIFEST_KEYS if k.endswith('_sha256')})
        v3.validate_authority_manifest(manifest)
        for key in manifest:
            changed = dict(manifest); del changed[key]
            self.rejects(v3.validate_authority_manifest, changed)
        for key in ('evidence_authority_package_sha256', 'priority_registry_sha256', 'authority_digest'):
            self.rejects(v3.validate_authority_manifest, dict(manifest, **{key:'1'*64}))

    def test_actual_retained_bytes_and_spans(self):
        body = b'Synthetic evidence'
        v3.verify_retained_bytes(self.evidence, self.receipt, body, body)
        for b, e in ((None,body),(body,None),(body+b'x',body),(body,body+b'x')):
            with self.assertRaises(SchemaError): v3.verify_retained_bytes(self.evidence,self.receipt,b,e)
        for purpose in self.evidence['spans']:
            for field in ('original_offset','original_length','original_sha256','normalized_offset','normalized_length','normalized_sha256'):
                obj = copy.deepcopy(self.evidence)
                obj['spans'][purpose][field] = 'f'*64 if field.endswith('sha256') else 1
                with self.assertRaises(SchemaError): v3.verify_retained_bytes(obj,self.receipt,body,body)
        denied = copy.deepcopy(self.evidence); denied.update(snapshot_permission='denied', body_sha256=None, extraction_sha256=None, spans={})
        v3.verify_retained_bytes(denied,self.receipt,None,None)
        with self.assertRaises(SchemaError): v3.verify_retained_bytes(denied,self.receipt,body,None)

    def test_multirow_reopening(self):
        rows = sorted([self.authority(), self.authority('2')], key=lambda r:r['binding_id'])
        ledger = [dict(binding_id=r['binding_id'], evidence_authority_row_sha256=v3.authority_row_digest(r)) for r in rows]
        data = b''.join(canonical_json_bytes(x)+b'\n' for x in ledger)
        lp = v3.digest(data)
        manifest = dict(schema_version=v3.VERSIONS['authority'], shard_id='00', authority_row_count=2, **{k:'1'*64 for k in v3.AUTHORITY_MANIFEST_KEYS if k.endswith('_sha256')})
        manifest['authority_row_ledger_sha256'] = lp
        files = {'manifest.json':canonical_json_bytes(manifest), 'authority-row-ledger.jsonl':data, 'authority-rows.jsonl':b''.join(canonical_json_bytes(r)+b'\n' for r in rows)}
        assignments = {r['binding_id']:'00' for r in rows}
        package = v3.package_tree_digest(files)
        pins = dict(priority_selection_sha256='1'*64, priority_registry_sha256='2'*64, evidence_authority_package_sha256=package, evidence_authority_row_sha256=ledger[0]['evidence_authority_row_sha256'])
        args = [pins,'00',manifest,files,data,rows,rows[0]['binding_id'],package,lp,'1'*64,'2'*64,assignments]
        v3.verify_shard_join(*args)
        for index, value in ((1,'01'),(4,data+b'\n'),(5,rows[:1]),(6,'binding-'+'f'*64),(7,'f'*64),(8,'f'*64),(9,'f'*64),(10,'f'*64),(11,{r['binding_id']:'01' for r in rows})):
            bad = list(args); bad[index]=value
            with self.assertRaises(SchemaError): v3.verify_shard_join(*bad)
        for changed in (ledger[::-1], ledger[:1]+ledger[:1]):
            changed_data=b''.join(canonical_json_bytes(x)+b'\n' for x in changed)
            m=dict(manifest,authority_row_ledger_sha256=v3.digest(changed_data)); f=dict(files, **{'manifest.json':canonical_json_bytes(m),'authority-row-ledger.jsonl':changed_data}); p=v3.package_tree_digest(f)
            badpins=dict(pins,evidence_authority_package_sha256=p)
            with self.assertRaises(SchemaError): v3.verify_shard_join(badpins,'00',m,f,changed_data,rows,rows[0]['binding_id'],p,v3.digest(changed_data),'1'*64,'2'*64,assignments)

    def test_exact_import_and_policy_matrix(self):
        import itertools
        for source, entity, rights in itertools.product(('company_owned_page','public_agency_record','third_party'), ('exact_entity','public_agency_exact_record','hostname_only','group_only','affiliate_only','brand_only','regional_entity_only','third_party','conflict','unresolved'), ('official_factual_paraphrase_policy','explicit_permissive_reuse','public_access_only','explicit_prohibition','unavailable')):
            row=dict(self.decision,source_kind_review=source,entity_review=entity,rights_review=rights)
            permitted=(source,entity) in {('company_owned_page','exact_entity'),('public_agency_record','public_agency_exact_record')} and rights in {'official_factual_paraphrase_policy','explicit_permissive_reuse'}
            if permitted: v3.require_permitting(row,self.receipt,self.evidence,b'Synthetic evidence',b'Synthetic evidence')
            else:
                with self.assertRaises(SchemaError): v3.require_permitting(row,self.receipt,self.evidence,b'Synthetic evidence',b'Synthetic evidence')
        envelope={k:'1'*64 for k in v3.ENVELOPE_KEYS}
        envelope.update(producer_id='PRODUCER',reviewer_id='REVIEWER',reviewed_at='2026-11-29T00:00:00Z',import_schema_version='operator-benefit-public-import-v1')
        v3.validate_envelope(envelope)
        for key in envelope:
            bad=dict(envelope); del bad[key]
            self.rejects(v3.validate_envelope,bad)
        for key in ('authority_digest','evidence_authority_row_digest','private_origin'):
            self.rejects(v3.validate_envelope,dict(envelope,**{key:'1'*64}))
        for artifact, keys in v3.PUBLIC_KEYS.items():
            row={key: ('a'*64 if key=='record_digest' else 'https://example.com/' if key=='url' else '2026-11-29T00:00:00Z' if key=='checked_at' else [] if key=='limitation_codes' else 'VALUE') for key in keys}
            if artifact == 'registry': row.update(binding_id=self.selection['binding_id'],source_kind='company_owned_page',ownership_scope='exact_entity',rights_status='paraphrase_allowed')
            v3.validate_public_projection(artifact,row)
            self.rejects(lambda x:v3.validate_public_projection(artifact,x),dict(row,private_origin={'body':'secret'}))

    def test_aggregate_artifact_contexts_and_recursive_privacy(self):
        pin = 'f'*64
        artifacts = {
            'manifest': dict(schema_version=v3.VERSIONS['aggregate'], priority_selection_sha256='1'*64,
                priority_registry_sha256='2'*64, packages=[dict(shard_id='00', evidence_authority_package_sha256='3'*64,
                authority_row_ledger_sha256='4'*64, authority_row_count=1)]),
            'canonical-decisions': [dict(binding_id=self.selection['binding_id'], status='accepted', reason_codes=['OK'])],
            'priority-rework': [dict(binding_id=self.selection['binding_id'], reason_codes=['REWORK'])],
            'priority-source-registry': [dict(binding_id=self.selection['binding_id'], company_id='COMPANY-1',
                source_kind='company_owned_page', ownership_scope='exact_entity', rights_status='paraphrase_allowed',
                checked_at=self.receipt['checked_at'], quote_publication_allowed=False)],
            'aggregate-summary': dict(baseline_v2_binding_count=1205, priority_selected_count=235,
                priority_adjudicated_count=1, accepted_count=1, rejected_count=0, rework_count=0,
                unselected_v2_rework_count=970, full_v2_completion=False),
        }
        for artifact, value in artifacts.items():
            v3.validate_aggregate_tree(artifact, value, {pin})
            obj = value[0] if isinstance(value, list) else value
            for key in obj:
                bad = copy.deepcopy(value); target = bad[0] if isinstance(bad, list) else bad; del target[key]
                with self.subTest(artifact=artifact, missing=key), self.assertRaises(SchemaError):
                    v3.validate_aggregate_tree(artifact, bad, {pin})
            for key, leaked in [('evidence_authority_row_sha256',pin), ('alias',pin),
                                ('mapping',{self.selection['binding_id']:pin}), (pin,'x')]:
                bad = copy.deepcopy(value); target = bad[0] if isinstance(bad, list) else bad; target[key] = leaked
                with self.subTest(artifact=artifact, key=key), self.assertRaises(SchemaError):
                    v3.validate_aggregate_tree(artifact, bad, {pin})
        for key, value in [('alias',pin), ('binding_id',self.selection['binding_id']), ('status','accepted')]:
            bad=copy.deepcopy(artifacts['manifest']); bad['packages'][0][key]=value
            with self.assertRaises(SchemaError): v3.validate_aggregate_tree('manifest',bad,{pin})
        bad=copy.deepcopy(artifacts['manifest']); bad['packages'][0]['authority_row_ledger_sha256']=pin
        with self.assertRaises(SchemaError): v3.validate_aggregate_tree('manifest',bad,{pin})
        with self.assertRaises(SchemaError): v3.validate_aggregate_tree('unknown',{}, {pin})

    def test_aggregate_checksum_sidecar(self):
        names = ('manifest.json', 'canonical-decisions.jsonl', 'priority-rework.jsonl',
                 'priority-source-registry.jsonl', 'aggregate-summary.json')
        files={name:name.encode() for name in names}
        data=b''.join((v3.digest(files[name])+'  '+name+'\n').encode() for name in sorted(names))
        v3.validate_aggregate_checksums(data,files,{'f'*64})
        for bad in (data+b'\n', data.replace(b'manifest.json',b'alias.json'), data.replace(data[:64],b'f'*64)):
            with self.assertRaises(SchemaError): v3.validate_aggregate_checksums(bad,files,{'f'*64})
        with self.assertRaises(SchemaError): v3.validate_aggregate_checksums(data,dict(files,extra=b'x'),{'f'*64})
        with self.assertRaises(SchemaError): v3.validate_aggregate_checksums(data,files,{v3.digest(files['manifest.json'])})

    def test_authority_row_source_closure_mutations(self):
        selection_bytes = read('selection-input.jsonl')
        s, r, e, d, m = self.selection, self.receipt, self.evidence, self.decision, self.manifest
        row = dict(d, binding_sha256=s['binding_sha256'], company_id=v3.b64(s['company_id_utf8_b64']).decode(),
            source_url_sha256=s['source_url_sha256'], priority_selection_sha256=v3.digest(selection_bytes),
            selection_row_sha256=v3.digest(canonical_json_bytes(s)), acquisition_manifest_sha256=v3.digest(canonical_json_bytes(m)),
            transport_receipt_sha256=v3.digest(canonical_json_bytes(r)), evidence_record_sha256=v3.digest(canonical_json_bytes(e)),
            response_sha256=r['response_sha256'], canonical_locator_sha256=v3.digest(v3.b64(s['canonical_url_utf8_b64'])),
            checked_at=r['checked_at'], snapshot_sha256=e['body_sha256'],
            retention_policy_sha256=v3.digest(e['retention_policy_version'].encode()), extraction_sha256=e['extraction_sha256'],
            extraction_version=e['extraction_version'], spans=copy.deepcopy(e['spans']), snapshot_permission='allowed',
            rights_evidence_sha256=v3.digest(canonical_json_bytes(e['spans']['rights'])))
        args = [row, selection_bytes, m, r, e, d]
        v3.verify_authority_row_closure(*args)
        # Source-review provenance is independent of the acquisition index.
        different = copy.deepcopy(s)
        different['source_review_shard'] = '09'
        different_bytes = canonical_json_bytes(different) + b'\n'
        different_manifest = dict(m, priority_selection_sha256=v3.digest(different_bytes))
        different_row = dict(row, priority_selection_sha256=v3.digest(different_bytes),
            selection_row_sha256=v3.digest(canonical_json_bytes(different)),
            acquisition_manifest_sha256=v3.digest(canonical_json_bytes(different_manifest)))
        v3.verify_authority_row_closure(different_row, different_bytes, different_manifest, r, e, d)
        # An earlier selected row moves the same binding to acquisition shard 01.
        import base64
        first = copy.deepcopy(different)
        company = b'OTHER'
        url = b'https://other.example/'
        material = company + b'\0' + url
        first.update(binding_id='binding-' + v3.digest(b'operator-benefit-source-binding-v1\0' + material),
            binding_sha256=v3.digest(material), source_url_sha256=v3.digest(url),
            company_id_utf8_b64=base64.b64encode(company).decode(),
            canonical_url_utf8_b64=base64.b64encode(url).decode(),
            binding_material_b64=base64.b64encode(material).decode())
        two = canonical_json_bytes(first) + b'\n' + different_bytes
        second_manifest = dict(m, shard_id='01', priority_selection_sha256=v3.digest(two))
        second_row = dict(different_row, priority_selection_sha256=v3.digest(two),
            acquisition_manifest_sha256=v3.digest(canonical_json_bytes(second_manifest)))
        v3.verify_authority_row_closure(second_row, two, second_manifest, r, e, d)
        wrong_manifest = dict(second_manifest, shard_id='09')
        wrong_row = dict(second_row, acquisition_manifest_sha256=v3.digest(canonical_json_bytes(wrong_manifest)))
        with self.assertRaises(SchemaError):
            v3.verify_authority_row_closure(wrong_row, two, wrong_manifest, r, e, d)
        for key in v3.AUTHORITY_BINDING_KEYS:
            bad=copy.deepcopy(row)
            if key == 'spans': bad[key]['rights']['original_offset'] += 1
            elif key == 'company_id': bad[key]='OTHER'
            elif key == 'checked_at': bad[key]='2026-11-28T00:00:00Z'
            elif key == 'extraction_version': bad[key]='OTHER'
            else: bad[key]='f'*64
            # Keep the standalone response/snapshot invariant intact when testing either pin.
            if key in ('response_sha256','snapshot_sha256'): bad['response_sha256']=bad['snapshot_sha256']='f'*64
            with self.subTest(pin=key), self.assertRaises(SchemaError): v3.verify_authority_row_closure(bad,*args[1:])
        for index, key, val in [(2,'observer_id','OTHER'),(3,'checked_at','2026-11-28T00:00:00Z'),
                                (4,'retention_policy_version','OTHER'),(5,'review_status','pending')]:
            bad=copy.deepcopy(args); bad[index][key]=val
            with self.subTest(source=key), self.assertRaises(SchemaError): v3.verify_authority_row_closure(*bad)
        with self.assertRaises(SchemaError): v3.verify_authority_row_closure(row,selection_bytes+selection_bytes,*args[2:])

    def test_bounds_roles_and_hash_scopes(self):
        self.assertEqual(v3.digest(b'{"a":1}\n'), hashlib.sha256(b'{"a":1}\n').hexdigest())
        self.assertNotEqual(v3.digest(b'{"a":1}\n'), v3.digest(b'{"a":1}'))
        self.assertEqual(v3.authority_row_digest(self.authority()), hashlib.sha256(canonical_json_bytes(self.authority())).hexdigest())
        files={'z':b'z','a':b'a'}
        expected=hashlib.sha256(b'operator-benefit-evidence-authority-v3-package\0'+b''.join(k.encode()+b'\0'+hashlib.sha256(files[k]).digest()+b'\n' for k in sorted(files))).hexdigest()
        self.assertEqual(v3.package_tree_digest(files),expected)
        self.assertNotEqual(v3.package_tree_digest(dict(files,z=b'changed')),expected)
        for value in ('a', 'YQ', 'YQ==\n', 'A'*25004): self.rejects(v3.b64,value)
        self.assertEqual(v3.b64('YQ=='),b'a')
        for value in ('x'*4097, '가'*4097, '\ud800'):
            self.rejects(v3.text,value)
        for value in (-1,26,True):
            self.rejects(v3.validate_acquisition_manifest,dict(self.manifest,row_count=value))
        self.rejects(v3.validate_decision,dict(self.decision,adjudicator_id=self.decision['observer_id']))
        for key, value in (('body_integrity_review','unverified'),('check_time_review','unverified'),('duplicate_occurrence_count',1),('flag_occurrence_counts',{'X':1})):
            with self.assertRaises(SchemaError): v3.require_permitting(dict(self.decision,**{key:value}),self.receipt,self.evidence,b'Synthetic evidence',b'Synthetic evidence')
        for key, value in (('status_code',199),('status_code',300),('substantive',False),('credential_free_https',False)):
            with self.assertRaises(SchemaError): v3.require_permitting(self.decision,dict(self.receipt,**{key:value}),self.evidence,b'Synthetic evidence',b'Synthetic evidence')
        with self.assertRaises(SchemaError): v3.require_permitting(self.decision,self.receipt,self.evidence,None,None)

if __name__ == '__main__': unittest.main()
