"""Regression tests for Round 2 Pro Review findings in `rl_app`."""

from __future__ import annotations

import hashlib
import json
import shutil
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import rl_run_fixtures as rf  # noqa: E402 - bootstraps every import below

import rl_bounds  # noqa: E402 - on sys.path once fixtures are imported
import rl_errors  # noqa: E402 - same bootstrap
import rl_export_review  # noqa: E402 - same bootstrap
import rl_files  # noqa: E402 - same bootstrap
import rl_handover_log  # noqa: E402 - same bootstrap
import rl_project  # noqa: E402 - same bootstrap
import rl_review  # noqa: E402 - same bootstrap

_SAMPLE_REVIEW = rf.REVIEW_SAMPLES / "review.json"
_SHA = hashlib.sha256(_SAMPLE_REVIEW.read_bytes()).hexdigest()


class TestRlProReviewR2(rf.RunCase):
    """Covers review schema checks, symlink refusal, export-review budgets, and bounded reads."""

    def setUp(self) -> None:
        super().setUp()
        self.folder = self.project()
        (self.folder / "resolved-films").mkdir()
        shutil.copyfile(_SAMPLE_REVIEW, self.folder / "resolved-films" / "review.json")

    def test_review_schema_validation_and_apply_from_saved_strict(self) -> None:
        review_dir = self.folder / rl_review.REVIEW_DIR
        review_dir.mkdir()
        answers_path = review_dir / f"answers-film-{_SHA[:12]}.json"

        # Non-int or wrong schema rejected by both strict and raw readers.
        for bad_schema in (True, 1.0, 2, "1", None):
            answers_path.write_text(
                json.dumps(
                    {
                        "schema": bad_schema,
                        "review_sha256": _SHA,
                        "answers": {},
                    }
                ),
                encoding="utf-8",
                newline="\n",
            )
            self.assertIsNone(rl_review._raw_saved_answers(answers_path, _SHA))
            with self.assertRaises(rl_errors.RequestError):
                rl_review._load_saved_answers_strict(answers_path, _SHA)

        # review_apply with from_saved=True refuses corrupt saved answers.
        answers_path.write_text("{corrupt", encoding="utf-8", newline="\n")
        reply = self.answer(
            "review-apply",
            {"folder": str(self.folder), "medium": "film", "from_saved": True},
        )
        self.assertEqual(reply["exit"], 2)
        self.assertIn("unreadable or malformed", reply["report"])

    def test_review_save_rejects_symlinked_review_dir(self) -> None:
        sibling = self.folder / "other-review"
        sibling.mkdir()
        (self.folder / rl_review.REVIEW_DIR).symlink_to(
            sibling, target_is_directory=True
        )
        reply = self.answer(
            "review-save",
            {
                "folder": str(self.folder),
                "medium": "film",
                "sha": _SHA,
                "answers": {"film\u0000A\u0000f:1": {"skip": True}},
            },
        )
        self.assertEqual(reply["exit"], 2)
        self.assertIn("link elsewhere", reply["report"])

    def test_export_review_preview_fit_fallback_and_budget_partitioning(self) -> None:
        round_dir = self.folder / "export" / "letterboxd" / "round-001"
        round_dir.mkdir(parents=True)
        # Single entry with huge extra payload hits minimal fallback in _fit_entry
        # and is still returned (not dropped to empty) by preview_entries.
        huge_entry: dict[str, object] = {
            "kind": "held-ambiguous",
            "title": "Big Extra Film",
            "rows": ["f.txt:1"],
            "detail": "ok",
            "error": True,
            "extra_blob": "z" * (rl_bounds.EXPORT_REVIEW_BUDGET + 2048),
        }
        (round_dir / "review.json").write_text(
            json.dumps({"entries": [huge_entry]}), encoding="utf-8", newline="\n"
        )
        preview, cut = rl_export_review.preview_entries(round_dir)
        self.assertTrue(cut)
        self.assertEqual(len(preview), 1)
        self.assertNotIn("extra_blob", preview[0])
        self.assertIn("entry truncated; see", str(preview[0]["detail"]))
        self.assertLessEqual(
            rl_bounds.encoded_size(preview[0]), rl_export_review._MAX_ENTRY_BYTES
        )

        # Multiple medium entries exceeding EXPORT_REVIEW_BUDGET partition across pages
        # so every entry remains reachable via pagination.
        entries = [
            {
                "kind": "held-ambiguous",
                "title": f"Film {idx}",
                "rows": [f"f.txt:{idx}"],
                "detail": "d" * 200,
                "error": True,
            }
            for idx in range(5)
        ]
        (round_dir / "review.json").write_text(
            json.dumps({"entries": entries}), encoding="utf-8", newline="\n"
        )
        with mock.patch.object(rl_bounds, "EXPORT_REVIEW_BUDGET", 400):
            page1 = self.answer(
                "read-export-review",
                {
                    "folder": str(self.folder),
                    "service": "letterboxd",
                    "round": "round-001",
                    "page": 1,
                    "page_size": 50,
                },
            )
            page5 = self.answer(
                "read-export-review",
                {
                    "folder": str(self.folder),
                    "service": "letterboxd",
                    "round": "round-001",
                    "page": 5,
                    "page_size": 50,
                },
            )
        self.assertEqual(page1["exit"], 0)
        self.assertEqual(page1["result"]["total_pages"], 5)
        self.assertEqual(len(page1["result"]["entries"]), 1)
        self.assertEqual(page5["exit"], 0)
        self.assertEqual(len(page5["result"]["entries"]), 1)
        self.assertEqual(page5["result"]["entries"][0]["title"], "Film 4")

        # Empty review.json still produces a single empty page.
        (round_dir / "review.json").write_text(
            json.dumps({"entries": []}), encoding="utf-8", newline="\n"
        )
        empty = self.answer(
            "read-export-review",
            {
                "folder": str(self.folder),
                "service": "letterboxd",
                "round": "round-001",
            },
        )
        self.assertEqual(empty["exit"], 0)
        self.assertEqual(empty["result"]["total_pages"], 1)
        self.assertEqual(empty["result"]["entries"], [])

    def test_read_log_and_read_project_file_pass_follow_symlinks_false(self) -> None:
        proj = rl_project.open_project(self.folder)
        (self.folder / rl_handover_log.LOG_FILE).write_text(
            "[]", encoding="utf-8", newline="\n"
        )
        seen: list[bool] = []
        real_read = rl_files.read_regular_bounded

        def _capture(
            path: Path, max_bytes: int, *, follow_symlinks: bool = False
        ) -> bytes:
            seen.append(follow_symlinks)
            return real_read(path, max_bytes, follow_symlinks=follow_symlinks)

        with mock.patch.object(rl_files, "read_regular_bounded", side_effect=_capture):
            rl_handover_log.read_log(proj)
            rl_project.read_project_file(self.folder / rl_project.PROJECT_FILE)
        self.assertEqual(seen, [False, False])


if __name__ == "__main__":  # pragma: no cover - direct-invocation entry point
    unittest.main()
