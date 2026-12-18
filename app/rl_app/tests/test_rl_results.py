"""Grouped suite: the structured fields read from the files a tool wrote.

Entry point assumptions: run by the parent aggregator's `load_tests` hook; the
fixtures import puts every module on `sys.path`, so the file also runs alone.
"""

from __future__ import annotations

import hashlib
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import rl_fixtures as fx  # noqa: E402 - bootstraps every import below

import rl_bounds  # noqa: E402 - on sys.path once the fixtures are imported
import rl_results  # noqa: E402 - same bootstrap


class TestReadJson(fx.FolderCase):
    """A tool's JSON file, or None when it cannot be one."""

    def test_an_object_is_read(self) -> None:
        path = self.write_json(self.root / "a.json", {"k": 1})
        self.assertEqual(rl_results.read_json_object(path), {"k": 1})

    def test_what_is_not_an_object_is_none(self) -> None:
        cases = {
            "missing.json": None,
            "list.json": b"[1]",
            "bad.json": b"{",
            "latin.json": b'{"k": "\xe9"}',
        }
        for name, data in cases.items():
            with self.subTest(name=name):
                path = self.root / name
                if data is not None:
                    path.write_bytes(data)
                self.assertIsNone(rl_results.read_json_object(path))

    def test_a_file_over_the_cap_is_none(self) -> None:
        path = self.write_json(self.root / "big.json", {"k": "x" * 64})
        with mock.patch.object(rl_results, "MAX_RESULT_BYTES", 16):
            self.assertIsNone(rl_results.read_json_object(path))


class TestSurveyFields(fx.FolderCase):
    """Totals over the report's groups, and report.md as written."""

    def test_the_totals(self) -> None:
        group = {"files": {"txt": 2, "docx": 1}, "line_kinds": {"a": 3}, "errors": [{}]}
        self.write_json(self.root / "report.json", {"groups": [group, group]})
        (self.root / "report.md").write_text(
            "# report\n", encoding="utf-8", newline="\n"
        )
        self.assertEqual(
            rl_results.survey_fields(self.root, "survey"),
            {
                "counts": {"groups": 2, "files": 6, "lines": 6, "errors": 2},
                "report_md": "# report\n",
                "truncated": False,
                "whole": None,
            },
        )

    def test_a_report_of_another_shape_gives_no_counts(self) -> None:
        wrong_types: dict[str, object] = {"files": [], "line_kinds": {}, "errors": []}
        reports: list[dict[str, object]] = [
            {},
            {"groups": [1]},
            {"groups": [{"files": []}]},
            {"groups": [wrong_types]},
        ]
        for report in reports:
            with self.subTest(report=report):
                self.write_json(self.root / "report.json", report)
                self.assertIsNone(
                    rl_results.survey_fields(self.root, "survey")["counts"]
                )
        self.assertIsNone(rl_results.survey_fields(self.root, "survey")["report_md"])

    def test_a_report_md_that_is_not_utf8_is_none(self) -> None:
        (self.root / "report.md").write_bytes(b"\xff")
        self.assertIsNone(rl_results.survey_fields(self.root, "survey")["report_md"])


