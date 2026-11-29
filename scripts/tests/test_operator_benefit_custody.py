import hashlib
import json
import os
from pathlib import Path
import tempfile
import traceback
import unittest
from unittest import mock

from scripts.operator_benefits.custody import CustodyError, CustodyPins, load_retained_custody
from scripts.operator_benefits.schema import (
    SchemaError,
    canonical_json_bytes,
    classify_source_eligibility,
    expected_source_binding_id,
    require_https_url,
)


BATCH_ID = "synthetic-batch"
MANIFEST = "retained-manifest.json"
HTTPS_AUTHORITY_CASES = (
    ("no-port", "official.example.test", True),
    ("port-one", "official.example.test:1", True),
    ("port-https", "official.example.test:443", True),
    ("port-max", "official.example.test:65535", True),
    ("empty-port", "official.example.test:", False),
    ("port-zero", "official.example.test:0", False),
    ("port-overflow", "official.example.test:65536", False),
    ("port-long-overflow", "official.example.test:999999", False),
    ("port-nonnumeric", "official.example.test:notaport", False),
    ("port-leading-space", "official.example.test: 443", False),
    ("port-plus", "official.example.test:+443", False),
    ("port-minus", "official.example.test:-1", False),
    ("port-mixed", "official.example.test:44x", False),
    ("double-colon", "official.example.test::443", False),
    ("userinfo", "operator@official.example.test", False),
    ("percent-authority", "official%2eexample.test", False),
    ("bracket-authority", "[official.example.test]", False),
    ("malformed-bracket-authority", "[official.example.test", False),
)


