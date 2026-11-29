import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[1]))
from bounded_process_runner import BoundedProcessError, run_bounded_process


class BoundedProcessRunnerTests(unittest.TestCase):
    def env(self):
        return {'PATH': '/usr/bin:/bin', 'LANG': 'C', 'LC_ALL': 'C'}

    def test_timeout_kills_term_ignoring_group_and_descendant(self):
        with tempfile.TemporaryDirectory() as root:
            pids = Path(root) / 'pids'
            command = f"trap '' TERM; (trap '' TERM; while :; do sleep 1; done) & echo $$ $! > {pids}; while :; do sleep 1; done"
            with self.assertRaisesRegex(BoundedProcessError, 'timeout'):
                run_bounded_process(['/bin/sh', '-c', command], cwd=root, env=self.env(), timeout=.15,
                                    term_grace=.1, drain_grace=.1, stdout_limit=4096,
                                    stderr_limit=4096, combined_limit=8192)
            pgid = int(pids.read_text().split()[0])
            with self.assertRaises(ProcessLookupError):
                os.killpg(pgid, 0)

    def test_stdout_overflow_kills_process_group(self):
        with tempfile.TemporaryDirectory() as root:
            with self.assertRaisesRegex(BoundedProcessError, 'output-limit'):
                run_bounded_process(['/bin/sh', '-c', "while :; do printf 1234567890; done"],
                                    cwd=root, env=self.env(), timeout=2, term_grace=.1,
                                    drain_grace=.1, stdout_limit=1024, stderr_limit=1024,
                                    combined_limit=2048)

    def test_success_returns_bounded_stdout(self):
        with tempfile.TemporaryDirectory() as root:
            self.assertEqual(run_bounded_process(['/bin/sh', '-c', 'printf ok'], cwd=root,
                                                 env=self.env(), timeout=1, stdout_limit=1024,
                                                 stderr_limit=1024, combined_limit=2048), b'ok')


if __name__ == '__main__':
    unittest.main()
