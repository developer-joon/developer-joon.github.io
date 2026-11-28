#!/usr/bin/env python3
import sys
sys.dont_write_bytecode = True

import argparse
import json
from pathlib import Path

from operator_benefits.authority_package import (
    AuthorityPackageError,
    build_package,
    inventory_assignment,
    verify_package,
)


SCRIPT_ROOT = Path(__file__).resolve().parent
DEFAULT_SEED_MANIFEST = SCRIPT_ROOT.parent / "supabase/fixtures/benefit-directory/manifest.json"
DEFAULT_SEED_COMPANIES = SCRIPT_ROOT.parent / "supabase/fixtures/benefit-directory/companies.ndjson"


def parser():
    result = argparse.ArgumentParser(description="Build a pending private operator-benefit authority package")
    result.add_argument("--input-root", required=True)
    result.add_argument("--seed-manifest", default=str(DEFAULT_SEED_MANIFEST))
    result.add_argument("--seed-companies", default=str(DEFAULT_SEED_COMPANIES))
    commands = result.add_subparsers(dest="command", required=True)
    inventory = commands.add_parser("inventory")
    inventory.add_argument("--dry-run", action="store_true", required=True)
    build = commands.add_parser("build")
    build.add_argument("--assignment-manifest", required=True)
    build.add_argument("--assignment-sha256", required=True)
    build.add_argument("--output-root", required=True)
    verify = commands.add_parser("verify")
    verify.add_argument("--assignment-manifest", required=True)
    verify.add_argument("--assignment-sha256", required=True)
    verify.add_argument("--output-root", required=True)
    return result


def emit(value):
    sys.stdout.buffer.write(json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8") + b"\n")


def main(argv=None):
    arguments = parser().parse_args(argv)
    try:
        if arguments.command == "inventory":
            data, _ = inventory_assignment(arguments.input_root, arguments.seed_manifest, arguments.seed_companies)
            sys.stdout.buffer.write(data)
        elif arguments.command == "build":
            emit(build_package(
                arguments.input_root, arguments.assignment_manifest, arguments.assignment_sha256,
                arguments.output_root, arguments.seed_manifest, arguments.seed_companies,
            ))
        else:
            emit(verify_package(
                arguments.output_root, arguments.assignment_manifest, arguments.assignment_sha256,
                arguments.input_root, arguments.seed_manifest, arguments.seed_companies,
            ))
        return 0
    except AuthorityPackageError as error:
        sys.stderr.write(str(error) + "\n")
        return 2
    except BaseException:
        sys.stderr.write("authority:internal\n")
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
