"""Tests for retrolog_init: starter rules.toml and export.toml writer."""

from __future__ import annotations

import contextlib
import io
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

_HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(_HERE))

import retrolog_init  # noqa: E402 - tool entry point beside this suite


def _not_a_repo(_argv: object, _cwd: Path, _timeout: float) -> int:
    """Fake git runner reporting the target is outside any git work tree."""
    return 128


def _is_a_repo(_argv: object, _cwd: Path, _timeout: float) -> int:
    """Fake git runner reporting the target lies inside a git work tree."""
    return 0


def _run(argv: list[str], *, run_git: object = _not_a_repo) -> tuple[int, str, str]:
    """Run ``retrolog_init.main`` capturing stdout, stderr, and exit code."""
    out, err = io.StringIO(), io.StringIO()
    with (
        contextlib.redirect_stdout(out),
        contextlib.redirect_stderr(err),
        mock.patch.object(retrolog_init.survey_guard, "real_git", run_git),
    ):
        try:
            code = retrolog_init.main(argv)
        except SystemExit as exc:
            code = int(exc.code or 0)
    return code, out.getvalue(), err.getvalue()


class RetrologInitTests(unittest.TestCase):
    """Behavior of retrolog_init's CLI and guards."""

    def setUp(self) -> None:
        holder = tempfile.TemporaryDirectory()
        self.addCleanup(holder.cleanup)
        self.root = Path(holder.name)

    def test_writes_both_starter_files_into_new_nested_dir(self) -> None:
        target = self.root / "nested" / "work"
        code, out, err = _run(["--out", str(target), "--timeout", "10"])
        self.assertEqual(code, 0, err)
        rules = target / "rules.toml"
        export = target / "export.toml"
        self.assertEqual(rules.read_bytes(), retrolog_init.RULES_EXAMPLE.read_bytes())
        self.assertEqual(export.read_bytes(), retrolog_init.EXPORT_EXAMPLE.read_bytes())
        self.assertEqual(out.splitlines(), [str(rules), str(export)])

    def test_refuses_existing_file_without_force_and_overwrites_with_force(
        self,
    ) -> None:
        target = self.root / "work"
        target.mkdir()
        (target / "rules.toml").write_bytes(b"keep\n")
        code, out, err = _run(["--out", str(target), "--timeout", "10"])
        self.assertEqual(code, 1)
        self.assertEqual(out, "")
        self.assertIn("--force", err)
        self.assertEqual((target / "rules.toml").read_bytes(), b"keep\n")
        self.assertFalse((target / "export.toml").exists())

        code2, _out2, err2 = _run(["--out", str(target), "--force"])
        self.assertEqual(code2, 0, err2)
        self.assertEqual(
            (target / "rules.toml").read_bytes(),
            retrolog_init.RULES_EXAMPLE.read_bytes(),
        )

    def test_refuses_inside_git_work_tree(self) -> None:
        target = self.root / "repo" / "work"
        code, _out, err = _run(["--out", str(target)], run_git=_is_a_repo)
        self.assertEqual(code, 2)
        self.assertTrue(err.strip())
        self.assertFalse(target.exists())

    def test_refuses_out_pointing_to_regular_file(self) -> None:
        regular = self.root / "not-a-dir"
        regular.write_bytes(b"x")
        code, _out, err = _run(["--out", str(regular)])
        self.assertEqual(code, 2)
        self.assertIn("--out", err)

    def test_reports_mkdir_and_write_oserrors(self) -> None:
        target = self.root / "blocked"
        with mock.patch.object(Path, "mkdir", side_effect=OSError("no space")):
            code, _out, err = _run(["--out", str(target)])
        self.assertEqual(code, 2)
        self.assertIn("could not create", err)

        target2 = self.root / "write-fail"
        target2.mkdir()
        with mock.patch.object(
            retrolog_init.survey_write,
            "write_atomic_bytes",
            side_effect=OSError("disk full"),
        ):
            code2, _out2, err2 = _run(["--out", str(target2)])
        self.assertEqual(code2, 2)
        self.assertIn("could not write", err2)

    def test_unreadable_template_exits_two(self) -> None:
        target = self.root / "bad-template"
        missing = self.root / "does-not-exist.toml"
        with mock.patch.object(retrolog_init, "_TEMPLATES", (("rules.toml", missing),)):
            code, _out, err = _run(["--out", str(target)])
        self.assertEqual(code, 2)
        self.assertIn("could not read", err)

    def test_help_is_self_documenting_and_rejects_bad_timeout(self) -> None:
        text = retrolog_init.build_parser().format_help()
        self.assertIn("--out", text)
        self.assertIn("--force", text)
        self.assertIn("--timeout", text)
        self.assertIn("Prerequisites", text)
        self.assertNotIn("(default: None)", text)
        self.assertNotIn("(default: False)", text)

        for bad in ("0", "-1", "nan", "inf", "abc", "3600.1"):
            with self.subTest(bad=bad):
                code, _out, _err = _run(
                    ["--out", str(self.root / "x"), "--timeout", bad]
                )
                self.assertEqual(code, 2)
        self.assertEqual(retrolog_init._seconds("3600"), 3600.0)


if __name__ == "__main__":
    unittest.main()
