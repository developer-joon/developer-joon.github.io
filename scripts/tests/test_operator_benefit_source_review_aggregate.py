import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

from scripts.operator_benefits.source_review_aggregate import (
    AggregateError,
    Pins,
    aggregate_source_reviews,
    analyze_consistency,
)


def canon(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":")).encode() + b"\n"


def digest(data):
    return hashlib.sha256(data).hexdigest()


class AggregateTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)

    def tearDown(self):
        self.temp.cleanup()

    def test_heterogeneous_schema_is_rework_not_normalized(self):
        variants = [
            {"binding_id": "B", "decision": "reject", "checked_at": "2026-01-01T00:00:00Z"},
            {"binding_id": "B", "decision": "reject", "checked_at": "2026-01-01T00:00:00Z", "extra": 1},
        ]
        findings = analyze_consistency([(str(i), [row], []) for i, row in enumerate(variants)])
        self.assertEqual(findings["schema_variant_count"], 2)
        self.assertTrue(findings["publication_blocked"])

    def test_acceptance_divergence_is_important(self):
        a = {"decision": "registry_row", "http_reachability": "reachable_2xx", "source_kind": "company_owned", "entity_scope": "exact_entity", "rights_status": "paraphrase_allowed"}
        b = dict(a, decision="reject")
        result = analyze_consistency([("00", [a], []), ("01", [b], [])])
        self.assertIn("important_comparable_evidence_policy_divergence", [x["code"] for x in result["findings"]])
        self.assertTrue(result["publication_blocked"])

    def test_blanket_reject_shard_divergence_is_important(self):
        accepted = [{"decision": "registry_row", "http_reachability": "reachable_2xx"} for _ in range(3)]
        rejected = [{"decision": "reject", "http_reachability": "reachable_2xx"} for _ in range(3)]
        result = analyze_consistency([("00", accepted, []), ("01", rejected, [])])
        self.assertIn("important_blanket_acceptance_divergence", [x["code"] for x in result["findings"]])

    def test_public_access_only_approval_is_policy_violation(self):
        row = {"decision": "registry_row", "http_reachability": "reachable_2xx", "source_kind": "third_party_public", "entity_scope": "third_party", "rights_status": "paraphrase_allowed", "reason_codes": ["public_access_paraphrase_only"]}
        result = analyze_consistency([("00", [row], [])])
        self.assertIn("important_public_access_only_rights", [x["code"] for x in result["findings"]])

    def test_missing_live_evidence_blocks(self):
        row = {"decision": "registry_row", "checked_at": "2026-01-01T00:00:00Z", "observed_final_url_sha256": None, "observed_content_sha256": None}
        result = analyze_consistency([("00", [row], [])])
        self.assertGreater(result["rework_row_count"], 0)

    def test_publish_rollback_leaves_no_target(self):
        out = self.root / "out"
        with self.assertRaises(AggregateError):
            aggregate_source_reviews(None, [], out, Pins("0" * 64, "0" * 64, ()), inject_failure="before_publish")
        self.assertFalse(out.exists())
        self.assertFalse(any(self.root.glob(".out.stage-*")))

    def test_output_rejects_preexisting_target(self):
        out = self.root / "out"
        out.mkdir()
        with self.assertRaises(AggregateError):
            aggregate_source_reviews(None, [], out, Pins("0" * 64, "0" * 64, ()))

    def test_privacy_scan_rejects_url_name_text_and_path(self):
        from scripts.operator_benefits.source_review_aggregate import assert_private_metadata_only
        for value in ["https://example.test/x", "/home/private/file", {"company_name": "x"}, {"body": "x"}]:
            with self.subTest(value=value), self.assertRaises(AggregateError):
                assert_private_metadata_only(value)

    def test_copied_decision_and_shard_mismatch_are_detectable(self):
        from scripts.operator_benefits.source_review_aggregate import validate_exact_union
        assignments = {"00": {"A": "a" * 64}, "01": {"B": "b" * 64}}
        decisions = {"00": [{"binding_id": "A", "input_binding_sha256": "a" * 64}], "01": [{"binding_id": "A", "input_binding_sha256": "a" * 64}]}
        with self.assertRaises(AggregateError):
            validate_exact_union(assignments, decisions)

    def test_authority_binding_digest_uses_production_formula(self):
        from scripts.operator_benefits.source_review_aggregate import expected_authority_binding_digest
        self.assertEqual(expected_authority_binding_digest("COMPANY", "https://example.test/x"), hashlib.sha256(b"COMPANY\0https://example.test/x").hexdigest())

    def test_cli_runs_from_repository_root(self):
        script = Path(__file__).parents[1] / "aggregate-operator-benefit-source-reviews.py"
        result = subprocess.run(["python3", str(script), "--help"], cwd=Path(__file__).parents[2], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_forged_registry_and_self_consistent_rewrite_fail_fixed_pins(self):
        from scripts.operator_benefits.source_review_aggregate import verify_pin, validate_registry_set
        with self.assertRaises(AggregateError):
            verify_pin(b"rewritten", digest(b"original"), "manifest-pin")
        with self.assertRaises(AggregateError):
            validate_registry_set([{"binding_id": "A", "decision": "reject"}], [{"source_binding_id": "A"}], {})


if __name__ == "__main__":
    unittest.main()
