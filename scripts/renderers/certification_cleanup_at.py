#!/usr/bin/env python3
"""Linux-only descriptor-relative cleanup for the certification finalizer.

The caller passes its retained output-parent descriptor as fd 3.  Every lookup,
read, unlink, and rmdir is relative to that descriptor (or a descendant opened
with O_NOFOLLOW); the original output-parent pathname is never consulted.
"""

import hashlib
import json
import os
import re
import signal
import stat
import sys

MAX_ENTRIES = 20_000
MAX_FILE = 32 * 1024 * 1024
MAX_TOTAL = 256 * 1024 * 1024
MAX_DEPTH = 64
MAX_REQUEST = 128 * 1024 * 1024
MAX_SAFE_INTEGER = (1 << 53) - 1
MAX_UID = (1 << 32) - 1
PARENT_FD = 3


def reject():
    raise ValueError("invalid cleanup request")


def exact_keys(value, keys):
    if type(value) is not dict or set(value) != set(keys):
        reject()


def exact_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            reject()
        result[key] = value
    return result


def integer(value, maximum):
    if type(value) is not int or value < 0 or value > maximum:
        reject()
    return value


def string(value):
    if type(value) is not str:
        reject()
    return value


def child_name(value):
    if type(value) is not str or not value or value in (".", "..") or "/" in value or "\\" in value or "\0" in value or len(value.encode("utf-8")) > 255:
        reject()
    return value


def relative(value):
    if type(value) is not str:
        reject()
    if value == "":
        return ""
    if len(value.encode("utf-8")) > 4096:
        reject()
    parts = value.split("/")
    if len(parts) > MAX_DEPTH:
        reject()
    for part in parts:
        child_name(part)
    return value


def identity(value):
    if type(value) is not list or len(value) != 2:
        reject()
    return tuple(integer(item, MAX_SAFE_INTEGER) for item in value)


def same_identity(observed, expected):
    return (observed.st_dev, observed.st_ino) == expected


def open_directory(name, parent_fd):
    return os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=parent_fd)


def open_descendant(root_fd, directory):
    current = os.dup(root_fd)
    try:
        for component in directory.split("/") if directory else ():
            next_fd = open_directory(component, current)
            os.close(current)
            current = next_fd
        return current
    except Exception:
        os.close(current)
        raise


def read_hash(name, parent_fd, expected):
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=parent_fd)
    try:
        before = os.fstat(fd)
        if not stat.S_ISREG(before.st_mode) or not same_identity(before, expected["id"]) or before.st_size != expected["size"] or (before.st_mode & 0o7777) != expected["mode"]:
            return False
        digest = hashlib.sha256()
        total = 0
        while True:
            block = os.read(fd, 1024 * 1024)
            if not block:
                break
            total += len(block)
            if total > MAX_FILE:
                return False
            digest.update(block)
        after = os.fstat(fd)
        return same_identity(after, expected["id"]) and after.st_size == expected["size"] and total == expected["size"] and digest.hexdigest() == expected["sha256"]
    finally:
        os.close(fd)


def parse_inventory(raw):
    if type(raw) is not list or not raw or len(raw) > MAX_ENTRIES + 1:
        reject()
    result = {}
    total = 0
    for item in raw:
        if type(item) is not dict or set(item) not in ({"path", "kind", "id", "mode"}, {"path", "kind", "id", "mode", "size", "sha256"}):
            reject()
        name = relative(item["path"])
        kind = string(item["kind"])
        if name in result or kind not in ("directory", "file"):
            reject()
        mode = integer(item["mode"], 0o7777)
        parsed = {"kind": kind, "id": identity(item["id"]), "mode": mode}
        if kind == "file":
            if set(item) != {"path", "kind", "id", "mode", "size", "sha256"}:
                reject()
            size = integer(item["size"], MAX_FILE)
            digest = string(item["sha256"])
            if size == 0 or re.fullmatch(r"[0-9a-f]{64}", digest) is None:
                reject()
            parsed.update(size=size, sha256=digest)
            total += size
            if total > MAX_TOTAL:
                reject()
        elif set(item) != {"path", "kind", "id", "mode"}:
            reject()
        result[name] = parsed
    if "" not in result or result[""]["kind"] != "directory":
        reject()
    return result


