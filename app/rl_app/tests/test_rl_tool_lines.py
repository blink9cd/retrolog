"""Grouped suite: the probe and restore command lines, shown at the Letterboxd round.

The app never runs either tool: `command-line` only answers each line for the
operator to copy. Each argv is checked against the tool's own
parser, so a renamed or dropped option fails here rather than on the operator's
terminal.

Entry point assumptions: run by the parent aggregator's `load_tests` hook; the
fixtures import puts every module on `sys.path`, so the file also runs alone.
"""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

import rl_run_fixtures as rf  # noqa: E402 - bootstraps every import below

import rl_dispatch  # noqa: E402 - on sys.path once the fixtures are imported
import rl_runs  # noqa: E402 - same bootstrap


class ToolLineCase(rf.RunCase):
    """A project whose Letterboxd account export is chosen, outside the project."""

    def setUp(self) -> None:
        """Lay out the project and point Letterboxd at an invented account path."""
        super().setUp()
        self.folder = self.project()
        self.account = self.root / "export-after.zip"
        path = self.folder / "project.json"
        data = json.loads(path.read_text(encoding="utf-8"))
        data["export"] = {"letterboxd": {"account": str(self.account)}}
        self.write_json(path, data)

    def line(self, run: str, fields: object) -> dict[str, Any]:
        """The `command-line` envelope for `run` with `fields`."""
        return self.answer(
            "command-line", {"folder": str(self.folder), "run": run, "fields": fields}
        )

    def tool_args(self, envelope: dict[str, Any]) -> list[str]:
        """The tool's own argv: the line after the interpreter, -I, and the script."""
        argv: list[str] = envelope["result"]["argv"]
        return argv[3:]

    def assert_parses(self, tool: str, args: list[str]) -> None:
        """The tool's own parser accepts `args`."""
        parsed = rl_runs.tool_module(tool).build_parser().parse_args(args)
        self.assertIsNotNone(parsed)


class TestProbeLine(ToolLineCase):
    """Probe reads one round's files and writes its report beside the rounds."""

    def test_the_line_names_the_round_its_report_and_its_cache(self) -> None:
        envelope = self.line("probe", {"round": "round-002"})
        self.assertEqual(envelope["exit"], 0)
        self.assertTrue(envelope["result"]["argv"][2].endswith("retrolog_probe.py"))
        args = self.tool_args(envelope)
        letterboxd = self.folder / "export" / "letterboxd"
        self.assertEqual(
            args,
            [
                "--files",
                str(letterboxd / "round-002"),
                "--out",
                str(letterboxd / "probe-round-002.md"),
                "--cache",
                str(letterboxd / "probe-cache.json"),
            ],
        )
        self.assert_parses("retrolog_probe", args)

    def test_a_round_that_is_not_a_round_name_is_refused(self) -> None:
        for value in (None, "", "round-1", "../round-001", "round-001/x", 3):
            with self.subTest(round=value):
                envelope = self.line("probe", {"round": value})
                self.assertEqual(envelope["exit"], 2)
                self.assertIn("round must be a round's folder name", envelope["report"])

    def test_a_round_folder_that_leads_out_of_the_project_is_refused(self) -> None:
        letterboxd = self.folder / "export" / "letterboxd"
        letterboxd.mkdir(parents=True)
        (letterboxd / "round-003").symlink_to(self.root)
        envelope = self.line("probe", {"round": "round-003"})
        self.assertEqual(envelope["exit"], 2)


class TestRestoreLine(ToolLineCase):
    """Restore compares the operator's backup with the account export the round read."""

    def test_the_line_names_the_backup_the_account_and_the_restore_folder(
        self,
    ) -> None:
        backup = self.root / "export-before.zip"
        envelope = self.line("restore", {"backup": str(backup)})
        self.assertEqual(envelope["exit"], 0)
        self.assertTrue(envelope["result"]["argv"][2].endswith("retrolog_restore.py"))
        args = self.tool_args(envelope)
        out = self.folder / "export" / "letterboxd" / "restore"
        self.assertEqual(
            args,
            [
                "--backup",
                str(backup),
                "--current",
                str(self.account),
                "--out",
                str(out),
            ],
        )
        self.assert_parses("retrolog_restore", args)

    def test_a_relative_backup_is_read_against_the_project_folder(self) -> None:
        envelope = self.line("restore", {"backup": "backups/before.zip"})
        args = self.tool_args(envelope)
        self.assertEqual(args[1], str(self.folder / "backups" / "before.zip"))

    def test_a_missing_backup_is_refused(self) -> None:
        for fields in ({}, {"backup": ""}, {"backup": 7}):
            with self.subTest(fields=fields):
                envelope = self.line("restore", fields)
                self.assertEqual(envelope["exit"], 2)
                self.assertIn("choose the backup account export", envelope["report"])

    def test_no_account_export_chosen_is_refused(self) -> None:
        self.write_json(self.folder / "project.json", {"schema": 1, "lists": "lists"})
        envelope = self.line("restore", {"backup": "/backups/before.zip"})
        self.assertEqual(envelope["exit"], 2)
        self.assertIn("choose the letterboxd account export", envelope["report"])


class TestShownOnly(unittest.TestCase):
    """Neither line is an action the app runs: each is a command line only."""

    def test_probe_and_restore_have_lines_but_no_action(self) -> None:
        for name in ("probe", "restore"):
            with self.subTest(name=name):
                self.assertIn(name, rl_runs.COMMAND_LINES)
                self.assertNotIn(name, rl_dispatch.HANDLERS)
