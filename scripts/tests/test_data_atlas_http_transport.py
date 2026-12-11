import gzip
import io
import json
import socket
import ssl
import unittest
import warnings
import zipfile

from scripts.data_atlas.http_transport import (
    COMPRESSION_RATIO,
    HEADER_BYTES,
    WIRE_BYTES,
    PinnedHTTPSConnection,
    TransportError,
    bounded_json_loads,
    iter_bounded_xml,
    read_bounded_zip,
)


class FakeSocket:
    def __init__(self, peer="93.184.216.34"):
        self.peer = (peer, 443)
        self.timeouts = []
        self.closed = False
        self.sent = b""

    def settimeout(self, value):
        self.timeouts.append(value)

    def getpeername(self):
        return self.peer

    def sendall(self, data):
        self.sent += data

    def close(self):
        self.closed = True


class FakeTLS(FakeSocket):
    pass


class FakeContext:
    def __init__(self, tls=None, error=None):
        self.tls = tls or FakeTLS()
        self.error = error
        self.server_hostname = None

    def wrap_socket(self, sock, *, server_hostname):
        self.server_hostname = server_hostname
        if self.error:
            raise self.error
        self.tls.peer = sock.peer
        return self.tls


class FakeResponse:
    def __init__(self, status=200, headers=None, body=b"ok", chunks=None):
        self.status = status
        self.reason = "OK"
        self._headers = headers or [("Content-Type", "application/json")]
        self._body = io.BytesIO(body)
        self._chunks = iter(chunks) if chunks is not None else None
        self.closed = False
        self.read_calls = 0

    def getheaders(self):
        return self._headers

    def read(self, size=-1):
        self.read_calls += 1
        if self._chunks is not None:
            try:
                return next(self._chunks)
            except StopIteration:
                return b""
        return self._body.read(size)

    def close(self):
        self.closed = True


