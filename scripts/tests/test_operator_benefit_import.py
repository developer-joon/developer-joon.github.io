import hashlib
import json
import os
from pathlib import Path
import tempfile
import traceback
import unittest
from unittest import mock

from scripts.operator_benefits import import_bundle as import_module
from scripts.operator_benefits.import_bundle import (
    IMPORT_INVENTORY,
    ImportError,
    create_import,
    verify_import_output,
)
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

    def assert_no_publication(self):
        self.assertFalse((self.import_parent / "bundle").exists())
        self.assertFalse(any(path.name.startswith(".bundle.stage-")
                             for path in self.import_parent.iterdir()))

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

        return mock.patch.multiple("scripts.operator_benefits.import_bundle.os",
                                   open=mock.DEFAULT, write=mock.DEFAULT), opening, writing

    def rows_from(self, name):
        return [json.loads(line) for line in (self.import_parent / "bundle" / name).read_text().splitlines()]

    def assert_final_read_inventory_race_rejected(self, mutate):
        self.create()
        root = self.import_parent / "bundle"
        final_inode = (root / IMPORT_INVENTORY[-1]).stat().st_ino
        real_read = os.read
        mutated = False

        def racing_read(fd, size):
            nonlocal mutated
            chunk = real_read(fd, size)
            if not mutated and os.fstat(fd).st_ino == final_inode:
                mutate(root)
                mutated = True
            return chunk

        before_fds = {entry.name for entry in Path("/proc/self/fd").iterdir()}
        with mock.patch.object(import_module.os, "read", side_effect=racing_read):
            with self.assertRaises(ImportError) as caught:
                import_module._read_import(root)
        after_fds = {entry.name for entry in Path("/proc/self/fd").iterdir()}
        self.assertEqual(after_fds, before_fds)
        self.assertTrue(mutated)
        self.assertEqual(caught.exception.reason, "output-inventory")
        self.assertEqual(str(caught.exception), "import:output-inventory")
        self.assertIsNone(caught.exception.__cause__)
        self.assertIsNone(caught.exception.__context__)
        self.assertNotIn(str(root), str(caught.exception))

    def test_final_read_extra_regular_entry_rejects(self):
        self.assert_final_read_inventory_race_rejected(
            lambda root: (root / "undeclared-private-entry").write_bytes(b"private bytes")
        )

    def test_final_read_extra_directory_entry_rejects(self):
        self.assert_final_read_inventory_race_rejected(
            lambda root: (root / "undeclared-private-directory").mkdir()
        )

    def test_final_read_removal_of_prior_member_rejects(self):
        self.assert_final_read_inventory_race_rejected(
            lambda root: (root / IMPORT_INVENTORY[0]).unlink()
        )

    def test_final_read_replacement_of_prior_member_rejects(self):
        target = self.import_parent / "bundle" / IMPORT_INVENTORY[0]
        replacement = Path(self.temp.name) / "private-replacement"

        def replace(root):
            replacement.write_bytes(target.read_bytes())
            os.replace(replacement, root / IMPORT_INVENTORY[0])

        self.assert_final_read_inventory_race_rejected(replace)

    def test_read_oserror_is_content_free_without_exception_chain(self):
        self.create()
        private = "PRIVATE-BYTES /private/raw/path"
        with mock.patch.object(import_module.os, "read", side_effect=OSError(private)):
            with self.assertRaises(ImportError) as caught:
                import_module._read_import(self.import_parent / "bundle")
        self.assertEqual(caught.exception.reason, "output-inventory")
        self.assertIsNone(caught.exception.__cause__)
        self.assertIsNone(caught.exception.__context__)
        self.assertNotIn(private, "".join(traceback.format_exception(caught.exception)))

    def test_read_closes_retained_descriptors_after_success(self):
        self.create()
        before = {entry.name for entry in Path("/proc/self/fd").iterdir()}
        import_module._read_import(self.import_parent / "bundle")
        after = {entry.name for entry in Path("/proc/self/fd").iterdir()}
        self.assertEqual(after, before)

    def test_read_closes_retained_descriptors_on_interrupt(self):
        self.create()
        root = self.import_parent / "bundle"
        final_inode = (root / IMPORT_INVENTORY[-1]).stat().st_ino
        real_read = os.read
        forced = KeyboardInterrupt()

        def interrupting_read(fd, size):
            if os.fstat(fd).st_ino == final_inode:
                raise forced
            return real_read(fd, size)

        before = {entry.name for entry in Path("/proc/self/fd").iterdir()}
        with mock.patch.object(import_module.os, "read", side_effect=interrupting_read):
            with self.assertRaises(KeyboardInterrupt) as caught:
                import_module._read_import(root)
        after = {entry.name for entry in Path("/proc/self/fd").iterdir()}
        self.assertIs(caught.exception, forced)
        self.assertEqual(after, before)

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

    def test_contract_policy_is_canonical_and_public_rebinding_cannot_change_runtime(self):
        contract = {
            "schema_version": "operator-benefit-import-v1",
            "authority_transition": {
                "official_source_candidate": "official_source_reviewed",
                "operator_review_candidate": "operator_reviewed",
            },
            "inventory": [
                "import-batch.json", "reviewed-items.jsonl", "operator-publications.jsonl",
                "operator-publication-sources.jsonl", "SHA256SUMS",
            ],
            "approved_only": True,
            "max_sources_per_publication": 8,
        }
        expected_bytes = json.dumps(
            contract, ensure_ascii=False, allow_nan=False, sort_keys=True,
            separators=(",", ":"),
        ).encode("utf-8")
        expected_sha = hashlib.sha256(expected_bytes).hexdigest()
        self.assertEqual(import_module.IMPORT_CONTRACT_BYTES, expected_bytes)
        self.assertEqual(import_module.IMPORT_CONTRACT_SHA256, expected_sha)
        self.assertFalse(hasattr(import_module, "CONTRACT"))
        with self.assertRaises(TypeError):
            memoryview(import_module.IMPORT_CONTRACT_BYTES)[0] = 0

        self.create(output_leaf="policy-baseline")
        baseline = {
            name: (self.import_parent / "policy-baseline" / name).read_bytes()
            for name in IMPORT_INVENTORY
        }
        mutations = {
            "SCHEMA_VERSION": "mutated-schema",
            "IMPORT_CONTRACT_VERSION": "mutated-contract",
            "IMPORT_INVENTORY": ("mutated",),
            "REVIEW_INVENTORY": ("mutated",),
            "FORBIDDEN": (b'"title"',),
            "IMPORT_CONTRACT_BYTES": b"mutated",
            "IMPORT_CONTRACT_SHA256": "0" * 64,
            "CONTRACT": {"authority_transition": {
                "official_source_candidate": "mutated",
                "operator_review_candidate": "mutated",
            }},
            "IMPORT_AUTHORITY_TRANSITIONS": {"official_source_candidate": "mutated"},
            "MAX_SOURCES_PER_PUBLICATION": 0,
        }
        missing = object()
        for number, (name, mutation) in enumerate(mutations.items()):
            with self.subTest(name=name):
                original = getattr(import_module, name, missing)
                try:
                    setattr(import_module, name, mutation)
                    leaf = f"immutable-policy-{number}"
                    self.create(output_leaf=leaf)
                    root = self.import_parent / leaf
                    self.assertEqual(set(path.name for path in root.iterdir()), set(IMPORT_INVENTORY))
                    self.assertEqual(
                        {artifact: (root / artifact).read_bytes() for artifact in IMPORT_INVENTORY},
                        baseline,
                    )
                    batch = json.loads((root / "import-batch.json").read_bytes())
                    item = json.loads((root / "reviewed-items.jsonl").read_text().splitlines()[0])
                    self.assertEqual(batch["import_contract_sha256"], expected_sha)
                    self.assertEqual(item["final_authority"], "official_source_reviewed")
                    if name == "FORBIDDEN":
                        with mock.patch.object(
                            import_module, "_jsonl", return_value=b'{"private_origin":"secret"}\n'
                        ):
                            with self.assertRaises(ImportError) as caught:
                                import_module._expected(**self.arguments())
                        self.assertEqual(caught.exception.reason, "private-content")
                finally:
                    if original is missing:
                        delattr(import_module, name)
                    else:
                        setattr(import_module, name, original)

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

    def test_second_file_keyboard_interrupt_cleans_partial_stage_and_reraises(self):
        forced = KeyboardInterrupt()
        patches, opening, writing = self.patched_stage_write(IMPORT_INVENTORY[1], forced)
        with patches as values:
            values["open"].side_effect = opening
            values["write"].side_effect = writing
            with self.assertRaises(KeyboardInterrupt) as caught:
                self.create()
        self.assertIs(caught.exception, forced)
        self.assert_no_publication()

    def test_partial_write_oserror_cleans_stage_and_reports_publish_error(self):
        forced = OSError("forced partial write")
        patches, opening, writing = self.patched_stage_write(IMPORT_INVENTORY[1], forced,
                                                             partial=True)
        with patches as values:
            values["open"].side_effect = opening
            values["write"].side_effect = writing
            with self.assertRaises(ImportError) as caught:
                self.create()
        self.assertEqual(caught.exception.reason, "publish")
        self.assert_no_publication()

    def test_empty_stage_interruption_cleans_stage_and_reraises(self):
        real_open = os.open
        forced = SystemExit(73)

        def opening(path, flags, *args, **kwargs):
            if path == IMPORT_INVENTORY[0] and flags & os.O_CREAT:
                raise forced
            return real_open(path, flags, *args, **kwargs)

        with mock.patch("scripts.operator_benefits.import_bundle.os.open", side_effect=opening):
            with self.assertRaises(SystemExit) as caught:
                self.create()
        self.assertIs(caught.exception, forced)
        self.assert_no_publication()

    def test_unexpected_stage_member_makes_interrupted_cleanup_indeterminate(self):
        patches, opening, writing = self.patched_stage_write(
            IMPORT_INVENTORY[1], KeyboardInterrupt(), unexpected=True)
        with patches as values:
            values["open"].side_effect = opening
            values["write"].side_effect = writing
            with self.assertRaises(ImportError) as caught:
                self.create()
        self.assertEqual(caught.exception.reason, "indeterminate")
        stages = [path for path in self.import_parent.iterdir()
                  if path.name.startswith(".bundle.stage-")]
        self.assertEqual(len(stages), 1)
        self.assertEqual((stages[0] / "unexpected").read_bytes(), b"unknown")

    def test_partial_stage_cleanup_failure_is_indeterminate(self):
        patches, opening, writing = self.patched_stage_write(
            IMPORT_INVENTORY[1], KeyboardInterrupt())
        with patches as values:
            values["open"].side_effect = opening
            values["write"].side_effect = writing
            with mock.patch("scripts.operator_benefits.import_bundle.os.unlink",
                            side_effect=OSError("forced cleanup failure")):
                with self.assertRaises(ImportError) as caught:
                    self.create()
        self.assertEqual(caught.exception.reason, "indeterminate")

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


