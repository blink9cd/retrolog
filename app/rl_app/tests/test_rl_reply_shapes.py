"""Grouped suite: each contract reply in `samples/replies/` has the backend's shape.

The page's suites and the browser mock read those fixtures as the replies the
backend sends, so a field the backend adds or drops must show there too. One
test per reply family renders the reply from a real run and compares its key
sets with the fixture's: the envelope's, the result's, and the handover
summary's. The values are checked by each family's own suite.

Entry point assumptions: run by the parent aggregator's `load_tests` hook; the
fixtures import puts every module on `sys.path`, so the file also runs alone.
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

import rl_handover_fixtures as hf  # noqa: E402 - bootstraps every import below
import rl_run_fixtures as rf  # noqa: E402 - same bootstrap

#: The result fields whose own keys are part of the shape, not data.
_NESTED = ("summary",)


def key_shape(reply: dict[str, Any]) -> dict[str, list[str]]:
    """The reply's key sets: the envelope's, the result's, and each nested one's."""
    result = reply["result"]
    shape = {"envelope": sorted(reply), "result": sorted(result)}
    for name in _NESTED:
        if isinstance(result.get(name), dict):
            shape[name] = sorted(result[name])
    return shape


class ShapeCase(unittest.TestCase):
    """The comparison every family makes."""

    def assert_shape(self, rendered: dict[str, Any], fixture: str) -> None:
        """`rendered` has the key sets of `samples/replies/<fixture>.json`."""
        self.assertEqual(key_shape(rendered), key_shape(rf.reply_fixture(fixture)))


class TestParseFamily(rf.RunCase, ShapeCase):
    """`run-parse`: a run with items, and a refusal."""

    def test_a_run_with_items(self) -> None:
        folder = self.project()
        self.parse_lists(folder)
        (folder / "lists" / "23" / "songs.txt").write_bytes(b"Song One - a\n")
        reply = self.answer("run-parse", {"folder": str(folder)})
        self.assert_shape(reply, "run-parse-exit1")

    def test_a_refusal(self) -> None:
        folder = self.project()
        self.parse_lists(folder)
        (folder / "rules.toml").unlink()
        reply = self.answer("run-parse", {"folder": str(folder)})
        self.assert_shape(reply, "refusal")


class TestLetterboxdFamily(hf.HandoverCase, ShapeCase):
    """`run-export` for a round, and `check-handover` for it with ticks to give."""

    def setUp(self) -> None:
        """Split the account's films into files of four rows, as the fixture did."""
        super().setUp()
        settings = {"account": str(self.account), "rows_per_file": 4}
        self.set_project(export={"letterboxd": settings})

    def round_reply(self) -> dict[str, Any]:
        """The `run-export` envelope for a real round."""
        return self.answer(
            "run-export",
            {"folder": str(self.folder), "service": "letterboxd", "mode": "round"},
        )

    def test_a_round(self) -> None:
        self.assert_shape(self.round_reply(), "run-export-held")

    def test_a_check_with_ticks_to_give(self) -> None:
        self.round_reply()
        self.assert_shape(self.check(), "check-handover-todo")


class TestGoodreadsFamily(hf.HandoverCase, ShapeCase):
    """`check-handover` for a Goodreads round."""

    service = "goodreads"

    def test_a_check_ready(self) -> None:
        self.answer(
            "run-export",
            {"folder": str(self.folder), "service": "goodreads", "mode": "round"},
        )
        self.assert_shape(self.check(), "check-handover-ready")


if __name__ == "__main__":  # pragma: no cover - direct-invocation entry point
    unittest.main()
