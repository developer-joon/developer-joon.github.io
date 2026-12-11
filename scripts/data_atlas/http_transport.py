"""Pinned-IP HTTPS transport and bounded hostile-input parsers.

Header accounting is deterministic: the synthetic HTTP/1.1 status line, each
``name: value\r\n`` field, and the final CRLF are counted as encoded ISO-8859-1
bytes.  The bound is inclusive.
"""

from __future__ import annotations

from dataclasses import dataclass
import io
import ipaddress
import json
from pathlib import PurePosixPath
import re
import socket
import ssl
import stat
import urllib.parse
import xml.etree.ElementTree as ET
import zipfile
import zlib
from typing import Any

CONNECT_TIMEOUT = 10
READ_TIMEOUT = 30
HEADER_BYTES = 32 * 1024
WIRE_BYTES = 16 * 1024 * 1024
DECODED_BYTES = 32 * 1024 * 1024
COMPRESSION_RATIO = 20
DNS_ANSWERS = 8
PAGES = 10_000
ROWS = 1_000_000
JSON_XML_DEPTH = 32
ARCHIVE_ENTRIES = 10_000
_HOST = re.compile(r"^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")
_TOKEN = re.compile(r"^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$")


class TransportError(RuntimeError):
    """A deliberately sanitized transport or hostile-input failure."""


@dataclass(frozen=True)
class BoundedResponse:
    status: int
    headers: tuple[tuple[str, str], ...]
    body: bytes
    media_type: str
    charset: str | None