class TransportTests(unittest.TestCase):
    def make(self, *, answers=("93.184.216.34",), response=None, peers=None, context=None):
        calls = {"resolve": 0, "connect": []}
        sockets = []

        def resolver(host, port, **kwargs):
            calls["resolve"] += 1
            return [(socket.AF_INET6 if ":" in ip else socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, port)) for ip in answers]

        peer_iter = iter(peers or answers)

        def connector(address, timeout):
            calls["connect"].append((address, timeout))
            sock = FakeSocket(next(peer_iter))
            sockets.append(sock)
            return sock

        response = response or FakeResponse(headers=[("Content-Type", "application/json"), ("Content-Length", "2")], body=b"{}")
        context = context or FakeContext()
        transport = PinnedHTTPSConnection(
            "https://api.example.go.kr:443/v1",
            resolver=resolver,
            socket_factory=connector,
            ssl_context_factory=lambda: context,
            response_factory=lambda _: response,
        )
        return transport, calls, sockets, context, response

    def test_rejects_unsafe_url_shapes_and_wrong_authority(self):
        transport, calls, _, _, _ = self.make()
        bad = [
            "http://api.example.go.kr/v1",
            "https://u:p@api.example.go.kr/v1",
            "https://api.example.go.kr/v1#fragment",
            "https://other.example.go.kr/v1",
            "https://api.example.go.kr:444/v1",
            "https://api.example.go.kr:0/v1",
            "https://api.example.go.kr:65536/v1",
        ]
        for url in bad:
            with self.subTest(url=url), self.assertRaises(TransportError):
                transport.request(url)
        self.assertEqual(calls["resolve"], 0)

    def test_untrusted_request_enum_types_are_rejected_before_membership(self):
        hostile_values = ([], {}, 7, True, None)
        for hostile in hostile_values[:-1]:
            transport, calls, _, _, _ = self.make()
            with self.subTest(field="url", hostile=type(hostile).__name__), \
                    self.assertRaisesRegex(TransportError, "^invalid endpoint$"):
                transport.request(hostile)
            self.assertEqual(calls["resolve"], 0)

        for hostile in hostile_values:
            transport, calls, _, _, _ = self.make()
            with self.subTest(field="method", hostile=type(hostile).__name__), \
                    self.assertRaises(TransportError):
                transport.request(method=hostile)
            self.assertEqual(calls["resolve"], 0)

        for hostile in hostile_values:
            response = FakeResponse(headers=[("Content-Type", "application/json")], body=b"{}")
            transport, calls, _, _, _ = self.make(response=response)
            allowlist = ["application/json", hostile]
            with self.subTest(field="content type", hostile=type(hostile).__name__), \
                    self.assertRaisesRegex(TransportError, "^invalid content type allowlist$"):
                transport.request(content_types=allowlist)
            self.assertEqual(calls["resolve"], 0)

    def test_rejects_entire_dns_set_when_large_or_non_global(self):
        for answers in [("93.184.216.34",) * 9, ("93.184.216.34", "10.0.0.1"),
                        ("::ffff:10.0.0.1",), ("::ffff:93.184.216.34",)]:
            transport, calls, _, _, _ = self.make(answers=answers)
            with self.subTest(answers=answers), self.assertRaises(TransportError):
                transport.request("https://api.example.go.kr/v1")
            self.assertEqual(calls["connect"], [])

    def test_untrusted_dns_and_response_status_types_are_rejected_first(self):
        for hostile in ([], {}, True, None):
            def resolver(host, port, **kwargs):
                return [(hostile, socket.SOCK_STREAM, 6, "", ("93.184.216.34", port))]

            transport = PinnedHTTPSConnection("https://api.example.go.kr/v1", resolver=resolver)
            with self.subTest(field="address family", hostile=type(hostile).__name__), \
                    self.assertRaisesRegex(TransportError, "^unsafe DNS response$"):
                transport.request()

        for hostile in ([], {}, "200", True, None):
            response = FakeResponse()
            response.status = hostile
            transport, _, _, _, _ = self.make(response=response)
            with self.subTest(field="status", hostile=type(hostile).__name__), \
                    self.assertRaisesRegex(TransportError, "^invalid response status$"):
                transport.request()

    def test_pins_once_uses_sni_host_header_and_timeouts(self):
        transport, calls, _, context, _ = self.make()
        result = transport.request("https://api.example.go.kr/v1", content_types={"application/json"})
        self.assertEqual(result.body, b"{}")
        self.assertEqual(calls["resolve"], 1)
        self.assertEqual(calls["connect"], [(('93.184.216.34', 443), 10)])
        self.assertEqual(context.server_hostname, "api.example.go.kr")
        self.assertIn(b"Host: api.example.go.kr\r\n", context.tls.sent)
        self.assertEqual(context.tls.timeouts, [30])

    def test_hypothetical_second_resolution_cannot_rebind_pinned_answers(self):
        calls = []
        response = FakeResponse(headers=[("Content-Type", "application/json")], body=b"{}")
        def resolver(host, port, **kwargs):
            calls.append(1)
            answer = "93.184.216.34" if len(calls) == 1 else "10.0.0.1"
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (answer, port))]
        transport = PinnedHTTPSConnection("https://api.example.go.kr/v1", resolver=resolver,
                                          socket_factory=lambda address, timeout: FakeSocket(address[0]),
                                          ssl_context_factory=FakeContext, response_factory=lambda _: response)
        self.assertEqual(transport.request().body, b"{}")
        self.assertEqual(len(calls), 1)

    def test_fallback_is_only_within_validated_set_and_peer_must_match(self):
        answers = ("93.184.216.34", "1.1.1.1")
        attempts = []
        response = FakeResponse(headers=[("Content-Type", "application/json")], body=b"{}")

        def resolver(host, port, **kwargs):
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, port)) for ip in answers]

        def connector(address, timeout):
            attempts.append(address)
            if len(attempts) == 1:
                raise OSError("secret query failure")
            return FakeSocket("1.1.1.1")

        transport = PinnedHTTPSConnection("https://api.example.go.kr/v1", resolver=resolver, socket_factory=connector,
                                          ssl_context_factory=FakeContext, response_factory=lambda _: response)
        self.assertEqual(transport.request("https://api.example.go.kr/v1").body, b"{}")
        self.assertEqual(attempts, [("93.184.216.34", 443), ("1.1.1.1", 443)])

        transport, _, sockets, _, _ = self.make(peers=("1.1.1.1",))
        with self.assertRaisesRegex(TransportError, "connection failed"):
            transport.request("https://api.example.go.kr/v1")
        self.assertTrue(sockets[0].closed)

    def test_tls_failure_redirect_and_every_failure_close(self):
        transport, _, sockets, _, _ = self.make(context=FakeContext(error=ssl.SSLCertVerificationError("hostname secret")))
        with self.assertRaisesRegex(TransportError, "connection failed"):
            transport.request("https://api.example.go.kr/v1")
        self.assertTrue(sockets[0].closed)

        response = FakeResponse(status=302, headers=[("Location", "https://evil.invalid/?secret=x")])
        transport, _, _, context, response = self.make(response=response)
        with self.assertRaisesRegex(TransportError, "redirect rejected"):
            transport.request("https://api.example.go.kr/v1")
        self.assertTrue(response.closed)
        self.assertTrue(context.tls.closed)

    def test_head_uses_representation_length_without_reading_a_body(self):
        response = FakeResponse(headers=[("Content-Type", "application/json"), ("Content-Length", "123")], body=b"")
        transport, _, _, _, response = self.make(response=response)
        result = transport.request(method="HEAD")
        self.assertEqual(result.body, b"")
        self.assertEqual(response.read_calls, 0)
        self.assertTrue(response.closed)

        response = FakeResponse(headers=[("Content-Type", "application/json"), ("Content-Length", "123")], body=b"")
        transport, _, _, _, response = self.make(response=response)
        with self.assertRaisesRegex(TransportError, "content length mismatch"):
            transport.request(method="GET")
        self.assertTrue(response.closed)

    def test_bodyless_statuses_do_not_read_and_validate_allowed_framing(self):
        for status in (204, 304):
            response = FakeResponse(status=status, headers=[("X-Test", "bodyless")], body=b"unexpected")
            transport, _, _, _, response = self.make(response=response)
            result = transport.request(method="HEAD" if status == 304 else "GET")
            self.assertEqual(result.body, b"")
            self.assertEqual(response.read_calls, 0)
            self.assertTrue(response.closed)

        response = FakeResponse(status=204, headers=[("Content-Type", "application/json"), ("Transfer-Encoding", "chunked")])
        transport, _, _, _, response = self.make(response=response)
        with self.assertRaisesRegex(TransportError, "prohibited response framing"):
            transport.request()
        self.assertEqual(response.read_calls, 0)
        self.assertTrue(response.closed)

    def test_header_framing_and_content_type_fail_closed(self):
        cases = [
            [("X", "a" * HEADER_BYTES), ("Content-Type", "application/json")],
            [("Content-Length", "1"), ("Content-Length", "2"), ("Content-Type", "application/json")],
            [("Content-Length", "2"), ("Transfer-Encoding", "chunked"), ("Content-Type", "application/json")],
            [("Transfer-Encoding", "gzip"), ("Content-Type", "application/json")],
            [("Content-Type", "text/html")],
        ]
        for headers in cases:
            response = FakeResponse(headers=headers, body=b"{}")
            transport, _, _, _, _ = self.make(response=response)
            with self.subTest(headers=headers), self.assertRaises(TransportError):
                transport.request("https://api.example.go.kr/v1", content_types={"application/json"})
            self.assertTrue(response.closed)

    def test_strict_header_and_content_type_grammar(self):
        bad_headers = [
            [("Bad Name", "x"), ("Content-Type", "application/json")],
            [("X-Test", "x\r\ny"), ("Content-Type", "application/json")],
            [("Content-Type", 'application/json; charset="utf-8')],
            [("Content-Type", "application/json; charset=utf-8; charset=us-ascii")],
            [("Content-Type", "application/json; =utf-8")],
            [("Content-Encoding", "gzip, identity"), ("Content-Type", "application/json")],
        ]
        for headers in bad_headers:
            response = FakeResponse(headers=headers, body=b"{}")
            transport, _, _, _, _ = self.make(response=response)
            with self.subTest(headers=headers), self.assertRaises(TransportError):
                transport.request(content_types={"application/json"})
        response = FakeResponse(headers=[("Content-Type", 'application/json; charset="utf-8"')], body=b"{}")
        transport, _, _, _, _ = self.make(response=response)
        self.assertEqual(transport.request().charset, "utf-8")
        transport, calls, _, _, _ = self.make()
        with self.assertRaises(TransportError):
            transport.request(headers={"Bad Name": "x"})
        with self.assertRaises(TransportError):
            transport.request(headers={"X-Test": "x\r\ny"})
        self.assertEqual(calls["resolve"], 0)

    def test_connect_and_read_timeouts_are_real_sanitized_and_closed(self):
        resolves = []
        attempts = []
        def resolver(host, port, **kwargs):
            resolves.append((host, port))
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, port)) for ip in ("93.184.216.34", "1.1.1.1")]
        def timeout_connector(address, timeout):
            attempts.append((address, timeout))
            raise socket.timeout("SECRET-PATH-/tmp/credential")
        transport = PinnedHTTPSConnection("https://api.example.go.kr/v1", resolver=resolver,
                                          socket_factory=timeout_connector, ssl_context_factory=FakeContext)
        with self.assertRaisesRegex(TransportError, "connection failed") as caught:
            transport.request()
        self.assertNotIn("SECRET", str(caught.exception))
        self.assertEqual(len(resolves), 1)
        self.assertEqual(attempts, [(('93.184.216.34', 443), 10), (('1.1.1.1', 443), 10)])

        class TimeoutResponse(FakeResponse):
            def read(self, size=-1):
                raise socket.timeout("SECRET-READ")
        response = TimeoutResponse()
        transport, calls, sockets, context, response = self.make(response=response)
        with self.assertRaisesRegex(TransportError, "request timed out") as caught:
            transport.request()
        self.assertNotIn("SECRET", str(caught.exception))
        self.assertEqual(calls["resolve"], 1)
        self.assertEqual(len(calls["connect"]), 1)
        self.assertTrue(response.closed)
        self.assertTrue(context.tls.closed)

    def test_wire_decode_encoding_boundaries_and_stream_close(self):
        response = FakeResponse(headers=[("Content-Type", "application/octet-stream")], body=b"x" * WIRE_BYTES)
        transport, _, _, _, _ = self.make(response=response)
        self.assertEqual(len(transport.request("https://api.example.go.kr/v1", content_types={"application/octet-stream"}).body), WIRE_BYTES)

        response = FakeResponse(headers=[("Content-Type", "application/octet-stream")], chunks=[b"x" * WIRE_BYTES, b"x"])
        transport, _, _, _, _ = self.make(response=response)
        with self.assertRaises(TransportError):
            transport.request("https://api.example.go.kr/v1", content_types={"application/octet-stream"})
        self.assertTrue(response.closed)

        for encoding in ("br", "gzip, identity"):
            response = FakeResponse(headers=[("Content-Type", "application/json"), ("Content-Encoding", encoding)], body=b"x")
            transport, _, _, _, _ = self.make(response=response)
            with self.assertRaises(TransportError):
                transport.request("https://api.example.go.kr/v1")

        for body in (gzip.compress(b"x" * 1000), gzip.compress(b"hello")[:-2]):
            response = FakeResponse(headers=[("Content-Type", "application/json"), ("Content-Encoding", "gzip")], body=body)
            transport, _, _, _, _ = self.make(response=response)
            if len(gzip.compress(b"x" * 1000)) * COMPRESSION_RATIO < 1000:
                with self.assertRaises(TransportError):
                    transport.request("https://api.example.go.kr/v1")
            else:
                with self.assertRaises(TransportError):
                    transport.request("https://api.example.go.kr/v1")

    def test_lower_decoded_limits_and_charset_are_exact(self):
        for size, rejected in ((32, False), (33, True)):
            response = FakeResponse(headers=[("Content-Type", "application/json; charset=utf-8")], body=b"x" * size)
            transport, _, _, _, response = self.make(response=response)
            transport.limits["decoded_bytes"] = 32
            if rejected:
                with self.assertRaisesRegex(TransportError, "decoded body too large"):
                    transport.request("https://api.example.go.kr/v1")
            else:
                self.assertEqual(len(transport.request("https://api.example.go.kr/v1").body), 32)
            self.assertTrue(response.closed)
        response = FakeResponse(headers=[("Content-Type", "application/json; charset=latin-1")], body=b"{}")
        transport, _, _, _, response = self.make(response=response)
        with self.assertRaisesRegex(TransportError, "unsupported charset"):
            transport.request("https://api.example.go.kr/v1")
        self.assertTrue(response.closed)


