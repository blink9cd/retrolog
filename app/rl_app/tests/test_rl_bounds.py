"""Grouped suite: the reply bounds, measured on the envelope's ASCII JSON.

Entry point assumptions: run by the parent aggregator's `load_tests` hook; the
fixtures import puts every module on `sys.path`, so the file also runs alone.
"""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import rl_fixtures as fx  # noqa: E402 - bootstraps every import below

import rl_bounds  # noqa: E402 - on sys.path once the fixtures are imported
import rl_envelope  # noqa: E402 - same bootstrap
import rl_project  # noqa: E402 - same bootstrap


class TestEncodedSize(unittest.TestCase):
    """The size is the escaped JSON text's, not the characters'."""

    def test_non_ascii_costs_its_escape(self) -> None:
        self.assertEqual(rl_bounds.encoded_size("a"), 3)
        self.assertEqual(rl_bounds.encoded_size("é"), 8)
        self.assertEqual(rl_bounds.encoded_size("\U0001f600"), 14)


class TestCutText(unittest.TestCase):
    """The longest prefix that fits, and whether anything was cut."""

    def test_text_that_fits_is_kept(self) -> None:
        self.assertEqual(rl_bounds.cut_text("abc", 5), ("abc", False))

    def test_text_past_the_budget_is_cut_to_fit(self) -> None:
        text = "abé\U0001f600cd" * 50
        for budget in (2, 3, 9, 10, 100, 333):
            with self.subTest(budget=budget):
                cut, was_cut = rl_bounds.cut_text(text, budget)
                self.assertTrue(was_cut)
                self.assertTrue(text.startswith(cut))
                self.assertLessEqual(rl_bounds.encoded_size(cut), budget)
                longer = text[: len(cut) + 1]
                self.assertGreater(rl_bounds.encoded_size(longer), budget)

    def test_the_search_spans_the_budget_not_the_text(self) -> None:
        # Every character encodes to at least one byte, so no prefix longer
        # than the budget can fit: the search starts there, whatever the length.
        text = "abc" * 1_000_000
        calls: list[int] = []
        real = rl_bounds.encoded_size

        def counting(value: object) -> int:
            calls.append(1)
            return real(value)

        with mock.patch.object(rl_bounds, "encoded_size", counting):
            cut, was_cut = rl_bounds.cut_text(text, 100)
        self.assertEqual((cut, was_cut), (text[:98], True))
        self.assertLessEqual(len(calls), (100).bit_length() + 2)


class TestCutList(unittest.TestCase):
    """The longest leading run of items that fits."""

    def test_a_list_that_fits_is_kept(self) -> None:
        self.assertEqual(rl_bounds.cut_list([1, 2], 100), ([1, 2], False))

    def test_a_list_past_the_budget_is_cut_to_fit(self) -> None:
        items: list[object] = [{"k": "v" * 10}] * 20
        kept, cut = rl_bounds.cut_list(items, 100)
        self.assertTrue(cut)
        self.assertLessEqual(rl_bounds.encoded_size(kept), 100)
        self.assertGreater(rl_bounds.encoded_size(items[: len(kept) + 1]), 100)


class TestBoundedReport(unittest.TestCase):
    """A report past its budget ends with the note and gives a warning."""

    def test_a_short_report_is_untouched(self) -> None:
        self.assertEqual(rl_bounds.bounded_report("rows: 1\n"), ("rows: 1\n", ()))

    def test_a_long_report_is_cut_with_a_note(self) -> None:
        report, warnings = rl_bounds.bounded_report("é" * rl_bounds.REPLY_CAP)
        self.assertTrue(report.endswith(rl_bounds.REPORT_CUT_NOTE))
        self.assertLessEqual(rl_bounds.encoded_size(report), rl_bounds.REPORT_BUDGET)
        self.assertEqual(len(warnings), 1)


class TestRefusalReason(unittest.TestCase):
    """Every refusal's reason is cut to its small budget, in one place."""

    def test_a_short_reason_is_untouched(self) -> None:
        self.assertEqual(rl_envelope.refused("no folder").report, "no folder\n")

    def test_a_huge_reason_is_cut_with_a_note(self) -> None:
        report = rl_envelope.refused("\u00e9" * rl_bounds.REPLY_CAP).report
        self.assertTrue(report.endswith(rl_bounds.REASON_CUT_NOTE + "\n"))
        self.assertLessEqual(rl_bounds.encoded_size(report), rl_bounds.REASON_BUDGET)


