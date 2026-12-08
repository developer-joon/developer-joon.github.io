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


def parse_owner(value):
    exact_keys(value, {"artifact", "descriptor"})
    return {"artifact": child_name(value["artifact"]), "descriptor": child_name(value["descriptor"])}


def parse_request(request):
    if type(request) is not dict or set(request) not in ({"parent", "stage", "artifact", "descriptor", "container"}, {"parent", "stage", "artifact", "descriptor", "container", "owner"}):
        reject()
    return {
        "parent": parse_parent(request["parent"]),
        "stage": optional_operation(request["stage"], parse_stage),
        "artifact": optional_operation(request["artifact"], parse_artifact),
        "descriptor": optional_operation(request["descriptor"], parse_file),
        "container": optional_operation(request["container"], parse_container),
        **({"owner": parse_owner(request["owner"])} if "owner" in request else {}),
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


def operation_name(key, operation):
    return operation["container"] if key == "stage" else operation["name"]


def renamed_operation(key, operation, name):
    copy = dict(operation)
    copy["container" if key == "stage" else "name"] = name
    return copy


def build_plan(request):
    plan = []
    for key, verifier in (
        ("artifact", verify_artifact),
        ("descriptor", verify_file),
        ("stage", verify_stage),
        ("container", verify_empty_container),
    ):
        operation = request[key]
        if operation is not None:
            plan.append((key, operation_name(key, operation), operation, verifier))
    if len({item[1] for item in plan}) != len(plan):
        reject()
    return plan


def verify_all(parent, plan):
    if not verify_parent(parent):
        return False
    for _, _, operation, verifier in plan:
        try:
            if not verifier(operation):
                return False
        except (FileNotFoundError, NotADirectoryError, OSError):
            return False
    return verify_parent(parent)


def test_stop_after_initial_verify():
    if os.environ.get("DATA_ATLAS_CERTIFICATION_CLEANUP_TEST_STOP_AFTER_VERIFY") == "1":
        os.kill(os.getpid(), signal.SIGSTOP)


FAULTS = set(filter(None, os.environ.get("DATA_ATLAS_CERTIFICATION_CLEANUP_TEST_FAULT", "").split("+")))
COUNTERS = {}


def fault(kind):
    COUNTERS[kind] = COUNTERS.get(kind, 0) + 1
    if kind in FAULTS or f"{kind}-{COUNTERS[kind]}" in FAULTS:
        raise OSError("injected cleanup fault")


def rename_noreplace(source, destination):
    import ctypes
    libc = ctypes.CDLL(None, use_errno=True)
    result = libc.renameat2(PARENT_FD, source.encode(), PARENT_FD, destination.encode(), 1)
    if result != 0:
        error = ctypes.get_errno()
        raise OSError(error, os.strerror(error), source, destination)


def canonical_request(request):
    return (json.dumps(request, sort_keys=True, separators=(",", ":"), ensure_ascii=False) + "\n").encode("utf-8")


def transaction_names(request, count):
    digest = hashlib.sha256(canonical_request(request)).hexdigest()
    control = f".certification-cleanup-{digest[:32]}"
    quarantines = [f".certification-quarantine-{digest[:24]}-{index:02x}" for index in range(count)]
    return control, quarantines


def create_control(control, request_bytes):
    os.mkdir(control, 0o700, dir_fd=PARENT_FD)
    control_fd = open_directory(control, PARENT_FD)
    try:
        os.fchmod(control_fd, 0o700)
        fd = os.open("request.json", os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600, dir_fd=control_fd)
        try:
            view = memoryview(request_bytes)
            while view:
                written = os.write(fd, view)
                view = view[written:]
            os.fsync(fd)
        finally:
            os.close(fd)
        os.fsync(control_fd)
    finally:
        os.close(control_fd)
    os.fsync(PARENT_FD)


def read_control(control, request_bytes):
    control_fd = open_directory(control, PARENT_FD)
    try:
        observed = os.fstat(control_fd)
        if (observed.st_mode & 0o7777) != 0o700 or observed.st_uid != os.getuid():
            return None
        names = set(os.listdir(control_fd))
        if not names.issubset({"request.json", "committed"}) or "request.json" not in names:
            return None
        fd = os.open("request.json", os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=control_fd)
        try:
            stat_value = os.fstat(fd)
            if not stat.S_ISREG(stat_value.st_mode) or (stat_value.st_mode & 0o7777) != 0o600 or stat_value.st_size != len(request_bytes):
                return None
            content = b""
            while len(content) <= len(request_bytes):
                block = os.read(fd, min(1024 * 1024, len(request_bytes) + 1 - len(content)))
                if not block:
                    break
                content += block
        finally:
            os.close(fd)
        if content != request_bytes:
            return None
        return "committed" in names
    finally:
        os.close(control_fd)


def mark_committed(control):
    control_fd = open_directory(control, PARENT_FD)
    try:
        try:
            fd = os.open("committed", os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600, dir_fd=control_fd)
        except FileExistsError:
            fd = None
        if fd is not None:
            try:
                os.write(fd, b"v1\n")
                os.fsync(fd)
            finally:
                os.close(fd)
        os.fsync(control_fd)
    finally:
        os.close(control_fd)
    os.fsync(PARENT_FD)


def remove_control(control):
    control_fd = open_directory(control, PARENT_FD)
    try:
        for name in ("committed", "request.json"):
            try:
                os.unlink(name, dir_fd=control_fd)
            except FileNotFoundError:
                pass
        if os.listdir(control_fd):
            raise OSError("foreign cleanup control entry")
    finally:
        os.close(control_fd)
    os.rmdir(control, dir_fd=PARENT_FD)
    os.fsync(PARENT_FD)


def delete_inventory(parent_fd, root_name, inventory):
    try:
        root_fd = open_directory(root_name, parent_fd)
    except FileNotFoundError:
        return True
    try:
        root_observed = os.fstat(root_fd)
        if not stat_matches(root_observed, inventory[""]):
            return False
        actual = {""}
        pending = [""]
        while pending:
            directory = pending.pop()
            fd = open_descendant(root_fd, directory)
            try:
                for name in os.listdir(fd):
                    child_name(name)
                    relative_name = f"{directory}/{name}" if directory else name
                    expected = inventory.get(relative_name)
                    if expected is None:
                        return False
                    observed = os.stat(name, dir_fd=fd, follow_symlinks=False)
                    if not stat_matches(observed, expected):
                        return False
                    actual.add(relative_name)
                    if expected["kind"] == "directory":
                        pending.append(relative_name)
                    elif not read_hash(name, fd, expected):
                        return False
            finally:
                os.close(fd)
        files = sorted((name for name in actual if name and inventory[name]["kind"] == "file"), key=lambda name: (-name.count("/"), name))
        directories = sorted((name for name in actual if name and inventory[name]["kind"] == "directory"), key=lambda name: (-name.count("/"), name))
        for relative_name in files:
            fd = open_descendant(root_fd, relative_name.rpartition("/")[0])
            try:
                fault("unlink")
                os.unlink(relative_name.rpartition("/")[2], dir_fd=fd)
            finally:
                os.close(fd)
        for relative_name in directories:
            fd = open_descendant(root_fd, relative_name.rpartition("/")[0])
            try:
                name = relative_name.rpartition("/")[2]
                child_fd = open_directory(name, fd)
                try:
                    if os.listdir(child_fd):
                        return False
                finally:
                    os.close(child_fd)
                fault("rmdir")
                os.rmdir(name, dir_fd=fd)
            finally:
                os.close(fd)
        if os.listdir(root_fd):
            return False
        fault("rmdir")
        os.rmdir(root_name, dir_fd=parent_fd)
        return True
    finally:
        os.close(root_fd)


def delete_quarantine(key, quarantine, operation):
    operation = renamed_operation(key, operation, quarantine)
    if key == "artifact":
        return delete_inventory(PARENT_FD, quarantine, operation["inventory"])
    if key == "descriptor":
        try:
            if not verify_file(operation):
                return False
            fault("unlink")
            os.unlink(quarantine, dir_fd=PARENT_FD)
            return True
        except FileNotFoundError:
            return True
    if key == "container":
        try:
            if not verify_empty_container(operation):
                return False
            fault("rmdir")
            os.rmdir(quarantine, dir_fd=PARENT_FD)
            return True
        except FileNotFoundError:
            return True
    try:
        container_fd = open_directory(quarantine, PARENT_FD)
    except FileNotFoundError:
        return True
    try:
        observed = os.fstat(container_fd)
        if not stat.S_ISDIR(observed.st_mode) or not same_identity(observed, operation["containerId"]) or (observed.st_mode & 0o7777) != 0o700:
            return False
        if not delete_inventory(container_fd, operation["root"], operation["inventory"]):
            return False
        if os.listdir(container_fd):
            return False
        fault("rmdir")
        os.rmdir(quarantine, dir_fd=PARENT_FD)
        return True
    finally:
        os.close(container_fd)


def absent(name):
    try:
        os.stat(name, dir_fd=PARENT_FD, follow_symlinks=False)
        return False
    except FileNotFoundError:
        return True


def valid_named(key, name, operation, verifier):
    try:
        return verifier(renamed_operation(key, operation, name))
    except (FileNotFoundError, NotADirectoryError, OSError):
        return False


def inventory_recoverable(parent_fd, root_name, inventory):
    try:
        root_fd = open_directory(root_name, parent_fd)
    except (FileNotFoundError, NotADirectoryError, OSError):
        return False
    try:
        if not stat_matches(os.fstat(root_fd), inventory[""]):
            return False
        pending = [""]
        while pending:
            directory = pending.pop()
            fd = open_descendant(root_fd, directory)
            try:
                for name in os.listdir(fd):
                    relative_name = f"{directory}/{name}" if directory else name
                    expected = inventory.get(relative_name)
                    if expected is None:
                        return False
                    observed = os.stat(name, dir_fd=fd, follow_symlinks=False)
                    if not stat_matches(observed, expected):
                        return False
                    if expected["kind"] == "directory":
                        pending.append(relative_name)
                    elif not read_hash(name, fd, expected):
                        return False
            finally:
                os.close(fd)
        return True
    finally:
        os.close(root_fd)


def recoverable_named(key, name, operation):
    changed = renamed_operation(key, operation, name)
    if key == "artifact":
        return inventory_recoverable(PARENT_FD, name, changed["inventory"])
    if key in ("descriptor", "container"):
        verifier = verify_file if key == "descriptor" else verify_empty_container
        return valid_named(key, name, operation, verifier)
    try:
        container_fd = open_directory(name, PARENT_FD)
    except (FileNotFoundError, NotADirectoryError, OSError):
        return False
    try:
        observed = os.fstat(container_fd)
        if not stat.S_ISDIR(observed.st_mode) or not same_identity(observed, changed["containerId"]) or (observed.st_mode & 0o7777) != 0o700:
            return False
        names = os.listdir(container_fd)
        if not names:
            return True
        return names == [changed["root"]] and inventory_recoverable(container_fd, changed["root"], changed["inventory"])
    finally:
        os.close(container_fd)


def cleanup_control_before_mutation(control):
    if absent(control):
        return
    try:
        remove_control(control)
    except Exception:
        raise SystemExit(13)


def execute(request, plan):
    request_bytes = canonical_request(request)
    control, quarantines = transaction_names(request, len(plan))
    control_exists = not absent(control)
    if not control_exists:
        if not verify_all(request["parent"], plan):
            raise SystemExit(12)
        test_stop_after_initial_verify()
        if not verify_all(request["parent"], plan):
            raise SystemExit(12)
        try:
            create_control(control, request_bytes)
        except FileExistsError:
            control_exists = True
        except Exception:
            cleanup_control_before_mutation(control)
            raise SystemExit(12)
    try:
        committed = read_control(control, request_bytes)
    except Exception:
        raise SystemExit(13)
    if committed is None:
        raise SystemExit(13)

    states = []
    for (key, canonical, operation, verifier), quarantine in zip(plan, quarantines):
        canonical_valid = valid_named(key, canonical, operation, verifier)
        quarantine_valid = valid_named(key, quarantine, operation, verifier)
        quarantine_recoverable = committed and not absent(quarantine) and recoverable_named(key, quarantine, operation)
        if canonical_valid and absent(quarantine):
            states.append("canonical")
        elif (quarantine_valid or quarantine_recoverable) and absent(canonical):
            states.append("quarantine")
        elif committed and absent(canonical) and absent(quarantine):
            states.append("deleted")
        else:
            raise SystemExit(13)

    if not committed and "quarantine" in states and "canonical" in states:
        restored = True
        for index in range(len(plan) - 1, -1, -1):
            if states[index] != "quarantine":
                continue
            try:
                fault("restore")
                rename_noreplace(quarantines[index], plan[index][1])
                states[index] = "canonical"
            except Exception:
                restored = False
                break
        try:
            os.fsync(PARENT_FD)
        except Exception:
            restored = False
        if not restored or any(state != "canonical" for state in states):
            raise SystemExit(13)

    if not committed:
        renamed = []
        try:
            for index, ((_, canonical, _, _), quarantine) in enumerate(zip(plan, quarantines)):
                if states[index] == "quarantine":
                    renamed.append(index)
                    continue
                fault("rename")
                rename_noreplace(canonical, quarantine)
                states[index] = "quarantine"
                renamed.append(index)
        except Exception:
            restored = True
            for index in reversed(renamed):
                try:
                    fault("restore")
                    rename_noreplace(quarantines[index], plan[index][1])
                    states[index] = "canonical"
                except Exception:
                    restored = False
                    break
            try:
                os.fsync(PARENT_FD)
            except Exception:
                restored = False
            if restored and all(state == "canonical" for state in states):
                try:
                    remove_control(control)
                except Exception:
                    raise SystemExit(13)
                raise SystemExit(12)
            raise SystemExit(13)
        try:
            fault("fsync-precommit")
            os.fsync(PARENT_FD)
            mark_committed(control)
            committed = True
            fault("fsync-postcommit")
        except Exception:
            raise SystemExit(13)

    for (key, _, operation, _), quarantine in zip(plan, quarantines):
        try:
            if not delete_quarantine(key, quarantine, operation):
                raise SystemExit(13)
        except SystemExit:
            raise
        except Exception:
            raise SystemExit(13)
    try:
        os.fsync(PARENT_FD)
        if any(not absent(name) for name in quarantines) or any(not absent(name) for _, name, _, _ in plan):
            raise SystemExit(13)
        remove_control(control)
    except SystemExit:
        raise
    except Exception:
        raise SystemExit(13)


def main():
    if sys.platform != "linux":
        reject()
    raw = sys.stdin.buffer.read(MAX_REQUEST + 1)
    if not raw or len(raw) > MAX_REQUEST:
        reject()
    request = parse_request(json.loads(raw, object_pairs_hook=exact_object, parse_constant=lambda _value: reject()))
    plan = build_plan(request)
    if not plan:
        if not verify_parent(request["parent"]):
            raise SystemExit(12)
        test_stop_after_initial_verify()
        if not verify_parent(request["parent"]):
            raise SystemExit(12)
        return
    execute(request, plan)


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception:
        raise SystemExit(12)
