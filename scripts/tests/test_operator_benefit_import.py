import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest import mock

from scripts.operator_benefits.import_bundle import ImportError, create_import, verify_import_output
from scripts.operator_benefits.review import build_decision_template, create_review
from scripts.tests.test_operator_benefit_candidates import Fixture, digest, jsonl_bytes

REVIEWED_AT = "2026-11-26T00:00:00Z"


class ImportCase(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.fixture = Fixture(self.temp.name)
        self.fixture.add(
            company="COMPANY-BETA", category="commute",
            statement="The employer reimburses employees for synthetic commuting costs.",
            url="https://beta.example.test/commute-a", kind="third_party_public", scope="third_party",
        )
        self.fixture.add(
            company="COMPANY-BETA", category="commute",
            statement="The employer reimburses employees for synthetic commuting costs.",
            url="https://beta.example.test/commute-b", kind="third_party_public", scope="third_party",
        )
        self.fixture.write(); self.fixture.compile()
        self.candidate = self.fixture.parent / "candidate"
        self.decisions = Path(self.temp.name) / "decisions.jsonl"
        rows = build_decision_template(self.candidate, self.fixture.inputs)
        for row in rows:
            approved = row["category"] == "health"
            row.update({"decision": "approved" if approved else "rejected",
                        "reason_codes": [] if approved else ["insufficient_entailment"],
                        "entailment": approved, "exact_entity_scope": approved,
                        "paraphrase_safe": approved})
        self.rows = rows
        self.write_decisions(rows)
        self.review_parent = Path(self.temp.name) / "reviews"; self.review_parent.mkdir(mode=0o700)
        create_review(candidate_dir=self.candidate, candidate_inputs=self.fixture.inputs,
                      decision_path=self.decisions, decision_sha256=self.pin,
                      producer_id="producer-alpha", reviewer_id="reviewer-beta", reviewed_at=REVIEWED_AT,
                      output_parent=self.review_parent, output_leaf="receipt")
        self.receipt = self.review_parent / "receipt"
        self.import_parent = Path(self.temp.name) / "imports"; self.import_parent.mkdir(mode=0o700)

    def tearDown(self): self.temp.cleanup()

    def write_decisions(self, rows):
        self.decisions.write_bytes(jsonl_bytes(rows)); self.pin = digest(self.decisions.read_bytes())

    def arguments(self):
        return dict(candidate_dir=self.candidate, candidate_inputs=self.fixture.inputs,
                    decision_path=self.decisions, decision_sha256=self.pin,
                    producer_id="producer-alpha", reviewer_id="reviewer-beta", reviewed_at=REVIEWED_AT,
                    receipt_dir=self.receipt)

    def create(self, **overrides):
        values = self.arguments(); values.update(output_parent=self.import_parent, output_leaf="bundle")
        values.update(overrides); return create_import(**values)

    def verify(self, **overrides):
        values = self.arguments(); values.update(import_dir=self.import_parent / "bundle")
        values.update(overrides); return verify_import_output(**values)

    def rows_from(self, name):
        return [json.loads(line) for line in (self.import_parent / "bundle" / name).read_text().splitlines()]

    def test_emits_public_only_approved_rows_with_full_lineage(self):
        result = self.create()
        root = self.import_parent / "bundle"
        self.assertEqual({p.name for p in root.iterdir()}, {
            "import-batch.json", "reviewed-items.jsonl", "operator-publications.jsonl",
            "operator-publication-sources.jsonl", "SHA256SUMS",
        })
        batch = json.loads((root / "import-batch.json").read_bytes())
        self.assertEqual(batch["counts"], {"approved": 1, "publications": 1, "rejected": 1, "sources": 1})
        self.assertEqual(len(batch["decision_bindings"]), 2)
        self.assertEqual({row["decision"] for row in batch["decision_bindings"]}, {"approved", "rejected"})
        item = self.rows_from("reviewed-items.jsonl")[0]
        publication = self.rows_from("operator-publications.jsonl")[0]
        source = self.rows_from("operator-publication-sources.jsonl")[0]
        self.assertEqual(item["final_authority"], "official_source_reviewed")
        for row in (item, publication, source):
            for key in ("candidate_inventory_sha256", "reviewed_candidate_digest",
                        "source_registry_input_sha256", "source_binding_digest", "decision_digest",
                        "decision_input_sha256", "reviewer_receipt_sha256", "review_inventory_sha256",
                        "producer_id", "reviewer_id", "reviewed_at", "import_schema_version"):
                self.assertIn(key, row)
        self.assertEqual(result, self.verify())
        raw = b"".join(p.read_bytes() for p in root.iterdir())
        for sentinel in (b"Synthetic scope", b'"quote"', b'"body"', b'"private_origin"',
                         b'"eligibility_note"', b"123-45-67890", b"/home/"):
            self.assertNotIn(sentinel, raw)

    def test_all_approved_preserves_two_reviewed_authority_tiers(self):
        rows = [dict(row) for row in self.rows]
        for row in rows:
            row.update({"decision": "approved", "reason_codes": [], "entailment": True,
                        "exact_entity_scope": True, "paraphrase_safe": True})
        self.write_decisions(rows)
        other_review = Path(self.temp.name) / "reviews-all"; other_review.mkdir(mode=0o700)
        create_review(candidate_dir=self.candidate, candidate_inputs=self.fixture.inputs,
                      decision_path=self.decisions, decision_sha256=self.pin,
                      producer_id="producer-alpha", reviewer_id="reviewer-beta", reviewed_at=REVIEWED_AT,
                      output_parent=other_review, output_leaf="receipt")
        result = self.create(receipt_dir=other_review / "receipt", output_leaf="all")
        items = [json.loads(line) for line in (self.import_parent / "all" / "reviewed-items.jsonl").read_text().splitlines()]
        self.assertEqual({row["final_authority"] for row in items},
                         {"official_source_reviewed", "operator_reviewed"})
        self.assertEqual(result.counts["approved"], 2)

    def test_import_projects_each_independent_currentness_matrix(self):
        matrices = {
            "current": [],
            "historical": ["historical"],
            "unknown": ["currentness_unknown"],
        }
        for currentness, limitations in matrices.items():
            with self.subTest(currentness=currentness):
                rows = [dict(row) for row in self.rows]
                rows[0].update(currentness=currentness, limitation_codes=limitations)
                self.write_decisions(rows)
                review_parent = Path(self.temp.name) / f"review-{currentness}"
                review_parent.mkdir(mode=0o700)
                create_review(candidate_dir=self.candidate, candidate_inputs=self.fixture.inputs,
                              decision_path=self.decisions, decision_sha256=self.pin,
                              producer_id="producer-alpha", reviewer_id="reviewer-beta",
                              reviewed_at=REVIEWED_AT, output_parent=review_parent,
                              output_leaf="receipt")
                self.create(receipt_dir=review_parent / "receipt", output_leaf=currentness)
                item = json.loads((self.import_parent / currentness /
                                   "reviewed-items.jsonl").read_text().splitlines()[0])
                self.assertEqual(item["currentness"], currentness)
                self.assertEqual(item["limitation_codes"], limitations)
        self.write_decisions(self.rows)

    def test_post_publication_verifier_failure_rolls_back_target_and_stage(self):
        forced = ImportError("forced-verifier")
        with mock.patch("scripts.operator_benefits.import_bundle.verify_import_output",
                        side_effect=forced):
            with self.assertRaises(ImportError) as caught:
                self.create()
        self.assertIs(caught.exception, forced)
        self.assertFalse((self.import_parent / "bundle").exists())
        self.assertFalse(any(path.name.startswith(".bundle.stage-")
                             for path in self.import_parent.iterdir()))

    def test_post_publication_verifier_rollback_failure_is_indeterminate(self):
        with (
            mock.patch("scripts.operator_benefits.import_bundle.verify_import_output",
                       side_effect=ImportError("forced-verifier")),
            mock.patch("scripts.operator_benefits.import_bundle.os.rename",
                       side_effect=OSError("forced rollback failure")),
        ):
            with self.assertRaises(ImportError) as caught:
                self.create()
        self.assertEqual(caught.exception.reason, "indeterminate")

    def test_post_publication_interruption_rolls_back_then_reraises(self):
        with mock.patch("scripts.operator_benefits.import_bundle.verify_import_output",
                        side_effect=KeyboardInterrupt):
            with self.assertRaises(KeyboardInterrupt):
                self.create()
        self.assertEqual(list(self.import_parent.iterdir()), [])

    def test_verifier_rejects_self_consistent_publication_rewrite(self):
        self.create()
        publication = self.import_parent / "bundle" / "operator-publications.jsonl"
        row = json.loads(publication.read_bytes())
        row["description"] = "Forged public text."
        publication.write_bytes(json.dumps(row, sort_keys=True, separators=(",", ":")).encode() + b"\n")
        checksums = self.import_parent / "bundle" / "SHA256SUMS"
        names = sorted(["import-batch.json", "reviewed-items.jsonl", "operator-publications.jsonl",
                        "operator-publication-sources.jsonl"])
        checksums.write_text("".join(
            f"{hashlib.sha256((checksums.parent / name).read_bytes()).hexdigest()}  {name}\n" for name in names
        ))
        with self.assertRaises(ImportError) as caught: self.verify()
        self.assertEqual(caught.exception.reason, "authority-mismatch")


if __name__ == "__main__": unittest.main()
