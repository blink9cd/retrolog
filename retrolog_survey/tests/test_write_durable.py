"""Tests for survey_write's durability: what reaches the disk before and after the rename.

An atomic rename alone keeps a reader from seeing half a file, but not a crash or a
power loss from leaving the new name pointing at data never written out. So the
temporary file is flushed and synced before `os.replace`, and the folder is synced
after it, so the rename itself is on the disk too. The order is pinned through the
`_sync` and `os.replace` seams, and `_sync`'s own choice (macOS's full flush where
the platform has it, plain fsync otherwise or when the filesystem refuses it) through
the `fcntl` and `os.fsync` seams.
"""

from __future__ import annotations

import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

_TESTS = Path(__file__).resolve().parent
sys.path.insert(0, str(_TESTS.parent / "src"))
import survey_write  # noqa: E402 - after the sys.path insert above


class WriteOrderTest(unittest.TestCase):
    """The file is synced with its bytes in it, then renamed, then its folder synced."""

    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self._tmp.name)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_sync_file_then_replace_then_sync_folder(self) -> None:
        target = self.dir / "out.json"
        data = b'{"a": 1}\n'
        events: list[str] = []
        real_replace = os.replace

        def sync(descriptor: int) -> None:
            info = os.fstat(descriptor)
            if os.path.samestat(info, os.stat(self.dir)):
                events.append("sync-folder")
            else:
                # Flushed first: the bytes are in the file the sync covers.
                self.assertEqual(info.st_size, len(data))
                events.append("sync-file")

        def replace(source: str, path: Path) -> None:
            events.append("replace")
            real_replace(source, path)

        with (
            mock.patch.object(survey_write, "_sync", side_effect=sync),
            mock.patch.object(os, "replace", side_effect=replace),
        ):
            survey_write.write_atomic_bytes(target, data)
        expected = (
            ["sync-file", "replace"]
            if sys.platform == "win32"
            else ["sync-file", "replace", "sync-folder"]
        )
        self.assertEqual(events, expected)
        self.assertEqual(target.read_bytes(), data)
        self.assertEqual(os.listdir(self.dir), ["out.json"])

    def test_a_failed_sync_leaves_the_target_and_no_temporary_file(self) -> None:
        target = self.dir / "out.json"
        target.write_bytes(b"old")
        with (
            mock.patch.object(survey_write, "_sync", side_effect=OSError(5, "io")),
            self.assertRaises(OSError),
        ):
            survey_write.write_atomic_bytes(target, b"new")
        self.assertEqual(target.read_bytes(), b"old")
        self.assertEqual(os.listdir(self.dir), ["out.json"])

    def test_sync_skips_fsync_when_full_sync_succeeds(self) -> None:
        with (
            mock.patch.object(survey_write, "_full_sync", return_value=True),
            mock.patch.object(os, "fsync") as fsync,
        ):
            survey_write.sync_fd(0)
        fsync.assert_not_called()

    def test_sync_folder_delegates_to_platform_folder_sync(self) -> None:
        with mock.patch.object(survey_write, "_sync_folder") as folder_sync:
            survey_write.sync_folder(self.dir)
        folder_sync.assert_called_once_with(self.dir)


# Patched by name, so the type check of the Windows platform, which has no
# fcntl, never meets the module.
@unittest.skipIf(sys.platform == "win32", "fcntl and folder syncs are POSIX")
class SyncChoiceTest(unittest.TestCase):
    """`_sync` asks for the full flush where it exists, and falls back to fsync."""

    def setUp(self) -> None:
        handle = tempfile.TemporaryFile()
        self.addCleanup(handle.close)
        self.descriptor = handle.fileno()

    def test_the_full_flush_where_the_platform_has_it(self) -> None:
        with (
            mock.patch.object(survey_write, "_FULL_SYNC", 51),
            mock.patch("fcntl.fcntl") as full,
            mock.patch.object(os, "fsync") as fsync,
        ):
            survey_write._sync(self.descriptor)
        full.assert_called_once_with(self.descriptor, 51)
        fsync.assert_not_called()

    def test_fsync_when_the_filesystem_refuses_the_full_flush(self) -> None:
        refused = OSError(45, "not supported")
        with (
            mock.patch.object(survey_write, "_FULL_SYNC", 51),
            mock.patch("fcntl.fcntl", side_effect=refused),
            mock.patch.object(os, "fsync") as fsync,
        ):
            survey_write._sync(self.descriptor)
        fsync.assert_called_once_with(self.descriptor)

    def test_fsync_where_the_platform_has_no_full_flush(self) -> None:
        with (
            mock.patch.object(survey_write, "_FULL_SYNC", None),
            mock.patch("fcntl.fcntl") as full,
            mock.patch.object(os, "fsync") as fsync,
        ):
            survey_write._sync(self.descriptor)
        full.assert_not_called()
        fsync.assert_called_once_with(self.descriptor)


if __name__ == "__main__":
    unittest.main()
