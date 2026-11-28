import hashlib
import json
import multiprocessing
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

from scripts.operator_benefits.source_review_aggregate import (
    AggregateError,
    MAX_TOTAL,
    Pins,
    _canonical_decision,
    _verify_canonical_registry_parity,
    aggregate_source_reviews,
    analyze_consistency,
    evaluate_registry_rows,
    publish_immutable_package,
)
from scripts.operator_benefits.schema import canonical_json_bytes, expected_source_binding_id
from scripts.operator_benefits.source_review import seal_review


def canon(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":")).encode() + b"\n"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def authority_binding_id(company_id, url):
    material = b"operator-benefit-source-binding-v1\0" + company_id.encode() + b"\0" + url.encode()
    return "binding-" + digest(material)


def publish_worker(output, start, boundary, queue):
    start.wait()
    try:
        publish_immutable_package(Path(output), {"report.json": b"{}\n"}, publish_barrier=boundary)
    except AggregateError as exc:
        queue.put(exc.code)
    else:
        queue.put("success")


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

    def test_discovery_only_public_access_is_nonpublishable_not_policy_violation(self):
        row = {"binding_id": "B", "decision": "registry_row", "http_reachability": "reachable_2xx", "source_kind": "third_party_public", "entity_scope": "third_party", "rights_status": "discovery_only", "reason_codes": ["public_source_classified_conservatively"]}
        result = analyze_consistency([("00", [row], [])])
        self.assertNotIn("important_public_access_only_rights", [x["code"] for x in result["findings"]])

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

    def _task3_row(self, number, *, discovery=False):
        company = f"COMPANY-{number:04d}"
        url = f"https://source{number:04d}.example.test/benefits"
        row = {
            "source_binding_id": expected_source_binding_id(company, url),
            "company_id": company,
            "url": url,
            "source_kind": "third_party_public" if discovery else "company_owned",
            "ownership_scope": "third_party" if discovery else "exact_entity",
            "rights_status": "discovery_only" if discovery else "paraphrase_allowed",
            "checked_at": "2026-11-28T00:00:00Z",
        }
        row["record_digest"] = digest(canonical_json_bytes(row))
        return row

    def _complete_authority(self, binding_id, row):
        discovery = row["source_kind"] == "third_party_public"
        return {
            "binding_id": binding_id,
            "company_id": row["company_id"],
            "source_url": row["url"],
            "review_status": "complete_independent_authority",
            "flags": [],
            "blocked_occurrence_count": 0,
            "duplicate_occurrence_count": 0,
            "body_integrity_review": "retained_span_exact_match",
            "check_time_review": "substantive_reachable_2xx",
            "entity_review": "third_party" if discovery else "exact_entity",
            "rights_review": "public_access_only" if row["rights_status"] == "discovery_only" else ("explicit_permissive_reuse" if discovery else "official_factual_paraphrase_policy"),
            "source_kind_review": "third_party_page" if discovery else "company_owned_page",
        }

    def _write_private(self, path, data):
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        path.write_bytes(data)
        path.chmod(0o600)

    def _build_full_fixture(self, *, complete_first=False):
        authority = self.root / "authority"
        source_root = authority / "source-review"
        authority.mkdir(mode=0o700)
        source_root.mkdir(mode=0o700)
        review_root = self.root / "reviews"
        review_root.mkdir(mode=0o700)
        assignment_sha = "a" * 64
        authority_manifest = canon({"assignment_sha256": assignment_sha})
        self._write_private(authority / "manifest.json", authority_manifest)
        ordered_ids = []
        reviewer_roots = []
        reviewer_pins = []
        shard_descriptors = []
        global_number = 0
        for shard_number in range(10):
            shard_id = f"{shard_number:02d}"
            count = 121 if shard_number % 2 == 0 else 120
            authority_rows = []
            decisions = []
            registry = []
            for _ in range(count):
                number = global_number
                global_number += 1
                task3 = self._task3_row(number, discovery=41 <= number < 92)
                binding_id = authority_binding_id(task3["company_id"], task3["url"])
                binding_sha = digest((task3["company_id"] + "\0" + task3["url"]).encode())
                authority_row = {
                    "schema_version": "operator-benefit-source-review-assignment-v1",
                    "binding_id": binding_id,
                    "binding_sha256": binding_sha,
                    "blocked_occurrence_count": 0,
                    "body_integrity_review": "pending",
                    "check_time_review": "pending",
                    "company_id": task3["company_id"],
                    "duplicate_occurrence_count": 0,
                    "entity_review": "pending",
                    "flag_occurrence_counts": {},
                    "flags": [],
                    "private_origins": [],
                    "projected_url": None,
                    "review_status": "pending",
                    "rights_review": "pending",
                    "source_kind_review": "pending",
                    "source_url": task3["url"],
                    "source_url_sha256": digest(task3["url"].encode()),
                }
                if complete_first and number == 0:
                    authority_row.update({
                        "body_integrity_review": "retained_span_exact_match",
                        "check_time_review": "substantive_reachable_2xx",
                        "entity_review": "exact_entity",
                        "review_status": "complete_independent_authority",
                        "rights_review": "official_factual_paraphrase_policy",
                        "source_kind_review": "company_owned_page",
                    })
                authority_rows.append(authority_row)
                accepted = number < 294
                decisions.append({
                    "binding_id": binding_id,
                    "input_binding_sha256": binding_sha,
                    "decision": "registry_row" if accepted else "reject",
                    "checked_at": "2026-11-28T00:00:00Z",
                    "observed_final_url_sha256": "b" * 64,
                    "observed_content_sha256": "c" * 64,
                    "reason_codes": ["synthetic_fixture"],
                    "reviewer": f"independent-shard-{shard_id}",
                    "source_kind": "company_owned" if accepted else None,
                    "entity_scope": "exact_entity" if accepted else "unresolved",
                    "rights_status": "paraphrase_allowed" if accepted else None,
                    "schema_version": "synthetic-production-shaped-v1",
                })
                if number < 92:
                    registry.append(task3)
                elif number < 294:
                    registry.append({"binding_id": binding_id, "schema_version": "reviewer-invented-registry-v1"})
                ordered_ids.append(binding_id)
            authority_bytes = b"".join(canon(row) for row in authority_rows)
            authority_name = f"shard-{shard_id}.jsonl"
            self._write_private(source_root / authority_name, authority_bytes)
            shard_descriptors.append({"count": count, "path": f"source-review/{authority_name}"})

            package = review_root / f"shard-{shard_id}"
            package.mkdir(mode=0o700)
            decisions_bytes = b"".join(canon(row) for row in decisions)
            registry_bytes = b"".join(canon(row) for row in registry)
            manifest = {
                "reviewer": f"independent-shard-{shard_id}",
                "input_shard_sha256": digest(authority_bytes),
                "files": {
                    "decisions.jsonl": {"sha256": digest(decisions_bytes)},
                    "registry.jsonl": {"sha256": digest(registry_bytes)},
                },
            }
            manifest_bytes = canon(manifest)
            package_files = {
                "manifest.json": manifest_bytes,
                "decisions.jsonl": decisions_bytes,
                "registry.jsonl": registry_bytes,
            }
            for name, data in package_files.items():
                self._write_private(package / name, data)
            sums = b"".join(
                f"{digest(package_files[name])}  {name}\n".encode()
                for name in sorted(package_files)
            )
            self._write_private(package / "SHA256SUMS", sums)
            reviewer_roots.append(package)
            reviewer_pins.append(digest(manifest_bytes))
        source_manifest = {
            "binding_count": 1205,
            "shard_count": 10,
            "ordered_binding_ids_sha256": digest("\n".join(ordered_ids).encode() + b"\n"),
            "shards": shard_descriptors,
        }
        self._write_private(source_root / "manifest.json", canon(source_manifest))
        declared = []
        for path in sorted((item for item in authority.rglob("*") if item.is_file()), key=lambda item: item.relative_to(authority).as_posix()):
            data = path.read_bytes()
            declared.append({"byte_count": len(data), "path": path.relative_to(authority).as_posix(), "sha256": digest(data)})
        inventory_bytes = canon({"schema_version": "operator-benefit-authority-inventory-v1", "file_count": len(declared), "files": declared})
        self._write_private(authority / "inventory.json", inventory_bytes)
        sums = [(item["path"], item["sha256"]) for item in declared]
        sums.append(("inventory.json", digest(inventory_bytes)))
        self._write_private(authority / "SHA256SUMS", b"".join(
            f"{sha}  {path}\n".encode() for path, sha in sorted(sums)
        ))
        return authority, reviewer_roots, Pins(digest(authority_manifest), assignment_sha, tuple(reviewer_pins))

    def _reseal_reviewer(self, reviewers, pins, index, decisions, registry):
        package = reviewers[index]
        decisions_bytes = b"".join(canon(row) for row in decisions)
        registry_bytes = b"".join(canon(row) for row in registry)
        manifest = json.loads((package / "manifest.json").read_text())
        manifest["files"]["decisions.jsonl"]["sha256"] = digest(decisions_bytes)
        manifest["files"]["registry.jsonl"]["sha256"] = digest(registry_bytes)
        manifest_bytes = canon(manifest)
        files = {"decisions.jsonl": decisions_bytes, "registry.jsonl": registry_bytes, "manifest.json": manifest_bytes}
        for name, data in files.items(): self._write_private(package / name, data)
        self._write_private(package / "SHA256SUMS", b"".join(
            f"{digest(files[name])}  {name}\n".encode() for name in sorted(files)
        ))
        reviewer_pins = list(pins.reviewer_manifest_sha256s)
        reviewer_pins[index] = digest(manifest_bytes)
        return Pins(pins.authority_manifest_sha256, pins.assignment_sha256, tuple(reviewer_pins))

    def _refresh_authority_inventory(self, authority):
        declared = []
        for path in sorted(
            (item for item in authority.rglob("*") if item.is_file() and item.name not in {"inventory.json", "SHA256SUMS"}),
            key=lambda item: item.relative_to(authority).as_posix(),
        ):
            data = path.read_bytes()
            declared.append({"byte_count": len(data), "path": path.relative_to(authority).as_posix(), "sha256": digest(data)})
        inventory_bytes = canon({"schema_version": "operator-benefit-authority-inventory-v1", "file_count": len(declared), "files": declared})
        self._write_private(authority / "inventory.json", inventory_bytes)
        sums = [(item["path"], item["sha256"]) for item in declared]
        sums.append(("inventory.json", digest(inventory_bytes)))
        self._write_private(authority / "SHA256SUMS", b"".join(
            f"{sha}  {path}\n".encode() for path, sha in sorted(sums)
        ))

    def _build_sealed_v2_fixture(self):
        authority, _, pins = self._build_full_fixture(complete_first=True)
        reviewer_roots = []
        reviewer_pins = []
        for shard_number in range(10):
            shard_id = f"{shard_number:02d}"
            reviewer = f"independent-shard-{shard_id}"
            shard = authority / "source-review" / f"shard-{shard_id}.jsonl"
            authority_rows = [json.loads(item) for item in shard.read_text().splitlines()]
            decisions = []
            for row_index, base in enumerate(authority_rows):
                accepted = shard_number == 0 and row_index == 0
                decisions.append({
                    "schema_version": "operator-benefit-source-review-decision-v2",
                    "binding_id": base["binding_id"],
                    "input_binding_sha256": base["binding_sha256"],
                    "decision": "registry_row" if accepted else "reject",
                    "http_reachability": "reachable_2xx" if accepted else "not_checked",
                    "retained_span_entailment": "exact_match" if accepted else "not_checked",
                    "entity_evidence_result": "exact_entity" if accepted else "unresolved",
                    "rights_basis": "official_factual_paraphrase_policy" if accepted else "unavailable",
                    "source_kind_basis": "company_owned_page" if accepted else "unresolved",
                    "source_kind": "company_owned" if accepted else None,
                    "entity_scope": "exact_entity" if accepted else None,
                    "rights_status": "paraphrase_allowed" if accepted else None,
                    "checked_at": "2026-11-28T00:00:00Z",
                    "observed_final_url_sha256": "b" * 64 if accepted else None,
                    "observed_content_sha256": "c" * 64 if accepted else None,
                    "reason_codes": ["official_exact_factual_paraphrase" if accepted else "review_not_checked"],
                    "reviewer": reviewer,
                })
            decision_path = self.root / f"decisions-v2-{shard_id}.jsonl"
            self._write_private(decision_path, b"".join(canon(row) for row in decisions))
            package = self.root / f"sealed-v2-{shard_id}"
            result = seal_review(shard, digest(shard.read_bytes()), pins.authority_manifest_sha256, reviewer, decision_path, package)
            reviewer_roots.append(package)
            reviewer_pins.append(result["manifest_sha256"])
        return authority, reviewer_roots, Pins(
            pins.authority_manifest_sha256, pins.assignment_sha256, tuple(reviewer_pins)
        )

    def test_authority_exact_tree_rejects_undeclared_file_empty_dir_link_and_special(self):
        authority, reviewers, pins = self._build_full_fixture()
        mutations = ("file", "empty_dir", "link", "fifo")
        for mutation in mutations:
            with self.subTest(mutation=mutation):
                extra = authority / f"extra-{mutation}"
                if mutation == "file":
                    self._write_private(extra, b"x")
                elif mutation == "empty_dir":
                    extra.mkdir(mode=0o700)
                elif mutation == "link":
                    extra.symlink_to(authority / "manifest.json")
                else:
                    os.mkfifo(extra, 0o600)
                with self.assertRaises(AggregateError) as caught:
                    aggregate_source_reviews(authority, reviewers, self.root / f"out-{mutation}", pins)
                self.assertEqual(caught.exception.code, "authority-inventory")
                if mutation == "link": extra.unlink()
                elif mutation == "empty_dir": extra.rmdir()
                else: extra.unlink()

    def test_canonical_decision_maps_only_frozen_enums_and_never_echoes_review_prose(self):
        base = {
            "binding_id": "BINDING-0001", "input_binding_sha256": "a" * 64,
            "decision": "registry_row", "http_reachability": "reachable_2xx",
            "checked_at": "2026-11-28T00:00:00Z", "observed_final_url_sha256": "b" * 64,
            "observed_content_sha256": "c" * 64, "source_kind": "company_owned",
            "entity_scope": "exact_entity", "rights_status": "paraphrase_allowed",
            "retained_span_entailment": "entailed", "entity_evidence_result": "exact_entity",
            "rights_basis": "explicit_paraphrase_permission", "source_kind_basis": "company_published",
            "reason_codes": ["exact_company_published_source"],
        }
        good = _canonical_decision("00", "independent-shard-00", base)
        self.assertEqual(good["review_status"], "mechanically_reviewable")
        for sentinel in (
            "UNKNOWN_ENUM_SENTINEL", "Q" * 513, "/home/private/sentinel",
            "token=credential-sentinel", '"verbatim retained quote sentinel"',
        ):
            hostile = dict(base, rights_basis=sentinel, reason_codes=[sentinel])
            row = _canonical_decision("00", "independent-shard-00", hostile)
            encoded = canon(row)
            self.assertNotIn(sentinel.encode(), encoded)
            self.assertEqual(row["review_status"], "rework")
            self.assertIn("invalid_rights_basis", row["rework_reasons"])
            self.assertIn("invalid_reason_code", row["rework_reasons"])

    def test_production_entry_sanitizes_unknown_decision_basis_without_echo(self):
        authority, reviewers, pins = self._build_full_fixture()
        decisions = [json.loads(line) for line in (reviewers[0] / "decisions.jsonl").read_text().splitlines()]
        registry = [json.loads(line) for line in (reviewers[0] / "registry.jsonl").read_text().splitlines()]
        sentinel = "token=PRIVATE_DECISION_SENTINEL"
        decisions[0].update({
            "retained_span_entailment": "entailed", "entity_evidence_result": "exact_entity",
            "rights_basis": sentinel, "source_kind_basis": "company_published", "reason_codes": [sentinel],
        })
        pins = self._reseal_reviewer(reviewers, pins, 0, decisions, registry)
        output = self.root / "sanitized-production"
        aggregate_source_reviews(authority, reviewers, output, pins)
        all_bytes = b"".join(path.read_bytes() for path in output.rglob("*") if path.is_file())
        self.assertNotIn(sentinel.encode(), all_bytes)
        first = json.loads((output / "canonical-decisions.jsonl").read_text().splitlines()[0])
        self.assertIn("invalid_rights_basis", first["rework_reasons"])
        self.assertIn("invalid_reason_code", first["rework_reasons"])

    def test_canonical_registry_row_set_must_equal_authoritative_candidate_set(self):
        rows = [
            {"binding_id": "A", "registry_row": True, "review_status": "mechanically_reviewable"},
            {"binding_id": "B", "registry_row": False, "review_status": "rework"},
        ]
        _verify_canonical_registry_parity(rows, {"A"})
        for candidates in ({"B"}, set(), {"A", "B"}):
            with self.subTest(candidates=candidates), self.assertRaises(AggregateError):
                _verify_canonical_registry_parity(rows, candidates)

    def test_production_entry_publishable_registry_parity_is_all_true(self):
        authority, reviewers, pins = self._build_full_fixture()
        number = 0
        for shard_index, package in enumerate(reviewers):
            original = [json.loads(line) for line in (package / "decisions.jsonl").read_text().splitlines()]
            decisions, registry = [], []
            for item in original:
                row = self._task3_row(number)
                binding_sha = item["input_binding_sha256"]
                decisions.append({
                    "binding_id": item["binding_id"], "input_binding_sha256": binding_sha,
                    "decision": "registry_row", "http_reachability": "reachable_2xx",
                    "checked_at": "2026-11-28T00:00:00Z", "observed_final_url_sha256": "b" * 64,
                    "observed_content_sha256": "c" * 64, "source_kind": "company_owned",
                    "entity_scope": "exact_entity", "rights_status": "paraphrase_allowed",
                    "retained_span_entailment": "entailed", "entity_evidence_result": "exact_entity",
                    "rights_basis": "explicit_paraphrase_permission", "source_kind_basis": "company_published",
                    "reason_codes": ["exact_company_published_source"],
                })
                registry.append(row)
                number += 1
            pins = self._reseal_reviewer(reviewers, pins, shard_index, decisions, registry)
        output = self.root / "publishable-production"
        result = aggregate_source_reviews(authority, reviewers, output, pins)
        self.assertEqual(result["status"], "rework_required")
        canonical = [json.loads(line) for line in (output / "canonical-decisions.jsonl").read_text().splitlines()]
        self.assertEqual({row["protocol_path"] for row in canonical}, {"legacy_v1"})
        self.assertTrue(all("legacy_review_requires_v2_rework" in row["rework_reasons"] for row in canonical))
        self.assertEqual((output / "candidate-registry.jsonl").read_bytes(), b"")

    def test_registry_evaluation_invokes_task3_schema_formula_linkage_and_parity(self):
        authority = {}
        decisions = []
        registry = []
        for number in range(294):
            binding_id = f"BINDING-{number:04d}"
            row = self._task3_row(number, discovery=41 <= number < 92)
            if number == 0:
                row["source_kind"] = "third_party_public"
                row["ownership_scope"] = "third_party"
                row["record_digest"] = digest(canonical_json_bytes({key: value for key, value in row.items() if key != "record_digest"}))
            authority[binding_id] = self._complete_authority(binding_id, row)
            decisions.append({"binding_id": binding_id, "decision": "registry_row"})
            if number < 92:
                registry.append(row)
            else:
                registry.append({
                    "binding_id": binding_id,
                    "schema_version": "reviewer-invented-registry-v1",
                })

        result = evaluate_registry_rows(decisions, registry, authority)
        self.assertEqual(result["mechanically_valid_count"], 92)
        self.assertEqual(result["candidate_eligible_count"], 41)
        self.assertEqual(result["discovery_only_count"], 51)
        self.assertEqual(result["invalid_count"], 202)
        self.assertTrue(result["exact_parity"])
        self.assertEqual(result["reason_counts"], {
            "registry_task3_source_schema": 202,
        })
        self.assertEqual(len(result["reasons_by_binding"]), 202)

    def test_registry_formula_failure_is_exact_binding_rework(self):
        row = self._task3_row(1)
        binding_id = "BINDING-0001"
        authority = {binding_id: {
            "binding_id": binding_id, "company_id": row["company_id"], "source_url": row["url"],
            "review_status": "pending_independent_authority", "flags": ["binding_source_missing_or_null"],
            "blocked_occurrence_count": 0, "body_integrity_review": "pending", "check_time_review": "pending",
            "entity_review": "pending", "rights_review": "pending", "source_kind_review": "pending",
        }}
        result = evaluate_registry_rows([{"binding_id": binding_id, "decision": "registry_row"}], [row], authority)
        self.assertEqual(result["candidate_eligible_count"], 0)
        self.assertEqual(result["invalid_count"], 1)
        self.assertEqual(result["reasons_by_binding"][binding_id], ["registry_authority_input_incomplete"])

    def test_registry_formula_failure_remains_exact_binding_rework(self):
        row = self._task3_row(1)
        binding_id = "BINDING-0001"
        authority = {binding_id: self._complete_authority(binding_id, row)}
        row["source_binding_id"] = "SRC-" + "0" * 32
        row["record_digest"] = digest(canonical_json_bytes({key: value for key, value in row.items() if key != "record_digest"}))
        result = evaluate_registry_rows([{"binding_id": binding_id, "decision": "registry_row"}], [row], authority)
        self.assertEqual(result["reasons_by_binding"][binding_id], ["registry_source_binding_id_formula"])
        self.assertEqual(result["invalid_count"], 1)

    def test_registry_set_mismatch_is_assigned_to_exact_binding(self):
        row = self._task3_row(1)
        second = self._task3_row(2)
        authority = {
            "BINDING-0001": self._complete_authority("BINDING-0001", row),
            "BINDING-0002": self._complete_authority("BINDING-0002", second),
        }
        result = evaluate_registry_rows([{"binding_id": "BINDING-0002", "decision": "registry_row"}], [row], authority)
        self.assertEqual(result["reasons_by_binding"]["BINDING-0001"], ["registry_row_without_accepted_decision"])
        self.assertEqual(result["reasons_by_binding"]["BINDING-0002"], ["accepted_decision_missing_registry_row"])
        self.assertFalse(result["exact_parity"])

    def test_privacy_scan_covers_canonical_decision_basis_fields(self):
        from scripts.operator_benefits.source_review_aggregate import assert_emitted_privacy
        with self.assertRaises(AggregateError) as caught:
            assert_emitted_privacy({"rights_basis": "https://private.example.test/evidence"}, allow_registry_urls=False)
        self.assertEqual(caught.exception.code, "privacy")

    def test_publish_success_reads_back_exact_bytes_modes_and_checksums(self):
        out = self.root / "revision-v3"
        files = {"nested/report.json": b"{}\n", "empty.jsonl": b""}
        publish_immutable_package(out, files)
        self.assertEqual((out / "nested/report.json").read_bytes(), b"{}\n")
        self.assertEqual((out / "empty.jsonl").read_bytes(), b"")
        self.assertEqual(os.stat(out).st_mode & 0o777, 0o700)
        self.assertEqual(os.stat(out / "nested").st_mode & 0o777, 0o700)
        self.assertEqual(os.stat(out / "nested/report.json").st_mode & 0o777, 0o600)

    def test_publication_failures_after_rename_durably_restore_absence(self):
        for injection in ("after_rename", "parent_fsync", "readback"):
            out = self.root / f"out-{injection}"
            with self.subTest(injection=injection), self.assertRaises(AggregateError):
                publish_immutable_package(out, {"report.json": b"{}\n"}, inject_failure=injection)
            self.assertFalse(out.exists())
            self.assertFalse(any(self.root.glob(f".{out.name}.stage-*")))

    def test_publication_rollback_failure_is_indeterminate_and_preserves_residue(self):
        out = self.root / "out-indeterminate"
        with self.assertRaises(AggregateError) as caught:
            publish_immutable_package(out, {"report.json": b"{}\n"}, inject_failure="rollback_parent_fsync")
        self.assertEqual(caught.exception.code, "indeterminate")
        self.assertTrue(any(self.root.glob(".out-indeterminate.rollback-*")))

    def test_package_total_bound_is_cumulative(self):
        from scripts.operator_benefits.source_review_aggregate import InputBudget
        budget = InputBudget(MAX_TOTAL)
        budget.consume(MAX_TOTAL)
        with self.assertRaises(AggregateError) as caught:
            budget.consume(1)
        self.assertEqual(caught.exception.code, "total-bounds")

    def test_streaming_inventory_stops_at_entry_limit(self):
        from scripts.operator_benefits.source_review_aggregate import inventory_directory
        directory = self.root / "many"
        directory.mkdir(mode=0o700)
        for number in range(4):
            (directory / str(number)).write_bytes(b"x")
            (directory / str(number)).chmod(0o600)
        with self.assertRaises(AggregateError) as caught:
            inventory_directory(directory, max_entries=3)
        self.assertEqual(caught.exception.code, "entry-bounds")

    def test_full_production_entry_counts_fixed_pins_and_failure_nonleakage(self):
        authority, reviewers, pins = self._build_full_fixture()
        output = self.root / "aggregate"
        result = aggregate_source_reviews(authority, reviewers, output, pins)
        self.assertEqual(result["mechanically_valid_registry_row_count"], 0)
        self.assertEqual(result["candidate_eligible_registry_row_count"], 0)
        self.assertEqual(result["discovery_only_registry_row_count"], 0)
        self.assertEqual(result["invalid_registry_row_count"], 294)
        self.assertEqual(result["accepted_registry_row_count"], 0)
        self.assertEqual((output / "candidate-registry.jsonl").read_bytes(), b"")

        failed_output = self.root / "aggregate-failed"
        with self.assertRaises(AggregateError):
            aggregate_source_reviews(authority, reviewers, failed_output, pins, inject_failure="after_rename")
        self.assertFalse(failed_output.exists())
        self.assertFalse(any(self.root.glob(".aggregate-failed.stage-*")))

        package = reviewers[0]
        decisions = [json.loads(line) for line in (package / "decisions.jsonl").read_text().splitlines()]
        decisions[0]["reason_codes"] = ["self_consistent_rewrite"]
        decisions_bytes = b"".join(canon(row) for row in decisions)
        self._write_private(package / "decisions.jsonl", decisions_bytes)
        manifest = json.loads((package / "manifest.json").read_text())
        manifest["files"]["decisions.jsonl"]["sha256"] = digest(decisions_bytes)
        manifest_bytes = canon(manifest)
        self._write_private(package / "manifest.json", manifest_bytes)
        package_files = {name: (package / name).read_bytes() for name in ("manifest.json", "decisions.jsonl", "registry.jsonl")}
        self._write_private(package / "SHA256SUMS", b"".join(
            f"{digest(package_files[name])}  {name}\n".encode() for name in sorted(package_files)
        ))
        rewritten_output = self.root / "aggregate-rewritten"
        with self.assertRaises(AggregateError) as caught:
            aggregate_source_reviews(authority, reviewers, rewritten_output, pins)
        self.assertEqual(caught.exception.code, "reviewer-manifest-pin")
        self.assertFalse(rewritten_output.exists())

    def test_sealed_v2_protocol_packages_aggregate_without_adapter(self):
        authority, reviewer_roots, pins = self._build_sealed_v2_fixture()
        aggregate = self.root / "v2-aggregate"
        result = aggregate_source_reviews(authority, reviewer_roots, aggregate, pins)
        self.assertEqual(result["status"], "publishable")
        self.assertEqual(result["binding_count"], 1205)
        self.assertEqual(result["accepted_registry_row_count"], 1)
        canonical = [json.loads(line) for line in (aggregate / "canonical-decisions.jsonl").read_text().splitlines()]
        self.assertEqual({row["protocol_path"] for row in canonical}, {"canonical_v2"})

    def test_production_entry_rejects_self_consistent_v2_pending_authority_rewrite(self):
        authority, reviewers, pins = self._build_sealed_v2_fixture()
        shard = authority / "source-review" / "shard-00.jsonl"
        authority_rows = [json.loads(line) for line in shard.read_text().splitlines()]
        authority_rows[0].update({
            "body_integrity_review": "pending",
            "check_time_review": "pending",
            "entity_review": "pending",
            "review_status": "pending_independent_authority",
            "rights_review": "pending",
            "source_kind_review": "pending",
        })
        self._write_private(shard, b"".join(canon(row) for row in authority_rows))
        self._refresh_authority_inventory(authority)
        package = reviewers[0]
        decisions = [json.loads(line) for line in (package / "decisions.jsonl").read_text().splitlines()]
        registry = [json.loads(line) for line in (package / "registry.jsonl").read_text().splitlines()]
        manifest = json.loads((package / "manifest.json").read_text())
        manifest["input_shard_sha256"] = digest(shard.read_bytes())
        self._write_private(package / "manifest.json", canon(manifest))
        pins = self._reseal_reviewer(reviewers, pins, 0, decisions, registry)
        with self.assertRaises(AggregateError) as caught:
            aggregate_source_reviews(authority, reviewers, self.root / "pending-authority-rewrite", pins)
        self.assertEqual(caught.exception.code, "canonical-v2-authority-decision-exceeds-input")

    def test_production_entry_rejects_v2_reviewer_identity_probe(self):
        authority, reviewers, pins = self._build_sealed_v2_fixture()
        decisions = [json.loads(line) for line in (reviewers[0] / "decisions.jsonl").read_text().splitlines()]
        registry = [json.loads(line) for line in (reviewers[0] / "registry.jsonl").read_text().splitlines()]
        decisions[0]["reviewer"] = "independent-shard-01"
        pins = self._reseal_reviewer(reviewers, pins, 0, decisions, registry)
        with self.assertRaises(AggregateError) as caught:
            aggregate_source_reviews(authority, reviewers, self.root / "reviewer-probe", pins)
        self.assertEqual(caught.exception.code, "canonical-v2-reviewer")

    def test_production_entry_rejects_v2_self_consistent_policy_and_registry_rewrite(self):
        authority, reviewers, pins = self._build_sealed_v2_fixture()
        decisions = [json.loads(line) for line in (reviewers[0] / "decisions.jsonl").read_text().splitlines()]
        registry = [json.loads(line) for line in (reviewers[0] / "registry.jsonl").read_text().splitlines()]
        decisions[0].update({
            "entity_evidence_result": "third_party",
            "rights_basis": "public_access_only",
            "source_kind_basis": "third_party_page",
            "source_kind": "third_party_public",
            "entity_scope": "third_party",
            "rights_status": "paraphrase_allowed",
            "reason_codes": ["third_party_explicit_permissive_reuse"],
        })
        registry[0].update({
            "source_kind": "third_party_public",
            "ownership_scope": "third_party",
            "rights_status": "paraphrase_allowed",
        })
        registry[0]["record_digest"] = digest(canonical_json_bytes({
            key: value for key, value in registry[0].items() if key != "record_digest"
        }))
        pins = self._reseal_reviewer(reviewers, pins, 0, decisions, registry)
        with self.assertRaises(AggregateError) as caught:
            aggregate_source_reviews(authority, reviewers, self.root / "policy-rewrite", pins)
        self.assertEqual(caught.exception.code, "canonical-v2-policy-mismatch")

    def test_production_entry_rejects_self_consistently_rehashed_v2_authority_schema(self):
        authority, reviewers, pins = self._build_sealed_v2_fixture()
        shard = authority / "source-review" / "shard-00.jsonl"
        rows = [json.loads(line) for line in shard.read_text().splitlines()]
        rows[0]["schema_version"] = "attacker-authority-v2"
        self._write_private(shard, b"".join(canon(row) for row in rows))
        self._refresh_authority_inventory(authority)

        package = reviewers[0]
        manifest = json.loads((package / "manifest.json").read_text())
        manifest["input_shard_sha256"] = digest(shard.read_bytes())
        manifest_bytes = canon(manifest)
        self._write_private(package / "manifest.json", manifest_bytes)
        package_files = {name: (package / name).read_bytes() for name in ("manifest.json", "decisions.jsonl", "registry.jsonl")}
        self._write_private(package / "SHA256SUMS", b"".join(
            f"{digest(package_files[name])}  {name}\n".encode() for name in sorted(package_files)
        ))
        reviewer_pins = list(pins.reviewer_manifest_sha256s)
        reviewer_pins[0] = digest(manifest_bytes)
        pins = Pins(pins.authority_manifest_sha256, pins.assignment_sha256, tuple(reviewer_pins))

        with self.assertRaises(AggregateError) as caught:
            aggregate_source_reviews(authority, reviewers, self.root / "authority-rewrite", pins)
        self.assertEqual(caught.exception.code, "canonical-v2-authority-schema")

    def test_aggregator_rejects_self_consistent_legacy_uppercase_authority_binding(self):
        authority, reviewers, pins = self._build_full_fixture()
        shard = authority / "source-review" / "shard-00.jsonl"
        rows = [json.loads(line) for line in shard.read_text().splitlines()]
        rows[0]["binding_id"] = "BINDING-0001"
        self._write_private(shard, b"".join(canon(row) for row in rows))

        ordered_ids = []
        for shard_id in range(10):
            shard_rows = (authority / "source-review" / f"shard-{shard_id:02d}.jsonl").read_text().splitlines()
            ordered_ids.extend(json.loads(line)["binding_id"] for line in shard_rows)
        manifest_path = authority / "source-review" / "manifest.json"
        manifest = json.loads(manifest_path.read_text())
        manifest["ordered_binding_ids_sha256"] = digest("\n".join(ordered_ids).encode() + b"\n")
        self._write_private(manifest_path, canon(manifest))
        self._refresh_authority_inventory(authority)

        with self.assertRaises(AggregateError) as caught:
            aggregate_source_reviews(authority, reviewers, self.root / "uppercase-authority", pins)
        self.assertEqual(caught.exception.code, "authority-binding-id")

    def test_concurrent_publication_has_one_winner_and_no_stage_residue(self):
        output = self.root / "concurrent"
        context = multiprocessing.get_context("fork")
        start = context.Event()
        boundary = context.Barrier(2)
        queue = context.Queue()
        workers = [context.Process(target=publish_worker, args=(str(output), start, boundary, queue)) for _ in range(2)]
        for worker in workers:
            worker.start()
        start.set()
        results = sorted(queue.get(timeout=10) for _ in workers)
        for worker in workers:
            worker.join(timeout=10)
            self.assertEqual(worker.exitcode, 0)
        self.assertEqual(results, ["output-exists", "success"])
        self.assertFalse(any(self.root.glob(".concurrent.stage-*")))

    def test_cleanup_refuses_foreign_stage_replacement_and_preserves_it(self):
        output = self.root / "foreign-stage"
        with self.assertRaises(AggregateError) as caught:
            publish_immutable_package(output, {"report.json": b"{}\n"}, inject_failure="foreign_stage_replacement")
        self.assertEqual(caught.exception.code, "indeterminate")
        residue = list(self.root.glob(".foreign-stage.stage-*"))
        self.assertEqual(len(residue), 1)
        self.assertEqual((residue[0] / "foreign").read_bytes(), b"foreign")

    def test_base_exception_after_rename_rolls_back_then_reraises(self):
        output = self.root / "interrupt"
        with self.assertRaises(KeyboardInterrupt):
            publish_immutable_package(output, {"report.json": b"{}\n"}, inject_failure="keyboard_after_rename")
        self.assertFalse(output.exists())
        self.assertFalse(any(self.root.glob(".interrupt.stage-*")))


if __name__ == "__main__":
    unittest.main()