def digest(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def json_bytes(value) -> bytes:
    return canonical_json_bytes(value) + b"\n"


def jsonl_bytes(rows) -> bytes:
    return b"".join(canonical_json_bytes(row) + b"\n" for row in rows)


class CustodyCase(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.base = Path(self.temp.name)
        self.retained = self.base / "retained"
        self.public = self.base / "public-leads.jsonl"
        self.companies = self.base / "company-index.json"
        self.registry = self.base / "source-registry.jsonl"
        self.retained.mkdir()
        self._write_fixture()

    def tearDown(self):
        self.temp.cleanup()

    def _source(self, company_id, url, source_kind, ownership_scope, rights_status):
        row = {
            "source_binding_id": expected_source_binding_id(company_id, url),
            "company_id": company_id,
            "url": url,
            "source_kind": source_kind,
            "ownership_scope": ownership_scope,
            "rights_status": rights_status,
            "checked_at": "2026-11-25T00:00:00Z",
        }
        row["record_digest"] = digest(canonical_json_bytes(row))
        return row

    def _write_fixture(self):
        self.observations = [
            {
                "category_guess": "leave",
                "company_id": "COMPANY-ALPHA",
                "eligibility_note": "Synthetic scope note A.",
                "evidence_level": "research_only",
                "legal_name": "Synthetic Alpha",
                "quote": None,
                "reviewer_needed": True,
                "source_url": "https://official.example.test/benefits",
                "statement": "Synthetic statement A.",
            },
            {
                "category_guess": "wellness",
                "company_id": "COMPANY-BETA",
                "eligibility_note": "Synthetic scope note B.",
                "evidence_level": "research_only",
                "legal_name": "Synthetic Beta",
                "quote": None,
                "reviewer_needed": True,
                "source_url": "https://public.example.test/program",
                "statement": "Synthetic statement B.",
            },
        ]
        self.leads = []
        for number, observation in enumerate(self.observations, 1):
            self.leads.append({
                "batch_id": BATCH_ID,
                "row_number": number,
                "company_id": observation["company_id"],
                "legal_name": observation["legal_name"],
                "source_url": observation["source_url"] if number == 1 else None,
                "source_url_sha256": None,
                "source_transport": "https",
                "claim_eligible": False,
                "category_guess": observation["category_guess"],
                "producer_statement_sha256": digest(observation["statement"].encode()),
                "producer_scope_note_sha256": digest(observation["eligibility_note"].encode()),
                "private_origin": {
                    "batch_id": BATCH_ID,
                    "file": "observations.jsonl",
                    "row_number": number,
                },
                "evidence_level": observation["evidence_level"],
                "source_rights_status": "unreviewed",
            })
        self.sources = [
            self._source(
                "COMPANY-ALPHA", self.observations[0]["source_url"],
                "company_owned", "exact_entity", "paraphrase_allowed",
            ),
            self._source(
                "COMPANY-BETA", self.observations[1]["source_url"],
                "third_party_public", "third_party", "quote_allowed",
            ),
        ]
        self.sources.sort(key=lambda row: row["source_binding_id"].encode("ascii"))
        (self.retained / "observations.jsonl").write_bytes(jsonl_bytes(self.observations))
        self._rewrite_manifest()
        self.public.write_bytes(jsonl_bytes(self.leads))
        self.companies.write_bytes(json_bytes({
            "schema_version": "operator-benefit-company-index-v1",
            "company_ids": ["COMPANY-ALPHA", "COMPANY-BETA"],
        }))
        self.registry.write_bytes(jsonl_bytes(self.sources))
        self.pins = self._pins()

    def _reset_fixture(self):
        if self.retained.exists() or self.retained.is_symlink():
            if self.retained.is_symlink():
                self.retained.unlink()
            else:
                import shutil
                shutil.rmtree(self.retained)
        self.retained.mkdir()
        self._write_fixture()

    def _rewrite_manifest(self, path="observations.jsonl"):
        raw = (self.retained / path).read_bytes()
        (self.retained / MANIFEST).write_bytes(json_bytes({
            "schema_version": "operator-benefit-retained-manifest-v1",
            "files": [{"path": path, "size": len(raw), "sha256": digest(raw)}],
        }))

    def _pins(self):
        return CustodyPins(
            retained_manifest_sha256=digest((self.retained / MANIFEST).read_bytes()),
            public_leads_sha256=digest(self.public.read_bytes()),
            company_index_sha256=digest(self.companies.read_bytes()),
            source_registry_sha256=digest(self.registry.read_bytes()),
        )

    def _load(self, **overrides):
        arguments = {
            "retained_batch_id": BATCH_ID,
            "pins": self.pins,
            "public_leads_path": self.public,
            "company_index_path": self.companies,
            "source_registry_path": self.registry,
        }
        arguments.update(overrides)
        retained_root = arguments.pop("retained_root", self.retained)
        return load_retained_custody(retained_root, **arguments)

    def assertRejected(self, reason, **overrides):
        with self.assertRaisesRegex(CustodyError, rf"^custody:{reason}$") as caught:
            self._load(**overrides)
        self.assertIsNone(caught.exception.__cause__)
        self.assertIsNone(caught.exception.__context__)
        return caught.exception

    def _write_leads(self):
        self.public.write_bytes(jsonl_bytes(self.leads))

    def _write_sources(self):
        for row in self.sources:
            unsigned = {key: value for key, value in row.items() if key != "record_digest"}
            row["record_digest"] = digest(canonical_json_bytes(unsigned))
        self.sources.sort(key=lambda row: row["source_binding_id"].encode("ascii"))
        self.registry.write_bytes(jsonl_bytes(self.sources))

    def test_loads_real_lead_shape_from_independent_authorities_pending_only(self):
        result = self._load()
        self.assertEqual([item.record_id for item in result.observations], [
            "synthetic-batch:1", "synthetic-batch:2",
        ])
        self.assertEqual([item.source_eligibility for item in result.observations], [
            "official_source_candidate", "operator_review_candidate",
        ])
        self.assertNotIn("authority", repr(result))
        self.assertNotIn("reviewed", repr(result))
        self.assertNotIn("Synthetic statement", repr(result))
        self.assertEqual(result.retained_manifest_sha256, self.pins.retained_manifest_sha256)
        self.assertEqual(result.public_leads_sha256, self.pins.public_leads_sha256)
        self.assertEqual(result.company_index_sha256, self.pins.company_index_sha256)
        self.assertEqual(result.source_registry_sha256, self.pins.source_registry_sha256)
        self.assertEqual(result.inventory_sha256, (("observations.jsonl", digest(
            (self.retained / "observations.jsonl").read_bytes()
        )),))

    def test_claim_eligible_true_remains_candidate_only_without_final_authority(self):
        self.leads[0]["claim_eligible"] = True
        self._write_leads()
        self.pins = self._pins()

        result = self._load()

        self.assertEqual(result.observations[0].source_eligibility, "official_source_candidate")
        self.assertNotIn("authority", repr(result))
        self.assertNotIn("approved", repr(result))

    def test_requires_exact_lowercase_pins_and_rejects_each_authority_mutation(self):
        with self.assertRaisesRegex(CustodyError, "^custody:custody-pin$"):
            CustodyPins("A" * 64, "b" * 64, "c" * 64, "d" * 64)

        targets = [
            (self.retained / MANIFEST, "retained-manifest-pin"),
            (self.public, "public-leads-pin"),
            (self.companies, "company-index-pin"),
            (self.registry, "source-registry-pin"),
        ]
        for path, reason in targets:
            with self.subTest(reason=reason):
                original = path.read_bytes()
                path.write_bytes(original + b" ")
                self.assertRejected(reason)
                path.write_bytes(original)

    def test_full_self_consistent_rewrite_is_rejected_by_frozen_external_pins(self):
        frozen = self.pins
        self.observations[0]["statement"] = "Synthetic rewritten statement."
        (self.retained / "observations.jsonl").write_bytes(jsonl_bytes(self.observations))
        self._rewrite_manifest()
        self.leads[0]["producer_statement_sha256"] = digest(
            self.observations[0]["statement"].encode()
        )
        self._write_leads()
        self.sources[0]["checked_at"] = "2026-11-25T00:00:01Z"
        self._write_sources()
        self.pins = frozen
        self.assertRejected("retained-manifest-pin")

    def test_rejects_independent_authority_files_under_retained_root(self):
        nested_public = self.retained / "public-leads.jsonl"
        nested_public.write_bytes(self.public.read_bytes())
        self.assertRejected("authority-layout", public_leads_path=nested_public)

    def test_selects_matching_batch_and_rejects_duplicate_or_missing_matching_origin(self):
        other = dict(self.leads[0])
        other["batch_id"] = "other-batch"
        other["private_origin"] = {
            "batch_id": "other-batch", "file": "observations.jsonl", "row_number": 1,
        }
        self.leads.insert(0, other)
        self._write_leads()
        self.pins = self._pins()
        self.assertEqual(len(self._load().observations), 2)

        self.leads.append(dict(self.leads[1]))
        self._write_leads()
        self.pins = self._pins()
        self.assertRejected("lead-binding")

        self._write_fixture()
        self.leads.pop()
        self._write_leads()
        self.pins = self._pins()
        self.assertRejected("lead-binding")

    def test_rejects_exact_inventory_manifest_and_row_order_drift(self):
        (self.retained / "observations.jsonl").unlink()
        self.assertRejected("unsafe-path")
        self._reset_fixture()

        (self.retained / "extra.txt").write_text("x", encoding="utf-8")
        self.assertRejected("inventory")
        (self.retained / "extra.txt").unlink()

        manifest = json.loads((self.retained / MANIFEST).read_bytes())
        manifest["files"].append(dict(manifest["files"][0]))
        (self.retained / MANIFEST).write_bytes(json_bytes(manifest))
        self.pins = self._pins()
        self.assertRejected("manifest-schema")

        self._write_fixture()
        self.observations.reverse()
        (self.retained / "observations.jsonl").write_bytes(jsonl_bytes(self.observations))
        self._rewrite_manifest()
        self.pins = self._pins()
        self.assertRejected("observation-order")

    def test_supports_complete_multi_file_private_inventory_and_rejects_reordering(self):
        note = self.retained / "private-note.txt"
        note.write_bytes(b"synthetic private inventory note\n")
        entries = []
        for name in ("observations.jsonl", "private-note.txt"):
            raw = (self.retained / name).read_bytes()
            entries.append({"path": name, "size": len(raw), "sha256": digest(raw)})
        (self.retained / MANIFEST).write_bytes(json_bytes({
            "schema_version": "operator-benefit-retained-manifest-v1",
            "files": entries,
        }))
        self.pins = self._pins()
        self.assertEqual(len(self._load().observations), 2)

        entries.reverse()
        (self.retained / MANIFEST).write_bytes(json_bytes({
            "schema_version": "operator-benefit-retained-manifest-v1",
            "files": entries,
        }))
        self.pins = self._pins()
        self.assertRejected("manifest-order")

    def test_supports_canonical_nested_files_and_rejects_extra_directories(self):
        nested = self.retained / "evidence" / "batch"
        nested.mkdir(parents=True)
        target = nested / "observations.jsonl"
        (self.retained / "observations.jsonl").replace(target)
        self._rewrite_manifest("evidence/batch/observations.jsonl")
        self.pins = self._pins()
        self.assertEqual(len(self._load().observations), 2)

        (self.retained / "undeclared-empty").mkdir()
        self.assertRejected("inventory")

        (self.retained / "undeclared-empty").rmdir()
        (self.retained / "evidence" / "extra-empty").mkdir()
        self.assertRejected("inventory")

    def test_supports_maximum_depth_declared_canonical_path(self):
        parts = [f"d{index:02d}" for index in range(63)]
        nested = self.retained.joinpath(*parts)
        nested.mkdir(parents=True)
        target = nested / "observations.jsonl"
        (self.retained / "observations.jsonl").replace(target)
        self._rewrite_manifest("/".join(parts + ["observations.jsonl"]))
        self.pins = self._pins()

        self.assertEqual(len(self._load().observations), 2)

    def test_rejects_manifest_paths_beyond_explicit_component_bound(self):
        manifest = json.loads((self.retained / MANIFEST).read_bytes())
        manifest["files"][0]["path"] = "/".join(["d"] * 64 + ["observations.jsonl"])
        (self.retained / MANIFEST).write_bytes(json_bytes(manifest))
        self.pins = self._pins()

        self.assertRejected("manifest-path")

    def test_deep_undeclared_directory_rejects_without_recursion(self):
        paths = []
        current = self.retained / "undeclared"
        try:
            for _ in range(1_100):
                current.mkdir()
                paths.append(current)
                current = current / "d"
            self.assertRejected("inventory")
        finally:
            for path in reversed(paths):
                path.rmdir()

    def test_wide_inventory_is_streamed_and_scan_is_bounded(self):
        import scripts.operator_benefits.custody as custody

        for index in range(100):
            (self.retained / f"undeclared-{index:03d}").write_bytes(b"x")
        real_scandir = os.scandir
        yielded = 0
        case = self

        def counted_scandir(fd):
            iterator = real_scandir(fd)

            class Counted:
                def __enter__(self):
                    iterator.__enter__()
                    return self

                def __exit__(self, *args):
                    return iterator.__exit__(*args)

                def __iter__(self):
                    return self

                def close(self):
                    iterator.close()

                def __next__(self):
                    nonlocal yielded
                    yielded += 1
                    if yielded > 34:
                        case.fail("inventory scan exceeded its explicit bound")
                    return next(iterator)

            return Counted()

        with mock.patch.object(custody.os, "scandir", side_effect=counted_scandir):
            self.assertRejected("inventory")
        self.assertGreater(yielded, 0)

    def test_inventory_rejection_closes_all_descriptors(self):
        if not Path("/proc/self/fd").is_dir():
            self.skipTest("requires procfs")
        nested = self.retained / "declared"
        nested.mkdir()
        (self.retained / "observations.jsonl").replace(nested / "observations.jsonl")
        self._rewrite_manifest("declared/observations.jsonl")
        (nested / "undeclared").write_bytes(b"x")
        self.pins = self._pins()
        before = len(list(Path("/proc/self/fd").iterdir()))

        for _ in range(10):
            self.assertRejected("inventory")

        self.assertLessEqual(len(list(Path("/proc/self/fd").iterdir())), before + 1)

    def test_rejects_absolute_parent_and_dot_manifest_paths(self):
        for path in ("/observations.jsonl", "../observations.jsonl", "nested/../observations.jsonl", "./observations.jsonl", "nested/./observations.jsonl"):
            with self.subTest(path=path):
                self._write_fixture()
                manifest = json.loads((self.retained / MANIFEST).read_bytes())
                manifest["files"][0]["path"] = path
                (self.retained / MANIFEST).write_bytes(json_bytes(manifest))
                self.pins = self._pins()
                self.assertRejected("manifest-path")

    def test_rejects_count_company_origin_statement_url_and_company_binding_drift(self):
        mutations = {
            "company_id": "COMPANY-BETA",
            "producer_statement_sha256": "0" * 64,
            "source_url": "https://official.example.test/other",
            "private_origin": {"batch_id": BATCH_ID, "file": "observations.jsonl", "row_number": 2},
            "row_number": 2,
        }
        for field, value in mutations.items():
            with self.subTest(field=field):
                self._write_fixture()
                self.leads[0][field] = value
                self._write_leads()
                self.pins = self._pins()
                self.assertRejected("lead-binding")

        self._write_fixture()
        self.leads[0]["source_url_sha256"] = "0" * 64
        self._write_leads()
        self.pins = self._pins()
        self.assertRejected("lead-binding")

        self._write_fixture()
        self.leads[0]["unknown"] = True
        self._write_leads()
        self.pins = self._pins()
        self.assertRejected("lead-schema")

    def test_duplicate_json_keys_and_manifest_aggregate_preflight_are_rejected(self):
        self.public.write_bytes(b'{"batch_id":"a","batch_id":"b"}\n')
        self.pins = self._pins()
        self.assertRejected("json")

        self._write_fixture()
        entries = [
            {"path": name, "size": 200_000, "sha256": "0" * 64}
            for name in ("a.bin", "b.bin", "c.bin", "observations.jsonl")
        ]
        (self.retained / MANIFEST).write_bytes(json_bytes({
            "schema_version": "operator-benefit-retained-manifest-v1", "files": entries,
        }))
        self.pins = self._pins()
        self.assertRejected("aggregate-bounds")

    def test_source_binding_is_company_and_url_only_and_pairings_are_exact(self):
        first = self.observations[0]
        first_source = next(row for row in self.sources if row["company_id"] == first["company_id"])
        self.assertEqual(
            expected_source_binding_id(first["company_id"], first["source_url"]),
            first_source["source_binding_id"],
        )
        official = self._source(
            first["company_id"], first["source_url"],
            "company_owned", "exact_entity", "quote_allowed",
        )
        self.assertEqual(
            classify_source_eligibility(official, first["company_id"], first["source_url"]),
            "official_source_candidate",
        )
        agency = dict(official, source_kind="public_agency", ownership_scope="public_agency_exact_record")
        self.assertEqual(
            classify_source_eligibility(agency, first["company_id"], first["source_url"]),
            "official_source_candidate",
        )
        third = dict(official, source_kind="third_party_public", ownership_scope="third_party")
        self.assertEqual(
            classify_source_eligibility(third, first["company_id"], first["source_url"]),
            "operator_review_candidate",
        )
        for source_kind, scope in [
            ("company_owned", "public_agency_exact_record"),
            ("public_agency", "exact_entity"),
        ]:
            self.assertIsNone(classify_source_eligibility(
                dict(official, source_kind=source_kind, ownership_scope=scope),
                first["company_id"], first["source_url"],
            ))
        for scope in ("group_only", "unresolved"):
            self.assertIsNone(classify_source_eligibility(
                dict(official, ownership_scope=scope), first["company_id"], first["source_url"]
            ))
        for rights in ("discovery_only", "prohibited"):
            self.assertIsNone(classify_source_eligibility(
                dict(official, rights_status=rights), first["company_id"], first["source_url"]
            ))

    def test_registry_schema_digest_timestamp_url_and_binding_are_strict(self):
        cases = [
            (lambda row: row.update(extra=True), "source-schema", False),
            (lambda row: row.update(record_digest="0" * 64), "source-digest", True),
            (lambda row: row.update(checked_at="2026-02-30T00:00:00Z"), "timestamp", False),
            (lambda row: row.update(url="https://bad_host.example/path"), "url", False),
            (lambda row: row.update(company_id="COMPANY-BETA"), "source-binding", False),
        ]
        for mutate, reason, preserve_digest in cases:
            with self.subTest(reason=reason):
                self._write_fixture()
                row = next(item for item in self.sources if item["company_id"] == "COMPANY-ALPHA")
                mutate(row)
                if preserve_digest:
                    self.registry.write_bytes(jsonl_bytes(self.sources))
                else:
                    self._write_sources()
                self.pins = self._pins()
                self.assertRejected(reason)

    def test_rejects_noncanonical_binding_id_on_unrelated_registry_row(self):
        unrelated = self._source(
            "COMPANY-UNRELATED", "https://unrelated.example.test/source",
            "third_party_public", "third_party", "paraphrase_allowed",
        )
        unrelated["source_binding_id"] = "SRC-ARBITRARY"
        unsigned = {key: value for key, value in unrelated.items() if key != "record_digest"}
        unrelated["record_digest"] = digest(canonical_json_bytes(unsigned))
        self.sources.append(unrelated)
        self._write_sources()
        self.pins = self._pins()

        self.assertRejected("source-binding")

    def test_nested_parent_leaf_symlink_hardlink_and_fifo_are_rejected(self):
        linked_root = self.base / "linked-retained"
        linked_root.symlink_to(self.retained, target_is_directory=True)
        self.assertRejected("unsafe-root", retained_root=linked_root)

        outside = self.base / "outside"
        outside.mkdir()
        (outside / "observations.jsonl").write_bytes(jsonl_bytes(self.observations))
        (self.retained / "observations.jsonl").unlink()
        (self.retained / "nested").symlink_to(outside, target_is_directory=True)
        raw = (outside / "observations.jsonl").read_bytes()
        (self.retained / MANIFEST).write_bytes(json_bytes({
            "schema_version": "operator-benefit-retained-manifest-v1",
            "files": [{"path": "nested/observations.jsonl", "size": len(raw), "sha256": digest(raw)}],
        }))
        self.pins = self._pins()
        self.assertRejected("unsafe-path")

        self._reset_fixture()
        target = self.retained / "observations.jsonl"
        saved = self.base / "saved-observations.jsonl"
        target.rename(saved)
        target.symlink_to(saved)
        self.assertRejected("unsafe-path")

        self._reset_fixture()
        os.link(self.retained / "observations.jsonl", self.base / "hardlink")
        self.assertRejected("hard-link")

        self._reset_fixture()
        target = self.retained / "observations.jsonl"
        target.chmod(0o666)
        self.assertRejected("unsafe-mode")

        if hasattr(os, "mkfifo"):
            self._reset_fixture()
            (self.retained / "observations.jsonl").unlink()
            os.mkfifo(self.retained / "observations.jsonl")
            self.assertRejected("non-regular")

    def test_actual_read_growth_race_is_rejected(self):
        import scripts.operator_benefits.custody as custody
        real_read = os.read
        injected = False

        def growing_read(fd, amount):
            nonlocal injected
            try:
                target = os.readlink(f"/proc/self/fd/{fd}")
            except OSError:
                target = ""
            if not injected and target.endswith("/observations.jsonl"):
                injected = True
                writer = os.open(f"/proc/self/fd/{fd}", os.O_WRONLY | os.O_APPEND)
                try:
                    os.write(writer, b"x")
                finally:
                    os.close(writer)
            return real_read(fd, amount)

        with mock.patch.object(custody.os, "read", side_effect=growing_read):
            self.assertRejected("file-changed")
        self.assertTrue(injected)

    def test_actual_path_replacement_race_is_rejected(self):
        import scripts.operator_benefits.custody as custody
        real_read = os.read
        injected = False

        def replacing_read(fd, amount):
            nonlocal injected
            try:
                target = os.readlink(f"/proc/self/fd/{fd}")
            except OSError:
                target = ""
            if not injected and target.endswith("/observations.jsonl"):
                injected = True
                replacement = self.retained / "replacement.jsonl"
                replacement.write_bytes((self.retained / "observations.jsonl").read_bytes())
                os.replace(replacement, self.retained / "observations.jsonl")
            return real_read(fd, amount)

        with mock.patch.object(custody.os, "read", side_effect=replacing_read):
            self.assertRejected("file-changed")
        self.assertTrue(injected)

    def test_lone_surrogate_observation_text_is_sanitized(self):
        self.observations[0]["statement"] = "SECRET_CONTENT_SENTINEL\ud800"
        raw = (json.dumps(self.observations[0], sort_keys=True, separators=(",", ":")) + "\n").encode()
        raw += jsonl_bytes(self.observations[1:])
        (self.retained / "observations.jsonl").write_bytes(raw)
        self._rewrite_manifest()
        self.pins = self._pins()

        self._assert_sanitized_failure("observation-schema")

    def test_unicode_scalar_url_is_accepted_and_bound_deterministically(self):
        url = "https://official.example.test/café/복지?q=유급"
        self.observations[0]["source_url"] = url
        self.leads[0]["source_url"] = url
        self.sources[0] = self._source(
            "COMPANY-ALPHA", url, "company_owned", "exact_entity", "paraphrase_allowed"
        )
        self._write_sources()
        (self.retained / "observations.jsonl").write_bytes(jsonl_bytes(self.observations))
        self._rewrite_manifest()
        self._write_leads()
        self.pins = self._pins()

        result = self._load()

        self.assertEqual(result.observations[0].source_url, url)
        self.assertEqual(
            result.observations[0].source_binding_id,
            expected_source_binding_id("COMPANY-ALPHA", url),
        )
        self.assertEqual(
            expected_source_binding_id("COMPANY-ALPHA", url),
            "SRC-D069443500BFB24F125D5FFD8C9F981A",
        )

    def test_lone_surrogate_url_is_sanitized_and_schema_helper_is_total(self):
        url = "https://official.example.test/SECRET_CONTENT_SENTINEL\ud800"
        with self.assertRaisesRegex(SchemaError, "^url$") as caught:
            require_https_url(url)
        self.assertIsNone(caught.exception.__cause__)
        self.assertIsNone(caught.exception.__context__)

        self.observations[0]["source_url"] = url
        raw = (json.dumps(self.observations[0], sort_keys=True, separators=(",", ":")) + "\n").encode()
        raw += jsonl_bytes(self.observations[1:])
        (self.retained / "observations.jsonl").write_bytes(raw)
        self._rewrite_manifest()
        self.pins = self._pins()

        self._assert_sanitized_failure("url")

    def test_https_authority_grammar_matrix(self):
        for label, authority, accepted in HTTPS_AUTHORITY_CASES:
            with self.subTest(label=label):
                url = f"https://{authority}/café/복지?q=유급"
                if accepted:
                    self.assertEqual(require_https_url(url), url)
                    self.assertRegex(
                        expected_source_binding_id("COMPANY-ALPHA", url),
                        r"^SRC-[0-9A-F]{32}$",
                    )
                    continue
                with self.assertRaisesRegex(SchemaError, "^url$") as caught:
                    require_https_url(url)
                self.assertIsNone(caught.exception.__cause__)
                self.assertIsNone(caught.exception.__context__)

    def test_custody_enforces_https_authority_grammar_matrix(self):
        for label, authority, accepted in HTTPS_AUTHORITY_CASES:
            with self.subTest(label=label):
                self._write_fixture()
                url = f"https://{authority}/café/복지?q=유급"
                self.observations[0]["source_url"] = url
                self.leads[0]["source_url"] = url
                self.sources[0] = self._source(
                    "COMPANY-ALPHA", url,
                    "company_owned", "exact_entity", "paraphrase_allowed",
                )
                self._write_sources()
                (self.retained / "observations.jsonl").write_bytes(jsonl_bytes(self.observations))
                self._rewrite_manifest()
                self._write_leads()
                self.pins = self._pins()

                if accepted:
                    result = self._load()
                    self.assertEqual(result.observations[0].source_url, url)
                else:
                    self._assert_sanitized_failure("url")

    def test_descriptor_cleanup_after_success_and_failures(self):
        if not Path("/proc/self/fd").is_dir():
            self.skipTest("requires procfs")
        before = len(list(Path("/proc/self/fd").iterdir()))
        for _ in range(10):
            self._load()
        after_success = len(list(Path("/proc/self/fd").iterdir()))
        self.assertLessEqual(after_success, before + 1)
        bad = CustodyPins(
            self.pins.retained_manifest_sha256,
            "0" * 64,
            self.pins.company_index_sha256,
            self.pins.source_registry_sha256,
        )
        for _ in range(10):
            self.assertRejected("public-leads-pin", pins=bad)
        after_failure = len(list(Path("/proc/self/fd").iterdir()))
        self.assertLessEqual(after_failure, before + 1)

    def test_all_error_chains_and_tracebacks_are_content_free(self):
        secret_root = self.base / "SECRET_PATH_SENTINEL"
        self.retained.rename(secret_root)
        self.retained = secret_root
        cases = []

        self.public.write_bytes(b"{SECRET_CONTENT_SENTINEL\n")
        self.pins = self._pins()
        cases.append(("json", {}))

        for expected, overrides in cases:
            with self.subTest(expected=expected):
                with self.assertRaises(CustodyError) as caught:
                    self._load(**overrides)
                exc = caught.exception
                rendered = "".join(traceback.format_exception(exc))
                self.assertEqual(str(exc), f"custody:{expected}")
                self.assertIsNone(exc.__cause__)
                self.assertIsNone(exc.__context__)
                self.assertNotIn("SECRET_CONTENT_SENTINEL", rendered)
                self.assertNotIn("SECRET_PATH_SENTINEL", rendered)

        self._write_fixture()
        self.public.write_bytes(b"\xff\n")
        self.pins = self._pins()
        self._assert_sanitized_failure("utf8")

        self._write_fixture()
        self.observations[0]["source_url"] = "https://bad_host.SECRET_CONTENT_SENTINEL/path"
        (self.retained / "observations.jsonl").write_bytes(jsonl_bytes(self.observations))
        self._rewrite_manifest()
        self.pins = self._pins()
        self._assert_sanitized_failure("url")

        self._write_fixture()
        self.sources[0]["checked_at"] = "SECRET_CONTENT_SENTINEL"
        self._write_sources()
        self.pins = self._pins()
        self._assert_sanitized_failure("timestamp")

        missing = self.base / "SECRET_MISSING_SENTINEL"
        self._assert_sanitized_failure("unsafe-root", retained_root=missing)
        self._assert_sanitized_failure("unsafe-path", public_leads_path=missing)

    def _assert_sanitized_failure(self, expected, retained_root=None, **overrides):
        caught = None
        try:
            if retained_root is None:
                self._load(**overrides)
            else:
                arguments = {
                    "retained_batch_id": BATCH_ID,
                    "pins": self.pins,
                    "public_leads_path": self.public,
                    "company_index_path": self.companies,
                    "source_registry_path": self.registry,
                }
                arguments.update(overrides)
                load_retained_custody(retained_root, **arguments)
        except CustodyError as exc:
            caught = exc
            rendered = "".join(traceback.format_exception(exc))
        else:
            self.fail("expected custody rejection")
        self.assertEqual(str(caught), f"custody:{expected}")
        self.assertIsNone(caught.__cause__)
        self.assertIsNone(caught.__context__)
        for sentinel in ("SECRET_CONTENT_SENTINEL", "SECRET_PATH_SENTINEL", "SECRET_MISSING_SENTINEL"):
            self.assertNotIn(sentinel, rendered)


if __name__ == "__main__":
    unittest.main()


class PriorityV3PinTests(unittest.TestCase):
    def test_all_shards_and_independent_pins_are_required(self):
        from scripts.operator_benefits.custody import V3AuthorityInputs, V3ShardInputs
        shards = tuple(V3ShardInputs(f'{i:02}', '/private/package', 'a'*64, 'b'*64) for i in range(10))
        V3AuthorityInputs('/private/selection', 'c'*64, '/private/registry', 'd'*64, shards)
        for invalid in (shards[:-1], shards[:-1] + (shards[0],)):
            with self.assertRaises(CustodyError):
                V3AuthorityInputs('/private/selection', 'c'*64, '/private/registry', 'd'*64, invalid)
        with self.assertRaises(CustodyError):
            V3ShardInputs('00', '/private/package', 'a'*64, 'B'*64)
        with self.assertRaises(CustodyError):
            V3AuthorityInputs('/private/selection', 'c'*64, '/private/registry', 'D'*64, shards)
