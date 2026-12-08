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
import stat
import sys

MAX_ENTRIES = 20_000
MAX_FILE = 32 * 1024 * 1024
MAX_TOTAL = 256 * 1024 * 1024
MAX_DEPTH = 64
MAX_REQUEST = 128 * 1024 * 1024
PARENT_FD = 3


def reject():
    raise ValueError("invalid cleanup request")


def exact_keys(value, keys):
    if not isinstance(value, dict) or set(value) != set(keys):
        reject()


def child_name(value):
    if not isinstance(value, str) or not value or value in (".", "..") or "/" in value or "\\" in value or "\0" in value:
        reject()
    return value


def relative(value):
    if value == "":
        return ""
    if not isinstance(value, str) or len(value) > 4096:
        reject()
    parts = value.split("/")
    if len(parts) > MAX_DEPTH or any(part in ("", ".", "..") or "\\" in part or "\0" in part for part in parts):
        reject()
    return value


def identity(value):
    if not isinstance(value, list) or len(value) != 2 or any(not isinstance(item, int) or item < 0 for item in value):
        reject()
    return tuple(value)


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
    if not isinstance(raw, list) or not raw or len(raw) > MAX_ENTRIES + 1:
        reject()
    result = {}
    total = 0
    for item in raw:
        if not isinstance(item, dict) or set(item) not in ({"path", "kind", "id", "mode"}, {"path", "kind", "id", "mode", "size", "sha256"}):
            reject()
        name = relative(item["path"])
        if name in result or item["kind"] not in ("directory", "file"):
            reject()
        mode = item["mode"]
        if not isinstance(mode, int) or mode < 0 or mode > 0o7777:
            reject()
        parsed = {"kind": item["kind"], "id": identity(item["id"]), "mode": mode}
        if item["kind"] == "file":
            if set(item) != {"path", "kind", "id", "mode", "size", "sha256"} or not isinstance(item["size"], int) or item["size"] <= 0 or item["size"] > MAX_FILE or not isinstance(item["sha256"], str) or len(item["sha256"]) != 64:
                reject()
            int(item["sha256"], 16)
            parsed.update(size=item["size"], sha256=item["sha256"])
            total += item["size"]
            if total > MAX_TOTAL:
                reject()
        elif set(item) != {"path", "kind", "id", "mode"}:
            reject()
        result[name] = parsed
    if "" not in result or result[""]["kind"] != "directory":
        reject()
    return result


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


def remove_inventory(parent_fd, root_name, inventory):
    root_fd = open_directory(root_name, parent_fd)
    try:
        if not verify_inventory(root_fd, inventory):
            return False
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


def remove_stage(operation):
    exact_keys(operation, {"container", "containerId", "root", "inventory"})
    container = child_name(operation["container"])
    if not re.fullmatch(r"\.certification-final-[0-9a-f]{32}", container):
        reject()
    root = child_name(operation["root"])
    container_id = identity(operation["containerId"])
    inventory = parse_inventory(operation["inventory"])
    container_fd = open_directory(container, PARENT_FD)
    try:
        observed = os.fstat(container_fd)
        if not stat.S_ISDIR(observed.st_mode) or not same_identity(observed, container_id) or (observed.st_mode & 0o7777) != 0o700 or os.listdir(container_fd) != [root]:
            return False
        if not remove_inventory(container_fd, root, inventory):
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


def remove_artifact(operation):
    exact_keys(operation, {"name", "inventory"})
    return remove_inventory(PARENT_FD, child_name(operation["name"]), parse_inventory(operation["inventory"]))


def remove_file(operation):
    exact_keys(operation, {"name", "id", "mode", "size", "sha256"})
    name = child_name(operation["name"])
    if not re.fullmatch(r"\.certification-descriptor-[0-9a-f]{32}", name):
        reject()
    expected = {"kind": "file", "id": identity(operation["id"]), "mode": operation["mode"], "size": operation["size"], "sha256": operation["sha256"]}
    if not isinstance(expected["mode"], int) or not isinstance(expected["size"], int) or not isinstance(expected["sha256"], str):
        reject()
    observed = os.stat(name, dir_fd=PARENT_FD, follow_symlinks=False)
    if not stat_matches(observed, expected) or not read_hash(name, PARENT_FD, expected):
        return False
    os.unlink(name, dir_fd=PARENT_FD)
    return True


def remove_empty_container(operation):
    exact_keys(operation, {"name", "id"})
    name = child_name(operation["name"])
    if not re.fullmatch(r"\.certification-final-[0-9a-f]{32}", name):
        reject()
    expected = identity(operation["id"])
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
    request = json.loads(raw)
    exact_keys(request, {"parent", "stage", "artifact", "descriptor", "container"})
    exact_keys(request["parent"], {"dev", "ino", "uid"})
    parent = request["parent"]
    observed = os.fstat(PARENT_FD)
    if not stat.S_ISDIR(observed.st_mode) or [observed.st_dev, observed.st_ino, observed.st_uid] != [parent["dev"], parent["ino"], parent["uid"]]:
        reject()
    success = True
    removed = []
    for key, remover in (("artifact", remove_artifact), ("descriptor", remove_file), ("stage", remove_stage), ("container", remove_empty_container)):
        operation = request[key]
        if operation is None:
            continue
        try:
            ok = remover(operation)
        except (FileNotFoundError, FileExistsError, NotADirectoryError, OSError, ValueError):
            ok = False
        success = success and ok
        if ok:
            removed.append((key, operation["name"] if key != "stage" else operation["container"]))
    if removed:
        os.fsync(PARENT_FD)
        for _, name in removed:
            if not absent(name):
                success = False
    if not success:
        raise SystemExit(12)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        raise SystemExit(12)
