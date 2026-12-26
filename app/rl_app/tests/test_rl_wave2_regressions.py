"""Regression tests for Wave 2 audit findings RLG-02 through RLG-06 and RLG-11.

Entry point assumptions: run by the parent aggregator's `load_tests` hook; the
fixtures import puts every module on `sys.path`, so the file also runs alone.
"""

from __future__ import annotations

import csv
import hashlib
import json
import os
import shutil
import stat
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import rl_run_fixtures as rf  # noqa: E402 - bootstraps every import below

import export_account  # noqa: E402 - on sys.path once the fixtures are imported
import review_picks  # noqa: E402 - same bootstrap
import review_read  # noqa: E402 - same bootstrap
import rl_app  # noqa: E402 - same bootstrap
import rl_envelope  # noqa: E402 - same bootstrap
import rl_errors  # noqa: E402 - same bootstrap
import rl_files  # noqa: E402 - same bootstrap
import rl_lock  # noqa: E402 - same bootstrap
import rl_results  # noqa: E402 - same bootstrap
import rl_review  # noqa: E402 - same bootstrap
import rl_runs  # noqa: E402 - same bootstrap

_SAMPLE_REVIEW = rf.REVIEW_SAMPLES / "review.json"
_SHA = hashlib.sha256(_SAMPLE_REVIEW.read_bytes()).hexdigest()


class TestRlg02CsvRobustness(rf.RunCase):
    """RLG-02: csv_rows/import_files handle large fields, malformed CSV, and bounds."""

    def test_csv_rows_reads_field_larger_than_default_131kib_limit(self) -> None:
        big_cell = "x" * 200_000
        data = f'Title,Review\nA,"{big_cell}"\n'.encode("utf-8")
        self.assertEqual(rl_results.csv_rows(data), 1)

    def test_csv_rows_returns_none_on_csv_error(self) -> None:
        with mock.patch.object(export_account, "MEMBER_LIMIT", 8):
            self.assertIsNone(rl_results.csv_rows(b'Title\n"0123456789abcdef"\n'))

    def test_import_files_catches_csv_error_and_bounds_reads(self) -> None:
        bad = self.root / "letterboxd-001.csv"
        bad.write_bytes(b'Title\n"0123456789abcdef"\n')
        with mock.patch.object(export_account, "MEMBER_LIMIT", 8):
            files = rl_results.import_files(self.root, "letterboxd")
        self.assertEqual(len(files), 1)
        self.assertIsNone(files[0]["rows"])
        self.assertEqual(
            files[0]["sha256"],
            hashlib.sha256(b'Title\n"0123456789abcdef"\n').hexdigest(),
        )

        # Oversize CSV beyond MAX_RESULT_BYTES yields rows=None, sha256=None without crashing.
        big = self.root / "letterboxd-002.csv"
        big.write_bytes(b"Title\n" + b"row\n" * 40)
        with mock.patch.object(rl_results, "MAX_RESULT_BYTES", 32):
            bounded_files = rl_results.import_files(self.root, "letterboxd")
        by_name = {item["name"]: item for item in bounded_files}
        self.assertIsNone(by_name["letterboxd-002.csv"]["rows"])
        self.assertIsNone(by_name["letterboxd-002.csv"]["sha256"])

        # Concurrent file growth past MAX_RESULT_BYTES after fstat is still capped.
        fake_small = mock.MagicMock(st_size=8, st_mode=stat.S_IFREG | 0o600)
        with (
            mock.patch.object(rl_results, "MAX_RESULT_BYTES", 32),
            mock.patch("rl_results.os.fstat", return_value=fake_small),
        ):
            grown_files = rl_results.import_files(self.root, "letterboxd")
        grown_by_name = {item["name"]: item for item in grown_files}
        self.assertIsNone(grown_by_name["letterboxd-002.csv"]["rows"])
        self.assertIsNone(grown_by_name["letterboxd-002.csv"]["sha256"])

        # Large malformed CSV (>8 KiB) still hashes the entire file after csv.Error.
        big_bad = self.root / "letterboxd-003.csv"
        big_bad_bytes = b'Title\n"0123456789abcdef"\n' + b"row\n" * 3000
        big_bad.write_bytes(big_bad_bytes)
        with mock.patch.object(export_account, "MEMBER_LIMIT", 8):
            drained = rl_results.import_files(self.root, "letterboxd")
        drained_by_name = {item["name"]: item for item in drained}
        self.assertIsNone(drained_by_name["letterboxd-003.csv"]["rows"])
        self.assertEqual(
            drained_by_name["letterboxd-003.csv"]["sha256"],
            hashlib.sha256(big_bad_bytes).hexdigest(),
        )

        # OSError during verified open yields rows=None, sha256=None without crashing.
        with mock.patch.object(
            rl_files, "open_regular_read", side_effect=OSError("gone")
        ):
            missing = rl_results.import_files(self.root, "letterboxd")
        self.assertTrue(
            all(item["rows"] is None and item["sha256"] is None for item in missing)
        )

        # csv.Error raised during streaming yields rows=None.
        with mock.patch.object(
            rl_results.csv, "reader", side_effect=csv.Error("bad csv")
        ):
            errored = rl_results.import_files(self.root, "letterboxd")
        self.assertTrue(all(item["rows"] is None for item in errored))

    def test_csv_rows_and_import_files_preserve_quoted_crlf_and_bare_cr(self) -> None:
        data = b'Title,Notes\r\n"A","line1\r\nline2\rline3"\r\n"B","ok"\r\n'
        self.assertEqual(rl_results.csv_rows(data), 2)
        path = self.root / "letterboxd-004.csv"
        path.write_bytes(data)
        files = rl_results.import_files(self.root, "letterboxd")
        self.assertEqual(len(files), 1)
        self.assertEqual(files[0]["rows"], 2)
        self.assertEqual(files[0]["sha256"], hashlib.sha256(data).hexdigest())


