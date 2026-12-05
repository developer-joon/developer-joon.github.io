import argparse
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

from scripts.data_atlas.collect import (
    CollectionError,
    HTTPStatusError,
    TransientCollectionError,
    collect,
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


def source(status="approved", credential="DATA_ATLAS_KEY", extra=None):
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
    def __init__(self, fail=None, page_count=1, row_count=2, source_total=2, closure=True):
        self.fail = fail
        self.page_count = page_count
        self.row_count = row_count
        self.source_total = source_total
        self.closure = closure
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
            "rawPayloads": [{"path": "page-1.json", "bytes": b'{"rows":[1,2]}', "sourceId": "source-a", "pageIdentity": "1"}],
            "pageCount": self.page_count,
            "rowCount": self.row_count,
            "sourceTotal": self.source_total,
            "paginationClosure": self.closure,
            "pageIdentities": ["1"] if self.page_count == 1 else [str(i) for i in range(self.page_count)],
        }

    def normalize(self, raw_result, context):
        self.normalized.append(raw_result)
        return [{"path": "records.json", "bytes": b'[{"id":1},{"id":2}]\n', "rows": self.row_count}]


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

    def test_success_writes_exact_verified_inventories_and_receipt_last(self):
        adapter = Adapter()
        with mock.patch.dict(os.environ, {"DATA_ATLAS_KEY": SECRET}):
            result = collect(self.args("live"), adapters={SERVICE: adapter}, transport_factory=lambda endpoint, **kw: (endpoint, kw))
        self.assertEqual(result["schemaVersion"], "collection-receipt-v1")
        self.assertEqual(adapter.modes, ["live"])
        self.assertEqual(len(adapter.normalized), 1)
        self.assertEqual(adapter.contexts[0].credential_for("source-a", "https://api.example.go.kr/v1"), SECRET)
        raw_leaf = self.raw / SERVICE / VERSION
        self.assertEqual([p.name for p in raw_leaf.iterdir()], ["page-1.json"])
        self.assertEqual([p.name for p in self.candidate.iterdir()], ["records.json"])
        receipt = json.loads(self.receipt.read_text())
        raw_bytes = (raw_leaf / "page-1.json").read_bytes()
        self.assertEqual(receipt["rawFiles"], [{"path": "page-1.json", "sha256": hashlib.sha256(raw_bytes).hexdigest(), "bytes": len(raw_bytes)}])
        self.assertEqual(receipt["candidateFiles"][0]["path"], "records.json")
        self.assertEqual(receipt["sourceIds"], ["source-a"])
        self.assertEqual(receipt["endpointOrigins"], ["https://api.example.go.kr"])
        self.assertEqual(receipt["failedPages"], [])
        self.assertNotIn(SECRET, self.receipt.read_text())
        self.assertFalse(any(".stage-" in p.name for p in self.run.iterdir()))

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
            "rawPayloads": [{"path": "page-1.json", "bytes": SECRET.encode(), "sourceId": "source-a", "pageIdentity": "1"}],
            "pageCount": 1, "rowCount": 2, "sourceTotal": 2, "paginationClosure": True, "pageIdentities": ["1"],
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

    def test_raw_and_receipt_must_share_exact_external_run_layout(self):
        elsewhere = self.base / "elsewhere"
        elsewhere.mkdir(mode=0o700)
        with self.assertRaises(CollectionError):
            collect(self.args(receipt=str(elsewhere / "collection-receipt.json")), adapters={SERVICE: Adapter()})
        with self.assertRaises(CollectionError):
            collect(self.args(raw_root=str(self.run)), adapters={SERVICE: Adapter()})

    def test_retry_matrix_is_three_total_attempts(self):
        for error, expected in [(TransientCollectionError(), 3), (HTTPStatusError(429), 3), (HTTPStatusError(503), 3), (HTTPStatusError(401), 1), (ValueError(), 1)]:
            calls = []
            def operation():
                calls.append(1)
                raise error
            with self.subTest(error=type(error).__name__, status=getattr(error, "status", None)), self.assertRaises(Exception):
                retry_page(operation, retryable_statuses={401, 429, 503}, sleep=lambda _: None)
            self.assertEqual(len(calls), expected)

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
