import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from scripts.operator_benefits.candidates import CandidateInputs, verify_candidate_output
from scripts.operator_benefits.custody import CustodyPins
from scripts.operator_benefits.import_bundle import IMPORT_INVENTORY, verify_import_output
from scripts.operator_benefits.review import REVIEW_INVENTORY, build_decision_template, verify_review_output
from scripts.operator_benefits.schema import canonical_json_bytes


ROOT = Path(__file__).parents[2]
FIXTURE = ROOT / "scripts" / "fixtures" / "operator-benefits-candidates"
REVIEWED_AT = "2026-11-26T00:00:00Z"


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def jsonl(rows):
    return b"".join(canonical_json_bytes(row) + b"\n" for row in rows)


def snapshot(root):
    return [
        (str(path.relative_to(root)), path.stat(follow_symlinks=False).st_mode,
         path.read_bytes() if path.is_file() else None)
        for path in sorted(root.rglob("*"))
    ]


def contract_sha(value):
    raw = json.dumps(value, ensure_ascii=False, allow_nan=False, sort_keys=True,
                     separators=(",", ":")).encode("utf-8")
    return digest(raw)


EXPECTED_REVIEW_CONTRACT_SHA = contract_sha({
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
        "current": [], "historical": ["historical"], "unknown": ["currentness_unknown"],
    },
    "digest_domains": {
        "source_binding": "operator-benefit-source-binding-v1",
        "reviewed_candidate": "operator-benefit-reviewed-candidate-v1",
        "inventory": "operator-benefit-inventory-v1",
        "decision": "operator-benefit-decision-v1",
    },
})
EXPECTED_IMPORT_CONTRACT_SHA = contract_sha({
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
})