class TestRlg03And04ConfigAndEnvelope(rf.RunCase):
    """RLG-03 & RLG-04: read-config catches ValueError/RecursionError and emits strict JSON."""

    def setUp(self) -> None:
        super().setUp()
        self.folder = self.project()

    def test_read_config_catches_oversize_int_value_error(self) -> None:
        # > 4,300 digits triggers ValueError inside tomllib/int().
        huge_int = "9" * 5000
        (self.folder / "rules.toml").write_text(
            f"x = {huge_int}\n", encoding="utf-8", newline="\n"
        )
        reply = self.answer(
            "read-config", {"folder": str(self.folder), "name": "rules"}
        )
        self.assertEqual(reply["exit"], 0)
        self.assertTrue(reply["result"]["exists"])
        self.assertFalse(reply["result"]["valid"])
        self.assertIsNone(reply["result"]["config"])
        self.assertTrue(reply["result"]["error"])

    def test_read_config_catches_recursion_error(self) -> None:
        (self.folder / "rules.toml").write_text(
            "a = 1\n", encoding="utf-8", newline="\n"
        )
        with mock.patch(
            "rl_config.tomllib.loads", side_effect=RecursionError("too deep")
        ):
            reply = self.answer(
                "read-config", {"folder": str(self.folder), "name": "rules"}
            )
        self.assertEqual(reply["exit"], 0)
        self.assertFalse(reply["result"]["valid"])
        self.assertIsNone(reply["result"]["config"])

    def test_read_config_converts_datetime_time_and_non_finite_floats(self) -> None:
        (self.folder / "rules.toml").write_text(
            "t = 12:34:56\nn = nan\ni = inf\nj = -inf\n",
            encoding="utf-8",
            newline="\n",
        )
        reply = self.answer(
            "read-config", {"folder": str(self.folder), "name": "rules"}
        )
        self.assertEqual(reply["exit"], 0)
        config = reply["result"]["config"]
        self.assertEqual(config["t"], "12:34:56")
        self.assertEqual(config["n"], "nan")
        self.assertEqual(config["i"], "inf")
        self.assertEqual(config["j"], "-inf")

    def test_envelope_refuses_non_finite_floats(self) -> None:
        with self.assertRaises(ValueError):
            rl_envelope.envelope("open-project", 0, "", (), {"x": float("nan")})
        with self.assertRaises(ValueError):
            rl_envelope.envelope("open-project", 0, "", (), {"x": float("inf")})


