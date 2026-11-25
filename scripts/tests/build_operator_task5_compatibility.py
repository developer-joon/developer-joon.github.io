#!/usr/bin/env python3
"""Build deterministic real Task 5 artifacts and emit a local-RPC SQL test."""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import sys
sys.dont_write_bytecode = True
REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from scripts.operator_benefits.apply_envelope import build_apply_envelope
from scripts.operator_benefits.import_bundle import create_import, verify_import_output
from scripts.operator_benefits.review import build_decision_template, create_review
from scripts.operator_benefits.schema import canonical_json_bytes, expected_source_binding_id
from scripts.tests.test_operator_benefit_candidates import Fixture, digest, jsonl_bytes


REVIEWED_AT = "2026-11-25T00:00:00Z"


def sql_literal(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--scratch", required=True)
    parser.add_argument("--sql", required=True)
    args = parser.parse_args(argv)
    root = Path(args.scratch)
    root.mkdir(mode=0o700)
    fixture = Fixture(root)
    public_url = "https://example.com/operator-task5/wellness"
    third_party_url = "https://example.com/operator-task5/wellness-reference"
    company_id = "KR-BIZ-9973000001"
    fixture.add(company=company_id, category="health",
                statement=fixture.observations[0]["statement"], url=third_party_url,
                kind="third_party_public", scope="third_party")
    fixture.observations[0]["company_id"] = company_id
    fixture.leads[0]["company_id"] = company_id
    fixture.sources[0]["company_id"] = company_id
    fixture.observations[0]["source_url"] = public_url
    fixture.leads[0]["source_url"] = public_url
    fixture.sources[0]["url"] = public_url
    for source in fixture.sources:
        source["checked_at"] = "2026-11-24T00:00:00Z"
        unsigned = {key: value for key, value in source.items() if key != "record_digest"}
        source["record_digest"] = digest(canonical_json_bytes(unsigned))
    fixture.sources[0]["source_binding_id"] = expected_source_binding_id(company_id, public_url)
    unsigned = {key: value for key, value in fixture.sources[0].items() if key != "record_digest"}
    fixture.sources[0]["record_digest"] = digest(canonical_json_bytes(unsigned))
    fixture.write()
    fixture.compile()
    candidate = fixture.parent / "candidate"
    decisions = root / "decisions.jsonl"
    rows = build_decision_template(candidate, fixture.inputs)
    for row in rows:
        row.update(decision="approved", reason_codes=[], entailment=True,
                   exact_entity_scope=True, paraphrase_safe=True)
    decisions.write_bytes(jsonl_bytes(rows))
    decision_pin = digest(decisions.read_bytes())
    review_parent = root / "reviews"
    review_parent.mkdir(mode=0o700)
    create_review(candidate_dir=candidate, candidate_inputs=fixture.inputs,
                  decision_path=decisions, decision_sha256=decision_pin,
                  producer_id="producer-alpha", reviewer_id="reviewer-beta",
                  reviewed_at=REVIEWED_AT, output_parent=review_parent,
                  output_leaf="receipt")
    receipt = review_parent / "receipt"
    import_parent = root / "imports"
    import_parent.mkdir(mode=0o700)
    create_import(candidate_dir=candidate, candidate_inputs=fixture.inputs,
                  decision_path=decisions, decision_sha256=decision_pin,
                  producer_id="producer-alpha", reviewer_id="reviewer-beta",
                  reviewed_at=REVIEWED_AT, receipt_dir=receipt,
                  output_parent=import_parent, output_leaf="bundle")
    bundle = import_parent / "bundle"
    verify_import_output(candidate_dir=candidate, candidate_inputs=fixture.inputs,
                         decision_path=decisions, decision_sha256=decision_pin,
                         producer_id="producer-alpha", reviewer_id="reviewer-beta",
                         reviewed_at=REVIEWED_AT, receipt_dir=receipt, import_dir=bundle)
    transformed = build_apply_envelope(
        bundle, action="approve", batch_id="81000000-0000-0000-0000-000000000010",
        reviewed_item_namespace="82000000-0000-0000-0000",
        publication_namespace="83000000-0000-0000-0000",
    )
    request, envelope, batch_sha, items_sha, publications_sha, sources_sha = transformed.rpc_arguments
    parity_sha = hashlib.sha256(canonical_json_bytes({
        "envelope": transformed.envelope, "sha256s": transformed.sha256s,
    })).hexdigest()
    sql = f"""begin;
insert into public.benefit_companies(company_id,identity_class,display_name,normalized_name,is_searchable,source_edition,provenance)
values ('KR-BIZ-9973000001','registered_business','Task 5 synthetic employer','task 5 synthetic employer',false,'task5-compatibility','{{}}');
select public.apply_operator_benefit_import_v1({sql_literal(request)},{sql_literal(envelope)},
 {sql_literal(batch_sha)},{sql_literal(items_sha)},{sql_literal(publications_sha)},{sql_literal(sources_sha)});
do $verify$
begin
 if (select count(*) from public.benefit_operator_review_batches where batch_id='81000000-0000-0000-0000-000000000010')<>1
    or (select count(*) from public.benefit_operator_reviewed_items where batch_id='81000000-0000-0000-0000-000000000010')<>1
    or (select count(*) from public.benefit_operator_publications where publication_id='83000000-0000-0000-0000-000000000001')<>1
    or (select count(*) from public.benefit_operator_publication_sources where publication_id='83000000-0000-0000-0000-000000000001')<>2
    or (select count(*) from public.benefit_operator_publication_events where publication_id='83000000-0000-0000-0000-000000000001')<>1
    or (select count(*) from public.benefit_operator_apply_receipts where request_key='task5-compatibility')<>1 then
  raise exception 'Task 5 compatibility readback mismatch';
 end if;
end $verify$;
select 'TASK5_COMPATIBILITY={parity_sha}';
rollback;
"""
    Path(args.sql).write_text(sql, encoding="utf-8")
    print(json.dumps({"artifact_parity_sha256": parity_sha, "counts": {"batches": 1, "items": 1,
          "publications": 1, "sources": 2, "events": 1, "receipts": 1}},
          sort_keys=True, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
