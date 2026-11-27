#!/usr/bin/env python3
"""Create only synthetic authority inputs or reviewer decisions for Task 10 tests."""
from __future__ import annotations
import argparse, hashlib, sys
from pathlib import Path
sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path: sys.path.insert(0, str(ROOT))
from scripts.operator_benefits.candidates import CandidateInputs
from scripts.operator_benefits.custody import CustodyPins, MAX_AGGREGATE_BYTES, read_strict_bytes
from scripts.operator_benefits.review import build_decision_template
from scripts.operator_benefits.schema import canonical_json_bytes, expected_source_binding_id
from scripts.operator_benefits.synthetic_fixture import Fixture, digest, jsonl_bytes

def make_inputs(root: Path) -> None:
    root.mkdir(mode=0o700)
    f=Fixture(root)
    public_url='https://example.com/operator-task5/wellness'
    rejected_url='https://example.com/operator-task5/commute'
    company='KR-BIZ-9973000001'
    f.observations[0]['company_id']=company;f.leads[0]['company_id']=company;f.sources[0]['company_id']=company
    f.observations[0]['source_url']=public_url;f.leads[0]['source_url']=public_url;f.sources[0]['url']=public_url
    f.add(company=company,category='remote',statement='The employer provides a synthetic remote-work allowance pending independent review.',url=rejected_url,kind='third_party_public',scope='third_party')
    for source in f.sources:
        source['checked_at']='2026-11-24T00:00:00Z'
        source['source_binding_id']=expected_source_binding_id(source['company_id'],source['url'])
        source['record_digest']=digest(canonical_json_bytes({k:v for k,v in source.items() if k!='record_digest'}))
    f.write()

def make_decisions(root: Path,candidate: Path,output: Path) -> None:
    manifest=root/'retained'/'retained-manifest.json'; leads=root/'public-leads.jsonl'; companies=root/'company-index.json'; registry=root/'source-registry.jsonl'
    authority_bytes = tuple(read_strict_bytes(path) for path in (manifest, leads, companies, registry))
    if sum(map(len, authority_bytes)) > MAX_AGGREGATE_BYTES:
        raise ValueError("fixture authority aggregate exceeds custody budget")
    inputs=CandidateInputs(root/'retained',manifest,'synthetic-candidates',leads,companies,registry,CustodyPins(*(hashlib.sha256(data).hexdigest() for data in authority_bytes)))
    rows=build_decision_template(candidate,inputs)
    for row in rows:
        approved=row['category']=='health'
        row.update(decision='approved' if approved else 'rejected',reason_codes=[] if approved else ['insufficient_entailment'],entailment=approved,exact_entity_scope=approved,paraphrase_safe=approved)
    output.write_bytes(jsonl_bytes(rows))

def main():
    p=argparse.ArgumentParser(); sub=p.add_subparsers(dest='mode',required=True)
    a=sub.add_parser('inputs');a.add_argument('--root',required=True)
    b=sub.add_parser('decisions');b.add_argument('--root',required=True);b.add_argument('--candidate',required=True);b.add_argument('--output',required=True)
    x=p.parse_args()
    if x.mode=='inputs':make_inputs(Path(x.root))
    else:make_decisions(Path(x.root),Path(x.candidate),Path(x.output))
    return 0
if __name__=='__main__': raise SystemExit(main())
