"""Grouped suite: in-app `run-restore`, confirmation-gated `run-probe`, and `run-review-page`.

Entry point assumptions: run by the parent aggregator's `load_tests` hook; the
fixtures import puts every module on `sys.path`, so the file also runs alone.
"""

from __future__ import annotations

import json
import shutil
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import rl_run_fixtures as rf  # noqa: E402 - bootstraps every import below

import rl_bounds  # noqa: E402 - on sys.path once the fixtures are imported
import rl_lines  # noqa: E402 - same bootstrap
import rl_runs  # noqa: E402 - same bootstrap


class ToolsRunCase(rf.RunCase):
    """A project with Letterboxd account export and one round folder."""

    def setUp(self) -> None:
        super().setUp()
        self.folder = self.project()
        self.account = self.root / "current.zip"
        self.account.write_bytes(b"zip")
        self.backup = self.root / "backup.zip"
        self.backup.write_bytes(b"zip")
        data = json.loads((self.folder / "project.json").read_text("utf-8"))
        data["export"] = {"letterboxd": {"account": str(self.account)}}
        self.write_json(self.folder / "project.json", data)
        self.round_dir = self.folder / "export" / "letterboxd" / "round-001"
        self.round_dir.mkdir(parents=True)


class TestRunRestore(ToolsRunCase):
    """`run-restore` runs retrolog_restore with optional `--current` and returns restore.md."""

    def test_runs_restore_and_returns_bounded_markdown_and_rows(self) -> None:
        current_alt = self.root / "after-delete.zip"
        current_alt.write_bytes(b"zip2")

        def fake_run(tool: str, argv: list[str]) -> rl_runs.ToolRun:
            self.assertEqual(tool, "retrolog_restore")
            self.assertIn(str(self.backup), argv)
            self.assertIn(str(current_alt), argv)
            out = Path(argv[argv.index("--out") + 1])
            out.mkdir(parents=True, exist_ok=True)
            (out / "restore.md").write_text(
                "# Restore\n- Film A\n", encoding="utf-8", newline="\n"
            )
            (out / "letterboxd-restore.csv").write_text(
                "Title\nFilm A\n", encoding="utf-8", newline="\n"
            )
            return rl_runs.ToolRun(exit=0, stdout="restored: 1\n", stderr="")

        with mock.patch.object(rl_runs, "run_tool", side_effect=fake_run):
            reply = self.answer(
                "run-restore",
                {
                    "folder": str(self.folder),
                    "backup": str(self.backup),
                    "current": str(current_alt),
                },
            )
        self.assertEqual(reply["exit"], 0, reply["report"])
        result = reply["result"]
        self.assertEqual(result["outcome"], "clean")
        self.assertEqual(result["restore_md"], "# Restore\n- Film A\n")
        self.assertEqual(result["rows"], 1)
        self.assertEqual(result["out_dir"], "export/letterboxd/restore")
        self.assertFalse(result["truncated"])

    def test_restore_uses_project_account_when_current_omitted_and_handles_exit_1(
        self,
    ) -> None:
        def fake_run(tool: str, argv: list[str]) -> rl_runs.ToolRun:
            self.assertIn(str(self.account), argv)
            return rl_runs.ToolRun(exit=1, stdout="", stderr="nothing to restore\n")

        with mock.patch.object(rl_runs, "run_tool", side_effect=fake_run):
            reply = self.answer(
                "run-restore",
                {"folder": str(self.folder), "backup": str(self.backup)},
            )
        self.assertEqual(reply["exit"], 1)
        self.assertEqual(reply["result"]["restore_md"], "")
        self.assertIsNone(reply["result"]["rows"])

    def test_restore_refuses_bad_current_or_backup(self) -> None:
        for body in (
            {"folder": str(self.folder)},
            {"folder": str(self.folder), "backup": str(self.backup), "current": ""},
            {"folder": str(self.folder), "backup": str(self.backup), "current": 9},
        ):
            with self.subTest(body=body):
                self.assertEqual(self.answer("run-restore", body)["exit"], 2)


