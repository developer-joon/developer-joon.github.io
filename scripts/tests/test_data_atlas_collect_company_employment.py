import contextlib
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest import mock
import urllib.parse

import jsonschema

from scripts.data_atlas.http_transport import BoundedResponse, TransportError
from scripts.data_atlas import collect as collector
from scripts.data_atlas.collect import HTTPStatusError, TransientCollectionError, retry_page
from scripts.data_atlas.opendart_employees import ADAPTER, EmployeesError, OpenDartEmployeesAdapter, _raw_result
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

        lineage = json.loads((self.candidate / "compilation/lineage-receipt.json").read_text())
        self.assertIs(lineage["synthetic"], True)
        rendered = self.parent / f"{VERSION}-rendered"
        shutil.rmtree(rendered, ignore_errors=True)
        self.addCleanup(shutil.rmtree, rendered, ignore_errors=True)
        completed = subprocess.run([
            "node", "scripts/renderers/company_employment.mjs", "--input", str(self.candidate),
            "--output", str(rendered), "--generated-at", "2026-12-06T00:00:00Z",
            "--previous-dataset-version", "none",
        ], cwd=ROOT, capture_output=True, text=True, timeout=30)
        self.assertEqual((completed.returncode, completed.stdout, completed.stderr), (0, "", ""))
        manifest = json.loads((rendered / "manifest.json").read_text())
        self.assertEqual(manifest["releaseState"], "unavailable")
        html = (rendered / manifest["pages"][0]["path"]).read_text()
        self.assertIn('<meta name="robots" content="noindex,follow">', html)
        self.assertFalse((rendered / "sitemap.xml").exists())

    def test_compiler_provenance_is_adapter_owned_and_cannot_be_replayed(self):
        sources = tuple(item for item in json.loads(REGISTRY.read_text())["sources"]
                        if item["service"] == SERVICE and item["status"] == "approved")
        context = collector.AdapterContext(
            service=SERVICE, mode="fixture", dataset_version=VERSION, sources=sources,
            identity_ledger=str(self.ledger_path), identity_ledger_sha256=self.pin,
            fixture_input=str(FIXTURE), accept_synthetic_input=True,
            decoded_bytes_limit=32 * 1024 * 1024,
        )
        raw_result = ADAPTER.fixture(context)

        production_ledger = self.base / "production-ledger.json"
        production_bytes = canonical(clean_ledger(ledger(mode="production")))
        production_ledger.write_bytes(production_bytes)
        context.mode = "live"
        context.identity_ledger = str(production_ledger)
        context.identity_ledger_sha256 = hashlib.sha256(production_bytes).hexdigest()
        with self.assertRaisesRegex(EmployeesError, "collection provenance mismatch"):
            ADAPTER.normalize(raw_result, context)

        context.mode = "fixture"
        context.identity_ledger = str(self.ledger_path)
        context.identity_ledger_sha256 = self.pin
        with self.assertRaisesRegex(EmployeesError, "collection provenance mismatch"):
            ADAPTER.normalize(dict(raw_result), context)

    def test_no_api_or_cli_argument_can_relabel_fixture_provenance(self):
        from scripts.data_atlas import opendart_employees

        self.assertFalse(hasattr(opendart_employees, "build_candidate_files"))
        for option in ("--synthetic", "--provenance", "--collection-origin"):
            with self.subTest(option=option):
                stderr = io.StringIO()
                with contextlib.redirect_stderr(stderr):
                    self.assertEqual(collector.main(self.cli("fixture", accept=True) + [option, "false"]), 1)
                self.assertEqual(stderr.getvalue(), "data-atlas-collector: collection-failed\n")
                self.assertFalse(self.candidate.exists())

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
        lineage = json.loads((self.candidate / "compilation/lineage-receipt.json").read_text())
        self.assertIs(lineage["synthetic"], False)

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
            decoded_bytes_limit = 32 * 1024 * 1024
            sources = ({"sourceId": "opendart-employees", "endpoints": [{
                "url": "https://opendart.fss.or.kr/api/empSttus.json",
                "maxRequestsPerMinute": 10, "maxPageSize": 1000,
            }]},)
            def __init__(self, outcomes):
                self.outcomes, self.transports, self.events = list(outcomes), [], []
                self.now = 0.0
            def monotonic(self): return self.now
            def pacing_sleep(self, seconds): self.now += seconds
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
        for outcomes, attempts, success in cases:
            context = Context(outcomes)
            adapter = OpenDartEmployeesAdapter(monotonic=context.monotonic, sleep=context.pacing_sleep)
            with mock.patch.object(adapter, "_identity", return_value=({"00000000": "KR-BIZ-0000000000"}, "a" * 64)):
                with self.subTest(statuses=[getattr(item, "status", type(item).__name__) for item in outcomes]):
                    if success:
                        result = adapter.live(context)
                        self.assertEqual(result["rowCount"], 2)
                    else:
                        with self.assertRaises((HTTPStatusError, TransientCollectionError)):
                            adapter.live(context)
                    self.assertEqual(len(context.transports), attempts)
                    self.assertTrue(all(item.closed for item in context.transports))
                    self.assertTrue(all(item.closed for item in outcomes if isinstance(item, Response)))
        self.assertNotIn(SECRET, repr(cases))

    def test_live_paces_every_transport_attempt_across_companies_and_retries(self):
        class Clock:
            def __init__(self):
                self.now = 0.0
                self.sleeps = []
            def monotonic(self): return self.now
            def sleep(self, seconds):
                self.sleeps.append(seconds)
                self.now += seconds

        class Response:
            def __init__(self, status, body): self.status, self.body = status, body
            def close(self): pass

        class Transport:
            def __init__(self, context): self.context = context
            def request(self, url, **kwargs):
                self.context.starts.append(self.context.clock.now)
                self.context.clock.now += self.context.operation_seconds
                code = urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)["corp_code"][0]
                value = json.loads(FakeTransport.body)
                for row in value["list"]:
                    row["corp_code"] = code
                return Response(self.context.statuses.pop(0) if self.context.statuses else 200,
                                canonical(value))
            def close(self): pass

        class Context:
            mode = "live"; dataset_version = VERSION; source_observed_at = None
            decoded_bytes_limit = 32 * 1024 * 1024
            sources = ({"sourceId": "opendart-employees", "endpoints": [{
                "url": "https://opendart.fss.or.kr/api/empSttus.json",
                "maxRequestsPerMinute": 10, "maxPageSize": 1000,
            }]},)
            def __init__(self, clock, statuses=(), operation_seconds=0.0):
                self.clock, self.statuses = clock, list(statuses)
                self.operation_seconds, self.starts = operation_seconds, []
            def credential_for(self, source, endpoint): return SECRET
            def transport(self, source, endpoint): return Transport(self)
            def fetch_page(self, operation, source, max_attempts=3):
                return retry_page(operation, retryable_statuses={503}, sleep=self.clock.sleep,
                                  max_attempts=max_attempts)

        clock = Clock()
        adapter = OpenDartEmployeesAdapter(monotonic=clock.monotonic, sleep=clock.sleep)
        identities = {f"{index:08d}": f"KR-BIZ-{index:010d}" for index in range(11)}
        context = Context(clock)
        with mock.patch.object(adapter, "_identity", return_value=(identities, "a" * 64)):
            result = adapter.live(context)
        self.assertEqual(result["pageCount"], 11)
        self.assertEqual(context.starts, [index * 6.0 for index in range(11)])
        self.assertNotIn(SECRET, repr(result))

        clock = Clock()
        adapter = OpenDartEmployeesAdapter(monotonic=clock.monotonic, sleep=clock.sleep)
        context = Context(clock, statuses=(503, 200), operation_seconds=2.0)
        with mock.patch.object(adapter, "_identity", return_value=({"00000000": "KR-BIZ-0000000000"}, "a" * 64)):
            adapter.live(context)
        self.assertEqual(context.starts, [0.0, 6.0])
        self.assertEqual(clock.sleeps, [1, 3.0])

    def test_live_bounds_aggregate_response_bytes_before_parse_or_retention(self):
        mebibyte = 1024 * 1024
        limit = 32 * mebibyte

        def body(size):
            envelope = b'{"status":"000","message":"","list":[]}'
            return envelope + b" " * (size - len(envelope))

        class Response:
            status = 200
            def __init__(self, content):
                self.body, self.closed = content, False
            def close(self): self.closed = True

        class Transport:
            def __init__(self, context): self.context, self.closed = context, False
            def request(self, url, **kwargs):
                response = Response(self.context.bodies.pop(0))
                self.context.responses.append(response)
                return response
            def close(self): self.closed = True

        class Context:
            mode = "live"; dataset_version = VERSION; source_observed_at = None
            decoded_bytes_limit = limit
            sources = ({"sourceId": "opendart-employees", "endpoints": [{
                "url": "https://opendart.fss.or.kr/api/empSttus.json",
                "maxRequestsPerMinute": 10, "maxPageSize": 1000,
            }]},)
            def __init__(self, bodies):
                self.bodies, self.responses, self.transports = list(bodies), [], []
            def credential_for(self, source, endpoint): return SECRET
            def transport(self, source, endpoint):
                transport = Transport(self); self.transports.append(transport); return transport
            def fetch_page(self, operation, source, max_attempts=3): return operation()

        identities = {f"{index:08d}": f"KR-BIZ-{index:010d}" for index in range(3)}
        parsed = {"status": "000", "message": "", "list": []}
        cases = (
            ((12 * mebibyte, 12 * mebibyte, 8 * mebibyte), True, 3),
            ((12 * mebibyte, 12 * mebibyte, 8 * mebibyte + 1), False, 2),
            ((12 * mebibyte, 12 * mebibyte, 12 * mebibyte), False, 2),
        )
        for sizes, accepted, parse_count in cases:
            context = Context([body(size) for size in sizes])
            readings = iter((0.0, 6.0, 12.0))
            adapter = OpenDartEmployeesAdapter(monotonic=lambda: next(readings), sleep=lambda _: None)
            with self.subTest(sizes=sizes), \
                    mock.patch.object(adapter, "_identity", return_value=(identities, "a" * 64)), \
                    mock.patch("scripts.data_atlas.opendart_employees.parse_response",
                               return_value=parsed) as parse, \
                    mock.patch("scripts.data_atlas.opendart_employees._raw_result",
                               wraps=_raw_result) as finish:
                if accepted:
                    result = adapter.live(context)
                    self.assertEqual(result["pageCount"], 3)
                    self.assertEqual(finish.call_count, 1)
                else:
                    with self.assertRaisesRegex(EmployeesError, "^response byte limit exceeded$"):
                        adapter.live(context)
                    self.assertEqual(finish.call_count, 0)
                self.assertEqual(parse.call_count, parse_count)
            self.assertTrue(all(item.closed for item in context.responses))
            self.assertTrue(all(item.closed for item in context.transports))
            self.assertNotIn(SECRET, repr(context.responses))

    def test_fixture_bounds_canonical_response_bytes_before_parse_or_append(self):
        fixture = json.loads(FIXTURE.read_text())
        fixture["requests"] = [fixture["requests"][0]] * 3
        context = mock.Mock(mode="fixture", fixture_input=FIXTURE, accept_synthetic_input=True,
                            dataset_version=VERSION, source_observed_at=None, decoded_bytes_limit=8,
                            sources=({"sourceId": "opendart-employees", "endpoints": [{
                                "url": "https://opendart.fss.or.kr/api/empSttus.json", "maxPageSize": 1000,
                            }]},))
        parsed = {"status": "000", "message": "", "list": []}
        adapter = OpenDartEmployeesAdapter()
        with mock.patch("scripts.data_atlas.opendart_employees.load_fixture", return_value=fixture), \
                mock.patch.object(adapter, "_identity", return_value=({"00000000": "KR-BIZ-0000000000"}, "a" * 64)), \
                mock.patch("scripts.data_atlas.opendart_employees.canonical_bytes",
                           side_effect=(b"1234", b"5678", b"9")), \
                mock.patch("scripts.data_atlas.opendart_employees.parse_response",
                           return_value=parsed) as parse, \
                mock.patch("scripts.data_atlas.opendart_employees._raw_result") as finish:
            with self.assertRaisesRegex(EmployeesError, "^response byte limit exceeded$"):
                adapter.fixture(context)
        self.assertEqual(parse.call_count, 2)
        self.assertEqual(finish.call_count, 0)

    def test_pacer_fails_closed_on_monotonic_anomalies_without_busy_looping(self):
        readings = iter((10.0, 9.0, 15.0))
        sleeps = []
        adapter = OpenDartEmployeesAdapter(monotonic=lambda: next(readings),
                                           sleep=lambda seconds: sleeps.append(seconds))
        first = adapter._pace(None, 6.0)
        with self.assertRaisesRegex(EmployeesError, "request pacing failed"):
            adapter._pace(first, 6.0)
        self.assertEqual(sleeps, [6.0])

        adapter = OpenDartEmployeesAdapter(monotonic=lambda: float("nan"), sleep=lambda _: None)
        with self.assertRaisesRegex(EmployeesError, "request pacing failed"):
            adapter._pace(None, 6.0)

    def test_fixture_rejects_aggregate_overflow_before_offending_page_state_is_retained(self):
        class OffendingRows(list):
            def __iter__(self):
                raise AssertionError("offending candidate rows retained")

        fixture = json.loads(FIXTURE.read_text())
        fixture["requests"] = [fixture["requests"][0], fixture["requests"][0]]
        context = mock.Mock(mode="fixture", fixture_input=FIXTURE, accept_synthetic_input=True,
                            dataset_version=VERSION, source_observed_at=None,
                            decoded_bytes_limit=32 * 1024 * 1024,
                            sources=({"sourceId": "opendart-employees", "endpoints": [{
                                "url": "https://opendart.fss.or.kr/api/empSttus.json", "maxPageSize": 1000,
                            }]},))
        accepted = {"list": json.loads(FIXTURE.read_text())["requests"][0]["response"]["list"]}
        offending = {"list": OffendingRows([object()])}
        adapter = OpenDartEmployeesAdapter(sleep=lambda _: (_ for _ in ()).throw(
            AssertionError("fixture pacing sleep called")))
        with mock.patch("scripts.data_atlas.opendart_employees.load_fixture", return_value=fixture), \
                mock.patch.object(adapter, "_identity", return_value=({"00000000": "KR-BIZ-0000000000"}, "a" * 64)), \
                mock.patch("scripts.data_atlas.opendart_employees.canonical_bytes", return_value=b"page"), \
                mock.patch("scripts.data_atlas.opendart_employees.parse_response", side_effect=[accepted, offending]), \
                mock.patch("scripts.data_atlas.opendart_employees.MAX_ROWS", 2):
            with self.assertRaisesRegex(EmployeesError, "response row limit exceeded"):
                adapter.fixture(context)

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
