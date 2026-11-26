#!/usr/bin/env python3
"""Create only synthetic authority inputs or reviewer decisions for Task 10 tests."""
from __future__ import annotations
import argparse, hashlib, sys
from pathlib import Path
sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path: sys.path.insert(0, str(ROOT))
from scripts.operator_benefits.candidates import CandidateInputs
from scripts.operator_benefits.custody import CustodyPins
from scripts.operator_benefits.review import build_decision_template
from scripts.operator_benefits.schema import canonical_json_bytes, expected_source_binding_id
from scripts.tests.test_operator_benefit_candidates import Fixture, digest, jsonl_bytes

def make_inputs(root: Path) -> None:
    root.mkdir(mode=0o700)
    f=Fixture(root)
    public_url='https://example.com/operator-task5/wellness'
    other='https://example.com/operator-task5/wellness-reference'
    company='KR-BIZ-9973000001'
    f.add(company=company,category='health',statement=f.observations[0]['statement'],url=other,kind='third_party_public',scope='third_party')
    f.observations[0]['company_id']=company;f.leads[0]['company_id']=company;f.sources[0]['company_id']=company
    f.observations[0]['source_url']=public_url;f.leads[0]['source_url']=public_url;f.sources[0]['url']=public_url
    for source in f.sources:
        source['checked_at']='2026-11-24T00:00:00Z'
        source['record_digest']=digest(canonical_json_bytes({k:v for k,v in source.items() if k!='record_digest'}))
    f.sources[0]['source_binding_id']=expected_source_binding_id(company,public_url)
    f.sources[0]['record_digest']=digest(canonical_json_bytes({k:v for k,v in f.sources[0].items() if k!='record_digest'}))
    f.write()

def make_decisions(root: Path,candidate: Path,output: Path) -> None:
    manifest=root/'retained'/'retained-manifest.json'; leads=root/'public-leads.jsonl'; companies=root/'company-index.json'; registry=root/'source-registry.jsonl'
    inputs=CandidateInputs(root/'retained',manifest,'synthetic-candidates',leads,companies,registry,CustodyPins(*(hashlib.sha256(p.read_bytes()).hexdigest() for p in (manifest,leads,companies,registry))))
    rows=build_decision_template(candidate,inputs)
    for row in rows: row.update(decision='approved',reason_codes=[],entailment=True,exact_entity_scope=True,paraphrase_safe=True)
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
