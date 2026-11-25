import hashlib
import json
import os
from pathlib import Path
import shutil
import tempfile
import unittest

from scripts.operator_benefits.custody import CustodyError, load_retained_custody
from scripts.operator_benefits.schema import (
    canonical_json_bytes,
    classify_source_authority,
)


FIXTURE = Path(__file__).resolve().parents[1] / "fixtures" / "operator-benefits"
MANIFEST = "retained-manifest.json"


def _json_load(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def _write_json(path: Path, value) -> None:
    path.write_bytes(canonical_json_bytes(value) + b"\n")


def _rehash_manifest(root: Path, *, order=None) -> None:
    manifest = _json_load(root / MANIFEST)
    entries = []
    names = order or [entry["path"] for entry in manifest["files"]]
    for name in names:
        data = (root / name).read_bytes()
        entries.append({"path": name, "size": len(data), "sha256": hashlib.sha256(data).hexdigest()})
    manifest["files"] = entries
    _write_json(root / MANIFEST, manifest)


def _registry_rows(root: Path):
    return [json.loads(line) for line in (root / "source-registry.jsonl").read_text(encoding="utf-8").splitlines()]


def _write_registry(root: Path, rows) -> None:
    for row in rows:
        unsigned = {key: value for key, value in row.items() if key != "record_digest"}
        row["record_digest"] = hashlib.sha256(canonical_json_bytes(unsigned)).hexdigest()
    (root / "source-registry.jsonl").write_bytes(
        b"".join(canonical_json_bytes(row) + b"\n" for row in rows)
    )
    _rehash_manifest(root)


class CustodyCase(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / "retained"
        shutil.copytree(FIXTURE, self.root)

    def tearDown(self):
        self.temp.cleanup()

    def assertRejected(self, reason: str, root=None, **kwargs):
        with self.assertRaisesRegex(CustodyError, rf"^custody:{reason}$") as caught:
            load_retained_custody(root or self.root, **kwargs)
        text = str(caught.exception)
        self.assertNotIn(str(self.root), text)
        self.assertLessEqual(len(text), 80)

    def test_loads_exact_inventory_and_returns_safe_digest_bindings(self):
        result = load_retained_custody(self.root)
        self.assertEqual([item.record_id for item in result.observations], ["synthetic-batch:1", "synthetic-batch:2"])
        self.assertEqual([item.authority for item in result.observations], ["official_source_reviewed", "operator_reviewed"])
        self.assertEqual(len(result.source_registry_sha256), 64)
        self.assertEqual(
            [record.record_digest for record in result.source_records],
            [item.source_record_digest for item in result.observations],
        )
        self.assertNotIn("synthetic employees", repr(result))
        self.assertNotIn(str(self.root), repr(result))

    def test_rejects_missing_extra_replaced_duplicate_and_reordered_inventory(self):
        (self.root / "observations.jsonl").unlink()
        self.assertRejected("inventory")

        shutil.rmtree(self.root)
        shutil.copytree(FIXTURE, self.root)
        (self.root / "unlisted.json").write_text("{}", encoding="utf-8")
        self.assertRejected("inventory")

        shutil.rmtree(self.root)
        shutil.copytree(FIXTURE, self.root)
        replaced = bytearray((self.root / "observations.jsonl").read_bytes())
        replaced[0] = ord("[")
        (self.root / "observations.jsonl").write_bytes(replaced)
        self.assertRejected("file-digest")

        shutil.rmtree(self.root)
        shutil.copytree(FIXTURE, self.root)
        manifest = _json_load(self.root / MANIFEST)
        manifest["files"].append(dict(manifest["files"][0]))
        _write_json(self.root / MANIFEST, manifest)
        self.assertRejected("manifest-schema")

        shutil.rmtree(self.root)
        shutil.copytree(FIXTURE, self.root)
        manifest = _json_load(self.root / MANIFEST)
        manifest["files"] = list(reversed(manifest["files"]))
        _write_json(self.root / MANIFEST, manifest)
        self.assertRejected("manifest-order")

    def test_rejects_manifest_shape_version_bounds_and_unsafe_paths(self):
        cases = [
            ({"schema_version": "wrong", "files": []}, "manifest-schema"),
            ({"schema_version": "operator-benefit-retained-manifest-v1", "files": []}, "manifest-bounds"),
        ]
        for value, reason in cases:
            with self.subTest(reason=reason):
                shutil.rmtree(self.root)
                shutil.copytree(FIXTURE, self.root)
                _write_json(self.root / MANIFEST, value)
                self.assertRejected(reason)

        unsafe = ["", ".", "../escape", "/absolute", "a/./b", "a//b", "caf\x00.json"]
        for name in unsafe:
            with self.subTest(name=repr(name)):
                shutil.rmtree(self.root)
                shutil.copytree(FIXTURE, self.root)
                manifest = _json_load(self.root / MANIFEST)
                manifest["files"][0]["path"] = name
                _write_json(self.root / MANIFEST, manifest)
                self.assertRejected("manifest-path")

    def test_rejects_symlinked_root_parent_leaf_hardlink_fifo_and_nested_escape(self):
        parent_link = Path(self.temp.name) / "linked-root"
        parent_link.symlink_to(self.root, target_is_directory=True)
        self.assertRejected("unsafe-root", root=parent_link)

        shutil.rmtree(self.root)
        shutil.copytree(FIXTURE, self.root)
        target = self.root / "observations.jsonl"
        backup = self.root / "observations-real.jsonl"
        target.rename(backup)
        target.symlink_to(backup.name)
        self.assertRejected("inventory")

        shutil.rmtree(self.root)
        shutil.copytree(FIXTURE, self.root)
        outside_link = Path(self.temp.name) / "linked-copy"
        os.link(self.root / "observations.jsonl", outside_link)
        self.assertRejected("hard-link")

        if hasattr(os, "mkfifo"):
            shutil.rmtree(self.root)
            shutil.copytree(FIXTURE, self.root)
            (self.root / "observations.jsonl").unlink()
            os.mkfifo(self.root / "observations.jsonl")
            self.assertRejected("inventory")

        shutil.rmtree(self.root)
        shutil.copytree(FIXTURE, self.root)
        nested = self.root / "nested"
        nested.mkdir()
        (nested / "escape").symlink_to(Path("..") / "observations.jsonl")
        manifest = _json_load(self.root / MANIFEST)
        manifest["files"][3]["path"] = "nested/escape"
        manifest["files"] = sorted(manifest["files"], key=lambda item: item["path"].encode("ascii"))
        _write_json(self.root / MANIFEST, manifest)
        self.assertRejected("manifest-schema")

    def test_rejects_declared_and_actual_file_or_cumulative_byte_overflow_before_parse(self):
        manifest = _json_load(self.root / MANIFEST)
        manifest["files"][0]["size"] = 262145
        _write_json(self.root / MANIFEST, manifest)
        self.assertRejected("file-bounds")

        shutil.rmtree(self.root)
        shutil.copytree(FIXTURE, self.root)
        with (self.root / "observations.jsonl").open("ab") as stream:
            stream.write(b" " * 262145)
        _rehash_manifest(self.root)
        self.assertRejected("file-bounds")

        shutil.rmtree(self.root)
        shutil.copytree(FIXTURE, self.root)
        manifest = _json_load(self.root / MANIFEST)
        for entry in manifest["files"]:
            entry["size"] = 262144
        _write_json(self.root / MANIFEST, manifest)
        self.assertRejected("aggregate-bounds")

    def test_rejects_duplicate_json_keys_invalid_utf8_and_exact_schema_drift(self):
        (self.root / "company-index.json").write_bytes(
            b'{"schema_version":"operator-benefit-company-index-v1","schema_version":"operator-benefit-company-index-v1","company_ids":[]}\n'
        )
        _rehash_manifest(self.root)
        self.assertRejected("json")

        shutil.rmtree(self.root)
        shutil.copytree(FIXTURE, self.root)
        (self.root / "observations.jsonl").write_bytes(b"\xff\n")
        _rehash_manifest(self.root)
        self.assertRejected("utf8")

        shutil.rmtree(self.root)
        shutil.copytree(FIXTURE, self.root)
        index = _json_load(self.root / "company-index.json")
        index["extra"] = True
        _write_json(self.root / "company-index.json", index)
        _rehash_manifest(self.root)
        self.assertRejected("company-index-schema")

    def test_rejects_company_membership_duplicate_unknown_and_order_drift(self):
        index = _json_load(self.root / "company-index.json")
        index["company_ids"].append(index["company_ids"][0])
        _write_json(self.root / "company-index.json", index)
        _rehash_manifest(self.root)
        self.assertRejected("company-index-order")

        shutil.rmtree(self.root)
        shutil.copytree(FIXTURE, self.root)
        rows = (self.root / "observations.jsonl").read_text(encoding="utf-8").splitlines()
        row = json.loads(rows[0])
        row["company_id"] = "COMPANY-UNKNOWN"
        rows[0] = canonical_json_bytes(row).decode()
        (self.root / "observations.jsonl").write_text("\n".join(rows) + "\n", encoding="utf-8")
        _rehash_manifest(self.root)
        self.assertRejected("company-membership")

        shutil.rmtree(self.root)
        shutil.copytree(FIXTURE, self.root)
        rows = (self.root / "observations.jsonl").read_text(encoding="utf-8").splitlines()
        (self.root / "observations.jsonl").write_text("\n".join(reversed(rows)) + "\n", encoding="utf-8")
        _rehash_manifest(self.root)
        self.assertRejected("observation-order")

    def test_rejects_row_count_duplicate_record_id_and_public_lead_binding_drift(self):
        leads = (self.root / "public-leads.jsonl").read_text(encoding="utf-8").splitlines()
        (self.root / "public-leads.jsonl").write_text(leads[0] + "\n", encoding="utf-8")
        _rehash_manifest(self.root)
        self.assertRejected("lead-count")

        mutations = {
            "private_origin": "other.jsonl:1",
            "producer_statement_sha256": "0" * 64,
            "source_url": "https://official.example.test/other",
            "company_id": "COMPANY-BETA",
            "row_number": 2,
        }
        for field, value in mutations.items():
            with self.subTest(field=field):
                shutil.rmtree(self.root)
                shutil.copytree(FIXTURE, self.root)
                rows = (self.root / "public-leads.jsonl").read_text(encoding="utf-8").splitlines()
                row = json.loads(rows[0])
                row[field] = value
                if field == "source_url":
                    row["source_url_sha256"] = hashlib.sha256(value.encode()).hexdigest()
                rows[0] = canonical_json_bytes(row).decode()
                (self.root / "public-leads.jsonl").write_text("\n".join(rows) + "\n", encoding="utf-8")
                _rehash_manifest(self.root)
                self.assertRejected("lead-binding")

    def test_rejects_self_consistent_statement_tamper_and_cross_company_registry_rebinding(self):
        observations = (self.root / "observations.jsonl").read_text(encoding="utf-8").splitlines()
        row = json.loads(observations[0])
        row["statement"] = "SECRET_SENTINEL changed content."
        observations[0] = canonical_json_bytes(row).decode()
        (self.root / "observations.jsonl").write_text("\n".join(observations) + "\n", encoding="utf-8")
        leads = (self.root / "public-leads.jsonl").read_text(encoding="utf-8").splitlines()
        lead = json.loads(leads[0])
        lead["producer_statement_sha256"] = hashlib.sha256(row["statement"].encode()).hexdigest()
        leads[0] = canonical_json_bytes(lead).decode()
        (self.root / "public-leads.jsonl").write_text("\n".join(leads) + "\n", encoding="utf-8")
        _rehash_manifest(self.root)
        self.assertRejected("source-binding")

        shutil.rmtree(self.root)
        shutil.copytree(FIXTURE, self.root)
        rows = _registry_rows(self.root)
        rows[0]["company_id"] = "COMPANY-BETA"
        _write_registry(self.root, rows)
        self.assertRejected("source-binding")

    def test_rejects_malformed_urls_private_origin_and_statement_digest_bytes(self):
        url_cases = [
            "http://official.example.test/benefits",
            "https://user:pass@official.example.test/benefits",
            "https://official.example.test/benefits#fragment",
            "https://localhost/benefits",
            "https://127.0.0.1/benefits",
            "https://bad_host.example/benefits",
        ]
        for value in url_cases:
            with self.subTest(value=value):
                shutil.rmtree(self.root)
                shutil.copytree(FIXTURE, self.root)
                rows = (self.root / "observations.jsonl").read_text(encoding="utf-8").splitlines()
                row = json.loads(rows[0]); row["source_url"] = value
                rows[0] = canonical_json_bytes(row).decode()
                (self.root / "observations.jsonl").write_text("\n".join(rows) + "\n", encoding="utf-8")
                _rehash_manifest(self.root)
                self.assertRejected("url")

        shutil.rmtree(self.root)
        shutil.copytree(FIXTURE, self.root)
        rows = (self.root / "public-leads.jsonl").read_text(encoding="utf-8").splitlines()
        row = json.loads(rows[0]); row["private_origin"] = "/private/SECRET_SENTINEL"
        rows[0] = canonical_json_bytes(row).decode()
        (self.root / "public-leads.jsonl").write_text("\n".join(rows) + "\n", encoding="utf-8")
        _rehash_manifest(self.root)
        self.assertRejected("lead-binding")

    def test_source_registry_exact_fields_digest_order_timestamp_and_enums(self):
        mutations = [
            (lambda rows: rows[0].update(extra=True), "source-schema"),
            (lambda rows: rows[0].update(record_digest="A" * 64), "source-digest"),
            (lambda rows: rows[0].update(checked_at="2026-11-25T00:00:00+00:00"), "timestamp"),
            (lambda rows: rows[0].update(checked_at="2026-02-30T00:00:00Z"), "timestamp"),
            (lambda rows: rows[0].update(ownership_scope="official"), "source-schema"),
            (lambda rows: rows[0].update(rights_status="allowed"), "source-schema"),
        ]
        for mutate, reason in mutations:
            with self.subTest(reason=reason):
                shutil.rmtree(self.root)
                shutil.copytree(FIXTURE, self.root)
                rows = _registry_rows(self.root)
                mutate(rows)
                if reason not in {"source-digest"}:
                    _write_registry(self.root, rows)
                else:
                    (self.root / "source-registry.jsonl").write_bytes(
                        b"".join(canonical_json_bytes(row) + b"\n" for row in rows)
                    )
                    _rehash_manifest(self.root)
                self.assertRejected(reason)

        shutil.rmtree(self.root)
        shutil.copytree(FIXTURE, self.root)
        rows = _registry_rows(self.root)
        _write_registry(self.root, list(reversed(rows)))
        self.assertRejected("source-order")

        shutil.rmtree(self.root)
        shutil.copytree(FIXTURE, self.root)
        rows = _registry_rows(self.root)
        rows[1]["source_binding_id"] = rows[0]["source_binding_id"]
        _write_registry(self.root, rows)
        self.assertRejected("source-order")

    def test_nonpublishable_registry_binding_loads_without_conferring_authority(self):
        rows = _registry_rows(self.root)
        rows[0]["ownership_scope"] = "group_only"
        rows[0]["rights_status"] = "discovery_only"
        _write_registry(self.root, rows)
        result = load_retained_custody(self.root)
        self.assertIsNone(result.observations[0].authority)

    def test_authority_classification_is_fail_closed(self):
        official, third_party = _registry_rows(self.root)
        self.assertEqual(
            classify_source_authority(official, official["company_id"], official["url"]),
            "official_source_reviewed",
        )
        self.assertEqual(
            classify_source_authority(third_party, third_party["company_id"], third_party["url"]),
            "operator_reviewed",
        )
        for scope in ("group_only", "unresolved"):
            record = dict(official, ownership_scope=scope)
            self.assertIsNone(classify_source_authority(record, record["company_id"], record["url"]))
        for rights in ("discovery_only", "prohibited"):
            record = dict(official, rights_status=rights)
            self.assertIsNone(classify_source_authority(record, record["company_id"], record["url"]))
        self.assertIsNone(classify_source_authority(official, "COMPANY-BETA", official["url"]))
        self.assertIsNone(classify_source_authority(official, official["company_id"], third_party["url"]))

    def test_failure_and_repr_never_expose_retained_content_or_paths(self):
        rows = (self.root / "observations.jsonl").read_text(encoding="utf-8").splitlines()
        row = json.loads(rows[0]); row["statement"] = "SECRET_SENTINEL_PRIVATE_STATEMENT"
        rows[0] = canonical_json_bytes(row).decode()
        (self.root / "observations.jsonl").write_text("\n".join(rows) + "\n", encoding="utf-8")
        _rehash_manifest(self.root)
        with self.assertRaises(CustodyError) as caught:
            load_retained_custody(self.root)
        rendered = repr(caught.exception) + str(caught.exception)
        self.assertNotIn("SECRET_SENTINEL", rendered)
        self.assertNotIn(str(self.root), rendered)


if __name__ == "__main__":
    unittest.main()
