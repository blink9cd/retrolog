"""Grouped suite: merged-answers budget enforcement in `review-save`.

Entry point assumptions: run by the parent aggregator's `load_tests` hook; the
fixtures import puts every module on `sys.path`, so the file also runs alone.
"""

from __future__ import annotations

import hashlib
import json
import shutil
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import rl_run_fixtures as rf  # noqa: E402 - bootstraps every import below

import rl_bounds  # noqa: E402 - on sys.path once the fixtures are imported

_SAMPLE_REVIEW = rf.REVIEW_SAMPLES / "review.json"
_SHA = hashlib.sha256(_SAMPLE_REVIEW.read_bytes()).hexdigest()


class TestMergedAnswersBudget(rf.RunCase):
    """`review-save` with `merge=True` enforces `ANSWERS_BUDGET` on the merged result."""

    def setUp(self) -> None:
        """Lay out a project with the sample film review."""
        super().setUp()
        self.folder = self.project()
        (self.folder / "resolved-films").mkdir()
        shutil.copyfile(_SAMPLE_REVIEW, self.folder / "resolved-films" / "review.json")

    def test_merge_save_refuses_when_merged_answers_exceed_budget(self) -> None:
        half = {"a" * (rl_bounds.ANSWERS_BUDGET * 3 // 5): {"skip": True}}
        first = self.answer(
            "review-save",
            {
                "folder": str(self.folder),
                "medium": "film",
                "sha": _SHA,
                "answers": half,
                "merge": True,
            },
        )
        self.assertEqual(first["exit"], 0, first["report"])
        answers_path = self.folder / "review" / f"answers-film-{_SHA[:12]}.json"
        before_bytes = answers_path.read_bytes()

        second_delta = {"b" * (rl_bounds.ANSWERS_BUDGET * 3 // 5): {"skip": True}}
        second = self.answer(
            "review-save",
            {
                "folder": str(self.folder),
                "medium": "film",
                "sha": _SHA,
                "answers": second_delta,
                "merge": True,
            },
        )
        self.assertEqual(second["exit"], 2)
        self.assertIn("nothing was saved", second["report"])
        self.assertEqual(answers_path.read_bytes(), before_bytes)
        self.assertEqual(json.loads(before_bytes)["answers"], half)

    def test_merge_save_within_budget_merges_and_persists(self) -> None:
        first = self.answer(
            "review-save",
            {
                "folder": str(self.folder),
                "medium": "film",
                "sha": _SHA,
                "answers": {"k1": {"skip": True}},
                "merge": True,
            },
        )
        self.assertEqual(first["exit"], 0, first["report"])
        second = self.answer(
            "review-save",
            {
                "folder": str(self.folder),
                "medium": "film",
                "sha": _SHA,
                "answers": {"k2": {"unresolvable": True}},
                "merge": True,
            },
        )
        self.assertEqual(second["exit"], 0, second["report"])
        answers_path = self.folder / "review" / f"answers-film-{_SHA[:12]}.json"
        self.assertEqual(
            json.loads(answers_path.read_text(encoding="utf-8"))["answers"],
            {"k1": {"skip": True}, "k2": {"unresolvable": True}},
        )


if __name__ == "__main__":  # pragma: no cover - direct-invocation entry point
    unittest.main()
