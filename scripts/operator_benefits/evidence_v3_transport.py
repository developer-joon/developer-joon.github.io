"""Bounded, credential-free HTTPS transport for v3 evidence acquisition."""
import html.parser
import ipaddress
import itertools
import os
import queue
import re
import signal
import socket
import ssl
import threading
import time
import zlib
from urllib.parse import urljoin, urlsplit

from .evidence_v3_schema import BOUNDS


class TransportError(ValueError):
    """A categorical failure whose message never contains input data."""


def validate_url(url):
    if (not isinstance(url, str) or not url or len(url.encode('utf-8', 'surrogatepass')) > BOUNDS['url_bytes']
            or not url.isascii() or any(ord(c) <= 32 or ord(c) == 127 for c in url)
            or '\\' in url or '#' in url):
        raise TransportError('invalid_url')
    try:
        parsed = urlsplit(url)
        port = parsed.port
        host = parsed.hostname
    except ValueError:
        raise TransportError('invalid_url') from None
    if (parsed.scheme != 'https' or not url.startswith('https://') or not host
            or parsed.username is not None or parsed.password is not None
            or port not in (None, 443) or parsed.netloc.endswith(':')
            or parsed.netloc.lower() not in (host, host + ':443')
            or len(host) > 253 or host.endswith('.') or '.' not in host):
        raise TransportError('invalid_url')
    labels = host.split('.')
    if any(not re.fullmatch(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?', label)
           for label in labels):
        raise TransportError('invalid_url')
    try:
        ipaddress.ip_address(host)
    except ValueError:
        pass
    else:
        raise TransportError('invalid_url')
    # Numeric host forms can be interpreted as addresses by system resolvers.
    if host == 'localhost' or host.endswith('.localhost') or all(c in '0123456789.' for c in host):
        raise TransportError('invalid_url')
    return parsed


def validate_addresses(addresses):
    try:
        values = list(itertools.islice(addresses, BOUNDS['dns_answers'] + 1))
        if not values or len(values) > BOUNDS['dns_answers']:
            raise ValueError
        for value in values:
            address = ipaddress.ip_address(value)
            if (not address.is_global or address.is_multicast or address.is_reserved
                    or address.is_unspecified or address.is_loopback or address.is_link_local
                    or getattr(address, 'ipv4_mapped', None) is not None):
                raise ValueError
    except (ValueError, TypeError):
        raise TransportError('invalid_dns') from None
    return values


class CleanupError(RuntimeError):
    """The process group could not be proved absent."""


def cleanup_process_group(pgid, *, process=None, streams=()):
    """Close controller pipes, terminate a dedicated child group and prove exit.

    The caller must own a freshly created process group, and must not pass its
    own process group. Reap the direct child to avoid mistaking it for residue.
    """
    if pgid <= 1 or pgid == os.getpgrp():
        raise CleanupError('cleanup_failed')
    for stream in streams:
        try:
            stream.close()
        except OSError:
            pass
    def exists():
        if process is not None:
            process.poll()
        try:
            os.killpg(pgid, 0)
            return True
        except ProcessLookupError:
            return False
        except OSError:
            raise CleanupError('cleanup_failed') from None
    def send(sig):
        try:
            os.killpg(pgid, sig)
        except ProcessLookupError:
            pass
        except OSError:
            raise CleanupError('cleanup_failed') from None
    send(signal.SIGTERM)
    end = time.monotonic() + 1.0
    while exists() and time.monotonic() < end:
        time.sleep(min(.01, max(0, end - time.monotonic())))
    if exists():
        send(signal.SIGKILL)
    end = time.monotonic() + .25
    while exists() and time.monotonic() < end:
        time.sleep(min(.01, max(0, end - time.monotonic())))
    if exists():
        raise CleanupError('cleanup_failed')


def _resolve(host):
    return [item[4][0] for item in socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)]


def _bounded_resolve(resolver, host, seconds):
    # getaddrinfo has no timeout API. A daemon thread keeps the caller bounded;
    # it holds no socket or credentials and its result is discarded on timeout.
    result = queue.Queue(maxsize=1)
    def run():
        try:
            result.put((True, resolver(host)))
        except Exception:
            result.put((False, None))
    threading.Thread(target=run, daemon=True).start()
    try:
        ok, value = result.get(timeout=seconds)
    except queue.Empty:
        raise TransportError('total_timeout') from None
    if not ok:
        raise TransportError('dns_failed')
    return value


