"""Local-only tests for the credential-free v3 transport boundary."""
import unittest

from scripts.operator_benefits import evidence_v3_transport as transport


class URLTests(unittest.TestCase):
    def test_valid_default_port(self):
        self.assertEqual(transport.validate_url('https://example.com:443/a?b=1').hostname, 'example.com')

    def test_reject_invalid_urls_without_echoing_them(self):
        for url in ('http://example.com/', 'https://user:secret@example.com/',
                    'https://example.com/#fragment', 'https://127.0.0.1/',
                    'https://localhost/', 'https://example.com:444/',
                    'https://example.com:bad/', 'https://é.example/',
                    'https://example.com/\nsecret'):
            with self.subTest(url=url), self.assertRaises(transport.TransportError) as caught:
                transport.validate_url(url)
            self.assertNotIn('secret', str(caught.exception))

    def test_reject_any_non_global_dns_answer(self):
        for address in ('127.0.0.1', '10.0.0.1', '169.254.1.1', '224.0.0.1',
                        '240.0.0.1', '0.0.0.0', '192.0.2.1', '100.64.0.1', '::1'):
            with self.subTest(address=address), self.assertRaises(transport.TransportError):
                transport.validate_addresses(['8.8.8.8', address])
        with self.assertRaises(transport.TransportError):
            transport.validate_addresses(['8.8.8.8'] * 17)
        self.assertEqual(len(transport.validate_addresses(['8.8.8.8'] * 16)), 16)

import gzip
import os
import signal
import socket
import ssl
import subprocess
import sys
import time
from unittest.mock import patch
from scripts.tests.evidence_v3_https_server import Fixture, response