def parse_parent(value):
    exact_keys(value, {"dev", "ino", "uid"})
    return {
        "dev": integer(value["dev"], MAX_SAFE_INTEGER),
        "ino": integer(value["ino"], MAX_SAFE_INTEGER),
        "uid": integer(value["uid"], MAX_UID),
    }


def parse_stage(operation):
    exact_keys(operation, {"container", "containerId", "root", "inventory"})
    container = child_name(operation["container"])
    if re.fullmatch(r"\.certification-final-[0-9a-f]{32}", container) is None:
        reject()
    return {
        "container": container,
        "containerId": identity(operation["containerId"]),
        "root": child_name(operation["root"]),
        "inventory": parse_inventory(operation["inventory"]),
    }


def parse_artifact(operation):
    exact_keys(operation, {"name", "inventory"})
    return {"name": child_name(operation["name"]), "inventory": parse_inventory(operation["inventory"])}


def parse_file(operation):
    exact_keys(operation, {"name", "id", "mode", "size", "sha256"})
    name = child_name(operation["name"])
    if re.fullmatch(r"\.certification-descriptor-[0-9a-f]{32}", name) is None:
        reject()
    size = integer(operation["size"], MAX_FILE)
    digest = string(operation["sha256"])
    if size == 0 or re.fullmatch(r"[0-9a-f]{64}", digest) is None:
        reject()
    return {"name": name, "id": identity(operation["id"]), "mode": integer(operation["mode"], 0o7777), "size": size, "sha256": digest}


def parse_container(operation):
    exact_keys(operation, {"name", "id"})
    name = child_name(operation["name"])
    if re.fullmatch(r"\.certification-final-[0-9a-f]{32}", name) is None:
        reject()
    return {"name": name, "id": identity(operation["id"])}


def optional_operation(value, parser):
    if value is None:
        return None
    if type(value) is not dict:
        reject()
    return parser(value)


def parse_request(request):
    exact_keys(request, {"parent", "stage", "artifact", "descriptor", "container"})
    return {
        "parent": parse_parent(request["parent"]),
        "stage": optional_operation(request["stage"], parse_stage),
        "artifact": optional_operation(request["artifact"], parse_artifact),
        "descriptor": optional_operation(request["descriptor"], parse_file),
        "container": optional_operation(request["container"], parse_container),
    }


def stat_matches(observed, expected):
    wanted = stat.S_ISDIR if expected["kind"] == "directory" else stat.S_ISREG
    return wanted(observed.st_mode) and not stat.S_ISLNK(observed.st_mode) and same_identity(observed, expected["id"]) and (observed.st_mode & 0o7777) == expected["mode"]


def verify_inventory(root_fd, inventory):
    root_stat = os.fstat(root_fd)
    if not stat_matches(root_stat, inventory[""]):
        return False
    actual = {""}
    pending = [""]
    entries = 0
    while pending:
        directory = pending.pop()
        fd = open_descendant(root_fd, directory)
        try:
            names = os.listdir(fd)
            for name in names:
                child_name(name)
                entries += 1
                if entries > MAX_ENTRIES:
                    return False
                child = f"{directory}/{name}" if directory else name
                if child not in inventory:
                    return False
                observed = os.stat(name, dir_fd=fd, follow_symlinks=False)
                expected = inventory[child]
                if not stat_matches(observed, expected):
                    return False
                actual.add(child)
                if expected["kind"] == "directory":
                    pending.append(child)
                elif not read_hash(name, fd, expected):
                    return False
        finally:
            os.close(fd)
    return actual == set(inventory)


def verify_inventory_name(parent_fd, root_name, inventory):
    root_fd = open_directory(root_name, parent_fd)
    try:
        if not verify_inventory(root_fd, inventory):
            return False
        named = os.stat(root_name, dir_fd=parent_fd, follow_symlinks=False)
        return stat_matches(named, inventory[""]) and same_identity(os.fstat(root_fd), inventory[""]["id"])
    finally:
        os.close(root_fd)


