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

from scripts.operator_benefits import authority_package as ap


def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode() + b"\n"


def write_private(path, data):
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    path.write_bytes(data)
    path.chmod(0o600)


class AuthorityFixture:
    """Production-shaped counts with synthetic, non-sensitive values."""

    def __init__(self, root):
        self.root = Path(root)
        self.input = self.root / "input"
        self.input.mkdir(mode=0o700)
        self.seed_manifest = self.root / "seed-manifest.json"
        self.seed_companies = self.root / "seed-companies.ndjson"
        domestic_ids = [f"KR-TEST-{n:04d}" for n in range(1000)]
        seed_ids = domestic_ids + [f"KR-SEED-{n:05d}" for n in range(1000, 40053)]
        seed_rows = b"".join(canonical({"company_id": company_id, "display_name": f"seed-{n}"}) for n, company_id in enumerate(seed_ids))
        write_private(self.seed_companies, seed_rows)
        ordered = hashlib.sha256(b"".join((x + "\n").encode() for x in seed_ids)).hexdigest()
        seed_manifest = {
            "schema_version": "benefit-directory-seed-v1",
            "source_artifact": {"edition": "synthetic-v1", "sha256": "a" * 64},
            "company_count": 40053,
            "ordered_id_set_sha256": ordered,
            "companies": {"path": "companies.ndjson", "sha256": hashlib.sha256(seed_rows).hexdigest()},
        }
        write_private(self.seed_manifest, canonical(seed_manifest))

        binding_index = 0
        occurrence = 0
        duplicate_row = None
        variants = ("domestic", "source_quote", "quote", "optional_binding", "expanded", "blocked")
        for namespace in ("domestic", "international"):
            for batch_number in range(1, 41):
                batch_id = f"{namespace}-{batch_number:02d}"
                bundle = self.input / batch_id
                bundle.mkdir(mode=0o700)
                coverage = []
                observations = []
                for local in range(25):
                    global_index = (batch_number - 1) * 25 + local
                    company_id = domestic_ids[global_index] if namespace == "domestic" else f"INT-TEST-{global_index:04d}"
                    name = f"synthetic-{namespace}-{global_index:04d}"
                    coverage.append({"company_id": company_id, "legal_name": name, "observation_count": 0, "status": "research_only"})
                # 1,205 source bindings distributed over the first batches.
                target_bindings = 16 if (namespace == "domestic" and batch_number <= 5) else 15
                for j in range(target_bindings):
                    company = coverage[j % 25]
                    unsafe = binding_index < 18
                    url = ("http" if unsafe else "https") + f"://example.invalid/source/{binding_index:04d}"
                    variant = variants[binding_index % len(variants)]
                    if binding_index < 12:
                        variant = "blocked"
                    elif variant == "blocked":
                        variant = "source_quote"
                    base = {
                        "company_id": company["company_id"], "legal_name": company["legal_name"],
                        "statement": f"private synthetic statement {binding_index}", "source_url": url,
                    }
                    if variant == "domestic":
                        row = dict(base, category_guess="health", eligibility_note="employees", evidence_level="research_only", quote="synthetic quote", reviewer_needed=True)
                    elif variant == "source_quote":
                        row = dict(base, category_guess="health", eligibility_note="employees", evidence_level="research_only", source_quote="synthetic quote", reviewer_needed=True, entity_binding="unproven")
                    elif variant == "quote":
                        row = dict(base, category_guess="health", eligibility_note="employees", evidence_level="research_only", quote="synthetic quote", reviewer_needed=True, entity_binding="unproven")
                    elif variant == "optional_binding":
                        row = dict(base, category_guess="health", eligibility_note="employees", evidence_level="research_only", source_quote="synthetic quote", reviewer_needed=True, entity_binding="unproven", binding_source_url=None)
                    elif variant == "expanded":
                        row = dict(base, category_guess="health", eligibility_note="employees", evidence_level="research_only", quote="synthetic quote", reviewer_needed=True, entity_binding="unproven", producer_shard=0, producer_row_number=j + 1, historical=False)
                    else:
                        row = dict(base, category="health", employee_scope="employees", reason=None, research_only=True, review_needed=True)
                    if 12 <= binding_index < 22:
                        row["reason"] = "synthetic conflicting assertion"
                    observations.append(row)
                    company["observation_count"] += 1
                    binding_index += 1
                    occurrence += 1
                if duplicate_row is None:
                    compatible = next((row for row in observations if "category_guess" in row), None)
                    if compatible is not None:
                        duplicate_row = compatible.copy()
                        observations.append(duplicate_row.copy())
                        occurrence += 1
                coverage_bytes = b"".join(canonical(row) for row in coverage)
                observations_bytes = b"".join(canonical(row) for row in observations)
                write_private(bundle / "coverage.jsonl", coverage_bytes)
                write_private(bundle / "observations.jsonl", observations_bytes)
                manifest = {
                    "batch_id": batch_id, "company_count": 25, "observation_count": len(observations),
                    "files_sha256": {"coverage.jsonl": hashlib.sha256(coverage_bytes).hexdigest(), "observations.jsonl": hashlib.sha256(observations_bytes).hexdigest()},
                }
                write_private(bundle / "manifest.json", canonical(manifest))
        # The fixture's exact counts matter more than its distribution; trim/extend compatible repeats.
        self._rebalance_occurrences(7340)
        extra = self.input / "international-08" / "historical-extra.txt"
        write_private(extra, b"synthetic historical extra\n")
        manifest_path = extra.with_name("manifest.json")
        manifest = json.loads(manifest_path.read_text())
        manifest["files_sha256"][extra.name] = hashlib.sha256(extra.read_bytes()).hexdigest()
        write_private(manifest_path, canonical(manifest))

    def _rebalance_occurrences(self, target):
        paths = [self.input / f"{p}-{i:02d}" / "observations.jsonl" for p in ("domestic", "international") for i in range(1, 41)]
        rows = [[json.loads(line) for line in path.read_text().splitlines()] for path in paths]
        total = sum(map(len, rows))
        base = next(row for row in rows[-1] if "category_guess" in row)
        while total < target:
            row = base.copy(); row["statement"] = f"private synthetic filler {total}"
            rows[-1].append(row); total += 1
        while total > target and len(rows[-1]) > 1:
            rows[-1].pop(); total -= 1
        for path, group in zip(paths, rows):
            data = b"".join(canonical(row) for row in group)
            write_private(path, data)
            manifest_path = path.with_name("manifest.json")
            manifest = json.loads(manifest_path.read_text())
            manifest["observation_count"] = len(group)
            manifest["files_sha256"]["observations.jsonl"] = hashlib.sha256(data).hexdigest()
            write_private(manifest_path, canonical(manifest))


class AuthorityPackageTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.fixture = AuthorityFixture(self.temp.name)
        self.assignment = Path(self.temp.name) / "assignment.json"
        self.assignment_bytes, self.inventory = ap.inventory_assignment(
            self.fixture.input, self.fixture.seed_manifest, self.fixture.seed_companies
        )
        write_private(self.assignment, self.assignment_bytes)
        self.pin = hashlib.sha256(self.assignment_bytes).hexdigest()
        self.parent = Path(self.temp.name) / "private-output"
        self.parent.mkdir(mode=0o700)

    def tearDown(self):
        self.temp.cleanup()

    def build(self, leaf="package"):
        output = self.parent / leaf
        summary = ap.build_package(
            self.fixture.input, self.assignment, self.pin, output,
            self.fixture.seed_manifest, self.fixture.seed_companies,
        )
        return output, summary

    def test_inventory_reconciles_80_bundles_2000_ids_and_79_plus_1_semantics(self):
        self.assertEqual(self.inventory["bundle_count"], 80)
        self.assertEqual(self.inventory["coverage_company_count"], 2000)
        self.assertEqual(self.inventory["existing_inventory_count"], 79)
        self.assertEqual(self.inventory["reconstructed_inventory_count"], 1)
        self.assertEqual(self.inventory["occurrence_count"], 7340)
        self.assertEqual(self.inventory["compatible_occurrence_count"], 7328)
        self.assertEqual(self.inventory["blocked_required_fields_count"], 12)

    def test_build_emits_split_projections_drafts_and_exact_shard_union(self):
        output, summary = self.build()
        self.assertEqual(summary["company_counts"], {"domestic": 1000, "international": 1000})
        self.assertEqual(summary["source_binding_count"], 1205)
        self.assertEqual(summary["source_review_shard_count"], 10)
        shards = sorted((output / "source-review").glob("shard-*.jsonl"))
        rows = [json.loads(line) for path in shards for line in path.read_text().splitlines()]
        self.assertEqual(len(rows), 1205)
        self.assertEqual(len({row["binding_id"] for row in rows}), 1205)
        self.assertTrue(all(row["review_status"] == "pending_independent_authority" for row in rows))
        self.assertEqual(summary["blocked_required_fields_count"], 12)
        self.assertEqual(summary["dedupe_review_count"], 1)
        self.assertGreater(summary["explicit_flag_count"], 31)
        self.assertEqual(
            list(summary["source_review_flag_aggregates"]),
            list(ap.SOURCE_REVIEW_FLAGS),
        )
        self.assertGreater(summary["source_review_flag_aggregates"]["entity_binding_unresolved"]["binding_count"], 0)
        self.assertGreater(summary["source_review_flag_aggregates"]["binding_source_missing_or_null"]["occurrence_count"], 0)
        self.assertEqual(summary["source_review_flag_aggregates"]["entity_binding_conflict"]["binding_count"], 10)
        domestic = (output / "retained" / "domestic.jsonl").read_text().splitlines()
        international = (output / "retained" / "international.jsonl").read_text().splitlines()
        self.assertEqual(len(domestic) + len(international), 7328)
        leads = (output / "drafts" / "public-leads.jsonl").read_text()
        self.assertNotIn("private synthetic statement", leads)
        self.assertNotIn("synthetic quote", leads)

    def test_build_rejects_self_consistent_rewrite_without_independent_pin(self):
        doc = json.loads(self.assignment.read_text())
        doc["bundle_count"] = 79
        rewritten = canonical(doc)
        write_private(self.assignment, rewritten)
        with self.assertRaisesRegex(ap.AuthorityPackageError, "authority:assignment-pin"):
            ap.build_package(self.fixture.input, self.assignment, self.pin, self.parent / "rejected", self.fixture.seed_manifest, self.fixture.seed_companies)

    def test_inventory_is_no_write_and_diagnostics_are_private_value_free(self):
        before = sorted(str(p.relative_to(self.fixture.root)) for p in self.fixture.root.rglob("*"))
        data, summary = ap.inventory_assignment(self.fixture.input, self.fixture.seed_manifest, self.fixture.seed_companies)
        after = sorted(str(p.relative_to(self.fixture.root)) for p in self.fixture.root.rglob("*"))
        self.assertEqual(before, after)
        self.assertEqual(hashlib.sha256(data).hexdigest(), summary["assignment_sha256"])
        with self.assertRaises(ap.AuthorityPackageError) as caught:
            ap.inventory_assignment(Path(self.temp.name) / "PRIVATE_SENTINEL", self.fixture.seed_manifest, self.fixture.seed_companies)
        self.assertNotIn("PRIVATE_SENTINEL", str(caught.exception))

    def test_publication_rolls_back_and_rebuild_is_byte_identical(self):
        with mock.patch.object(ap, "_rename_noreplace", side_effect=ap.AuthorityPackageError("publish")):
            with self.assertRaisesRegex(ap.AuthorityPackageError, "authority:publish") as caught:
                self.build("failed")
        self.assertNotIn("PRIVATE_SENTINEL", str(caught.exception))
        self.assertFalse((self.parent / "failed").exists())
        first, _ = self.build("first")
        second, _ = self.build("second")
        self.assertEqual(ap.package_content_digest(first), ap.package_content_digest(second))

    def test_input_root_and_bundle_trees_are_exact(self):
        extra_top = self.fixture.input / "undeclared"
        extra_top.mkdir(mode=0o700)
        with self.assertRaisesRegex(ap.AuthorityPackageError, "authority:bundle-set"):
            ap.inventory_assignment(self.fixture.input, self.fixture.seed_manifest, self.fixture.seed_companies)
        extra_top.rmdir()
        empty = self.fixture.input / "domestic-01" / "empty"
        empty.mkdir(mode=0o700)
        with self.assertRaisesRegex(ap.AuthorityPackageError, "authority:bundle-files"):
            ap.inventory_assignment(self.fixture.input, self.fixture.seed_manifest, self.fixture.seed_companies)

    def test_output_tree_rejects_undeclared_empty_directory(self):
        output, _ = self.build()
        empty = output / "undeclared-empty"
        empty.mkdir(mode=0o700)
        with self.assertRaisesRegex(ap.AuthorityPackageError, "authority:output-inventory"):
            ap.verify_package(output, self.assignment, self.pin, self.fixture.input, self.fixture.seed_manifest, self.fixture.seed_companies)

    def test_post_publication_readback_failure_durably_restores_absence(self):
        original = ap.verify_package
        with mock.patch.object(ap, "verify_package", side_effect=ap.AuthorityPackageError("output-digest")), \
             mock.patch.object(ap, "_sync_directory", wraps=ap._sync_directory) as synced:
            with self.assertRaisesRegex(ap.AuthorityPackageError, "authority:output-digest"):
                self.build("bad-readback")
        self.assertFalse((self.parent / "bad-readback").exists())
        self.assertGreaterEqual(sum(call.args[0] == self.parent for call in synced.call_args_list), 2)
        self.assertIsNotNone(original)

    def test_durability_syncs_every_nested_directory_bottom_up(self):
        with mock.patch.object(ap, "_sync_directory", wraps=ap._sync_directory) as synced:
            output, _ = self.build("durable")
        synced_paths = [call.args[0] for call in synced.call_args_list]
        for relative in ("sidecars/original/domestic-01", "sidecars/original", "sidecars", "source-review"):
            # Calls occur against the owned stage before its atomic rename, so compare suffixes.
            self.assertTrue(any(str(path).endswith(relative) for path in synced_paths))
        self.assertTrue(any(path.name.startswith(".durable.stage-") for path in synced_paths))

    def test_verify_rejects_mutation_and_checks_private_modes(self):
        output, summary = self.build()
        verified = ap.verify_package(output, self.assignment, self.pin, self.fixture.input, self.fixture.seed_manifest, self.fixture.seed_companies)
        self.assertEqual(verified["package_sha256"], summary["package_sha256"])
        target = output / "drafts" / "public-leads.jsonl"
        target.write_bytes(target.read_bytes() + b"{}\n")
        with self.assertRaisesRegex(ap.AuthorityPackageError, "authority:output-digest"):
            ap.verify_package(output, self.assignment, self.pin, self.fixture.input, self.fixture.seed_manifest, self.fixture.seed_companies)


if __name__ == "__main__":
    unittest.main()
