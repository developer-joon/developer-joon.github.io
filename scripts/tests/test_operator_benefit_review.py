import hashlib
import json
from pathlib import Path
import tempfile
import unittest

from scripts.operator_benefits.candidates import CandidateInputs
from scripts.operator_benefits.review import (
    ReviewError,
    build_decision_template,
    create_review,
    verify_review_output,
)
from scripts.tests.test_operator_benefit_candidates import Fixture, digest, jsonl_bytes


REVIEWED_AT = "2026-11-26T00:00:00Z"


class ReviewCase(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.fixture = Fixture(self.temp.name)
        self.fixture.add(
            company="COMPANY-BETA",
            category="commute",
            statement="The employer reimburses employees for synthetic commuting costs.",
            url="https://beta.example.test/commute-a",
            kind="third_party_public",
            scope="third_party",
        )
        self.fixture.add(
            company="COMPANY-BETA",
            category="commute",
            statement="The employer reimburses employees for synthetic commuting costs.",
            url="https://beta.example.test/commute-b",
            kind="third_party_public",
            scope="third_party",
        )
        self.fixture.write()
        self.fixture.compile()
        self.candidate = self.fixture.parent / "candidate"
        self.decisions = Path(self.temp.name) / "decisions.jsonl"
        template = build_decision_template(self.candidate, self.fixture.inputs)
        rows = []
        for row in template:
            approved = row["category"] == "health"
            row.update({
                "decision": "approved" if approved else "rejected",
                "reason_codes": [] if approved else ["insufficient_entailment"],
                "entailment": approved,
                "exact_entity_scope": approved,
                "paraphrase_safe": approved,
            })
            rows.append(row)
        self.rows = rows
        self.write_decisions(rows)
        self.output_parent = Path(self.temp.name) / "reviews"
        self.output_parent.mkdir(mode=0o700)

    def tearDown(self):
        self.temp.cleanup()

    def write_decisions(self, rows):
        self.decisions.write_bytes(jsonl_bytes(rows))
        self.pin = digest(self.decisions.read_bytes())

    def create(self, **overrides):
        values = dict(
            candidate_dir=self.candidate,
            candidate_inputs=self.fixture.inputs,
            decision_path=self.decisions,
            decision_sha256=self.pin,
            producer_id="producer-alpha",
            reviewer_id="reviewer-beta",
            reviewed_at=REVIEWED_AT,
            output_parent=self.output_parent,
            output_leaf="receipt",
        )
        values.update(overrides)
        return create_review(**values)

    def verify(self, **overrides):
        values = dict(
            candidate_dir=self.candidate,
            candidate_inputs=self.fixture.inputs,
            decision_path=self.decisions,
            decision_sha256=self.pin,
            producer_id="producer-alpha",
            reviewer_id="reviewer-beta",
            reviewed_at=REVIEWED_AT,
            receipt_dir=self.output_parent / "receipt",
        )
        values.update(overrides)
        return verify_review_output(**values)

    def test_emits_exact_digest_bound_receipt_and_verifies(self):
        result = self.create()
        root = self.output_parent / "receipt"
        self.assertEqual({p.name for p in root.iterdir()}, {
            "reviewed-decisions.jsonl", "reviewer-receipt.json", "SHA256SUMS"
        })
        receipt = json.loads((root / "reviewer-receipt.json").read_bytes())
        self.assertEqual(receipt["counts"], {"approved": 1, "candidates": 2, "rejected": 1})
        self.assertEqual(receipt["producer_id"], "producer-alpha")
        self.assertEqual(receipt["reviewer_id"], "reviewer-beta")
        self.assertEqual(receipt["decision_input_sha256"], self.pin)
        self.assertEqual(result, self.verify())
        raw = b"".join(p.read_bytes() for p in root.iterdir())
        for sentinel in (b"Synthetic scope", b'"quote"', b'"private_origin"', b"/home/"):
            self.assertNotIn(sentinel, raw)

    def test_rejects_identity_decision_and_chronology_failures(self):
        cases = []
        cases.append(({"producer_id": "same", "reviewer_id": "same"}, "identity-separation"))
        cases.append(({"reviewed_at": "2026-11-24T23:59:59Z"}, "chronology"))
        bad = [dict(row) for row in self.rows]
        bad[0]["entailment"] = False
        cases.append(({"rows": bad}, "approval-policy"))
        bad = [dict(row) for row in self.rows[:-1]]
        cases.append(({"rows": bad}, "decision-coverage"))
        bad = [dict(row) for row in self.rows] + [dict(self.rows[0])]
        cases.append(({"rows": bad}, "duplicate-id"))
        bad = [dict(row) for row in self.rows]
        bad[0]["candidate_id"] = "00000000-0000-5000-8000-000000000000"
        cases.append(({"rows": bad}, "unknown-candidate"))
        for case, reason in cases:
            with self.subTest(reason=reason):
                rows = case.pop("rows", None)
                if rows is not None:
                    self.write_decisions(rows)
                with self.assertRaises(ReviewError) as caught:
                    self.create(output_leaf=f"bad-{reason}", **case)
                self.assertEqual(caught.exception.reason, reason)
                if rows is not None:
                    self.write_decisions(self.rows)

    def test_rejects_digest_pin_and_binding_mutations(self):
        with self.assertRaises(ReviewError) as caught:
            self.create(decision_sha256="0" * 64, output_leaf="bad-pin")
        self.assertEqual(caught.exception.reason, "decision-pin")
        for field in ("source_binding_digest", "reviewed_candidate_digest"):
            rows = [dict(row) for row in self.rows]
            rows[0][field] = "0" * 64
            self.write_decisions(rows)
            with self.assertRaises(ReviewError) as caught:
                self.create(output_leaf=f"bad-{field}")
            self.assertEqual(caught.exception.reason, "decision-binding")
            self.write_decisions(self.rows)

    def test_rejects_category_currentness_limitation_and_reason_mutations(self):
        mutations = [
            ("category", "leave", "decision-binding"),
            ("currentness", "current", "currentness"),
            ("limitation_codes", [], "currentness"),
            ("reason_codes", ["other_review_failure", "insufficient_entailment"], "reason-codes"),
        ]
        for field, value, reason in mutations:
            with self.subTest(field=field):
                rows = [dict(row) for row in self.rows]
                target = 1 if field == "reason_codes" else 0
                rows[target][field] = value
                self.write_decisions(rows)
                with self.assertRaises(ReviewError) as caught:
                    self.create(output_leaf=f"bad-{field}")
                self.assertEqual(caught.exception.reason, reason)
                self.write_decisions(self.rows)

    def test_verifier_recomputes_and_rejects_receipt_rewrite(self):
        self.create()
        receipt = self.output_parent / "receipt" / "reviewer-receipt.json"
        value = json.loads(receipt.read_bytes())
        value["approved_ids"] = []
        receipt.write_bytes(json.dumps(value, sort_keys=True, separators=(",", ":")).encode() + b"\n")
        checksums = self.output_parent / "receipt" / "SHA256SUMS"
        names = ["reviewed-decisions.jsonl", "reviewer-receipt.json"]
        checksums.write_text("".join(
            f"{hashlib.sha256((receipt.parent / name).read_bytes()).hexdigest()}  {name}\n" for name in names
        ))
        with self.assertRaises(ReviewError) as caught:
            self.verify()
        self.assertEqual(caught.exception.reason, "authority-mismatch")


if __name__ == "__main__":
    unittest.main()