class TestRunProbe(ToolsRunCase):
    """`run-probe` requires confirmation for network runs and avoids report collisions."""

    def test_network_probe_requires_confirmation(self) -> None:
        with mock.patch.object(rl_runs, "run_tool") as run_tool:
            reply = self.answer(
                "run-probe",
                {"folder": str(self.folder), "round": "round-001"},
            )
        run_tool.assert_not_called()
        self.assertEqual(reply["exit"], 2)
        self.assertIn("confirm", reply["report"])

    def test_cache_only_runs_without_confirmation_and_picks_non_colliding_out(
        self,
    ) -> None:
        (self.folder / "export" / "letterboxd" / "probe-round-001.md").write_text(
            "old", encoding="utf-8", newline="\n"
        )
        seen_argv: list[str] = []

        def fake_run(tool: str, argv: list[str]) -> rl_runs.ToolRun:
            self.assertEqual(tool, "retrolog_probe")
            seen_argv.extend(argv)
            out = Path(argv[argv.index("--out") + 1])
            out.write_text("# Probe\nall present\n", encoding="utf-8", newline="\n")
            return rl_runs.ToolRun(exit=0, stdout="present: 1\n", stderr="")

        with mock.patch.object(rl_runs, "run_tool", side_effect=fake_run):
            reply = self.answer(
                "run-probe",
                {
                    "folder": str(self.folder),
                    "round": "round-001",
                    "cache_only": True,
                    "control_id": "19",
                },
            )
        self.assertEqual(reply["exit"], 0, reply["report"])
        self.assertIn("--cache-only", seen_argv)
        self.assertIn("--control-id=19", seen_argv)
        self.assertEqual(
            reply["result"]["report_path"], "export/letterboxd/probe-round-001-2.md"
        )
        self.assertEqual(reply["result"]["report_md"], "# Probe\nall present\n")

    def test_confirmed_refresh_probe_passes_refresh_and_refuses_bad_options(
        self,
    ) -> None:
        seen_argv: list[str] = []

        def fake_run(tool: str, argv: list[str]) -> rl_runs.ToolRun:
            seen_argv.extend(argv)
            return rl_runs.ToolRun(exit=1, stdout="missing: 1\n", stderr="")

        with mock.patch.object(rl_runs, "run_tool", side_effect=fake_run):
            reply = self.answer(
                "run-probe",
                {
                    "folder": str(self.folder),
                    "round": "round-001",
                    "refresh": True,
                    "confirmed": True,
                },
            )
        self.assertEqual(reply["exit"], 1)
        self.assertIn("--refresh", seen_argv)
        self.assertEqual(reply["result"]["outcome"], "written-with-items")

        for bad in (
            {"refresh": True, "cache_only": True, "confirmed": True},
            {"refresh": "yes", "confirmed": True},
            {"cache_only": "yes", "confirmed": True},
            {"confirmed": "yes"},
            {"control_id": "0123", "confirmed": True},
            {"control_id": "abc", "confirmed": True},
            {"control_id": 19, "confirmed": True},
        ):
            with self.subTest(bad=bad):
                resp = self.answer(
                    "run-probe",
                    {"folder": str(self.folder), "round": "round-001", **bad},
                )
                self.assertEqual(resp["exit"], 2)

    def test_next_probe_report_skips_existing_and_dangling_links(self) -> None:
        letterboxd = self.folder / "export" / "letterboxd"
        (letterboxd / "probe-round-001.md").write_bytes(b"a")
        (letterboxd / "probe-round-001-2.md").symlink_to(self.root / "missing-target")
        self.assertEqual(
            rl_lines.next_probe_report(letterboxd, "round-001"),
            "probe-round-001-3.md",
        )


