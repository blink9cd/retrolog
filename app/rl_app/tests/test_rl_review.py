"""Grouped suite: the review pane's load, autosave and apply, on the review tool's samples.

Entry point assumptions: run by the parent aggregator's `load_tests` hook; the
fixtures import puts every module on `sys.path`, so the file also runs alone.
"""

from __future__ import annotations

import hashlib
import json
import re
import shutil
import sys
import unittest
from pathlib import Path
from typing import Any
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import rl_run_fixtures as rf  # noqa: E402 - bootstraps every import below

import rl_bounds  # noqa: E402 - on sys.path once the fixtures are imported
import rl_review  # noqa: E402 - same bootstrap

#: The review sample's own digest, which its picks carry.
_SAMPLE_REVIEW = rf.REVIEW_SAMPLES / "review.json"
_SHA = hashlib.sha256(_SAMPLE_REVIEW.read_bytes()).hexdigest()

#: The summary line the review tool prints for a first apply.
_SUMMARY = re.compile(
    r"(\d+) overrides? (?:written|appended) for \d+ picks?, (\d+) kept, (\d+) undecided"
)


class ReviewCase(rf.RunCase):
    """A project whose film resolve wrote the review sample."""

    def setUp(self) -> None:
        """Lay out the project and its review."""
        super().setUp()
        self.folder = self.project()
        (self.folder / "resolved-films").mkdir()
        shutil.copyfile(_SAMPLE_REVIEW, self.folder / "resolved-films" / "review.json")

    def picks(self, name: str) -> dict[str, Any]:
        """One of the review sample's picks files."""
        value: dict[str, Any] = json.loads(
            (rf.REVIEW_SAMPLES / name).read_text(encoding="utf-8")
        )
        return value

    def apply(self, picks: object, medium: str = "film") -> dict[str, Any]:
        """The `review-apply` envelope."""
        return self.answer(
            "review-apply",
            {"folder": str(self.folder), "medium": medium, "picks": picks},
        )


