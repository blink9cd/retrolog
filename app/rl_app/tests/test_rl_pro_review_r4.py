"""Regression tests for Round 4 and Round 5 Pro Review findings in `rl_app`."""

from __future__ import annotations

import contextlib
import hashlib
import shutil
import sys
import unittest
from collections.abc import Iterator
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import rl_run_fixtures as rf  # noqa: E402 - bootstraps every import below

import rl_lock  # noqa: E402 - on sys.path once fixtures are imported
import rl_review  # noqa: E402 - on sys.path once fixtures are imported

_SAMPLE_REVIEW = rf.REVIEW_SAMPLES / "review.json"
_SHA = hashlib.sha256(_SAMPLE_REVIEW.read_bytes()).hexdigest()


class TestRlProReviewR4(rf.RunCase):
    """Covers intra-project leaf symlink refusal in `rl_review._kept_file`."""

    def setUp(self) -> None:
        super().setUp()
        self.folder = self.project()
        (self.folder / "resolved-films").mkdir()
        shutil.copyfile(_SAMPLE_REVIEW, self.folder / "resolved-films" / "review.json")
        self.review_dir = self.folder / rl_review.REVIEW_DIR
        self.review_dir.mkdir()

    def test_refuses_intra_project_leaf_symlink_at_answers_file(self) -> None:
        decoy = self.folder / "decoy-answers.json"
        decoy.write_text('{"schema": 1, "answers": {}}', encoding="utf-8", newline="\n")
        answers_link = self.review_dir / f"answers-film-{_SHA[:12]}.json"
        answers_link.symlink_to(decoy)

        save_reply = self.answer(
            "review-save",
            {
                "folder": str(self.folder),
                "medium": "film",
                "sha": _SHA,
                "answers": {"film\u0000A\u0000f:1": {"skip": True}},
            },
        )
        self.assertEqual(save_reply["exit"], 2)
        self.assertIn("symbolic link", save_reply["report"])
        self.assertEqual(
            decoy.read_text(encoding="utf-8"), '{"schema": 1, "answers": {}}'
        )

        merge_reply = self.answer(
            "review-save",
            {
                "folder": str(self.folder),
                "medium": "film",
                "sha": _SHA,
                "answers": {"film\u0000A\u0000f:1": {"skip": True}},
                "merge": True,
            },
        )
        self.assertEqual(merge_reply["exit"], 2)
        self.assertIn("symbolic link", merge_reply["report"])

        load_reply = self.answer(
            "review-load",
            {"folder": str(self.folder), "medium": "film"},
        )
        self.assertEqual(load_reply["exit"], 2)
        self.assertIn("symbolic link", load_reply["report"])

        apply_reply = self.answer(
            "review-apply",
            {"folder": str(self.folder), "medium": "film", "from_saved": True},
        )
        self.assertEqual(apply_reply["exit"], 2)
        self.assertIn("symbolic link", apply_reply["report"])

    def test_refuses_intra_project_leaf_symlink_at_picks_file(self) -> None:
        decoy = self.folder / "decoy-picks.json"
        decoy.write_text('{"sentinel": true}', encoding="utf-8", newline="\n")
        picks_link = self.review_dir / f"picks-film-{_SHA[:12]}.json"
        picks_link.symlink_to(decoy)

        reply = self.answer(
            "review-apply",
            {
                "folder": str(self.folder),
                "medium": "film",
                "picks": {
                    "schema": 1,
                    "review_sha256": _SHA,
                    "picks": [],
                },
            },
        )
        self.assertEqual(reply["exit"], 2)
        self.assertIn("symbolic link", reply["report"])
        self.assertEqual(decoy.read_text(encoding="utf-8"), '{"sentinel": true}')

    def test_refuses_live_intra_project_symlink_at_overrides_toml(self) -> None:
        decoy = self.folder / "decoy-overrides.toml"
        decoy.write_text("schema = 1\n", encoding="utf-8", newline="\n")
        (self.folder / "overrides.toml").symlink_to(decoy)

        reply = self.answer(
            "review-apply",
            {
                "folder": str(self.folder),
                "medium": "film",
                "picks": {"schema": 1, "review_sha256": _SHA, "picks": []},
            },
        )
        self.assertEqual(reply["exit"], 2)
        self.assertIn("symbolic link", reply["report"])
        self.assertEqual(decoy.read_text(encoding="utf-8"), "schema = 1\n")
        self.assertFalse((self.review_dir / f"picks-film-{_SHA[:12]}.json").exists())

    def test_refuses_dangling_intra_project_symlink_at_overrides_toml(self) -> None:
        missing = self.folder / "missing-overrides.toml"
        (self.folder / "overrides.toml").symlink_to(missing)

        reply = self.answer(
            "review-apply",
            {
                "folder": str(self.folder),
                "medium": "film",
                "picks": {"schema": 1, "review_sha256": _SHA, "picks": []},
            },
        )
        self.assertEqual(reply["exit"], 2)
        self.assertIn("symbolic link", reply["report"])
        self.assertFalse(missing.exists())
        self.assertFalse((self.review_dir / f"picks-film-{_SHA[:12]}.json").exists())

    def test_refuses_symlinked_resolved_dir_in_review_actions(self) -> None:
        shutil.rmtree(self.folder / "resolved-films")
        alt_dir = self.folder / "alt-resolved"
        alt_dir.mkdir()
        shutil.copyfile(_SAMPLE_REVIEW, alt_dir / "review.json")
        (self.folder / "resolved-films").symlink_to(alt_dir, target_is_directory=True)

        load_reply = self.answer(
            "review-load",
            {"folder": str(self.folder), "medium": "film"},
        )
        self.assertEqual(load_reply["exit"], 2)
        self.assertIn("link elsewhere", load_reply["report"])

        apply_reply = self.answer(
            "review-apply",
            {
                "folder": str(self.folder),
                "medium": "film",
                "picks": {"schema": 1, "review_sha256": _SHA, "picks": []},
            },
        )
        self.assertEqual(apply_reply["exit"], 2)
        self.assertIn("link elsewhere", apply_reply["report"])

    def test_refuses_symlinked_review_json_leaf_in_review_actions(self) -> None:
        decoy = self.folder / "decoy-review.json"
        shutil.copyfile(_SAMPLE_REVIEW, decoy)
        review_json = self.folder / "resolved-films" / "review.json"
        review_json.unlink()
        review_json.symlink_to(decoy)

        load_reply = self.answer(
            "review-load",
            {"folder": str(self.folder), "medium": "film"},
        )
        self.assertEqual(load_reply["exit"], 2)
        self.assertIn("symbolic link", load_reply["report"])

        apply_reply = self.answer(
            "review-apply",
            {
                "folder": str(self.folder),
                "medium": "film",
                "picks": {"schema": 1, "review_sha256": _SHA, "picks": []},
            },
        )
        self.assertEqual(apply_reply["exit"], 2)
        self.assertIn("symbolic link", apply_reply["report"])

    def test_review_save_revalidates_kept_file_under_lock(self) -> None:
        decoy = self.folder / "decoy-locked.json"
        decoy.write_text('{"sentinel": true}', encoding="utf-8", newline="\n")
        answers_link = self.review_dir / f"answers-film-{_SHA[:12]}.json"
        real_held = rl_lock.held

        @contextlib.contextmanager
        def swap_then_hold(path: Path, timeout: float, message: str) -> Iterator[None]:
            with real_held(path, timeout, message):
                answers_link.symlink_to(decoy)
                yield

        with mock.patch.object(rl_review.rl_lock, "held", swap_then_hold):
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
        self.assertIn("symbolic link", reply["report"])
        self.assertEqual(decoy.read_text(encoding="utf-8"), '{"sentinel": true}')


if __name__ == "__main__":  # pragma: no cover - direct-invocation entry point
    unittest.main()