class FetchTests(unittest.TestCase):
    def test_valid_types_and_fixed_request(self):
        for kind, body in [('text/plain', b'This is substantive public evidence for employees.'),
                           ('text/html', b'<html><body>This is substantive public evidence for employees.</body></html>'),
                           ('application/pdf', b'%PDF-1.4\nBT (This is substantive public evidence for employees.) Tj ET\n%%EOF')]:
            with self.subTest(kind=kind):
                f = Fixture(response(body, headers=[('Content-Type', kind)]))
                got, receipt = f.fetch()
                self.assertEqual(got, body)
                self.assertEqual(receipt['content_type'], kind)
                self.assertEqual(f.addresses, ['8.8.8.8'])
                self.assertEqual(f.sockets[0].request, b'GET /path?q=1 HTTP/1.1\r\nHost: example.com\r\nAccept: text/html, text/plain, application/pdf\r\nAccept-Encoding: gzip, deflate\r\nConnection: close\r\n\r\n')
                self.assertTrue(f.sockets[0].closed)

    def test_redirects_are_revalidated(self):
        f = Fixture(response(b'', status='302 Found', headers=[('Location', 'https://other.example/new')]), response())
        self.assertEqual(f.fetch()[1]['redirects'], 1)
        self.assertEqual(f.hosts, ['example.com', 'other.example'])
        for location in ('http://other.example/', 'https://user:secret@other.example/', 'https://other.example:444/'):
            with self.subTest(location=location), self.assertRaises(transport.TransportError):
                Fixture(response(b'', status='302 Found', headers=[('Location', location)])).fetch()
        with self.assertRaisesRegex(transport.TransportError, 'redirect_loop'):
            Fixture(response(b'', status='302 Found', headers=[('Location', '/path?q=1')])).fetch()
        responses = [response(b'', status='302 Found', headers=[('Location', '/' + str(i))]) for i in range(5)]
        with self.assertRaisesRegex(transport.TransportError, 'redirect_overflow'):
            Fixture(*responses).fetch()
        f = Fixture(response(b'', status='302 Found', headers=[('Location', 'https://other.example/')]))
        def resolve(host):
            return ['8.8.8.8'] if host == 'example.com' else ['127.0.0.1']
        with self.assertRaisesRegex(transport.TransportError, 'invalid_dns'):
            transport.fetch('https://example.com/', resolver=resolve, connect=f.connect, tls=lambda sock, host: sock)

    def test_rebinding_tls_and_timeouts(self):
        f = Fixture(response())
        def resolver(host):
            return ['8.8.8.8']
        def connector(ip, timeout):
            self.assertEqual(ip, '8.8.8.8')
            return f.connect(ip, timeout)
        def bad_tls(sock, host):
            raise ssl.SSLCertVerificationError('secret.example')
        with self.assertRaisesRegex(transport.TransportError, '^tls_failed$'):
            transport.fetch('https://example.com/', resolver=resolver, connect=connector, tls=bad_tls)
        self.assertTrue(f.sockets[0].closed)
        def timeout(*args):
            raise socket.timeout()
        with self.assertRaisesRegex(transport.TransportError, '^connect_timeout$'):
            transport.fetch('https://example.com/', resolver=resolver, connect=timeout)
        ticks = iter([0, 0, 31])
        with self.assertRaisesRegex(transport.TransportError, '^total_timeout$'):
            transport.fetch('https://example.com/', resolver=resolver, clock=lambda: next(ticks))
        f = Fixture(response())
        def idle(size):
            raise socket.timeout()
        def tls(sock, host):
            sock.recv = idle
            return sock
        with self.assertRaisesRegex(transport.TransportError, '^idle_timeout$'):
            transport.fetch('https://example.com/', resolver=resolver, connect=f.connect, tls=tls)

    def test_content_rejections(self):
        cases = [([], b'content with enough words for the test'),
                 ([('Content-Type', 'application/zip')], b'content with enough words for the test'),
                 ([('Content-Type', 'text/plain'), ('Content-Type', 'text/html')], b'content with enough words for the test'),
                 ([('Content-Type', 'text/plain; charset=utf-8; charset=utf-8')], b'content with enough words for the test'),
                 ([('Content-Type', 'text/plain')], b'%PDF-1.4\ntext of enough length'),
                 ([('Content-Type', 'text/html')], b'<html><input type="password">Please sign in to continue to the website</html>'),
                 ([('Content-Type', 'text/plain')], b'Please accept all cookies to continue browsing this page'),
                 ([('Content-Type', 'text/plain')], b'404 not found, this page is unavailable'),
                 ([('Content-Type', 'text/plain')], b'')]
        for headers, body in cases:
            with self.subTest(headers=headers, body=body), self.assertRaises(transport.TransportError):
                Fixture(response(body, headers=headers)).fetch()

    def test_stream_and_exact_bounds(self):
        body = b'Public evidence for employees is provided here.'
        compressed = gzip.compress(body)
        got, receipt = Fixture(response(compressed, headers=[('Content-Type', 'text/plain'), ('Content-Encoding', 'gzip')])).fetch()
        self.assertEqual(got, body)
        self.assertEqual(receipt['wire_bytes'], len(compressed))
        chunk = b'%x\r\n' % len(body) + body + b'\r\n0\r\n\r\n'
        self.assertEqual(Fixture(response(chunk, headers=[('Content-Type', 'text/plain'), ('Transfer-Encoding', 'chunked')])).fetch()[0], body)
        with patch.dict(transport.BOUNDS, {'wire_bytes': len(body), 'decoded_bytes': len(body), 'expansion_ratio': 20}):
            self.assertEqual(Fixture(response(body)).fetch()[0], body)
            with self.assertRaisesRegex(transport.TransportError, 'wire_overflow'):
                Fixture(response(body + b'x')).fetch()
        with patch.dict(transport.BOUNDS, {'decoded_bytes': len(body) - 1}):
            with self.assertRaisesRegex(transport.TransportError, 'decoded_overflow'):
                Fixture(response(body)).fetch()
        with patch.dict(transport.BOUNDS, {'expansion_ratio': 1}):
            with self.assertRaisesRegex(transport.TransportError, 'expansion_overflow'):
                Fixture(response(gzip.compress(body * 10), headers=[('Content-Type', 'text/plain'), ('Content-Encoding', 'gzip')])).fetch()
        with patch.dict(transport.BOUNDS, {'header_fields': 1}):
            with self.assertRaisesRegex(transport.TransportError, 'headers_overflow'):
                Fixture(response(body, headers=[('Content-Type', 'text/plain'), ('X-Test', 'x')])).fetch()
        with patch.dict(transport.BOUNDS, {'headers_bytes': 30}):
            with self.assertRaisesRegex(transport.TransportError, 'headers_overflow'):
                Fixture(response(body)).fetch()

    def test_errors_do_not_contain_url(self):
        with self.assertRaises(transport.TransportError) as caught:
            Fixture(response(status='403 Forbidden')).fetch('https://example.com/secret')
        self.assertEqual(str(caught.exception), 'http_status')