class TestRlg05And06ReviewSafety(rf.RunCase):
    """RLG-05 & RLG-06: review-save validates shapes; review-apply catches Review/PicksError."""

    def setUp(self) -> None:
        super().setUp()
        self.folder = self.project()
        (self.folder / "resolved-films").mkdir()
        shutil.copyfile(_SAMPLE_REVIEW, self.folder / "resolved-films" / "review.json")

    def test_review_apply_from_saved_translates_review_error_to_refusal(self) -> None:
        (self.folder / "resolved-films" / "review.json").write_text(
            '{"schema": 999}', encoding="utf-8", newline="\n"
        )
        reply = self.answer(
            "review-apply",
            {"folder": str(self.folder), "medium": "film", "from_saved": True},
        )
        self.assertEqual(reply["exit"], 2)
        self.assertTrue(reply["report"].strip())

    def test_review_apply_returns_no_counts_and_warning_on_post_run_counts_error(
        self,
    ) -> None:
        fake_run = rl_runs.ToolRun(exit=0, stdout="wrote overrides\n", stderr="")
        cases = [
            (
                "picks_error",
                mock.patch.object(
                    review_picks,
                    "build_overrides",
                    side_effect=review_picks.PicksError("bad picks"),
                ),
            ),
            (
                "review_error",
                mock.patch.object(
                    review_read,
                    "read_review",
                    side_effect=review_read.ReviewError("bad review"),
                ),
            ),
        ]
        for label, patcher in cases:
            with self.subTest(kind=label):
                with (
                    mock.patch.object(rl_runs, "run_tool", return_value=fake_run),
                    patcher,
                ):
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
                self.assertEqual(reply["exit"], 0)
                self.assertIsNone(reply["result"]["written"])
                self.assertIsNone(reply["result"]["kept"])
                self.assertIsNone(reply["result"]["undecided"])
                self.assertTrue(reply["warnings"])

    def test_review_save_rejects_malformed_answer_shapes(self) -> None:
        private_title = "Secret Private Title"
        private_path = "private/list.docx:42"
        private_key = f"film\u0000{private_title}\u0000{private_path}"
        bad_payloads: list[dict[str, object]] = [
            {private_key: "not-keep"},
            {private_key: 42},
            {private_key: {"unknown": True}},
            {private_key: {"ol_work": "/works/OL1W"}},  # book key for film medium
            {private_key: {"tmdb_id": "abc"}},
            {private_key: {"skip": False}},
            {private_key: {}},
        ]
        for answers in bad_payloads:
            with self.subTest(answers=answers):
                reply = self.answer(
                    "review-save",
                    {
                        "folder": str(self.folder),
                        "medium": "film",
                        "sha": _SHA,
                        "answers": answers,
                        "merge": True,
                    },
                )
                self.assertEqual(reply["exit"], 2)
                self.assertIn("answers[0]", reply["report"])
                self.assertNotIn(private_title, reply["report"])
                self.assertNotIn(private_path, reply["report"])
        self.assertFalse((self.folder / "review").exists())

        # Valid shapes (None to clear, "keep", and valid answer dicts) are accepted.
        valid = self.answer(
            "review-save",
            {
                "folder": str(self.folder),
                "medium": "film",
                "sha": _SHA,
                "answers": {"k1": None, "k2": "keep", "k3": {"skip": True}},
                "merge": True,
            },
        )
        self.assertEqual(valid["exit"], 0, valid["report"])

    def test_review_apply_from_saved_refuses_corrupt_persisted_answer(self) -> None:
        review_dir = self.folder / "review"
        review_dir.mkdir()
        sample = json.loads(_SAMPLE_REVIEW.read_text(encoding="utf-8"))
        entry = sample["entries"][0]
        key = "\u0000".join([entry["medium"], entry["title"], entry["rows"][0]])
        self.write_json(
            review_dir / f"answers-film-{_SHA[:12]}.json",
            {"schema": 1, "review_sha256": _SHA, "answers": {key: {"bogus": 1}}},
        )
        reply = self.answer(
            "review-apply",
            {"folder": str(self.folder), "medium": "film", "from_saved": True},
        )
        self.assertEqual(reply["exit"], 2)
        self.assertIn("answers[0]", reply["report"])
        self.assertNotIn(entry["title"], reply["report"])
        self.assertNotIn(entry["rows"][0], reply["report"])
        self.assertFalse((self.folder / "overrides.toml").exists())
        self.assertFalse((review_dir / f"picks-film-{_SHA[:12]}.json").exists())

    def test_review_picks_exposes_public_validate_answer(self) -> None:
        self.assertIsNone(review_picks.validate_answer("answers[0]", "film", "keep"))
        self.assertEqual(
            review_picks.validate_answer("answers[0]", "film", {"skip": True}),
            {"skip": True},
        )


