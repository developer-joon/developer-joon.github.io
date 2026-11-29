#!/usr/bin/env python3
"""Verify a v3 release by replaying the production Task 14 loaders."""
from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import os
import re
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
if str(REPO) not in sys.path:
    sys.path.insert(0, str(REPO))
SHA256 = re.compile(r"^[0-9a-f]{64}$")
HEAD = re.compile(r"^[0-9a-f]{40}$")
DESCRIPTOR_KEYS = {"schema", "workspace_root", "handoff_root", "inputs_sha256", "head", "rpc", "dom"}
LEAF_KEYS = {"path", "sha256"}


def rejected() -> None:
    raise ValueError("rejected")


def require(value) -> None:
    if not value:
        rejected()


def canonical(value) -> bytes:
    return (json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True) + "\n").encode()


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def load_task14():
    path = REPO / "scripts/task14-priority-authority-workflow.py"
    spec = importlib.util.spec_from_file_location("task14_priority_authority_workflow", path)
    require(spec is not None and spec.loader is not None)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def validate_descriptor(value, task14, descriptor_path: Path, descriptor_sha256: str, expected_head: str):
    require(type(value) is dict and set(value) == DESCRIPTOR_KEYS)
    require(value["schema"] == "operator-benefit-v3-release-execution/v1")
    require(type(value["head"]) is str and HEAD.fullmatch(value["head"]) and value["head"] == expected_head)
    require(type(value["inputs_sha256"]) is str and SHA256.fullmatch(value["inputs_sha256"]))
    workspace = task14.private_dir(value["workspace_root"])
    handoff = task14.private_dir(value["handoff_root"])
    require(not task14.inside(workspace, handoff) and not task14.inside(handoff, workspace))
    require(descriptor_path == handoff / "release/descriptor.json")
    for name in ("rpc", "dom"):
        leaf = value[name]
        require(type(leaf) is dict and set(leaf) == LEAF_KEYS)
        require(type(leaf["path"]) is str and Path(leaf["path"]).is_absolute())
        require(type(leaf["sha256"]) is str and SHA256.fullmatch(leaf["sha256"]))
    require(SHA256.fullmatch(descriptor_sha256))
    return workspace, handoff


def verify(descriptor_path: Path, descriptor_sha256: str, expected_head: str) -> dict:
    task14 = load_task14()
    raw = task14.private_file(descriptor_path, 1024 * 1024)
    require(digest(raw) == descriptor_sha256)
    descriptor = json.loads(raw)
    require(canonical(descriptor) == raw)
    workspace, handoff = validate_descriptor(descriptor, task14, descriptor_path, descriptor_sha256, expected_head)

    inputs_pin = task14.private_file(handoff / "pins/inputs.sha256", 128).decode().strip()
    require(inputs_pin == descriptor["inputs_sha256"])
    inputs = task14.load_descriptor(handoff)

    from scripts.operator_benefits import evidence_v3_aggregate
    from scripts.operator_benefits.candidates import verify_priority_v3_candidate_output

    package_pins = [(row["shard_id"], row["package_sha256"]) for row in inputs["authority_shards"]]
    summary = evidence_v3_aggregate.verify(
        inputs["priority_selection"]["sha256"],
        package_pins,
        workspace / "aggregate",
        inputs["priority_registry"]["sha256"],
    )
    require(summary["priority_selected_count"] == 235 and summary["priority_adjudicated_count"] == 235)
    require(summary["accepted_count"] + summary["rejected_count"] + summary["rework_count"] == 235)

    candidate_inputs = task14.v3_candidate_inputs(inputs, handoff)
    candidate = verify_priority_v3_candidate_output(workspace / "candidate", candidate_inputs)
    environment = {"PRIORITY_V3_WORKSPACE": str(workspace), "OPERATOR_PRIORITY_HANDOFF_ROOT": str(handoff)}
    task14.verify_candidate_review_import(inputs, workspace, handoff, environment)

    local = [
        task14.validate_local_result(stage, task14.private_file(workspace / stage / "result.json"))
        for stage in ("local-dry-run", "local-apply", "reconcile")
    ]
    task14.validate_local_chain(local)
    revisions = local[0]["db_revisions"]
    revision_sha256 = digest(canonical(revisions))
    candidate_count = candidate["counts"]["candidates"]
    require(local[0]["publication_count"] == len(revisions))

    return {
        "schema": "operator-benefit-v3-release-verification/v1",
        "head": expected_head,
        "selected_count": summary["priority_selected_count"],
        "adjudicated_count": summary["priority_adjudicated_count"],
        "candidate_count": candidate_count,
        "revision_count": len(revisions),
        "revision_sha256": revision_sha256,
    }


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(allow_abbrev=False)
    parser.add_argument("--descriptor-path", required=True)
    parser.add_argument("--descriptor-sha256", required=True)
    parser.add_argument("--head", required=True)
    args = parser.parse_args(argv)
    try:
        descriptor = Path(args.descriptor_path)
        require(descriptor.is_absolute() and str(descriptor) == os.path.realpath(descriptor))
        require(HEAD.fullmatch(args.head or ""))
        result = verify(descriptor, args.descriptor_sha256, args.head)
    except (Exception, KeyboardInterrupt):
        print("operator-benefit-v3-release:rejected", file=sys.stderr)
        return 1
    sys.stdout.buffer.write(canonical(result))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
