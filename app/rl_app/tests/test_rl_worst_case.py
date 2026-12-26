"""Grouped suite: real maximal replies, rendered and measured against the cap.

`rl_bounds.largest_replies` sums declared budgets; these cases render the reply
each action family gives from inputs at or past every budget (a project at its
bound with every stage recorded, a report and a field past theirs, a review and
answers at theirs) and measure the envelope as printed. A field a budget does
not cover fails here, not at the shell's 1 MiB read.

Entry point assumptions: run by the parent aggregator's `load_tests` hook; the
fixtures import puts every module on `sys.path`, so the file also runs alone.
"""

from __future__ import annotations

import hashlib
import json
import sys
import unittest
from dataclasses import replace
from pathlib import Path
from typing import Any
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import rl_handover_fixtures as hf  # noqa: E402 - bootstraps every import below
import rl_run_fixtures as rf  # noqa: E402 - same bootstrap

import rl_bounds  # noqa: E402 - on sys.path once the fixtures are imported
import rl_dispatch  # noqa: E402 - same bootstrap
import rl_fixtures as fx  # noqa: E402 - same bootstrap
import rl_project  # noqa: E402 - same bootstrap
import rl_runs  # noqa: E402 - same bootstrap
import rl_stages  # noqa: E402 - same bootstrap

#: Past every run budget: the tool's report, and how many import files a round writes.
_HUGE = rl_bounds.REPLY_CAP
_MANY_FILES = 4000

#: Import files with the longest names the handover reads (nine digits): past
#: both handover file budgets.
_LONG_NAMED_FILES = 5000

#: The share of the cap no measured reply may pass.
_BOUND = rl_bounds.REPLY_CAP * rl_bounds.WORST_CASE_SHARE


def read_project(folder: Path) -> dict[str, Any]:
    """The folder's `project.json`, parsed."""
    data: dict[str, Any] = json.loads(
        (folder / "project.json").read_text(encoding="utf-8")
    )
    return data


def fill_project(
    case: fx.FolderCase, folder: Path, *, stored: bool, spare: int
) -> None:
    """Pad `project.json` to `spare` bytes under its bound, with room for every stage.

    The room counts every stage's largest record; `stored` writes them in the file.
    """
    data = read_project(folder)
    if stored:
        data["stages"] = dict.fromkeys(
            rl_stages.STAGE_KEYS, dict(rl_stages.LARGEST_STAGE)
        )
    data["ticks"] = {"pad": ""}
    case.write_json(folder / "project.json", data)
    full = rl_stages.with_full_stages(rl_project.open_project(folder))
    room = rl_project.MAX_PROJECT_BYTES - rl_project.reply_size(full) - spare
    data["ticks"] = {"pad": "x" * room}
    case.write_json(folder / "project.json", data)


def rendered(action: str, payload: object) -> str:
    """The envelope line the backend prints for `payload`."""
    return rl_dispatch.answer(fx.parse(action, payload))


def round_writer(out_files: int) -> Any:
    """A `run_tool` that writes `out_files` import files and a review, as a round."""

    def fake(tool: str, argv: list[str]) -> rl_runs.ToolRun:
        out = Path(argv[argv.index("--out") + 1])
        out.mkdir(parents=True, exist_ok=True)
        for index in range(out_files):
            path = out / f"letterboxd-{index:05d}.csv"
            path.write_text("Title\nA film\n", encoding="utf-8", newline="\n")
        review = {"counts": {"total": out_files}, "items": []}
        (out / "review.json").write_text(
            json.dumps(review), encoding="utf-8", newline="\n"
        )
        return rl_runs.ToolRun(exit=1, stdout="é" * _HUGE, stderr="")

    return fake