def _connect(address, timeout):
    return socket.create_connection((address, 443), timeout=timeout)


def _tls(sock, hostname):
    return ssl.create_default_context().wrap_socket(sock, server_hostname=hostname)


class _Reader:
    def __init__(self, sock, clock, deadline):
        self.sock, self.clock, self.deadline, self.buffer = sock, clock, deadline, b''
    def receive(self):
        remaining = self.deadline - self.clock()
        if remaining <= 0:
            raise TransportError('total_timeout')
        self.sock.settimeout(min(BOUNDS['read_idle_seconds'], remaining))
        try:
            data = self.sock.recv(16384)
        except socket.timeout:
            raise TransportError('total_timeout' if self.clock() >= self.deadline else 'idle_timeout') from None
        if self.clock() >= self.deadline:
            raise TransportError('total_timeout')
        return data
    def line(self, limit):
        while b'\r\n' not in self.buffer:
            if len(self.buffer) > limit:
                raise TransportError('headers_overflow')
            data = self.receive()
            if not data:
                raise TransportError('invalid_response')
            self.buffer += data
        line, self.buffer = self.buffer.split(b'\r\n', 1)
        if len(line) + 2 > limit:
            raise TransportError('headers_overflow')
        return line
    def read(self, n):
        while not self.buffer:
            data = self.receive()
            if not data:
                return b''
            self.buffer += data
        data, self.buffer = self.buffer[:n], self.buffer[n:]
        return data
    def exact(self, n):
        result = bytearray()
        while len(result) < n:
            chunk = self.read(n - len(result))
            if not chunk:
                raise TransportError('invalid_response')
            result.extend(chunk)
        return bytes(result)


def _headers(reader):
    total = 0
    line = reader.line(BOUNDS['headers_bytes'])
    total += len(line) + 2
    match = re.fullmatch(rb'HTTP/1\.[01] ([1-5][0-9]{2})(?: [\x20-\x7e\x80-\xff]*)?', line)
    if not match:
        raise TransportError('invalid_response')
    status = int(match.group(1))
    fields = {}
    count = 0
    while True:
        line = reader.line(BOUNDS['headers_bytes'] - total)
        total += len(line) + 2
        if not line:
            break
        count += 1
        if count > BOUNDS['header_fields']:
            raise TransportError('headers_overflow')
        match = re.fullmatch(rb"([!#$%&'*+.^_`|~0-9A-Za-z-]+):[ \t]*([^\x00-\x08\x0a-\x1f\x7f]*)", line)
        if not match:
            raise TransportError('invalid_response')
        key = match.group(1).decode('ascii').lower()
        fields.setdefault(key, []).append(match.group(2).decode('latin-1').strip())
    return status, fields


def _one(fields, name, default=None):
    values = fields.get(name, [])
    if len(values) > 1:
        raise TransportError('invalid_response')
    return values[0] if values else default


def _body(reader, fields, budget=None):
    length = _one(fields, 'content-length')
    transfer = _one(fields, 'transfer-encoding')
    encoding = _one(fields, 'content-encoding', 'identity').lower()
    if transfer and (transfer.lower() != 'chunked' or length is not None):
        raise TransportError('invalid_response')
    if length is not None and (not re.fullmatch(r'[0-9]+', length) or int(length) > BOUNDS['wire_bytes']):
        raise TransportError('wire_overflow')
    if encoding not in ('identity', 'gzip', 'deflate'):
        raise TransportError('unsupported_encoding')
    decoder = None if encoding == 'identity' else zlib.decompressobj(31 if encoding == 'gzip' else zlib.MAX_WBITS)
    wire = 0
    output = bytearray()
    def consume(data):
        nonlocal wire
        wire += len(data)
        if budget is not None:
            budget.add_wire(len(data))
        if wire > BOUNDS['wire_bytes']:
            raise TransportError('wire_overflow')
        try:
            decoded = data if decoder is None else decoder.decompress(data, BOUNDS['decoded_bytes'] - len(output) + 1)
        except zlib.error:
            raise TransportError('invalid_encoding') from None
        output.extend(decoded)
        if len(output) > BOUNDS['decoded_bytes'] or (decoder and decoder.unconsumed_tail):
            raise TransportError('decoded_overflow')
    if transfer:
        while True:
            line = reader.line(128)
            if not re.fullmatch(rb'[0-9A-Fa-f]{1,16}', line):
                raise TransportError('invalid_response')
            size = int(line, 16)
            if size > BOUNDS['wire_bytes'] - wire:
                raise TransportError('wire_overflow')
            if not size:
                if reader.line(2) != b'':
                    raise TransportError('invalid_response')
                break
            while size:
                data = reader.exact(min(size, 16384))
                consume(data)
                size -= len(data)
            if reader.exact(2) != b'\r\n':
                raise TransportError('invalid_response')
    else:
        remaining = int(length) if length is not None else None
        while remaining is None or remaining:
            data = reader.read(min(16384, remaining) if remaining is not None else 16384)
            if not data:
                if remaining is not None:
                    raise TransportError('invalid_response')
                break
            consume(data)
            if remaining is not None:
                remaining -= len(data)
    if decoder and (not decoder.eof or decoder.unused_data):
        raise TransportError('invalid_encoding')
    if len(output) > wire * BOUNDS['expansion_ratio']:
        raise TransportError('expansion_overflow')
    return bytes(output), wire


