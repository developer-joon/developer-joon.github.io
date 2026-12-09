#!/usr/bin/env python3
"""Minimal Linux renameat2(RENAME_NOREPLACE) bridge; emits no output."""

import ctypes
import errno
import os
import platform
import re
import stat
import sys

AT_FDCWD = -100
RENAME_NOREPLACE = 1
EXIT_EXISTS = 10
EXIT_UNSUPPORTED = 11
EXIT_FAILURE = 12


def valid_path(value: str) -> bool:
    return (
        isinstance(value, str)
        and value.startswith("/")
        and os.path.normpath(value) == value
        and "\x00" not in value
    )


def main() -> int:
    if len(sys.argv) != 3 or not all(valid_path(value) for value in sys.argv[1:]):
        return EXIT_FAILURE
    source, destination = sys.argv[1:]
    if source == destination:
        return EXIT_FAILURE
    source_name = os.path.basename(source)
    destination_name = os.path.basename(destination)
    stage = re.fullmatch(r"\.(?:company-employment|certification|apartment)-stage-[a-f0-9]{32}", source_name)
    certification_final = (
        re.fullmatch(r"\.certification-final-[a-f0-9]{32}", os.path.basename(os.path.dirname(source)))
        and os.path.dirname(os.path.dirname(source)) == os.path.dirname(destination)
        and source_name == destination_name
    )
    certification_descriptor = (
        re.fullmatch(r"\.certification-descriptor-[a-f0-9]{32}", source_name)
        and os.path.dirname(source) == os.path.dirname(destination)
        and destination_name == "candidate-v1.json"
    )
    probe = re.fullmatch(r"\.(company-employment|certification|apartment)-probe-source-([a-f0-9]{32})", source_name)
    if not stage and not certification_final and not certification_descriptor and not probe:
        return EXIT_FAILURE
    if not certification_final and os.path.dirname(source) != os.path.dirname(destination):
        return EXIT_FAILURE
    if probe and destination_name != f".{probe.group(1)}-probe-target-{probe.group(2)}":
        return EXIT_FAILURE
    if (stage or certification_final) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,136}", destination_name) is None:
        return EXIT_FAILURE
    try:
        source_stat = os.lstat(source)
    except OSError:
        return EXIT_FAILURE
    if stat.S_ISLNK(source_stat.st_mode):
        return EXIT_FAILURE
    if certification_descriptor:
        if not stat.S_ISREG(source_stat.st_mode):
            return EXIT_FAILURE
    elif not stat.S_ISDIR(source_stat.st_mode):
        return EXIT_FAILURE
    try:
        source_bytes = os.fsencode(source)
        destination_bytes = os.fsencode(destination)
    except Exception:
        return EXIT_FAILURE

    libc = ctypes.CDLL(None, use_errno=True)
    result = -1
    renameat2 = getattr(libc, "renameat2", None)
    if renameat2 is not None:
        renameat2.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
        renameat2.restype = ctypes.c_int
        result = renameat2(AT_FDCWD, source_bytes, AT_FDCWD, destination_bytes, RENAME_NOREPLACE)
    else:
        syscall_numbers = {"x86_64": 316, "aarch64": 276}
        number = syscall_numbers.get(platform.machine())
        if number is None:
            return EXIT_UNSUPPORTED
        libc.syscall.restype = ctypes.c_long
        result = libc.syscall(number, AT_FDCWD, source_bytes, AT_FDCWD, destination_bytes, RENAME_NOREPLACE)
    if result == 0:
        return 0
    error = ctypes.get_errno()
    if error in (errno.EEXIST, errno.ENOTEMPTY):
        return EXIT_EXISTS
    if error in (errno.ENOSYS, errno.EINVAL, errno.EOPNOTSUPP):
        return EXIT_UNSUPPORTED
    return EXIT_FAILURE


if __name__ == "__main__":
    try:
        code = main()
    except Exception:
        code = EXIT_FAILURE
    sys.exit(code)
