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
import urllib.parse

import jsonschema

from scripts.data_atlas.http_transport import BoundedResponse, TransportError
from scripts.data_atlas import collect as collector
from scripts.data_atlas.collect import HTTPStatusError, TransientCollectionError, retry_page
from scripts.data_atlas.opendart_employees import ADAPTER
from scripts.tests.test_data_atlas_opendart_employees import canonical, clean_ledger, ledger


ROOT = Path(__file__).resolve().parents[2]
REGISTRY = ROOT / "data/data-atlas/sources.json"
FIXTURE = ROOT / "scripts/fixtures/data-atlas/opendart/employees-response.json"
PREVIOUS_SHARD = ROOT / "scripts/fixtures/data-atlas/opendart/previous/synthetic-previous-employment-shard.json"
SERVICE = "company-employment"
VERSION = "2026-12-05"
SECRET = "SENTINEL-OPENDART-KEY"


class FakeTransport:
    instances = []
    body = canonical(json.loads(FIXTURE.read_text())["requests"][0]["response"])

    def __init__(self, endpoint, **limits):
        self.endpoint = endpoint
        self.limits = limits
        self.requests = []
        self.__class__.instances.append(self)

    def request(self, url, **kwargs):
        self.requests.append((url, kwargs))
        return BoundedResponse(200, (("content-type", "application/json"),), self.body, "application/json", "utf-8")