class PriorityV3ImportTests(unittest.TestCase):
    def test_import_requires_verified_v3_review_and_keeps_pins_private(self):
        from scripts.tests.test_operator_benefit_candidates import PriorityV3CandidateTests, digest, jsonl_bytes
        from scripts.operator_benefits.candidates import compile_priority_v3_candidates
        from scripts.operator_benefits.review import build_decision_template, create_review
        from scripts.operator_benefits.import_bundle import create_import
        from scripts.operator_benefits import evidence_v3_schema as v3
        fixture = PriorityV3CandidateTests('test_private_envelope_and_public_projection')
        fixture.setUp()
        self.addCleanup(fixture.doCleanups)
        parent = fixture.fixture.parent
        compile_priority_v3_candidates(fixture.inputs, output_parent=parent, output_leaf='v3')
        candidate = parent / 'v3'
        rows = build_decision_template(candidate, fixture.inputs)
        rows[0].update(decision='approved', reason_codes=[], entailment=True,
                       exact_entity_scope=True, paraphrase_safe=True)
        decisions = fixture.fixture.base / 'review-v3.jsonl'
        decisions.write_bytes(jsonl_bytes(rows))
        args = dict(candidate_dir=candidate, candidate_inputs=fixture.inputs,
                    decision_path=decisions, decision_sha256=digest(decisions.read_bytes()),
                    producer_id='producer-alpha', reviewer_id='reviewer-beta',
                    reviewed_at='2026-11-30T00:00:00Z')
        create_review(**args, output_parent=parent, output_leaf='review-v3')
        create_import(**args, receipt_dir=parent / 'review-v3', output_parent=parent, output_leaf='import-v3')
        for path in (parent / 'import-v3').iterdir():
            if path.name != 'private-envelope.jsonl':
                for key in v3.PINS:
                    self.assertNotIn(key.encode(), path.read_bytes())
        envelope = json.loads((parent / 'import-v3' / 'private-envelope.jsonl').read_bytes())
        v3.validate_envelope(envelope)
        from scripts.operator_benefits.import_bundle import verify_import_output, preview_import
        output = parent / 'import-v3'
        original = (output / 'private-envelope.jsonl').read_bytes()
        for key in v3.PINS:
            changed = dict(envelope); changed[key] = '0' * 64
            (output / 'private-envelope.jsonl').write_bytes(jsonl_bytes([changed]))
            with self.subTest(pin=key), self.assertRaises(ValueError):
                verify_import_output(**args, receipt_dir=parent / 'review-v3', import_dir=output)
        (output / 'private-envelope.jsonl').write_bytes(original)
        for filename, key, value in (('import-batch.json', 'counts', {'approved': 2, 'rejected': 0, 'publications': 1, 'sources': 1}),
                                     ('reviewed-items.jsonl', 'authority_digest', '0' * 64),
                                     ('operator-publications.jsonl', 'body', 'private evidence'),
                                     ('operator-publication-sources.jsonl', 'source_kind', 'third_party'),
                                     ('operator-publication-sources.jsonl', 'quote_publication_allowed', True)):
            path = output / filename
            original_public = path.read_bytes()
            changed = json.loads(original_public)
            changed[key] = value
            path.write_bytes(json.dumps(changed, sort_keys=True, separators=(',', ':')).encode() + b'\n')
            with self.subTest(filename=filename, key=key), self.assertRaises(ValueError):
                verify_import_output(**args, receipt_dir=parent / 'review-v3', import_dir=output)
            path.write_bytes(original_public)
        # The public projections have exact schemas and never admit private data.
        for filename, kind in (('reviewed-items.jsonl', 'reviewed_item'),
                               ('operator-publications.jsonl', 'publication'),
                               ('operator-publication-sources.jsonl', 'publication_source')):
            projection = json.loads((output / filename).read_bytes())
            v3.validate_public_projection(kind, projection)
            for key in (*v3.PINS, 'authority_digest', 'body', 'private_origin'):
                with self.subTest(projection=kind, key=key), self.assertRaises(ValueError):
                    v3.validate_public_projection(kind, {**projection, key: 'private'})
        from dataclasses import replace
        from scripts.operator_benefits.custody import reopen_priority_v3_authority
        binding = rows[0]['v3_binding_id']
        shard = fixture.authority.shards[0]
        for field in ('evidence_authority_package_sha256', 'authority_row_ledger_sha256'):
            for value in ('A' * 64, '', None):
                with self.subTest(field=field, value=value), self.assertRaises(ValueError):
                    replace(shard, **{field: value})
            for value in ('0' * 64, getattr(fixture.authority.shards[1], field)):
                shards = (replace(shard, **{field: value}), *fixture.authority.shards[1:])
                with self.subTest(field=field, value=value), self.assertRaises(ValueError):
                    reopen_priority_v3_authority(replace(fixture.authority, shards=shards), binding)
        for field in ('priority_selection_sha256', 'priority_registry_sha256'):
            with self.subTest(field=field), self.assertRaises(ValueError):
                reopen_priority_v3_authority(replace(fixture.authority, **{field: '0' * 64}), binding)
        registry_path = Path(fixture.authority.priority_registry_path)
        registry_original = registry_path.read_bytes()
        registry_row = json.loads(registry_original)
        registry_row['company_id'] = 'COMPANY-OTHER'
        registry_path.write_bytes(jsonl_bytes([registry_row]))
        with self.assertRaises(ValueError):
            reopen_priority_v3_authority(replace(fixture.authority,
                priority_registry_sha256=digest(registry_path.read_bytes())), binding)
        registry_path.write_bytes(registry_original)
        candidate_path = candidate / 'candidate-events.jsonl'
        candidate_original = candidate_path.read_bytes()
        candidate_path.write_bytes(candidate_original + b' ')
        with self.assertRaises(ValueError):
            preview_import(**args, receipt_dir=parent / 'review-v3')
        candidate_path.write_bytes(candidate_original)
        # A valid pin for another row cannot be replayed for this item.
        other = json.loads((Path(shard.package_root) / 'authority-row-ledger.jsonl').read_text().splitlines()[1])
        self.assertNotEqual(envelope['evidence_authority_row_sha256'], other['evidence_authority_row_sha256'])
        replay = {**envelope, 'evidence_authority_row_sha256': other['evidence_authority_row_sha256']}
        (output / 'private-envelope.jsonl').write_bytes(jsonl_bytes([replay]))
        with self.assertRaises(ValueError):
            verify_import_output(**args, receipt_dir=parent / 'review-v3', import_dir=output)
        (output / 'private-envelope.jsonl').write_bytes(original)
        # Import must reopen the externally pinned package even after review succeeded.
        ledger = Path(fixture.authority.shards[0].package_root) / 'authority-row-ledger.jsonl'
        ledger.write_bytes(ledger.read_bytes() + b' ')
        with self.assertRaises(ValueError):
            preview_import(**args, receipt_dir=parent / 'review-v3')