class TestRunReviewPage(ToolsRunCase):
    """`run-review-page` generates `resolved-<medium>s/review.html` in-app."""

    def test_generates_standalone_review_page(self) -> None:
        resolved = self.folder / "resolved-films"
        resolved.mkdir()
        shutil.copyfile(rf.REVIEW_SAMPLES / "review.json", resolved / "review.json")
        reply = self.answer(
            "run-review-page", {"folder": str(self.folder), "medium": "film"}
        )
        self.assertEqual(reply["exit"], 0, reply["report"])
        self.assertEqual(reply["result"]["page"], "resolved-films/review.html")
        self.assertTrue(reply["result"]["page_exists"])
        self.assertTrue((resolved / "review.html").is_file())

    def test_refuses_bad_medium_or_symlink_output(self) -> None:
        bad = self.answer(
            "run-review-page", {"folder": str(self.folder), "medium": "music"}
        )
        self.assertEqual(bad["exit"], 2)
        resolved = self.folder / "resolved-books"
        resolved.mkdir()
        (resolved / "review.json").write_text("{}", encoding="utf-8", newline="\n")
        with mock.patch.object(
            rl_runs,
            "run_tool",
            return_value=rl_runs.ToolRun(exit=0, stdout="", stderr=""),
        ):
            (resolved / "review.html").symlink_to(self.root / "elsewhere.html")
            reply = self.answer(
                "run-review-page", {"folder": str(self.folder), "medium": "book"}
            )
        self.assertEqual(reply["exit"], 2)

    def test_refuses_symlink_or_non_regular_review_json_and_symlink_dir(self) -> None:
        outside = self.root / "outside-review.json"
        outside.write_text("{}", encoding="utf-8", newline="\n")
        resolved = self.folder / "resolved-films"
        resolved.mkdir()
        review_link = resolved / "review.json"
        review_link.symlink_to(outside)
        with mock.patch.object(rl_runs, "run_tool") as run_tool:
            sym_reply = self.answer(
                "run-review-page", {"folder": str(self.folder), "medium": "film"}
            )
        run_tool.assert_not_called()
        self.assertEqual(sym_reply["exit"], 2)
        self.assertIn("regular file", sym_reply["report"])

        review_link.unlink()
        review_link.mkdir()
        with mock.patch.object(rl_runs, "run_tool") as run_tool:
            dir_reply = self.answer(
                "run-review-page", {"folder": str(self.folder), "medium": "film"}
            )
        run_tool.assert_not_called()
        self.assertEqual(dir_reply["exit"], 2)

        review_link.rmdir()
        review_link.write_text("{}", encoding="utf-8", newline="\n")

        def swap_to_symlink(tool: str, argv: list[str]) -> rl_runs.ToolRun:
            review_link.unlink()
            review_link.symlink_to(outside)
            return rl_runs.ToolRun(exit=0, stdout="", stderr="")

        with mock.patch.object(rl_runs, "run_tool", side_effect=swap_to_symlink):
            swapped = self.answer(
                "run-review-page", {"folder": str(self.folder), "medium": "film"}
            )
        self.assertEqual(swapped["exit"], 2)
        self.assertIn("symbolic link", swapped["report"])

        # Symlinked resolved-books directory inside the project is refused.
        real_dir = self.folder / "other-books"
        real_dir.mkdir()
        (self.folder / "resolved-books").symlink_to(real_dir)
        with mock.patch.object(rl_runs, "run_tool") as run_tool:
            sym_dir_reply = self.answer(
                "run-review-page", {"folder": str(self.folder), "medium": "book"}
            )
        run_tool.assert_not_called()
        self.assertEqual(sym_dir_reply["exit"], 2)
        self.assertIn("link elsewhere", sym_dir_reply["report"])

    def test_report_cut_note_does_not_mention_terminal(self) -> None:
        self.assertNotIn("terminal", rl_bounds.REPORT_CUT_NOTE.lower())
        self.assertNotIn("command line", rl_bounds.REPORT_CUT_NOTE.lower())

    def test_bounded_markdown_csv_edge_cases_and_probe_exit_2(self) -> None:
        import rl_tools_run

        md = self.root / "restore.md"
        md.write_bytes(b"\xff\xfe")
        self.assertEqual(
            rl_tools_run._read_bounded_markdown(md, "restore.md"), ("", False, None)
        )
        md.write_bytes(b"abcdef")
        with mock.patch.object(rl_tools_run.rl_results, "MAX_RESULT_BYTES", 4):
            self.assertEqual(
                rl_tools_run._read_bounded_markdown(md, "restore.md"),
                ("", True, "restore.md"),
            )
            self.assertIsNone(rl_tools_run._csv_row_count(md))
        self.assertIsNone(rl_tools_run._csv_row_count(self.root / "missing.csv"))
        with mock.patch.object(
            rl_runs,
            "run_tool",
            return_value=rl_runs.ToolRun(exit=2, stdout="", stderr="failed\n"),
        ):
            probe = self.answer(
                "run-probe",
                {
                    "folder": str(self.folder),
                    "round": "round-001",
                    "cache_only": True,
                },
            )
        self.assertEqual(probe["exit"], 2)
        self.assertIsNone(probe["result"]["report_path"])


if __name__ == "__main__":  # pragma: no cover - direct-invocation entry point
    unittest.main()
