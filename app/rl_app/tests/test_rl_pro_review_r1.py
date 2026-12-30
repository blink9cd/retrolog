"""Regression tests for Round 1 Pro Review findings in `rl_app`."""

from __future__ import annotations

import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import rl_fixtures  # noqa: E402, F401 - bootstraps every import below

import rl_bounds  # noqa: E402 - on sys.path once fixtures are imported
import rl_config  # noqa: E402 - same bootstrap
import rl_errors  # noqa: E402 - same bootstrap
import rl_export_review  # noqa: E402 - same bootstrap
import rl_files  # noqa: E402 - same bootstrap
import rl_handover_log  # noqa: E402 - same bootstrap
import rl_project  # noqa: E402 - same bootstrap
import rl_request  # noqa: E402 - same bootstrap
import rl_results  # noqa: E402 - same bootstrap
import rl_review  # noqa: E402 - same bootstrap
import rl_toml  # noqa: E402 - same bootstrap

_SHA = "a" * 64


class TestRlProReviewR1(unittest.TestCase):
    """Covers hardened file opens, review merge locking, schema checks, and bounding."""

    def setUp(self) -> None:
        self.root = Path(tempfile.mkdtemp()).resolve()
        self.addCleanup(shutil.rmtree, self.root)
        self.project_dir = self.root / "proj"
        self.project_dir.mkdir()
        rl_project.save_project(rl_project.Project(folder=self.project_dir))
        self.project = rl_project.open_project(self.project_dir)

    def test_project_schema_rejects_float_one(self) -> None:
        with self.assertRaises(rl_errors.RequestError):
            rl_project.project_from_json(self.project_dir, {"schema": 1.0})

    def test_public_read_helpers_and_regular_file_checks(self) -> None:
        data = rl_project.read_project_file(self.project_dir / "project.json")
        self.assertIsInstance(data, dict)
        toml_path = self.project_dir / "rules.toml"
        toml_path.write_text("schema = 1\n", encoding="utf-8", newline="\n")
        self.assertIsInstance(rl_toml.read_bounded_bytes(toml_path), bytes)
        self.assertEqual(
            rl_project.file_sha256(toml_path, follow_symlinks=False),
            rl_project.file_sha256(toml_path, follow_symlinks=True),
        )
        # Non-regular handovers.json (directory) is refused cleanly.
        (self.project_dir / rl_handover_log.LOG_FILE).mkdir()
        with self.assertRaises(rl_errors.RequestError) as caught:
            rl_handover_log.read_log(self.project)
        self.assertIn("not a regular file", str(caught.exception))

    def test_review_save_merge_refuses_corrupt_nonregular_oversize_and_mismatch(
        self,
    ) -> None:
        review_dir = self.project_dir / rl_review.REVIEW_DIR
        review_dir.mkdir()
        target = review_dir / f"answers-film-{_SHA[:12]}.json"
        req = rl_request.Request(
            action="review-save",
            body={
                "folder": str(self.project_dir),
                "medium": "film",
                "sha": _SHA,
                "answers": {"film\u0000A\u0000f:1": {"skip": True}},
                "merge": True,
            },
        )
        # Absent file succeeds and creates the merged answers file.
        ans = rl_review.review_save(req)
        self.assertEqual(ans.exit, 0)
        self.assertTrue(target.is_file())

        # Corrupt JSON refuses rather than wiping.
        target.write_text("{not json", encoding="utf-8", newline="\n")
        with self.assertRaises(rl_errors.RequestError) as err1:
            rl_review.review_save(req)
        self.assertIn("unreadable or malformed", str(err1.exception))

        # Wrong sha refuses rather than wiping.
        target.write_text(
            json.dumps({"schema": 1, "review_sha256": "b" * 64, "answers": {}}),
            encoding="utf-8",
            newline="\n",
        )
        with self.assertRaises(rl_errors.RequestError) as err2:
            rl_review.review_save(req)
        self.assertIn("does not match", str(err2.exception))

        # Oversized file refuses rather than wiping.
        real_read = rl_files.read_regular_bounded

        def _oversize(
            path: Path, max_bytes: int, *, follow_symlinks: bool = False
        ) -> bytes:
            if path == target:
                return b"x" * (rl_results.MAX_RESULT_BYTES + 1)
            return real_read(path, max_bytes, follow_symlinks=follow_symlinks)

        with mock.patch.object(rl_files, "read_regular_bounded", side_effect=_oversize):
            with self.assertRaises(rl_errors.RequestError) as err3:
                rl_review.review_save(req)
            self.assertIn("too large", str(err3.exception))

        # Unreadable OSError refuses rather than wiping.
        def _deny(
            path: Path, max_bytes: int, *, follow_symlinks: bool = False
        ) -> bytes:
            if path == target:
                raise PermissionError("denied")
            return real_read(path, max_bytes, follow_symlinks=follow_symlinks)

        with mock.patch.object(rl_files, "read_regular_bounded", side_effect=_deny):
            with self.assertRaises(rl_errors.RequestError) as err4:
                rl_review.review_save(req)
            self.assertIn("could not read", str(err4.exception))

        # Non-regular file (directory) refuses rather than wiping.
        target.unlink()
        target.mkdir()
        with self.assertRaises(rl_errors.RequestError) as err5:
            rl_review.review_save(req)
        self.assertIn("not a regular file", str(err5.exception))

    def test_read_config_bounds_error_strings(self) -> None:
        huge_key = "k" * (rl_bounds.REASON_BUDGET + 500)
        (self.project_dir / "overrides.toml").write_text(
            f"schema = 1\n{huge_key} = 1\n", encoding="utf-8", newline="\n"
        )
        req = rl_request.Request(
            action="read-config",
            body={"folder": str(self.project_dir), "name": "overrides"},
        )
        ans = rl_config.read_config(req)
        self.assertEqual(ans.exit, 0)
        error_text = ans.result["error"]
        self.assertIsInstance(error_text, str)
        assert isinstance(error_text, str)
        self.assertLessEqual(
            rl_bounds.encoded_size(error_text), rl_bounds.REASON_BUDGET
        )

        # Also bound TOMLDecodeError strings.
        (self.project_dir / "overrides.toml").write_text(
            f'"{huge_key}" = [1, 2\n', encoding="utf-8", newline="\n"
        )
        ans2 = rl_config.read_config(req)
        self.assertEqual(ans2.exit, 0)
        error_text2 = ans2.result["error"]
        self.assertIsInstance(error_text2, str)
        assert isinstance(error_text2, str)
        self.assertLessEqual(
            rl_bounds.encoded_size(error_text2), rl_bounds.REASON_BUDGET
        )

    def test_read_export_review_truncates_single_oversized_entry_instead_of_empty_page(
        self,
    ) -> None:
        round_dir = self.project_dir / "export" / "letterboxd" / "round-001"
        round_dir.mkdir(parents=True)
        huge_detail = "d" * (rl_bounds.EXPORT_REVIEW_BUDGET + 4096)
        huge_rows = [f"2020/films.txt:{i}" for i in range(5000)]
        review_doc = {
            "entries": [
                {
                    "kind": "held-ambiguous",
                    "title": "Big Detail Film",
                    "rows": ["2020/films.txt:1"],
                    "detail": huge_detail,
                    "error": True,
                },
                {
                    "kind": "held-failed",
                    "title": "T" * 1000,
                    "rows": huge_rows,
                    "detail": "short",
                    "error": True,
                },
            ]
        }
        (round_dir / "review.json").write_text(
            json.dumps(review_doc), encoding="utf-8", newline="\n"
        )
        req = rl_request.Request(
            action="read-export-review",
            body={
                "folder": str(self.project_dir),
                "service": "letterboxd",
                "round": "round-001",
                "page": 1,
                "page_size": 10,
            },
        )
        ans = rl_export_review.read_export_review(req)
        self.assertEqual(ans.exit, 0)
        entries = ans.result["entries"]
        self.assertIsInstance(entries, list)
        assert isinstance(entries, list)
        self.assertEqual(len(entries), 2)
        self.assertTrue(ans.result["truncated"])
        self.assertIn("export/letterboxd/round-001/review.json", entries[0]["detail"])
        self.assertEqual(entries[1]["rows"], [])