class ParserTests(unittest.TestCase):
    def test_json_charset_depth_and_rows(self):
        value = bounded_json_loads(json.dumps({"a": [{"b": 1}]}).encode(), max_depth=4, max_rows=1)
        self.assertEqual(value["a"][0]["b"], 1)
        with self.assertRaises(TransportError):
            bounded_json_loads(b"[[[[[0]]]]]", max_depth=4)
        with self.assertRaises(TransportError):
            bounded_json_loads(b"[1,2]", max_rows=1)
        with self.assertRaises(TransportError):
            bounded_json_loads(b"\xff", charset="utf-8")
        with self.assertRaises(TransportError):
            bounded_json_loads(b"\xef\xbb\xbf{}")
        with self.assertRaisesRegex(TransportError, "duplicate JSON key"):
            bounded_json_loads(b'{"a":1,"a":2}')
        for hostile in ([], {}, 7, True, None):
            with self.subTest(charset=type(hostile).__name__), \
                    self.assertRaisesRegex(TransportError, "^unsupported JSON encoding$"):
                bounded_json_loads(b"{}", charset=hostile)

    def test_xml_depth_rows_and_clearing_iterator(self):
        self.assertEqual(len(list(iter_bounded_xml(b"<r><row/><row/></r>", row_tag="row", max_rows=2))), 2)
        with self.assertRaises(TransportError):
            list(iter_bounded_xml(b"<a><b><c><d/></c></b></a>", row_tag="d", max_depth=3))
        with self.assertRaises(TransportError):
            list(iter_bounded_xml(b"<r><row/><row/></r>", row_tag="row", max_rows=1))
        with self.assertRaises(TransportError):
            list(iter_bounded_xml(b'<!DOCTYPE r [<!ENTITY x "boom">]><r><row>&x;</row></r>', row_tag="row"))
        for body in (
            '<!DoCtYpE r [<!EnTiTy x "boom">]><r><row>&x;</row></r>'.encode(),
            b"\xff<r><row/></r>",
            '<!DOCTYPE r [<!ENTITY x "boom">]><r><row>&x;</row></r>'.encode("utf-16"),
        ):
            with self.subTest(body=body), self.assertRaises(TransportError):
                list(iter_bounded_xml(body, row_tag="row"))

    def zip_bytes(self, entries):
        out = io.BytesIO()
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
            for name, body, attrs in entries:
                info = zipfile.ZipInfo(name)
                info.external_attr = attrs
                archive.writestr(info, body)
        return out.getvalue()

    def test_zip_entry_limit_counts_archive_members_without_a_root_container(self):
        exact = self.zip_bytes([(f"{name}.json", b"{}", 0) for name in ("a", "b", "c")])
        self.assertEqual(set(read_bounded_zip(exact, max_entries=3)),
                         {"a.json", "b.json", "c.json"})

        over = self.zip_bytes([(f"{name}.json", b"{}", 0) for name in ("a", "b", "c", "d")])
        with self.assertRaisesRegex(TransportError, "^archive entry limit exceeded$"):
            read_bounded_zip(over, max_entries=3)

    def test_zip_inventory_rejects_count_paths_links_duplicates_and_bombs(self):
        good = self.zip_bytes([("a.json", b"{}", 0), ("d/b.txt", b"x", 0)])
        self.assertEqual(set(read_bounded_zip(good)), {"a.json", "d/b.txt"})
        bad_sets = [
            [("a", b"", 0), ("b", b"", 0)],
            [("../x", b"x", 0)],
            [("/x", b"x", 0)],
            [("a\\b", b"x", 0)],
            [("a/../b", b"x", 0)],
            [("a", b"x", 0), ("./a", b"x", 0)],
            [("link", b"x", 0o120777 << 16)],
            [("bomb", b"0" * 1000, 0)],
            [("./alias", b"x", 0)],
        ]
        for index, entries in enumerate(bad_sets):
            with self.subTest(index=index), self.assertRaises(TransportError):
                read_bounded_zip(self.zip_bytes(entries), max_entries=1 if index == 0 else 10,
                                 max_decoded=100 if index == 7 else 10000, max_ratio=2 if index == 7 else 20)

    def test_zip_true_duplicate_and_encrypted_flags_hit_unsafe_guard(self):
        out = io.BytesIO()
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            with zipfile.ZipFile(out, "w") as archive:
                archive.writestr("same.json", b"one")
                archive.writestr("same.json", b"two")
        with self.assertRaisesRegex(TransportError, "unsafe archive entry"):
            read_bounded_zip(out.getvalue())

        encrypted = bytearray(self.zip_bytes([("a.json", b"{}", 0)]))
        local = encrypted.find(b"PK\x03\x04")
        central = encrypted.find(b"PK\x01\x02")
        encrypted[local + 6:local + 8] = (1).to_bytes(2, "little")
        encrypted[central + 8:central + 10] = (1).to_bytes(2, "little")
        with self.assertRaisesRegex(TransportError, "unsafe archive entry"):
            read_bounded_zip(bytes(encrypted))


if __name__ == "__main__":
    unittest.main()