class CompanyEmploymentCollectorTests(unittest.TestCase):
    def setUp(self):
        scratch = Path(os.environ.get("TMPDIR", "/tmp")).resolve()
        self.base = Path(tempfile.mkdtemp(prefix="atlas-task13-", dir=scratch))
        os.chmod(self.base, 0o700)
        self.run_root = self.base / "run"; self.run_root.mkdir(mode=0o700)
        self.raw = self.run_root / "raw"; self.raw.mkdir(mode=0o700)
        (self.raw / SERVICE).mkdir(mode=0o700)
        self.parent = scratch / "data-atlas-candidates" / SERVICE
        self.parent.mkdir(parents=True, exist_ok=True)
        os.chmod(scratch / "data-atlas-candidates", 0o700); os.chmod(self.parent, 0o700)
        self.candidate = self.parent / VERSION
        shutil.rmtree(self.candidate, ignore_errors=True)
        self.receipt = self.run_root / "collection-receipt.json"
        self.ledger_path = self.base / "ledger.json"
        self.write_ledger(clean_ledger(ledger()))
        FakeTransport.instances = []

    def tearDown(self):
        shutil.rmtree(self.base, ignore_errors=True)
        shutil.rmtree(self.candidate, ignore_errors=True)

    def write_ledger(self, value):
        data = canonical(value)
        self.ledger_path.write_bytes(data)
        self.pin = hashlib.sha256(data).hexdigest()

    def cli(self, mode, *, accept=False):
        args = ["--service", SERVICE, "--mode", mode, "--source-registry", str(REGISTRY),
                "--dataset-version", VERSION, "--raw-root", str(self.raw), "--candidate", str(self.candidate),
                "--receipt", str(self.receipt), "--identity-ledger", str(self.ledger_path),
                "--identity-ledger-sha256", self.pin, "--fixture-input", str(FIXTURE)]
        if accept: args.append("--accept-synthetic-input")
        return args

    def with_previous(self, args, *, pin=None):
        return args + ["--previous-employment-shard", str(PREVIOUS_SHARD),
                       "--previous-employment-shard-sha256",
                       pin if pin is not None else hashlib.sha256(PREVIOUS_SHARD.read_bytes()).hexdigest()]

    def all_bytes(self):
        paths = [path for path in self.base.rglob("*") if path.is_file()]
        if self.candidate.exists(): paths.extend(path for path in self.candidate.rglob("*") if path.is_file())
        return b"".join(path.read_bytes() for path in paths)

    def test_fixture_cli_compiles_exact_pre_render_candidate_without_credentials(self):
        real_get = os.environ.get
        def guarded(name, default=None):
            if name == "OPENDART_API_KEY": raise AssertionError("credential read")
            return real_get(name, default)
        with mock.patch("os.environ.get", side_effect=guarded):
            self.assertEqual(collector.main(self.cli("fixture", accept=True)), 0)
        self.assertTrue(self.receipt.is_file())
        receipt = json.loads(self.receipt.read_text())
        self.assertEqual((receipt["pageCount"], receipt["rowCount"]), (1, 2))
        self.assertEqual(receipt["sources"][0]["declaredTotal"], 2)
        self.assertEqual(receipt["sources"][0]["rowCount"], 2)
        self.assertEqual(receipt["rawFiles"][0]["rowCount"], 2)
        self.assertEqual(receipt["sourceIds"], ["opendart-employees"])
        self.assertEqual({item["path"] for item in receipt["candidateFiles"]}, {
            "compilation/lineage-receipt.json", "schemas/company-employment-v1.schema.json",
            "search-index.json", "shards/0000.json",
        })
        actual = {path.relative_to(self.candidate).as_posix() for path in self.candidate.rglob("*") if path.is_file()}
        self.assertEqual(actual, {"compilation/lineage-receipt.json", "schemas/company-employment-v1.schema.json",
                                  "search-index.json", "shards/0000.json"})
        self.assertFalse(any(path == "manifest.json" or path.startswith("verification/")
                             or path.endswith("candidate-v1.json") or path.endswith("source-decision-set.json")
                             for path in actual))
        self.assertFalse((self.candidate.parent / "candidate-v1.json").exists())
        self.assertFalse((self.candidate.parent / "source-decision-set.json").exists())
        self.assertNotIn(b"crtfc_key", self.all_bytes())
        schemas = ROOT / "data/data-atlas/schemas"
        for relative, schema_name in (
            ("search-index.json", "search-index-v1.schema.json"),
            ("shards/0000.json", "shard-v1.schema.json"),
        ):
            jsonschema.Draft202012Validator(json.loads((schemas / schema_name).read_text()),
                                            format_checker=jsonschema.FormatChecker()).validate(
                                                json.loads((self.candidate / relative).read_text()))
        shard = json.loads((self.candidate / "shards/0000.json").read_text())
        shard_inventory = next(item for item in receipt["candidateFiles"]
                               if item["path"] == "shards/0000.json")
        self.assertEqual(shard_inventory["recordCount"], 1)
        employment_schema = json.loads((schemas / "company-employment-v1.schema.json").read_text())
        for record in shard["records"]:
            jsonschema.Draft202012Validator(employment_schema, format_checker=jsonschema.FormatChecker()).validate(record)
            self.assertIn("opendart-employees", record["sourceRefs"])
        index = json.loads((self.candidate / "search-index.json").read_text())
        self.assertEqual([(item["id"], item["shard"]) for item in index["records"]],
                         [(item["id"], "shards/0000.json") for item in shard["records"]])

    def test_live_cli_validates_production_ledger_before_credential_and_makes_exact_request(self):
        self.write_ledger(clean_ledger(ledger(mode="production")))
        with mock.patch.dict(os.environ, {"OPENDART_API_KEY": SECRET}), \
                mock.patch.object(collector, "PinnedHTTPSConnection", FakeTransport):
            stdout, stderr = io.StringIO(), io.StringIO()
            with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
                self.assertEqual(collector.main(self.cli("live")), 0)
        request_transports = [item for item in FakeTransport.instances if item.requests]
        self.assertEqual(len(request_transports), 1)
        url, kwargs = request_transports[0].requests[0]
        parsed = urllib.parse.urlsplit(url)
        self.assertEqual(parsed.scheme + "://" + parsed.netloc + parsed.path, "https://opendart.fss.or.kr/api/empSttus.json")
        self.assertEqual(urllib.parse.parse_qs(parsed.query), {
            "crtfc_key": [SECRET], "corp_code": ["00000000"], "bsns_year": ["2025"], "reprt_code": ["11011"],
        })
        self.assertEqual(stdout.getvalue() + stderr.getvalue(), "")
        corpus = self.all_bytes() + str(self.receipt).encode()
        self.assertNotIn(SECRET.encode(), corpus)
        self.assertNotIn(SECRET, repr(json.loads(self.receipt.read_text())))
        raw = next((self.raw / SERVICE / VERSION).iterdir()).read_bytes()
        self.assertEqual(raw, FakeTransport.body)

    def test_live_attempt_lifecycle_retries_status_read_and_closes_every_attempt(self):
        good = FakeTransport.body

        class Response:
            def __init__(self, status, body=good, *, close_error=False):
                self.status, self.body, self.closed, self.close_error = status, body, False, close_error
            def close(self):
                self.closed = True
                if self.close_error:
                    raise RuntimeError("cleanup")

        class Transport:
            def __init__(self, outcome, events):
                self.outcome, self.events, self.closed = outcome, events, False
            def request(self, url, **kwargs):
                self.events.append(("request", url, kwargs))
                if isinstance(self.outcome, BaseException):
                    raise self.outcome
                return self.outcome
            def close(self):
                self.closed = True
                self.events.append(("transport-close",))
                raise RuntimeError("cleanup")

        class Context:
            mode = "live"; dataset_version = VERSION; source_observed_at = None
            def __init__(self, outcomes):
                self.outcomes, self.transports, self.events = list(outcomes), [], []
            def credential_for(self, source, endpoint): return SECRET
            def transport(self, source, endpoint):
                transport = Transport(self.outcomes.pop(0), self.events)
                self.transports.append(transport)
                return transport
            def fetch_page(self, operation, source, max_attempts=3):
                return retry_page(operation, retryable_statuses={429, 500, 502, 503, 504},
                                  sleep=lambda _: None, max_attempts=max_attempts)

        cases = [
            ([Response(503, close_error=True), Response(503), Response(200)], 3, True),
            ([Response(503), Response(503), Response(503)], 3, False),
            ([Response(400)], 1, False),
            ([TransportError("read failed"), Response(200)], 2, True),
        ]
        with mock.patch.object(ADAPTER, "_identity", return_value=({"00000000": "KR-BIZ-0000000000"}, "a" * 64)):
            for outcomes, attempts, success in cases:
                context = Context(outcomes)
                with self.subTest(statuses=[getattr(item, "status", type(item).__name__) for item in outcomes]):
                    if success:
                        result = ADAPTER.live(context)
                        self.assertEqual(result["rowCount"], 2)
                    else:
                        with self.assertRaises((HTTPStatusError, TransientCollectionError)):
                            ADAPTER.live(context)
                    self.assertEqual(len(context.transports), attempts)
                    self.assertTrue(all(item.closed for item in context.transports))
                    self.assertTrue(all(item.closed for item in outcomes if isinstance(item, Response)))
        self.assertNotIn(SECRET, repr(cases))

    def test_identity_failures_happen_before_credential_or_transport_and_write_nothing(self):
        real_get = os.environ.get
        for pin in ("0" * 64, self.pin):
            with self.subTest(pin=pin):
                if pin == self.pin:
                    self.write_ledger(clean_ledger(ledger(linked=False)))
                    pin = self.pin
                args = self.cli("live"); args[args.index("--identity-ledger-sha256") + 1] = pin
                def forbidden_get(name, default=None):
                    if name == "OPENDART_API_KEY": raise AssertionError("credential read")
                    return real_get(name, default)
                with mock.patch.object(collector, "PinnedHTTPSConnection", FakeTransport), \
                        mock.patch("scripts.data_atlas.collect.os.environ.get", side_effect=forbidden_get):
                    stderr = io.StringIO()
                    with contextlib.redirect_stderr(stderr):
                        self.assertEqual(collector.main(args), 1)
                self.assertEqual(stderr.getvalue(), "data-atlas-collector: collection-failed\n")
                self.assertFalse(any(item.requests for item in FakeTransport.instances))
                self.assertFalse(self.receipt.exists()); self.assertFalse(self.candidate.exists())
                self.assertFalse((self.raw / SERVICE / VERSION).exists())

    def test_previous_shard_failure_preflights_before_credential_or_transport(self):
        self.write_ledger(clean_ledger(ledger(mode="production")))
        real_get = os.environ.get
        def forbidden_get(name, default=None):
            if name == "OPENDART_API_KEY": raise AssertionError("credential read")
            return real_get(name, default)
        cases = (self.with_previous(self.cli("live"), pin="0" * 64),
                 self.cli("live") + ["--previous-employment-shard", str(PREVIOUS_SHARD)])
        for args in cases:
            FakeTransport.instances = []
            with mock.patch.object(collector, "PinnedHTTPSConnection", FakeTransport), \
                    mock.patch("scripts.data_atlas.collect.os.environ.get", side_effect=forbidden_get):
                stderr = io.StringIO()
                with contextlib.redirect_stderr(stderr):
                    self.assertEqual(collector.main(args), 1)
            self.assertEqual(stderr.getvalue(), "data-atlas-collector: collection-failed\n")
            self.assertFalse(any(item.requests for item in FakeTransport.instances))
            self.assertFalse(self.receipt.exists()); self.assertFalse(self.candidate.exists())
            self.assertFalse((self.raw / SERVICE / VERSION).exists())


if __name__ == "__main__":
    unittest.main()
