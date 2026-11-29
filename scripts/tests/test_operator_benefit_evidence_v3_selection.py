import hashlib
import tempfile
import unittest
from pathlib import Path

from scripts.operator_benefits import source_review_aggregate as v2
from scripts.operator_benefits.evidence_v3_selection import read_pinned_aggregate


def sha(data):
    return hashlib.sha256(data).hexdigest()


class SelectionInputTests(unittest.TestCase):
    def test_existing_v2_filename_is_pinned_and_tree_is_unchanged(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / "aggregate"
            manifest = b'{"schema_version":"operator-benefit-source-review-aggregate-v2"}\n'
            decisions = b'{}\n'
            v2.publish_immutable_package(root, {
                "aggregate-manifest.json": manifest,
                "aggregate-report.json": b'{}\n',
                "canonical-decisions.jsonl": decisions,
                "candidate-registry.jsonl": b'',
                "rework-assignments.jsonl": b'',
                "review-consistency-findings.json": b'{}\n',
            })
            before = {p.name: p.read_bytes() for p in root.iterdir()}
            self.assertNotIn("manifest.json", before)
            self.assertEqual(read_pinned_aggregate(root, sha(manifest), sha(decisions)), before)
            with self.assertRaises(v2.AggregateError):
                read_pinned_aggregate(root, sha(b'wrong'), sha(decisions))
            self.assertEqual({p.name: p.read_bytes() for p in root.iterdir()}, before)

    def test_tree_mutations_and_self_consistent_rewrite_are_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / "aggregate"
            manifest = b'{"schema_version":"operator-benefit-source-review-aggregate-v2"}\n'
            decisions = b'{}\n'
            files = {
                "aggregate-manifest.json": manifest,
                "aggregate-report.json": b'{}\n',
                "canonical-decisions.jsonl": decisions,
                "candidate-registry.jsonl": b'',
                "rework-assignments.jsonl": b'',
                "review-consistency-findings.json": b'{}\n',
            }
            v2.publish_immutable_package(root, files)
            pins = (sha(manifest), sha(decisions))
            (root / "extra").write_bytes(b'extra')
            with self.assertRaises(v2.AggregateError):
                read_pinned_aggregate(root, *pins)
            (root / "extra").unlink()
            (root / "aggregate-report.json").write_bytes(b'{"changed":true}\n')
            with self.assertRaises(v2.AggregateError):
                read_pinned_aggregate(root, *pins)
            # A rewritten checksum inventory cannot replace the caller's pins.
            changed = b'{"schema_version":"operator-benefit-source-review-aggregate-v2","changed":true}\n'
            (root / "aggregate-manifest.json").write_bytes(changed)
            current = {name: (root / name).read_bytes() for name in files}
            (root / "SHA256SUMS").write_bytes(b''.join(
                f'{sha(current[name])}  {name}\n'.encode() for name in sorted(current)))
            with self.assertRaises(v2.AggregateError):
                read_pinned_aggregate(root, *pins)

    def test_linked_or_nonregular_inputs_are_rejected(self):
        import os
        for kind in ("symlink", "hardlink", "fifo"):
            with self.subTest(kind=kind), tempfile.TemporaryDirectory() as directory:
                root = Path(directory) / "aggregate"
                manifest = b'{"schema_version":"operator-benefit-source-review-aggregate-v2"}\n'
                decisions = b'{}\n'
                v2.publish_immutable_package(root, {
                    "aggregate-manifest.json": manifest, "aggregate-report.json": b'{}\n',
                    "canonical-decisions.jsonl": decisions, "candidate-registry.jsonl": b'',
                    "rework-assignments.jsonl": b'', "review-consistency-findings.json": b'{}\n',
                })
                target = root / "aggregate-report.json"
                target.unlink()
                if kind == "symlink":
                    target.symlink_to(root / "aggregate-manifest.json")
                elif kind == "hardlink":
                    os.link(root / "aggregate-manifest.json", target)
                else:
                    os.mkfifo(target, 0o600)
                with self.assertRaises(v2.AggregateError):
                    read_pinned_aggregate(root, sha(manifest), sha(decisions))


class SelectionEndToEndTests(unittest.TestCase):
    def setUp(self):
        import json
        from scripts.operator_benefits import evidence_v3_selection as selection
        from scripts.operator_benefits.source_review import seal_review
        from scripts.operator_benefits.authority_package import expected_authority_binding_id
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        authority = self.root / "authority"
        source = authority / "source-review"
        source.mkdir(mode=0o700, parents=True)
        authority.chmod(0o700)
        def write(path, data):
            path.write_bytes(data)
            path.chmod(0o600)
        self.write = write
        manifest = v2._json_bytes({"assignment_sha256": "a" * 64})
        write(authority / "manifest.json", manifest)
        rows, descriptors = [], []
        for i in range(10):
            company, url = f"COMPANY-{i}", f"https://company{i}.example/benefits"
            binding = expected_authority_binding_id(company, url)
            accepted = i < 2
            row = {"schema_version": "operator-benefit-source-review-assignment-v1", "binding_id": binding,
                   "binding_sha256": sha((company + "\0" + url).encode()), "company_id": company,
                   "source_url": url, "source_url_sha256": sha(url.encode()), "projected_url": None,
                   "private_origins": [], "flags": [], "flag_occurrence_counts": {},
                   "blocked_occurrence_count": 0, "duplicate_occurrence_count": 0,
                   "body_integrity_review": "retained_span_exact_match" if accepted else "pending",
                   "check_time_review": "substantive_reachable_2xx" if accepted else "pending",
                   "entity_review": "exact_entity" if accepted else "pending",
                   "rights_review": "official_factual_paraphrase_policy" if accepted else "pending",
                   "source_kind_review": "company_owned_page" if accepted else "pending",
                   "review_status": "complete_independent_authority" if accepted else "pending"}
            if i in (2, 3):
                row.update(body_integrity_review="retained_span_exact_match", check_time_review="substantive_reachable_2xx",
                           entity_review="third_party", rights_review="explicit_permissive_reuse" if i == 2 else "public_access_only",
                           source_kind_review="third_party_page", review_status="complete_independent_authority")
            rows.append(row)
            path = source / f"shard-{i:02d}.jsonl"
            write(path, v2._json_bytes(row))
            descriptors.append({"path": f"source-review/{path.name}", "count": 1})
        write(source / "manifest.json", v2._json_bytes({"binding_count": 10, "shard_count": 10,
              "ordered_binding_ids_sha256": sha(b"".join((r["binding_id"] + "\n").encode() for r in rows)), "shards": descriptors}))
        declared = []
        for path in sorted(p for p in authority.rglob("*") if p.is_file()):
            data = path.read_bytes()
            declared.append({"path": path.relative_to(authority).as_posix(), "byte_count": len(data), "sha256": sha(data)})
        inventory = v2._json_bytes({"schema_version": "operator-benefit-authority-inventory-v1", "file_count": len(declared), "files": declared})
        write(authority / "inventory.json", inventory)
        sums = [(x["path"], x["sha256"]) for x in declared] + [("inventory.json", sha(inventory))]
        write(authority / "SHA256SUMS", b"".join(f"{digest}  {path}\n".encode() for path, digest in sorted(sums)))
        reviewers, pins = [], []
        for i, row in enumerate(rows):
            reviewer = f"independent-shard-{i:02d}"
            accepted = i < 2
            decision = {"schema_version": "operator-benefit-source-review-decision-v2", "binding_id": row["binding_id"],
                        "input_binding_sha256": row["binding_sha256"], "decision": "registry_row" if accepted else "reject",
                        "http_reachability": "reachable_2xx" if accepted else "not_checked",
                        "retained_span_entailment": "exact_match" if accepted else "not_checked",
                        "entity_evidence_result": "exact_entity" if accepted else "unresolved",
                        "rights_basis": "official_factual_paraphrase_policy" if accepted else "unavailable",
                        "source_kind_basis": "company_owned_page" if accepted else "unresolved",
                        "source_kind": "company_owned" if accepted else None, "entity_scope": "exact_entity" if accepted else None,
                        "rights_status": "paraphrase_allowed" if accepted else None, "checked_at": "2026-11-28T00:00:00Z",
                        "observed_final_url_sha256": "b" * 64 if accepted else None,
                        "observed_content_sha256": "c" * 64 if accepted else None,
                        "reason_codes": ["official_exact_factual_paraphrase" if accepted else "review_not_checked"], "reviewer": reviewer}
            if i in (2, 3):
                decision.update(decision="registry_row", http_reachability="reachable_2xx", retained_span_entailment="exact_match",
                                entity_evidence_result="third_party", rights_basis="explicit_permissive_reuse" if i == 2 else "public_access_only",
                                source_kind_basis="third_party_page", source_kind="third_party_public", entity_scope="third_party",
                                rights_status="paraphrase_allowed" if i == 2 else "discovery_only", observed_final_url_sha256="b" * 64,
                                observed_content_sha256="c" * 64,
                                reason_codes=["third_party_explicit_permissive_reuse" if i == 2 else "third_party_discovery_only"])
            decision_path = self.root / f"decision-{i}"
            write(decision_path, v2._json_bytes(decision))
            shard = source / f"shard-{i:02d}.jsonl"
            package = self.root / f"reviewer-{i:02d}"
            result = seal_review(shard, sha(shard.read_bytes()), sha(manifest), reviewer, decision_path, package)
            reviewers.append(package)
            pins.append(result["manifest_sha256"])
        v2pins = v2.Pins(sha(manifest), "a" * 64, tuple(pins))
        files, _, _, _ = v2._recompute_source_reviews(authority, reviewers, v2pins, expected_bindings=10)
        aggregate = self.root / "aggregate"
        v2.publish_immutable_package(aggregate, files)
        self.args = dict(authority_root=authority, authority_manifest_sha256=sha(manifest), assignment_sha256="a" * 64,
                         aggregate_root=aggregate, aggregate_manifest_sha256=sha(files["aggregate-manifest.json"]),
                         canonical_decisions_sha256=sha(files["canonical-decisions.jsonl"]), reviewer_roots=reviewers,
                         reviewer_manifest_sha256s=pins, counts=selection.SelectionCounts(10, 2, 8))
        self.selection = selection
        self._make_policy_v1_discovery_inputs()

    def _make_policy_v1_discovery_inputs(self):
        """Rebind the fixture to sealed policy-v1 reviews over pending authority."""
        import json

        authority = self.args["authority_root"]
        for shard_id in range(10):
            path = authority / "source-review" / f"shard-{shard_id:02d}.jsonl"
            rows = [json.loads(line) for line in path.read_bytes().splitlines()]
            for row in rows:
                row.update(
                    body_integrity_review="pending",
                    check_time_review="pending",
                    entity_review="pending",
                    rights_review="pending",
                    source_kind_review="pending",
                    review_status="pending",
                )
            self.write(path, b"".join(v2._json_bytes(row) for row in rows))

        declared = []
        for path in sorted(p for p in authority.rglob("*") if p.is_file()
                           and p.name not in {"inventory.json", "SHA256SUMS"}):
            data = path.read_bytes()
            declared.append({"path": path.relative_to(authority).as_posix(),
                             "byte_count": len(data), "sha256": sha(data)})
        inventory = v2._json_bytes({"schema_version": "operator-benefit-authority-inventory-v1",
                                   "file_count": len(declared), "files": declared})
        self.write(authority / "inventory.json", inventory)
        sums = [(item["path"], item["sha256"]) for item in declared]
        sums.append(("inventory.json", sha(inventory)))
        self.write(authority / "SHA256SUMS", b"".join(
            f"{digest}  {name}\n".encode() for name, digest in sorted(sums)))

        reviewer_pins = []
        for shard_id, root in enumerate(self.args["reviewer_roots"]):
            manifest = json.loads((root / "manifest.json").read_bytes())
            manifest["policy_version"] = "operator-benefit-source-review-policy-v1"
            manifest["input_shard_sha256"] = sha(
                (authority / "source-review" / f"shard-{shard_id:02d}.jsonl").read_bytes())
            manifest_bytes = v2._json_bytes(manifest)
            self.write(root / "manifest.json", manifest_bytes)
            self.write(root / "SHA256SUMS", b"".join(
                f"{sha((root / name).read_bytes())}  {name}\n".encode()
                for name in sorted({"manifest.json", "decisions.jsonl", "registry.jsonl"})))
            reviewer_pins.append(sha(manifest_bytes))
        self.args["reviewer_manifest_sha256s"] = reviewer_pins

        aggregate = self.args["aggregate_root"]
        manifest = json.loads((aggregate / "aggregate-manifest.json").read_bytes())
        for shard_id, package in enumerate(manifest["reviewer_packages"]):
            root = self.args["reviewer_roots"][shard_id]
            package["manifest_sha256"] = reviewer_pins[shard_id]
            package["package_sha256"] = sha(b"".join(
                (root / name).read_bytes() for name in sorted(
                    {"manifest.json", "decisions.jsonl", "registry.jsonl", "SHA256SUMS"})))
        manifest_bytes = v2._json_bytes(manifest)
        self.write(aggregate / "aggregate-manifest.json", manifest_bytes)
        self.write(aggregate / "SHA256SUMS", b"".join(
            f"{sha((aggregate / name).read_bytes())}  {name}\n".encode()
            for name in sorted(p.name for p in aggregate.iterdir() if p.name != "SHA256SUMS")))
        self.args["aggregate_manifest_sha256"] = sha(manifest_bytes)

    def test_policy_v1_reviews_are_reopened_only_as_untrusted_discovery_leads(self):
        pins = v2.Pins(self.args["authority_manifest_sha256"], self.args["assignment_sha256"],
                       tuple(self.args["reviewer_manifest_sha256s"]))
        with self.assertRaises(v2.AggregateError):
            v2._recompute_source_reviews(self.args["authority_root"], self.args["reviewer_roots"],
                                         pins, expected_bindings=10)
        self.assertEqual(self.selection.inspect(**self.args), {
            "baseline_v2_binding_count": 10,
            "priority_selected_count": 2,
            "unselected_v2_rework_count": 8,
            "selected_set_sha256": self.selection.inspect(**self.args)["selected_set_sha256"],
            "status": "untrusted_priority_leads",
        })

    def test_legacy_reviewer_rehash_cannot_replace_external_manifest_pin(self):
        import json
        root = self.args["reviewer_roots"][0]
        manifest = json.loads((root / "manifest.json").read_bytes())
        manifest["changed"] = True
        self.write(root / "manifest.json", v2._json_bytes(manifest))
        self.write(root / "SHA256SUMS", b"".join(
            f"{sha((root / name).read_bytes())}  {name}\n".encode()
            for name in sorted({"manifest.json", "decisions.jsonl", "registry.jsonl"})))
        with self.assertRaises(v2.AggregateError):
            self.selection.inspect(**self.args)

    def test_missing_or_swapped_legacy_shard_is_rejected(self):
        with self.assertRaises(v2.AggregateError):
            self.selection.inspect(**dict(
                self.args,
                reviewer_roots=self.args["reviewer_roots"][:-1],
                reviewer_manifest_sha256s=self.args["reviewer_manifest_sha256s"][:-1],
            ))
        roots = list(self.args["reviewer_roots"])
        roots[0], roots[1] = roots[1], roots[0]
        with self.assertRaises(v2.AggregateError):
            self.selection.inspect(**dict(self.args, reviewer_roots=roots))

    def test_aggregate_candidate_rehash_cannot_replace_pinned_semantics(self):
        root = self.args["aggregate_root"]
        path = root / "candidate-registry.jsonl"
        rows = path.read_bytes().splitlines(keepends=True)
        self.assertTrue(rows)
        self.write(path, b"".join(reversed(rows)))
        self.write(root / "SHA256SUMS", b"".join(
            f"{sha((root / name).read_bytes())}  {name}\n".encode()
            for name in sorted(p.name for p in root.iterdir() if p.name != "SHA256SUMS")))
        with self.assertRaises(v2.AggregateError):
            self.selection.inspect(**self.args)

    def test_build_verify_determinism_and_private_inventory(self):
        import base64
        import json
        import stat
        s = self.selection
        result = s.inspect(**self.args)
        self.assertEqual((result["baseline_v2_binding_count"], result["priority_selected_count"], result["unselected_v2_rework_count"]), (10, 2, 8))
        self.assertEqual(result, s.build_package(output_parent=self.root, output_leaf="selected", **self.args))
        root = self.root / "selected"
        self.assertEqual({p.name for p in root.iterdir()}, {"manifest.json", "priority-selection.jsonl", "SHA256SUMS"})
        self.assertEqual(stat.S_IMODE(root.stat().st_mode), 0o700)
        self.assertTrue(all(stat.S_IMODE(p.stat().st_mode) == 0o600 for p in root.iterdir()))
        data = (root / "priority-selection.jsonl").read_bytes()
        rows = [json.loads(line) for line in data.splitlines()]
        self.assertEqual([row["binding_id"] for row in rows], sorted(row["binding_id"] for row in rows))
        for row in rows:
            self.assertEqual(base64.b64decode(row["binding_material_b64"]), base64.b64decode(row["company_id_utf8_b64"]) + b"\0" + base64.b64decode(row["canonical_url_utf8_b64"]))
        self.assertEqual(result["selected_set_sha256"], sha(data))
        pin = sha((root / "manifest.json").read_bytes())
        self.assertEqual(json.loads((root / "manifest.json").read_bytes())["schema_version"], "operator-benefit-priority-selection-v3")
        self.assertEqual(result, s.verify_package(selection_root=root, selection_manifest_sha256=pin, **self.args))
        with self.assertRaises(v2.AggregateError):
            s.build_package(output_parent=self.root, output_leaf="selected", **self.args)
        (root / "extra").write_text("x")
        with self.assertRaises(v2.AggregateError):
            s.verify_package(selection_root=root, selection_manifest_sha256=pin, **self.args)
        (root / "extra").unlink()
        (root / "empty").mkdir(mode=0o700)
        with self.assertRaises(v2.AggregateError):
            s.verify_package(selection_root=root, selection_manifest_sha256=pin, **self.args)

    def test_pins_and_counts_are_enforced(self):
        s = self.selection
        self.assertEqual(s.SelectionCounts(), s.SelectionCounts(1205, 235, 970))
        for key in ("authority_manifest_sha256", "assignment_sha256", "aggregate_manifest_sha256", "canonical_decisions_sha256"):
            with self.subTest(key=key), self.assertRaises(v2.AggregateError):
                s.inspect(**dict(self.args, **{key: "0" * 64}))
        for i in range(10):
            pins = list(self.args["reviewer_manifest_sha256s"])
            pins[i] = "0" * 64
            with self.subTest(reviewer=i), self.assertRaises(v2.AggregateError):
                s.inspect(**dict(self.args, reviewer_manifest_sha256s=pins))
        with self.assertRaises(v2.AggregateError):
            s.inspect(**dict(self.args, counts=s.SelectionCounts(10, 1, 9)))

    def test_recomputed_inputs_and_package_tampering_fail(self):
        s = self.selection
        s.build_package(output_parent=self.root, output_leaf="selected", **self.args)
        root = self.root / "selected"
        pin = sha((root / "manifest.json").read_bytes())
        data = (root / "priority-selection.jsonl").read_bytes()
        self.write(root / "priority-selection.jsonl", data + b'{}\n')
        with self.assertRaises(v2.AggregateError):
            s.verify_package(selection_root=root, selection_manifest_sha256=pin, **self.args)
        self.write(root / "priority-selection.jsonl", data)
        reviewer = self.args["reviewer_roots"][3]
        self.write(reviewer / "decisions.jsonl", b'{}\n')
        with self.assertRaises(v2.AggregateError):
            s.inspect(**self.args)

    def test_cli_requires_every_pin(self):
        import subprocess
        script = Path(__file__).parents[1] / "select-operator-benefit-evidence-v3.py"
        for command in ("inspect", "build", "verify"):
            result = subprocess.run(["python3", str(script), command], capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("--reviewer-09-manifest-sha256", result.stderr)

    def test_cli_wires_all_inputs_and_emits_only_summary(self):
        import contextlib
        import importlib.util
        import io
        import json
        import sys
        from unittest.mock import patch
        script = Path(__file__).parents[1] / "select-operator-benefit-evidence-v3.py"
        spec = importlib.util.spec_from_file_location("selection_cli_test", script)
        cli = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cli)
        argv = [str(script), "inspect"]
        for key in ("authority-root", "authority-manifest-sha256", "assignment-sha256", "aggregate-root", "aggregate-manifest-sha256", "canonical-decisions-sha256"):
            argv.extend(("--" + key, "x"))
        for i in range(10):
            argv.extend((f"--reviewer-{i:02d}-root", f"root-{i}", f"--reviewer-{i:02d}-manifest-sha256", f"pin-{i}"))
        summary = {"status": "untrusted_priority_leads", "selected_set_sha256": "a" * 64,
                   "baseline_v2_binding_count": 1205, "priority_selected_count": 235, "unselected_v2_rework_count": 970}
        out = io.StringIO()
        with patch.object(sys, "argv", argv), patch.object(cli.selector, "inspect", return_value=summary) as inspect, contextlib.redirect_stdout(out):
            self.assertEqual(cli.main(), 0)
        self.assertEqual(json.loads(out.getvalue()), summary)
        self.assertEqual(inspect.call_args.kwargs["reviewer_roots"], [f"root-{i}" for i in range(10)])
        self.assertEqual(inspect.call_args.kwargs["reviewer_manifest_sha256s"], [f"pin-{i}" for i in range(10)])

    def test_each_root_is_required_and_bound(self):
        for key in ('authority_root', 'aggregate_root'):
            with self.subTest(root=key), self.assertRaises(v2.AggregateError):
                self.selection.inspect(**dict(self.args, **{key: self.root}))
        for i in range(10):
            roots = list(self.args['reviewer_roots'])
            roots[i] = roots[(i + 1) % 10]
            with self.subTest(reviewer=i), self.assertRaises(v2.AggregateError):
                self.selection.inspect(**dict(self.args, reviewer_roots=roots))

    def test_row_union_and_binding_mutations_at_selector_boundary(self):
        from copy import deepcopy
        from unittest.mock import patch
        s = self.selection
        pins = v2.Pins(self.args['authority_manifest_sha256'], self.args['assignment_sha256'], tuple(self.args['reviewer_manifest_sha256s']))
        aggregate = s.read_pinned_aggregate(
            self.args['aggregate_root'], self.args['aggregate_manifest_sha256'],
            self.args['canonical_decisions_sha256'])
        shards, eligible = s._reopen_legacy_discovery(
            self.args['authority_root'], self.args['reviewer_roots'], pins, aggregate,
            expected_bindings=10)
        def check(changed_shards, changed_eligible):
            with patch.object(s, '_reopen_legacy_discovery', return_value=(changed_shards, changed_eligible)):
                with self.assertRaises(v2.AggregateError):
                    s.inspect(**self.args)
        for field in ('binding_id', 'binding_sha256', 'source_url_sha256', 'company_id', 'source_url'):
            mutated = deepcopy(shards)
            mutated['00'][0][field] += 'x'
            with self.subTest(field=field):
                check(mutated, eligible)
        for kind in ('missing', 'extra', 'duplicate', 'cross-bound'):
            mutated, candidates = deepcopy(shards), deepcopy(eligible)
            if kind == 'missing':
                mutated['00'].clear()
            elif kind == 'extra':
                mutated['00'].append(deepcopy(mutated['01'][0]))
            elif kind == 'duplicate':
                candidates.append(deepcopy(next(x for x in candidates if x['source_kind'] == 'company_owned')))
            else:
                next(x for x in candidates if x['source_kind'] == 'company_owned')['url'] = 'https://wrong.example/'
            with self.subTest(kind=kind):
                check(mutated, candidates)

    def test_selection_package_mutations_and_file_types(self):
        import os
        s = self.selection
        s.build_package(output_parent=self.root, output_leaf='selected', **self.args)
        root = self.root / 'selected'
        pin = sha((root / 'manifest.json').read_bytes())
        original = {p.name: p.read_bytes() for p in root.iterdir()}
        def reject():
            with self.assertRaises(v2.AggregateError):
                s.verify_package(selection_root=root, selection_manifest_sha256=pin, **self.args)
        for name in original:
            self.write(root / name, original[name] + b' ')
            with self.subTest(file=name): reject()
            self.write(root / name, original[name])
        for kind in ('symlink', 'hardlink', 'fifo'):
            path = root / 'priority-selection.jsonl'
            path.unlink()
            if kind == 'symlink': path.symlink_to(root / 'manifest.json')
            elif kind == 'hardlink': os.link(root / 'manifest.json', path)
            else: os.mkfifo(path, 0o600)
            with self.subTest(kind=kind): reject()
            path.unlink()
            self.write(path, original[path.name])
        (root / 'manifest.json').chmod(0o644)
        reject()
        (root / 'manifest.json').chmod(0o600)
        root.chmod(0o755)
        reject()
        root.chmod(0o700)
        with self.assertRaises(v2.AggregateError):
            s.verify_package(selection_root=root, selection_manifest_sha256='0' * 64, **self.args)

    def test_selector_publication_cleanup_durability_and_indeterminate(self):
        from unittest.mock import patch
        s = self.selection
        publisher = v2.publish_immutable_package
        def injected(which):
            return lambda output, files: publisher(output, files, inject_failure=which)
        with patch.object(v2, 'publish_immutable_package', side_effect=injected('before_publish')):
            with self.assertRaises(v2.AggregateError):
                s.build_package(output_parent=self.root, output_leaf='failed', **self.args)
        self.assertFalse(list(self.root.glob('.failed.stage-*')))
        with patch.object(v2, '_fsync_tree', wraps=v2._fsync_tree) as fsync, patch.object(v2, '_readback_output', wraps=v2._readback_output) as readback:
            s.build_package(output_parent=self.root, output_leaf='durable', **self.args)
            self.assertGreaterEqual(fsync.call_count, 2)
            self.assertGreaterEqual(readback.call_count, 2)
        with patch.object(s, '_verify_inventory', side_effect=v2.AggregateError('readback')):
            with self.assertRaisesRegex(v2.AggregateError, 'indeterminate'):
                s.build_package(output_parent=self.root, output_leaf='indeterminate', **self.args)
        self.assertTrue((self.root / 'indeterminate').is_dir())
        with patch.object(v2, 'publish_immutable_package', side_effect=injected('rollback_parent_fsync')):
            with self.assertRaisesRegex(v2.AggregateError, 'indeterminate'):
                s.build_package(output_parent=self.root, output_leaf='rollback', **self.args)

    def test_two_selector_publishers_have_one_winner(self):
        from concurrent.futures import ThreadPoolExecutor
        from threading import Barrier
        from unittest.mock import patch
        s = self.selection
        publisher = v2.publish_immutable_package
        barrier = Barrier(2)
        def synchronized(output, files):
            return publisher(output, files, publish_barrier=barrier)
        def run():
            try:
                s.build_package(output_parent=self.root, output_leaf='race', **self.args)
                return 'winner'
            except v2.AggregateError as exc:
                return exc.code
        with patch.object(v2, 'publish_immutable_package', side_effect=synchronized):
            with ThreadPoolExecutor(max_workers=2) as pool:
                outcomes = list(pool.map(lambda _: run(), range(2)))
        self.assertCountEqual(outcomes, ['winner', 'output-exists'])
        self.assertFalse(list(self.root.glob('.race.stage-*')))
        root = self.root / 'race'
        s.verify_package(selection_root=root, selection_manifest_sha256=sha((root / 'manifest.json').read_bytes()), **self.args)

    def test_cli_help_and_each_mandatory_argument(self):
        import subprocess
        script = Path(__file__).parents[1] / 'select-operator-benefit-evidence-v3.py'
        base = ['authority-root', 'authority-manifest-sha256', 'assignment-sha256', 'aggregate-root', 'aggregate-manifest-sha256', 'canonical-decisions-sha256']
        base += [f'reviewer-{i:02d}-{suffix}' for i in range(10) for suffix in ('root', 'manifest-sha256')]
        help_text = subprocess.run(['python3', str(script), '--help'], capture_output=True, text=True, check=True).stdout
        self.assertIn('{inspect,build,verify}', help_text)
        for command in ('inspect', 'build', 'verify'):
            names = base + (['output-parent', 'output-leaf'] if command == 'build' else ['selection-root', 'selection-manifest-sha256'] if command == 'verify' else [])
            help_text = subprocess.run(['python3', str(script), command, '--help'], capture_output=True, text=True, check=True).stdout
            for name in names:
                self.assertIn('--' + name, help_text)
                args = [part for other in names if other != name for part in ('--' + other, 'x')]
                result = subprocess.run(['python3', str(script), command, *args], capture_output=True, text=True)
                with self.subTest(command=command, missing=name):
                    self.assertEqual(result.returncode, 2)
                    self.assertIn('--' + name, result.stderr)

    def test_actual_authority_aggregate_and_reviewer_row_mutations(self):
        import json
        s = self.selection
        targets = [self.args['authority_root'] / 'source-review' / 'shard-00.jsonl',
                   self.args['aggregate_root'] / 'canonical-decisions.jsonl',
                   self.args['reviewer_roots'][0] / 'decisions.jsonl']
        for path in targets:
            original = path.read_bytes()
            rows = original.splitlines(keepends=True)
            other = (self.args['authority_root'] / 'source-review' / 'shard-01.jsonl').read_bytes() if 'shard-00' in str(path) else rows[-1]
            variants = {'missing': b''.join(rows[:-1]), 'extra': original + b'{}\n',
                        'duplicate': original + rows[0], 'cross-bound': original + other}
            for kind, data in variants.items():
                self.write(path, data)
                with self.subTest(path=path.name, kind=kind), self.assertRaises(v2.AggregateError):
                    s.inspect(**self.args)
            self.write(path, original)

    def test_self_consistent_aggregate_rewrite_cannot_replace_external_pins(self):
        import json
        root = self.args['aggregate_root']
        manifest_path = root / 'aggregate-manifest.json'
        original = manifest_path.read_bytes()
        manifest = json.loads(original)
        manifest['rewritten'] = True
        self.write(manifest_path, v2._json_bytes(manifest))
        names = sorted(p.name for p in root.iterdir() if p.name != 'SHA256SUMS')
        self.write(root / 'SHA256SUMS', b''.join(f'{sha((root / n).read_bytes())}  {n}\n'.encode() for n in names))
        with self.assertRaises(v2.AggregateError):
            self.selection.inspect(**self.args)
        # Even a newly supplied manifest pin cannot make the altered aggregate
        # equal the independently recomputed historical inputs.
        with self.assertRaises(v2.AggregateError):
            self.selection.inspect(**dict(self.args, aggregate_manifest_sha256=sha(manifest_path.read_bytes())))

    def test_input_file_change_during_read_is_rejected(self):
        import os
        from unittest.mock import patch
        target = self.args['aggregate_root'] / 'canonical-decisions.jsonl'
        original_read = os.read
        changed = False
        def changing_read(fd, size):
            nonlocal changed
            data = original_read(fd, size)
            if not changed and os.fstat(fd).st_ino == target.stat().st_ino:
                changed = True
                with target.open('ab') as stream:
                    stream.write(b' ')
            return data
        with patch.object(v2.os, 'read', side_effect=changing_read):
            with self.assertRaises(v2.AggregateError):
                self.selection.inspect(**self.args)
        self.assertTrue(changed)

    def test_self_consistent_selection_rewrite_is_recomputed(self):
        import json
        s = self.selection
        s.build_package(output_parent=self.root, output_leaf='selected', **self.args)
        root = self.root / 'selected'
        path = root / 'priority-selection.jsonl'
        rows = [json.loads(line) for line in path.read_bytes().splitlines()]
        rows[0]['binding_material_b64'] = rows[1]['binding_material_b64']
        data = b''.join(v2._json_bytes(row) for row in rows)
        self.write(path, data)
        manifest = json.loads((root / 'manifest.json').read_bytes())
        manifest['priority_selection_sha256'] = manifest['selected_set_sha256'] = sha(data)
        manifest['files']['priority-selection.jsonl'] = sha(data)
        manifest_bytes = v2._json_bytes(manifest)
        self.write(root / 'manifest.json', manifest_bytes)
        self.write(root / 'SHA256SUMS', b''.join(f'{sha((root / n).read_bytes())}  {n}\n'.encode() for n in ('manifest.json', 'priority-selection.jsonl')))
        with self.assertRaises(v2.AggregateError):
            s.verify_package(selection_root=root, selection_manifest_sha256=sha(manifest_bytes), **self.args)