class TestOversizeFields(fx.FolderCase):
    """A field past its budget is cut, says so, and names the file holding it whole."""

    def test_a_report_md_over_the_budget_is_cut(self) -> None:
        # Non-ASCII, so the encoded text is six times the characters: the bound
        # must hold on the envelope's ASCII JSON, not on the file's size.
        text = "\u00e9" * (rl_bounds.REPLY_CAP // 2)
        (self.root / "report.md").write_text(text, encoding="utf-8", newline="\n")
        fields = rl_results.survey_fields(self.root, "survey")
        self.assertEqual(
            (fields["truncated"], fields["whole"]), (True, "survey/report.md")
        )
        self.assertLessEqual(
            rl_bounds.encoded_size(fields["report_md"]), rl_bounds.FIELD_BUDGET
        )
        self.assertTrue(text.startswith(str(fields["report_md"])))

    def test_parse_items_over_the_budget_are_cut(self) -> None:
        items = [{"kind": "unparsed", "text": "\u00e9" * 500} for _ in range(400)]
        self.write_json(self.root / "review.json", {"counts": {}, "items": items})
        fields = rl_results.parse_fields(self.root, "parsed")
        self.assertEqual(
            (fields["truncated"], fields["whole"]), (True, "parsed/review.json")
        )
        listed = fields["items"]
        assert isinstance(listed, list)
        self.assertLess(len(listed), len(items))
        self.assertEqual(listed, items[: len(listed)])
        self.assertLessEqual(rl_bounds.encoded_size(listed), rl_bounds.FIELD_BUDGET)


class TestReviewFields(fx.FolderCase):
    """parse's and resolve's review.json, read for counts, items and undecided."""

    def test_parse_kinds_and_items(self) -> None:
        review = {"counts": {"unrated": 1}, "items": [{"kind": "unrated"}]}
        self.write_json(self.root / "review.json", review)
        self.assertEqual(
            rl_results.parse_fields(self.root, "parsed"),
            {
                "kinds": {"unrated": 1},
                "items": [{"kind": "unrated"}],
                "truncated": False,
                "whole": None,
            },
        )

    def test_resolve_undecided_counts_the_kinds_the_page_starts_undecided(
        self,
    ) -> None:
        kinds = ["ambiguous", "suspect-exact", "not-found", "most-voted", "failed"]
        entries = [{"kind": kind} for kind in kinds]
        self.write_json(
            self.root / "review.json", {"counts": {"x": 0}, "entries": entries}
        )
        self.assertEqual(
            rl_results.resolve_fields(self.root, "resolved-films"),
            {"kinds": {"x": 0}, "undecided": 3},
        )

    def test_a_review_of_another_shape_gives_none(self) -> None:
        self.write_json(self.root / "review.json", {"counts": [], "items": {}})
        self.assertEqual(
            rl_results.parse_fields(self.root, "parsed"),
            {"kinds": None, "items": None, "truncated": False, "whole": None},
        )
        self.write_json(self.root / "review.json", {"entries": [1]})
        self.assertIsNone(
            rl_results.resolve_fields(self.root, "resolved-films")["undecided"]
        )
        self.write_json(self.root / "review.json", {"entries": {}})
        self.assertIsNone(
            rl_results.resolve_fields(self.root, "resolved-films")["undecided"]
        )


class TestExportFields(fx.FolderCase):
    """Counts, the held total, and each import file's rows and digest."""

    def test_held_files_and_rows(self) -> None:
        counts = {"held-ambiguous": 2, "held-split": 1, "unrated": 4, "files": 2}
        self.write_json(self.root / "review.json", {"counts": counts})
        first = self.root / "letterboxd-001.csv"
        first.write_bytes(b'Title,Review\nA,"two\nlines"\nB,\n')
        (self.root / "letterboxd-002.csv").write_bytes(b"Title\n")
        (self.root / "notes.csv").write_bytes(b"Title\nX\n")
        fields = rl_results.export_fields(self.root, "letterboxd")
        self.assertEqual((fields["kinds"], fields["held"]), (counts, 3))
        self.assertEqual(
            fields["files"],
            [
                {
                    "name": "letterboxd-001.csv",
                    "rows": 2,
                    "sha256": hashlib.sha256(first.read_bytes()).hexdigest(),
                },
                {
                    "name": "letterboxd-002.csv",
                    "rows": 0,
                    "sha256": hashlib.sha256(b"Title\n").hexdigest(),
                },
            ],
        )

    def test_no_review_gives_no_held_count(self) -> None:
        fields = rl_results.export_fields(self.root, "goodreads")
        self.assertEqual(fields, {"kinds": None, "held": None, "files": []})

    def test_a_count_that_is_not_a_number_gives_no_held_count(self) -> None:
        self.write_json(self.root / "review.json", {"counts": {"held-failed": "1"}})
        self.assertIsNone(rl_results.export_fields(self.root, "letterboxd")["held"])

    def test_an_empty_or_undecodable_file_counts_no_rows(self) -> None:
        self.assertEqual(rl_results.csv_rows(b""), 0)
        self.assertEqual(rl_results.csv_rows(b"\xff\n\xfe\n"), 1)

    def test_a_link_or_folder_of_that_name_is_not_listed(self) -> None:
        (self.root / "letterboxd-001.csv").mkdir()
        target = self.root / "real.csv"
        target.write_bytes(b"T\n")
        (self.root / "letterboxd-002.csv").symlink_to(target)
        self.assertEqual(rl_results.import_files(self.root, "letterboxd"), [])


class TestUndecidedKinds(unittest.TestCase):
    """The kinds the review page starts undecided are the review tool's own."""

    def test_they_are_decidable_kinds(self) -> None:
        import review_read

        for kind in rl_results.UNDECIDED_KINDS:
            self.assertIn(kind, review_read.DECIDABLE_KINDS)


if __name__ == "__main__":  # pragma: no cover - direct-invocation entry point
    unittest.main()
