#!/usr/bin/env python3
"""Aggregate ten private operator-benefit source-review packages."""
import sys
sys.dont_write_bytecode = True

import argparse
import json
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from scripts.operator_benefits.source_review_aggregate import AggregateError, Pins, aggregate_source_reviews


def parser():
    p = argparse.ArgumentParser()
    p.add_argument("--authority-root", type=Path, required=True)
    p.add_argument("--authority-manifest-sha256", required=True)
    p.add_argument("--assignment-sha256", required=True)
    p.add_argument("--reviewer-root", type=Path, action="append", required=True)
    p.add_argument("--reviewer-manifest-sha256", action="append", required=True)
    p.add_argument("--output", type=Path, required=True)
    return p


def main(argv=None):
    args = parser().parse_args(argv)
    try:
        result = aggregate_source_reviews(
            args.authority_root,
            args.reviewer_root,
            args.output,
            Pins(args.authority_manifest_sha256, args.assignment_sha256, tuple(args.reviewer_manifest_sha256)),
        )
    except AggregateError as exc:
        print(json.dumps({"status": "error", "reason": exc.code}, sort_keys=True, separators=(",", ":")))
        return 1
    print(json.dumps(result, sort_keys=True, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