class ProductionPipelineCliCase(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.outputs = self.root / "outputs"
        self.outputs.mkdir(mode=0o700)
        self.tmp = self.root / "tmp"
        self.tmp.mkdir(mode=0o700)
        retained = FIXTURE / "retained"
        self.paths = {
            "manifest": retained / "retained-manifest.json",
            "public": FIXTURE / "public-leads.jsonl",
            "companies": FIXTURE / "company-index.json",
            "registry": FIXTURE / "source-registry.jsonl",
        }
        self.pins = CustodyPins(*(digest(self.paths[name].read_bytes()) for name in
                                 ("manifest", "public", "companies", "registry")))
        self.inputs = CandidateInputs(
            retained_root=retained,
            retained_manifest_path=self.paths["manifest"],
            retained_batch_id="synthetic-candidate-fixture",
            public_leads_path=self.paths["public"],
            company_index_path=self.paths["companies"],
            source_registry_path=self.paths["registry"],
            pins=self.pins,
        )
        self.environment = dict(os.environ, PYTHONDONTWRITEBYTECODE="1", TMPDIR=str(self.tmp))
        compile_command = [
            sys.executable, str(ROOT / "scripts" / "compile-operator-benefit-candidates.py"),
            *self.authority_args(), "--output-parent", str(self.outputs),
            "--output-leaf", "candidate",
        ]
        completed = self.run_cli(compile_command)
        self.assertEqual(completed.returncode, 0, completed.stderr)
        self.assertEqual(completed.stderr, "")
        self.candidate = self.outputs / "candidate"
        self.assertEqual(verify_candidate_output(self.candidate, self.inputs)["counts"], {
            "input_records": 3, "publications": 2, "publication_sources": 3,
            "registry_sources": 3, "exclusions": 0,
        })
        template = build_decision_template(self.candidate, self.inputs)
        for row in template:
            approved = row["category"] == "health"
            row.update({
                "decision": "approved" if approved else "rejected",
                "reason_codes": [] if approved else ["insufficient_entailment"],
                "entailment": approved,
                "exact_entity_scope": approved,
                "paraphrase_safe": approved,
                "currentness": "current" if approved else "historical",
                "limitation_codes": [] if approved else ["historical"],
            })
        self.mixed_rows = template
        self.decisions = self.root / "decisions.jsonl"
        self.write_decisions(template)

    def test_contract_bytes_and_hashes_match_independent_cross_process_reconstruction(self):
        completed = subprocess.run(
            [sys.executable, "-c", (
                "import json; "
                "from scripts.operator_benefits import review, import_bundle; "
                "print(json.dumps({"
                "'review_bytes': review.REVIEWER_CONTRACT_BYTES.hex(), "
                "'review_sha': review.REVIEWER_CONTRACT_SHA256, "
                "'import_bytes': import_bundle.IMPORT_CONTRACT_BYTES.hex(), "
                "'import_sha': import_bundle.IMPORT_CONTRACT_SHA256}))"
            )],
            cwd=ROOT,
            env=self.environment,
            text=True,
            capture_output=True,
            check=False,
        )
        self.assertEqual(completed.returncode, 0, completed.stderr)
        self.assertEqual(completed.stderr, "")
        advertised = json.loads(completed.stdout)
        review_bytes = bytes.fromhex(advertised["review_bytes"])
        import_bytes = bytes.fromhex(advertised["import_bytes"])
        self.assertEqual(digest(review_bytes), EXPECTED_REVIEW_CONTRACT_SHA)
        self.assertEqual(advertised["review_sha"], EXPECTED_REVIEW_CONTRACT_SHA)
        self.assertEqual(digest(import_bytes), EXPECTED_IMPORT_CONTRACT_SHA)
        self.assertEqual(advertised["import_sha"], EXPECTED_IMPORT_CONTRACT_SHA)

    def tearDown(self):
        self.temp.cleanup()

    def authority_args(self):
        return [
            "--retained-root", str(FIXTURE / "retained"),
            "--retained-manifest", str(self.paths["manifest"]),
            "--retained-batch-id", "synthetic-candidate-fixture",
            "--public-leads", str(self.paths["public"]),
            "--company-index", str(self.paths["companies"]),
            "--source-registry", str(self.paths["registry"]),
            "--retained-manifest-sha256", self.pins.retained_manifest_sha256,
            "--public-leads-sha256", self.pins.public_leads_sha256,
            "--company-index-sha256", self.pins.company_index_sha256,
            "--source-registry-sha256", self.pins.source_registry_sha256,
        ]

    def write_decisions(self, rows):
        self.decisions.write_bytes(jsonl(rows))
        self.decision_pin = digest(self.decisions.read_bytes())

    def review_command(self, leaf, reviewed_at=REVIEWED_AT):
        return [
            sys.executable, str(ROOT / "scripts" / "review-operator-benefit-candidates.py"),
            "--candidate-dir", str(self.candidate), *self.authority_args(),
            "--decisions", str(self.decisions), "--decisions-sha256", self.decision_pin,
            "--producer-id", "producer-alpha", "--reviewer-id", "reviewer-beta",
            "--reviewed-at", reviewed_at, "--output-parent", str(self.outputs),
            "--output-leaf", leaf,
        ]

    def import_command(self, receipt, leaf):
        return [
            sys.executable, str(ROOT / "scripts" / "build-operator-benefit-import.py"),
            "--candidate-dir", str(self.candidate), *self.authority_args(),
            "--decisions", str(self.decisions), "--decisions-sha256", self.decision_pin,
            "--producer-id", "producer-alpha", "--reviewer-id", "reviewer-beta",
            "--reviewed-at", REVIEWED_AT, "--receipt-dir", str(receipt),
            "--output-parent", str(self.outputs), "--output-leaf", leaf,
        ]

    def run_cli(self, command):
        return subprocess.run(command, cwd=ROOT, env=self.environment, text=True,
                              capture_output=True, check=False, timeout=30)

    def assert_sanitized(self, completed):
        rendered = completed.stdout + completed.stderr
        self.assertNotIn(str(FIXTURE), rendered)
        self.assertNotIn(str(self.root), rendered)
        self.assertNotIn("Synthetic Employer", rendered)
        self.assertNotIn("https://", rendered)
        self.assertNotIn("Traceback", rendered)

    def assert_race_at_most_once(self, command):
        processes = []
        try:
            for _ in range(2):
                processes.append(subprocess.Popen(
                    command, cwd=ROOT, env=self.environment, text=True,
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
        for stdout, stderr, _ in results:
            self.assert_sanitized(type("Result", (), {"stdout": stdout, "stderr": stderr})())

    def test_tracked_repository_root_cli_full_flow_is_read_only_deterministic_and_race_safe(self):
        before = snapshot(self.root)
        dry_review = self.run_cli([*self.review_command("receipt"), "--dry-run"])
        self.assertEqual(dry_review.returncode, 0, dry_review.stderr)
        self.assertEqual(dry_review.stderr, "")
        self.assertEqual(json.loads(dry_review.stdout)["counts"], {
            "approved": 1, "candidates": 2, "rejected": 1,
        })
        self.assertEqual(snapshot(self.root), before)
        self.assert_sanitized(dry_review)

        reviewed = self.run_cli(self.review_command("receipt"))
        self.assertEqual(reviewed.returncode, 0, reviewed.stderr)
        self.assertEqual(set(path.name for path in (self.outputs / "receipt").iterdir()),
                         set(REVIEW_INVENTORY))
        verify_review_output(
            candidate_dir=self.candidate, candidate_inputs=self.inputs,
            decision_path=self.decisions, decision_sha256=self.decision_pin,
            producer_id="producer-alpha", reviewer_id="reviewer-beta", reviewed_at=REVIEWED_AT,
            receipt_dir=self.outputs / "receipt",
        )
        receipt = json.loads((self.outputs / "receipt" / "reviewer-receipt.json").read_bytes())
        self.assertEqual(receipt["reviewer_contract_sha256"], EXPECTED_REVIEW_CONTRACT_SHA)
        self.assert_sanitized(reviewed)

        before_import = snapshot(self.root)
        dry_import = self.run_cli([*self.import_command(self.outputs / "receipt", "bundle"), "--dry-run"])
        self.assertEqual(dry_import.returncode, 0, dry_import.stderr)
        self.assertEqual(json.loads(dry_import.stdout)["counts"], {
            "approved": 1, "publications": 1, "rejected": 1, "sources": 2,
        })
        self.assertEqual(snapshot(self.root), before_import)
        self.assert_sanitized(dry_import)

        imported = self.run_cli(self.import_command(self.outputs / "receipt", "bundle"))
        self.assertEqual(imported.returncode, 0, imported.stderr)
        self.assertEqual(set(path.name for path in (self.outputs / "bundle").iterdir()),
                         set(IMPORT_INVENTORY))
        verify_import_output(
            candidate_dir=self.candidate, candidate_inputs=self.inputs,
            decision_path=self.decisions, decision_sha256=self.decision_pin,
            producer_id="producer-alpha", reviewer_id="reviewer-beta", reviewed_at=REVIEWED_AT,
            receipt_dir=self.outputs / "receipt", import_dir=self.outputs / "bundle",
        )
        batch = json.loads((self.outputs / "bundle" / "import-batch.json").read_bytes())
        self.assertEqual(batch["import_contract_sha256"], EXPECTED_IMPORT_CONTRACT_SHA)
        items = [json.loads(line) for line in
                 (self.outputs / "bundle" / "reviewed-items.jsonl").read_text().splitlines()]
        self.assertEqual([row["final_authority"] for row in items], ["official_source_reviewed"])
        self.assertEqual(items[0]["currentness"], "current")
        self.assertEqual(items[0]["limitation_codes"], [])
        self.assert_sanitized(imported)

        self.assertEqual(self.run_cli(self.review_command("receipt-copy")).returncode, 0)
        self.assertEqual(self.run_cli(self.import_command(self.outputs / "receipt-copy", "bundle-copy")).returncode, 0)
        for name in REVIEW_INVENTORY:
            self.assertEqual((self.outputs / "receipt" / name).read_bytes(),
                             (self.outputs / "receipt-copy" / name).read_bytes())
        for name in IMPORT_INVENTORY:
            self.assertEqual((self.outputs / "bundle" / name).read_bytes(),
                             (self.outputs / "bundle-copy" / name).read_bytes())

        equality = self.run_cli([*self.review_command("equal", "2026-11-25T00:00:00Z"), "--dry-run"])
        self.assertEqual(equality.returncode, 1)
        self.assertEqual(equality.stdout, "")
        self.assertEqual(equality.stderr, "review:chronology\n")
        self.assert_sanitized(equality)

        self.assert_race_at_most_once(self.review_command("review-race"))
        self.assertTrue((self.outputs / "review-race").is_dir())
        self.assertFalse(any(path.name.startswith(".review-race.stage-") for path in self.outputs.iterdir()))
        self.assert_race_at_most_once(self.import_command(self.outputs / "receipt", "import-race"))
        self.assertTrue((self.outputs / "import-race").is_dir())
        self.assertFalse(any(path.name.startswith(".import-race.stage-") for path in self.outputs.iterdir()))

        all_rows = [dict(row) for row in self.mixed_rows]
        for row in all_rows:
            row.update(decision="approved", reason_codes=[], entailment=True,
                       exact_entity_scope=True, paraphrase_safe=True)
        self.write_decisions(all_rows)
        self.assertEqual(self.run_cli(self.review_command("receipt-all")).returncode, 0)
        all_import = self.run_cli(self.import_command(self.outputs / "receipt-all", "bundle-all"))
        self.assertEqual(all_import.returncode, 0, all_import.stderr)
        all_items = [json.loads(line) for line in
                     (self.outputs / "bundle-all" / "reviewed-items.jsonl").read_text().splitlines()]
        self.assertEqual(len(all_items), 2)
        self.assertEqual({row["final_authority"] for row in all_items},
                         {"official_source_reviewed", "operator_reviewed"})
        self.assertEqual(json.loads(all_import.stdout)["counts"], {
            "approved": 2, "publications": 2, "rejected": 0, "sources": 3,
        })


if __name__ == "__main__":
    unittest.main()