class TestRunFamilies(rf.RunCase):
    """A run and an export, each at every budget, stay under the cap's share."""

    def setUp(self) -> None:
        """A project at its bound, every stage recorded at its largest."""
        super().setUp()
        self.folder = self.project()
        self.account = self.export_inputs(self.folder)
        data = read_project(self.folder)
        data["export"] = {"letterboxd": {"account": str(self.account)}}
        self.write_json(self.folder / "project.json", data)
        fill_project(self, self.folder, stored=True, spare=0)

    def measure(self, family: str, line: str) -> dict[str, Any]:
        """Hold `line` under the share and the family's declared budget sum."""
        size = len(line)
        self.assertLessEqual(size, _BOUND, family)
        self.assertLessEqual(size, rl_bounds.largest_replies()[family], family)
        reply: dict[str, Any] = json.loads(line)
        return reply

    def test_a_maximal_parse_run(self) -> None:
        self.parse_lists(self.folder)
        parsed = self.folder / "parsed"
        parsed.mkdir()
        items = [{"line": "é" * 200, "at": f"a.txt:{n}"} for n in range(2000)]
        self.write_json(parsed / "review.json", {"counts": {}, "items": items})
        run = rl_runs.ToolRun(exit=1, stdout="é" * _HUGE, stderr="é" * _HUGE)
        with mock.patch.object(rl_runs, "run_tool", return_value=run):
            line = rendered("run-parse", {"folder": str(self.folder)})
        result = self.measure("run", line)["result"]
        self.assertTrue(result["truncated"])
        self.assertEqual(
            result["project"]["stages"]["parse"]["outcome"], "written-with-items"
        )

    def test_a_maximal_export_round(self) -> None:
        with mock.patch.object(rl_runs, "run_tool", round_writer(_MANY_FILES)):
            line = rendered(
                "run-export",
                {"folder": str(self.folder), "service": "letterboxd", "mode": "round"},
            )
        result = self.measure("export", line)["result"]
        self.assertTrue(result["truncated"])
        self.assertEqual(result["whole"], "export/letterboxd/round-001/round.json")
        record = json.loads((self.folder / result["whole"]).read_text(encoding="utf-8"))
        self.assertEqual(len(record["files"]), _MANY_FILES)
        self.assertLess(len(result["files"]), _MANY_FILES)

    def test_a_maximal_open(self) -> None:
        line = rendered("open-project", {"folder": str(self.folder)})
        reply = self.measure("open-project", line)
        self.assertEqual(reply["exit"], 0, reply["report"])


#: The fields each command line takes, so every builder answers a line.
_LINE_FIELDS: dict[str, dict[str, object]] = {
    "run-resolve": {"medium": "film"},
    "run-export": {"service": "letterboxd", "mode": "round"},
    "probe": {"round": "round-001"},
    "restore": {"backup": "/backups/before.zip"},
    "review-page": {"medium": "book"},
}


