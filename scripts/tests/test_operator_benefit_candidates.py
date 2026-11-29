import contextlib
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest import mock

from scripts.operator_benefits.candidates import (
    CandidateInputs,
    CandidateError,
    compile_candidates,
    verify_candidate_output,
)
from scripts.operator_benefits.custody import CustodyPins
from scripts.operator_benefits.schema import canonical_json_bytes, expected_source_binding_id
from scripts.operator_benefits.synthetic_fixture import SyntheticCandidateFixture as Fixture


BATCH_ID = "synthetic-candidates"
INVENTORY = {
    "candidate.json",
    "operator-publications.jsonl",
    "operator-publication-sources.jsonl",
    "source-registry.jsonl",
    "exclusions.json",
    "SHA256SUMS",
}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def json_bytes(value):
    return canonical_json_bytes(value) + b"\n"


def jsonl_bytes(rows):
    return b"".join(canonical_json_bytes(row) + b"\n" for row in rows)


class _LegacyFixtureReference:
    def __init__(self, base):
        self.base = Path(base)
        self.retained = self.base / "retained"
        self.retained.mkdir()
        self.manifest = self.retained / "retained-manifest.json"
        self.public = self.base / "public-leads.jsonl"
        self.companies = self.base / "company-index.json"
        self.registry = self.base / "source-registry.jsonl"
        self.parent = self.base / "private-output"
        self.parent.mkdir(mode=0o700)
        self.observations = []
        self.leads = []
        self.sources = []
        self.add(
            company="COMPANY-ALPHA",
            category="health",
            statement="The employer provides employees a synthetic wellness allowance.",
            url="https://alpha.example.test/wellness",
            kind="company_owned",
            scope="exact_entity",
        )
        self.write()

    def add(self, *, company="COMPANY-ALPHA", category="health", statement, url,
            kind="company_owned", scope="exact_entity", rights="paraphrase_allowed",
            eligible=True, quote=None):
        observation = {
            "category_guess": category,
            "company_id": company,
            "eligibility_note": "Synthetic scope; independent review required.",
            "evidence_level": "specific",
            "legal_name": "Synthetic Employer",
            "quote": quote,
            "reviewer_needed": True,
            "source_url": url,
            "statement": statement,
        }
        number = len(self.observations) + 1
        self.observations.append(observation)
        self.leads.append({
            "batch_id": BATCH_ID,
            "row_number": number,
            "company_id": company,
            "legal_name": observation["legal_name"],
            "source_url": url,
            "source_url_sha256": None,
            "source_transport": "https",
            "claim_eligible": eligible,
            "category_guess": category,
            "producer_statement_sha256": digest(statement.encode()),
            "producer_scope_note_sha256": digest(observation["eligibility_note"].encode()),
            "private_origin": {
                "batch_id": BATCH_ID,
                "file": "observations.jsonl",
                "row_number": number,
            },
            "evidence_level": "specific",
            "source_rights_status": "unreviewed",
        })
        source = {
            "source_binding_id": expected_source_binding_id(company, url),
            "company_id": company,
            "url": url,
            "source_kind": kind,
            "ownership_scope": scope,
            "rights_status": rights,
            "checked_at": "2026-11-25T00:00:00Z",
        }
        source["record_digest"] = digest(canonical_json_bytes(source))
        self.sources.append(source)

    def write(self, *, reverse=False):
        observations = self.observations
        leads = list(self.leads)
        sources = sorted(self.sources, key=lambda row: row["source_binding_id"].encode())
        if reverse:
            unrelated = json.loads(json.dumps(leads[0]))
            unrelated["batch_id"] = "unrelated-batch"
            unrelated["private_origin"]["batch_id"] = "unrelated-batch"
            leads.insert(0, unrelated)
        raw = jsonl_bytes(observations)
        (self.retained / "observations.jsonl").write_bytes(raw)
        self.manifest.write_bytes(json_bytes({
            "schema_version": "operator-benefit-retained-manifest-v1",
            "files": [{"path": "observations.jsonl", "size": len(raw), "sha256": digest(raw)}],
        }))
        self.public.write_bytes(jsonl_bytes(leads))
        companies = sorted({row["company_id"] for row in self.observations}, key=lambda item: item.encode())
        self.companies.write_bytes(json_bytes({
            "schema_version": "operator-benefit-company-index-v1", "company_ids": companies,
        }))
        # Registry itself must remain canonical even in the reordered authority scenario.
        self.registry.write_bytes(jsonl_bytes(sorted(sources, key=lambda row: row["source_binding_id"].encode())))
        self.pins = CustodyPins(
            digest(self.manifest.read_bytes()), digest(self.public.read_bytes()),
            digest(self.companies.read_bytes()), digest(self.registry.read_bytes()),
        )

    def compile(self, leaf="candidate", **overrides):
        arguments = {
            "retained_root": self.retained,
            "retained_manifest_path": self.manifest,
            "retained_batch_id": BATCH_ID,
            "public_leads_path": self.public,
            "company_index_path": self.companies,
            "source_registry_path": self.registry,
            "pins": self.pins,
            "output_parent": self.parent,
            "output_leaf": leaf,
        }
        arguments.update(overrides)
        return compile_candidates(**arguments)

    @property
    def inputs(self):
        return CandidateInputs(
            retained_root=self.retained,
            retained_manifest_path=self.manifest,
            retained_batch_id=BATCH_ID,
            public_leads_path=self.public,
            company_index_path=self.companies,
            source_registry_path=self.registry,
            pins=self.pins,
        )


