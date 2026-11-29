"""Exact priority union and immutable aggregate publication."""
import copy
import json
import os
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

from scripts.operator_benefits import evidence_v3_acquisition as acq, evidence_v3_authority as authority, evidence_v3_schema as v3
from scripts.tests import test_operator_benefit_evidence_v3_acquisition as fixtures
from scripts.operator_benefits.evidence_v3_transport import TransportError
from scripts.operator_benefits import evidence_v3_aggregate as aggregate


def dict_paths(value, path=()):
    """Enumerate every dictionary, including those under arrays of arrays."""
    if isinstance(value, dict):
        yield path
        for key, child in value.items():
            yield from dict_paths(child, path + (key,))
    elif isinstance(value, list):
        for index, child in enumerate(value):
            yield from dict_paths(child, path + (index,))


def assert_private_mutations(test, artifact, value, row_digests, binding):
    pin = next(iter(row_digests))
    mutations = [
        ('evidence_authority_row_sha256', '1' * 64),
        ('harmless', pin), ('harmless', 'prefix-' + pin + '-suffix'),
        (pin, 'value'), ('mapping', {binding: pin}),
        ('authority_digest', '1' * 64), ('row_hash', pin),
        ('sourceURL', 'https://example.test/private'),
        ('source_path', '/private/source'), ('company_name', 'Private Company'),
        ('description', 'private source text'), ('alias', 'x' * 4097),
    ]
    v3.validate_aggregate_tree(artifact, value, row_digests)
    for path in dict_paths(value):
        for key, payload in mutations:
            altered = copy.deepcopy(value)
            target = altered
            for step in path:
                target = target[step]
            target[key] = payload
            with test.subTest(artifact=artifact, path=path, key=key, payload=type(payload).__name__):
                with test.assertRaisesRegex(v3.SchemaError, '^evidence-v3-schema$'):
                    v3.validate_aggregate_tree(artifact, altered, {pin})
        # A known digest in an otherwise valid field must be rejected by privacy,
        # even when its syntax is permitted by that field's contract.
        original = value
        for step in path: original = original[step]
        for key, old in original.items():
            if isinstance(old, str) and len(old) == 64 and all(c in '0123456789abcdef' for c in old):
                altered = copy.deepcopy(value)
                target = altered
                for step in path: target = target[step]
                target[key] = pin
                with test.subTest(artifact=artifact, path=path, replacement=key):
                    with test.assertRaisesRegex(v3.SchemaError, '^evidence-v3-schema$'):
                        v3.validate_aggregate_tree(artifact, altered, {pin})


