"""Grouped suite: the TMDb token file's status, from `stat` alone, never opened.

Entry point assumptions: run by the parent aggregator's `load_tests` hook; the
fixtures import puts every module on `sys.path`, so the file also runs alone.
"""

from __future__ import annotations

import builtins
import contextlib
import io
import os
import stat
import sys
import unittest
from collections.abc import Iterator
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import rl_fixtures as fx  # noqa: E402 - bootstraps every import below

import retrolog_resolve  # noqa: E402 - on sys.path once the fixtures are imported
import rl_token  # noqa: E402 - same bootstrap

#: An invented token value: the file's content is never read, so any text does.
_FAKE_TOKEN = "RETROLOG_TMDB_TOKEN=<placeholder>\n"


@contextlib.contextmanager
def _no_open() -> Iterator[list[mock.MagicMock]]:
    """Every way of opening a file patched to fail the case if it is called."""
    patches = [
        mock.patch.object(builtins, "open", side_effect=AssertionError("open")),
        mock.patch.object(io, "open", side_effect=AssertionError("io.open")),
        mock.patch.object(os, "open", side_effect=AssertionError("os.open")),
    ]
    with contextlib.ExitStack() as stack:
        yield [stack.enter_context(patch) for patch in patches]


class TestTokenStatus(fx.FolderCase):
    """Present, mode 600, owned by the user: judged by `stat`, never by reading."""

    def _token(self, mode: int) -> Path:
        path = self.root / "tmdb.env"
        path.write_text(_FAKE_TOKEN, encoding="utf-8", newline="\n")
        path.chmod(mode)
        return path

    def _status(self, path: Path) -> rl_token.TokenStatus:
        with _no_open() as opens:
            status = rl_token.token_status(path)
        for patched in opens:
            patched.assert_not_called()
        return status

    def test_a_private_file(self) -> None:
        status = self._status(self._token(0o600))
        self.assertEqual(status, rl_token.TokenStatus(True, True, None))

    def test_a_group_readable_file(self) -> None:
        path = self._token(0o640)
        if sys.platform == "win32":
            fake = os.stat_result(
                (stat.S_IFREG | 0o640, 0, 0, 1, 1000, 1000, 0, 0, 0, 0)
            )
            with (
                mock.patch.object(rl_token, "_POSIX", True),
                mock.patch.object(rl_token, "current_uid", return_value=1000),
                mock.patch.object(os, "stat", return_value=fake),
            ):
                status = self._status(path)
        else:
            status = self._status(path)
        self.assertEqual((status.present, status.mode_ok), (True, False))
        self.assertIn("640", str(status.reason))

    def test_a_file_owned_by_another_user(self) -> None:
        path = self._token(0o600)
        if sys.platform == "win32":
            fake = os.stat_result(
                (stat.S_IFREG | 0o600, 0, 0, 1, 1000, 1000, 0, 0, 0, 0)
            )
            with (
                mock.patch.object(rl_token, "_POSIX", True),
                mock.patch.object(rl_token, "current_uid", return_value=-5),
                mock.patch.object(os, "stat", return_value=fake),
            ):
                status = self._status(path)
        else:
            with mock.patch.object(rl_token, "current_uid", return_value=-5):
                status = self._status(path)
        self.assertEqual((status.present, status.mode_ok), (True, False))
        self.assertIn("owned", str(status.reason))

    def test_a_folder_in_its_place(self) -> None:
        path = self.root / "tmdb.env"
        path.mkdir()
        if sys.platform == "win32":
            with mock.patch.object(rl_token, "_POSIX", True):
                status = self._status(path)
        else:
            status = self._status(path)
        self.assertEqual((status.present, status.mode_ok), (True, False))

    def test_a_missing_file(self) -> None:
        status = self._status(self.root / "missing.env")
        self.assertEqual(status, rl_token.TokenStatus(False, False, None))

    def test_a_missing_folder_on_the_way(self) -> None:
        path = self._token(0o600) / "below"
        self.assertEqual(self._status(path).present, False)

    def test_a_location_that_cannot_be_inspected(self) -> None:
        with mock.patch.object(os, "stat", side_effect=PermissionError(13, "denied")):
            status = rl_token.token_status(self.root / "tmdb.env")
        self.assertEqual((status.present, status.mode_ok), (False, False))
        self.assertEqual(
            status.reason, "cannot inspect the token file: PermissionError"
        )

    def test_off_posix_the_mode_is_not_judged(self) -> None:
        path = self._token(0o644)
        with mock.patch.object(rl_token, "_POSIX", False):
            self.assertTrue(self._status(path).mode_ok)

    def test_no_getuid_off_posix(self) -> None:
        # patch.dict puts the real getuid back when the block ends.
        with mock.patch.dict(os.__dict__):
            os.__dict__.pop("getuid", None)
            self.assertEqual(rl_token.current_uid(), -1)

    def test_the_default_path_is_resolves_own(self) -> None:
        self.assertEqual(
            rl_token.default_token_path(),
            Path(retrolog_resolve.DEFAULT_TOKEN_FILE).expanduser(),
        )


class TestTokenSymlink(fx.FolderCase):
    """`token_is_symlink` inspects with `os.lstat` alone and never opens."""

    def test_detects_symlink_regular_and_missing(self) -> None:
        missing = self.root / "missing.env"
        target = self.root / "real.env"
        target.write_text(_FAKE_TOKEN, encoding="utf-8", newline="\n")
        link = self.root / "link.env"
        link.symlink_to(target)
        with _no_open():
            self.assertFalse(rl_token.token_is_symlink(missing))
            self.assertFalse(rl_token.token_is_symlink(target))
            self.assertTrue(rl_token.token_is_symlink(link))
            with mock.patch.object(Path, "home", return_value=self.root / "elsewhere"):
                self.assertFalse(rl_token.token_is_symlink(target))
                self.assertTrue(rl_token.token_is_symlink(link))

    def test_detects_parent_directory_symlink_below_home(self) -> None:
        home = self.root / "home"
        real_cfg = self.root / "real-config"
        real_cfg.mkdir(parents=True)
        real_token = real_cfg / "tmdb.env"
        real_token.write_text(_FAKE_TOKEN, encoding="utf-8", newline="\n")
        dot_config = home / ".config"
        dot_config.mkdir(parents=True)
        (dot_config / "retrolog").symlink_to(real_cfg)
        token_path = dot_config / "retrolog" / "tmdb.env"
        plain = dot_config / "plain" / "tmdb.env"
        plain.parent.mkdir()
        plain.write_text(_FAKE_TOKEN, encoding="utf-8", newline="\n")
        with (
            mock.patch.dict(os.environ, {"HOME": str(home), "USERPROFILE": str(home)}),
            mock.patch.object(Path, "home", return_value=home),
            _no_open(),
        ):
            self.assertTrue(rl_token.token_is_symlink(token_path))
            # A plain file under real directories below HOME is not flagged.
            self.assertFalse(rl_token.token_is_symlink(plain))
            # Path equal to HOME or with missing parent below HOME is not flagged.
            self.assertFalse(rl_token.token_is_symlink(home))
            self.assertFalse(
                rl_token.token_is_symlink(home / "absent" / "sub" / "tmdb.env")
            )


if __name__ == "__main__":  # pragma: no cover - direct-invocation entry point
    unittest.main()