def _positive_limit(value: int, ceiling: int, label: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value <= 0 or value > ceiling:
        raise TransportError(f"invalid {label} limit")
    return value


def validate_limits(**overrides: int) -> dict[str, int]:
    ceilings = {
        "connect_timeout": CONNECT_TIMEOUT, "read_timeout": READ_TIMEOUT,
        "header_bytes": HEADER_BYTES, "wire_bytes": WIRE_BYTES,
        "decoded_bytes": DECODED_BYTES, "compression_ratio": COMPRESSION_RATIO,
        "dns_answers": DNS_ANSWERS, "pages": PAGES, "rows": ROWS,
        "json_xml_depth": JSON_XML_DEPTH, "archive_entries": ARCHIVE_ENTRIES,
    }
    unknown = set(overrides) - set(ceilings)
    if unknown:
        raise TransportError("unknown limit override")
    return {name: _positive_limit(overrides.get(name, ceiling), ceiling, name) for name, ceiling in ceilings.items()}


def _canonical_global_ip(text: str) -> str:
    try:
        address = ipaddress.ip_address(text)
    except ValueError as exc:
        raise TransportError("unsafe DNS response") from None
    if isinstance(address, ipaddress.IPv6Address) and address.ipv4_mapped is not None:
        raise TransportError("unsafe DNS response")
    if not address.is_global:
        raise TransportError("unsafe DNS response")
    return address.compressed


def _origin_parts(url: str) -> tuple[str, int, str]:
    if not isinstance(url, str):
        raise TransportError("invalid endpoint")
    try:
        parsed = urllib.parse.urlsplit(url)
        port = parsed.port
    except ValueError as exc:
        raise TransportError("invalid endpoint") from None
    if (parsed.scheme != "https" or not parsed.hostname or parsed.username is not None
            or parsed.password is not None or parsed.fragment or parsed.hostname.endswith(".")):
        raise TransportError("invalid endpoint")
    host = parsed.hostname.lower()
    # Registry URL grammar excludes IP literals; enforce that here as well.
    try:
        ipaddress.ip_address(host)
    except ValueError:
        pass
    else:
        raise TransportError("invalid endpoint")
    if not _HOST.fullmatch(host):
        raise TransportError("invalid endpoint")
    if port is not None and not 1 <= port <= 65535:
        raise TransportError("invalid endpoint")
    return host, 443 if port is None else port, parsed.path or "/"


def _parse_content_type(value: str) -> tuple[str, str | None]:
    index, length = 0, len(value)
    def whitespace() -> None:
        nonlocal index
        while index < length and value[index] in " \t": index += 1
    def token() -> str:
        nonlocal index
        start = index
        while index < length and _TOKEN.fullmatch(value[index]): index += 1
        if start == index: raise TransportError("invalid content type")
        return value[start:index]
    whitespace(); major = token()
    if index >= length or value[index] != "/": raise TransportError("invalid content type")
    index += 1; minor = token(); media = f"{major}/{minor}".lower(); whitespace()
    charset = None
    seen: set[str] = set()
    while index < length:
        if value[index] != ";": raise TransportError("invalid content type")
        index += 1; whitespace(); name = token().lower(); whitespace()
        if index >= length or value[index] != "=": raise TransportError("invalid content type")
        index += 1; whitespace()
        if index < length and value[index] == '"':
            index += 1; chars = []
            while index < length and value[index] != '"':
                char = value[index]
                if char == "\\":
                    index += 1
                    if index >= length: raise TransportError("invalid content type")
                    char = value[index]
                if ord(char) < 0x20 and char != "\t" or ord(char) == 0x7f:
                    raise TransportError("invalid content type")
                chars.append(char); index += 1
            if index >= length: raise TransportError("invalid content type")
            index += 1; raw = "".join(chars)
        else:
            raw = token()
        whitespace()
        if name in seen: raise TransportError("invalid content type")
        seen.add(name)
        if name == "charset":
            charset = raw.lower()
            if charset not in {"utf-8", "us-ascii"}: raise TransportError("unsupported charset")
    return media, charset


def _valid_header_value(value: str) -> bool:
    return all(char == "\t" or 0x20 <= ord(char) <= 0x7e for char in value)


class PinnedHTTPSConnection:
    """Resolve exactly once, validate all answers, then connect by numeric IP."""

    def __init__(self, endpoint: str, *, resolver=socket.getaddrinfo,
                 socket_factory=socket.create_connection,
                 ssl_context_factory=ssl.create_default_context,
                 response_factory=None, **limit_overrides: int):
        self.endpoint = endpoint
        self.host, self.port, _ = _origin_parts(endpoint)
        self._resolver = resolver
        self._socket_factory = socket_factory
        self._ssl_context_factory = ssl_context_factory
        if response_factory is None:
            import http.client
            response_factory = http.client.HTTPResponse
        self._response_factory = response_factory
        self.limits = validate_limits(**limit_overrides)

    def _resolve(self) -> tuple[str, ...]:
        try:
            records = self._resolver(self.host, self.port, type=socket.SOCK_STREAM)
        except Exception as exc:
            raise TransportError("name resolution failed") from None
        if not records or len(records) > self.limits["dns_answers"]:
            raise TransportError("unsafe DNS response")
        addresses: list[str] = []
        for record in records:
            if (not isinstance(record, tuple) or len(record) < 5
                    or isinstance(record[0], bool) or not isinstance(record[0], int)
                    or record[0] not in {socket.AF_INET, socket.AF_INET6}
                    or record[1] != socket.SOCK_STREAM):
                raise TransportError("unsafe DNS response")
            sockaddr = record[4]
            if not isinstance(sockaddr, tuple) or not sockaddr:
                raise TransportError("unsafe DNS response")
            address = _canonical_global_ip(str(sockaddr[0]))
            if address not in addresses:
                addresses.append(address)
        return tuple(addresses)

    def _connect(self, addresses: tuple[str, ...]):
        for address in addresses:
            raw = tls = None
            try:
                raw = self._socket_factory((address, self.port), timeout=self.limits["connect_timeout"])
                raw_peer = _canonical_global_ip(str(raw.getpeername()[0]))
                if raw_peer != address:
                    raise TransportError("peer address mismatch")
                context = self._ssl_context_factory()
                tls = context.wrap_socket(raw, server_hostname=self.host)
                peer = _canonical_global_ip(str(tls.getpeername()[0]))
                if peer != address:
                    raise TransportError("peer address mismatch")
                tls.settimeout(self.limits["read_timeout"])
                return tls
            except BaseException as exc:
                if tls is not None:
                    try: tls.close()
                    except Exception: pass
                elif raw is not None:
                    try: raw.close()
                    except Exception: pass
                if isinstance(exc, (KeyboardInterrupt, SystemExit)):
                    raise
        raise TransportError("connection failed")

    def request(self, url: str | None = None, *, method: str = "GET", headers: dict[str, str] | None = None,
                content_types: set[str] | frozenset[str] | None = None) -> BoundedResponse:
        target = self.endpoint if url is None else url
        host, port, _ = _origin_parts(target)
        parsed = urllib.parse.urlsplit(target)
        if host != self.host or port != self.port:
            raise TransportError("endpoint not allowlisted")
        if not isinstance(method, str) or method not in {"GET", "HEAD"}:
            raise TransportError("method rejected")
        if headers is not None and not isinstance(headers, dict):
            raise TransportError("unsafe request header")
        if content_types is None:
            allowed_types = frozenset({"application/json", "application/xml", "text/xml", "application/octet-stream", "text/csv"})
        elif (not isinstance(content_types, (set, frozenset))
              or any(not isinstance(item, str) for item in content_types)):
            raise TransportError("invalid content type allowlist")
        else:
            allowed_types = frozenset(item.lower() for item in content_types)
        supplied = headers or {}
        if any(not isinstance(name, str) or not _TOKEN.fullmatch(name) or name.lower() in {"host", "connection", "content-length", "transfer-encoding"}
               for name in supplied):
            raise TransportError("unsafe request header")
        request_target = urllib.parse.urlunsplit(("", "", parsed.path or "/", parsed.query, ""))
        host_value = self.host if self.port == 443 else f"{self.host}:{self.port}"
        lines = [f"{method} {request_target} HTTP/1.1", f"Host: {host_value}", "Connection: close", "Accept-Encoding: gzip"]
        for name, value in supplied.items():
            if not isinstance(value, str) or not _valid_header_value(value):
                raise TransportError("unsafe request header")
            lines.append(f"{name}: {value}")
        wire_request = ("\r\n".join(lines) + "\r\n\r\n").encode("ascii")

        tls = response = None
        try:
            tls = self._connect(self._resolve())
            tls.sendall(wire_request)
            response = self._response_factory(tls)
            if hasattr(response, "begin"):
                response.begin()
            status = response.status
            if isinstance(status, bool) or not isinstance(status, int) or not 100 <= status <= 599:
                raise TransportError("invalid response status")
            if 300 <= status <= 399 and status != 304:
                raise TransportError("redirect rejected")
            raw_headers = list(response.getheaders())
            normalized, content_length, encoding, media_type, charset = self._validate_headers(
                method, status, getattr(response, "reason", ""), raw_headers, allowed_types)
            bodyless = method == "HEAD" or 100 <= status <= 199 or status in {204, 304}
            body = b"" if bodyless else self._read_body(response, content_length, encoding)
            return BoundedResponse(status, tuple(normalized), body, media_type, charset)
        except TransportError:
            raise
        except (TimeoutError, socket.timeout) as exc:
            raise TransportError("request timed out") from None
        except BaseException as exc:
            if isinstance(exc, (KeyboardInterrupt, SystemExit)):
                raise
            raise TransportError("request failed") from None
        finally:
            if response is not None:
                try: response.close()
                except Exception: pass
            if tls is not None:
                try: tls.close()
                except Exception: pass

    def _validate_headers(self, method: str, status: int, reason: str, headers, content_types):
        try:
            size = len(f"HTTP/1.1 {status} {reason}\r\n".encode("iso-8859-1")) + 2
        except UnicodeEncodeError as exc:
            raise TransportError("invalid response headers") from None
        normalized = []
        grouped: dict[str, list[str]] = {}
        for name, value in headers:
            if (not isinstance(name, str) or not isinstance(value, str) or not _TOKEN.fullmatch(name)
                    or not _valid_header_value(value)):
                raise TransportError("invalid response headers")
            try:
                size += len(name.encode("iso-8859-1")) + 2 + len(value.encode("iso-8859-1")) + 2
            except UnicodeEncodeError as exc:
                raise TransportError("invalid response headers") from None
            if size > self.limits["header_bytes"]:
                raise TransportError("response headers too large")
            key = name.lower()
            grouped.setdefault(key, []).append(value.strip())
            normalized.append((key, value.strip()))
        lengths = grouped.get("content-length", [])
        if len(lengths) > 1:
            raise TransportError("ambiguous content length")
        content_length = None
        if lengths:
            try:
                if not lengths[0].isdigit(): raise ValueError
                content_length = int(lengths[0])
            except ValueError as exc:
                raise TransportError("invalid content length") from None
            if (method != "HEAD" and not (100 <= status <= 199 or status in {204, 304})
                    and content_length > self.limits["wire_bytes"]):
                raise TransportError("response body too large")
        transfers = grouped.get("transfer-encoding", [])
        if ((100 <= status <= 199 or status == 204) and (lengths or transfers)):
            raise TransportError("prohibited response framing")
        if len(transfers) > 1 or (transfers and transfers[0].lower() != "chunked") or (transfers and lengths):
            raise TransportError("ambiguous transfer framing")
        encodings = grouped.get("content-encoding", [])
        if len(encodings) > 1:
            raise TransportError("unsupported content encoding")
        encoding = encodings[0].strip().lower() if encodings else "identity"
        encoding_tokens = [item.strip() for item in encoding.split(",")]
        if any(not _TOKEN.fullmatch(item) for item in encoding_tokens) or len(encoding_tokens) != 1 or encoding not in {"identity", "gzip"}:
            raise TransportError("unsupported content encoding")
        types = grouped.get("content-type", [])
        status_bodyless = 100 <= status <= 199 or status in {204, 304}
        if len(types) > 1 or (not types and not status_bodyless):
            raise TransportError("invalid content type")
        if types:
            media, charset = _parse_content_type(types[0])
            if media not in content_types:
                raise TransportError("content type rejected")
        else:
            media, charset = "", None
        return normalized, content_length, encoding, media, charset

    def _read_body(self, response, advertised: int | None, encoding: str) -> bytes:
        chunks, total = [], 0
        while True:
            chunk = response.read(min(64 * 1024, self.limits["wire_bytes"] - total + 1))
            if not chunk:
                break
            if not isinstance(chunk, bytes):
                raise TransportError("invalid response body")
            total += len(chunk)
            if total > self.limits["wire_bytes"]:
                raise TransportError("response body too large")
            if encoding == "identity" and total > self.limits["decoded_bytes"]:
                raise TransportError("decoded body too large")
            chunks.append(chunk)
        if advertised is not None and total != advertised:
            raise TransportError("content length mismatch")
        wire = b"".join(chunks)
        if encoding == "identity":
            decoded = wire
        else:
            try:
                inflater = zlib.decompressobj(16 + zlib.MAX_WBITS)
                decoded = inflater.decompress(wire, self.limits["decoded_bytes"] + 1)
                decoded += inflater.flush(self.limits["decoded_bytes"] + 1 - min(len(decoded), self.limits["decoded_bytes"] + 1))
                if not inflater.eof or inflater.unused_data or inflater.unconsumed_tail:
                    raise TransportError("malformed gzip response")
            except (zlib.error, ValueError) as exc:
                raise TransportError("malformed gzip response") from None
        if len(decoded) > self.limits["decoded_bytes"]:
            raise TransportError("decoded body too large")
        if len(decoded) > self.limits["compression_ratio"] * max(total, 1):
            raise TransportError("compression ratio exceeded")
        return decoded


def _scan_json_depth(data: bytes, max_depth: int, max_rows: int) -> None:
    """Preflight nesting and every array cardinality before json.loads allocates."""
    frames: list[dict[str, Any]] = []
    in_string = escape = False
    for byte in data:
        char = chr(byte)
        if in_string:
            if escape:
                escape = False
            elif char == "\\":
                escape = True
            elif char == '"':
                in_string = False
            continue
        if char == '"':
            if frames and frames[-1]["kind"] == "[" and not frames[-1]["value"]:
                frames[-1]["value"] = True
            in_string = True
        elif char in "[{":
            if frames and frames[-1]["kind"] == "[" and not frames[-1]["value"]:
                frames[-1]["value"] = True
            frames.append({"kind": char, "count": 0, "value": False})
            if len(frames) > max_depth:
                raise TransportError("JSON depth exceeded")
        elif char in "]}":
            if not frames or (char == "]") != (frames[-1]["kind"] == "["):
                raise TransportError("malformed JSON")
            frame = frames.pop()
            if frame["kind"] == "[" and frame["value"] and frame["count"] + 1 > max_rows:
                raise TransportError("row limit exceeded")
        elif char == "," and frames and frames[-1]["kind"] == "[":
            frame = frames[-1]
            if frame["value"]:
                frame["count"] += 1
                if frame["count"] + 1 > max_rows:
                    raise TransportError("row limit exceeded")
                frame["value"] = False
        elif not char.isspace() and char not in ":," and frames and frames[-1]["kind"] == "[":
            frames[-1]["value"] = True
    if frames or in_string:
        raise TransportError("malformed JSON")


def bounded_json_loads(data: bytes, *, charset: str = "utf-8", max_depth: int = JSON_XML_DEPTH,
                       max_rows: int = ROWS, max_bytes: int = DECODED_BYTES):
    max_depth = _positive_limit(max_depth, JSON_XML_DEPTH, "JSON depth")
    max_rows = _positive_limit(max_rows, ROWS, "rows")
    max_bytes = _positive_limit(max_bytes, DECODED_BYTES, "decoded bytes")
    if len(data) > max_bytes:
        raise TransportError("decoded body too large")
    if (not isinstance(charset, str) or charset.lower() not in {"utf-8", "us-ascii"}
            or data.startswith((b"\xef\xbb\xbf", b"\xff\xfe", b"\xfe\xff"))):
        raise TransportError("unsupported JSON encoding")
    _scan_json_depth(data, max_depth, max_rows)
    try:
        text = data.decode(charset, errors="strict")
        def reject_duplicates(pairs):
            result = {}
            for key, item in pairs:
                if key in result:
                    raise TransportError("duplicate JSON key")
                result[key] = item
            return result
        value = json.loads(text, object_pairs_hook=reject_duplicates)
    except TransportError:
        raise
    except (UnicodeError, json.JSONDecodeError) as exc:
        raise TransportError("malformed JSON") from None
    # Row collections are top-level arrays or arrays under conventional row keys.
    candidates = [value] if isinstance(value, list) else ([value[key] for key in ("rows", "items", "data", "records") if key in value and isinstance(value[key], list)] if isinstance(value, dict) else [])
    if any(len(rows) > max_rows for rows in candidates):
        raise TransportError("row limit exceeded")
    return value


def iter_bounded_xml(data: bytes | io.BufferedIOBase, *, row_tag: str, max_depth: int = JSON_XML_DEPTH,
                     max_rows: int = ROWS, max_bytes: int = DECODED_BYTES):
    max_depth = _positive_limit(max_depth, JSON_XML_DEPTH, "XML depth")
    max_rows = _positive_limit(max_rows, ROWS, "rows")
    max_bytes = _positive_limit(max_bytes, DECODED_BYTES, "decoded bytes")
    body = data if isinstance(data, bytes) else data.read(max_bytes + 1)
    if len(body) > max_bytes:
        raise TransportError("decoded body too large")
    if body.startswith((b"\xff\xfe", b"\xfe\xff", b"\x00\x00\xfe\xff", b"\xff\xfe\x00\x00")) or b"\x00" in body:
        raise TransportError("unsupported XML encoding")
    if body.startswith(b"\xef\xbb\xbf"):
        body = body[3:]
    try:
        text = body.decode("utf-8", "strict")
    except UnicodeError:
        raise TransportError("unsupported XML encoding") from None
    if re.search(r"<!\s*(?:DOCTYPE|ENTITY)\b", text, re.IGNORECASE):
        raise TransportError("unsafe XML declaration")
    source = io.BytesIO(text.encode("utf-8"))
    depth = rows = 0
    try:
        for event, element in ET.iterparse(source, events=("start", "end")):
            if event == "start":
                depth += 1
                if depth > max_depth:
                    raise TransportError("XML depth exceeded")
            else:
                if element.tag == row_tag:
                    rows += 1
                    if rows > max_rows:
                        raise TransportError("row limit exceeded")
                    yield element
                element.clear()
                depth -= 1
    except ET.ParseError as exc:
        raise TransportError("malformed XML") from None


def read_bounded_zip(data: bytes, *, max_entries: int = ARCHIVE_ENTRIES,
                     max_decoded: int = DECODED_BYTES, max_ratio: int = COMPRESSION_RATIO) -> dict[str, bytes]:
    max_entries = _positive_limit(max_entries, ARCHIVE_ENTRIES, "archive entries")
    max_decoded = _positive_limit(max_decoded, DECODED_BYTES, "decoded bytes")
    max_ratio = _positive_limit(max_ratio, COMPRESSION_RATIO, "compression ratio")
    # Check the classic EOCD count before ZipFile materializes its file list.
    eocd = data.rfind(b"PK\x05\x06")
    if eocd < 0 or eocd + 22 > len(data):
        raise TransportError("malformed ZIP")
    declared_entries = int.from_bytes(data[eocd + 10:eocd + 12], "little")
    if declared_entries == 0xFFFF or declared_entries > max_entries:
        raise TransportError("archive entry limit exceeded")
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
        infos = archive.filelist
    except (zipfile.BadZipFile, OSError) as exc:
        raise TransportError("malformed ZIP") from None
    if len(infos) > max_entries:
        archive.close()
        raise TransportError("archive entry limit exceeded")
    names, total_size, total_compressed = set(), 0, 0
    for info in infos:
        mode = (info.external_attr >> 16) & 0xFFFF
        path = PurePosixPath(info.filename)
        canonical = path.as_posix()
        unsafe = (not info.filename or "\\" in info.filename or path.is_absolute()
                  or canonical != info.filename or (path.parts and path.parts[0].endswith(":"))
                  or any(part in {"", ".", ".."} for part in path.parts)
                  or canonical in names or info.is_dir()
                  or stat.S_IFMT(mode) not in {0, stat.S_IFREG})
        if unsafe or info.flag_bits & 1:
            archive.close()
            raise TransportError("unsafe archive entry")
        names.add(canonical)
        total_size += info.file_size
        total_compressed += info.compress_size
        if (info.file_size > max_decoded or total_size > max_decoded
                or info.file_size > max_ratio * max(info.compress_size, 1)
                or total_size > max_ratio * max(total_compressed, 1)):
            archive.close()
            raise TransportError("archive expansion limit exceeded")
    output: dict[str, bytes] = {}
    try:
        for info in infos:
            with archive.open(info) as member:
                body = member.read(info.file_size + 1)
            if len(body) != info.file_size:
                raise TransportError("malformed ZIP")
            output[PurePosixPath(info.filename).as_posix()] = body
    except (RuntimeError, zipfile.BadZipFile, OSError) as exc:
        raise TransportError("malformed ZIP") from None
    finally:
        archive.close()
    return output


# Explicit aliases for adapters that prefer parse/inventory terminology.
parse_bounded_json = bounded_json_loads
bounded_xml_rows = iter_bounded_xml
bounded_zip_inventory = read_bounded_zip
