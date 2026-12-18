"""Grouped suite: the helpers more than one action shares, each kept in one place.

`rl_lines.read_round_name` is the one check of a round's folder name (the probe
line and both handover actions read it), and `rl_json.write_json` the one writer of
a JSON record (a run's `round.json` and `dry-run.json`, and the review's picks and
answers).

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

import rl_errors  # noqa: E402 - on sys.path once the fixtures are imported
import rl_handover  # noqa: E402 - same bootstrap
import rl_json  # noqa: E402 - same bootstrap
import rl_lines  # noqa: E402 - same bootstrap
import rl_review  # noqa: E402 - same bootstrap
import rl_runs  # noqa: E402 - same bootstrap
import survey_write  # noqa: E402 - same bootstrap


class TestReadRoundName(unittest.TestCase):
    """A numbered round's folder name, or the one refusal."""

    def test_a_round_name_is_answered(self) -> None:
        for name in ("round-001", "round-123456789"):
            with self.subTest(name=name):
                self.assertEqual(rl_lines.read_round_name(name), name)

    def test_anything_else_is_refused_with_one_wording(self) -> None:
        for value in (None, "", "round-1", "../round-001", "round-001/x", 3):
            with self.subTest(value=value):
                with self.assertRaises(rl_errors.RequestError) as caught:
                    rl_lines.read_round_name(value)
                self.assertEqual(
                    str(caught.exception),
                    "round must be a round's folder name, such as round-001",
                )

    def test_no_module_keeps_a_check_of_its_own(self) -> None:
        self.assertFalse(hasattr(rl_handover, "_read_round_name"))
        self.assertFalse(hasattr(rl_lines, "_round_name"))


class TestWriteJson(fx.FolderCase):
    """One JSON record writer: atomic, its folder made, two-space indent, the bytes."""

    def test_writes_atomically_and_answers_the_bytes(self) -> None:
        path = self.root / "a" / "b" / "record.json"
        with mock.patch.object(
            survey_write, "write_atomic_bytes", wraps=survey_write.write_atomic_bytes
        ) as atomic:
            data = rl_json.write_json(path, {"é": [1]})
        atomic.assert_called_once()
        self.assertEqual(path.read_bytes(), data)
        self.assertEqual(data, '{\n  "é": [\n    1\n  ]\n}\n'.encode())
        self.assertEqual(json.loads(data), {"é": [1]})

    def test_no_module_keeps_a_writer_of_its_own(self) -> None:
        self.assertFalse(hasattr(rl_review, "_write_json"))
        self.assertFalse(hasattr(rl_runs, "write_record"))

    def test_lone_surrogate_raises_request_error_without_creating_parent(self) -> None:
        path = self.root / "uncreated" / "record.json"
        with self.assertRaisesRegex(rl_errors.RequestError, "UTF-8"):
            rl_json.write_json(path, {"bad": "\ud800"})
        self.assertFalse(path.parent.exists())


if __name__ == "__main__":  # pragma: no cover - direct-invocation entry point
    unittest.main()
