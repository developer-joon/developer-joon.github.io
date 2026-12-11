import argparse
import contextlib
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

from scripts.data_atlas.collect import (
    AdapterContext,
    CollectionError,
    HTTPStatusError,
    TransientCollectionError,
    _load_registry,
    _rename_noreplace,
    _remove_owned_directory,
    _staged_tree_inventory,
    collect,
    main,
    retry_page,
)


SERVICE = "company-employment"
VERSION = "2026-12-05"
SECRET = "SENTINEL-API-KEY"


def seal():
    return {
        "requestPath": "data/data-atlas/source-reviews/source-a.request.json",
        "requestSha256": "a" * 64,
        "snapshotSha256": "b" * 64,
        "decisionSha256": "c" * 64,
        "reviewerActor": "reviewer",
        "decidedAt": "2026-12-05T00:00:00Z",
        "reviewRuleVersion": "r1",
        "permissions": {"storeRaw": True, "quote": True, "summarize": True, "normalize": True, "derive": False, "redistribute": False},
        "terms": {"url": "https://terms.example.go.kr/v1", "observedAt": "2026-12-04T00:00:00Z", "bodySha256": "d" * 64},
        "attribution": "Agency",
        "notes": None,
    }


def source(status: str = "approved", credential: str | None = "DATA_ATLAS_KEY", extra=None):
    value = {
        "sourceId": "source-a",
        "service": SERVICE,
        "officialDatasetId": "dataset-a",
        "provider": "Agency",
        "canonicalDocumentUrl": "https://docs.example.go.kr/data",
        "endpoints": [{"url": "https://api.example.go.kr/v1", "credentialEnv": credential, "maxRequestsPerMinute": 60, "maxPageSize": 100}],
        "collection": {"pagination": "page", "closure": "total-count", "retryableStatuses": [429, 500, 503]},
        "license": {"type": "terms", "termsUrl": "https://terms.example.go.kr/v1", "attribution": "Agency", "rawRetentionDays": 30, "correctionUrl": None},
        "status": status,
        "reviewSeal": None if status == "research" else seal(),
    }
    if extra:
        value.update(extra)
    return value


class Adapter:
    def __init__(self, fail=None, page_count=1, row_count=2, source_total=2, closure=True,
                 candidate_record_count=None):
        self.fail = fail
        self.page_count = page_count
        self.row_count = row_count
        self.source_total = source_total
        self.closure = closure
        self.candidate_record_count = row_count if candidate_record_count is None else candidate_record_count
        self.modes = []
        self.normalized = []
        self.contexts = []

    def fixture(self, context):
        self.modes.append("fixture")
        self.contexts.append(context)
        return self._raw()

    def live(self, context):
        self.modes.append("live")
        self.contexts.append(context)
        return self._raw()

    def _raw(self):
        if self.fail:
            raise self.fail
        return {
            "rawPayloads": [{"content": b'{"rows":[1,2]}', "sourceId": "source-a", "pageIdentity": "1", "rowCount": 2}],
            "pageCount": self.page_count,
            "rowCount": self.row_count,
            "candidateRecordCount": self.candidate_record_count,
            "sources": [{"sourceId": "source-a", "declaredTotal": self.source_total, "rowCount": self.row_count,
                         "pageCount": self.page_count, "paginationClosure": self.closure,
                         "pageIdentities": ["1"] if self.page_count == 1 else [str(i) for i in range(self.page_count)]}],
        }

    def normalize(self, raw_result, context):
        self.normalized.append(raw_result)
        records = [{"id": index} for index in range(1, self.candidate_record_count + 1)]
        body = (json.dumps(records, separators=(",", ":")) + "\n").encode()
        return [{"path": "records.json", "bytes": body, "rows": self.candidate_record_count}]