class AggregateTests(unittest.TestCase):
    def setUp(self):
        f = fixtures.EndToEndTests('test_permit_and_deny'); f.setUp(); self.addCleanup(f.doCleanups)
        self.f = f; root = f.root
        for name in ('acquisition', 'authority', 'handoff'): (root/name).mkdir(mode=0o700)
        for n in range(10): (root/'handoff'/f'shard-{n:02}').mkdir(mode=0o700)
        env = patch.dict(os.environ, {'PRIORITY_V3_WORKSPACE':str(root), 'OPERATOR_PRIORITY_ADJUDICATION_ROOT':str(root/'handoff'), 'RETENTION_POLICY_ROOT':str(f.policy), 'RETENTION_POLICY_MANIFEST_SHA256':f.policy_pin})
        env.start(); self.addCleanup(env.stop)
        def failed(url, *, budget): raise TransportError('connect_failed')
        self.pins = []
        for n in range(10):
            shard = f'{n:02}'
            args = f.args(); args.update(shard_id=shard, observer_id=authority.OBSERVER)
            acq.acquire_shard(**args, output_parent=root/'acquisition', output_leaf=shard, fetcher=failed, checked_at='2026-11-29T00:00:00Z')
            authority.init(shard)
            handoff = root/'handoff'/f'shard-{shard}'
            data = (handoff/'draft.jsonl').read_bytes(); (handoff/'decisions.jsonl').write_bytes(data); (handoff/'decisions.jsonl').chmod(0o600)
            authority.seal(shard, v3.digest(data))
            package = root/'authority'/shard
            files = {p.name:p.read_bytes() for p in package.iterdir()}
            self.pins.append((shard, v3.package_tree_digest(files)))
        self.selection_pin = v3.digest((root/'selection'/'priority-selection.jsonl').read_bytes())

    def test_build_verify_and_pins(self):
        root = self.f.root; out = root/'aggregate'
        script = 'scripts/aggregate-operator-benefit-evidence-v3.py'
        base = ['--selection-sha256', self.selection_pin, '--output', str(out)]
        for shard, package_pin in reversed(self.pins): base.extend(['--shard-package-pin', shard, package_pin])
        ledgers = [entry for n in range(10) for entry in v3.parse_canonical_jsonl(
            (root/'authority'/f'{n:02}'/'authority-row-ledger.jsonl').read_bytes())]
        row_digests = {entry['evidence_authority_row_sha256'] for entry in ledgers}
        binding = ledgers[0]['binding_id']
        captures = []
        build = subprocess.run([sys.executable, script, 'build', *base], capture_output=True, text=True)
        captures.append(build)
        self.assertEqual(build.returncode, 0, build.stderr)
        result = json.loads(build.stdout)
        self.assertEqual((result['accepted_count'], result['rework_count']), (0, 235))
        self.assertFalse(result['full_v2_completion'])
        self.assertEqual(len(list(out.iterdir())), 6)
        pin = v3.digest((out/'priority-source-registry.jsonl').read_bytes())
        self.assertEqual(aggregate.verify(self.selection_pin, self.pins, out, pin), result)
        verify = subprocess.run([sys.executable, script, 'verify', *base, '--priority-registry-sha256', pin], capture_output=True, text=True)
        captures.append(verify)
        for capture in captures:
            self.assertEqual(capture.returncode, 0, capture.stderr)
            self.assertEqual(capture.stderr, '')
            self.assertEqual(json.loads(capture.stdout), result)
            assert_private_mutations(self, 'aggregate-summary', json.loads(capture.stdout), row_digests, binding)
            self.assertNotIn(str(root), capture.stdout + capture.stderr)
        for name in ('manifest', 'canonical-decisions', 'priority-rework', 'priority-source-registry', 'aggregate-summary'):
            path = out/(name + ('.json' if name in ('manifest', 'aggregate-summary') else '.jsonl'))
            data = path.read_bytes()
            value = (v3.parse_canonical_json(data) if path.suffix == '.json' else
                     v3.parse_canonical_jsonl(data) if data else [])
            assert_private_mutations(self, name, value, row_digests, binding)
        with self.assertRaises(Exception): aggregate.verify(self.selection_pin, self.pins, out, '0'*64)
        with self.assertRaises(Exception): aggregate.build(self.selection_pin, self.pins[:-1], root/'partial')
        self.assertFalse((root/'partial').exists())
        with self.assertRaises(Exception): aggregate.build(self.selection_pin, self.pins, out)
        (out/'aggregate-summary.json').write_bytes(b'{}')
        with self.assertRaises(Exception): aggregate.verify(self.selection_pin, self.pins, out, pin)

    def test_permitting_is_reconstructed_from_retained_evidence(self):
        import shutil
        root = self.f.root
        shutil.rmtree(root/'acquisition'/'00'); shutil.rmtree(root/'authority'/'00')
        args = self.f.args(); args.update(shard_id='00', observer_id=authority.OBSERVER)
        acq.acquire_shard(**args, output_parent=root/'acquisition', output_leaf='00', fetcher=self.f.fetch, checked_at='2026-11-29T00:00:00Z')
        handoff = root/'handoff'/'shard-00'; path = handoff/'decisions.jsonl'
        rows = v3.parse_canonical_jsonl(path.read_bytes())
        rows[0].update(review_status='complete_independent_authority', body_integrity_review='verified', check_time_review='verified', retained_span_entailment='entailed', entity_review='exact_entity', source_kind_review='company_owned_page', rights_review='official_factual_paraphrase_policy', reason_codes=[])
        data = acq._jsonl(rows); path.write_bytes(data)
        authority.seal('00', v3.digest(data))
        package = root/'authority'/'00'; files = {p.name:p.read_bytes() for p in package.iterdir()}
        self.pins[0] = ('00', v3.package_tree_digest(files))
        output = root/'aggregate'; summary = aggregate.build(self.selection_pin, self.pins, output)
        self.assertEqual((summary['accepted_count'], summary['rework_count']), (1, 234))
        registry = v3.parse_canonical_jsonl((output/'priority-source-registry.jsonl').read_bytes())
        self.assertEqual(registry[0]['binding_id'], rows[0]['binding_id'])
        self.assertFalse(registry[0]['quote_publication_allowed'])
        ledger_values = [entry['evidence_authority_row_sha256'] for n in range(10) for entry in v3.parse_canonical_jsonl((root/'authority'/f'{n:02}'/'authority-row-ledger.jsonl').read_bytes())]
        for file in output.iterdir():
            contents = file.read_bytes()
            self.assertNotIn(b'evidence_authority_row_sha256', contents)
            for digest in ledger_values: self.assertNotIn(digest.encode(), contents)

    def test_wrong_package_and_selection_pins_fail(self):
        with self.assertRaises(Exception): aggregate.build('0'*64, self.pins, self.f.root/'bad')
        pins = list(self.pins); pins[0] = ('00', '0'*64)
        with self.assertRaises(Exception): aggregate.build(self.selection_pin, pins, self.f.root/'bad')
        with self.assertRaises(Exception): aggregate.build(self.selection_pin, self.pins[:-1] + [self.pins[0]], self.f.root/'bad')

    def test_cli_errors_are_fixed(self):
        script = Path('scripts/aggregate-operator-benefit-evidence-v3.py')
        for command in ('build', 'verify'):
            result = subprocess.run([sys.executable, str(script), command, '--selection-sha256', self.selection_pin, '--output', str(self.f.root/'bad')], capture_output=True, text=True)
            self.assertEqual(result.returncode, 1)
            self.assertEqual(result.stdout, '')
            self.assertEqual(result.stderr, 'AGGREGATE_FAILED\n')


