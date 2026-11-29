#!/usr/bin/env python3
"""Select private, untrusted priority leads from pinned historical reviews."""
import sys
sys.dont_write_bytecode = True
import argparse
import json
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from scripts.operator_benefits import evidence_v3_selection as selector
from scripts.operator_benefits.source_review_aggregate import AggregateError


def main(argv=None, *, _test_only_counts=None):
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="command", required=True)
    for command in ("inspect", "build", "verify"):
        sub = commands.add_parser(command)
        for name in ("authority-root", "authority-manifest-sha256", "assignment-sha256", "aggregate-root", "aggregate-manifest-sha256", "canonical-decisions-sha256"):
            sub.add_argument("--" + name, required=True)
        for i in range(10):
            for suffix in ("root", "manifest-sha256"):
                sub.add_argument(f"--reviewer-{i:02d}-{suffix}", required=True)
        if command == "build":
            sub.add_argument("--output-parent", required=True)
            sub.add_argument("--output-leaf", required=True)
        if command == "verify":
            sub.add_argument("--selection-root", required=True)
            sub.add_argument("--selection-manifest-sha256", required=True)
    args = vars(parser.parse_args(argv))
    command = args.pop("command")
    args["reviewer_roots"] = [args.pop(f"reviewer_{i:02d}_root") for i in range(10)]
    args["reviewer_manifest_sha256s"] = [args.pop(f"reviewer_{i:02d}_manifest_sha256") for i in range(10)]
    try:
        if _test_only_counts is not None:
            if command != "inspect" or not isinstance(_test_only_counts, selector.SelectionCounts):
                raise ValueError("test-only counts")
            args["counts"] = _test_only_counts
        if command == "inspect":
            result = selector.inspect(**args)
        elif command == "build":
            result = selector.build_package(**args)
        else:
            result = selector.verify_package(**args)
    except (AggregateError, OSError, ValueError, UnicodeError):
        print("selection failed", file=sys.stderr)
        return 1
    print(json.dumps(result, sort_keys=True, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    sys.exit(main())