class CleanupTests(unittest.TestCase):
    def test_term_and_kill(self):
        for ignore in (False, True):
            code = 'import signal,time; ' + ('signal.signal(signal.SIGTERM, signal.SIG_IGN); ' if ignore else '') + 'print("ready", flush=True); time.sleep(60)'
            p = subprocess.Popen([sys.executable, '-c', code], start_new_session=True, stdout=subprocess.PIPE)
            self.assertEqual(p.stdout.readline(), b'ready\n')
            transport.cleanup_process_group(p.pid, process=p, streams=(p.stdout,))
            self.assertEqual(p.returncode, -signal.SIGKILL if ignore else -signal.SIGTERM)
            with self.assertRaises(ProcessLookupError):
                os.killpg(p.pid, 0)
    def test_cleanup_failure_is_distinct(self):
        with self.assertRaisesRegex(transport.CleanupError, 'cleanup_failed'):
            transport.cleanup_process_group(os.getpgrp())


class PackageLimitTests(unittest.TestCase):
    def test_exact_limits_and_overflow(self):
        b = transport.BOUNDS
        budget = transport.AcquisitionBudget()
        budget.add_wire(b['shard_wire_bytes'])
        budget.add_package(b['package_bytes'])
        for action in (lambda: budget.add_wire(1), lambda: budget.add_package(1), lambda: budget.add_wire(-1),
                       lambda: transport.validate_package_limits(depth=b['tree_depth'] + 1, entries=0),
                       lambda: transport.validate_package_limits(depth=0, entries=b['shard_entries'] + 1),
                       lambda: transport.validate_package_limits(depth=0, entries=b['aggregate_entries'] + 1, aggregate=True),
                       lambda: transport.validate_jsonl_line(b'x' * b['jsonl_line_bytes'] + b'\n'),
                       lambda: transport.validate_scalar('x' * (b['scalar_characters'] + 1))):
            with self.assertRaises(transport.TransportError):
                action()
        transport.validate_package_limits(depth=b['tree_depth'], entries=b['shard_entries'])
        transport.validate_package_limits(depth=0, entries=b['aggregate_entries'], aggregate=True)
        transport.validate_jsonl_line(b'x' * (b['jsonl_line_bytes'] - 1) + b'\n')
        transport.validate_scalar('x' * b['scalar_characters'])
        transport.validate_scalar('😀' * b['scalar_characters'])
        url = 'https://example.com/' + 'x' * (b['url_bytes'] - len('https://example.com/'))
        transport.validate_url(url)
        with self.assertRaises(transport.TransportError):
            transport.validate_url(url + 'x')

    def test_fetch_accounts_wire(self):
        budget = transport.AcquisitionBudget()
        f = Fixture(response())
        body, _ = f.fetch(budget=budget)
        self.assertEqual(budget.wire_bytes, len(body))
        with patch.dict(transport.BOUNDS, {'shard_wire_bytes': len(body) - 1}):
            with self.assertRaisesRegex(transport.TransportError, 'budget_overflow'):
                Fixture(response()).fetch(budget=transport.AcquisitionBudget())


