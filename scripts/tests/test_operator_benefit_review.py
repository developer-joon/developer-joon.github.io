import hashlib
import json
import os
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest import mock

from scripts.operator_benefits import review as review_module
from scripts.operator_benefits.candidates import CandidateInputs
from scripts.operator_benefits.review import (
    REVIEW_INVENTORY,
    ReviewError,
    _read_dir,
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

    def assert_no_publication(self):
        self.assertFalse((self.output_parent / "receipt").exists())
        self.assertFalse(any(path.name.startswith(".receipt.stage-")
                             for path in self.output_parent.iterdir()))

    def patched_stage_write(self, filename, error, *, partial=False, unexpected=False):
        real_open, real_write = os.open, os.write
        target_fds = set()
        stage_fd = None
        wrote_partial = False

        def opening(path, flags, *args, **kwargs):
            nonlocal stage_fd
            fd = real_open(path, flags, *args, **kwargs)
            if path == filename and flags & os.O_CREAT:
                target_fds.add(fd)
                stage_fd = kwargs["dir_fd"]
            return fd

        def writing(fd, data):
            nonlocal wrote_partial
            if fd not in target_fds:
                return real_write(fd, data)
            if partial and not wrote_partial:
                wrote_partial = True
                return real_write(fd, data[:max(1, len(data) // 2)])
            if unexpected:
                unknown = real_open("unexpected", os.O_WRONLY | os.O_CREAT | os.O_EXCL,
                                    0o600, dir_fd=stage_fd)
                try:
                    real_write(unknown, b"unknown")
                finally:
                    os.close(unknown)
            raise error

        return mock.patch.multiple("scripts.operator_benefits.review.os",
                                   open=mock.DEFAULT, write=mock.DEFAULT), opening, writing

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
        cases.append(({"reviewed_at": "2026-11-25T00:00:00Z"}, "chronology"))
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

    def test_reviewer_may_assert_every_exact_currentness_matrix_for_approved_and_rejected(self):
        matrices = {
            "current": [],
            "historical": ["historical"],
            "unknown": ["currentness_unknown"],
        }
        for decision in ("approved", "rejected"):
            for currentness, limitations in matrices.items():
                with self.subTest(decision=decision, currentness=currentness):
                    rows = [dict(row) for row in self.rows]
                    rows[0].update({
                        "decision": decision,
                        "reason_codes": [] if decision == "approved" else ["currentness_unresolved"],
                        "entailment": decision == "approved",
                        "exact_entity_scope": decision == "approved",
                        "paraphrase_safe": decision == "approved",
                        "currentness": currentness,
                        "limitation_codes": limitations,
                    })
                    self.write_decisions(rows)
                    result = self.create(output_leaf=f"{decision}-{currentness}")
                    expected = 1 if decision == "approved" else 2
                    self.assertEqual(result.counts[decision], expected)
        self.write_decisions(self.rows)

    def test_contract_policy_is_canonical_and_public_rebinding_cannot_change_runtime(self):
        contract = {
            "schema_version": "operator-benefit-review-v1",
            "decision_fields": sorted({
                "candidate_id", "decision", "reason_codes", "entailment", "exact_entity_scope",
                "category", "currentness", "limitation_codes", "paraphrase_safe",
                "source_binding_digest", "reviewed_candidate_digest",
            }),
            "reason_codes": [
                "insufficient_entailment", "entity_scope_mismatch", "unsafe_paraphrase",
                "category_mismatch", "currentness_unresolved", "other_review_failure",
            ],
            "limitation_codes": ["historical", "currentness_unknown"],
            "currentness_matrix": {
                "current": [], "historical": ["historical"],
                "unknown": ["currentness_unknown"],
            },
            "digest_domains": {
                "source_binding": "operator-benefit-source-binding-v1",
                "reviewed_candidate": "operator-benefit-reviewed-candidate-v1",
                "inventory": "operator-benefit-inventory-v1",
                "decision": "operator-benefit-decision-v1",
            },
        }
        expected_bytes = json.dumps(
            contract, ensure_ascii=False, allow_nan=False, sort_keys=True,
            separators=(",", ":"),
        ).encode("utf-8")
        expected_sha = hashlib.sha256(expected_bytes).hexdigest()
        self.assertEqual(review_module.REVIEWER_CONTRACT_BYTES, expected_bytes)
        self.assertEqual(review_module.REVIEWER_CONTRACT_SHA256, expected_sha)
        self.assertFalse(hasattr(review_module, "CURRENTNESS_MATRIX"))
        self.assertFalse(hasattr(review_module, "CONTRACT"))
        with self.assertRaises(TypeError):
            memoryview(review_module.REVIEWER_CONTRACT_BYTES)[0] = 0

        self.create(output_leaf="policy-baseline")
        baseline = {
            name: (self.output_parent / "policy-baseline" / name).read_bytes()
            for name in REVIEW_INVENTORY
        }
        mutations = {
            "SCHEMA_VERSION": "mutated-schema",
            "REVIEWER_CONTRACT_VERSION": "mutated-contract",
            "REVIEW_INVENTORY": ("mutated",),
            "DECISION_FIELDS": frozenset({"candidate_id"}),
            "REASON_CODES": ("mutated_reason",),
            "LIMITATION_CODES": ("mutated_limitation",),
            "MAX_DECISION_BYTES": 1,
            "MAX_DECISIONS": 0,
            "CANDIDATE_INVENTORY": ("mutated",),
            "MAX_FILE_BYTES": 1,
            "CANDIDATE_SCHEMA_VERSION": "mutated-candidate-schema",
            "COMPILER_CONTRACT_VERSION": "mutated-compiler-contract",
            "COMPILER_CONTRACT_SHA256": "0" * 64,
            "REVIEWER_CONTRACT_BYTES": b"mutated",
            "REVIEWER_CONTRACT_SHA256": "0" * 64,
            "CURRENTNESS_MATRIX": {"historical": []},
            "CONTRACT": {"currentness_matrix": {"historical": []}},
        }
        missing = object()
        for number, (name, mutation) in enumerate(mutations.items()):
            with self.subTest(name=name):
                original = getattr(review_module, name, missing)
                try:
                    setattr(review_module, name, mutation)
                    leaf = f"immutable-policy-{number}"
                    self.create(output_leaf=leaf)
                    root = self.output_parent / leaf
                    self.assertEqual(set(path.name for path in root.iterdir()), set(REVIEW_INVENTORY))
                    self.assertEqual(
                        {artifact: (root / artifact).read_bytes() for artifact in REVIEW_INVENTORY},
                        baseline,
                    )
                    receipt = json.loads((root / "reviewer-receipt.json").read_bytes())
                    self.assertEqual(receipt["reviewer_contract_sha256"], expected_sha)

                    invalid = [dict(row) for row in self.rows]
                    invalid[0]["unexpected"] = True
                    self.write_decisions(invalid)
                    with self.assertRaises(ReviewError) as caught:
                        self.create(output_leaf=f"invalid-schema-{number}")
                    self.assertEqual(caught.exception.reason, "decision-schema")
                    if name == "REASON_CODES":
                        invalid = [dict(row) for row in self.rows]
                        invalid[1]["reason_codes"] = ["mutated_reason"]
                        self.write_decisions(invalid)
                        with self.assertRaises(ReviewError) as caught:
                            self.create(output_leaf="invalid-reason-alias")
                        self.assertEqual(caught.exception.reason, "reason-codes")
                finally:
                    if original is missing:
                        delattr(review_module, name)
                    else:
                        setattr(review_module, name, original)
                    self.write_decisions(self.rows)

    def test_reader_stops_at_bound_plus_one_without_materializing_wide_inventory(self):
        self.create()
        wide = self.output_parent / "wide"
        shutil.copytree(self.output_parent / "receipt", wide)
        for number in range(100):
            (wide / f"unknown-{number:03d}").write_bytes(b"x")
        consumed = 0
        real_scandir = os.scandir

        class CountingScandir:
            def __init__(self, descriptor):
                self.delegate = real_scandir(descriptor)

            def __enter__(self):
                self.delegate.__enter__()
                return self

            def __exit__(self, *args):
                return self.delegate.__exit__(*args)

            def __iter__(self):
                return self

            def __next__(self):
                nonlocal consumed
                entry = next(self.delegate)
                consumed += 1
                return entry

        with mock.patch("scripts.operator_benefits.review.os.scandir", side_effect=CountingScandir):
            with self.assertRaises(ReviewError) as caught:
                _read_dir(wide, REVIEW_INVENTORY)
        self.assertEqual(caught.exception.reason, "output-inventory")
        self.assertLessEqual(consumed, len(REVIEW_INVENTORY) + 1)

    def test_post_publication_verifier_failure_rolls_back_target_and_stage(self):
        forced = ReviewError("forced-verifier")
        with mock.patch("scripts.operator_benefits.review.verify_review_output", side_effect=forced):
            with self.assertRaises(ReviewError) as caught:
                self.create()
        self.assertIs(caught.exception, forced)
        self.assertFalse((self.output_parent / "receipt").exists())
        self.assertFalse(any(path.name.startswith(".receipt.stage-")
                             for path in self.output_parent.iterdir()))

    def test_post_publication_verifier_rollback_failure_is_indeterminate(self):
        with (
            mock.patch("scripts.operator_benefits.review.verify_review_output",
                       side_effect=ReviewError("forced-verifier")),
            mock.patch("scripts.operator_benefits.review.os.rename",
                       side_effect=OSError("forced rollback failure")),
        ):
            with self.assertRaises(ReviewError) as caught:
                self.create()
        self.assertEqual(caught.exception.reason, "indeterminate")

    def test_post_publication_interruption_rolls_back_then_reraises(self):
        with mock.patch("scripts.operator_benefits.review.verify_review_output",
                        side_effect=KeyboardInterrupt):
            with self.assertRaises(KeyboardInterrupt):
                self.create()
        self.assertEqual(list(self.output_parent.iterdir()), [])

    def test_second_file_keyboard_interrupt_cleans_partial_stage_and_reraises(self):
        forced = KeyboardInterrupt()
        patches, opening, writing = self.patched_stage_write(REVIEW_INVENTORY[1], forced)
        with patches as values:
            values["open"].side_effect = opening
            values["write"].side_effect = writing
            with self.assertRaises(KeyboardInterrupt) as caught:
                self.create()
        self.assertIs(caught.exception, forced)
        self.assert_no_publication()

    def test_partial_write_oserror_cleans_stage_and_reports_publish_error(self):
        forced = OSError("forced partial write")
        patches, opening, writing = self.patched_stage_write(REVIEW_INVENTORY[1], forced,
                                                             partial=True)
        with patches as values:
            values["open"].side_effect = opening
            values["write"].side_effect = writing
            with self.assertRaises(ReviewError) as caught:
                self.create()
        self.assertEqual(caught.exception.reason, "publish")
        self.assert_no_publication()

    def test_empty_stage_interruption_cleans_stage_and_reraises(self):
        real_open = os.open
        forced = SystemExit(73)

        def opening(path, flags, *args, **kwargs):
            if path == REVIEW_INVENTORY[0] and flags & os.O_CREAT:
                raise forced
            return real_open(path, flags, *args, **kwargs)

        with mock.patch("scripts.operator_benefits.review.os.open", side_effect=opening):
            with self.assertRaises(SystemExit) as caught:
                self.create()
        self.assertIs(caught.exception, forced)
        self.assert_no_publication()

    def test_unexpected_stage_member_makes_interrupted_cleanup_indeterminate(self):
        patches, opening, writing = self.patched_stage_write(
            REVIEW_INVENTORY[1], KeyboardInterrupt(), unexpected=True)
        with patches as values:
            values["open"].side_effect = opening
            values["write"].side_effect = writing
            with self.assertRaises(ReviewError) as caught:
                self.create()
        self.assertEqual(caught.exception.reason, "indeterminate")
        stages = [path for path in self.output_parent.iterdir()
                  if path.name.startswith(".receipt.stage-")]
        self.assertEqual(len(stages), 1)
        self.assertEqual((stages[0] / "unexpected").read_bytes(), b"unknown")

    def test_partial_stage_cleanup_failure_is_indeterminate(self):
        patches, opening, writing = self.patched_stage_write(
            REVIEW_INVENTORY[1], KeyboardInterrupt())
        with patches as values:
            values["open"].side_effect = opening
            values["write"].side_effect = writing
            with mock.patch("scripts.operator_benefits.review.os.unlink",
                            side_effect=OSError("forced cleanup failure")):
                with self.assertRaises(ReviewError) as caught:
                    self.create()
        self.assertEqual(caught.exception.reason, "indeterminate")

    def test_decision_unknown_key_and_private_sentinel_are_schema_rejections(self):
        for field, value in (("unknown", True), ("quote", "PRIVATE_SENTINEL")):
            with self.subTest(field=field):
                rows = [dict(row) for row in self.rows]
                rows[0][field] = value
                self.write_decisions(rows)
                with self.assertRaises(ReviewError) as caught:
                    self.create(output_leaf=f"bad-{field}")
                self.assertEqual(caught.exception.reason, "decision-schema")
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


class PriorityV3ReviewTests(unittest.TestCase):
    def test_review_reopens_authority_and_binds_private_decision(self):
        from scripts.tests.test_operator_benefit_candidates import PriorityV3CandidateTests
        from scripts.operator_benefits.candidates import compile_priority_v3_candidates
        from scripts.operator_benefits import evidence_v3_schema as v3
        fixture = PriorityV3CandidateTests('test_private_envelope_and_public_projection')
        fixture.setUp()
        self.addCleanup(fixture.doCleanups)
        compile_priority_v3_candidates(fixture.inputs, output_parent=fixture.fixture.parent, output_leaf='v3')
        candidate = fixture.fixture.parent / 'v3'
        rows = build_decision_template(candidate, fixture.inputs)
        self.assertEqual(len(rows), 1)
        for key in v3.PINS:
            self.assertIn(key, rows[0])
        rows[0].update(decision='approved', reason_codes=[], entailment=True,
                       exact_entity_scope=True, paraphrase_safe=True)
        decisions = fixture.fixture.base / 'review-v3.jsonl'
        decisions.write_bytes(jsonl_bytes(rows))
        result = create_review(candidate_dir=candidate, candidate_inputs=fixture.inputs,
            decision_path=decisions, decision_sha256=digest(decisions.read_bytes()),
            producer_id='producer-alpha', reviewer_id='reviewer-beta',
            reviewed_at='2026-11-30T00:00:00Z', output_parent=fixture.fixture.parent,
            output_leaf='review-v3')
        self.assertEqual(result.counts['approved'], 1)
        receipt = (fixture.fixture.parent / 'review-v3' / 'reviewer-receipt.json').read_bytes()
        for key in v3.PINS:
            self.assertNotIn(key.encode(), receipt)
        parsed_receipt = json.loads(receipt)
        self.assertEqual(parsed_receipt['evidence_adjudicator_ids'], ['priority-v3-adjudicator'])
        self.assertEqual(parsed_receipt['reviewer_id'], 'reviewer-beta')
        import subprocess, sys
        base_inputs = fixture.fixture.inputs
        command = [sys.executable, 'scripts/review-operator-benefit-candidates.py',
            '--candidate-dir', str(candidate), '--retained-root', str(base_inputs.retained_root),
            '--retained-manifest', str(base_inputs.retained_manifest_path), '--retained-batch-id', base_inputs.retained_batch_id,
            '--public-leads', str(base_inputs.public_leads_path), '--company-index', str(base_inputs.company_index_path),
            '--source-registry', str(base_inputs.source_registry_path),
            '--retained-manifest-sha256', base_inputs.pins.retained_manifest_sha256,
            '--public-leads-sha256', base_inputs.pins.public_leads_sha256,
            '--company-index-sha256', base_inputs.pins.company_index_sha256,
            '--source-registry-sha256', base_inputs.pins.source_registry_sha256,
            '--priority-v3-selection-root', str(fixture.authority.selection_root),
            '--priority-v3-selection-sha256', fixture.authority.priority_selection_sha256,
            '--priority-v3-registry', str(fixture.authority.priority_registry_path),
            '--priority-v3-registry-sha256', fixture.authority.priority_registry_sha256,
            '--priority-v3-paraphrases', str(fixture.paraphrases),
            '--priority-v3-paraphrases-sha256', fixture.inputs.paraphrases_sha256,
            '--decisions', str(decisions), '--decisions-sha256', digest(decisions.read_bytes()),
            '--producer-id', 'producer-alpha', '--reviewer-id', 'reviewer-beta',
            '--reviewed-at', '2026-11-30T00:00:00Z', '--dry-run']
        for shard in fixture.authority.shards:
            command.extend(['--priority-v3-shard', shard.shard_id, str(shard.package_root),
                            shard.evidence_authority_package_sha256, shard.authority_row_ledger_sha256])
        for script, extra in (('scripts/review-operator-benefit-candidates.py', []),
                              ('scripts/build-operator-benefit-import.py', ['--receipt-dir', str(fixture.fixture.parent / 'review-v3')])):
            command[1] = script
            result = subprocess.run(command + extra, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            summary = json.loads(result.stdout)
            self.assertEqual(summary['counts']['approved'], 1)
            for private in (*v3.PINS, str(fixture.fixture.base), rows[0]['public_paraphrase'], rows[0]['candidate_id']):
                self.assertNotIn(private, result.stdout + result.stderr)
        from scripts.operator_benefits.review import preview_review
        base = dict(candidate_dir=candidate, candidate_inputs=fixture.inputs,
                    decision_path=decisions, producer_id='producer-alpha',
                    reviewer_id='reviewer-beta', reviewed_at='2026-11-30T00:00:00Z')
        mutations = []
        for key in v3.PINS:
            for value in ('A' * 64, '0' * 64, None):
                changed = dict(rows[0]); changed[key] = value; mutations.append([changed])
            changed = dict(rows[0]); del changed[key]; mutations.append([changed])
        for key, value in (('public_paraphrase', 'changed'), ('company_id', 'OTHER'),
                           ('source_binding_id', 'binding-other'), ('v3_binding_id', 'binding-' + '0' * 64),
                           ('candidate_id', 'unknown'), ('currentness', 'current'), ('entailment', False),
                           ('reason_codes', ['other_review_failure'])):
            changed = dict(rows[0]); changed[key] = value; mutations.append([changed])
        changed = dict(rows[0]); changed['authority_digest'] = '0' * 64; mutations.append([changed])
        changed = dict(rows[0]); changed['narrative'] = 'approved'; mutations.append([changed])
        mutations.extend(([], [rows[0], rows[0]]))
        for changed in mutations:
            decisions.write_bytes(jsonl_bytes(changed))
            with self.subTest(changed=changed), self.assertRaises(ValueError):
                preview_review(**base, decision_sha256=digest(decisions.read_bytes()))
        decisions.write_bytes(jsonl_bytes(rows))
        for identity in ('producer-alpha', 'priority-v3-adjudicator'):
            with self.subTest(identity=identity), self.assertRaises(ValueError):
                preview_review(**{**base, 'reviewer_id': identity}, decision_sha256=digest(decisions.read_bytes()))
        decisions.write_bytes(jsonl_bytes(rows))
        ledger = Path(fixture.authority.shards[0].package_root) / 'authority-row-ledger.jsonl'
        ledger.write_bytes(ledger.read_bytes() + b' ')
        with self.assertRaises(ValueError):
            build_decision_template(candidate, fixture.inputs)