class PrivacyTests(unittest.TestCase):
    def test_recursive_mutations_rejected_in_every_artifact(self):
        pin = 'a'*64
        binding = 'binding-' + 'b'*64
        values = {
            'manifest': {'schema_version':v3.VERSIONS['aggregate'], 'priority_selection_sha256':'1'*64, 'priority_registry_sha256':'2'*64, 'packages':[{'shard_id':'00', 'evidence_authority_package_sha256':'3'*64, 'authority_row_ledger_sha256':'4'*64, 'authority_row_count':24}]},
            'canonical-decisions':[{'binding_id':binding, 'status':'rework', 'reason_codes':['REWORK_REQUIRED']}],
            'priority-rework':[{'binding_id':binding, 'reason_codes':['REWORK_REQUIRED']}],
            'priority-source-registry':[{'binding_id':binding, 'company_id':'KR-BIZ-1234567890', 'source_kind':'company_owned_page', 'ownership_scope':'exact_entity', 'rights_status':'paraphrase_allowed', 'checked_at':'2026-11-29T00:00:00Z', 'quote_publication_allowed':False}],
            'aggregate-summary':{'baseline_v2_binding_count':1205, 'priority_selected_count':235, 'priority_adjudicated_count':235, 'accepted_count':0, 'rejected_count':0, 'rework_count':235, 'unselected_v2_rework_count':970, 'full_v2_completion':False},
        }
        for name, value in values.items():
            assert_private_mutations(self, name, value, {pin}, binding)
