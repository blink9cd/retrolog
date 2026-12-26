"""Grouped suite: TOML validation by the tools' own loaders, in memory and on disk.

Entry point assumptions: run by the parent aggregator's `load_tests` hook; the
fixtures import puts every module on `sys.path`, so the file also runs alone.
"""

from __future__ import annotations

import json
import os
import sys
import unittest
from collections.abc import Callable
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import rl_fixtures as fx  # noqa: E402 - bootstraps every import below
import rl_run_fixtures as rf  # noqa: E402 - same bootstrap

import rl_bounds  # noqa: E402 - on sys.path once the fixtures are imported
import rl_dispatch  # noqa: E402 - same bootstrap
import rl_project  # noqa: E402 - same bootstrap
import rl_runs  # noqa: E402 - same bootstrap
import rl_toml  # noqa: E402 - same bootstrap

#: A rules file the parse loader refuses, naming the key at fault.
_BAD_RULES = fx.example_text("rules").replace(
    "[ratings]", "[ratings]\nsplit_marker = 1"
)


def _mkfifo(path: Path) -> None:
    """Create a POSIX named pipe at `path`; skips on Windows."""
    if sys.platform == "win32":  # pragma: only-on win32
        raise unittest.SkipTest("requires POSIX FIFO")
    os.mkfifo(path)


class TestValidate(unittest.TestCase):
    """`validate_toml` runs each tool's own loader and returns its message."""

    def test_every_example_is_valid(self) -> None:
        for name in rl_toml.TOML_NAMES:
            with self.subTest(name=name):
                self.assertIsNone(rl_toml.validate_toml(name, fx.example_text(name)))

    def test_the_loader_message_names_the_key(self) -> None:
        self.assertEqual(
            rl_toml.validate_toml("rules", _BAD_RULES),
            "ratings: unknown key 'split_marker'",
        )

    def test_each_loader_refuses_a_bare_schema(self) -> None:
        for name in rl_toml.TOML_NAMES:
            with self.subTest(name=name):
                self.assertIsNotNone(rl_toml.validate_toml(name, "schema = 9\n"))

    def test_text_that_is_not_utf8_is_the_loaders_to_refuse(self) -> None:
        self.assertIsNotNone(rl_toml.validate_toml("export", "\ud800"))

    def test_oversize_text_is_refused(self) -> None:
        error = rl_toml.validate_toml("rules", "#" * (rl_toml.MAX_TOML_BYTES + 1))
        self.assertIn("bytes", str(error))


