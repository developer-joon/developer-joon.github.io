#!/usr/bin/env python3
"""Compile digest-pinned operator-benefit candidates."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.dont_write_bytecode = True
SCRIPTS = Path(__file__).resolve().parent
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

from operator_benefits.candidates import (CandidateError, CandidateInputs, PriorityV3CandidateInputs,
                                          compile_candidates, compile_priority_v3_candidates,
                                          verify_priority_v3_candidate_output)
from operator_benefits.custody import CustodyError, CustodyPins, V3AuthorityInputs, V3ShardInputs


class SanitizedParser(argparse.ArgumentParser):
    def error(self, message):
        del message
        self.exit(2, "candidate:arguments\n")


def parser() -> argparse.ArgumentParser:
    value = SanitizedParser()
    value.add_argument("--retained-root", required=True)
    value.add_argument("--retained-manifest", required=True)
    value.add_argument("--retained-batch-id", required=True)
    value.add_argument("--public-leads", required=True)
    value.add_argument("--company-index", required=True)
    value.add_argument("--source-registry", required=True)
    value.add_argument("--retained-manifest-sha256", required=True)
    value.add_argument("--public-leads-sha256", required=True)
    value.add_argument("--company-index-sha256", required=True)
    value.add_argument("--source-registry-sha256", required=True)
    value.add_argument("--output-parent")
    value.add_argument("--output-leaf")
    value.add_argument("--priority-v3-selection-root")
    value.add_argument("--priority-v3-selection-sha256")
    value.add_argument("--priority-v3-registry")
    value.add_argument("--priority-v3-registry-sha256")
    value.add_argument("--priority-v3-paraphrases")
    value.add_argument("--priority-v3-paraphrases-sha256")
    value.add_argument("--priority-v3-shard", nargs=4, action="append", metavar=("ID", "PACKAGE", "PACKAGE_SHA256", "LEDGER_SHA256"))
    value.add_argument("--dry-run", action="store_true")
    value.add_argument("--verify-dir")
    return value


def main(argv=None) -> int:
    arguments = parser().parse_args(argv)
    if not arguments.dry_run and arguments.verify_dir is None and (arguments.output_parent is None or arguments.output_leaf is None):
        print("candidate:output-required", file=sys.stderr)
        return 2
    try:
        pins = CustodyPins(
            arguments.retained_manifest_sha256,
            arguments.public_leads_sha256,
            arguments.company_index_sha256,
            arguments.source_registry_sha256,
        )
        v3_options = (arguments.priority_v3_selection_root, arguments.priority_v3_selection_sha256,
                      arguments.priority_v3_registry, arguments.priority_v3_registry_sha256,
                      arguments.priority_v3_paraphrases, arguments.priority_v3_paraphrases_sha256,
                      arguments.priority_v3_shard)
        if any(value is not None for value in v3_options):
            if any(value is None for value in v3_options):
                raise CandidateError("v3-input")
            base = CandidateInputs(arguments.retained_root, arguments.retained_manifest,
                                   arguments.retained_batch_id, arguments.public_leads,
                                   arguments.company_index, arguments.source_registry, pins)
            authority = V3AuthorityInputs(arguments.priority_v3_selection_root,
                arguments.priority_v3_selection_sha256, arguments.priority_v3_registry,
                arguments.priority_v3_registry_sha256,
                tuple(V3ShardInputs(*shard) for shard in arguments.priority_v3_shard))
            priority_inputs = PriorityV3CandidateInputs(base, authority, arguments.priority_v3_paraphrases,
                                          arguments.priority_v3_paraphrases_sha256)
            if arguments.verify_dir is not None:
                verified=verify_priority_v3_candidate_output(arguments.verify_dir,priority_inputs)
                import json
                print(json.dumps({"counts":verified["counts"]},sort_keys=True,separators=(",",":")))
                return 0
            result = compile_priority_v3_candidates(
                priority_inputs,
                output_parent=arguments.output_parent, output_leaf=arguments.output_leaf,
                dry_run=arguments.dry_run)
            import json
            print(json.dumps({"counts": result.counts}, sort_keys=True, separators=(",", ":")))
            return 0
        compile_candidates(
            retained_root=arguments.retained_root,
            retained_manifest_path=arguments.retained_manifest,
            retained_batch_id=arguments.retained_batch_id,
            public_leads_path=arguments.public_leads,
            company_index_path=arguments.company_index,
            source_registry_path=arguments.source_registry,
            pins=pins,
            output_parent=arguments.output_parent,
            output_leaf=arguments.output_leaf,
            dry_run=arguments.dry_run,
        )
    except (CandidateError, CustodyError) as error:
        reason = getattr(error, "reason", "invalid-input")
        print(f"candidate:{reason}", file=sys.stderr)
        return 1
    except (OSError, TypeError, ValueError):
        print("candidate:invalid-input", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