class CollectorTests(unittest.TestCase):
    def setUp(self):
        scratch = Path(os.environ.get("TMPDIR", "/tmp")).resolve()
        self.base = Path(tempfile.mkdtemp(prefix="atlas-task7-", dir=scratch))
        os.chmod(self.base, 0o700)
        self.repo = Path(__file__).resolve().parents[2]
        self.registry = self.base / "registry.json"
        self.run = self.base / "run"
        self.raw = self.run / "raw"
        self.candidate_parent = scratch / "data-atlas-candidates" / SERVICE
        self.candidate = self.candidate_parent / VERSION
        self.receipt = self.run / "collection-receipt.json"
        self.run.mkdir(mode=0o700)
        self.raw.mkdir(mode=0o700)
        (self.raw / SERVICE).mkdir(mode=0o700)
        self.candidate_parent.mkdir(parents=True, exist_ok=True)
        os.chmod(scratch / "data-atlas-candidates", 0o700)
        os.chmod(self.candidate_parent, 0o700)
        shutil.rmtree(self.candidate, ignore_errors=True)
        self.write_registry([source()])

    def tearDown(self):
        shutil.rmtree(self.base, ignore_errors=True)
        shutil.rmtree(self.candidate, ignore_errors=True)
        for parent in (self.candidate_parent, self.candidate_parent.parent):
            try:
                parent.rmdir()
            except OSError:
                pass

    def write_registry(self, sources, **extra):
        value = {"schemaVersion": "source-registry-v1", "sources": sources, **extra}
        self.registry.write_text(json.dumps(value), encoding="utf-8")

    def args(self, mode="fixture", **changes):
        values = dict(service=SERVICE, mode=mode, source_registry=str(self.registry), dataset_version=VERSION,
                      raw_root=str(self.raw), candidate=str(self.candidate), receipt=str(self.receipt))
        values.update(changes)
        return argparse.Namespace(**values)

    def test_registry_endpoint_inventory_is_bounded_at_32(self):
        item = source()
        item["endpoints"] = [
            {"url": f"https://api.example.go.kr/operation-{index:02d}", "credentialEnv": "DATA_ATLAS_KEY",
             "maxRequestsPerMinute": 60, "maxPageSize": 100}
            for index in range(32)
        ]
        self.write_registry([item])
        self.assertEqual(len(_load_registry(str(self.registry))["sources"][0]["endpoints"]), 32)
        item["endpoints"].append({"url": "https://api.example.go.kr/operation-32", "credentialEnv": "DATA_ATLAS_KEY",
                                  "maxRequestsPerMinute": 60, "maxPageSize": 100})
        self.write_registry([item])
        with self.assertRaisesRegex(CollectionError, "invalid endpoints"):
            _load_registry(str(self.registry))

    def test_blocked_unrelated_source_does_not_disable_approved_service(self):
        blocked = source("blocked", extra={
            "sourceId": "source-b",
            "service": "medical-costs",
        })
        self.write_registry([source(), blocked])

        loaded = _load_registry(str(self.registry))
        self.assertEqual([item["sourceId"] for item in loaded["sources"]], ["source-a", "source-b"])

        adapter = Adapter()
        receipt = collect(self.args(), adapters={SERVICE: adapter})
        self.assertEqual(receipt["sourceIds"], ["source-a"])
        self.assertEqual([item["sourceId"] for item in adapter.contexts[0].sources], ["source-a"])

    def test_success_writes_exact_verified_inventories_and_receipt_last(self):
        adapter = Adapter()
        with mock.patch.dict(os.environ, {"DATA_ATLAS_KEY": SECRET}):
            result = collect(self.args("live"), adapters={SERVICE: adapter}, transport_factory=lambda endpoint, **kw: (endpoint, kw))
        self.assertEqual(result["schemaVersion"], "collection-receipt-v1")
        self.assertEqual(adapter.modes, ["live"])
        self.assertEqual(len(adapter.normalized), 1)
        self.assertEqual(adapter.contexts[0].credential_for("source-a", "https://api.example.go.kr/v1"), SECRET)
        raw_leaf = self.raw / SERVICE / VERSION
        self.assertEqual(len(list(raw_leaf.iterdir())), 1)
        self.assertEqual([p.name for p in self.candidate.iterdir()], ["records.json"])
        receipt = json.loads(self.receipt.read_text())
        raw_bytes = next(raw_leaf.iterdir()).read_bytes()
        self.assertEqual(set(receipt), {"schemaVersion", "service", "mode", "datasetVersion", "sourceIds", "sources",
                                       "endpointOrigins", "startedAt", "finishedAt", "pageCount", "rowCount", "rawFiles",
                                       "candidateFiles", "failedPages", "generatorCommit"})
        self.assertEqual(receipt["rawFiles"], [{"path": next(raw_leaf.iterdir()).name, "sha256": hashlib.sha256(raw_bytes).hexdigest(),
                                                "bytes": len(raw_bytes), "sourceId": "source-a", "pageIdentity": "1", "rowCount": 2}])
        self.assertEqual(receipt["candidateFiles"][0]["recordCount"], 2)
        self.assertEqual(receipt["sources"], [{"sourceId": "source-a", "declaredTotal": 2, "rowCount": 2,
                                                "pageCount": 1, "paginationClosure": True, "pageIdentities": ["1"]}])
        self.assertEqual(receipt["sourceIds"], ["source-a"])
        self.assertEqual(receipt["endpointOrigins"], ["https://api.example.go.kr"])
        self.assertEqual(receipt["failedPages"], [])
        self.assertNotIn(SECRET, self.receipt.read_text())
        self.assertFalse(any(".stage-" in p.name for p in self.run.iterdir()))

    def test_raw_rows_and_normalized_candidate_records_are_accounted_separately(self):
        receipt = collect(self.args(), adapters={SERVICE: Adapter(row_count=2, source_total=2,
                                                                  candidate_record_count=1)})
        self.assertEqual(receipt["rowCount"], 2)
        self.assertEqual(receipt["rawFiles"][0]["rowCount"], 2)
        self.assertEqual(receipt["sources"][0]["rowCount"], 2)
        self.assertEqual(receipt["candidateFiles"][0]["recordCount"], 1)
        self.assertNotIn("candidateRecordCount", receipt)

    def test_candidate_record_count_is_required_bounded_integer_and_matches_staged_rows(self):
        mutations = (
            lambda raw: raw.pop("candidateRecordCount"),
            lambda raw: raw.update(candidateRecordCount="2"),
            lambda raw: raw.update(candidateRecordCount=True),
            lambda raw: raw.update(candidateRecordCount=-1),
            lambda raw: raw.update(candidateRecordCount=3),
        )
        for mutate in mutations:
            adapter = Adapter()
            original = adapter._raw
            def malformed(original=original, mutate=mutate):
                raw = original(); mutate(raw); return raw
            adapter._raw = malformed
            with self.subTest(mutate=mutate), self.assertRaises(CollectionError):
                collect(self.args(), adapters={SERVICE: adapter}, limits={"rows": 2})
            self.assertFalse(self.receipt.exists())
            self.assertFalse(self.candidate.exists())

        mismatch = Adapter(candidate_record_count=1)
        mismatch.normalize = lambda raw, context: [
            {"path": "records.json", "bytes": b'[{"id":1},{"id":2}]\n', "rows": 2}
        ]
        with self.assertRaisesRegex(CollectionError, "^candidate row count mismatch$"):
            collect(self.args(), adapters={SERVICE: mismatch})

    def test_candidate_record_count_cli_failure_is_fixed(self):
        adapter = Adapter()
        original = adapter._raw
        adapter._raw = lambda: {key: value for key, value in original().items()
                                if key != "candidateRecordCount"}
        cli = ["--service", SERVICE, "--mode", "fixture", "--source-registry", str(self.registry),
               "--dataset-version", VERSION, "--raw-root", str(self.raw),
               "--candidate", str(self.candidate), "--receipt", str(self.receipt)]
        stderr = io.StringIO()
        with mock.patch.dict("scripts.data_atlas.collect.ADAPTERS", {SERVICE: adapter}, clear=True), \
                contextlib.redirect_stderr(stderr):
            self.assertEqual(main(cli), 1)
        self.assertEqual(stderr.getvalue(), "data-atlas-collector: collection-failed\n")

    def test_cli_sanitizes_all_parse_failures_and_normalized_duplicate_options(self):
        base = ["--service", SERVICE, "--mode", "fixture", "--source-registry", str(self.registry),
                "--dataset-version", VERSION, "--raw-root", str(self.raw),
                "--candidate", str(self.candidate), "--receipt", str(self.receipt),
                "--identity-ledger", "ledger", "--identity-ledger-sha256", "a" * 64,
                "--fixture-input", "fixture", "--previous-employment-shard", "previous",
                "--previous-employment-shard-sha256", "b" * 64, "--accept-synthetic-input"]
        duplicate_names = ("service", "mode", "source-registry", "dataset-version", "raw-root",
                           "candidate", "receipt", "identity-ledger", "identity-ledger-sha256",
                           "fixture-input", "previous-employment-shard",
                           "previous-employment-shard-sha256")
        cases = (["--unknown", "RAW-SECRET-VALUE"], ["--service"],
                 ["--service", "RAW-SECRET-VALUE"], ["--"], ["RAW-SECRET-VALUE"],
                 base + ["--accept-synthetic-input"],
                 ["--accept-synthetic-input=true", *base])
        cases += tuple(case for name in duplicate_names for case in (
            [f"--{name}=RAW-SECRET-VALUE", *base],
            [f"--{name}", "RAW-SECRET-VALUE", *base],
            [f"--{name}=RAW-SECRET-VALUE", f"--{name}=SECOND-SECRET-VALUE", *base],
        ))
        for arguments in cases:
            with self.subTest(arguments=arguments[:2]):
                completed = subprocess.run([sys.executable, "-m", "scripts.data_atlas.collect", *arguments],
                                           cwd=self.repo, capture_output=True, text=True, timeout=20)
                self.assertEqual((completed.returncode, completed.stdout, completed.stderr),
                                 (1, "", "data-atlas-collector: collection-failed\n"))
                combined = completed.stdout + completed.stderr
                self.assertNotIn("RAW-SECRET-VALUE", combined)
                self.assertNotIn("usage:", combined.lower())
                self.assertNotIn("Traceback", combined)
                self.assertFalse(self.receipt.exists())
                self.assertFalse(self.candidate.exists())

    def test_fixture_never_reads_credential_and_uses_same_normalizer(self):
        adapter = Adapter()
        tmpdir = os.environ.get("TMPDIR", "/tmp")
        def guarded_get(name, default=None):
            if name == "DATA_ATLAS_KEY":
                raise AssertionError("credential read")
            return tmpdir if name == "TMPDIR" else default
        with mock.patch.dict(os.environ, {}, clear=True), mock.patch("os.environ.get", side_effect=guarded_get):
            collect(self.args("fixture"), adapters={SERVICE: adapter})
        self.assertEqual(adapter.modes, ["fixture"])
        self.assertEqual(len(adapter.normalized), 1)

    def test_registry_and_dispatch_fail_closed(self):
        cases = [
            ([], "empty"),
            ([source("research")], "research"),
            ([source("blocked")], "blocked"),
            ([source("retired")], "retired"),
            ([source(extra={"unknown": True})], "unknown"),
        ]
        for sources, name in cases:
            with self.subTest(name=name):
                self.write_registry(sources)
                with self.assertRaises(CollectionError):
                    collect(self.args(), adapters={SERVICE: Adapter()})
                self.assertFalse(self.receipt.exists())
        self.write_registry([source()])
        with self.assertRaises(CollectionError):
            collect(self.args(), adapters={})

    def test_registry_collections_validate_elements_before_ordering(self):
        hostile_values = [[500, "503"], [500, {}], [500, []], [500, True]]
        for value in hostile_values:
            with self.subTest(value=repr(value)):
                item = source()
                item["collection"]["retryableStatuses"] = value
                self.write_registry([item])
                with self.assertRaisesRegex(CollectionError, "^invalid retry statuses$"):
                    collect(self.args(), adapters={SERVICE: Adapter()})
                self.assertFalse(self.receipt.exists())

        item = source()
        item["collection"]["retryableStatuses"] = [500, "RAW-503"]
        self.write_registry([item])
        cli = ["--service", SERVICE, "--mode", "fixture", "--source-registry", str(self.registry),
               "--dataset-version", VERSION, "--raw-root", str(self.raw),
               "--candidate", str(self.candidate), "--receipt", str(self.receipt)]
        stderr = io.StringIO()
        with mock.patch.dict("scripts.data_atlas.collect.ADAPTERS", {SERVICE: Adapter()}, clear=True), \
                contextlib.redirect_stderr(stderr):
            self.assertEqual(main(cli), 1)
        self.assertEqual(stderr.getvalue(), "data-atlas-collector: collection-failed\n")
        self.assertNotIn("RAW-503", stderr.getvalue())
        self.assertNotIn("Traceback", stderr.getvalue())

    def test_untrusted_enum_types_are_rejected_before_membership_or_hashing(self):
        hostile_values = ([], {}, 7, True, None)
        cli = ["--service", SERVICE, "--mode", "fixture", "--source-registry", str(self.registry),
               "--dataset-version", VERSION, "--raw-root", str(self.raw),
               "--candidate", str(self.candidate), "--receipt", str(self.receipt)]
        registry_cases = (
            ("service", lambda item, value: item.update(service=value), "invalid source service"),
            ("status", lambda item, value: item.update(status=value), "invalid source status"),
            ("pagination", lambda item, value: item["collection"].update(pagination=value), "invalid collection"),
            ("closure", lambda item, value: item["collection"].update(closure=value), "invalid collection"),
        )
        for field, mutate, message in registry_cases:
            for hostile in hostile_values:
                with self.subTest(field=field, hostile=type(hostile).__name__):
                    item = source()
                    mutate(item, hostile)
                    self.write_registry([item])
                    with self.assertRaisesRegex(CollectionError, f"^{message}$"):
                        collect(self.args(), adapters={SERVICE: Adapter()})
                    stderr = io.StringIO()
                    with mock.patch.dict("scripts.data_atlas.collect.ADAPTERS", {SERVICE: Adapter()}, clear=True), \
                            contextlib.redirect_stderr(stderr):
                        self.assertEqual(main(cli), 1)
                    self.assertEqual(stderr.getvalue(), "data-atlas-collector: collection-failed\n")
                    self.assertNotIn(repr(hostile), stderr.getvalue())
                    self.assertNotIn("Traceback", stderr.getvalue())

        self.write_registry([source()])
        for field in ("service", "mode"):
            for hostile in hostile_values:
                with self.subTest(field=field, hostile=type(hostile).__name__):
                    with self.assertRaisesRegex(CollectionError, "^invalid collection selection$"):
                        collect(self.args(**{field: hostile}), adapters={SERVICE: Adapter()})

    def test_untrusted_adapter_identity_types_have_stable_sanitized_errors(self):
        hostile_values = ([], {}, 7, True, None)
        cases = (
            ("summary source", lambda raw, value: raw["sources"][0].update(sourceId=value), "invalid source closure"),
            ("summary page identity", lambda raw, value: raw["sources"][0].update(pageIdentities=[value]), "invalid source closure"),
            ("payload source", lambda raw, value: raw["rawPayloads"][0].update(sourceId=value), "invalid page closure"),
            ("payload page identity", lambda raw, value: raw["rawPayloads"][0].update(pageIdentity=value), "invalid page closure"),
        )
        for label, mutate, message in cases:
            for hostile in hostile_values:
                with self.subTest(label=label, hostile=type(hostile).__name__):
                    adapter = Adapter()
                    original = adapter._raw

                    def malformed(original=original, mutate=mutate, hostile=hostile):
                        raw = original()
                        mutate(raw, hostile)
                        return raw

                    adapter._raw = malformed
                    with self.assertRaisesRegex(CollectionError, f"^{message}$"):
                        collect(self.args(), adapters={SERVICE: adapter})
                    cli = ["--service", SERVICE, "--mode", "fixture", "--source-registry", str(self.registry),
                           "--dataset-version", VERSION, "--raw-root", str(self.raw),
                           "--candidate", str(self.candidate), "--receipt", str(self.receipt)]
                    stderr = io.StringIO()
                    with mock.patch.dict("scripts.data_atlas.collect.ADAPTERS", {SERVICE: adapter}, clear=True), \
                            contextlib.redirect_stderr(stderr):
                        self.assertEqual(main(cli), 1)
                    self.assertEqual(stderr.getvalue(), "data-atlas-collector: collection-failed\n")
                    self.assertNotIn(repr(hostile), stderr.getvalue())
                    self.assertNotIn("Traceback", stderr.getvalue())

    def test_untrusted_registry_enum_cli_failure_is_fixed_and_sanitized(self):
        item = source()
        item["service"] = ["RAW-ENUM-SENTINEL"]
        self.write_registry([item])
        cli = ["--service", SERVICE, "--mode", "fixture", "--source-registry", str(self.registry),
               "--dataset-version", VERSION, "--raw-root", str(self.raw),
               "--candidate", str(self.candidate), "--receipt", str(self.receipt)]
        stderr = io.StringIO()
        with mock.patch.dict("scripts.data_atlas.collect.ADAPTERS", {SERVICE: Adapter()}, clear=True), \
                contextlib.redirect_stderr(stderr):
            self.assertEqual(main(cli), 1)
        self.assertEqual(stderr.getvalue(), "data-atlas-collector: collection-failed\n")
        self.assertNotIn("RAW-ENUM-SENTINEL", stderr.getvalue())
        self.assertNotIn("Traceback", stderr.getvalue())

    def test_live_requires_credential_but_error_is_sanitized(self):
        stderr = io.StringIO()
        with mock.patch.dict(os.environ, {}, clear=True), contextlib.redirect_stderr(stderr):
            with self.assertRaises(CollectionError) as caught:
                collect(self.args("live"), adapters={SERVICE: Adapter()})
        self.assertNotIn("DATA_ATLAS_KEY", str(caught.exception))
        self.assertNotIn(SECRET, str(caught.exception) + stderr.getvalue())

    def test_secret_echo_in_adapter_outputs_is_rejected_without_files(self):
        adapter = Adapter()
        adapter._raw = lambda: {
            "rawPayloads": [{"content": SECRET.encode(), "sourceId": "source-a", "pageIdentity": "1", "rowCount": 2}],
            "pageCount": 1, "rowCount": 2, "candidateRecordCount": 2,
            "sources": [{"sourceId": "source-a", "declaredTotal": 2, "rowCount": 2, "pageCount": 1,
                         "paginationClosure": True, "pageIdentities": ["1"]}],
        }
        with mock.patch.dict(os.environ, {"DATA_ATLAS_KEY": SECRET}), self.assertRaises(CollectionError) as caught:
            collect(self.args("live"), adapters={SERVICE: adapter})
        self.assertNotIn(SECRET, str(caught.exception))
        self.assertFalse(self.receipt.exists())
        self.assertFalse(self.candidate.exists())
        self.assertFalse((self.raw / SERVICE / VERSION).exists())

    def test_limits_closure_totals_and_output_contract(self):
        for adapter in [
            Adapter(page_count=3),
            Adapter(row_count=3, source_total=3),
            Adapter(source_total=3),
            Adapter(closure=False),
        ]:
            with self.subTest(adapter=vars(adapter)), self.assertRaises(CollectionError):
                collect(self.args(), adapters={SERVICE: adapter}, limits={"pages": 2, "rows": 2})
            self.assertFalse(self.receipt.exists())
        malformed = Adapter()
        malformed.normalize = lambda raw, context: [{"path": "../escape", "bytes": b"x", "rows": 2}]
        with self.assertRaises(CollectionError):
            collect(self.args(), adapters={SERVICE: malformed})

        false_count = Adapter()
        false_count.normalize = lambda raw_result, context: [{"path": "records.json", "bytes": b'[{"id":1}]\n', "rows": 2}]
        with self.assertRaises(CollectionError):
            collect(self.args(), adapters={SERVICE: false_count})

    def test_archive_entry_limit_counts_descendants_but_not_inventory_root(self):
        empty_tree = self.base / "empty-inventory"
        empty_tree.mkdir()
        self.assertEqual(set(_staged_tree_inventory(empty_tree, max_entries=0, max_bytes=0)), {"."})

        tree = self.base / "inventory-boundary"
        (tree / "nested").mkdir(parents=True)
        (tree / "one.json").write_bytes(b"[]")
        (tree / "nested" / "two.json").write_bytes(b"[]")

        inventory = _staged_tree_inventory(tree, max_entries=3, max_bytes=10)
        self.assertEqual(set(inventory), {".", "one.json", "nested", "nested/two.json"})

        (tree / "fourth.json").write_bytes(b"[]")
        with self.assertRaisesRegex(CollectionError, "^output entry limit exceeded$"):
            _staged_tree_inventory(tree, max_entries=3, max_bytes=10)

    def test_archive_entry_limit_is_inclusive_for_raw_and_candidate_publication(self):
        class BoundaryAdapter(Adapter):
            def __init__(self, raw_files, candidate_files):
                super().__init__()
                self.raw_files = raw_files
                self.candidate_files = candidate_files

            def _raw(self):
                identities = [str(index) for index in range(1, self.raw_files + 1)]
                return {
                    "rawPayloads": [
                        {"content": b"[]", "sourceId": "source-a", "pageIdentity": identity,
                         "rowCount": 0}
                        for identity in identities
                    ],
                    "pageCount": self.raw_files,
                    "rowCount": 0,
                    "candidateRecordCount": 0,
                    "sources": [{"sourceId": "source-a", "declaredTotal": 0, "rowCount": 0,
                                 "pageCount": self.raw_files, "paginationClosure": True,
                                 "pageIdentities": identities}],
                }

            def normalize(self, raw_result, context):
                return [{"path": f"candidate-{index}.json", "bytes": b"[]", "rows": 0}
                        for index in range(1, self.candidate_files + 1)]

        collect(self.args(), adapters={SERVICE: BoundaryAdapter(3, 3)},
                limits={"pages": 4, "archive_entries": 3})
        self.assertTrue(self.receipt.is_file())
        shutil.rmtree(self.raw / SERVICE / VERSION)
        shutil.rmtree(self.candidate)
        self.receipt.unlink()

        for adapter in (BoundaryAdapter(4, 3), BoundaryAdapter(3, 4)):
            with self.subTest(raw=adapter.raw_files, candidate=adapter.candidate_files), \
                    self.assertRaisesRegex(CollectionError, "^output entry limit exceeded$"):
                collect(self.args(), adapters={SERVICE: adapter},
                        limits={"pages": 4, "archive_entries": 3})
            self.assertFalse((self.raw / SERVICE / VERSION).exists())
            self.assertFalse(self.candidate.exists())
            self.assertFalse(self.receipt.exists())

    def test_empty_candidate_output_remains_rejected_before_publication(self):
        adapter = Adapter()
        adapter.normalize = lambda raw_result, context: []
        with self.assertRaisesRegex(CollectionError, "^invalid candidate output$"):
            collect(self.args(), adapters={SERVICE: adapter}, limits={"archive_entries": 3})
        self.assertFalse((self.raw / SERVICE / VERSION).exists())
        self.assertFalse(self.candidate.exists())
        self.assertFalse(self.receipt.exists())

    def test_raw_and_receipt_must_share_exact_external_run_layout(self):
        elsewhere = self.base / "elsewhere"
        elsewhere.mkdir(mode=0o700)
        with self.assertRaises(CollectionError):
            collect(self.args(receipt=str(elsewhere / "collection-receipt.json")), adapters={SERVICE: Adapter()})
        with self.assertRaises(CollectionError):
            collect(self.args(raw_root=str(self.run)), adapters={SERVICE: Adapter()})

    def test_candidate_parent_cannot_overlap_raw_capture_root(self):
        raw_target = self.raw / SERVICE / VERSION
        nested_parent = raw_target / "data-atlas-candidates" / SERVICE
        nested_parent.mkdir(parents=True)
        os.chmod(raw_target, 0o700)
        os.chmod(raw_target / "data-atlas-candidates", 0o700)
        os.chmod(nested_parent, 0o700)
        nested_candidate = nested_parent / VERSION
        with mock.patch.dict(os.environ, {"TMPDIR": str(raw_target)}):
            with self.assertRaisesRegex(CollectionError, "^invalid candidate parent$"):
                collect(self.args(candidate=str(nested_candidate)), adapters={SERVICE: Adapter()})

    def test_retry_matrix_is_three_total_attempts(self):
        for error, expected in [(TransientCollectionError(), 3), (HTTPStatusError(429), 3), (HTTPStatusError(503), 3), (HTTPStatusError(401), 1), (ValueError(), 1)]:
            calls = []
            def operation():
                calls.append(1)
                raise error
            with self.subTest(error=type(error).__name__, status=getattr(error, "status", None)), self.assertRaises(Exception):
                retry_page(operation, retryable_statuses={401, 429, 503}, sleep=lambda _: None)
            self.assertEqual(len(calls), expected)

    def test_context_retry_override_is_lower_only_and_exact(self):
        context = AdapterContext(SERVICE, "fixture", VERSION, (source(credential=None),))
        for attempts in (1, 2, 3):
            calls = []
            with self.subTest(attempts=attempts), self.assertRaises(TransientCollectionError):
                context.fetch_page(lambda: calls.append(1) or (_ for _ in ()).throw(TransientCollectionError()),
                                   "source-a", max_attempts=attempts)
            self.assertEqual(len(calls), attempts)
        for attempts in (0, 4, True):
            with self.subTest(attempts=attempts), self.assertRaises(CollectionError):
                context.fetch_page(lambda: None, "source-a", max_attempts=attempts)

    def test_context_and_retry_validate_identifiers_before_dict_or_set_lookup(self):
        context = AdapterContext(SERVICE, "fixture", VERSION, (source(credential=None),))
        for hostile in ([], {}, 7, True, None):
            with self.subTest(operation="credential", hostile=type(hostile).__name__), \
                    self.assertRaisesRegex(CollectionError, "^invalid source identifier$"):
                context.credential_for(hostile, "https://api.example.go.kr/v1")

            with self.subTest(operation="retry status", hostile=type(hostile).__name__), \
                    self.assertRaisesRegex(CollectionError, "^invalid HTTP status$"):
                HTTPStatusError(hostile)

    def test_context_transport_rejects_unapproved_endpoint_before_factory_call(self):
        calls = []
        context = AdapterContext(SERVICE, "live", VERSION, (source(credential=None),),
                                 _transport_factory=lambda endpoint, **limits: calls.append(endpoint))
        with self.assertRaisesRegex(CollectionError, "transport endpoint rejected"):
            context.transport("source-a", "https://other.example.go.kr/v1")
        self.assertEqual(calls, [])

    def test_collection_timeouts_are_automatic_and_adapter_overrides_are_lower_only(self):
        calls = []

        class TransportAdapter(Adapter):
            def live(self, context):
                context.transport("source-a", "https://api.example.go.kr/v1")
                context.transport("source-a", "https://api.example.go.kr/v1",
                                  connect_timeout=1, read_timeout=1)
                for overrides in ({"connect_timeout": 0}, {"connect_timeout": 4},
                                  {"read_timeout": 0}, {"read_timeout": 4}, {"resolver": 1}):
                    with self_test.assertRaises(CollectionError):
                        context.transport("source-a", "https://api.example.go.kr/v1", **overrides)
                return super().live(context)

        self_test = self
        with mock.patch.dict(os.environ, {"DATA_ATLAS_KEY": SECRET}):
            collect(self.args("live"), adapters={SERVICE: TransportAdapter()},
                    limits={"connect_timeout": 2, "read_timeout": 3},
                    transport_factory=lambda endpoint, **kwargs: calls.append((endpoint, kwargs)))
        self.assertEqual(calls, [
            ("https://api.example.go.kr/v1", {"connect_timeout": 2, "read_timeout": 3}),
            ("https://api.example.go.kr/v1", {"connect_timeout": 1, "read_timeout": 1}),
        ])

    def test_fixture_mode_does_not_construct_transport(self):
        calls = []

        class FixtureAdapter(Adapter):
            def fixture(self, context):
                with self_test.assertRaisesRegex(CollectionError, "transport endpoint rejected"):
                    context.transport("source-a", "https://api.example.go.kr/v1")
                return super().fixture(context)

        self_test = self
        collect(self.args("fixture"), adapters={SERVICE: FixtureAdapter()},
                limits={"connect_timeout": 2, "read_timeout": 3},
                transport_factory=lambda endpoint, **kwargs: calls.append((endpoint, kwargs)))
        self.assertEqual(calls, [])

    def test_adapter_sorted_collections_validate_elements_before_hashing_or_sorting(self):
        for field, hostile in (
            ("sourceId", {}), ("sourceId", []), ("pageIdentities", ["1", {}]),
            ("pageIdentities", ["1", []]), ("pageIdentities", ["1", True]),
        ):
            with self.subTest(field=field, hostile=repr(hostile)):
                adapter = Adapter()
                original = adapter._raw

                def malformed(original=original, field=field, hostile=hostile):
                    value = original()
                    value["sources"][0][field] = hostile
                    return value

                adapter._raw = malformed
                with self.assertRaisesRegex(CollectionError, "^invalid source closure$"):
                    collect(self.args(), adapters={SERVICE: adapter})
                self.assertFalse(self.receipt.exists())

        for hostile in ({}, [], True):
            with self.subTest(payload_identity=repr(hostile)):
                adapter = Adapter()
                original = adapter._raw

                def malformed_payload(original=original, hostile=hostile):
                    value = original()
                    value["rawPayloads"][0]["pageIdentity"] = hostile
                    return value

                adapter._raw = malformed_payload
                with self.assertRaisesRegex(CollectionError, "^invalid page closure$"):
                    collect(self.args(), adapters={SERVICE: adapter})
                self.assertFalse(self.receipt.exists())

    def test_exact_page_and_source_closure_rejects_duplicate_missing_extra(self):
        mutations = []
        duplicate = Adapter(); duplicate._raw = lambda: {"rawPayloads": [
            {"content": b"[]", "sourceId": "source-a", "pageIdentity": "1", "rowCount": 1},
            {"content": b"[]", "sourceId": "source-a", "pageIdentity": "1", "rowCount": 1}],
            "pageCount": 2, "rowCount": 2, "candidateRecordCount": 2, "sources": [{"sourceId": "source-a", "declaredTotal": 2, "rowCount": 2,
            "pageCount": 2, "paginationClosure": True, "pageIdentities": ["1", "2"]}]}; mutations.append(duplicate)
        missing = Adapter(); missing._raw = lambda: {"rawPayloads": [], "pageCount": 1, "rowCount": 2, "candidateRecordCount": 2,
            "sources": [{"sourceId": "source-a", "declaredTotal": 2, "rowCount": 2, "pageCount": 1,
            "paginationClosure": True, "pageIdentities": ["1"]}]}; mutations.append(missing)
        extra = Adapter(); extra._raw = lambda: {"rawPayloads": [
            {"content": b"[]", "sourceId": "source-a", "pageIdentity": "2", "rowCount": 2}],
            "pageCount": 1, "rowCount": 2, "candidateRecordCount": 2, "sources": [{"sourceId": "source-a", "declaredTotal": 2, "rowCount": 2,
            "pageCount": 1, "paginationClosure": True, "pageIdentities": ["1"]}]}; mutations.append(extra)
        for adapter in mutations:
            with self.subTest(adapter=adapter), self.assertRaises(CollectionError):
                collect(self.args(), adapters={SERVICE: adapter})

    def test_registry_duplicate_keys_incomplete_seal_and_bad_chronology_rejected(self):
        original = json.loads(self.registry.read_text())
        raw = self.registry.read_text()
        for mutated in [raw[:-1] + ',"sources":[]} ',
                        raw.replace('"terms": {', '"terms": {"url":"https://duplicate.example.go.kr",', 1)]:
            self.registry.write_text(mutated.strip(), encoding="utf-8")
            with self.assertRaises(CollectionError): collect(self.args(), adapters={SERVICE: Adapter()})
        for mutation in (lambda x: x["reviewSeal"].pop("permissions"),
                         lambda x: x["reviewSeal"]["terms"].update(observedAt="2027-01-01T00:00:00Z"),
                         lambda x: x["reviewSeal"].update(decidedAt="not-a-time")):
            item = source(); mutation(item); self.write_registry([item])
            with self.assertRaises(CollectionError): collect(self.args(), adapters={SERVICE: Adapter()})
        self.registry.write_text(json.dumps(original), encoding="utf-8")

    def test_adapter_collection_error_is_sanitized(self):
        sentinel = "ADAPTER-SENTINEL"
        with self.assertRaisesRegex(CollectionError, "^adapter collection failed$") as caught:
            collect(self.args(), adapters={SERVICE: Adapter(fail=CollectionError(sentinel))})
        self.assertNotIn(sentinel, str(caught.exception))

    def test_atomic_noreplace_preserves_real_directory_inode(self):
        source_dir = self.base / "atomic-source"
        target_dir = self.base / "atomic-target"
        source_dir.mkdir(); target_dir.mkdir()
        (source_dir / "owned").write_bytes(b"owned")
        (target_dir / "foreign").write_bytes(b"foreign")
        inode = target_dir.stat().st_ino
        with self.assertRaisesRegex(CollectionError, "output collision"):
            _rename_noreplace(source_dir, target_dir)
        self.assertEqual(target_dir.stat().st_ino, inode)
        self.assertEqual((target_dir / "foreign").read_bytes(), b"foreign")
        self.assertEqual((source_dir / "owned").read_bytes(), b"owned")

    def test_post_preflight_destination_races_preserve_foreign_outputs(self):
        for event, destination in (("before_raw_install", self.raw / SERVICE / VERSION),
                                   ("before_candidate_install", self.candidate)):
            with self.subTest(event=event):
                def hook(name, event=event, destination=destination):
                    if name == event:
                        destination.mkdir(parents=True)
                        (destination / "foreign").write_bytes(b"foreign")
                with self.assertRaises(CollectionError):
                    collect(self.args(), adapters={SERVICE: Adapter()}, mutation_hook=hook)
                self.assertEqual((destination / "foreign").read_bytes(), b"foreign")
                self.assertFalse(self.receipt.exists())
                other = self.candidate if destination != self.candidate else self.raw / SERVICE / VERSION
                self.assertFalse(other.exists())
                shutil.rmtree(destination)

    def test_foreign_replacement_of_installed_raw_is_preserved_and_indeterminate(self):
        raw_target = self.raw / SERVICE / VERSION
        moved = self.base / "moved-owned-raw"
        def hook(name):
            if name == "after_raw_install":
                os.rename(raw_target, moved)
                raw_target.mkdir()
                (raw_target / "foreign").write_bytes(b"foreign")
                raise RuntimeError("untrusted failure")
        with self.assertRaisesRegex(CollectionError, "^collection failed$") as caught:
            collect(self.args(), adapters={SERVICE: Adapter()}, mutation_hook=hook)
        self.assertIn("publication rollback ownership indeterminate", caught.exception.__notes__)
        self.assertEqual((raw_target / "foreign").read_bytes(), b"foreign")
        self.assertFalse(self.candidate.exists())
        self.assertFalse(self.receipt.exists())

    def test_unrelated_file_added_to_installed_raw_restores_whole_tree_indeterminate(self):
        raw_target = self.raw / SERVICE / VERSION

        def hook(name):
            if name == "after_raw_install":
                (raw_target / "unrelated.bin").write_bytes(b"unrelated")
                raise RuntimeError("force later failure")

        with self.assertRaisesRegex(CollectionError, "^collection failed$") as caught:
            collect(self.args(), adapters={SERVICE: Adapter()}, mutation_hook=hook)
        self.assertIn("publication rollback ownership indeterminate", caught.exception.__notes__)
        self.assertEqual((raw_target / "unrelated.bin").read_bytes(), b"unrelated")
        self.assertEqual((raw_target / "page-000001.payload").read_bytes(), b'{"rows":[1,2]}')
        self.assertFalse(self.candidate.exists())
        self.assertFalse(self.receipt.exists())

    def test_unrelated_file_added_to_installed_candidate_restores_whole_tree_indeterminate(self):
        def hook(name):
            if name == "after_candidate_rename_before_verify":
                (self.candidate / "unrelated.bin").write_bytes(b"unrelated")

        with self.assertRaisesRegex(CollectionError, "published inventory mismatch") as caught:
            collect(self.args(), adapters={SERVICE: Adapter()}, mutation_hook=hook)
        self.assertIn("publication rollback ownership indeterminate", caught.exception.__notes__)
        self.assertEqual((self.candidate / "unrelated.bin").read_bytes(), b"unrelated")
        self.assertEqual((self.candidate / "records.json").read_bytes(), b'[{"id":1},{"id":2}]\n')
        self.assertFalse((self.raw / SERVICE / VERSION).exists())
        self.assertFalse(self.receipt.exists())

    def test_unrelated_empty_directory_added_after_install_is_preserved_and_indeterminate(self):
        for event, target in (("after_raw_rename_before_verify", self.raw / SERVICE / VERSION),
                              ("after_candidate_rename_before_verify", self.candidate)):
            with self.subTest(event=event):
                unrelated = target / "unrelated-empty"

                def hook(name, event=event, unrelated=unrelated):
                    if name == event:
                        unrelated.mkdir()

                try:
                    with self.assertRaisesRegex(CollectionError, "^published inventory mismatch$") as caught:
                        collect(self.args(), adapters={SERVICE: Adapter()}, mutation_hook=hook)
                    self.assertIn("publication rollback ownership indeterminate", caught.exception.__notes__)
                    self.assertTrue(unrelated.is_dir())
                    self.assertFalse(self.receipt.exists())
                finally:
                    shutil.rmtree(self.raw / SERVICE / VERSION, ignore_errors=True)
                    shutil.rmtree(self.candidate, ignore_errors=True)
                    self.receipt.unlink(missing_ok=True)

    def test_missing_expected_empty_directory_is_preserved_and_indeterminate(self):
        expected = self.candidate / "expected-empty"

        def hook(name):
            if name == "after_candidate_staging":
                stage = next(self.candidate_parent.glob(".stage-*"))
                (stage / expected.name).mkdir()
            elif name == "after_candidate_rename_before_verify":
                expected.rmdir()

        with self.assertRaisesRegex(CollectionError, "^published inventory mismatch$") as caught:
            collect(self.args(), adapters={SERVICE: Adapter()}, mutation_hook=hook)
        self.assertIn("publication rollback ownership indeterminate", caught.exception.__notes__)
        self.assertTrue(self.candidate.is_dir())
        self.assertFalse(expected.exists())
        self.assertEqual((self.candidate / "records.json").read_bytes(), b'[{"id":1},{"id":2}]\n')
        self.assertFalse((self.raw / SERVICE / VERSION).exists())
        self.assertFalse(self.receipt.exists())

    def test_expected_directory_replaced_by_regular_file_is_preserved_and_indeterminate(self):
        expected = self.candidate / "structural"

        def hook(name):
            if name == "after_candidate_staging":
                stage = next(self.candidate_parent.glob(".stage-*"))
                (stage / expected.name).mkdir()
            elif name == "after_candidate_rename_before_verify":
                expected.rmdir()
                expected.write_bytes(b"replacement")

        with self.assertRaisesRegex(CollectionError, "^published inventory mismatch$") as caught:
            collect(self.args(), adapters={SERVICE: Adapter()}, mutation_hook=hook)
        self.assertIn("publication rollback ownership indeterminate", caught.exception.__notes__)
        self.assertEqual(expected.read_bytes(), b"replacement")
        self.assertFalse((self.raw / SERVICE / VERSION).exists())
        self.assertFalse(self.receipt.exists())

    def test_nested_and_empty_directories_verify_but_receipt_inventory_remains_files_only(self):
        adapter = Adapter()
        adapter.normalize = lambda raw_result, context: [
            {"path": "nested/deeper/records.json", "bytes": b'[{"id":1},{"id":2}]\n', "rows": 2}
        ]

        def hook(name):
            if name == "after_candidate_staging":
                stage = next(self.candidate_parent.glob(".stage-*"))
                (stage / "expected-empty").mkdir()

        receipt = collect(self.args(), adapters={SERVICE: adapter}, mutation_hook=hook)
        self.assertTrue((self.candidate / "expected-empty").is_dir())
        self.assertEqual((self.candidate / "nested" / "deeper" / "records.json").read_bytes(),
                         b'[{"id":1},{"id":2}]\n')
        self.assertEqual([item["path"] for item in receipt["candidateFiles"]],
                         ["nested/deeper/records.json"])
        self.assertEqual([item["path"] for item in json.loads(self.receipt.read_text())["candidateFiles"]],
                         ["nested/deeper/records.json"])

    def test_inventory_mismatch_restores_nested_symlink_and_modified_owned_file(self):
        target = self.base / "symlink-target"
        target.write_bytes(b"foreign")
        mutations = (
            lambda root: (root / "added" / "nested").mkdir(parents=True),
            lambda root: (root / "link").symlink_to(target),
            lambda root: (root / "page-000001.payload").write_bytes(b"modified"),
        )
        for index, mutate in enumerate(mutations):
            with self.subTest(index=index):
                raw_target = self.raw / SERVICE / VERSION

                def hook(name, mutate=mutate):
                    if name == "after_raw_install":
                        mutate(raw_target)
                        raise RuntimeError("force rollback")

                with self.assertRaisesRegex(CollectionError, "^collection failed$") as caught:
                    collect(self.args(), adapters={SERVICE: Adapter()}, mutation_hook=hook)
                self.assertIn("publication rollback ownership indeterminate", caught.exception.__notes__)
                self.assertTrue(raw_target.exists())
                if index == 0:
                    self.assertTrue((raw_target / "added" / "nested").is_dir())
                elif index == 1:
                    self.assertTrue((raw_target / "link").is_symlink())
                else:
                    self.assertEqual((raw_target / "page-000001.payload").read_bytes(), b"modified")
                self.assertEqual(target.read_bytes(), b"foreign")
                shutil.rmtree(raw_target)

    def test_replacement_immediately_after_install_never_becomes_owned(self):
        raw_target = self.raw / SERVICE / VERSION
        moved = self.base / "owned-stage-after-install"
        foreign = b"foreign-after-rename"
        def hook(name):
            if name == "after_raw_rename_before_verify":
                os.rename(raw_target, moved)
                raw_target.mkdir()
                (raw_target / "foreign").write_bytes(foreign)
        with self.assertRaisesRegex(CollectionError, "publication ownership indeterminate"):
            collect(self.args(), adapters={SERVICE: Adapter()}, mutation_hook=hook)
        self.assertEqual((raw_target / "foreign").read_bytes(), foreign)
        self.assertFalse(self.receipt.exists())

    def test_foreign_replacement_during_exchange_rollback_survives(self):
        raw_target = self.raw / SERVICE / VERSION
        moved = self.base / "owned-before-rollback"
        foreign = b"foreign-during-rollback"
        def hook(name):
            if name == "before_raw_rollback_exchange":
                os.rename(raw_target, moved)
                raw_target.mkdir()
                (raw_target / "foreign").write_bytes(foreign)
            if name == "after_raw_install":
                raise RuntimeError("force rollback")
        with self.assertRaisesRegex(CollectionError, "^collection failed$") as caught:
            collect(self.args(), adapters={SERVICE: Adapter()}, mutation_hook=hook)
        self.assertIn("publication rollback ownership indeterminate", caught.exception.__notes__)
        self.assertEqual((raw_target / "foreign").read_bytes(), foreign)

    def test_foreign_replacement_after_rollback_exchange_survives(self):
        raw_target = self.raw / SERVICE / VERSION
        displaced_sentinel = self.base / "displaced-rollback-sentinel"
        foreign = b"foreign-after-exchange"
        def hook(name):
            if name == "after_raw_rollback_exchange_before_verify":
                os.rename(raw_target, displaced_sentinel)
                raw_target.mkdir()
                (raw_target / "foreign").write_bytes(foreign)
            if name == "after_raw_install":
                raise RuntimeError("force rollback")
        with self.assertRaisesRegex(CollectionError, "^collection failed$") as caught:
            collect(self.args(), adapters={SERVICE: Adapter()}, mutation_hook=hook)
        self.assertIn("publication rollback ownership indeterminate", caught.exception.__notes__)
        self.assertEqual((raw_target / "foreign").read_bytes(), foreign)

    def test_rollback_replacement_after_identity_check_survives_with_owned_residue(self):
        owned = self.base / "owned-tree"
        residue = self.base / "owned-residue"
        owned.mkdir()
        (owned / "owned.bin").write_bytes(b"owned-exact-bytes")
        identity = (owned.stat().st_dev, owned.stat().st_ino)
        inventory = _staged_tree_inventory(owned, max_entries=100, max_bytes=100)
        foreign = b"foreign-exact-bytes"

        def hook(name):
            if name == "after_test_rollback_identity_check_before_open":
                sentinel = next(self.base.glob(".rollback-*"))
                os.rename(sentinel, residue)
                sentinel.mkdir()
                (sentinel / "foreign.bin").write_bytes(foreign)

        self.assertFalse(_remove_owned_directory(owned, identity, inventory, label="test", mutation_hook=hook))
        sentinel = next(self.base.glob(".rollback-*"))
        self.assertEqual((sentinel / "foreign.bin").read_bytes(), foreign)
        self.assertEqual((residue / "owned.bin").read_bytes(), b"owned-exact-bytes")
        self.assertEqual((residue.stat().st_dev, residue.stat().st_ino), identity)

    def test_rollback_replacement_after_root_open_deletes_only_held_owned_contents(self):
        owned = self.base / "owned-tree"
        residue = self.base / "owned-residue"
        owned.mkdir()
        (owned / "nested").mkdir()
        (owned / "nested" / "owned.bin").write_bytes(b"owned")
        identity = (owned.stat().st_dev, owned.stat().st_ino)
        inventory = _staged_tree_inventory(owned, max_entries=100, max_bytes=100)
        foreign = b"foreign-after-open"

        def hook(name):
            if name == "after_test_rollback_root_open_before_delete":
                sentinel = next(self.base.glob(".rollback-*"))
                os.rename(sentinel, residue)
                sentinel.mkdir()
                (sentinel / "foreign.bin").write_bytes(foreign)

        self.assertFalse(_remove_owned_directory(owned, identity, inventory, label="test", mutation_hook=hook))
        sentinel = next(self.base.glob(".rollback-*"))
        self.assertEqual((sentinel / "foreign.bin").read_bytes(), foreign)
        self.assertEqual((residue / "nested" / "owned.bin").read_bytes(), b"owned")
        self.assertEqual((residue.stat().st_dev, residue.stat().st_ino), identity)

    def test_owned_rollback_deletes_nested_regular_tree_without_residue(self):
        owned = self.base / "owned-tree"
        (owned / "one" / "two").mkdir(parents=True)
        (owned / "root.bin").write_bytes(b"root")
        (owned / "one" / "child.bin").write_bytes(b"child")
        (owned / "one" / "two" / "leaf.bin").write_bytes(b"leaf")
        identity = (owned.stat().st_dev, owned.stat().st_ino)
        inventory = _staged_tree_inventory(owned, max_entries=100, max_bytes=100)

        with mock.patch("scripts.data_atlas.collect.shutil.rmtree",
                        side_effect=AssertionError("rollback used pathname rmtree")):
            self.assertTrue(_remove_owned_directory(owned, identity, inventory, label="test"))
        self.assertFalse(owned.exists())
        self.assertEqual(list(self.base.glob(".rollback-*")), [])

    def test_owned_rollback_rejects_symlink_and_fifo_without_following(self):
        target = self.base / "foreign-target"
        target.write_bytes(b"foreign-target-bytes")
        for special in ("symlink", "fifo"):
            with self.subTest(special=special):
                owned = self.base / f"owned-{special}"
                owned.mkdir()
                inventory = _staged_tree_inventory(owned, max_entries=100, max_bytes=100)
                if special == "symlink":
                    (owned / "special").symlink_to(target)
                else:
                    os.mkfifo(owned / "special")
                identity = (owned.stat().st_dev, owned.stat().st_ino)
                self.assertFalse(_remove_owned_directory(owned, identity, inventory, label="test"))
                self.assertEqual((owned.stat().st_dev, owned.stat().st_ino), identity)
                self.assertEqual(target.read_bytes(), b"foreign-target-bytes")

    def test_receipt_replacement_after_link_is_not_unlinked(self):
        moved = self.base / "owned-receipt"
        foreign = b"foreign-receipt"
        def hook(name):
            if name == "after_receipt_link_before_verify":
                os.rename(self.receipt, moved)
                self.receipt.write_bytes(foreign)
        with self.assertRaisesRegex(CollectionError, "receipt ownership indeterminate"):
            collect(self.args(), adapters={SERVICE: Adapter()}, mutation_hook=hook)
        self.assertEqual(self.receipt.read_bytes(), foreign)
        self.assertFalse((self.raw / SERVICE / VERSION).exists())
        self.assertFalse(self.candidate.exists())
        self.assertFalse(any(path.name.startswith(".receipt-rollback-") for path in self.run.iterdir()))

    def test_exception_after_receipt_link_removes_exact_owned_receipt_and_all_outputs(self):
        for failure in (RuntimeError("forced post-link failure"), FileExistsError("hook collision")):
            with self.subTest(failure=type(failure).__name__):
                def hook(name, failure=failure):
                    if name == "after_receipt_link_before_verify":
                        raise failure

                with self.assertRaises(CollectionError):
                    collect(self.args(), adapters={SERVICE: Adapter()}, mutation_hook=hook)
                self.assertFalse(self.receipt.exists())
                self.assertFalse((self.raw / SERVICE / VERSION).exists())
                self.assertFalse(self.candidate.exists())
                self.assertFalse(any(path.name.startswith((".stage-", ".receipt-rollback-"))
                                     for path in self.run.iterdir()))

    def test_receipt_restore_failure_is_indeterminate_and_preserves_foreign_quarantine(self):
        moved = self.base / "owned-receipt"
        foreign = b"foreign-receipt-preserved"

        def hook(name):
            if name == "after_receipt_link_before_verify":
                os.rename(self.receipt, moved)
                self.receipt.write_bytes(foreign)

        def fail_restore(source_path, target_path):
            raise CollectionError("injected restore failure")

        with self.assertRaisesRegex(CollectionError, "receipt rollback ownership indeterminate"):
            collect(self.args(), adapters={SERVICE: Adapter()}, mutation_hook=hook,
                    receipt_rename_noreplace=fail_restore)
        quarantines = list(self.run.glob(".receipt-rollback-*"))
        self.assertEqual(len(quarantines), 1)
        self.assertEqual(quarantines[0].read_bytes(), foreign)
        self.assertFalse(self.receipt.exists())
        self.assertFalse((self.raw / SERVICE / VERSION).exists())
        self.assertFalse(self.candidate.exists())

    def test_interruptions_clean_owned_stages_parents_and_partial_installs(self):
        for event in ("after_raw_staging", "during_candidate_staging", "after_raw_install"):
            with self.subTest(event=event):
                def hook(name, event=event):
                    if name == event:
                        raise KeyboardInterrupt()
                with self.assertRaises(KeyboardInterrupt):
                    collect(self.args(), adapters={SERVICE: Adapter()}, mutation_hook=hook)
                self.assertFalse(self.receipt.exists())
                self.assertFalse(self.candidate.exists())
                self.assertTrue((self.raw / SERVICE).is_dir())
                self.assertFalse(any(path.name.startswith(".stage-") for path in self.candidate_parent.iterdir()))

    def test_primitive_unavailable_fails_before_adapter_collection(self):
        adapter = Adapter()
        def unavailable(source_path, target_path):
            raise CollectionError("atomic no-replace unavailable")
        with self.assertRaisesRegex(CollectionError, "atomic no-replace unavailable"):
            collect(self.args(), adapters={SERVICE: adapter}, rename_noreplace=unavailable)
        self.assertEqual(adapter.modes, [])

    def test_every_selected_source_requires_payload_or_explicit_zero_closure(self):
        second = source(credential=None)
        second.update(sourceId="source-b", officialDatasetId="dataset-b",
                      canonicalDocumentUrl="https://docs-b.example.go.kr/data")
        second["endpoints"] = [{"url": "https://api-b.example.go.kr/v1", "credentialEnv": None,
                                "maxRequestsPerMinute": 60, "maxPageSize": 100}]
        self.write_registry([source(credential=None), second])
        with self.assertRaisesRegex(CollectionError, "incomplete source closure"):
            collect(self.args(), adapters={SERVICE: Adapter()})
        adapter = Adapter()
        result = adapter._raw()
        result["sources"].append({"sourceId": "source-b", "declaredTotal": 0, "rowCount": 0,
                                  "pageCount": 0, "paginationClosure": True, "pageIdentities": []})
        adapter._raw = lambda: result
        receipt = collect(self.args(), adapters={SERVICE: adapter})
        self.assertEqual(receipt["sourceIds"], ["source-a", "source-b"])
        self.assertEqual(receipt["sources"][1]["pageCount"], 0)

    def test_untrusted_record_content_never_leaks_through_failure(self):
        sentinel = "RECORD-CONTENT-SENTINEL"
        adapter = Adapter()
        adapter.normalize = lambda raw, context: [{"path": "records.json", "bytes": sentinel.encode(), "rows": 2}]
        with self.assertRaises(CollectionError) as caught:
            collect(self.args(), adapters={SERVICE: adapter})
        self.assertNotIn(sentinel, str(caught.exception))
        self.assertFalse(self.receipt.exists())
        self.assertFalse(self.candidate.exists())

    def test_credential_in_any_adapter_metadata_is_rejected_before_publication(self):
        mutations = []
        for mutate in (
            lambda raw: raw["rawPayloads"][0].update(pageIdentity=SECRET),
            lambda raw: raw["sources"][0].update(paginationClosure=SECRET),
            lambda raw: raw["sources"][0].update(pageIdentities=[SECRET]),
            lambda raw: raw["sources"][0].update(sourceId=SECRET),
        ):
            adapter = Adapter()
            original = adapter._raw
            def raw(original=original, mutate=mutate):
                value = original(); mutate(value); return value
            adapter._raw = raw
            mutations.append(adapter)
        adapter = Adapter()
        adapter.normalize = lambda raw, context: [{"path": SECRET + ".json", "bytes": b"[]", "rows": 0}]
        mutations.append(adapter)
        for adapter in mutations:
            with self.subTest(adapter=adapter), mock.patch.dict(os.environ, {"DATA_ATLAS_KEY": SECRET}):
                with self.assertRaises(CollectionError) as caught:
                    collect(self.args("live"), adapters={SERVICE: adapter})
                self.assertNotIn(SECRET, str(caught.exception))
                self.assertFalse(self.receipt.exists())
                self.assertFalse(self.candidate.exists())
                self.assertFalse((self.raw / SERVICE / VERSION).exists())
                for root in (self.base / "run", self.candidate_parent):
                    for path in root.rglob("*"):
                        if path.is_file():
                            self.assertNotIn(SECRET.encode(), path.read_bytes())

    def test_service_parents_must_be_preprovisioned(self):
        shutil.rmtree(self.raw / SERVICE)
        with self.assertRaisesRegex(CollectionError, "invalid raw service parent"):
            collect(self.args(), adapters={SERVICE: Adapter()})
        self.assertFalse((self.raw / SERVICE).exists())

    def test_registry_symlink_alias_is_rejected(self):
        target = self.registry
        alias = self.base / "registry-alias.json"
        alias.symlink_to(target)
        with self.assertRaises(CollectionError):
            collect(self.args(source_registry=str(alias)), adapters={SERVICE: Adapter()})

    def test_forbidden_paths_alias_overlap_and_collisions_leave_no_partial(self):
        sentinel = self.repo / "task7-protected-sentinel"
        sentinel.write_bytes(b"protected")
        try:
            bad_args = [
                self.args(raw_root=str(self.repo / "raw")),
                self.args(candidate=str(self.repo / "candidate")),
                self.args(receipt=str(self.repo / "receipt.json")),
                self.args(candidate=str(self.candidate_parent / "wrong")),
                self.args(raw_root=str(self.candidate_parent.parent)),
            ]
            alias = self.base / "repo-alias"
            alias.symlink_to(self.repo, target_is_directory=True)
            bad_args.append(self.args(raw_root=str(alias / "raw")))
            for args in bad_args:
                with self.subTest(args=args), self.assertRaises(CollectionError):
                    collect(args, adapters={SERVICE: Adapter()})
            self.assertEqual(sentinel.read_bytes(), b"protected")

            self.candidate.mkdir()
            with self.assertRaises(CollectionError):
                collect(self.args(), adapters={SERVICE: Adapter()})
            self.assertEqual(list(self.candidate.iterdir()), [])
        finally:
            sentinel.unlink(missing_ok=True)

    def test_adapter_failure_and_interrupt_clean_staging_and_receipt(self):
        for failure in (RuntimeError("secret body"), KeyboardInterrupt()):
            with self.subTest(failure=type(failure).__name__):
                with self.assertRaises(BaseException):
                    collect(self.args(), adapters={SERVICE: Adapter(fail=failure)})
                self.assertFalse(self.receipt.exists())
                self.assertFalse(self.candidate.exists())
                self.assertFalse((self.raw / SERVICE / VERSION).exists())
                self.assertFalse(any(".stage-" in p.name for p in self.run.iterdir()))


if __name__ == "__main__":
    unittest.main()
