import hashlib
import json
import os
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest import mock

from scripts.operator_benefits import apply_envelope as apply_module
from scripts.operator_benefits import import_bundle as import_module
from scripts.operator_benefits.apply_envelope import ApplyEnvelopeError, build_apply_envelope
from scripts.operator_benefits.import_bundle import create_import, verify_import_output
from scripts.operator_benefits.review import build_decision_template, create_review
from scripts.tests.test_operator_benefit_candidates import Fixture, digest, jsonl_bytes


REVIEWED_AT = "2026-11-26T00:00:00Z"
ARTIFACTS = (
    "import-batch.json",
    "reviewed-items.jsonl",
    "operator-publications.jsonl",
    "operator-publication-sources.jsonl",
)


class ApplyEnvelopeCase(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.fixture = Fixture(self.root)
        self.fixture.compile()
        self.candidate = self.fixture.parent / "candidate"
        self.decisions = self.root / "decisions.jsonl"
        rows = build_decision_template(self.candidate, self.fixture.inputs)
        for row in rows:
            row.update(decision="approved", reason_codes=[], entailment=True,
                       exact_entity_scope=True, paraphrase_safe=True)
        self.decisions.write_bytes(jsonl_bytes(rows))
        self.decision_pin = digest(self.decisions.read_bytes())
        review_parent = self.root / "reviews"
        review_parent.mkdir(mode=0o700)
        create_review(candidate_dir=self.candidate, candidate_inputs=self.fixture.inputs,
                      decision_path=self.decisions, decision_sha256=self.decision_pin,
                      producer_id="producer-alpha", reviewer_id="reviewer-beta",
                      reviewed_at=REVIEWED_AT, output_parent=review_parent,
                      output_leaf="receipt")
        self.receipt = review_parent / "receipt"
        import_parent = self.root / "imports"
        import_parent.mkdir(mode=0o700)
        create_import(candidate_dir=self.candidate, candidate_inputs=self.fixture.inputs,
                      decision_path=self.decisions, decision_sha256=self.decision_pin,
                      producer_id="producer-alpha", reviewer_id="reviewer-beta",
                      reviewed_at=REVIEWED_AT, receipt_dir=self.receipt,
                      output_parent=import_parent, output_leaf="bundle")
        self.bundle = import_parent / "bundle"
        verify_import_output(candidate_dir=self.candidate, candidate_inputs=self.fixture.inputs,
                             decision_path=self.decisions, decision_sha256=self.decision_pin,
                             producer_id="producer-alpha", reviewer_id="reviewer-beta",
                             reviewed_at=REVIEWED_AT, receipt_dir=self.receipt,
                             import_dir=self.bundle)

    def tearDown(self):
        self.temp.cleanup()

    def build(self):
        return build_apply_envelope(
            self.bundle, action="approve",
            batch_id="81000000-0000-0000-0000-000000000010",
            reviewed_item_namespace="82000000-0000-0000-0000",
            publication_namespace="83000000-0000-0000-0000",
        )

    def assert_bundle_rejected(self):
        with self.assertRaises(ApplyEnvelopeError) as caught:
            self.build()
        self.assertNotIn(str(self.bundle), str(caught.exception))
        return caught.exception.reason

    def test_real_task5_bytes_transform_losslessly_to_rpc_envelope(self):
        result = self.build()
        self.assertEqual(result.envelope["bundle"]["import_batch"],
                         json.loads((self.bundle / "import-batch.json").read_bytes()))
        for filename, key in zip(ARTIFACTS[1:],
                                 ("reviewed_items", "operator_publications",
                                  "operator_publication_sources"), strict=True):
            expected = [json.loads(line) for line in (self.bundle / filename).read_bytes().splitlines()]
            self.assertEqual(result.envelope["bundle"][key], expected)
        self.assertEqual(result.sha256s, {
            filename: hashlib.sha256((self.bundle / filename).read_bytes()).hexdigest()
            for filename in ARTIFACTS
        })
        self.assertEqual(result.rpc_arguments[0], "task5-compatibility")
        self.assertEqual(result.rpc_arguments[2:], tuple(result.sha256s[name] for name in ARTIFACTS))

    def test_self_consistent_authority_mutation_with_fixed_checksum_rejects(self):
        batch_path = self.bundle / "import-batch.json"
        batch = json.loads(batch_path.read_bytes())
        batch["producer_id"] = "producer-forged"
        batch_path.write_text(json.dumps(batch, sort_keys=True, separators=(",", ":")) + "\n")
        with self.assertRaises(ApplyEnvelopeError) as caught:
            build_apply_envelope(
                self.bundle, action="approve",
                batch_id="81000000-0000-0000-0000-000000000010",
                reviewed_item_namespace="82000000-0000-0000-0000",
                publication_namespace="83000000-0000-0000-0000",
            )
        self.assertEqual(caught.exception.reason, "artifact-checksum")

    def test_missing_and_extra_entries_reject(self):
        for mutation in ("missing", "extra"):
            with self.subTest(mutation=mutation):
                copy = self.root / mutation
                shutil.copytree(self.bundle, copy)
                self.bundle = copy
                if mutation == "missing":
                    (copy / "SHA256SUMS").unlink()
                else:
                    (copy / "undeclared.txt").write_bytes(b"undeclared")
                self.assertEqual(self.assert_bundle_rejected(), "artifact-inventory")
                self.bundle = self.root / "imports" / "bundle"

    def test_undeclared_directory_and_nested_residue_reject(self):
        residue = self.bundle / "undeclared"
        residue.mkdir()
        (residue / "nested").write_bytes(b"residue")
        self.assertEqual(self.assert_bundle_rejected(), "artifact-inventory")

    def test_symlink_directory_and_file_reject(self):
        outside = self.root / "outside"
        outside.mkdir()
        for mutation in ("directory", "file"):
            with self.subTest(mutation=mutation):
                copy = self.root / f"symlink-{mutation}"
                shutil.copytree(self.bundle, copy)
                self.bundle = copy
                if mutation == "directory":
                    (copy / "linked-dir").symlink_to(outside, target_is_directory=True)
                else:
                    target = copy / "import-batch.json"
                    target.unlink()
                    target.symlink_to(self.root / "imports" / "bundle" / target.name)
                self.assertEqual(self.assert_bundle_rejected(), "artifact-inventory")
                self.bundle = self.root / "imports" / "bundle"

    def test_hard_link_rejects(self):
        target = self.bundle / "import-batch.json"
        linked = self.root / "hard-linked-import-batch.json"
        os.link(target, linked)
        self.assertEqual(self.assert_bundle_rejected(), "artifact-inventory")

    def test_fifo_rejects_without_reading_or_blocking(self):
        target = self.bundle / "import-batch.json"
        target.unlink()
        os.mkfifo(target)
        real_read = os.read
        with mock.patch.object(import_module.os, "read", wraps=real_read) as reading:
            self.assertEqual(self.assert_bundle_rejected(), "artifact-inventory")
        reading.assert_not_called()

    def test_oversized_expected_file_rejects_before_any_read(self):
        target = self.bundle / "reviewed-items.jsonl"
        target.write_bytes(b"")
        os.truncate(target, import_module._IMPORT_MAX_FILE_BYTES + 1)
        with mock.patch.object(import_module.os, "read", wraps=os.read) as reading:
            self.assertEqual(self.assert_bundle_rejected(), "artifact-inventory")
        reading.assert_not_called()

    def test_aggregate_oversize_rejects_before_any_read(self):
        for name in ARTIFACTS[:3]:
            os.truncate(self.bundle / name, import_module._IMPORT_MAX_FILE_BYTES)
        with mock.patch.object(import_module.os, "read", wraps=os.read) as reading:
            self.assertEqual(self.assert_bundle_rejected(), "artifact-inventory")
        reading.assert_not_called()

    def test_expected_file_replacement_during_read_rejects(self):
        target = self.bundle / "import-batch.json"
        target_inode = target.stat().st_ino
        real_read = os.read
        replaced = False

        def replacing_read(fd, size):
            nonlocal replaced
            chunk = real_read(fd, size)
            if not replaced and os.fstat(fd).st_ino == target_inode:
                replacement = self.root / "replacement"
                replacement.write_bytes(target.read_bytes())
                os.replace(replacement, target)
                replaced = True
            return chunk

        with mock.patch.object(import_module.os, "read", side_effect=replacing_read):
            self.assertEqual(self.assert_bundle_rejected(), "artifact-inventory")
        self.assertTrue(replaced)

    def test_rejected_bundle_closes_all_descriptors(self):
        target = self.bundle / "operator-publications.jsonl"
        target.unlink()
        os.mkfifo(target)
        before = {entry.name for entry in Path("/proc/self/fd").iterdir()}
        self.assert_bundle_rejected()
        after = {entry.name for entry in Path("/proc/self/fd").iterdir()}
        self.assertEqual(after, before)

    def test_public_task5_alias_rebinding_cannot_change_runtime_policy(self):
        baseline = self.build()
        mutations = {
            "IMPORT_INVENTORY": ("mutated",),
            "SCHEMA_VERSION": "mutated-schema",
            "IMPORT_CONTRACT_SHA256": "0" * 64,
        }
        for name, value in mutations.items():
            with self.subTest(name=name), mock.patch.object(import_module, name, value):
                self.assertEqual(self.build(), baseline)
        with mock.patch.multiple(import_module, **mutations):
            self.assertEqual(self.build(), baseline)
        self.assertEqual(
            baseline.envelope["bundle"]["import_batch"]["import_contract_sha256"],
            hashlib.sha256(import_module._IMPORT_CONTRACT_BYTES).hexdigest(),
        )
        self.assertFalse(any(hasattr(apply_module, name) for name in mutations))


class PriorityV3ApplyEnvelopeCase(unittest.TestCase):
    def test_v3_private_bindings_are_transit_only_and_public_rows_are_exact(self):
        from scripts.tests.test_operator_benefit_candidates import PriorityV3CandidateTests
        from scripts.operator_benefits.candidates import compile_priority_v3_candidates
        fixture = PriorityV3CandidateTests('test_private_envelope_and_public_projection')
        fixture.setUp(); self.addCleanup(fixture.doCleanups)
        parent = fixture.fixture.parent
        compile_priority_v3_candidates(fixture.inputs, output_parent=parent, output_leaf='v3')
        candidate = parent / 'v3'
        rows = build_decision_template(candidate, fixture.inputs)
        rows[0].update(decision='approved', reason_codes=[], entailment=True,
                       exact_entity_scope=True, paraphrase_safe=True)
        decisions = fixture.fixture.base / 'apply-v3.jsonl'
        decisions.write_bytes(jsonl_bytes(rows)); pin=digest(decisions.read_bytes())
        args=dict(candidate_dir=candidate,candidate_inputs=fixture.inputs,decision_path=decisions,
                  decision_sha256=pin,producer_id='producer-alpha',reviewer_id='reviewer-beta',
                  reviewed_at='2026-11-30T00:00:00Z')
        create_review(**args,output_parent=parent,output_leaf='review-v3')
        create_import(**args,receipt_dir=parent/'review-v3',output_parent=parent,output_leaf='import-v3')
        result=build_apply_envelope(parent/'import-v3',action='approve',
            batch_id='81000000-0000-0000-0000-000000000010',
            reviewed_item_namespace='82000000-0000-0000-0000',publication_namespace='83000000-0000-0000-0000')
        private=result.envelope['private_bindings'][0]
        for key in ('priority_selection_sha256','priority_registry_sha256',
                    'evidence_authority_package_sha256','evidence_authority_row_sha256'):
            self.assertRegex(private[key],r'^[0-9a-f]{64}$')
            self.assertNotIn(key,result.envelope['bundle']['reviewed_items'][0])
            self.assertNotIn(key,result.envelope['bundle']['operator_publications'][0])
            self.assertNotIn(key,result.envelope['bundle']['operator_publication_sources'][0])


if __name__ == "__main__":
    unittest.main()
