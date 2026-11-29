import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

from scripts.operator_benefits.schema import canonical_json_bytes, expected_source_binding_id
from scripts.operator_benefits.source_review import (
    ENTITY_EVIDENCE,
    ENTAILMENT,
    KIND_BASIS,
    REACHABILITY,
    RIGHTS_BASIS,
    ReviewError,
    derive_policy,
    init_decisions,
    seal_review,
    validate_decisions,
    verify_review_package,
)
from scripts.operator_benefits.source_review_authority import derive_authority_maximum


def sha(data):
    return hashlib.sha256(data).hexdigest()


def line(value):
    return canonical_json_bytes(value) + b"\n"


def authority_binding_id(company_id, url):
    material = b"operator-benefit-source-binding-v1\0" + company_id.encode() + b"\0" + url.encode()
    return "binding-" + sha(material)


class SourceReviewTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.root.chmod(0o700)
        self.authority = self.root / "shard-00.jsonl"
        company_id = "COMPANY-0001"
        source_url = "https://company.example/benefits"
        self.authority_row = {
            "schema_version": "operator-benefit-source-review-assignment-v1",
            "binding_id": authority_binding_id(company_id, source_url),
            "binding_sha256": sha(company_id.encode() + b"\0" + source_url.encode()),
            "blocked_occurrence_count": 0,
            "body_integrity_review": "pending",
            "check_time_review": "pending",
            "company_id": company_id,
            "duplicate_occurrence_count": 0,
            "entity_review": "pending",
            "flag_occurrence_counts": {},
            "flags": [],
            "private_origins": [],
            "projected_url": None,
            "review_status": "pending",
            "rights_review": "pending",
            "source_kind_review": "pending",
            "source_url": source_url,
            "source_url_sha256": sha(source_url.encode()),
        }
        self.authority.write_bytes(line(self.authority_row))
        self.authority.chmod(0o600)
        self.shard_pin = sha(self.authority.read_bytes())
        self.authority_pin = "a" * 64
        self.reviewer = "independent-shard-00"

    def tearDown(self):
        self.temp.cleanup()

    def valid(self, **changes):
        row = {
            "schema_version": "operator-benefit-source-review-decision-v2",
            "binding_id": self.authority_row["binding_id"],
            "input_binding_sha256": self.authority_row["binding_sha256"],
            "decision": "registry_row",
            "http_reachability": "reachable_2xx",
            "retained_span_entailment": "exact_match",
            "entity_evidence_result": "exact_entity",
            "rights_basis": "official_factual_paraphrase_policy",
            "source_kind_basis": "company_owned_page",
            "source_kind": "company_owned",
            "entity_scope": "exact_entity",
            "rights_status": "paraphrase_allowed",
            "checked_at": "2026-11-28T00:00:00Z",
            "observed_final_url_sha256": "b" * 64,
            "observed_content_sha256": "c" * 64,
            "reason_codes": ["official_exact_factual_paraphrase"],
            "reviewer": self.reviewer,
        }
        row.update(changes)
        return row

    def complete_authority(self, **changes):
        row = dict(self.authority_row)
        row.update({
            "body_integrity_review": "retained_span_exact_match",
            "check_time_review": "substantive_reachable_2xx",
            "entity_review": "exact_entity",
            "review_status": "complete_independent_authority",
            "rights_review": "official_factual_paraphrase_policy",
            "source_kind_review": "company_owned_page",
        })
        row.update(changes)
        return row

    def write_decisions(self, rows):
        path = self.root / "decisions.jsonl"
        path.write_bytes(b"".join(line(row) for row in rows))
        path.chmod(0o600)
        return path

    def test_policy_matrix_is_mechanical(self):
        cases = [
            (("company_owned_page", "exact_entity", "official_factual_paraphrase_policy"), ("registry_row", "company_owned", "exact_entity", "paraphrase_allowed")),
            (("public_agency_record", "public_agency_exact_record", "official_factual_paraphrase_policy"), ("registry_row", "public_agency", "public_agency_exact_record", "paraphrase_allowed")),
            (("company_owned_page", "exact_entity", "explicit_quote_permission"), ("registry_row", "company_owned", "exact_entity", "quote_allowed")),
            (("third_party_page", "third_party", "explicit_permissive_reuse"), ("registry_row", "third_party_public", "third_party", "paraphrase_allowed")),
            (("third_party_page", "third_party", "public_access_only"), ("registry_row", "third_party_public", "third_party", "discovery_only")),
        ]
        for (kind, entity, rights), expected in cases:
            with self.subTest(kind=kind, entity=entity, rights=rights):
                got = derive_policy("reachable_2xx", "exact_match", entity, rights, kind)
                self.assertEqual((got.decision, got.source_kind, got.entity_scope, got.rights_status), expected)
        rejects = [
            ("non_2xx", "exact_match", "exact_entity", "official_factual_paraphrase_policy", "company_owned_page"),
            ("reachable_2xx", "no_match", "exact_entity", "official_factual_paraphrase_policy", "company_owned_page"),
            ("reachable_2xx", "exact_match", "group_only", "official_factual_paraphrase_policy", "company_owned_page"),
            ("reachable_2xx", "exact_match", "exact_entity", "explicit_prohibition", "company_owned_page"),
            ("reachable_2xx", "exact_match", "exact_entity", "public_access_only", "company_owned_page"),
            ("reachable_2xx", "exact_match", "unresolved", "unavailable", "unresolved"),
        ]
        for values in rejects:
            with self.subTest(values=values):
                self.assertEqual(derive_policy(*values).decision, "reject")

    def test_complete_policy_cross_product_is_fail_closed(self):
        accepted_official_pairs = {
            ("company_owned_page", "exact_entity"),
            ("public_agency_record", "public_agency_exact_record"),
        }
        for reachability in REACHABILITY:
            for entailment in ENTAILMENT:
                for entity in ENTITY_EVIDENCE:
                    for rights in RIGHTS_BASIS:
                        for kind in KIND_BASIS:
                            result = derive_policy(reachability, entailment, entity, rights, kind)
                            base_safe = reachability == "reachable_2xx" and entailment == "exact_match" and rights not in {"explicit_prohibition", "unavailable"}
                            official = (kind, entity) in accepted_official_pairs and rights != "public_access_only"
                            third_party = kind == "third_party_page" and entity == "third_party"
                            expected_registry = base_safe and (official or third_party)
                            self.assertEqual(result.decision == "registry_row", expected_registry)
                            self.assertEqual(result.rights_status == "quote_allowed", expected_registry and official and rights == "explicit_quote_permission")
                            self.assertFalse(rights == "public_access_only" and result.rights_status in {"paraphrase_allowed", "quote_allowed"})

    def test_authority_maximum_rejects_three_production_drift_classes(self):
        cases = (
            {
                "flags": ["entity_binding_non_proven", "entity_binding_unresolved", "binding_source_missing_or_null"],
                "flag_occurrence_counts": {"entity_binding_non_proven": 1, "entity_binding_unresolved": 1, "binding_source_missing_or_null": 1},
            },
            {
                "flags": ["binding_source_missing_or_null"],
                "flag_occurrence_counts": {"binding_source_missing_or_null": 1},
            },
            {
                "flags": ["entity_binding_conflict"],
                "flag_occurrence_counts": {"entity_binding_conflict": 1},
            },
        )
        for changes in cases:
            authority = self.complete_authority(**changes)
            with self.subTest(flags=changes["flags"]):
                self.assertEqual(derive_authority_maximum(authority).decision, "reject")
                with self.assertRaises(ReviewError) as caught:
                    validate_decisions([authority], [self.valid()], self.reviewer)
                self.assertEqual(caught.exception.code, "authority-decision-exceeds-input")

    def test_pending_authority_cannot_be_upgraded_by_categorical_decision(self):
        self.assertEqual(derive_authority_maximum(self.authority_row).decision, "reject")
        with self.assertRaises(ReviewError) as caught:
            validate_decisions([self.authority_row], [self.valid()], self.reviewer)
        self.assertEqual(caught.exception.code, "authority-decision-exceeds-input")

    def test_complete_authority_is_positive_control_and_decision_must_match_it(self):
        authority = self.complete_authority()
        maximum = derive_authority_maximum(authority)
        self.assertEqual(
            (maximum.decision, maximum.source_kind, maximum.entity_scope, maximum.rights_status),
            ("registry_row", "company_owned", "exact_entity", "paraphrase_allowed"),
        )
        _, registry = validate_decisions([authority], [self.valid()], self.reviewer)
        self.assertEqual(len(registry), 1)
        drifted = self.valid(
            entity_evidence_result="third_party", rights_basis="public_access_only",
            source_kind_basis="third_party_page", source_kind="third_party_public",
            entity_scope="third_party", rights_status="discovery_only",
            reason_codes=["third_party_discovery_only"],
        )
        with self.assertRaises(ReviewError) as caught:
            validate_decisions([authority], [drifted], self.reviewer)
        self.assertEqual(caught.exception.code, "authority-decision-exceeds-input")

    def test_explicit_third_party_public_access_authority_is_discovery_only(self):
        authority = self.complete_authority(
            entity_review="third_party", rights_review="public_access_only",
            source_kind_review="third_party_page",
        )
        decision = self.valid(
            entity_evidence_result="third_party", rights_basis="public_access_only",
            source_kind_basis="third_party_page", source_kind="third_party_public",
            entity_scope="third_party", rights_status="discovery_only",
            reason_codes=["third_party_discovery_only"],
        )
        _, registry = validate_decisions([authority], [decision], self.reviewer)
        self.assertEqual(registry[0]["rights_status"], "discovery_only")

    def test_init_is_private_deterministic_reject_skeleton(self):
        target = self.root / "skeleton.jsonl"
        init_decisions(self.authority, self.shard_pin, self.authority_pin, self.reviewer, target)
        first = target.read_bytes()
        self.assertEqual(os.stat(target).st_mode & 0o777, 0o600)
        row = json.loads(first)
        self.assertEqual(row["decision"], "reject")
        self.assertEqual(row["reviewer"], self.reviewer)
        self.assertNotIn("https://", first.decode())
        self.assertNotIn("company_name", first.decode())
        target.unlink()
        init_decisions(self.authority, self.shard_pin, self.authority_pin, self.reviewer, target)
        self.assertEqual(target.read_bytes(), first)

    def test_strict_schema_rejects_free_text_unknown_and_wrong_decision(self):
        mutations = [
            dict(note="free prose"),
            dict(company_name="Private Company"),
            dict(decision="reject"),
            dict(reason_codes=["not_a_reason"]),
            dict(reviewer="independent-shard-01"),
            dict(checked_at="2026-11-28T00:00:00+00:00"),
        ]
        for mutation in mutations:
            row = self.valid(**mutation)
            with self.subTest(mutation=mutation), self.assertRaises(ReviewError):
                validate_decisions([self.authority_row], [row], self.reviewer)

    def test_exact_union_rejects_missing_extra_duplicate_and_digest_rewrite(self):
        good = self.valid()
        variants = [[], [good, good], [dict(good, binding_id="EXTRA")], [dict(good, input_binding_sha256="d" * 64)]]
        for rows in variants:
            with self.subTest(rows=len(rows)), self.assertRaises(ReviewError):
                validate_decisions([self.authority_row], rows, self.reviewer)

    def test_authority_binding_id_is_exact_lowercase_formula(self):
        from scripts.operator_benefits.source_review import validate_authority_rows

        validate_authority_rows([self.authority_row])
        for invalid in (
            "BINDING-0001",
            "binding-" + "a" * 64,
            "binding-" + "A" * 64,
            self.authority_row["binding_id"] + "0",
        ):
            with self.subTest(binding_id=invalid), self.assertRaises(ReviewError):
                validate_authority_rows([dict(self.authority_row, binding_id=invalid)])

    def test_registry_is_constructed_with_task3_formula_and_digest(self):
        rows, registry = validate_decisions([self.complete_authority()], [self.valid()], self.reviewer)
        self.assertEqual(rows[0]["decision"], "registry_row")
        record = registry[0]
        self.assertEqual(record["source_binding_id"], expected_source_binding_id(self.authority_row["company_id"], self.authority_row["source_url"]))
        self.assertEqual(record["url"], self.authority_row["source_url"])
        unsigned = {key: value for key, value in record.items() if key != "record_digest"}
        self.assertEqual(record["record_digest"], sha(canonical_json_bytes(unsigned)))

    def test_seal_verify_is_private_immutable_and_deterministic(self):
        self.authority_row = self.complete_authority()
        self.authority.write_bytes(line(self.authority_row))
        self.shard_pin = sha(self.authority.read_bytes())
        decisions = self.write_decisions([self.valid()])
        out1 = self.root / "sealed-1"
        result = seal_review(self.authority, self.shard_pin, self.authority_pin, self.reviewer, decisions, out1)
        self.assertEqual(result["status"], "sealed")
        verified = verify_review_package(out1, self.authority, self.shard_pin, self.authority_pin, self.reviewer)
        self.assertEqual(verified["status"], "verified")
        self.assertEqual(os.stat(out1).st_mode & 0o777, 0o700)
        for path in out1.iterdir():
            self.assertEqual(os.stat(path).st_mode & 0o777, 0o600)
        out2 = self.root / "sealed-2"
        seal_review(self.authority, self.shard_pin, self.authority_pin, self.reviewer, decisions, out2)
        for name in ("decisions.jsonl", "registry.jsonl", "manifest.json", "SHA256SUMS"):
            self.assertEqual((out1 / name).read_bytes(), (out2 / name).read_bytes())
        with self.assertRaises(ReviewError):
            seal_review(self.authority, self.shard_pin, self.authority_pin, self.reviewer, decisions, out1)

    def test_policy_v1_package_is_rejected_not_grandfathered(self):
        self.authority_row = self.complete_authority()
        self.authority.write_bytes(line(self.authority_row))
        self.shard_pin = sha(self.authority.read_bytes())
        decisions = self.write_decisions([self.valid()])
        package = self.root / "policy-v1"
        seal_review(self.authority, self.shard_pin, self.authority_pin, self.reviewer, decisions, package)
        manifest = json.loads((package / "manifest.json").read_bytes())
        manifest["policy_version"] = "operator-benefit-source-review-policy-v1"
        (package / "manifest.json").write_bytes(line(manifest))
        names = ("decisions.jsonl", "manifest.json", "registry.jsonl")
        (package / "SHA256SUMS").write_bytes(b"".join(
            f"{sha((package / name).read_bytes())}  {name}\n".encode("ascii") for name in names
        ))
        with self.assertRaises(ReviewError) as caught:
            verify_review_package(package, self.authority, self.shard_pin, self.authority_pin, self.reviewer)
        self.assertEqual(caught.exception.code, "manifest")

    def test_production_cli_init_seal_verify_uses_exact_authority_v5_binding(self):
        self.authority_row = self.complete_authority()
        self.authority.write_bytes(line(self.authority_row))
        self.shard_pin = sha(self.authority.read_bytes())
        script = Path(__file__).parents[1] / "review-operator-benefit-sources.py"
        initialized = self.root / "cli-initialized.jsonl"
        common = [
            "--authority-shard", str(self.authority),
            "--shard-sha256", self.shard_pin,
            "--authority-manifest-sha256", self.authority_pin,
            "--reviewer-id", self.reviewer,
        ]
        init = subprocess.run(["python3", str(script), "init", *common, "--output", str(initialized)], capture_output=True, text=True)
        self.assertEqual(init.returncode, 0, init.stdout + init.stderr)
        initialized.write_bytes(line(self.valid()))
        initialized.chmod(0o600)
        package = self.root / "cli-sealed"
        seal = subprocess.run(["python3", str(script), "seal", *common, "--decisions", str(initialized), "--output", str(package)], capture_output=True, text=True)
        self.assertEqual(seal.returncode, 0, seal.stdout + seal.stderr)
        verify = subprocess.run(["python3", str(script), "verify", "--package", str(package), *common], capture_output=True, text=True)
        self.assertEqual(verify.returncode, 0, verify.stdout + verify.stderr)
        self.assertEqual(json.loads(verify.stdout)["status"], "verified")

    def test_all_ten_production_reviewer_ids_map_only_to_their_shards(self):
        script = Path(__file__).parents[1] / "review-operator-benefit-sources.py"
        for index in range(10):
            shard = self.root / f"shard-{index:02d}.jsonl"
            shard.write_bytes(line(self.authority_row))
            shard.chmod(0o600)
            reviewer = f"independent-shard-{index:02d}"
            output = self.root / f"reviewer-{index:02d}.jsonl"
            result = subprocess.run([
                "python3", str(script), "init", "--authority-shard", str(shard),
                "--shard-sha256", sha(shard.read_bytes()), "--authority-manifest-sha256", self.authority_pin,
                "--reviewer-id", reviewer, "--output", str(output),
            ], capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            self.assertEqual(json.loads(output.read_text())["reviewer"], reviewer)

        rejected = subprocess.run([
            "python3", str(script), "init", "--authority-shard", str(self.root / "shard-00.jsonl"),
            "--shard-sha256", sha((self.root / "shard-00.jsonl").read_bytes()),
            "--authority-manifest-sha256", self.authority_pin,
            "--reviewer-id", "canonical-v2-00", "--output", str(self.root / "forbidden-reviewer.jsonl"),
        ], capture_output=True, text=True)
        self.assertEqual(rejected.returncode, 1)
        self.assertEqual(json.loads(rejected.stdout)["reason"], "reviewer")

    def test_cli_has_no_bytecode_and_fixed_error_protocol(self):
        script = Path(__file__).parents[1] / "review-operator-benefit-sources.py"
        result = subprocess.run(["python3", str(script), "--help"], cwd=self.root, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(any(self.root.rglob("__pycache__")))
        bad = subprocess.run(["python3", str(script), "verify", "--package", str(self.root / "missing")], cwd=self.root, capture_output=True, text=True)
        self.assertEqual(bad.returncode, 1)
        payload = json.loads(bad.stdout)
        self.assertEqual(set(payload), {"reason", "status"})
        self.assertEqual(payload["status"], "error")

    def test_valid_synthetic_sample_is_tracked(self):
        sample = Path(__file__).parents[1] / "fixtures/operator-benefits/source-review-decision-v2.sample.json"
        row = json.loads(sample.read_text())
        self.assertEqual(row["schema_version"], "operator-benefit-source-review-decision-v2")
        self.assertRegex(row["binding_id"], r"^binding-[0-9a-f]{64}$")
        self.assertNotIn("url", row)


if __name__ == "__main__":
    unittest.main()