class CandidateCompilerCase(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.fixture = Fixture(self.temp.name)

    def tearDown(self):
        self.temp.cleanup()

    def read_rows(self, root, name):
        return [json.loads(line) for line in (root / name).read_text().splitlines()]

    def test_compiles_pending_candidate_with_exact_inventory_and_v3_currentness(self):
        result = self.fixture.compile()
        root = self.fixture.parent / "candidate"
        self.assertEqual(set(path.name for path in root.iterdir()), INVENTORY)
        publication = self.read_rows(root, "operator-publications.jsonl")[0]
        self.assertEqual(publication["status"], "pending_independent_review")
        self.assertEqual(publication["category_id"], "health")
        self.assertEqual(publication["currentness"], "unknown")
        self.assertEqual(publication["limitation_codes"], ["currentness_unknown"])
        self.assertEqual(publication["description"], self.fixture.observations[0]["statement"])
        self.assertNotIn("authority", publication)
        manifest = json.loads((root / "candidate.json").read_bytes())
        self.assertEqual(manifest["status"], "pending_independent_review")
        self.assertEqual(manifest["input_authority_digests"], {
            "company_index_sha256": self.fixture.pins.company_index_sha256,
            "public_leads_sha256": self.fixture.pins.public_leads_sha256,
            "retained_manifest_sha256": self.fixture.pins.retained_manifest_sha256,
            "source_registry_sha256": self.fixture.pins.source_registry_sha256,
        })
        self.assertEqual(result.candidate_sha256, digest((root / "candidate.json").read_bytes()))
        verified = verify_candidate_output(root, self.fixture.inputs)
        self.assertEqual(verified["counts"]["publications"], 1)

    def test_excludes_ineligible_unknown_category_nonpublishable_and_unsafe_text(self):
        cases = [
            ({"eligible": False}, "producer_ineligible"),
            ({"category": "learning"}, "unknown_category"),
            ({"rights": "discovery_only"}, "source_ineligible"),
            ({"statement": "Welfare and great culture"}, "generic_statement"),
            ({"statement": "Benefits"}, "category_or_title_only"),
            ({"statement": "See https://secret.example.test/path for benefits."}, "unsafe_statement"),
            ({"statement": "/home/operator/private/evidence"}, "unsafe_statement"),
            ({"statement": "Business number 123-45-67890 provides support."}, "unsafe_statement"),
            ({"url": "https://alpha.example.test/123-45-67890"}, "unsafe_source"),
            ({"statement": "The employer provides meals and pays commuting costs."}, "compound_statement"),
        ]
        for overrides, reason in cases:
            with self.subTest(reason=reason):
                with tempfile.TemporaryDirectory() as tmp:
                    fixture = Fixture(tmp)
                    observation = fixture.observations[0]
                    lead = fixture.leads[0]
                    source = fixture.sources[0]
                    if "statement" in overrides:
                        observation["statement"] = overrides["statement"]
                        lead["producer_statement_sha256"] = digest(overrides["statement"].encode())
                    if "eligible" in overrides:
                        lead["claim_eligible"] = overrides["eligible"]
                    if "category" in overrides:
                        observation["category_guess"] = overrides["category"]
                        lead["category_guess"] = overrides["category"]
                    if "rights" in overrides:
                        source["rights_status"] = overrides["rights"]
                    if "url" in overrides:
                        observation["source_url"] = overrides["url"]
                        lead["source_url"] = overrides["url"]
                        source["url"] = overrides["url"]
                        source["source_binding_id"] = expected_source_binding_id(
                            source["company_id"], source["url"]
                        )
                    if "rights" in overrides or "url" in overrides:
                        unsigned = {key: value for key, value in source.items() if key != "record_digest"}
                        source["record_digest"] = digest(canonical_json_bytes(unsigned))
                    fixture.write()
                    result = fixture.compile()
                    self.assertEqual(result.reason_counts, {reason: 1})
                    self.assertEqual(result.counts["publications"], 0)

    def test_rejects_verbatim_quote_without_quote_rights(self):
        statement = self.fixture.observations[0]["statement"]
        self.fixture.observations[0]["quote"] = statement
        self.fixture.write()
        result = self.fixture.compile()
        self.assertEqual(result.reason_counts, {"verbatim_quote_not_permitted": 1})

    def test_never_publishes_retained_quote_for_any_rights_status(self):
        for rights in ("paraphrase_allowed", "quote_allowed"):
            with self.subTest(rights=rights), tempfile.TemporaryDirectory() as tmp:
                fixture = Fixture(tmp)
                statement = fixture.observations[0]["statement"]
                fixture.observations[0]["quote"] = statement
                fixture.sources[0]["rights_status"] = rights
                unsigned = {key: value for key, value in fixture.sources[0].items()
                            if key != "record_digest"}
                fixture.sources[0]["record_digest"] = digest(canonical_json_bytes(unsigned))
                fixture.write()
                result = fixture.compile()
                self.assertEqual(result.counts["publications"], 0)
                self.assertEqual(result.reason_counts, {"verbatim_quote_not_permitted": 1})

    def test_deduplicates_one_proposition_and_groups_unique_sources(self):
        statement = self.fixture.observations[0]["statement"]
        self.fixture.add(
            statement="The employer  provides employees a synthetic wellness allowance.",
            url="https://alpha.example.test/wellness-two",
        )
        self.fixture.write()
        result = self.fixture.compile()
        root = self.fixture.parent / "candidate"
        self.assertEqual(result.counts["publications"], 1)
        self.assertEqual(result.counts["publication_sources"], 2)
        sources = self.read_rows(root, "operator-publication-sources.jsonl")
        self.assertEqual(len({row["source_id"] for row in sources}), 2)

    def test_grouped_source_limit_accepts_eight_and_excludes_nine(self):
        statement = self.fixture.observations[0]["statement"]
        for number in range(2, 9):
            self.fixture.add(statement=statement, url=f"https://alpha.example.test/wellness-{number}")
        self.fixture.write()
        accepted = self.fixture.compile("eight")
        self.assertEqual(accepted.counts["publications"], 1)
        self.assertEqual(accepted.counts["publication_sources"], 8)

        self.fixture.add(statement=statement, url="https://alpha.example.test/wellness-9")
        self.fixture.write()
        rejected = self.fixture.compile("nine")
        self.assertEqual(rejected.counts["publications"], 0)
        self.assertEqual(rejected.reason_counts, {"grouped_source_limit": 9})

    def test_public_text_must_already_satisfy_ecmascript_trim(self):
        for character, label in ((" ", "ascii"), ("\u00a0", "nbsp"), ("\ufeff", "bom")):
            with self.subTest(label=label), tempfile.TemporaryDirectory() as tmp:
                fixture = Fixture(tmp)
                statement = character + fixture.observations[0]["statement"] + character
                fixture.observations[0]["statement"] = statement
                fixture.leads[0]["producer_statement_sha256"] = digest(statement.encode())
                fixture.write()
                result = fixture.compile()
                self.assertEqual(result.reason_counts, {"untrimmed_statement": 1})
                self.assertEqual(result.counts["publications"], 0)

    def test_public_text_preserves_internal_unicode_whitespace_exactly(self):
        statement = "The employer provides employees\u2003a synthetic wellness allowance."
        self.fixture.observations[0]["statement"] = statement
        self.fixture.leads[0]["producer_statement_sha256"] = digest(statement.encode())
        self.fixture.write()
        self.fixture.compile()
        rows = self.read_rows(self.fixture.parent / "candidate", "operator-publications.jsonl")
        self.assertEqual(rows[0]["title"], statement)
        self.assertEqual(rows[0]["description"], statement)

    def test_identity_uses_ascii_only_canonicalization_and_is_order_independent(self):
        self.fixture.add(
            company="COMPANY-BETA", category="growth",
            statement="The employer provides employees résumé coaching.",
            url="https://beta.example.test/growth", kind="third_party_public", scope="third_party",
        )
        self.fixture.write()
        first = self.fixture.compile("first")
        first_payloads = {
            name: (self.fixture.parent / "first" / name).read_bytes()
            for name in INVENTORY
        }
        self.fixture.write(reverse=True)
        second = self.fixture.compile("second")
        second_payloads = {
            name: (self.fixture.parent / "second" / name).read_bytes()
            for name in INVENTORY
        }
        for name in INVENTORY - {"candidate.json", "SHA256SUMS"}:
            self.assertEqual(first_payloads[name], second_payloads[name])
        # Reordered independent authority bytes necessarily carry a new immutable pin.
        self.assertNotEqual(first.candidate_sha256, second.candidate_sha256)

    def test_dry_run_is_byte_for_byte_read_only_and_sanitized(self):
        output = io.StringIO()
        before = sorted((str(path.relative_to(self.fixture.base)), path.read_bytes() if path.is_file() else None)
                        for path in self.fixture.base.rglob("*"))
        with contextlib.redirect_stdout(output):
            result = self.fixture.compile(output_leaf="forbidden", dry_run=True)
        after = sorted((str(path.relative_to(self.fixture.base)), path.read_bytes() if path.is_file() else None)
                       for path in self.fixture.base.rglob("*"))
        self.assertEqual(before, after)
        line = json.loads(output.getvalue())
        self.assertEqual(set(line), {"counts", "digests", "reason_counts", "schema_version", "status"})
        rendered = output.getvalue()
        for forbidden in ("The employer", "https://", str(self.fixture.base), "Synthetic Employer"):
            self.assertNotIn(forbidden, rendered)
        self.assertEqual(line["digests"], result.digests)

    def test_requires_preexisting_private_parent_absent_leaf_and_no_replace(self):
        missing = self.fixture.base / "missing"
        with self.assertRaisesRegex(CandidateError, "^candidate:output-parent$"):
            self.fixture.compile(output_parent=missing)
        self.fixture.compile()
        with self.assertRaisesRegex(CandidateError, "^candidate:output-exists$"):
            self.fixture.compile()

    def test_verifier_rejects_inventory_link_special_and_digest_mutations(self):
        baseline = self.fixture.compile()
        root = self.fixture.parent / "candidate"
        mutations = []
        mutations.append(lambda copy: (copy / "operator-publications.jsonl").unlink())
        mutations.append(lambda copy: (copy / "extra").write_bytes(b"x"))
        mutations.append(lambda copy: (copy / "operator-publications.jsonl").write_bytes(b"{}\n"))
        mutations.append(lambda copy: self._replace_with_symlink(copy / "operator-publications.jsonl"))
        mutations.append(lambda copy: os.link(copy / "operator-publications.jsonl", copy / "hardlink"))
        if hasattr(os, "mkfifo"):
            mutations.append(lambda copy: self._replace_with_fifo(copy / "operator-publications.jsonl"))
        for index, mutate in enumerate(mutations):
            with self.subTest(index=index):
                copy = self.fixture.parent / f"mutation-{index}"
                shutil.copytree(root, copy)
                mutate(copy)
                with self.assertRaises(CandidateError):
                    verify_candidate_output(copy, self.fixture.inputs)

    def _replace_with_symlink(self, path):
        target = path.with_name("target")
        target.write_bytes(path.read_bytes())
        path.unlink()
        path.symlink_to(target)

    def _replace_with_fifo(self, path):
        path.unlink()
        os.mkfifo(path)

    def test_verifier_rejects_self_consistent_removal_with_rewritten_authority_digest(self):
        result = self.fixture.compile()
        root = self.fixture.parent / "candidate"
        manifest = json.loads((root / "candidate.json").read_bytes())
        (root / "operator-publications.jsonl").write_bytes(b"")
        (root / "operator-publication-sources.jsonl").write_bytes(b"")
        (root / "source-registry.jsonl").write_bytes(b"")
        manifest["counts"].update(publications=0, publication_sources=0, registry_sources=0)
        for artifact in manifest["artifacts"]:
            raw = (root / artifact["filename"]).read_bytes()
            artifact["byte_count"] = len(raw)
            artifact["row_count"] = 0 if artifact["filename"] != "exclusions.json" else artifact["row_count"]
            artifact["sha256"] = digest(raw)
        (root / "candidate.json").write_bytes(json_bytes(manifest))
        self._refresh_checksums(root)
        rewritten_digest = digest((root / "candidate.json").read_bytes())
        self.assertNotEqual(rewritten_digest, result.candidate_sha256)
        with self.assertRaisesRegex(CandidateError, "^candidate:authority-mismatch$"):
            verify_candidate_output(root, self.fixture.inputs)

    def test_verifier_rejects_self_consistent_rebinding_and_duplicate_inflation(self):
        self.fixture.add(company="COMPANY-BETA", category="growth",
                         statement="The employer provides employees synthetic coaching sessions.",
                         url="https://beta.example.test/growth", kind="third_party_public",
                         scope="third_party")
        self.fixture.write()
        self.fixture.compile()
        original = self.fixture.parent / "candidate"
        for label in ("rebind", "inflate"):
            with self.subTest(label=label):
                root = self.fixture.parent / label
                shutil.copytree(original, root)
                rows = self.read_rows(root, "operator-publications.jsonl")
                if label == "rebind":
                    rows[0]["company_id"] = rows[1]["company_id"]
                else:
                    rows.append(dict(rows[0]))
                (root / "operator-publications.jsonl").write_bytes(jsonl_bytes(rows))
                manifest = json.loads((root / "candidate.json").read_bytes())
                manifest["counts"]["publications"] = len(rows)
                for artifact in manifest["artifacts"]:
                    raw = (root / artifact["filename"]).read_bytes()
                    artifact["byte_count"] = len(raw)
                    artifact["sha256"] = digest(raw)
                    if artifact["filename"] == "operator-publications.jsonl":
                        artifact["row_count"] = len(rows)
                (root / "candidate.json").write_bytes(json_bytes(manifest))
                self._refresh_checksums(root)
                with self.assertRaisesRegex(CandidateError, "^candidate:authority-mismatch$"):
                    verify_candidate_output(root, self.fixture.inputs)

    def test_verifier_rejects_unknown_keys_private_sentinels_and_source_rebinding(self):
        result = self.fixture.compile()
        original = self.fixture.parent / "candidate"
        cases = [
            ("unknown", lambda rows: rows[0].update(unknown=True)),
            ("quote", lambda rows: rows[0].update(quote="SECRET_QUOTE_SENTINEL")),
            ("private", lambda rows: rows[0].update(description="/home/private/SECRET")),
            ("business", lambda rows: rows[0].update(description="Business number 123-45-67890")),
            ("rebind", lambda rows: rows[0].update(company_id="COMPANY-OTHER")),
            ("category-replay", lambda rows: rows[0].update(category_id="leave")),
        ]
        for label, mutate in cases:
            with self.subTest(label=label):
                root = self.fixture.parent / label
                shutil.copytree(original, root)
                rows = self.read_rows(root, "operator-publications.jsonl")
                mutate(rows)
                (root / "operator-publications.jsonl").write_bytes(jsonl_bytes(rows))
                self._refresh_checksums(root)
                with self.assertRaises(CandidateError):
                    verify_candidate_output(root, self.fixture.inputs)

    def _refresh_checksums(self, root):
        lines = []
        for name in sorted(INVENTORY - {"SHA256SUMS"}, key=lambda item: item.encode()):
            lines.append(f"{digest((root / name).read_bytes())}  {name}\n")
        (root / "SHA256SUMS").write_text("".join(lines))

    def test_two_concurrent_cli_processes_publish_at_most_once(self):
        import subprocess
        arguments = [
            "python3", "scripts/compile-operator-benefit-candidates.py",
            "--retained-root", str(self.fixture.retained),
            "--retained-manifest", str(self.fixture.manifest),
            "--retained-batch-id", BATCH_ID,
            "--public-leads", str(self.fixture.public),
            "--company-index", str(self.fixture.companies),
            "--source-registry", str(self.fixture.registry),
            "--retained-manifest-sha256", self.fixture.pins.retained_manifest_sha256,
            "--public-leads-sha256", self.fixture.pins.public_leads_sha256,
            "--company-index-sha256", self.fixture.pins.company_index_sha256,
            "--source-registry-sha256", self.fixture.pins.source_registry_sha256,
            "--output-parent", str(self.fixture.parent), "--output-leaf", "race",
        ]
        cwd = Path(__file__).parents[2]
        processes = []
        try:
            for _ in range(2):
                processes.append(subprocess.Popen(
                    arguments, cwd=cwd, text=True,
                    stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                ))
            results = [process.communicate(timeout=30) + (process.returncode,)
                       for process in processes]
        finally:
            for process in processes:
                if process.poll() is None:
                    process.terminate()
                    try:
                        process.wait(timeout=1)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait(timeout=5)
                for pipe in (process.stdout, process.stderr):
                    if pipe is not None:
                        pipe.close()
        self.assertEqual(sorted(result[2] for result in results), [0, 1])
        self.assertTrue((self.fixture.parent / "race").is_dir())
        self.assertFalse(any(path.name.startswith(".race.stage-") for path in self.fixture.parent.iterdir()))

    def test_late_staging_failure_leaves_absent_output_and_cleans_stage(self):
        import scripts.operator_benefits.candidates as candidates
        with mock.patch.object(candidates, "_publish_no_replace", side_effect=OSError("synthetic")):
            with self.assertRaisesRegex(CandidateError, "^candidate:publish$"):
                self.fixture.compile()
        self.assertFalse((self.fixture.parent / "candidate").exists())
        self.assertEqual(list(self.fixture.parent.iterdir()), [])

    def test_keyboard_interrupt_during_stage_identity_lookup_cleans_stage_and_reraises(self):
        import scripts.operator_benefits.candidates as candidates

        real_stat = candidates.os.stat

        def interrupt_stage_identity(path, *args, **kwargs):
            if (isinstance(path, Path)
                    and path.name.startswith(".candidate.stage-")
                    and kwargs.get("follow_symlinks") is False
                    and "dir_fd" not in kwargs):
                raise KeyboardInterrupt
            return real_stat(path, *args, **kwargs)

        with mock.patch.object(candidates.os, "stat", side_effect=interrupt_stage_identity):
            with self.assertRaises(KeyboardInterrupt):
                self.fixture.compile()
        self.assertFalse((self.fixture.parent / "candidate").exists())
        self.assertEqual(list(self.fixture.parent.iterdir()), [])

    def test_oserror_during_stage_identity_lookup_cleans_stage_and_rejects_publish(self):
        import scripts.operator_benefits.candidates as candidates

        real_stat = candidates.os.stat

        def fail_stage_identity(path, *args, **kwargs):
            if (isinstance(path, Path)
                    and path.name.startswith(".candidate.stage-")
                    and kwargs.get("follow_symlinks") is False
                    and "dir_fd" not in kwargs):
                raise OSError("synthetic identity lookup")
            return real_stat(path, *args, **kwargs)

        with mock.patch.object(candidates.os, "stat", side_effect=fail_stage_identity):
            with self.assertRaisesRegex(CandidateError, "^candidate:publish$"):
                self.fixture.compile()
        self.assertFalse((self.fixture.parent / "candidate").exists())
        self.assertEqual(list(self.fixture.parent.iterdir()), [])

    def test_keyboard_interrupt_stage_identity_cleanup_failure_is_indeterminate(self):
        import scripts.operator_benefits.candidates as candidates

        real_stat = candidates.os.stat

        def interrupt_stage_identity(path, *args, **kwargs):
            if (isinstance(path, Path)
                    and path.name.startswith(".candidate.stage-")
                    and kwargs.get("follow_symlinks") is False
                    and "dir_fd" not in kwargs):
                raise KeyboardInterrupt
            return real_stat(path, *args, **kwargs)

        with (
            mock.patch.object(candidates.os, "stat", side_effect=interrupt_stage_identity),
            mock.patch.object(candidates, "_remove_owned_stage",
                              side_effect=OSError("synthetic cleanup failure")),
        ):
            with self.assertRaisesRegex(CandidateError, "^candidate:indeterminate$"):
                self.fixture.compile()
        self.assertFalse((self.fixture.parent / "candidate").exists())
        self.assertTrue(any(path.name.startswith(".candidate.stage-")
                            for path in self.fixture.parent.iterdir()))

    def test_stage_identity_lookup_cleanup_failure_is_indeterminate(self):
        import scripts.operator_benefits.candidates as candidates

        real_stat = candidates.os.stat

        def fail_stage_identity(path, *args, **kwargs):
            if (isinstance(path, Path)
                    and path.name.startswith(".candidate.stage-")
                    and kwargs.get("follow_symlinks") is False
                    and "dir_fd" not in kwargs):
                raise OSError("synthetic identity lookup")
            return real_stat(path, *args, **kwargs)

        with (
            mock.patch.object(candidates.os, "stat", side_effect=fail_stage_identity),
            mock.patch.object(candidates, "_remove_owned_stage",
                              side_effect=OSError("synthetic cleanup failure")),
        ):
            with self.assertRaisesRegex(CandidateError, "^candidate:indeterminate$"):
                self.fixture.compile()
        self.assertFalse((self.fixture.parent / "candidate").exists())
        self.assertTrue(any(path.name.startswith(".candidate.stage-")
                            for path in self.fixture.parent.iterdir()))

    def test_keyboard_interrupt_before_rename_cleans_stage_and_reraises(self):
        import scripts.operator_benefits.candidates as candidates

        with mock.patch.object(candidates, "_publish_no_replace", side_effect=KeyboardInterrupt):
            with self.assertRaises(KeyboardInterrupt):
                self.fixture.compile()
        self.assertFalse((self.fixture.parent / "candidate").exists())
        self.assertEqual(list(self.fixture.parent.iterdir()), [])

    def test_keyboard_interrupt_after_rename_rolls_back_cleans_and_reraises(self):
        import scripts.operator_benefits.candidates as candidates

        publish = candidates._publish_no_replace

        def interrupt_after_rename(source, target):
            publish(source, target)
            raise KeyboardInterrupt

        with mock.patch.object(candidates, "_publish_no_replace", side_effect=interrupt_after_rename):
            with self.assertRaises(KeyboardInterrupt):
                self.fixture.compile()
        self.assertFalse((self.fixture.parent / "candidate").exists())
        self.assertEqual(list(self.fixture.parent.iterdir()), [])

    def test_publish_cleanup_failure_is_indeterminate(self):
        import scripts.operator_benefits.candidates as candidates

        with (
            mock.patch.object(candidates, "_publish_no_replace", side_effect=OSError("synthetic")),
            mock.patch.object(candidates.os, "unlink", side_effect=OSError("cleanup failed")),
        ):
            with self.assertRaisesRegex(CandidateError, "^candidate:indeterminate$"):
                self.fixture.compile()
        self.assertFalse((self.fixture.parent / "candidate").exists())
        self.assertTrue(any(path.name.startswith(".candidate.stage-")
                            for path in self.fixture.parent.iterdir()))

    def test_post_rename_parent_fsync_failure_rolls_back_target_and_stage(self):
        import scripts.operator_benefits.candidates as candidates
        calls = 0

        def fail_first_commit_sync(_parent):
            nonlocal calls
            calls += 1
            if calls == 1:
                raise OSError(errno.EIO, "synthetic")

        import errno
        with mock.patch.object(candidates, "_fsync_parent", side_effect=fail_first_commit_sync):
            with self.assertRaisesRegex(CandidateError, "^candidate:publish$"):
                self.fixture.compile()
        self.assertEqual(calls, 2)
        self.assertFalse((self.fixture.parent / "candidate").exists())
        self.assertFalse(any(path.name.startswith(".candidate.stage-")
                             for path in self.fixture.parent.iterdir()))

    def test_post_rename_parent_and_rollback_fsync_failures_are_indeterminate(self):
        import errno
        import scripts.operator_benefits.candidates as candidates

        with mock.patch.object(
            candidates, "_fsync_parent", side_effect=[
                OSError(errno.EIO, "synthetic commit sync"),
                OSError(errno.EIO, "synthetic rollback sync"),
            ],
        ):
            with self.assertRaisesRegex(CandidateError, "^candidate:indeterminate$"):
                self.fixture.compile()
        self.assertTrue(any(path.name.startswith(".candidate.stage-")
                            for path in self.fixture.parent.iterdir()))

    def test_failed_post_rename_rollback_is_indeterminate(self):
        import scripts.operator_benefits.candidates as candidates
        with (
            mock.patch.object(candidates, "_fsync_parent", side_effect=OSError("synthetic")),
            mock.patch.object(candidates, "_rename_leaf_no_replace",
                              side_effect=OSError("synthetic rollback")),
        ):
            with self.assertRaisesRegex(CandidateError, "^candidate:indeterminate$"):
                self.fixture.compile()
        self.assertTrue((self.fixture.parent / "candidate").is_dir())

    def test_keyboard_interrupt_during_stage_write_cleans_stage_and_reraises(self):
        import scripts.operator_benefits.candidates as candidates

        with mock.patch.object(candidates.os, "write", side_effect=KeyboardInterrupt):
            with self.assertRaises(KeyboardInterrupt):
                self.fixture.compile()
        self.assertFalse((self.fixture.parent / "candidate").exists())
        self.assertEqual(list(self.fixture.parent.iterdir()), [])

    def test_post_commit_cleanup_failure_cannot_reverse_success(self):
        with mock.patch("scripts.operator_benefits.candidates._remove_owned_stage",
                        side_effect=OSError("must not run after commit")) as cleanup:
            result = self.fixture.compile()
        self.assertTrue((self.fixture.parent / "candidate").is_dir())
        self.assertEqual(result.counts["publications"], 1)
        cleanup.assert_not_called()

    def test_cli_errors_are_bounded_and_content_free(self):
        import subprocess
        command = [
            "python3", "scripts/compile-operator-benefit-candidates.py",
            "--retained-root", str(self.fixture.retained),
            "--retained-manifest", str(self.fixture.manifest),
            "--retained-batch-id", BATCH_ID,
            "--public-leads", str(self.fixture.public),
            "--company-index", str(self.fixture.companies),
            "--source-registry", str(self.fixture.registry),
            "--retained-manifest-sha256", "0" * 64,
            "--public-leads-sha256", self.fixture.pins.public_leads_sha256,
            "--company-index-sha256", self.fixture.pins.company_index_sha256,
            "--source-registry-sha256", self.fixture.pins.source_registry_sha256,
            "--dry-run",
        ]
        completed = subprocess.run(command, cwd=Path(__file__).parents[2], text=True,
                                   capture_output=True, check=False)
        self.assertNotEqual(completed.returncode, 0)
        self.assertRegex(completed.stderr, r"^candidate:[a-z0-9-]+\n$")
        self.assertNotIn(str(self.fixture.base), completed.stderr)
        self.assertNotIn("Traceback", completed.stderr)

    def test_tracked_nonempty_fixture_compiles_exact_pending_projection(self):
        fixture_root = Path(__file__).parents[1] / "fixtures" / "operator-benefits-candidates"
        retained = fixture_root / "retained"
        paths = {
            "manifest": retained / "retained-manifest.json",
            "public": fixture_root / "public-leads.jsonl",
            "companies": fixture_root / "company-index.json",
            "registry": fixture_root / "source-registry.jsonl",
        }
        pins = CustodyPins(*(digest(paths[name].read_bytes()) for name in
                            ("manifest", "public", "companies", "registry")))
        inputs = CandidateInputs(
            retained_root=retained,
            retained_manifest_path=paths["manifest"],
            retained_batch_id="synthetic-candidate-fixture",
            public_leads_path=paths["public"],
            company_index_path=paths["companies"],
            source_registry_path=paths["registry"],
            pins=pins,
        )
        retained_rows = [json.loads(line) for line in
                         (retained / "observations.jsonl").read_text().splitlines()]
        self.assertTrue(all(set(row) == {
            "category_guess", "company_id", "eligibility_note", "evidence_level",
            "legal_name", "quote", "reviewer_needed", "source_url", "statement",
        } for row in retained_rows))
        self.assertTrue(all(row["statement"] != row["quote"] for row in retained_rows))
        public_rows = [json.loads(line) for line in paths["public"].read_text().splitlines()]
        self.assertTrue(all(set(row) == {
            "batch_id", "row_number", "company_id", "legal_name", "source_url",
            "source_url_sha256", "source_transport", "claim_eligible", "category_guess",
            "producer_statement_sha256", "producer_scope_note_sha256", "private_origin",
            "evidence_level", "source_rights_status",
        } for row in public_rows))
        with tempfile.TemporaryDirectory() as tmp:
            parent = Path(tmp)
            os.chmod(parent, 0o700)
            result = compile_candidates(
                retained_root=inputs.retained_root,
                retained_manifest_path=inputs.retained_manifest_path,
                retained_batch_id=inputs.retained_batch_id,
                public_leads_path=inputs.public_leads_path,
                company_index_path=inputs.company_index_path,
                source_registry_path=inputs.source_registry_path,
                pins=inputs.pins,
                output_parent=parent,
                output_leaf="candidate",
            )
            root = parent / "candidate"
            self.assertEqual(result.counts, {
                "input_records": 3, "publications": 2, "publication_sources": 3,
                "registry_sources": 3, "exclusions": 0,
            })
            self.assertEqual(result.reason_counts, {})
            publications = self.read_rows(root, "operator-publications.jsonl")
            self.assertEqual([row["company_id"] for row in publications],
                             ["COMPANY-FIXTURE-ALPHA", "COMPANY-FIXTURE-BETA"])
            self.assertEqual([row["source_eligibility"] for row in publications],
                             ["official_source_candidate", "operator_review_candidate"])
            self.assertTrue(all(row["status"] == "pending_independent_review"
                                for row in publications))
            self.assertTrue(all(row["currentness"] == "unknown" and
                                row["limitation_codes"] == ["currentness_unknown"]
                                for row in publications))
            self.assertTrue(all(set(row) == {
                "candidate_id", "status", "company_id", "category_id", "title",
                "description", "eligibility_text", "condition_text", "source_eligibility",
                "currentness", "limitation_codes",
            } for row in publications))
            self.assertEqual(verify_candidate_output(root, inputs)["counts"], result.counts)

    def test_tracked_nonempty_fixture_cli_dry_run_compile_and_independent_verify(self):
        import subprocess

        repository_root = Path(__file__).parents[2]
        fixture_root = Path(__file__).parents[1] / "fixtures" / "operator-benefits-candidates"
        retained = fixture_root / "retained"
        paths = {
            "manifest": retained / "retained-manifest.json",
            "public": fixture_root / "public-leads.jsonl",
            "companies": fixture_root / "company-index.json",
            "registry": fixture_root / "source-registry.jsonl",
        }
        pins = CustodyPins(*(digest(paths[name].read_bytes()) for name in
                            ("manifest", "public", "companies", "registry")))
        inputs = CandidateInputs(
            retained_root=retained,
            retained_manifest_path=paths["manifest"],
            retained_batch_id="synthetic-candidate-fixture",
            public_leads_path=paths["public"],
            company_index_path=paths["companies"],
            source_registry_path=paths["registry"],
            pins=pins,
        )
        expected_counts = {
            "input_records": 3, "publications": 2, "publication_sources": 3,
            "registry_sources": 3, "exclusions": 0,
        }
        retained_rows = [json.loads(line) for line in
                         (retained / "observations.jsonl").read_text().splitlines()]
        forbidden = {
            *(row["statement"] for row in retained_rows),
            *(row["quote"] for row in retained_rows if row["quote"] is not None),
            *(row["source_url"] for row in retained_rows),
            str(retained),
            *(str(path) for path in paths.values()),
        }

        def snapshot(root):
            return [
                (
                    str(path.relative_to(root)),
                    path.stat(follow_symlinks=False).st_mode,
                    path.read_bytes() if path.is_file() else None,
                )
                for path in sorted(root.rglob("*"))
            ]

        with tempfile.TemporaryDirectory() as tmp:
            temporary_root = Path(tmp)
            parent = temporary_root / "private-output"
            parent.mkdir(mode=0o700)
            temporary_files = temporary_root / "tmp"
            temporary_files.mkdir(mode=0o700)
            output = parent / "candidate"
            base_command = [
                "python3", str(repository_root / "scripts" /
                               "compile-operator-benefit-candidates.py"),
                "--retained-root", str(retained),
                "--retained-manifest", str(paths["manifest"]),
                "--retained-batch-id", "synthetic-candidate-fixture",
                "--public-leads", str(paths["public"]),
                "--company-index", str(paths["companies"]),
                "--source-registry", str(paths["registry"]),
                "--retained-manifest-sha256", pins.retained_manifest_sha256,
                "--public-leads-sha256", pins.public_leads_sha256,
                "--company-index-sha256", pins.company_index_sha256,
                "--source-registry-sha256", pins.source_registry_sha256,
                "--output-parent", str(parent),
                "--output-leaf", output.name,
            ]
            environment = dict(os.environ, PYTHONDONTWRITEBYTECODE="1", TMPDIR=str(temporary_files))
            before_fixture = snapshot(fixture_root)
            before_temporary = snapshot(temporary_root)
            dry_run = subprocess.run(
                [*base_command, "--dry-run"], cwd=repository_root, env=environment,
                text=True, capture_output=True, check=False,
            )
            self.assertEqual(dry_run.returncode, 0, dry_run.stderr)
            self.assertEqual(dry_run.stderr, "")
            self.assertNotEqual(dry_run.stdout, "")

            def strict_object(pairs):
                value = {}
                for key, item in pairs:
                    self.assertNotIn(key, value, f"duplicate dry-run JSON key: {key}")
                    value[key] = item
                return value

            decoder = json.JSONDecoder(object_pairs_hook=strict_object)
            dry_summary, consumed = decoder.raw_decode(dry_run.stdout)
            self.assertIsInstance(dry_summary, dict)
            self.assertEqual(dry_run.stdout[consumed:], "\n")
            self.assertEqual(set(dry_summary), {
                "counts", "digests", "reason_counts", "schema_version", "status",
            })
            self.assertEqual(dry_summary["counts"], expected_counts)
            self.assertEqual(dry_summary["reason_counts"], {})
            self.assertEqual(snapshot(fixture_root), before_fixture)
            self.assertEqual(snapshot(temporary_root), before_temporary)
            self.assertFalse(output.exists())
            for secret in forbidden:
                self.assertNotIn(secret, dry_run.stdout)
                self.assertNotIn(secret, dry_run.stderr)

            compiled = subprocess.run(
                base_command, cwd=repository_root, env=environment,
                text=True, capture_output=True, check=False,
            )
            self.assertEqual(compiled.returncode, 0, compiled.stderr)
            self.assertEqual(compiled.stderr, "")
            self.assertEqual(set(path.name for path in output.iterdir()), INVENTORY)
            self.assertTrue(all(path.is_file() for path in output.iterdir()))
            for secret in forbidden:
                self.assertNotIn(secret, compiled.stdout)
                self.assertNotIn(secret, compiled.stderr)

            verified = verify_candidate_output(output, inputs)
            self.assertEqual(set(verified), {"candidate_sha256", "counts", "reason_counts"})
            self.assertEqual(verified["counts"], expected_counts)
            self.assertEqual(verified["reason_counts"], {})
            self.assertEqual(verified["candidate_sha256"], dry_summary["digests"]["candidate.json"])

    def test_cli_dry_run_does_not_write_bytecode_in_clean_module_tree(self):
        import subprocess

        repository_root = Path(__file__).parents[2]
        fixture_root = Path(__file__).parents[1] / "fixtures" / "operator-benefits-candidates"
        retained = fixture_root / "retained"
        paths = {
            "manifest": retained / "retained-manifest.json",
            "public": fixture_root / "public-leads.jsonl",
            "companies": fixture_root / "company-index.json",
            "registry": fixture_root / "source-registry.jsonl",
        }
        pins = CustodyPins(*(digest(paths[name].read_bytes()) for name in
                            ("manifest", "public", "companies", "registry")))

        def snapshot(root):
            return [
                (str(path.relative_to(root)), path.stat(follow_symlinks=False).st_mode,
                 path.read_bytes() if path.is_file() else None)
                for path in sorted(root.rglob("*"))
            ]

        with tempfile.TemporaryDirectory() as tmp:
            temporary_root = Path(tmp)
            module_tree = temporary_root / "module-tree"
            module_tree.mkdir()
            shutil.copy2(repository_root / "scripts" / "compile-operator-benefit-candidates.py",
                         module_tree / "compile-operator-benefit-candidates.py")
            shutil.copytree(repository_root / "scripts" / "operator_benefits",
                            module_tree / "operator_benefits",
                            ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
            before = snapshot(temporary_root)
            environment = dict(os.environ, TMPDIR=str(temporary_root))
            environment.pop("PYTHONDONTWRITEBYTECODE", None)
            command = [
                "python3", "compile-operator-benefit-candidates.py",
                "--retained-root", str(retained),
                "--retained-manifest", str(paths["manifest"]),
                "--retained-batch-id", "synthetic-candidate-fixture",
                "--public-leads", str(paths["public"]),
                "--company-index", str(paths["companies"]),
                "--source-registry", str(paths["registry"]),
                "--retained-manifest-sha256", pins.retained_manifest_sha256,
                "--public-leads-sha256", pins.public_leads_sha256,
                "--company-index-sha256", pins.company_index_sha256,
                "--source-registry-sha256", pins.source_registry_sha256,
                "--dry-run",
            ]
            completed = subprocess.run(command, cwd=module_tree, env=environment, text=True,
                                       capture_output=True, check=False)
            self.assertEqual(completed.returncode, 0, completed.stderr)
            self.assertEqual(snapshot(temporary_root), before)


if __name__ == "__main__":
    unittest.main()


class PriorityV3CandidateTests(unittest.TestCase):
    def setUp(self):
        from scripts.tests.test_operator_benefit_evidence_v3_aggregate import AggregateTests
        from scripts.operator_benefits import evidence_v3_acquisition as acq, evidence_v3_authority as authority, evidence_v3_aggregate as aggregate, evidence_v3_schema as v3
        from scripts.operator_benefits.custody import V3AuthorityInputs, V3ShardInputs
        from scripts.operator_benefits.candidates import PriorityV3CandidateInputs
        self.aggregate = AggregateTests('test_build_verify_and_pins')
        self.aggregate.setUp(); self.addCleanup(self.aggregate.doCleanups)
        root = self.aggregate.f.root
        shutil.rmtree(root/'acquisition'/'00'); shutil.rmtree(root/'authority'/'00')
        args = self.aggregate.f.args(); args.update(shard_id='00', observer_id=authority.OBSERVER)
        acq.acquire_shard(**args, output_parent=root/'acquisition', output_leaf='00', fetcher=self.aggregate.f.fetch, checked_at='2026-11-29T00:00:00Z')
        path = root/'handoff'/'shard-00'/'decisions.jsonl'
        rows = v3.parse_canonical_jsonl(path.read_bytes())
        rows[0].update(review_status='complete_independent_authority', body_integrity_review='verified', check_time_review='verified', retained_span_entailment='entailed', entity_review='exact_entity', source_kind_review='company_owned_page', rights_review='official_factual_paraphrase_policy', reason_codes=[])
        data = acq._jsonl(rows); path.write_bytes(data); authority.seal('00', v3.digest(data))
        package = root/'authority'/'00'; self.aggregate.pins[0] = ('00', v3.package_tree_digest({p.name:p.read_bytes() for p in package.iterdir()}))
        out = root/'aggregate'; aggregate.build(self.aggregate.selection_pin, self.aggregate.pins, out)
        shards = tuple(V3ShardInputs(shard, root/'authority'/shard, pin, v3.digest((root/'authority'/shard/'authority-row-ledger.jsonl').read_bytes())) for shard, pin in self.aggregate.pins)
        self.authority = V3AuthorityInputs(root/'selection', self.aggregate.selection_pin, out/'priority-source-registry.jsonl', v3.digest((out/'priority-source-registry.jsonl').read_bytes()), shards)
        base = root/'candidate-input'; base.mkdir(mode=0o700)
        self.fixture = Fixture(base)
        selected = self.aggregate.f.rows[0]
        company = v3.b64(selected['company_id_utf8_b64']).decode(); url = v3.b64(selected['canonical_url_utf8_b64']).decode()
        self.fixture.observations.clear(); self.fixture.leads.clear(); self.fixture.sources.clear()
        self.fixture.add(company=company, category='health', statement=self.aggregate.f.body.decode(), url=url)
        self.fixture.write()
        self.paraphrases = base/'paraphrases.jsonl'
        self.write_paraphrase('The company offers staff a defined health allowance.')

    def write_paraphrase(self, text):
        from scripts.operator_benefits.candidates import PriorityV3CandidateInputs
        data = jsonl_bytes([{'record_id':'synthetic-candidates:1', 'public_paraphrase':text}])
        self.paraphrases.write_bytes(data); self.paraphrases.chmod(0o600)
        self.inputs = PriorityV3CandidateInputs(self.fixture.inputs, self.authority, self.paraphrases, digest(data))

    def test_private_envelope_and_public_projection(self):
        from scripts.operator_benefits.candidates import compile_priority_v3_candidates
        result = compile_priority_v3_candidates(self.inputs, output_parent=self.fixture.parent, output_leaf='v3')
        self.assertEqual(result.counts['candidates'], 1)
        out = self.fixture.parent/'v3'
        event = json.loads((out/'candidate-events.jsonl').read_text())
        for key in ('priority_selection_sha256', 'priority_registry_sha256', 'evidence_authority_package_sha256', 'evidence_authority_row_sha256'):
            self.assertEqual(len(event[key]), 64)
            self.assertNotIn(key.encode(), (out/'candidate-projection.jsonl').read_bytes())
        self.assertNotIn(b'allowance', (out/'candidate-projection.jsonl').read_bytes())
        import subprocess, sys
        base = self.fixture.inputs
        cmd = [sys.executable, 'scripts/compile-operator-benefit-candidates.py',
               '--retained-root', str(base.retained_root), '--retained-manifest', str(base.retained_manifest_path),
               '--retained-batch-id', base.retained_batch_id, '--public-leads', str(base.public_leads_path),
               '--company-index', str(base.company_index_path), '--source-registry', str(base.source_registry_path),
               '--retained-manifest-sha256', base.pins.retained_manifest_sha256,
               '--public-leads-sha256', base.pins.public_leads_sha256,
               '--company-index-sha256', base.pins.company_index_sha256,
               '--source-registry-sha256', base.pins.source_registry_sha256,
               '--priority-v3-selection-root', str(self.authority.selection_root),
               '--priority-v3-selection-sha256', self.authority.priority_selection_sha256,
               '--priority-v3-registry', str(self.authority.priority_registry_path),
               '--priority-v3-registry-sha256', self.authority.priority_registry_sha256,
               '--priority-v3-paraphrases', str(self.paraphrases),
               '--priority-v3-paraphrases-sha256', self.inputs.paraphrases_sha256, '--dry-run']
        for shard in self.authority.shards:
            cmd.extend(['--priority-v3-shard', shard.shard_id, str(shard.package_root),
                        shard.evidence_authority_package_sha256, shard.authority_row_ledger_sha256])
        result = subprocess.run(cmd, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout)['counts']['candidates'], 1)
        self.assertNotIn(str(self.fixture.base), result.stdout + result.stderr)
        self.assertNotIn('allowance', result.stdout + result.stderr)

    def test_reject_verbatim_nonaction_and_wrong_ledger(self):
        from dataclasses import replace
        from scripts.operator_benefits.candidates import compile_priority_v3_candidates
        for value in (self.aggregate.f.body.decode(), '  ' + self.aggregate.f.body.decode().upper().replace('.', ' ! '), 'A generous health program', 'The company offers health and pays a stipend.',
                      'The company provides a clearly described employee benefit for staff.',
                      'The company provides lunch and a travel allowance.'):
            self.write_paraphrase(value)
            with self.assertRaises(CandidateError): compile_priority_v3_candidates(self.inputs, dry_run=True)
        self.write_paraphrase('The company offers staff a defined health allowance.')
        data = jsonl_bytes([{'record_id':'synthetic-candidates:1', 'public_paraphrase':'The company offers staff a defined health allowance.', 'evidence_authority_row_sha256':'a'*64}])
        self.paraphrases.write_bytes(data)
        with self.assertRaises(CandidateError):
            compile_priority_v3_candidates(replace(self.inputs, paraphrases_sha256=digest(data)), dry_run=True)
        self.write_paraphrase('The company offers staff a defined health allowance.')
        shards = list(self.authority.shards); shards[0] = replace(shards[0], authority_row_ledger_sha256='0'*64)
        self.inputs = replace(self.inputs, authority=replace(self.authority, shards=tuple(shards)))
        with self.assertRaises(CandidateError): compile_priority_v3_candidates(self.inputs, dry_run=True)
        self.inputs = replace(self.inputs, authority=self.authority)
        shards = list(self.authority.shards)
        shards[0] = replace(shards[1], shard_id='00')
        with self.assertRaises(CandidateError):
            compile_priority_v3_candidates(replace(self.inputs, authority=replace(self.authority, shards=tuple(shards))), dry_run=True)
        registry = Path(self.authority.priority_registry_path)
        data = registry.read_bytes() * 2
        registry.write_bytes(data)
        with self.assertRaises(CandidateError):
            compile_priority_v3_candidates(replace(self.inputs, authority=replace(self.authority, priority_registry_sha256=digest(data))), dry_run=True)
        registry.write_bytes(data[:len(data)//2])
        ledger = Path(self.authority.shards[0].package_root)/'authority-row-ledger.jsonl'
        ledger.write_bytes(ledger.read_bytes() + b' ')
        with self.assertRaises(CandidateError): compile_priority_v3_candidates(self.inputs, dry_run=True)
