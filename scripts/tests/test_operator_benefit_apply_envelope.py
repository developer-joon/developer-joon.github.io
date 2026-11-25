import hashlib
import json
from pathlib import Path
import tempfile
import unittest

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

    def test_real_task5_bytes_transform_losslessly_to_rpc_envelope(self):
        result = build_apply_envelope(
            self.bundle, action="approve",
            batch_id="81000000-0000-0000-0000-000000000010",
            reviewed_item_namespace="82000000-0000-0000-0000",
            publication_namespace="83000000-0000-0000-0000",
        )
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


if __name__ == "__main__":
    unittest.main()
