#!/usr/bin/env python3
"""Resolve one checkout's exact running Supabase database container."""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tomllib
from urllib.parse import urlsplit


_ERROR = "Task 5 compatibility: local stack identity mismatch"
_PROJECT_ID = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,62})\Z")
_CONTAINER_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,127}\Z")
_CONTAINER_ID = re.compile(r"[0-9a-f]{64}\Z")


class IdentityError(ValueError):
    pass


def _command(arguments: list[str]) -> str:
    try:
        result = subprocess.run(
            arguments,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            encoding="utf-8",
            errors="strict",
            timeout=30,
            check=False,
        )
    except (OSError, subprocess.SubprocessError, UnicodeError) as error:
        raise IdentityError from error
    if result.returncode != 0 or len(result.stdout) > 1024 * 1024:
        raise IdentityError
    return result.stdout


def _configuration(repo: Path) -> tuple[str, int]:
    try:
        with (repo / "supabase" / "config.toml").open("rb") as handle:
            config = tomllib.load(handle)
        project_id = config["project_id"]
        db_port = config["db"]["port"]
    except (OSError, KeyError, TypeError, tomllib.TOMLDecodeError) as error:
        raise IdentityError from error
    if not isinstance(project_id, str) or not _PROJECT_ID.fullmatch(project_id):
        raise IdentityError
    if isinstance(db_port, bool) or not isinstance(db_port, int) or not (1 <= db_port <= 65535):
        raise IdentityError
    return project_id, db_port


def _status_matches(raw: str, db_port: int) -> bool:
    try:
        status = json.loads(raw)
        db_url = status["DB_URL"]
        parsed = urlsplit(db_url)
        port = parsed.port
    except (ValueError, TypeError, KeyError):
        return False
    return (
        isinstance(status, dict)
        and isinstance(db_url, str)
        and parsed.scheme in {"postgres", "postgresql"}
        and parsed.hostname in {"127.0.0.1", "localhost"}
        and port == db_port
        and parsed.path == "/postgres"
    )


def resolve(repo_value: str, cli: str, docker: str) -> str:
    try:
        repo = Path(repo_value).resolve(strict=True)
    except (OSError, RuntimeError) as error:
        raise IdentityError from error
    if not repo.is_dir():
        raise IdentityError
    project_id, db_port = _configuration(repo)
    expected = f"supabase_db_{project_id}"
    if not _CONTAINER_NAME.fullmatch(expected):
        raise IdentityError

    status = _command([cli, "status", "--workdir", str(repo), "-o", "json"])
    if not _status_matches(status, db_port):
        raise IdentityError

    running = _command([docker, "ps", "--filter", "status=running", "--format", "{{.Names}}"])
    names = running.splitlines()
    if names.count(expected) != 1:
        raise IdentityError

    try:
        inspected = json.loads(_command([docker, "inspect", expected]))
        if not isinstance(inspected, list) or len(inspected) != 1:
            raise IdentityError
        container = inspected[0]
        container_id = container["Id"]
        labels = container["Config"]["Labels"]
        running_state = container["State"]["Running"]
        name = container["Name"]
    except (KeyError, TypeError, ValueError, json.JSONDecodeError) as error:
        raise IdentityError from error
    if (
        not isinstance(container_id, str)
        or not _CONTAINER_ID.fullmatch(container_id)
        or name != f"/{expected}"
        or running_state is not True
        or not isinstance(labels, dict)
        or labels.get("com.supabase.cli.project") != project_id
        or labels.get("com.docker.compose.project") != project_id
        or labels.get("com.supabase.cli.workdir") != str(repo)
    ):
        raise IdentityError
    return container_id


def main() -> int:
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument("--repo", required=True)
    parser.add_argument("--cli", required=True)
    parser.add_argument("--docker", required=True)
    try:
        arguments = parser.parse_args()
        print(resolve(arguments.repo, arguments.cli, arguments.docker))
    except (IdentityError, SystemExit):
        print(_ERROR, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