class TestCommandLineFamily(rf.RunCase):
    """`command-line` at a project of one-apostrophe excludes stays bounded."""

    def apostrophe_project(self) -> Path:
        """A project at its bound, its room spent on `'` excludes, each quoted large."""
        folder = self.project()
        data = read_project(folder)
        data["export"] = {"letterboxd": {"account": str(self.root / "after.zip")}}
        data["excludes"] = []
        self.write_json(folder / "project.json", data)
        base = rl_project.reply_size(rl_project.open_project(folder))
        # Each `"'"` item and its separator take five bytes in the reply.
        data["excludes"] = ["'"] * ((rl_project.MAX_PROJECT_BYTES - base) // 5)
        self.write_json(folder / "project.json", data)
        return folder

    def test_every_builder_at_the_project_bound(self) -> None:
        folder = self.apostrophe_project()
        for run in rl_runs.COMMAND_LINES:
            with self.subTest(run=run):
                payload = {
                    "folder": str(folder),
                    "run": run,
                    "fields": _LINE_FIELDS.get(run, {}),
                }
                line = rendered("command-line", payload)
                self.assertLessEqual(len(line), _BOUND)
                budget = rl_bounds.largest_replies()["command-line"]
                self.assertLessEqual(len(line), budget)
                reply = json.loads(line)
                self.assertIn(reply["exit"], (0, 2), reply["report"])
                if reply["exit"] == 2:
                    self.assertIn("too long", reply["report"])

    def test_the_report_does_not_repeat_the_line(self) -> None:
        folder = self.project()
        reply = json.loads(
            rendered("command-line", {"folder": str(folder), "run": "run-parse"})
        )
        self.assertEqual(reply["exit"], 0, reply["report"])
        self.assertNotIn(reply["result"]["text"], reply["report"])


class TestReviewLoad(rf.RunCase):
    """A review and its answers, each at its budget, stay under the cap's share."""

    def test_a_maximal_review_load(self) -> None:
        folder = self.project()
        sample = json.loads((rf.REVIEW_SAMPLES / "review.json").read_text("utf-8"))
        review_dir = folder / "resolved-films"
        review_dir.mkdir()
        path = review_dir / "review.json"
        self.write_json(path, sample)
        payload = {"folder": str(folder), "medium": "film"}
        base = len(
            json.dumps(json.loads(rendered("review-load", payload))["result"]["review"])
        )
        sample["entries"][0]["detail"] += "x" * (rl_bounds.REVIEW_BUDGET - base)
        self.write_json(path, sample)
        sha = hashlib.sha256(path.read_bytes()).hexdigest()
        base_answers: dict[str, object] = {"": {"skip": True}}
        pad_key = "x" * (
            rl_bounds.ANSWERS_BUDGET - rl_bounds.encoded_size(base_answers)
        )
        answers: dict[str, object] = {pad_key: {"skip": True}}
        saved = {
            "folder": str(folder),
            "medium": "film",
            "sha": sha,
            "answers": answers,
        }
        self.assertEqual(json.loads(rendered("review-save", saved))["exit"], 0)
        line = rendered("review-load", payload)
        reply = json.loads(line)
        self.assertEqual(reply["exit"], 0, reply["report"])
        self.assertEqual(reply["result"]["answers"], answers)
        self.assertLessEqual(len(line), _BOUND)
        self.assertLessEqual(len(line), rl_bounds.largest_replies()["review-load"])


class TestHandoverFamilies(hf.HandoverCase):
    """A round whose file list passes every budget, checked and recorded."""

    def test_a_maximal_round_checked_and_recorded(self) -> None:
        files = {
            f"letterboxd-{index:09d}.csv": f"Title\nFilm {index}\n"
            for index in range(_LONG_NAMED_FILES)
        }
        self.lay_round(files=files)
        self.lay_dry_run()
        self.tick_all()
        payload = {
            "folder": str(self.folder),
            "service": "letterboxd",
            "round": "round-001",
        }
        line = rendered("record-handover", payload)
        recorded = json.loads(line)
        self.assertEqual(recorded["exit"], 0, recorded["report"])
        self.assertTrue(recorded["result"]["record"]["truncated"])
        self.assertLessEqual(len(line), _BOUND)
        self.assertLessEqual(len(line), rl_bounds.largest_replies()["record-handover"])
        line = rendered("check-handover", payload)
        result = json.loads(line)["result"]
        self.assertTrue(result["summary"]["truncated"])
        self.assertEqual(
            result["summary"]["whole"], "export/letterboxd/round-001/round.json"
        )
        self.assertTrue(result["handed_over"]["truncated"])
        self.assertEqual(result["handed_over"]["whole"], "handovers.json")
        self.assertEqual(result["summary"]["rows"], _LONG_NAMED_FILES)
        self.assertLessEqual(len(line), _BOUND)
        self.assertLessEqual(len(line), rl_bounds.largest_replies()["check-handover"])


class TestStageRoom(rf.RunCase):
    """A project that opens can always record its stages."""

    def test_a_project_just_under_its_room_runs_and_records(self) -> None:
        folder = self.project()
        self.parse_lists(folder)
        fill_project(self, folder, stored=False, spare=0)
        reply = self.answer("run-parse", {"folder": str(folder)})
        self.assertIn(reply["exit"], (0, 1), reply["report"])
        self.assertIn("parse", self.stages(folder))
        self.assertLessEqual(
            rl_project.reply_size(rl_project.open_project(folder)),
            rl_project.MAX_PROJECT_BYTES,
        )

    def test_one_byte_past_its_room_is_refused_before_any_run(self) -> None:
        folder = self.project()
        self.parse_lists(folder)
        fill_project(self, folder, stored=False, spare=-1)
        for action in ("open-project", "run-parse"):
            with self.subTest(action=action):
                with mock.patch.object(rl_runs, "run_tool") as run:
                    reply = self.answer(action, {"folder": str(folder)})
                run.assert_not_called()
                self.assertEqual(reply["exit"], 2)
                self.assertIn("no room to record its stages", reply["report"])
        self.assertFalse((folder / "parsed").exists())


class TestSaveStageRoom(rf.RunCase):
    """save-project refuses settings that leave no room to record a stage."""

    def _sent(self, folder: Path, spare: int) -> dict[str, Any]:
        """Settings to send, `spare` bytes under the room every stage needs."""
        sent = read_project(folder)
        sent["ticks"] = {"pad": ""}
        current = rl_project.open_project(folder)
        view = rl_project.project_from_json(folder, sent)
        view = rl_stages.with_full_stages(replace(view, stages=current.stages))
        room = rl_project.MAX_PROJECT_BYTES - rl_project.reply_size(view) - spare
        sent["ticks"] = {"pad": "x" * room}
        return sent

    def test_one_byte_past_its_room_is_refused_and_nothing_written(self) -> None:
        folder = self.project()
        before = (folder / "project.json").read_bytes()
        sent = self._sent(folder, spare=-1)
        plain = rl_project.project_from_json(folder, sent)
        self.assertLess(rl_project.reply_size(plain), rl_project.MAX_PROJECT_BYTES)
        reply = self.answer("save-project", {"folder": str(folder), "project": sent})
        self.assertEqual(reply["exit"], 2)
        self.assertIn("leaves no room to record its stages", reply["report"])
        self.assertEqual((folder / "project.json").read_bytes(), before)

    def test_settings_exactly_at_their_room_are_saved(self) -> None:
        folder = self.project()
        sent = self._sent(folder, spare=0)
        reply = self.answer("save-project", {"folder": str(folder), "project": sent})
        self.assertEqual(reply["exit"], 0, reply["report"])
        self.assertEqual(read_project(folder)["ticks"], sent["ticks"])


if __name__ == "__main__":  # pragma: no cover - direct-invocation entry point
    unittest.main()
