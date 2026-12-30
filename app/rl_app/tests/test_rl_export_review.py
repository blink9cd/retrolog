"""Grouped suite: export review preview in `run-export` and `read-export-review`.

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

import rl_run_fixtures as rf  # noqa: E402 - bootstraps every import below

import rl_bounds  # noqa: E402 - on sys.path once the fixtures are imported
import rl_export_review  # noqa: E402 - same bootstrap


class ExportReviewCase(rf.RunCase):
    """A project with a Letterboxd or Goodreads export round's review.json."""

    def setUp(self) -> None:
        super().setUp()
        self.folder = self.project()

    def lay_review(
        self,
        service: str,
        round_name: str,
        entries: list[dict[str, object]],
        counts: dict[str, int] | None = None,
    ) -> Path:
        """Write `export/<service>/<round_name>/review.json`."""
        round_dir = self.folder / "export" / service / round_name
        round_dir.mkdir(parents=True, exist_ok=True)
        path = round_dir / "review.json"
        doc = {
            "schema_version": 1,
            "counts": counts or {},
            "entries": entries,
        }
        path.write_text(json.dumps(doc), encoding="utf-8", newline="\n")
        return path


class TestPreviewEntries(ExportReviewCase):
    """`preview_entries` prioritizes errors, remove-first, and formula-cell."""

    def test_prioritizes_actionable_kinds_and_bounds_size(self) -> None:
        entries: list[dict[str, object]] = [
            {
                "kind": "watched-only",
                "title": "Plain",
                "rows": ["a:1"],
                "detail": "info",
                "error": False,
            },
            {
                "kind": "formula-cell",
                "title": "=SUM(1)",
                "rows": ["a:2"],
                "detail": "formula",
                "error": False,
            },
            {
                "kind": "remove-first",
                "title": "Old Book",
                "rows": ["a:3"],
                "detail": "already on shelf",
                "error": False,
            },
            {
                "kind": "held-ambiguous",
                "title": "Held Film",
                "rows": ["a:4"],
                "detail": "two matches",
                "error": True,
            },
        ]
        round_dir = self.lay_review("goodreads", "round-001", entries).parent
        preview, cut = rl_export_review.preview_entries(round_dir, budget=10_000)
        self.assertFalse(cut)
        self.assertEqual(
            [item["kind"] for item in preview],
            ["held-ambiguous", "remove-first", "formula-cell", "watched-only"],
        )
        small, small_cut = rl_export_review.preview_entries(round_dir, budget=180)
        self.assertTrue(small_cut)
        self.assertLess(len(small), len(entries))

    def test_missing_or_invalid_review_gives_empty_preview(self) -> None:
        empty_dir = self.folder / "empty"
        empty_dir.mkdir()
        self.assertEqual(rl_export_review.preview_entries(empty_dir), ([], False))
        bad = empty_dir / "review.json"
        bad.write_bytes(b'{"entries": "nope"}')
        self.assertEqual(rl_export_review.preview_entries(empty_dir), ([], False))
        bad.write_bytes(b"\xff")
        self.assertEqual(rl_export_review.preview_entries(empty_dir), ([], False))
        with mock.patch.object(rl_export_review.rl_results, "MAX_RESULT_BYTES", 4):
            bad.write_bytes(b'{"entries": []}')
            self.assertEqual(rl_export_review.preview_entries(empty_dir), ([], False))
        with mock.patch.object(
            rl_export_review.rl_files,
            "read_regular_bounded",
            side_effect=rl_export_review.rl_files.NotRegularFileError("dir"),
        ):
            self.assertEqual(rl_export_review.preview_entries(empty_dir), ([], False))
        with mock.patch.object(
            rl_export_review.rl_files,
            "read_regular_bounded",
            side_effect=OSError("boom"),
        ):
            self.assertEqual(rl_export_review.preview_entries(empty_dir), ([], False))
        # Symlink round folder inside the project is refused.
        real = self.folder / "export" / "letterboxd" / "real-round"
        real.mkdir(parents=True)
        (self.folder / "export" / "letterboxd" / "round-009").symlink_to(real)
        sym_round = self.answer(
            "read-export-review",
            {
                "folder": str(self.folder),
                "service": "letterboxd",
                "round": "round-009",
            },
        )
        self.assertEqual(sym_round["exit"], 2)