class TestLoadAndSave(ReviewCase):
    """The review's page data, its digest, and the answers kept for that digest."""

    def test_load_before_any_answers(self) -> None:
        reply = self.answer(
            "review-load", {"folder": str(self.folder), "medium": "film"}
        )
        result = reply["result"]
        self.assertEqual(reply["exit"], 0)
        self.assertEqual(result["sha"], _SHA)
        self.assertEqual(result["review"]["review_sha256"], _SHA)
        self.assertGreater(len(result["review"]["entries"]), 0)
        self.assertIsNone(result["answers"])

    def test_saved_answers_come_back_for_the_same_review(self) -> None:
        answers = {"film\u0000Placeholder Film Two": {"tmdb_id": "1000005"}}
        saved = self.answer(
            "review-save",
            {
                "folder": str(self.folder),
                "medium": "film",
                "sha": _SHA,
                "answers": answers,
            },
        )
        self.assertEqual((saved["exit"], saved["result"]), (0, {}))
        path = self.folder / "review" / f"answers-film-{_SHA[:12]}.json"
        self.assertEqual(json.loads(path.read_text())["answers"], answers)
        loaded = self.answer(
            "review-load", {"folder": str(self.folder), "medium": "film"}
        )
        self.assertEqual(loaded["result"]["answers"], answers)

    def test_answers_saved_against_another_review_are_not_loaded(self) -> None:
        self.answer(
            "review-save",
            {
                "folder": str(self.folder),
                "medium": "film",
                "sha": "a" * 64,
                "answers": {},
            },
        )
        loaded = self.answer(
            "review-load", {"folder": str(self.folder), "medium": "film"}
        )
        self.assertIsNone(loaded["result"]["answers"])

    def test_an_answers_file_of_another_shape_is_not_loaded(self) -> None:
        review = self.folder / "review"
        review.mkdir()
        (review / f"answers-film-{_SHA[:12]}.json").write_text(
            "[]", encoding="utf-8", newline="\n"
        )
        loaded = self.answer(
            "review-load", {"folder": str(self.folder), "medium": "film"}
        )
        self.assertIsNone(loaded["result"]["answers"])

    def test_answers_too_large_for_a_reply_are_refused_and_never_loaded(
        self,
    ) -> None:
        big = {"\u00e9" * (rl_bounds.ANSWERS_BUDGET // 4): {"skip": True}}
        reply = self.answer(
            "review-save",
            {"folder": str(self.folder), "medium": "film", "sha": _SHA, "answers": big},
        )
        self.assertEqual(reply["exit"], 2)
        self.assertIn("nothing was saved", reply["report"])
        review = self.folder / "review"
        review.mkdir()
        self.write_json(
            review / f"answers-film-{_SHA[:12]}.json",
            {"schema": 1, "review_sha256": _SHA, "answers": big},
        )
        loaded = self.answer(
            "review-load", {"folder": str(self.folder), "medium": "film"}
        )
        self.assertIsNone(loaded["result"]["answers"])

    def test_a_huge_unknown_key_is_quoted_within_the_reason_budget(self) -> None:
        path = self.folder / "resolved-films" / "review.json"
        review = json.loads(path.read_text(encoding="utf-8"))
        review["entries"][0]["\u00e9" * rl_bounds.REPLY_CAP] = 1
        self.write_json(path, review)
        reply = self.answer(
            "review-load", {"folder": str(self.folder), "medium": "film"}
        )
        self.assertEqual(reply["exit"], 2)
        self.assertIn("unknown key", reply["report"])
        self.assertLessEqual(
            rl_bounds.encoded_size(reply["report"]), rl_bounds.REASON_BUDGET
        )

    def test_answers_that_are_not_an_object_are_not_loaded(self) -> None:
        review = self.folder / "review"
        review.mkdir()
        self.write_json(
            review / f"answers-film-{_SHA[:12]}.json",
            {"schema": 1, "review_sha256": _SHA, "answers": []},
        )
        loaded = self.answer(
            "review-load", {"folder": str(self.folder), "medium": "film"}
        )
        self.assertIsNone(loaded["result"]["answers"])

    def test_save_refuses_a_bad_digest_or_answers(self) -> None:
        for sha, answers in (("ABC", {}), (_SHA.upper(), {}), (_SHA, [1]), (7, {})):
            with self.subTest(sha=sha, answers=answers):
                reply = self.answer(
                    "review-save",
                    {
                        "folder": str(self.folder),
                        "medium": "film",
                        "sha": sha,
                        "answers": answers,
                    },
                )
                self.assertEqual(reply["exit"], 2)
        self.assertFalse((self.folder / "review").exists())

    def test_a_review_over_the_cap_is_refused(self) -> None:
        with mock.patch.object(rl_review, "MAX_REVIEW_BYTES", 16):
            reply = self.answer(
                "review-load", {"folder": str(self.folder), "medium": "film"}
            )
        self.assertEqual(reply["exit"], 2)
        self.assertIn("over 16 bytes", reply["report"])

    def test_a_review_too_large_for_the_pane_is_refused_never_cut(self) -> None:
        with mock.patch.object(rl_bounds, "REVIEW_BUDGET", 64):
            reply = self.answer(
                "review-load", {"folder": str(self.folder), "medium": "film"}
            )
        self.assertEqual(reply["exit"], 2)
        self.assertNotIn("review", reply["result"])
        self.assertIn("resolved-films/review.html", reply["report"])
        self.assertIn("standalone", reply["report"])

    def test_load_with_no_review_yet_is_refused(self) -> None:
        reply = self.answer(
            "review-load", {"folder": str(self.folder), "medium": "book"}
        )
        self.assertEqual(reply["exit"], 2)
        self.assertIn("run resolve", reply["report"])

    def test_load_refuses_a_review_the_tool_refuses(self) -> None:
        for data in (b"{", b"{}"):
            with self.subTest(data=data):
                (self.folder / "resolved-films" / "review.json").write_bytes(data)
                reply = self.answer(
                    "review-load", {"folder": str(self.folder), "medium": "film"}
                )
                self.assertEqual(reply["exit"], 2)
                self.assertIn("review.json", reply["report"])


class TestApply(ReviewCase):
    """`--out` the first time, `--append-to` every time after; counts from the picks."""

    def _counts(self, report: str) -> tuple[int, int, int]:
        match = _SUMMARY.search(report)
        assert match is not None, report
        written, kept, undecided = (int(group) for group in match.groups())
        return written, kept, undecided

    def test_the_first_apply_writes_then_later_ones_append(self) -> None:
        first = self.apply(self.picks("picks.example.json"))
        result = first["result"]
        self.assertEqual((first["exit"], result["outcome"]), (0, "clean"), first)
        self.assertIn("written for", first["report"])
        self.assertEqual(
            (result["written"], result["kept"], result["undecided"]),
            self._counts(first["report"]),
        )
        overrides = self.folder / "overrides.toml"
        expected = rf.REVIEW_SAMPLES / "expected"
        self.assertEqual(
            overrides.read_bytes(), (expected / "overrides.toml").read_bytes()
        )
        picks_file = self.folder / "review" / f"picks-film-{_SHA[:12]}.json"
        self.assertEqual(
            json.loads(picks_file.read_text()), self.picks("picks.example.json")
        )
        self.assertEqual(
            result["inputs"]["overrides.toml"],
            hashlib.sha256(overrides.read_bytes()).hexdigest(),
        )
        second = self.apply(self.picks("picks.round-2.json"))
        self.assertEqual(second["exit"], 0, second)
        self.assertIn("appended for", second["report"])
        self.assertEqual(
            overrides.read_bytes(), (expected / "overrides-round-2.toml").read_bytes()
        )

    def test_picks_made_against_another_review_are_refused(self) -> None:
        picks = self.picks("picks.example.json")
        picks["review_sha256"] = "b" * 64
        reply = self.apply(picks)
        result = reply["result"]
        self.assertEqual((reply["exit"], result["outcome"]), (1, "refused"))
        self.assertIsNone(result["written"])
        self.assertFalse((self.folder / "overrides.toml").exists())

    def test_picks_that_are_not_an_object_are_refused_before_a_run(self) -> None:
        reply = self.apply([1])
        self.assertEqual(reply["exit"], 2)
        self.assertIn("picks", reply["report"])
        self.assertFalse((self.folder / "review").exists())

    def test_apply_with_no_review_is_refused(self) -> None:
        reply = self.apply(self.picks("picks.example.json"), medium="book")
        self.assertEqual(reply["exit"], 2)
        self.assertIn("run resolve", reply["report"])

    def test_apply_from_saved_builds_picks_across_all_pages(self) -> None:
        loaded = self.answer(
            "review-load",
            {"folder": str(self.folder), "medium": "film", "page": 1, "page_size": 1},
        )
        self.assertEqual(loaded["exit"], 0, loaded["report"])
        entry0 = loaded["result"]["review"]["entries"][0]
        key0 = "\u0000".join([entry0["medium"], entry0["title"], entry0["rows"][0]])
        save1 = self.answer(
            "review-save",
            {
                "folder": str(self.folder),
                "medium": "film",
                "sha": _SHA,
                "answers": {key0: {"skip": True}},
                "merge": True,
            },
        )
        self.assertEqual(save1["exit"], 0, save1["report"])
        # A cleared (None) answer on another entry must be skipped, not written as null.
        loaded2 = self.answer(
            "review-load",
            {"folder": str(self.folder), "medium": "film", "page": 2, "page_size": 1},
        )
        entry1 = loaded2["result"]["review"]["entries"][0]
        key1 = "\u0000".join([entry1["medium"], entry1["title"], entry1["rows"][0]])
        save2 = self.answer(
            "review-save",
            {
                "folder": str(self.folder),
                "medium": "film",
                "sha": _SHA,
                "answers": {key1: None},
                "merge": True,
            },
        )
        self.assertEqual(save2["exit"], 0, save2["report"])
        reply = self.answer(
            "review-apply",
            {"folder": str(self.folder), "medium": "film", "from_saved": True},
        )
        self.assertEqual(reply["exit"], 0, reply["report"])
        self.assertGreaterEqual(reply["result"]["written"], 1)
        self.assertTrue((self.folder / "overrides.toml").is_file())

    def test_apply_requires_picks_or_from_saved(self) -> None:
        reply = self.answer(
            "review-apply", {"folder": str(self.folder), "medium": "film"}
        )
        self.assertEqual(reply["exit"], 2)
        bad_flag = self.answer(
            "review-apply",
            {"folder": str(self.folder), "medium": "film", "from_saved": "yes"},
        )
        self.assertEqual(bad_flag["exit"], 2)


class TestPagination(ReviewCase):
    """In-app pagination slices large reviews and merges page answers cleanly."""

    def test_paginates_entries_and_clamps_page_number(self) -> None:
        full = self.answer(
            "review-load", {"folder": str(self.folder), "medium": "film"}
        )
        total = len(full["result"]["review"]["entries"])
        self.assertGreater(total, 1)
        self.assertEqual(full["result"]["pagination"]["total_entries"], total)
        self.assertEqual(full["result"]["pagination"]["page"], 1)

        page1 = self.answer(
            "review-load",
            {"folder": str(self.folder), "medium": "film", "page": 1, "page_size": 1},
        )
        self.assertEqual(page1["exit"], 0)
        self.assertEqual(len(page1["result"]["review"]["entries"]), 1)
        self.assertEqual(
            page1["result"]["pagination"],
            {
                "page": 1,
                "page_size": 1,
                "total_entries": total,
                "total_pages": total,
                "start": 1,
                "end": 1,
            },
        )

        # Page beyond total_pages clamps to the last page.
        last = self.answer(
            "review-load",
            {"folder": str(self.folder), "medium": "film", "page": 999, "page_size": 1},
        )
        self.assertEqual(last["exit"], 0)
        self.assertEqual(last["result"]["pagination"]["page"], total)

    def test_merge_save_preserves_other_pages_and_scopes_loaded_answers(self) -> None:
        p1 = self.answer(
            "review-load",
            {"folder": str(self.folder), "medium": "film", "page": 1, "page_size": 1},
        )
        p2 = self.answer(
            "review-load",
            {"folder": str(self.folder), "medium": "film", "page": 2, "page_size": 1},
        )
        e1 = p1["result"]["review"]["entries"][0]
        e2 = p2["result"]["review"]["entries"][0]
        k1 = "\u0000".join([e1["medium"], e1["title"], e1["rows"][0]])
        k2 = "\u0000".join([e2["medium"], e2["title"], e2["rows"][0]])
        self.answer(
            "review-save",
            {
                "folder": str(self.folder),
                "medium": "film",
                "sha": _SHA,
                "answers": {k1: {"skip": True}},
                "merge": True,
            },
        )
        self.answer(
            "review-save",
            {
                "folder": str(self.folder),
                "medium": "film",
                "sha": _SHA,
                "answers": {k2: {"unresolvable": True}},
                "merge": True,
            },
        )
        reloaded1 = self.answer(
            "review-load",
            {"folder": str(self.folder), "medium": "film", "page": 1, "page_size": 1},
        )
        self.assertEqual(reloaded1["result"]["answers"], {k1: {"skip": True}})
        reloaded2 = self.answer(
            "review-load",
            {"folder": str(self.folder), "medium": "film", "page": 2, "page_size": 1},
        )
        self.assertEqual(reloaded2["result"]["answers"], {k2: {"unresolvable": True}})

    def test_refuses_invalid_page_or_page_size_or_merge(self) -> None:
        for extra in (
            {"page": 0},
            {"page": True},
            {"page_size": 0},
            {"page_size": 1000},
            {"page_size": "50"},
        ):
            with self.subTest(extra=extra):
                reply = self.answer(
                    "review-load",
                    {"folder": str(self.folder), "medium": "film", **extra},
                )
                self.assertEqual(reply["exit"], 2)
        bad_merge = self.answer(
            "review-save",
            {
                "folder": str(self.folder),
                "medium": "film",
                "sha": _SHA,
                "answers": {},
                "merge": "yes",
            },
        )
        self.assertEqual(bad_merge["exit"], 2)

    def test_tight_budget_partitions_all_entries_without_gaps(self) -> None:
        full = self.answer(
            "review-load", {"folder": str(self.folder), "medium": "film"}
        )
        all_entries = full["result"]["review"]["entries"]
        self.assertGreater(len(all_entries), 1)
        # Pick a budget large enough for any single entry, smaller than two entries.
        base = {**full["result"]["review"], "entries": []}
        tight = (
            max(
                rl_bounds.encoded_size({**base, "entries": [entry]})
                for entry in all_entries
            )
            + 8
        )
        with mock.patch.object(rl_bounds, "REVIEW_BUDGET", tight):
            first = self.answer(
                "review-load",
                {
                    "folder": str(self.folder),
                    "medium": "film",
                    "page": 1,
                    "page_size": 50,
                },
            )
            self.assertEqual(first["exit"], 0, first["report"])
            total_pages = first["result"]["pagination"]["total_pages"]
            self.assertGreater(total_pages, 1)
            seen = list(first["result"]["review"]["entries"])
            for page_num in range(2, total_pages + 1):
                nxt = self.answer(
                    "review-load",
                    {
                        "folder": str(self.folder),
                        "medium": "film",
                        "page": page_num,
                        "page_size": 50,
                    },
                )
                self.assertEqual(nxt["exit"], 0, nxt["report"])
                seen.extend(nxt["result"]["review"]["entries"])
        self.assertEqual(seen, all_entries)
        empty_block, empty_page = rl_review._paginate_block({"entries": []}, 1, 50)
        self.assertEqual(empty_block["entries"], [])
        self.assertEqual(empty_page["total_pages"], 1)


if __name__ == "__main__":  # pragma: no cover - direct-invocation entry point
    unittest.main()