class TestWorstCase(unittest.TestCase):
    """The largest reply's budgets stay under the kit's cap with margin.

    A run carries the project, its report and one capped field; review-load the
    review data and its answers. Raising any one budget past the margin fails
    here, before any reply can reach the cap.
    """

    def test_every_largest_reply_fits_with_margin(self) -> None:
        bound = rl_bounds.REPLY_CAP * rl_bounds.WORST_CASE_SHARE
        for reply, size in rl_bounds.largest_replies().items():
            with self.subTest(reply=reply):
                self.assertLessEqual(size, bound)

    def test_the_run_replies_count_the_project_at_its_cap(self) -> None:
        self.assertEqual(rl_project.MAX_PROJECT_BYTES, rl_bounds.PROJECT_BUDGET)
        for family in ("run", "export"):
            with self.subTest(family=family):
                self.assertEqual(
                    rl_bounds.largest_replies()[family],
                    rl_bounds.PROJECT_BUDGET
                    + rl_bounds.REPORT_BUDGET
                    + rl_bounds.FIELD_BUDGET
                    + rl_bounds.ROUNDS_BUDGET
                    + rl_bounds.OVERHEAD_BUDGET,
                )

    def test_the_handover_replies_count_their_file_lists(self) -> None:
        budget = rl_bounds.HANDOVER_FILES_BUDGET
        largest = rl_bounds.largest_replies()
        self.assertEqual(
            largest["check-handover"], 2 * budget + rl_bounds.OVERHEAD_BUDGET
        )
        self.assertEqual(largest["record-handover"], budget + rl_bounds.OVERHEAD_BUDGET)

    def test_sync_window_budget_fits_max_project_and_rounds(self) -> None:
        self.assertEqual(rl_bounds.SYNC_WINDOW_BUDGET, 262_144)
        self.assertLessEqual(
            rl_bounds.PROJECT_BUDGET
            + rl_bounds.ROUNDS_BUDGET
            + rl_bounds.OVERHEAD_BUDGET,
            rl_bounds.SYNC_WINDOW_BUDGET,
        )


class TestProjectBound(fx.FolderCase):
    """A project too large for a reply is refused at open and at save."""

    def _big_project(self) -> Path:
        folder = self.sample_project()
        path = folder / "project.json"
        data = json.loads(path.read_text(encoding="utf-8"))
        # Non-ASCII, so the file is far smaller than the reply it would make.
        data["ticks"] = {"note": "\u00e9" * (rl_bounds.PROJECT_BUDGET // 4)}
        path.write_text(
            json.dumps(data, ensure_ascii=False), encoding="utf-8", newline="\n"
        )
        self.assertLess(path.stat().st_size, rl_bounds.PROJECT_BUDGET)
        return folder

    def test_open_refuses_a_project_too_large_for_a_reply(self) -> None:
        reply = fx.envelope_of("open-project", {"folder": str(self._big_project())})
        self.assertEqual(reply["exit"], 2)
        self.assertIn("too large to open", reply["report"])

    def test_save_refuses_a_project_too_large_for_a_reply(self) -> None:
        folder = self.sample_project()
        before = (folder / "project.json").read_bytes()
        project = json.loads(before)
        project["ticks"] = {"note": "\u00e9" * (rl_bounds.PROJECT_BUDGET // 4)}
        reply = fx.envelope_of(
            "save-project", {"folder": str(folder), "project": project}
        )
        self.assertEqual(reply["exit"], 2)
        self.assertIn("too large to save", reply["report"])
        self.assertEqual((folder / "project.json").read_bytes(), before)

    def test_a_project_at_the_bound_still_opens(self) -> None:
        folder = self.sample_project()
        reply = fx.envelope_of("open-project", {"folder": str(folder)})
        self.assertEqual(reply["exit"], 0)
        self.assertLess(
            rl_bounds.encoded_size(reply["result"]["project"]),
            rl_project.MAX_PROJECT_BYTES,
        )


if __name__ == "__main__":  # pragma: no cover - direct-invocation entry point
    unittest.main()