class TestCheckProjectToml(fx.FolderCase):
    """`check_project_toml` validates `<folder>/<name>.toml` on disk before a run."""

    def setUp(self) -> None:
        """Copy the sample project and open it."""
        super().setUp()
        self.project = rl_project.open_project(self.sample_project())

    def test_valid_files_return_none(self) -> None:
        self.assertIsNone(rl_toml.check_project_toml(self.project.folder, "rules"))
        self.assertIsNone(rl_toml.check_project_toml(self.project.folder, "export"))

    def test_missing_file_returns_none(self) -> None:
        self.assertIsNone(rl_toml.check_project_toml(self.project.folder, "overrides"))

    def test_invalid_toml_returns_loader_error(self) -> None:
        (self.project.folder / "rules.toml").write_text(
            _BAD_RULES, encoding="utf-8", newline="\n"
        )
        self.assertEqual(
            rl_toml.check_project_toml(self.project.folder, "rules"),
            "ratings: unknown key 'split_marker'",
        )

    def test_symlink_escape_outside_project_is_refused(self) -> None:
        outside = self.root / "outside.toml"
        outside.write_text(fx.example_text("overrides"), encoding="utf-8", newline="\n")
        (self.project.folder / "overrides.toml").symlink_to(outside)
        error = rl_toml.check_project_toml(self.project.folder, "overrides")
        self.assertIsNotNone(error)
        self.assertIn("outside", str(error))

    def test_symlink_loop_or_unresolvable_path_is_refused(self) -> None:
        with mock.patch.object(Path, "resolve", side_effect=RuntimeError("loop")):
            error = rl_toml.check_project_toml(self.project.folder, "rules")
        self.assertIsNotNone(error)
        self.assertIn("cannot resolve", str(error))

    def test_real_self_link_is_refused(self) -> None:
        path = self.project.folder / "rules.toml"
        path.unlink()
        path.symlink_to(path)
        error = rl_toml.check_project_toml(self.project.folder, "rules")
        self.assertIsNotNone(error)

    def test_directory_or_dangling_inside_link_is_refused(self) -> None:
        (self.project.folder / "overrides.toml").mkdir()
        error = rl_toml.check_project_toml(self.project.folder, "overrides")
        self.assertIsNotNone(error)
        self.assertIn("regular file", str(error))

        (self.project.folder / "overrides.toml").rmdir()
        (self.project.folder / "overrides.toml").symlink_to(
            self.project.folder / "missing.toml"
        )
        dangling = rl_toml.check_project_toml(self.project.folder, "overrides")
        self.assertIsNotNone(dangling)
        self.assertIn("FileNotFoundError", str(dangling))

        with mock.patch("rl_files.stat.S_ISREG", return_value=False):
            non_regular = rl_toml.check_project_toml(self.project.folder, "rules")
        self.assertEqual(non_regular, "is not a regular file")

    @unittest.skipUnless(sys.platform != "win32", "requires POSIX FIFO")
    def test_fifo_is_refused_without_blocking(self) -> None:
        _mkfifo(self.project.folder / "overrides.toml")
        error = rl_toml.check_project_toml(self.project.folder, "overrides")
        self.assertEqual(error, "is not a regular file")

    def test_unreadable_file_returns_described_error(self) -> None:
        with mock.patch.object(
            os, "open", side_effect=PermissionError(13, "Permission denied")
        ):
            error = rl_toml.check_project_toml(self.project.folder, "rules")
        self.assertIsNotNone(error)
        self.assertIn("PermissionError", str(error))

    @unittest.skipUnless(hasattr(os, "O_NOFOLLOW"), "requires POSIX O_NOFOLLOW")
    def test_open_refuses_final_symlink_without_following(self) -> None:
        link = self.project.folder / "overrides.toml"
        link.symlink_to(self.project.folder / "rules.toml")
        result = rl_toml._read_bounded_bytes(link)
        self.assertIsInstance(result, str)
        self.assertIn("OSError", str(result))

    def test_oversize_file_is_refused(self) -> None:
        (self.project.folder / "rules.toml").write_bytes(
            b"#" * (rl_toml.MAX_TOML_BYTES + 1)
        )
        error = rl_toml.check_project_toml(self.project.folder, "rules")
        self.assertIsNotNone(error)
        self.assertIn("bytes", str(error))

    def test_non_utf8_file_is_refused(self) -> None:
        (self.project.folder / "rules.toml").write_bytes(b"\xff")
        error = rl_toml.check_project_toml(self.project.folder, "rules")
        self.assertIsNotNone(error)
        self.assertIn("UTF-8", str(error))


class TestTomlActions(fx.FolderCase):
    """`validate-toml` through the dispatcher."""

    def test_validate_toml_good_and_bad(self) -> None:
        good = fx.envelope_of(
            "validate-toml", {"name": "rules", "text": fx.example_text("rules")}
        )
        self.assertEqual(
            (good["exit"], good["result"]), (0, {"ok": True, "error": None})
        )
        bad = fx.envelope_of("validate-toml", {"name": "rules", "text": _BAD_RULES})
        self.assertEqual(bad["exit"], 2)
        self.assertEqual(
            bad["result"], {"ok": False, "error": "ratings: unknown key 'split_marker'"}
        )

    def test_a_huge_quoted_key_stays_within_the_reason_budget(self) -> None:
        # A literal key of backslashes: each loader quotes it with repr, which
        # doubles each one, and the envelope's JSON doubles them again.
        bound = rl_bounds.REPLY_CAP * rl_bounds.WORST_CASE_SHARE
        for name in rl_toml.TOML_NAMES:
            with self.subTest(name=name):
                example = fx.example_text(name)
                fill = rl_toml.MAX_TOML_BYTES - len(example.encode()) - len("'' = 1\n")
                key = "'" + "\\" * fill + "' = 1\n"
                payload: dict[str, object] = {"name": name, "text": key + example}
                line = rl_dispatch.answer(fx.parse("validate-toml", payload))
                self.assertLessEqual(len(line), bound)
                reply = json.loads(line)
                self.assertEqual(reply["exit"], 2)
                error = reply["result"]["error"]
                self.assertIn("unknown key", error)
                self.assertTrue(error.endswith(rl_bounds.REASON_CUT_NOTE))
                self.assertEqual(reply["report"], f"{error}\n")


