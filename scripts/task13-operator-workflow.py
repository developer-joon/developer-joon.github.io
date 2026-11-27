#!/usr/bin/python3
"""Fail-closed Task 13 namespace, resume, evidence, and apply controller."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import stat
import subprocess
import sys
from pathlib import Path

SCHEMA = "task13-operator-workflow/v1"
STAGES = ("candidate", "review", "import")
ENV_KEYS = {"HOME", "TMPDIR", "LANG", "LC_ALL"}
NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}\Z")
HEX40 = re.compile(r"[0-9a-f]{40}\Z")
KEY = re.compile(r"[a-z][a-z0-9_-]{0,31}\Z")
FIXED_GIT = "/usr/bin/git"


class Rejected(Exception):
    pass


class ChildFailed(Exception):
    def __init__(self, status: int, category: str):
        self.status = status
        self.category = category


def reject() -> None:
    raise Rejected


def clean_environment() -> None:
    if set(os.environ) != ENV_KEYS:
        reject()
    for key in ENV_KEYS:
        value = os.environ.get(key, "")
        if not value or any(ord(char) < 32 or ord(char) == 127 for char in value):
            reject()


def safe_name(value: str) -> str:
    if not NAME.fullmatch(value):
        reject()
    return value


def canonical(path: str, *, kind: str | None = None, private: bool = False) -> Path:
    if not path or not os.path.isabs(path) or os.path.normpath(path) != path:
        reject()
    if any(ord(char) < 32 or ord(char) == 127 for char in path):
        reject()
    resolved = Path(path).resolve(strict=True)
    if str(resolved) != path:
        reject()
    info = os.lstat(path)
    if stat.S_ISLNK(info.st_mode):
        reject()
    if kind == "dir" and not stat.S_ISDIR(info.st_mode):
        reject()
    if kind == "file" and not stat.S_ISREG(info.st_mode):
        reject()
    if private:
        if info.st_uid != os.getuid():
            reject()
        expected = 0o700 if stat.S_ISDIR(info.st_mode) else 0o600
        if stat.S_IMODE(info.st_mode) != expected:
            reject()
        if stat.S_ISREG(info.st_mode) and info.st_nlink != 1:
            reject()
    return resolved


def outside_repo(path: Path, repo: Path) -> None:
    try:
        common = Path(os.path.commonpath((path, repo)))
    except ValueError:
        return
    if common == path or common == repo:
        reject()


def sha_file(path: Path) -> str:
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    try:
        before = os.fstat(fd)
        if not stat.S_ISREG(before.st_mode):
            reject()
        digest = hashlib.sha256()
        while block := os.read(fd, 1024 * 1024):
            digest.update(block)
        after = os.fstat(fd)
        identity = lambda value: (value.st_dev, value.st_ino, value.st_size, value.st_mtime_ns, value.st_ctime_ns)
        if identity(before) != identity(after):
            reject()
        return digest.hexdigest()
    finally:
        os.close(fd)


def digest_artifact(path: Path) -> str:
    info = os.lstat(path)
    if stat.S_ISLNK(info.st_mode):
        reject()
    digest = hashlib.sha256()
    if stat.S_ISREG(info.st_mode):
        digest.update(b"file\0")
        digest.update(sha_file(path).encode("ascii"))
        return digest.hexdigest()
    if not stat.S_ISDIR(info.st_mode):
        reject()
    digest.update(b"directory\0")
    for current, directories, files in os.walk(path, topdown=True, followlinks=False):
        directories.sort(); files.sort()
        current_path = Path(current)
        for entry in directories + files:
            child = current_path / entry
            child_info = os.lstat(child)
            if stat.S_ISLNK(child_info.st_mode) or child_info.st_uid != os.getuid():
                reject()
            relative = child.relative_to(path).as_posix().encode("utf-8")
            if stat.S_ISDIR(child_info.st_mode):
                if stat.S_IMODE(child_info.st_mode) != 0o700:
                    reject()
                digest.update(b"d\0" + relative + b"\0")
            elif stat.S_ISREG(child_info.st_mode):
                if stat.S_IMODE(child_info.st_mode) != 0o600 or child_info.st_nlink != 1:
                    reject()
                digest.update(b"f\0" + relative + b"\0" + sha_file(child).encode("ascii") + b"\0")
            else:
                reject()
    return digest.hexdigest()


def atomic_json(path: Path, value: dict) -> None:
    payload = (json.dumps(value, sort_keys=True, separators=(",", ":")) + "\n").encode("utf-8")
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    try:
        os.write(fd, payload)
        os.fsync(fd)
    finally:
        os.close(fd)
    parent = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        os.fsync(parent)
    finally:
        os.close(parent)


def exact_json(path: Path, keys: set[str]) -> dict:
    canonical(str(path), kind="file", private=True)
    raw = path.read_bytes()
    if len(raw) > 65536:
        reject()
    value = json.loads(raw)
    if not isinstance(value, dict) or set(value) != keys:
        reject()
    canonical_bytes = (json.dumps(value, sort_keys=True, separators=(",", ":")) + "\n").encode()
    if raw != canonical_bytes:
        reject()
    return value


def parse_pairs(values: list[str], kind: str, repo: Path) -> dict[str, dict | str]:
    result: dict[str, dict | str] = {}
    for value in values:
        if "=" not in value:
            reject()
        name, raw_path = value.split("=", 1)
        if not KEY.fullmatch(name) or name in result:
            reject()
        path = canonical(raw_path, kind="file" if kind == "authority" else None, private=kind == "authority")
        if kind == "authority":
            outside_repo(path, repo)
            result[name] = {"path": str(path), "sha256": sha_file(path)}
        else:
            if not os.access(path, os.X_OK):
                reject()
            result[name] = str(path)
    return result


def git(repo: Path, *args: str) -> str:
    result = subprocess.run([FIXED_GIT, *args], cwd=repo, env={"HOME": os.environ["HOME"], "LANG": "C", "LC_ALL": "C", "GIT_CONFIG_NOSYSTEM": "1"}, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, timeout=30, check=False)
    if result.returncode != 0:
        reject()
    return result.stdout


def expected_metadata(args: argparse.Namespace) -> tuple[Path, Path, dict]:
    if not HEX40.fullmatch(args.reviewed_head):
        reject()
    repo = canonical(args.repo_root, kind="dir")
    custody = canonical(args.custody_root, kind="dir", private=True)
    outside_repo(custody, repo)
    if Path.cwd().resolve() != repo:
        reject()
    if git(repo, "rev-parse", "HEAD").strip() != args.reviewed_head or git(repo, "status", "--porcelain=v1") != "":
        reject()
    head_evidence = canonical(args.head_evidence, kind="file", private=True)
    outside_repo(head_evidence, repo)
    authorities = parse_pairs(args.authority, "authority", repo)
    tools = parse_pairs(args.tool, "tool", repo)
    safe_name(args.run_id); safe_name(args.verification_id)
    metadata = {
        "authorities": authorities,
        "custody_root": str(custody),
        "head_evidence": {"path": str(head_evidence), "sha256": sha_file(head_evidence)},
        "repo_root": str(repo),
        "reviewed_head": args.reviewed_head,
        "run_id": args.run_id,
        "schema": SCHEMA,
        "tools": tools,
        "uid": os.getuid(),
    }
    return repo, custody, metadata


def run_root(custody: Path, run_id: str) -> Path:
    return custody / "runs" / run_id


def load_run(args: argparse.Namespace) -> tuple[Path, dict]:
    _, custody, expected = expected_metadata(args)
    root = canonical(str(run_root(custody, args.run_id)), kind="dir", private=True)
    metadata = exact_json(root / "run-metadata.json", set(expected))
    if metadata != expected:
        reject()
    for child in ("candidates", "reviews", "imports", "decisions", "tmp", "home", "npm-cache", "evidence", "ledger"):
        canonical(str(root / child), kind="dir", private=True)
    return root, metadata


def child_environment(root: Path, metadata: dict) -> dict[str, str]:
    tool_dirs = sorted({str(Path(value).parent) for value in metadata["tools"].values()})
    return {"HOME": str(root / "home"), "TMPDIR": str(root / "tmp"), "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8", "PATH": ":".join(tool_dirs + ["/usr/bin", "/usr/sbin", "/bin"]), "GIT_CONFIG_NOSYSTEM": "1"}


def load_command(path_string: str) -> tuple[Path, list[str], str]:
    path = canonical(path_string, kind="file", private=True)
    value = exact_json(path, {"argv"})
    argv = value["argv"]
    if not isinstance(argv, list) or not argv or any(not isinstance(item, str) or not item or any(ord(c) < 32 for c in item) for item in argv):
        reject()
    executable = canonical(argv[0])
    if not os.access(executable, os.X_OK):
        reject()
    return path, argv, sha_file(path)


def capture_child(root: Path, metadata: dict, argv: list[str], destination: Path) -> int:
    if destination.parent.exists():
        canonical(str(destination.parent), kind="dir", private=True)
    fd = os.open(destination, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    try:
        result = subprocess.run(argv, cwd=metadata["repo_root"], env=child_environment(root, metadata), stdin=subprocess.DEVNULL, stdout=fd, stderr=fd, timeout=1800, check=False)
        os.fsync(fd)
        return result.returncode
    finally:
        os.close(fd)


def stage_path(root: Path, stage: str) -> Path:
    return root / "ledger" / f"{stage}.json"


def verify_stages(root: Path, metadata: dict, verification_id: str) -> str:
    artifact_paths = {"candidate": root / "candidates" / "candidate", "review": root / "reviews" / "receipt", "import": root / "imports" / "bundle"}
    missing_seen = False
    next_stage = "local-dry-run"
    for index, stage in enumerate(STAGES):
        ledger_path = stage_path(root, stage)
        artifact = artifact_paths[stage]
        ledger_exists = os.path.lexists(ledger_path)
        artifact_exists = os.path.lexists(artifact)
        if not ledger_exists:
            if artifact_exists:
                reject()
            missing_seen = True
            next_stage = stage
            break
        if missing_seen or not artifact_exists:
            reject()
        ledger = exact_json(ledger_path, {"artifact", "artifact_sha256", "metadata_sha256", "schema", "stage", "upstream", "verifier_command", "verifier_command_sha256"})
        expected_upstream = list(STAGES[:index])
        if ledger["schema"] != SCHEMA or ledger["stage"] != stage or ledger["artifact"] != str(artifact) or ledger["upstream"] != expected_upstream:
            reject()
        if ledger["metadata_sha256"] != sha_file(root / "run-metadata.json") or ledger["artifact_sha256"] != digest_artifact(artifact):
            reject()
        command, argv, command_digest = load_command(ledger["verifier_command"])
        if str(command) != ledger["verifier_command"] or command_digest != ledger["verifier_command_sha256"]:
            reject()
        evidence_dir = root / "evidence" / "resume-verifications"
        if not evidence_dir.exists():
            os.mkdir(evidence_dir, 0o700)
        else:
            canonical(str(evidence_dir), kind="dir", private=True)
        evidence = evidence_dir / f"{verification_id}-{stage}.log"
        if capture_child(root, metadata, argv, evidence) != 0:
            reject()
    return next_stage


def command_namespace(args: argparse.Namespace) -> None:
    _, custody, metadata = expected_metadata(args)
    root = run_root(custody, args.run_id)
    runs = custody / "runs"
    if args.mode == "new":
        if not runs.exists():
            os.mkdir(runs, 0o700)
        else:
            canonical(str(runs), kind="dir", private=True)
        os.mkdir(root, 0o700)
        for child in ("candidates", "reviews", "imports", "decisions", "tmp", "home", "npm-cache", "evidence", "ledger"):
            os.mkdir(root / child, 0o700)
        atomic_json(root / "run-metadata.json", metadata)
        print("stage:candidate")
        return
    root, loaded = load_run(args)
    try:
        stage = verify_stages(root, loaded, args.verification_id)
    except BaseException as error:
        if isinstance(error, (KeyboardInterrupt, SystemExit)):
            raise
        raise Rejected from None
    print(f"stage:{stage}")


def command_record_stage(args: argparse.Namespace) -> None:
    root, metadata = load_run(args)
    stage = args.stage
    artifact_paths = {"candidate": root / "candidates" / "candidate", "review": root / "reviews" / "receipt", "import": root / "imports" / "bundle"}
    artifact = canonical(args.artifact, private=True)
    if artifact != artifact_paths[stage]:
        reject()
    index = STAGES.index(stage)
    for prior in STAGES[:index]:
        if not stage_path(root, prior).exists():
            reject()
    command, argv, command_digest = load_command(args.verifier_command)
    evidence = root / "evidence" / f"{args.verification_id}-{stage}-record.log"
    if capture_child(root, metadata, argv, evidence) != 0:
        reject()
    ledger = {
        "artifact": str(artifact),
        "artifact_sha256": digest_artifact(artifact),
        "metadata_sha256": sha_file(root / "run-metadata.json"),
        "schema": SCHEMA,
        "stage": stage,
        "upstream": list(STAGES[:index]),
        "verifier_command": str(command),
        "verifier_command_sha256": command_digest,
    }
    atomic_json(stage_path(root, stage), ledger)
    print(f"stage-recorded:{stage}")


def state_digest(root: Path) -> str:
    digest = hashlib.sha256()
    for path in [root / "run-metadata.json", *(stage_path(root, stage) for stage in STAGES if stage_path(root, stage).exists())]:
        digest.update(path.name.encode() + b"\0" + sha_file(path).encode() + b"\0")
    return digest.hexdigest()


def verify_complete_stages(root: Path, metadata: dict, verification_id: str) -> None:
    if verify_stages(root, metadata, verification_id) != "local-dry-run":
        reject()


def command_seal_dry_run(args: argparse.Namespace) -> None:
    root, metadata = load_run(args)
    verify_complete_stages(root, metadata, args.verification_id)
    evidence = canonical(args.evidence, kind="file", private=True)
    if evidence != root / "evidence" / "local-dry-run.log" or args.status != "verified-rollback":
        reject()
    seal = {"evidence_sha256": sha_file(evidence), "run_state_sha256": state_digest(root), "schema": SCHEMA, "status": args.status}
    atomic_json(root / "dry-run-seal.json", seal)
    print("dry-run:sealed-stop")


def command_run_apply(args: argparse.Namespace) -> None:
    root, metadata = load_run(args)
    verify_complete_stages(root, metadata, args.verification_id)
    seal = exact_json(root / "dry-run-seal.json", {"evidence_sha256", "run_state_sha256", "schema", "status"})
    if seal["schema"] != SCHEMA or seal["status"] != "verified-rollback" or seal["run_state_sha256"] != state_digest(root):
        reject()
    dry_evidence = canonical(str(root / "evidence" / "local-dry-run.log"), kind="file", private=True)
    if sha_file(dry_evidence) != seal["evidence_sha256"]:
        reject()
    approval = canonical(args.confirmation_file, kind="file", private=True)
    expected = f"APPLY {args.run_id} {seal['evidence_sha256']}\n".encode()
    if approval.read_bytes() != expected:
        reject()
    command, argv, _ = load_command(args.command)
    evidence = Path(args.evidence)
    if evidence != root / "evidence" / "local-apply.log" or command == approval:
        reject()
    consumed = root / "evidence" / f"{args.verification_id}-apply-approval.consumed"
    os.rename(approval, consumed)
    parent = os.open(consumed.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        os.fsync(parent)
    finally:
        os.close(parent)
    status = capture_child(root, metadata, argv, evidence)
    if status:
        raise ChildFailed(status, "apply")
    print("apply:verified")


def command_run_captured(args: argparse.Namespace) -> None:
    root, metadata = load_run(args)
    _, argv, _ = load_command(args.command)
    safe_name(args.category)
    evidence = Path(args.evidence)
    if evidence.parent != root / "evidence" or evidence.name.startswith("."):
        reject()
    status = capture_child(root, metadata, argv, evidence)
    if status:
        raise ChildFailed(status, args.category)
    print(f"{args.category}:verified")


def parser() -> argparse.ArgumentParser:
    result = argparse.ArgumentParser(add_help=False, exit_on_error=False)
    sub = result.add_subparsers(dest="command", required=True)

    def common(target: argparse.ArgumentParser) -> None:
        target.add_argument("--repo-root", required=True)
        target.add_argument("--custody-root", required=True)
        target.add_argument("--run-id", required=True)
        target.add_argument("--reviewed-head", required=True)
        target.add_argument("--head-evidence", required=True)
        target.add_argument("--authority", action="append", default=[], required=True)
        target.add_argument("--tool", action="append", default=[], required=True)
        target.add_argument("--verification-id", required=True)

    namespace = sub.add_parser("namespace", add_help=False, exit_on_error=False); common(namespace)
    namespace.add_argument("--mode", choices=("new", "resume"), required=True)
    namespace.set_defaults(handler=command_namespace)
    record = sub.add_parser("record-stage", add_help=False, exit_on_error=False); common(record)
    record.add_argument("--stage", choices=STAGES, required=True); record.add_argument("--artifact", required=True); record.add_argument("--verifier-command", required=True)
    record.set_defaults(handler=command_record_stage)
    seal = sub.add_parser("seal-dry-run", add_help=False, exit_on_error=False); common(seal)
    seal.add_argument("--evidence", required=True); seal.add_argument("--status", required=True); seal.set_defaults(handler=command_seal_dry_run)
    apply = sub.add_parser("run-apply", add_help=False, exit_on_error=False); common(apply)
    apply.add_argument("--command", required=True); apply.add_argument("--confirmation-file", required=True); apply.add_argument("--evidence", required=True); apply.set_defaults(handler=command_run_apply)
    captured = sub.add_parser("run-captured", add_help=False, exit_on_error=False); common(captured)
    captured.add_argument("--command", required=True); captured.add_argument("--evidence", required=True); captured.add_argument("--category", required=True); captured.set_defaults(handler=command_run_captured)
    return result


def main() -> None:
    command = sys.argv[1] if len(sys.argv) > 1 else "workflow"
    category = {"namespace": "run-namespace", "record-stage": "stage-record", "seal-dry-run": "dry-run", "run-apply": "apply", "run-captured": "captured-command"}.get(command, "workflow")
    try:
        clean_environment()
        args = parser().parse_args()
        args.handler(args)
    except ChildFailed as error:
        print(f"{error.category}:rejected", file=sys.stderr)
        raise SystemExit(error.status) from None
    except SystemExit as error:
        if isinstance(error.code, int) and error.code not in (0, 1, 2):
            raise
        if error.code == 1 and command == "run-apply":
            raise
        print(f"{category}:rejected", file=sys.stderr)
        raise SystemExit(1) from None
    except BaseException:
        if set(os.environ) != ENV_KEYS:
            category = "environment"
        elif command == "namespace" and "--mode" in sys.argv and "resume" in sys.argv:
            category = "resume"
        print(f"{category}:rejected", file=sys.stderr)
        raise SystemExit(1) from None


if __name__ == "__main__":
    main()
