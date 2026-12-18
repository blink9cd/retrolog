"""Grouped suite: a review too large for the pane, and its runnable page line.

`review-load` refuses a review too large for one reply; the refusal names the
review tool's standalone page and says whether it exists yet, and `command-line`
answers the runnable `--mode page` line that writes it, which the pane offers
with Copy. Show in Finder is offered only once the page exists.

Entry point assumptions: run by the parent aggregator's `load_tests` hook; the
fixtures import puts every module on `sys.path`, so the file also runs alone.
"""

from __future__ import annotations

import shutil
import subprocess
import sys
import unittest
from pathlib import Path
from typing import Any
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import rl_run_fixtures as rf  # noqa: E402 - bootstraps every import below

import rl_bounds  # noqa: E402 - on sys.path once the fixtures are imported
import rl_tools  # noqa: E402 - same bootstrap

#: How long the live page run may take before the test fails, in seconds.
_RUN_TIMEOUT = 60


class ReviewPageCase(rf.RunCase):
    """A project whose film resolve wrote the review sample."""

    def setUp(self) -> None:
        """Lay out the project and its review."""
        super().setUp()
        self.folder = self.project()
        self.resolved = self.folder / "resolved-films"
        self.resolved.mkdir()
        shutil.copyfile(
            rf.REVIEW_SAMPLES / "review.json", self.resolved / "review.json"
        )

    def load_too_large(self) -> dict[str, Any]:
        """The `review-load` envelope with the pane's budget made tiny."""
        with mock.patch.object(rl_bounds, "REVIEW_BUDGET", 64):
            return self.answer(
                "review-load", {"folder": str(self.folder), "medium": "film"}
            )

    def page_line(self, medium: str = "film") -> dict[str, Any]:
        """The `command-line` envelope for the medium's review page."""
        return self.answer(
            "command-line",
            {
                "folder": str(self.folder),
                "run": "review-page",
                "fields": {"medium": medium},
            },
        )


class TestTooLargeRefusal(ReviewPageCase):
    """The refusal names the page and whether it exists yet."""

    def test_the_refusal_says_the_page_is_not_written_yet(self) -> None:
        reply = self.load_too_large()
        self.assertEqual(reply["exit"], 2)
        self.assertEqual(
            reply["result"],
            {
                "medium": "film",
                "page": "resolved-films/review.html",
                "page_exists": False,
            },
        )
        self.assertIn("standalone", reply["report"])

    def test_the_refusal_says_so_once_the_page_exists(self) -> None:
        (self.resolved / "review.html").write_bytes(b"<p>page</p>")
        self.assertTrue(self.load_too_large()["result"]["page_exists"])

    def test_a_page_that_is_a_link_or_folder_does_not_count(self) -> None:
        page = self.resolved / "review.html"
        page.mkdir()
        self.assertFalse(self.load_too_large()["result"]["page_exists"])
        page.rmdir()
        (self.resolved / "elsewhere.html").write_bytes(b"<p>page</p>")
        page.symlink_to(self.resolved / "elsewhere.html")
        self.assertFalse(self.load_too_large()["result"]["page_exists"])


class TestPageLine(ReviewPageCase):
    """`command-line` answers the runnable line that writes the page."""

    def test_the_line_names_the_interpreter_the_tool_and_both_files(self) -> None:
        reply = self.page_line()
        self.assertEqual(reply["exit"], 0, reply["report"])
        script = rl_tools.TOOLS / "retrolog_review" / "retrolog_review.py"
        self.assertEqual(
            reply["result"]["argv"],
            [
                sys.executable,
                "-I",
                str(script),
                "--mode",
                "page",
                "--review",
                str(self.resolved / "review.json"),
                "--out",
                str(self.resolved / "review.html"),
            ],
        )

    def test_the_medium_must_be_film_or_book(self) -> None:
        reply = self.page_line("music")
        self.assertEqual(reply["exit"], 2)
        self.assertIn("medium must be one of film, book", reply["report"])

    def test_the_line_runs_as_answered_and_writes_the_page(self) -> None:
        argv = self.page_line()["result"]["argv"]
        log = self.root / "page-run.log"
        with log.open("wb") as sink:
            done = subprocess.run(  # reliability: ignore[RL005] stdout and stderr are a file, not a pipe, so no grandchild can hold the timeout open
                argv, stdout=sink, stderr=sink, timeout=_RUN_TIMEOUT, check=False
            )
        self.assertEqual(done.returncode, 0, log.read_text("utf-8", "replace"))
        self.assertTrue((self.resolved / "review.html").is_file())
        self.assertTrue(self.load_too_large()["result"]["page_exists"])


if __name__ == "__main__":  # pragma: no cover - direct-invocation entry point
    unittest.main()