class _Text(html.parser.HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.hidden = 0
        self.parts = []
        self.password = False
    def handle_starttag(self, tag, attrs):
        if tag in ('script', 'style', 'noscript'):
            self.hidden += 1
        if tag == 'input' and dict(attrs).get('type', '').lower() == 'password':
            self.password = True
    def handle_endtag(self, tag):
        if tag in ('script', 'style', 'noscript') and self.hidden:
            self.hidden -= 1
    def handle_data(self, data):
        if not self.hidden:
            self.parts.append(data)


def _content(fields, body):
    content_type = _one(fields, 'content-type')
    if content_type is None:
        raise TransportError('invalid_content_type')
    parts = content_type.split(';')
    kind = parts[0].strip().lower()
    if kind not in ('text/plain', 'text/html', 'application/pdf'):
        raise TransportError('invalid_content_type')
    params = {}
    for part in parts[1:]:
        match = re.fullmatch(r'\s*([A-Za-z0-9_-]+)\s*=\s*(?:"([A-Za-z0-9._-]+)"|([A-Za-z0-9._-]+))\s*', part)
        if not match or match.group(1).lower() in params:
            raise TransportError('invalid_content_type')
        params[match.group(1).lower()] = (match.group(2) or match.group(3)).lower()
    if set(params) - ({'charset'} if kind.startswith('text/') else set()) or params.get('charset', 'utf-8') not in ('utf-8', 'us-ascii'):
        raise TransportError('invalid_content_type')
    stripped = body.lstrip()
    if kind == 'application/pdf':
        if not body.startswith(b'%PDF-') or b'%%EOF' not in body[-1024:]:
            raise TransportError('content_mismatch')
        # Only directly extractable PDF text is accepted by this conservative gate.
        text = ' '.join(x.decode('latin-1') for x in re.findall(rb'\(([^()]{3,})\)\s*(?:Tj|\')', body))
    else:
        if stripped.startswith((b'%PDF-', b'PK\x03\x04', b'MZ', b'\x7fELF')) or b'\x00' in body:
            raise TransportError('content_mismatch')
        try:
            text = body.decode(params.get('charset', 'utf-8'), 'strict')
        except UnicodeError:
            raise TransportError('content_mismatch') from None
        looks_html = bool(re.match(r'(?is)\s*(?:<!doctype\s+html|<html\b|<head\b|<body\b)', text))
        if (kind == 'text/html') != looks_html:
            raise TransportError('content_mismatch')
        if kind == 'text/html':
            parser = _Text()
            try:
                parser.feed(text)
            except (ValueError, AssertionError):
                raise TransportError('invalid_content') from None
            if parser.password:
                raise TransportError('non_substantive')
            text = ' '.join(parser.parts)
    normalized = ' '.join(text.lower().split())
    if (len(re.findall(r'\w', normalized)) < 20 or
            re.search(r'\b(?:sign in|log in|login|access denied|page not found|404 not found|enable javascript|accept (?:all )?cookies|cookie consent)\b', normalized)):
        raise TransportError('non_substantive')
    return kind


def fetch(url, *, resolver=_resolve, connect=_connect, tls=_tls, clock=time.monotonic, budget=None):
    """Return (decoded bytes, categorical receipt); never return headers or URLs.

    Injected operations are intended for deterministic local tests. The default
    connector receives only an already validated IP; TLS receives the hostname.
    """
    deadline = clock() + BOUNDS['total_seconds']
    seen = set()
    redirects = 0
    total_wire = 0
    while True:
        parsed = validate_url(url)
        if url in seen:
            raise TransportError('redirect_loop')
        seen.add(url)
        remaining = deadline - clock()
        if remaining <= 0:
            raise TransportError('total_timeout')
        addresses = validate_addresses(_bounded_resolve(resolver, parsed.hostname, remaining))
        remaining = deadline - clock()
        if remaining <= 0:
            raise TransportError('total_timeout')
        sock = None
        try:
            try:
                connect_deadline = min(deadline, clock() + BOUNDS['connect_seconds'])
                sock = connect(addresses[0], min(BOUNDS['connect_seconds'], remaining))
                remaining = min(deadline, connect_deadline) - clock()
                if remaining <= 0:
                    raise TransportError('total_timeout' if clock() >= deadline else 'connect_timeout')
                sock.settimeout(remaining)
                sock = tls(sock, parsed.hostname)
            except socket.timeout:
                raise TransportError('total_timeout' if clock() >= deadline else 'connect_timeout') from None
            except ssl.SSLError:
                raise TransportError('tls_failed') from None
            except OSError:
                raise TransportError('connect_failed') from None
            if clock() >= deadline:
                raise TransportError('total_timeout')
            path = parsed.path or '/'
            if parsed.query:
                path += '?' + parsed.query
            request = (f'GET {path} HTTP/1.1\r\nHost: {parsed.hostname}\r\n'
                       'Accept: text/html, text/plain, application/pdf\r\n'
                       'Accept-Encoding: gzip, deflate\r\nConnection: close\r\n\r\n').encode('ascii')
            try:
                sock.settimeout(min(BOUNDS['read_idle_seconds'], max(0.001, deadline - clock())))
                sock.sendall(request)
                reader = _Reader(sock, clock, deadline)
                status, fields = _headers(reader)
                if status in (301, 302, 303, 307, 308):
                    location = _one(fields, 'location')
                    if (not location or not location.isascii() or '\\' in location or
                            any(ord(c) <= 32 or ord(c) == 127 for c in location)):
                        raise TransportError('invalid_redirect')
                    if redirects >= BOUNDS['redirects']:
                        raise TransportError('redirect_overflow')
                    url = urljoin(url, location)
                    validate_url(url)
                    redirects += 1
                    continue
                if not 200 <= status < 300:
                    raise TransportError('http_status')
                body, wire = _body(reader, fields, budget)
                total_wire += wire
                kind = _content(fields, body)
                if clock() >= deadline:
                    raise TransportError('total_timeout')
                return body, {'status_code': status, 'content_type': kind,
                              'wire_bytes': total_wire, 'decoded_bytes': len(body),
                              'redirects': redirects, 'credential_free_https': True,
                              'substantive': True}
            except socket.timeout:
                raise TransportError('total_timeout' if clock() >= deadline else 'idle_timeout') from None
            except (OSError, UnicodeError):
                raise TransportError('transport_failed') from None
        finally:
            if sock is not None:
                sock.close()


class AcquisitionBudget:
    """Accounting primitives for a single shard's caller-owned package."""
    def __init__(self):
        self.wire_bytes = 0
        self.package_bytes = 0
    def add_wire(self, count):
        self.wire_bytes = self._add(self.wire_bytes, count, 'shard_wire_bytes')
    def add_package(self, count):
        self.package_bytes = self._add(self.package_bytes, count, 'package_bytes')
    @staticmethod
    def _add(current, count, bound):
        if type(count) is not int or count < 0 or current + count > BOUNDS[bound]:
            raise TransportError('budget_overflow')
        return current + count


def validate_package_limits(*, depth, entries, aggregate=False):
    if (type(depth) is not int or depth < 0 or depth > BOUNDS['tree_depth'] or
        type(entries) is not int or entries < 0 or
        entries > BOUNDS['aggregate_entries' if aggregate else 'shard_entries']):
        raise TransportError('package_overflow')


def validate_jsonl_line(line):
    if not isinstance(line, bytes) or not line.endswith(b'\n') or len(line) > BOUNDS['jsonl_line_bytes']:
        raise TransportError('line_overflow')


def validate_scalar(value):
    if (not isinstance(value, str) or len(value) > BOUNDS['scalar_characters'] or
        len(value.encode('utf-8', 'surrogatepass')) > BOUNDS['scalar_bytes'] or
        any(0xD800 <= ord(c) <= 0xDFFF for c in value)):
        raise TransportError('scalar_overflow')
