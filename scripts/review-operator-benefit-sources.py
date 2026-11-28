#!/usr/bin/env python3
"""Initialize, seal, and verify canonical source-review shards."""
import sys
sys.dont_write_bytecode = True

import argparse
import json
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from scripts.operator_benefits.source_review import (  # noqa: E402
    ReviewError,
    init_decisions,
    seal_review,
    verify_review_package,
)


def _shared(command):
    command.add_argument("--authority-shard", type=Path)
    command.add_argument("--shard-sha256")
    command.add_argument("--authority-manifest-sha256")
    command.add_argument("--reviewer-id")


def parser():
    root = argparse.ArgumentParser(description="Canonical operator-benefit source review protocol")
    sub = root.add_subparsers(dest="command", required=True)
    init = sub.add_parser("init", help="create a private reject-by-default decision skeleton")
    _shared(init)
    init.add_argument("--output", type=Path)
    seal = sub.add_parser("seal", help="validate decisions and atomically seal an immutable package")
    _shared(seal)
    seal.add_argument("--decisions", type=Path)
    seal.add_argument("--output", type=Path)
    verify = sub.add_parser("verify", help="verify an exact sealed package against fixed authority pins")
    verify.add_argument("--package", type=Path)
    _shared(verify)
    return root


def _require(args, names):
    if any(getattr(args, name) is None for name in names):
        raise ReviewError("arguments")


def main(argv=None):
    args = parser().parse_args(argv)
    try:
        common = (args.authority_shard, args.shard_sha256, args.authority_manifest_sha256, args.reviewer_id)
        if args.command == "init":
            _require(args, ("authority_shard", "shard_sha256", "authority_manifest_sha256", "reviewer_id", "output"))
            result = init_decisions(*common, args.output)
        elif args.command == "seal":
            _require(args, ("authority_shard", "shard_sha256", "authority_manifest_sha256", "reviewer_id", "decisions", "output"))
            result = seal_review(*common, args.decisions, args.output)
        else:
            _require(args, ("package", "authority_shard", "shard_sha256", "authority_manifest_sha256", "reviewer_id"))
            result = verify_review_package(args.package, *common)
    except ReviewError as exc:
        print(json.dumps({"reason": exc.code, "status": "error"}, sort_keys=True, separators=(",", ":")))
        return 1
    print(json.dumps(result, sort_keys=True, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