class TestReadExportReviewAction(ExportReviewCase):
    """`read-export-review` supports filtering, pagination, and path confinement."""

    def test_reads_filters_and_paginates_round_review(self) -> None:
        entries: list[dict[str, object]] = [
            {
                "kind": "remove-first",
                "title": f"Book {idx}",
                "rows": [f"b.txt:{idx}"],
                "detail": "shelf match",
                "error": False,
            }
            for idx in range(5)
        ] + [
            {
                "kind": "formula-cell",
                "title": "=BAD()",
                "rows": ["b.txt:99"],
                "detail": "starts with =",
                "error": False,
            }
        ]
        self.lay_review(
            "goodreads",
            "round-001",
            entries,
            counts={"remove-first": 5, "formula-cell": 1},
        )
        all_reply = self.answer(
            "read-export-review",
            {
                "folder": str(self.folder),
                "service": "goodreads",
                "round": "round-001",
                "page": 1,
                "page_size": 2,
            },
        )
        self.assertEqual(all_reply["exit"], 0, all_reply["report"])
        result = all_reply["result"]
        self.assertEqual(result["total"], 6)
        self.assertEqual(result["total_pages"], 3)
        self.assertEqual(len(result["entries"]), 2)
        self.assertEqual(result["kind_counts"], {"remove-first": 5, "formula-cell": 1})

        filtered = self.answer(
            "read-export-review",
            {
                "folder": str(self.folder),
                "service": "goodreads",
                "round": "round-001",
                "kind": "remove-first",
            },
        )
        self.assertEqual(filtered["exit"], 0, filtered["report"])
        self.assertEqual(filtered["result"]["total"], 5)
        self.assertTrue(
            all(e["kind"] == "remove-first" for e in filtered["result"]["entries"])
        )

    def test_refuses_symlinks_missing_review_and_bad_paging(self) -> None:
        outside = self.root / "outside.json"
        outside.write_text('{"entries": []}', encoding="utf-8", newline="\n")
        round_dir = self.folder / "export" / "letterboxd" / "round-001"
        round_dir.mkdir(parents=True)
        link = round_dir / "review.json"
        link.symlink_to(outside)
        reply = self.answer(
            "read-export-review",
            {
                "folder": str(self.folder),
                "service": "letterboxd",
                "round": "round-001",
            },
        )
        self.assertEqual(reply["exit"], 2)

        link.unlink()
        missing = self.answer(
            "read-export-review",
            {
                "folder": str(self.folder),
                "service": "letterboxd",
                "round": "round-001",
            },
        )
        self.assertEqual(missing["exit"], 2)

        self.lay_review("letterboxd", "round-001", [])
        for bad in (
            {"page": 0},
            {"page": True},
            {"page_size": 0},
            {"page_size": 500},
            {"kind": 7},
            {"kind": ""},
        ):
            with self.subTest(bad=bad):
                resp = self.answer(
                    "read-export-review",
                    {
                        "folder": str(self.folder),
                        "service": "letterboxd",
                        "round": "round-001",
                        **bad,
                    },
                )
                self.assertEqual(resp["exit"], 2)

    def test_bounds_oversized_single_page_entries(self) -> None:
        entries = [
            {
                "kind": "held-ambiguous",
                "title": "X" * 200,
                "rows": ["a:1"],
                "detail": "d" * 200,
                "error": True,
            }
            for _ in range(5)
        ]
        self.lay_review("letterboxd", "round-001", entries)
        with mock.patch.object(rl_bounds, "EXPORT_REVIEW_BUDGET", 600):
            reply = self.answer(
                "read-export-review",
                {
                    "folder": str(self.folder),
                    "service": "letterboxd",
                    "round": "round-001",
                },
            )
        self.assertEqual(reply["exit"], 0)
        self.assertGreater(reply["result"]["total_pages"], 1)
        self.assertLess(len(reply["result"]["entries"]), 5)

    def test_round_export_includes_review_entries(self) -> None:
        account = self.export_inputs(self.folder)
        data = json.loads((self.folder / "project.json").read_text("utf-8"))
        data["export"] = {"letterboxd": {"account": str(account), "rows_per_file": 4}}
        self.write_json(self.folder / "project.json", data)
        reply = self.answer(
            "run-export",
            {"folder": str(self.folder), "service": "letterboxd", "mode": "round"},
        )
        self.assertIn(reply["exit"], (0, 1))
        self.assertIsInstance(reply["result"]["review_entries"], list)
        self.assertIsInstance(reply["result"]["review_truncated"], bool)

    def test_rejects_duplicate_keys_nan_and_deep_nesting_in_review_json(self) -> None:
        round_dir = self.folder / "export" / "letterboxd" / "round-001"
        round_dir.mkdir(parents=True, exist_ok=True)
        review_path = round_dir / "review.json"
        for label, payload in (
            ("dup", '{"entries": [], "entries": []}'),
            ("nan", '{"entries": [{"score": NaN}]}'),
            ("deep", '{"entries": ' + "[" * 40 + "]" * 40 + "}"),
        ):
            with self.subTest(case=label):
                review_path.write_text(payload, encoding="utf-8", newline="\n")
                reply = self.answer(
                    "read-export-review",
                    {
                        "folder": str(self.folder),
                        "service": "letterboxd",
                        "round": "round-001",
                    },
                )
                self.assertEqual(reply["exit"], 2)
                self.assertIn("unreadable or malformed", reply["report"])

    def test_caps_kind_counts_keys_and_encoded_size(self) -> None:
        entries: list[dict[str, object]] = [
            {"kind": f"k-{idx:03d}", "title": "T"} for idx in range(80)
        ]
        entries.append({"kind": "z" * 5000, "title": "HugeKind"})
        self.lay_review("letterboxd", "round-001", entries)
        reply = self.answer(
            "read-export-review",
            {
                "folder": str(self.folder),
                "service": "letterboxd",
                "round": "round-001",
            },
        )
        self.assertEqual(reply["exit"], 0, reply["report"])
        counts = reply["result"]["kind_counts"]
        self.assertLessEqual(len(counts), rl_export_review.MAX_KIND_COUNT_KEYS + 1)
        self.assertLessEqual(
            rl_bounds.encoded_size(counts), rl_export_review.MAX_KIND_COUNTS_BYTES
        )
        self.assertEqual(sum(counts.values()), len(entries))
        self.assertGreater(counts["(other)"], 0)


if __name__ == "__main__":  # pragma: no cover - direct-invocation entry point
    unittest.main()
