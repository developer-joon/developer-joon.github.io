#!/usr/bin/python3
"""Bounded process-group execution for priority authority controllers."""
from __future__ import annotations

import os
import selectors
import signal
import subprocess
import time


class BoundedProcessError(RuntimeError):
    """A child failed or its process group could not be proved quiescent."""


def _group_alive(pgid: int) -> bool:
    try:
        os.killpg(pgid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True


def _signal_group(pgid: int, child: subprocess.Popen[bytes], sig: int) -> None:
    try:
        os.killpg(pgid, sig)
    except ProcessLookupError:
        return
    except PermissionError as error:
        raise BoundedProcessError("bounded-process:cleanup-residue") from error
    if child.poll() is None:
        return


def run_bounded_process(argv: list[str], *, cwd: str, env: dict[str, str], timeout: float = 300.0,
                        stdout_limit: int = 1024 * 1024, stderr_limit: int = 1024 * 1024,
                        combined_limit: int = 2 * 1024 * 1024, term_grace: float = 1.0,
                        drain_grace: float = 0.25) -> bytes:
    if not argv or not os.path.isabs(argv[0]) or not os.path.isabs(cwd):
        raise BoundedProcessError("bounded-process:invalid")
    if min(timeout, stdout_limit, stderr_limit, combined_limit, term_grace, drain_grace) <= 0:
        raise BoundedProcessError("bounded-process:invalid")
    child = subprocess.Popen(argv, cwd=cwd, env=env, stdin=subprocess.DEVNULL,
                             stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                             start_new_session=True, close_fds=True)
    pgid = child.pid
    selector = selectors.DefaultSelector()
    assert child.stdout is not None and child.stderr is not None
    for stream, name in ((child.stdout, "stdout"), (child.stderr, "stderr")):
        os.set_blocking(stream.fileno(), False)
        selector.register(stream, selectors.EVENT_READ, name)
    buffers = {"stdout": bytearray(), "stderr": bytearray()}
    deadline = time.monotonic() + timeout
    failure = None

    def drain(wait: float) -> None:
        end = time.monotonic() + wait
        while selector.get_map() and time.monotonic() < end:
            for key, _ in selector.select(max(0.0, min(0.02, end - time.monotonic()))):
                try:
                    chunk = os.read(key.fd, 65536)
                except BlockingIOError:
                    continue
                if not chunk:
                    selector.unregister(key.fileobj)
                    continue
                buffers[key.data].extend(chunk)

    try:
        while child.poll() is None:
            drain(0.02)
            out, err = len(buffers["stdout"]), len(buffers["stderr"])
            if out > stdout_limit or err > stderr_limit or out + err > combined_limit:
                failure = "bounded-process:output-limit"
                break
            if time.monotonic() >= deadline:
                failure = "bounded-process:timeout"
                break
        if failure is None:
            drain(drain_grace)
            out, err = len(buffers["stdout"]), len(buffers["stderr"])
            if out > stdout_limit or err > stderr_limit or out + err > combined_limit:
                failure = "bounded-process:output-limit"
            elif _group_alive(pgid) or selector.get_map():
                failure = "bounded-process:lingering-group"
        if failure is not None:
            _signal_group(pgid, child, signal.SIGTERM)
            term_deadline = time.monotonic() + term_grace
            while time.monotonic() < term_deadline and _group_alive(pgid):
                drain(0.02)
                time.sleep(0.005)
            if _group_alive(pgid):
                _signal_group(pgid, child, signal.SIGKILL)
            try:
                child.wait(timeout=term_grace)
            except subprocess.TimeoutExpired as error:
                raise BoundedProcessError("bounded-process:cleanup-residue") from error
            drain(drain_grace)
            if _group_alive(pgid) or selector.get_map():
                raise BoundedProcessError("bounded-process:cleanup-residue")
            raise BoundedProcessError(failure)
        returncode = child.wait(timeout=term_grace)
        if _group_alive(pgid) or selector.get_map():
            raise BoundedProcessError("bounded-process:cleanup-residue")
        if returncode != 0:
            raise BoundedProcessError("bounded-process:child-failed")
        return bytes(buffers["stdout"])
    finally:
        selector.close()
        for stream in (child.stdout, child.stderr):
            if stream is not None:
                stream.close()
