"""Canonical synthetic authority producer shared by production gates and tests."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

from scripts.operator_benefits.candidates import CandidateInputs, compile_candidates
from scripts.operator_benefits.custody import CustodyPins, read_strict_files
from scripts.operator_benefits.schema import canonical_json_bytes, expected_source_binding_id

BATCH_ID = "synthetic-candidates"


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def json_bytes(value) -> bytes:
    return canonical_json_bytes(value) + b"\n"


def jsonl_bytes(rows) -> bytes:
    return b"".join(canonical_json_bytes(row) + b"\n" for row in rows)


class SyntheticCandidateFixture:
    def __init__(self, base):
        self.base = Path(base)
        self.retained = self.base / "retained"
        self.retained.mkdir()
        self.manifest = self.retained / "retained-manifest.json"
        self.public = self.base / "public-leads.jsonl"
        self.companies = self.base / "company-index.json"
        self.registry = self.base / "source-registry.jsonl"
        self.parent = self.base / "private-output"
        self.parent.mkdir(mode=0o700)
        self.observations = []
        self.leads = []
        self.sources = []
        self.add(
            company="COMPANY-ALPHA",
            category="health",
            statement="The employer provides employees a synthetic wellness allowance.",
            url="https://alpha.example.test/wellness",
            kind="company_owned",
            scope="exact_entity",
        )
        self.write()

    def add(self, *, company="COMPANY-ALPHA", category="health", statement, url,
            kind="company_owned", scope="exact_entity", rights="paraphrase_allowed",
            eligible=True, quote=None):
        observation = {
            "category_guess": category,
            "company_id": company,
            "eligibility_note": "Synthetic scope; independent review required.",
            "evidence_level": "specific",
            "legal_name": "Synthetic Employer",
            "quote": quote,
            "reviewer_needed": True,
            "source_url": url,
            "statement": statement,
        }
        number = len(self.observations) + 1
        self.observations.append(observation)
        self.leads.append({
            "batch_id": BATCH_ID,
            "row_number": number,
            "company_id": company,
            "legal_name": observation["legal_name"],
            "source_url": url,
            "source_url_sha256": None,
            "source_transport": "https",
            "claim_eligible": eligible,
            "category_guess": category,
            "producer_statement_sha256": digest(statement.encode()),
            "producer_scope_note_sha256": digest(observation["eligibility_note"].encode()),
            "private_origin": {
                "batch_id": BATCH_ID,
                "file": "observations.jsonl",
                "row_number": number,
            },
            "evidence_level": "specific",
            "source_rights_status": "unreviewed",
        })
        source = {
            "source_binding_id": expected_source_binding_id(company, url),
            "company_id": company,
            "url": url,
            "source_kind": kind,
            "ownership_scope": scope,
            "rights_status": rights,
            "checked_at": "2026-11-25T00:00:00Z",
        }
        source["record_digest"] = digest(canonical_json_bytes(source))
        self.sources.append(source)

    def write(self, *, reverse=False):
        leads = list(self.leads)
        sources = sorted(self.sources, key=lambda row: row["source_binding_id"].encode())
        if reverse:
            unrelated = json.loads(json.dumps(leads[0]))
            unrelated["batch_id"] = "unrelated-batch"
            unrelated["private_origin"]["batch_id"] = "unrelated-batch"
            leads.insert(0, unrelated)
        raw = jsonl_bytes(self.observations)
        (self.retained / "observations.jsonl").write_bytes(raw)
        self.manifest.write_bytes(json_bytes({
            "schema_version": "operator-benefit-retained-manifest-v1",
            "files": [{"path": "observations.jsonl", "size": len(raw), "sha256": digest(raw)}],
        }))
        self.public.write_bytes(jsonl_bytes(leads))
        companies = sorted({row["company_id"] for row in self.observations}, key=lambda item: item.encode())
        self.companies.write_bytes(json_bytes({
            "schema_version": "operator-benefit-company-index-v1", "company_ids": companies,
        }))
        self.registry.write_bytes(jsonl_bytes(sources))
        for path in (self.manifest, self.public, self.companies, self.registry):
            path.chmod(0o600)
        self.pin_authority()

    def pin_authority(self):
        authority_bytes = read_strict_files(
            (self.manifest, self.public, self.companies, self.registry)
        )
        self.pins = CustodyPins(*(digest(data) for data in authority_bytes))

    def compile(self, leaf="candidate", **overrides):
        arguments = {
            "retained_root": self.retained,
            "retained_manifest_path": self.manifest,
            "retained_batch_id": BATCH_ID,
            "public_leads_path": self.public,
            "company_index_path": self.companies,
            "source_registry_path": self.registry,
            "pins": self.pins,
            "output_parent": self.parent,
            "output_leaf": leaf,
        }
        arguments.update(overrides)
        return compile_candidates(**arguments)

    @property
    def inputs(self):
        return CandidateInputs(
            retained_root=self.retained,
            retained_manifest_path=self.manifest,
            retained_batch_id=BATCH_ID,
            public_leads_path=self.public,
            company_index_path=self.companies,
            source_registry_path=self.registry,
            pins=self.pins,
        )


# Compatibility name for existing tests while custody is production-owned.
Fixture = SyntheticCandidateFixture