class LocalTLSTests(unittest.TestCase):
    def test_hostname_verification_and_sni_over_local_tls(self):
        import shutil
        import tempfile
        import threading
        if not shutil.which('openssl'):
            self.skipTest('openssl is needed to create a local test certificate')
        with tempfile.TemporaryDirectory() as directory:
            cert, key = os.path.join(directory, 'cert.pem'), os.path.join(directory, 'key.pem')
            subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key,
                            '-out', cert, '-days', '1', '-subj', '/CN=example.com',
                            '-addext', 'subjectAltName=DNS:example.com'],
                           check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            context.load_cert_chain(cert, key)
            seen = []
            context.set_servername_callback(lambda sock, name, ctx: seen.append(name))
            client = ssl.create_default_context(cafile=cert)
            def once(host):
                def tls(sock, name):
                    ci, co, si, so = (ssl.MemoryBIO() for _ in range(4))
                    c = client.wrap_bio(ci, co, server_hostname=name)
                    s = context.wrap_bio(si, so, server_side=True)
                    complete = [False, False]
                    for _ in range(20):
                        for index, obj in enumerate((c, s)):
                            if not complete[index]:
                                try:
                                    obj.do_handshake()
                                    complete[index] = True
                                except ssl.SSLWantReadError:
                                    pass
                            data = (co if index == 0 else so).read()
                            if data:
                                (si if index == 0 else ci).write(data)
                        if all(complete):
                            break
                    if not all(complete):
                        raise AssertionError('incomplete TLS handshake')
                    class SecureSocket:
                        def settimeout(self, timeout):
                            pass
                        def sendall(self, data):
                            c.write(data)
                            si.write(co.read())
                            s.read(4096)
                            s.write(response())
                            ci.write(so.read())
                        def recv(self, size):
                            try:
                                return c.read(size)
                            except ssl.SSLWantReadError:
                                return b''
                        def close(self):
                            sock.close()
                    return SecureSocket()
                from scripts.tests.evidence_v3_https_server import Socket
                return transport.fetch('https://' + host + '/', resolver=lambda _: ['8.8.8.8'],
                                       connect=lambda ip, timeout: Socket(b''), tls=tls)
            self.assertTrue(once('example.com')[1]['substantive'])
            with self.assertRaisesRegex(transport.TransportError, '^tls_failed$'):
                once('wrong.example')
            self.assertEqual(seen, ['example.com', 'wrong.example'])


class AdditionalBoundaryTests(unittest.TestCase):
    def test_dns_timeout_and_four_redirects(self):
        import threading
        gate = threading.Event()
        with patch.dict(transport.BOUNDS, {'total_seconds': .02}):
            try:
                with self.assertRaisesRegex(transport.TransportError, '^total_timeout$'):
                    transport.fetch('https://example.com/', resolver=lambda _: gate.wait(1))
            finally:
                gate.set()
        redirects = [response(b'', status='302 Found', headers=[('Location', '/' + str(i))]) for i in range(4)]
        self.assertEqual(Fixture(*redirects, response()).fetch()[1]['redirects'], 4)

    def test_headers_exact_limit_and_failed_body_accounting(self):
        data = response()
        header_length = data.index(b'\r\n\r\n') + 4
        with patch.dict(transport.BOUNDS, {'headers_bytes': header_length, 'header_fields': 1}):
            Fixture(data).fetch()
        with patch.dict(transport.BOUNDS, {'headers_bytes': header_length - 1}):
            with self.assertRaisesRegex(transport.TransportError, 'headers_overflow'):
                Fixture(data).fetch()
        budget = transport.AcquisitionBudget()
        with self.assertRaises(transport.TransportError):
            Fixture(response(b'empty')).fetch(budget=budget)
        self.assertEqual(budget.wire_bytes, 5)
