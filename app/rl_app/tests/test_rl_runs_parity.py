"""Grouped suite: resolve `--cache-only`, `RETROLOG_CONTACT`, and symlink token guards.

Entry point assumptions: run by the parent aggregator's `load_tests` hook; the
fixtures import puts every module on `sys.path`, so the file also runs alone.
"""

from __future__ import annotations

import os
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import rl_run_fixtures as rf  # noqa: E402 - bootstraps every import below

import rl_runs  # noqa: E402 - on sys.path once the fixtures are imported


class TestResolveParity(rf.RunCase):
    """Parity options on survey/resolve runs and symlink refusal on the token."""

    def test_film_resolve_cache_only_skips_token_and_passes_contact_env(self) -> None:
        folder = self.project(
            survey={"no_convert": True, "max_file_mb": 10, "timeout": 30},
            resolve={"contact": "user@example.invalid", "timeout": 20},
        )
        self.resolve_inputs(folder)
        seen_argv: list[str] = []
        seen_contact: list[str | None] = []

        def fake_run(tool: str, argv: list[str]) -> rl_runs.ToolRun:
            self.assertEqual(tool, "retrolog_resolve")
            seen_argv.extend(argv)
            seen_contact.append(os.environ.get("RETROLOG_CONTACT"))
            return rl_runs.ToolRun(exit=0, stdout="", stderr="")

        with (
            mock.patch.dict(os.environ, {"RETROLOG_CONTACT": "prior@example.invalid"}),
            mock.patch.object(rl_runs, "run_tool", side_effect=fake_run),
        ):
            reply = self.answer(
                "run-resolve",
                {"folder": str(folder), "medium": "film", "cache_only": True},
            )
            restored = os.environ.get("RETROLOG_CONTACT")
        self.assertEqual(reply["exit"], 0, reply["report"])
        self.assertEqual(restored, "prior@example.invalid")
        with (
            mock.patch.dict(os.environ, {}, clear=False),
            mock.patch.object(rl_runs, "run_tool", side_effect=fake_run),
        ):
            os.environ.pop("RETROLOG_CONTACT", None)
            reply_unset = self.answer(
                "run-resolve",
                {"folder": str(folder), "medium": "film", "cache_only": True},
            )
            still_unset = "RETROLOG_CONTACT" not in os.environ
        self.assertEqual(reply_unset["exit"], 0, reply_unset["report"])
        self.assertTrue(still_unset)
        self.assertIn("--cache-only", seen_argv)
        self.assertIn("--timeout=20", seen_argv)
        self.assertEqual(seen_contact, ["user@example.invalid", "user@example.invalid"])
        self.assertNotIn("RETROLOG_CONTACT", os.environ)
        survey_line = self.answer(
            "command-line", {"folder": str(folder), "run": "run-survey"}
        )
        self.assertIn("--no-convert", survey_line["result"]["argv"])
        self.assertIn("--max-file-mb=10", survey_line["result"]["argv"])
        self.assertIn("--timeout=30", survey_line["result"]["argv"])

    def test_line_validators_and_review_apply_overrides_refusal(self) -> None:
        import shutil

        import rl_errors
        import rl_lines
        import rl_project

        folder = self.project(survey={"no_convert": "yes"})
        proj = rl_project.open_project(folder)
        with self.assertRaises(rl_errors.RequestError):
            rl_lines.survey_line(proj, {})
        folder_ok = self.project("ok-lines")
        proj_ok = rl_project.open_project(folder_ok)
        for bad_fields in (
            {"medium": "film", "refresh": "yes"},
            {"medium": "film", "refresh": True, "cache_only": True},
        ):
            with self.assertRaises(rl_errors.RequestError):
                rl_lines.resolve_line(proj_ok, bad_fields)
        for bad_probe in (
            {"round": "round-001", "out_name": "../evil.md"},
            {"round": "round-001", "refresh": True, "cache_only": True},
            {"round": "round-001", "control_id": "012"},
        ):
            with self.assertRaises(rl_errors.RequestError):
                rl_lines.probe_line(proj_ok, bad_probe)

        resolved = folder_ok / "resolved-films"
        resolved.mkdir()
        shutil.copyfile(rf.REVIEW_SAMPLES / "review.json", resolved / "review.json")
        (folder_ok / "overrides.toml").write_bytes(b"schema = 9\n")
        refused = self.answer(
            "review-apply",
            {"folder": str(folder_ok), "medium": "film", "picks": {"picks": []}},
        )
        self.assertEqual(refused["exit"], 2)
        self.assertEqual(refused["result"]["toml_error"]["file"], "overrides.toml")

    def test_resolve_contact_control_char_and_symlink_token_are_refused(self) -> None:
        folder = self.project(resolve={"contact": "bad\nline"})
        reply = self.answer("run-resolve", {"folder": str(folder), "medium": "book"})
        self.assertEqual(reply["exit"], 2)
        self.assertIn("resolve.contact", reply["report"])
        with mock.patch.object(rl_runs.rl_token, "token_is_symlink", return_value=True):
            folder2 = self.project("p-sym")
            self.resolve_inputs(folder2)
            sym_reply = self.answer(
                "run-resolve", {"folder": str(folder2), "medium": "film"}
            )
        self.assertEqual(sym_reply["exit"], 2)
        self.assertIn("symbolic link", sym_reply["report"])

    def test_resolve_refuses_non_boolean_cache_only_before_token_check(self) -> None:
        folder = self.project("p-bool")
        self.resolve_inputs(folder)
        for bad in ("false", 1):
            with (
                self.subTest(cache_only=bad),
                mock.patch.object(rl_runs, "token_refusal") as token_refusal,
                mock.patch.object(rl_runs, "run_tool") as run_tool,
            ):
                reply = self.answer(
                    "run-resolve",
                    {"folder": str(folder), "medium": "film", "cache_only": bad},
                )
            token_refusal.assert_not_called()
            run_tool.assert_not_called()
            self.assertEqual(reply["exit"], 2)
            self.assertIn("cache_only must be true or false", reply["report"])
        with (
            mock.patch.object(rl_runs, "token_refusal") as token_refusal,
            mock.patch.object(rl_runs, "run_tool") as run_tool,
        ):
            refresh_reply = self.answer(
                "run-resolve",
                {"folder": str(folder), "medium": "film", "refresh": "true"},
            )
        token_refusal.assert_not_called()
        run_tool.assert_not_called()
        self.assertEqual(refresh_reply["exit"], 2)
        self.assertIn("refresh must be true or false", refresh_reply["report"])


if __name__ == "__main__":  # pragma: no cover - direct-invocation entry point
    unittest.main()