class TestRlg11RegularFileOpen(rf.RunCase):
    """RLG-11: request, lock, and review reads reject non-regular files consistently."""

    def test_read_request_file_refuses_directory_and_symlink(self) -> None:
        folder = self.root / "adir"
        folder.mkdir()
        with self.assertRaises(rl_errors.RequestError):
            rl_app.read_request_file(folder)

        if os.name != "nt":  # pragma: only-on posix
            real = self.root / "real.json"
            real.write_bytes(b"{}")
            link = self.root / "link.json"
            link.symlink_to(real)
            with self.assertRaises(rl_errors.RequestError):
                rl_app.read_request_file(link)

    def test_read_review_bytes_refuses_directory_and_lock_refuses_directory(
        self,
    ) -> None:
        folder = self.root / "not_a_file"
        folder.mkdir()
        with self.assertRaises(rl_errors.RequestError):
            rl_review._read_review_bytes(folder)

        with self.assertRaises(rl_errors.RequestError):
            with rl_lock.held(folder, 0.1, "busy"):
                pass  # pragma: no cover - must refuse before entering

        # Cover non-regular fstat and non-directory PermissionError in rl_files.
        sample = self.root / "sample.json"
        sample.write_bytes(b"{}")
        fake_stat = mock.MagicMock(st_mode=stat.S_IFIFO | 0o600)
        with mock.patch("rl_files.os.fstat", return_value=fake_stat):
            with self.assertRaises(rl_files.NotRegularFileError):
                rl_files.read_regular_bounded(sample, 16)
        with mock.patch("rl_files.os.open", side_effect=PermissionError("denied")):
            with self.assertRaises(PermissionError):
                rl_files.read_regular_bounded(sample, 16)

        # fstat or fdopen failure closes the opened descriptor without leaking.
        with (
            mock.patch("rl_files.os.fstat", side_effect=OSError("fstat failed")),
            mock.patch("rl_files.os.close", wraps=os.close) as close_spy,
        ):
            with self.assertRaises(OSError):
                rl_files.open_regular_fd(sample, os.O_RDONLY)
        self.assertEqual(close_spy.call_count, 1)

        with (
            mock.patch("rl_files.os.fdopen", side_effect=OSError("fdopen failed")),
            mock.patch("rl_files.os.close", wraps=os.close) as close_spy,
        ):
            with self.assertRaises(OSError):
                rl_files.open_regular_read(sample)
        self.assertEqual(close_spy.call_count, 1)


if __name__ == "__main__":  # pragma: no cover - direct-invocation entry point
    unittest.main()