def verify_stage(operation):
    container = operation["container"]
    root = operation["root"]
    container_id = operation["containerId"]
    container_fd = open_directory(container, PARENT_FD)
    try:
        observed = os.fstat(container_fd)
        if not stat.S_ISDIR(observed.st_mode) or not same_identity(observed, container_id) or (observed.st_mode & 0o7777) != 0o700 or os.listdir(container_fd) != [root]:
            return False
        if not verify_inventory_name(container_fd, root, operation["inventory"]):
            return False
        named = os.stat(container, dir_fd=PARENT_FD, follow_symlinks=False)
        return stat.S_ISDIR(named.st_mode) and same_identity(named, container_id) and (named.st_mode & 0o7777) == 0o700 and os.listdir(container_fd) == [root]
    finally:
        os.close(container_fd)


def verify_artifact(operation):
    return verify_inventory_name(PARENT_FD, operation["name"], operation["inventory"])


def verify_file(operation):
    expected = {"kind": "file", "id": operation["id"], "mode": operation["mode"], "size": operation["size"], "sha256": operation["sha256"]}
    observed = os.stat(operation["name"], dir_fd=PARENT_FD, follow_symlinks=False)
    return stat_matches(observed, expected) and read_hash(operation["name"], PARENT_FD, expected)


def verify_empty_container(operation):
    name = operation["name"]
    expected = operation["id"]
    fd = open_directory(name, PARENT_FD)
    try:
        observed = os.fstat(fd)
        if not stat.S_ISDIR(observed.st_mode) or not same_identity(observed, expected) or (observed.st_mode & 0o7777) != 0o700 or os.listdir(fd):
            return False
        named = os.stat(name, dir_fd=PARENT_FD, follow_symlinks=False)
        return stat.S_ISDIR(named.st_mode) and same_identity(named, expected) and (named.st_mode & 0o7777) == 0o700
    finally:
        os.close(fd)


def verify_parent(parent):
    observed = os.fstat(PARENT_FD)
    return stat.S_ISDIR(observed.st_mode) and [observed.st_dev, observed.st_ino, observed.st_uid] == [parent["dev"], parent["ino"], parent["uid"]]


def build_plan(request):
    plan = []
    for key, verifier, remover in (
        ("artifact", verify_artifact, delete_artifact),
        ("descriptor", verify_file, delete_file),
        ("stage", verify_stage, delete_stage),
        ("container", verify_empty_container, delete_empty_container),
    ):
        operation = request[key]
        if operation is not None:
            name = operation["container"] if key == "stage" else operation["name"]
            plan.append((key, name, operation, verifier, remover))
    if len({item[1] for item in plan}) != len(plan):
        reject()
    return plan


def verify_all(parent, plan):
    if not verify_parent(parent):
        return False
    for _, _, operation, verifier, _ in plan:
        if not verifier(operation):
            return False
    return verify_parent(parent)


def test_stop_after_initial_verify():
    # Deterministic test seam; the production finalizer passes a fixed environment.
    if os.environ.get("DATA_ATLAS_CERTIFICATION_CLEANUP_TEST_STOP_AFTER_VERIFY") == "1":
        os.kill(os.getpid(), signal.SIGSTOP)


def delete_inventory(parent_fd, root_name, inventory):
    root_fd = open_directory(root_name, parent_fd)
    try:
        files = sorted((name for name, item in inventory.items() if item["kind"] == "file"), key=lambda name: (-name.count("/"), name))
        directories = sorted((name for name, item in inventory.items() if item["kind"] == "directory" and name), key=lambda name: (-name.count("/"), name))
        for relative_name in files:
            parent = relative_name.rpartition("/")[0]
            name = relative_name.rpartition("/")[2]
            fd = open_descendant(root_fd, parent)
            try:
                observed = os.stat(name, dir_fd=fd, follow_symlinks=False)
                if not stat_matches(observed, inventory[relative_name]) or not read_hash(name, fd, inventory[relative_name]):
                    return False
                os.unlink(name, dir_fd=fd)
            finally:
                os.close(fd)
        for relative_name in directories:
            parent = relative_name.rpartition("/")[0]
            name = relative_name.rpartition("/")[2]
            fd = open_descendant(root_fd, parent)
            try:
                observed = os.stat(name, dir_fd=fd, follow_symlinks=False)
                if not stat_matches(observed, inventory[relative_name]):
                    return False
                child_fd = open_directory(name, fd)
                try:
                    if os.listdir(child_fd):
                        return False
                finally:
                    os.close(child_fd)
                os.rmdir(name, dir_fd=fd)
            finally:
                os.close(fd)
        root_observed = os.stat(root_name, dir_fd=parent_fd, follow_symlinks=False)
        if not stat_matches(root_observed, inventory[""]) or os.listdir(root_fd):
            return False
        os.rmdir(root_name, dir_fd=parent_fd)
        return True
    finally:
        os.close(root_fd)


