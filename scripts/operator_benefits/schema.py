"""Strict schemas for retained operator-benefit inputs."""

from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import ipaddress
import json
import re
from urllib.parse import urlsplit


SOURCE_KEYS = frozenset(
    {
        "source_binding_id",
        "company_id",
        "url",
        "source_kind",
        "ownership_scope",
        "rights_status",
        "record_digest",
        "checked_at",
    }
)
OWNERSHIP_SCOPES = frozenset(
    {"exact_entity", "public_agency_exact_record", "group_only", "unresolved", "third_party"}
)
RIGHTS_STATUSES = frozenset(
    {"paraphrase_allowed", "quote_allowed", "discovery_only", "prohibited"}
)
SOURCE_KINDS = frozenset({"company_owned", "public_agency", "third_party_public"})
_ID_RE = re.compile(r"[A-Z0-9](?:[A-Z0-9._:-]{0,198}[A-Z0-9])?\Z")
_HEX_RE = re.compile(r"[0-9a-f]{64}\Z")
_TIMESTAMP_RE = re.compile(r"(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})Z\Z")
_HOST_LABEL_RE = re.compile(r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\Z")


class SchemaError(ValueError):
    """Internal schema error; callers translate it to stable custody codes."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def canonical_json_bytes(value: object) -> bytes:
    return json.dumps(
        value,
        ensure_ascii=False,
        allow_nan=False,
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")


def _reject_duplicate_pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise SchemaError("json")
        result[key] = value
    return result


def parse_json_bytes(data: bytes):
    try:
        text = data.decode("utf-8", errors="strict")
    except UnicodeDecodeError as exc:
        raise SchemaError("utf8") from exc
    try:
        return json.loads(text, object_pairs_hook=_reject_duplicate_pairs)
    except SchemaError:
        raise
    except (json.JSONDecodeError, TypeError, ValueError) as exc:
        raise SchemaError("json") from exc


def parse_jsonl_bytes(data: bytes, *, max_rows: int = 1000):
    try:
        text = data.decode("utf-8", errors="strict")
    except UnicodeDecodeError as exc:
        raise SchemaError("utf8") from exc
    if not text.endswith("\n") or "\r" in text:
        raise SchemaError("json")
    lines = text.splitlines()
    if not lines or len(lines) > max_rows or any(not line for line in lines):
        raise SchemaError("json")
    rows = []
    for line in lines:
        try:
            rows.append(json.loads(line, object_pairs_hook=_reject_duplicate_pairs))
        except SchemaError:
            raise
        except (json.JSONDecodeError, TypeError, ValueError) as exc:
            raise SchemaError("json") from exc
    return rows


def require_identifier(value: object) -> str:
    if not isinstance(value, str) or not _ID_RE.fullmatch(value):
        raise SchemaError("source-schema")
    return value


def require_lower_sha256(value: object, *, code: str = "source-digest") -> str:
    if not isinstance(value, str) or not _HEX_RE.fullmatch(value):
        raise SchemaError(code)
    return value


def require_canonical_timestamp(value: object) -> str:
    if not isinstance(value, str):
        raise SchemaError("timestamp")
    matched = _TIMESTAMP_RE.fullmatch(value)
    if not matched:
        raise SchemaError("timestamp")
    year, month, day, hour, minute, second = map(int, matched.groups())
    if year < 2000 or hour > 23 or minute > 59 or second > 59:
        raise SchemaError("timestamp")
    try:
        parsed = datetime(year, month, day, hour, minute, second, tzinfo=timezone.utc)
    except ValueError as exc:
        raise SchemaError("timestamp") from exc
    if parsed.strftime("%Y-%m-%dT%H:%M:%SZ") != value:
        raise SchemaError("timestamp")
    return value


def require_https_url(value: object) -> str:
    if not isinstance(value, str) or not (1 <= len(value) <= 2048):
        raise SchemaError("url")
    scalar_bytes = None
    try:
        scalar_bytes = value.encode("utf-8")
    except UnicodeEncodeError:
        pass
    if scalar_bytes is None:
        raise SchemaError("url")
    if any(ord(character) < 0x21 or ord(character) == 0x7F for character in value):
        raise SchemaError("url")
    parsed = None
    port = None
    try:
        parsed = urlsplit(value)
        port = parsed.port
    except ValueError:
        parsed = None
    if parsed is None:
        raise SchemaError("url")
    if (
        parsed.scheme != "https"
        or not parsed.netloc
        or parsed.username is not None
        or parsed.password is not None
        or parsed.fragment
        or parsed.hostname is None
    ):
        raise SchemaError("url")
    authority = parsed.netloc
    if "%" in authority or authority.endswith("."):
        raise SchemaError("url")
    hostname = parsed.hostname
    ascii_hostname = None
    try:
        ascii_hostname = hostname.encode("ascii")
    except UnicodeEncodeError:
        pass
    if ascii_hostname is None:
        raise SchemaError("url")
    try:
        ipaddress.ip_address(hostname)
    except ValueError:
        pass
    else:
        raise SchemaError("url")
    labels = hostname.split(".")
    if len(labels) < 2 or any(not _HOST_LABEL_RE.fullmatch(label) for label in labels):
        raise SchemaError("url")
    if hostname.lower() == "localhost" or not labels[-1].isalpha() or len(labels[-1]) < 2:
        raise SchemaError("url")
    if port is not None and not (1 <= port <= 65535):
        raise SchemaError("url")
    return value


def expected_source_binding_id(company_id: str, url: str) -> str:
    """Return a source-level binding independent of any proposition text."""
    material = canonical_json_bytes({"company_id": company_id, "url": url})
    return "SRC-" + hashlib.sha256(material).hexdigest()[:32].upper()


def validate_source_record(record: object) -> dict:
    if not isinstance(record, dict) or set(record) != SOURCE_KEYS:
        raise SchemaError("source-schema")
    require_identifier(record["source_binding_id"])
    require_identifier(record["company_id"])
    require_https_url(record["url"])
    if record["source_kind"] not in SOURCE_KINDS:
        raise SchemaError("source-schema")
    if record["ownership_scope"] not in OWNERSHIP_SCOPES:
        raise SchemaError("source-schema")
    if record["rights_status"] not in RIGHTS_STATUSES:
        raise SchemaError("source-schema")
    require_canonical_timestamp(record["checked_at"])
    stated_digest = require_lower_sha256(record["record_digest"])
    unsigned = {key: value for key, value in record.items() if key != "record_digest"}
    actual_digest = hashlib.sha256(canonical_json_bytes(unsigned)).hexdigest()
    if stated_digest != actual_digest:
        raise SchemaError("source-digest")
    return record


def classify_source_eligibility(record: dict, company_id: str, url: str) -> str | None:
    """Return pending source eligibility, never an approval decision."""
    if record.get("company_id") != company_id or record.get("url") != url:
        return None
    if record.get("rights_status") not in {"paraphrase_allowed", "quote_allowed"}:
        return None
    pair = (record.get("source_kind"), record.get("ownership_scope"))
    if pair in {
        ("company_owned", "exact_entity"),
        ("public_agency", "public_agency_exact_record"),
    }:
        return "official_source_candidate"
    if pair == ("third_party_public", "third_party"):
        return "operator_review_candidate"
    return None