class TestPreRunTomlRefusal(rf.RunCase):
    """Broken TOML files are refused before spawning parse, resolve, or export."""

    def _prepare_all_stages(self) -> Path:
        """Create a project whose parse, resolve, and export inputs are all wired."""
        folder = self.project()
        self.parse_lists(folder)
        (folder / "parsed").mkdir()
        account = self.export_inputs(folder)
        path = folder / "project.json"
        data = json.loads(path.read_text(encoding="utf-8"))
        data["export"] = {"letterboxd": {"account": str(account)}}
        self.write_json(path, data)
        self.write_token()
        return folder

    def _assert_toml_refusal(
        self, reply: dict[str, object], folder: Path, filename: str
    ) -> None:
        """Assert a structured `toml_error` refusal with project state and no path leak."""
        self.assertEqual(reply["exit"], 2)
        result = reply["result"]
        assert isinstance(result, dict)
        self.assertEqual(result["outcome"], "refused")
        toml_error = result["toml_error"]
        assert isinstance(toml_error, dict)
        self.assertEqual(toml_error["file"], filename)
        error = str(toml_error["error"])
        self.assertTrue(error.startswith(f"{filename}: "), error)
        report = str(reply["report"])
        self.assertEqual(report, f"{error}\n")
        for key in ("project", "inputs", "rounds"):
            self.assertIn(key, result)
        self.assertNotIn(str(folder), report)
        self.assertNotIn(str(folder.resolve()), report)

    def _stage_targets(self) -> tuple[tuple[str, dict[str, object], str], ...]:
        """Every TOML-gated run action, its extra fields, and the TOML it validates."""
        return (
            ("run-parse", {}, "rules.toml"),
            ("run-resolve", {"medium": "book"}, "overrides.toml"),
            ("run-export", {"service": "letterboxd", "mode": "round"}, "export.toml"),
            (
                "run-export",
                {"service": "letterboxd", "mode": "test-film"},
                "export.toml",
            ),
        )

    def _replace_toml(self, path: Path, build: Callable[[Path], object]) -> None:
        """Remove any existing TOML at `path` and create a faulty entry via `build`."""
        if path.exists() or path.is_symlink():
            path.unlink()
        build(path)

    def _restore_toml(self, path: Path, data: bytes | None) -> None:
        """Restore `path` to its original bytes, or remove it if it was absent."""
        if path.exists() or path.is_symlink():
            path.unlink()
        if data is not None:
            path.write_bytes(data)

    def test_broken_rules_toml_is_refused_before_run(self) -> None:
        folder = self.project()
        self.parse_lists(folder)
        rules = folder / "rules.toml"
        rules.write_text(
            rules.read_text(encoding="utf-8").replace(
                "[ratings]\n", '[ratings]\nsplit_marker = "/"\n', 1
            ),
            encoding="utf-8",
            newline="\n",
        )
        with mock.patch.object(rl_runs, "run_tool") as run_tool:
            reply = self.answer("run-parse", {"folder": str(folder)})
        run_tool.assert_not_called()
        expected_error = "rules.toml: ratings: unknown key 'split_marker'"
        self._assert_toml_refusal(reply, folder, "rules.toml")
        self.assertEqual(reply["report"], f"{expected_error}\n")
        self.assertEqual(self.stages(folder), {})
        self.assertFalse((folder / "parsed").exists())

    def test_broken_overrides_toml_is_refused_before_run(self) -> None:
        folder = self.project()
        self.resolve_inputs(folder)
        self.write_token()
        (folder / "overrides.toml").write_text(
            "schema = 9\n", encoding="utf-8", newline="\n"
        )
        for medium in ("film", "book"):
            with self.subTest(medium=medium):
                with mock.patch.object(rl_runs, "run_tool") as run_tool:
                    reply = self.answer(
                        "run-resolve", {"folder": str(folder), "medium": medium}
                    )
                run_tool.assert_not_called()
                self._assert_toml_refusal(reply, folder, "overrides.toml")
                self.assertEqual(self.stages(folder), {})

    def test_broken_export_toml_is_refused_across_all_modes(self) -> None:
        folder = self._prepare_all_stages()
        (folder / "export.toml").write_text(
            "schema = 9\n", encoding="utf-8", newline="\n"
        )
        for mode in ("round", "dry-run", "test-film"):
            with self.subTest(mode=mode):
                with mock.patch.object(rl_runs, "run_tool") as run_tool:
                    reply = self.answer(
                        "run-export",
                        {"folder": str(folder), "service": "letterboxd", "mode": mode},
                    )
                run_tool.assert_not_called()
                self._assert_toml_refusal(reply, folder, "export.toml")
                self.assertEqual(self.stages(folder), {})
                self.assertFalse((folder / "export").exists())

    def test_token_refusal_runs_before_overrides_validation(self) -> None:
        folder = self.project()
        self.resolve_inputs(folder)
        (folder / "overrides.toml").write_text(
            "schema = 9\n", encoding="utf-8", newline="\n"
        )
        with mock.patch.object(rl_runs, "run_tool") as run_tool:
            reply = self.answer(
                "run-resolve", {"folder": str(folder), "medium": "film"}
            )
        run_tool.assert_not_called()
        self.assertEqual((reply["exit"], reply["result"]["outcome"]), (2, "refused"))
        self.assertNotIn("toml_error", reply["result"])
        self.assertIn("Settings -> TMDb token", reply["report"])

    def test_pre_run_faults_are_refused_for_every_stage(self) -> None:
        folder = self._prepare_all_stages()
        outside = self.root / "outside.toml"
        outside.write_text("schema = 1\n", encoding="utf-8", newline="\n")
        faults: dict[str, Callable[[Path], object]] = {
            "symlink_escape": lambda p: p.symlink_to(outside),
            "symlink_loop": lambda p: p.symlink_to(p),
            "oversize": lambda p: p.write_bytes(b"#" * (rl_toml.MAX_TOML_BYTES + 1)),
            "invalid_utf8": lambda p: p.write_bytes(b"\xff"),
        }
        for action, extra, filename in self._stage_targets():
            target = folder / filename
            original = target.read_bytes() if target.exists() else None
            for fault_name, build in faults.items():
                with self.subTest(action=action, extra=extra, fault=fault_name):
                    self._replace_toml(target, build)
                    with mock.patch.object(rl_runs, "run_tool") as run_tool:
                        reply = self.answer(action, {"folder": str(folder), **extra})
                    run_tool.assert_not_called()
                    self._assert_toml_refusal(reply, folder, filename)
            self._restore_toml(target, original)

    @unittest.skipUnless(sys.platform != "win32", "requires POSIX FIFO")
    def test_pre_run_fifo_is_refused_for_every_stage(self) -> None:
        folder = self._prepare_all_stages()
        for action, extra, filename in self._stage_targets():
            target = folder / filename
            original = target.read_bytes() if target.exists() else None
            with self.subTest(action=action, extra=extra):
                self._replace_toml(target, _mkfifo)
                with mock.patch.object(rl_runs, "run_tool") as run_tool:
                    reply = self.answer(action, {"folder": str(folder), **extra})
                run_tool.assert_not_called()
                self._assert_toml_refusal(reply, folder, filename)
            self._restore_toml(target, original)


if __name__ == "__main__":  # pragma: no cover - direct-invocation entry point
    unittest.main()
