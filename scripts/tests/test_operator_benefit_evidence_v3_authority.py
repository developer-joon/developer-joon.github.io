"""Independent authority packaging and all-rework coverage."""
import os
from pathlib import Path
import unittest
from unittest.mock import patch

from scripts.operator_benefits import evidence_v3_acquisition as acq, evidence_v3_authority as authority, evidence_v3_schema as v3
from scripts.operator_benefits.evidence_v3_transport import TransportError
from scripts.tests import test_operator_benefit_evidence_v3_acquisition as acquisition_tests


class AuthorityTests(unittest.TestCase):
    def setUp(self):
        fixture = acquisition_tests.EndToEndTests('test_permit_and_deny')
        fixture.setUp()
        self.addCleanup(fixture.doCleanups)
        self.fixture = fixture
        root = fixture.root
        (root/'acquisition').mkdir(mode=0o700)
        (root/'authority').mkdir(mode=0o700)
        handoff = root/'handoff'; handoff.mkdir(mode=0o700)
        for n in range(10): (handoff/f'shard-{n:02d}').mkdir(mode=0o700)
        self.env = patch.dict(os.environ, {'PRIORITY_V3_WORKSPACE':str(root), 'OPERATOR_PRIORITY_ADJUDICATION_ROOT':str(handoff),
            'RETENTION_POLICY_ROOT':str(fixture.policy), 'RETENTION_POLICY_MANIFEST_SHA256':fixture.policy_pin})
        self.env.start(); self.addCleanup(self.env.stop)
        def failed(url, *, budget): raise TransportError('connect_failed')
        args = fixture.args(); args['observer_id'] = authority.OBSERVER
        acq.acquire_shard(**args, output_parent=root/'acquisition', output_leaf='00', fetcher=failed, checked_at='2026-11-29T00:00:00Z')
        self.handoff = handoff/'shard-00'

    def decisions(self):
        authority.init('00')
        data = (self.handoff/'draft.jsonl').read_bytes()
        path = self.handoff/'decisions.jsonl'; path.write_bytes(data); path.chmod(0o600)
        return data, v3.digest(data)

    def test_all_rework_has_one_row_and_ledger_entry_per_selection(self):
        data, pin = self.decisions()
        result = authority.seal('00', pin)
        self.assertEqual(result['row_count'], 24)
        root = self.fixture.root/'authority'/'00'
        rows = v3.parse_canonical_jsonl((root/'authority-rows.jsonl').read_bytes())
        ledger = v3.parse_canonical_jsonl((root/'authority-row-ledger.jsonl').read_bytes())
        self.assertEqual([r['binding_id'] for r in rows], [r['binding_id'] for r in ledger])
        self.assertEqual([r['binding_id'] for r in rows], [r['binding_id'] for r in self.fixture.rows[::10]])
        self.assertTrue(all(r['snapshot_permission'] == 'unavailable' and r['reason_codes'] for r in rows))
        self.assertTrue(all(all(r[k] is None for k in ('response_sha256','snapshot_sha256','extraction_sha256','extraction_version','spans','rights_evidence_sha256')) for r in rows))
        self.assertEqual([v3.authority_row_digest(r) for r in rows], [r['evidence_authority_row_sha256'] for r in ledger])
        self.assertEqual((root/'registry-candidate.jsonl').read_bytes(), b'')
        files = {p.relative_to(root).as_posix():p.read_bytes() for p in root.rglob('*') if p.is_file()}
        package_pin = v3.package_tree_digest(files)
        self.assertEqual(authority.verify('00', pin, package_pin), result)
        ledger_path = root/'authority-row-ledger.jsonl'
        original = ledger_path.read_bytes()
        ledger_path.write_bytes(b'')
        with self.assertRaises(Exception): authority.verify('00', pin, package_pin)
        ledger_path.write_bytes(original)
        self.assertEqual((self.handoff/'draft.jsonl').read_bytes(), data)
        self.assertEqual((self.handoff/'decisions.jsonl').read_bytes(), data)
        with self.assertRaises(Exception): authority.verify('00', pin, '0'*64)
        with self.assertRaises(Exception): authority.seal('00', pin)
        with self.assertRaises(Exception): authority.init('00')

    def test_decision_coverage_pin_and_custody(self):
        data, pin = self.decisions()
        path = self.handoff/'decisions.jsonl'
        for changed in (b''.join(data.splitlines(keepends=True)[1:]), data + data.splitlines(keepends=True)[0]):
            path.write_bytes(changed)
            with self.assertRaises(Exception): authority.seal('00', v3.digest(changed))
        path.write_bytes(data)
        with self.assertRaises(Exception): authority.seal('00', '0'*64)
        path.chmod(0o644)
        with self.assertRaises(Exception): authority.seal('00', pin)
        self.assertFalse((self.fixture.root/'authority'/'00').exists())

    def test_unretained_cannot_be_approved_or_invent_evidence(self):
        data, _ = self.decisions()
        rows = v3.parse_canonical_jsonl(data)
        rows[0]['review_status'] = 'complete_independent_authority'
        changed = acq._jsonl(rows)
        (self.handoff/'decisions.jsonl').write_bytes(changed)
        with self.assertRaises(Exception): authority.seal('00', v3.digest(changed))

    def test_decision_symlink_and_hardlink_rejected(self):
        data, pin = self.decisions()
        path = self.handoff/'decisions.jsonl'
        target = self.handoff/'other'; path.rename(target)
        path.symlink_to(target.name)
        with self.assertRaises(Exception): authority.seal('00', pin)
        path.unlink()
        os.link(target, path)
        with self.assertRaises(Exception): authority.seal('00', pin)
        self.assertEqual(target.read_bytes(), data)

    def test_permitting_requires_retained_evidence_and_exact_policy(self):
        import shutil
        shutil.rmtree(self.fixture.root/'acquisition'/'00')
        args = self.fixture.args(); args['observer_id'] = authority.OBSERVER
        acq.acquire_shard(**args, output_parent=self.fixture.root/'acquisition', output_leaf='00', fetcher=self.fixture.fetch, checked_at='2026-11-29T00:00:00Z')
        data, _ = self.decisions()
        rows = v3.parse_canonical_jsonl(data)
        rows[0].update(review_status='complete_independent_authority', body_integrity_review='verified',
            check_time_review='verified', retained_span_entailment='entailed', entity_review='exact_entity',
            source_kind_review='company_owned_page', rights_review='official_factual_paraphrase_policy', reason_codes=[])
        path = self.handoff/'decisions.jsonl'
        rows[0]['rights_review'] = 'public_access_only'
        bad = acq._jsonl(rows); path.write_bytes(bad)
        with self.assertRaises(Exception): authority.seal('00', v3.digest(bad))
        rows[0]['rights_review'] = 'official_factual_paraphrase_policy'
        good = acq._jsonl(rows); path.write_bytes(good)
        authority.seal('00', v3.digest(good))
        root = self.fixture.root/'authority'/'00'
        self.assertEqual(len(v3.parse_canonical_jsonl((root/'registry-candidate.jsonl').read_bytes())), 1)
        self.assertEqual(len(v3.parse_canonical_jsonl((root/'authority-row-ledger.jsonl').read_bytes())), 24)
