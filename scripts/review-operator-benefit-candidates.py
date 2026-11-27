#!/usr/bin/env python3
"""Create or dry-run an independent operator-benefit review receipt."""
from __future__ import annotations
import argparse
import json
import sys
from pathlib import Path
sys.dont_write_bytecode = True
SCRIPTS = Path(__file__).resolve().parent
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

from operator_benefits.candidates import CandidateInputs
from operator_benefits.custody import CustodyPins
from operator_benefits.review import ReviewError, create_review, preview_review

class Parser(argparse.ArgumentParser):
    def error(self, message):
        del message
        self.exit(2, "review:arguments\n")

def parser():
    p = Parser()
    for name in ("candidate-dir", "retained-root", "retained-manifest", "retained-batch-id",
                 "public-leads", "company-index", "source-registry", "retained-manifest-sha256",
                 "public-leads-sha256", "company-index-sha256", "source-registry-sha256",
                 "decisions", "decisions-sha256", "producer-id", "reviewer-id", "reviewed-at"):
        p.add_argument(f"--{name}", required=True)
    p.add_argument("--output-parent"); p.add_argument("--output-leaf")
    p.add_argument("--dry-run", action="store_true")
    return p

def main(argv=None):
    a = parser().parse_args(argv)
    if not a.dry_run and (a.output_parent is None or a.output_leaf is None):
        print("review:output-required", file=sys.stderr); return 2
    inputs = CandidateInputs(a.retained_root, a.retained_manifest, a.retained_batch_id,
                             a.public_leads, a.company_index, a.source_registry,
                             CustodyPins(a.retained_manifest_sha256, a.public_leads_sha256,
                                         a.company_index_sha256, a.source_registry_sha256))
    try:
        kwargs = dict(candidate_dir=a.candidate_dir, candidate_inputs=inputs,
                      decision_path=a.decisions, decision_sha256=a.decisions_sha256,
                      producer_id=a.producer_id, reviewer_id=a.reviewer_id, reviewed_at=a.reviewed_at)
        result = preview_review(**kwargs) if a.dry_run else create_review(
            **kwargs, output_parent=a.output_parent, output_leaf=a.output_leaf)
        print(json.dumps({"counts": result.counts,
                          "candidate_inventory_sha256": result.candidate_inventory_sha256,
                          "reviewer_receipt_sha256": result.receipt_sha256},
                         sort_keys=True, separators=(",", ":")))
    except ReviewError as error:
        print(f"review:{error.reason}", file=sys.stderr); return 1
    except (OSError, TypeError, ValueError):
        print("review:invalid-input", file=sys.stderr); return 1
    return 0

if __name__ == "__main__": raise SystemExit(main())