def delete_stage(operation):
    container = operation["container"]
    root = operation["root"]
    container_id = operation["containerId"]
    inventory = operation["inventory"]
    container_fd = open_directory(container, PARENT_FD)
    try:
        observed = os.fstat(container_fd)
        if not stat.S_ISDIR(observed.st_mode) or not same_identity(observed, container_id) or (observed.st_mode & 0o7777) != 0o700 or os.listdir(container_fd) != [root]:
            return False
        if not delete_inventory(container_fd, root, inventory):
            return False
        if os.listdir(container_fd):
            return False
        named = os.stat(container, dir_fd=PARENT_FD, follow_symlinks=False)
        if not stat.S_ISDIR(named.st_mode) or not same_identity(named, container_id):
            return False
        os.rmdir(container, dir_fd=PARENT_FD)
        return True
    finally:
        os.close(container_fd)


def delete_artifact(operation):
    return delete_inventory(PARENT_FD, operation["name"], operation["inventory"])


def delete_file(operation):
    name = operation["name"]
    expected = {"kind": "file", "id": operation["id"], "mode": operation["mode"], "size": operation["size"], "sha256": operation["sha256"]}
    observed = os.stat(name, dir_fd=PARENT_FD, follow_symlinks=False)
    if not stat_matches(observed, expected) or not read_hash(name, PARENT_FD, expected):
        return False
    os.unlink(name, dir_fd=PARENT_FD)
    return True


def delete_empty_container(operation):
    name = operation["name"]
    expected = operation["id"]
    fd = open_directory(name, PARENT_FD)
    try:
        observed = os.fstat(fd)
        if not stat.S_ISDIR(observed.st_mode) or not same_identity(observed, expected) or (observed.st_mode & 0o7777) != 0o700 or os.listdir(fd):
            return False
        named = os.stat(name, dir_fd=PARENT_FD, follow_symlinks=False)
        if not stat.S_ISDIR(named.st_mode) or not same_identity(named, expected):
            return False
        os.rmdir(name, dir_fd=PARENT_FD)
        return True
    finally:
        os.close(fd)


def absent(name):
    try:
        os.stat(name, dir_fd=PARENT_FD, follow_symlinks=False)
        return False
    except FileNotFoundError:
        return True


def main():
    if sys.platform != "linux":
        reject()
    raw = sys.stdin.buffer.read(MAX_REQUEST + 1)
    if not raw or len(raw) > MAX_REQUEST:
        reject()
    # Phase A: parse and exact-schema preflight the complete request.
    request = parse_request(json.loads(raw, object_pairs_hook=exact_object, parse_constant=lambda _value: reject()))
    parent = request["parent"]

    # Phase B: build the complete deletion plan and verify every operation.
    plan = build_plan(request)
    if not verify_all(parent, plan):
        raise SystemExit(12)
    test_stop_after_initial_verify()

    # Phase C: globally revalidate the frozen plan immediately before mutation.
    if not verify_all(parent, plan):
        raise SystemExit(12)

    # Phase D: only a globally valid plan may reach the deletion loop.
    removed = []
    for key, name, operation, _, remover in plan:
        if not remover(operation):
            raise SystemExit(12)
        removed.append((key, name))
    if removed:
        os.fsync(PARENT_FD)
        if any(not absent(name) for _, name in removed):
            raise SystemExit(12)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        raise SystemExit(12)
