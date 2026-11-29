import os
from pathlib import Path
import tempfile
import unittest
from unittest import mock

from scripts.operator_benefits.custody import CustodyError, MAX_AGGREGATE_BYTES, MAX_FILE_BYTES
from scripts.operator_benefits.synthetic_fixture import SyntheticCandidateFixture


class SyntheticFixtureCustodyCase(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.fixture = SyntheticCandidateFixture(self.temp.name)
        self.paths = (
            self.fixture.manifest,
            self.fixture.public,
            self.fixture.companies,
            self.fixture.registry,
        )

    def tearDown(self):
        self.temp.cleanup()

    def assert_sanitized_rejection(self, expected):
        with self.assertRaises(CustodyError) as caught:
            self.fixture.pin_authority()
        self.assertEqual(caught.exception.reason, expected)
        self.assertEqual(str(caught.exception), f"custody:{expected}")
        self.assertNotIn("PRIVATE_FIXTURE_SENTINEL", str(caught.exception))

    def test_rejects_symlink_hardlink_fifo_and_oversize_without_private_echo(self):
        target = self.fixture.public
        saved = target.with_name("PRIVATE_FIXTURE_SENTINEL-saved")
        target.rename(saved)
        target.symlink_to(saved)
        self.assert_sanitized_rejection("unsafe-path")

        target.unlink()
        saved.rename(target)
        os.link(target, saved)
        self.assert_sanitized_rejection("hard-link")

        saved.unlink()
        target.chmod(0o644)
        self.assert_sanitized_rejection("unsafe-mode")

        target.write_bytes(b"PRIVATE_FIXTURE_SENTINEL" + b"x" * MAX_FILE_BYTES)
        target.chmod(0o600)
        self.assert_sanitized_rejection("file-bounds")

        if hasattr(os, "mkfifo"):
            target.unlink()
            os.mkfifo(target, 0o600)
            self.assert_sanitized_rejection("non-regular")

    def test_rejects_path_replacement_during_read(self):
        import scripts.operator_benefits.custody as custody

        real_read = os.read
        replaced = False

        def replacing_read(fd, amount):
            nonlocal replaced
            try:
                target = os.readlink(f"/proc/self/fd/{fd}")
            except OSError:
                target = ""
            if not replaced and target.endswith("/public-leads.jsonl"):
                replaced = True
                replacement = self.fixture.public.with_name("replacement.jsonl")
                replacement.write_bytes(b"{}\n")
                replacement.chmod(0o600)
                os.replace(replacement, self.fixture.public)
            return real_read(fd, amount)

        with mock.patch.object(custody.os, "read", side_effect=replacing_read):
            self.assert_sanitized_rejection("file-changed")
        self.assertTrue(replaced)

    def test_rejects_aggregate_before_any_file_read_and_closes_descriptors(self):
        chunk = b"x" * ((MAX_AGGREGATE_BYTES // len(self.paths)) + 1)
        for path in self.paths:
            path.write_bytes(chunk)
            path.chmod(0o600)
        before = len(list(Path("/proc/self/fd").iterdir())) if Path("/proc/self/fd").is_dir() else None
        with mock.patch("scripts.operator_benefits.custody.os.read") as read:
            self.assert_sanitized_rejection("aggregate-bounds")
            read.assert_not_called()
        if before is not None:
            after = len(list(Path("/proc/self/fd").iterdir()))
            self.assertLessEqual(after, before + 1)


if __name__ == "__main__":
    unittest.main()