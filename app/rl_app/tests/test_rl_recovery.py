"""Grouped suite: in-app recovery for oversized `project.json` and corrupt `handovers.json`.

Entry point assumptions: run by the parent aggregator's `load_tests` hook; the
fixtures import puts every module on `sys.path`, so the file also runs alone.
"""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import rl_run_fixtures as rf  # noqa: E402 - bootstraps every import below

import rl_bounds  # noqa: E402 - on sys.path once the fixtures are imported
import rl_project  # noqa: E402 - same bootstrap


class TestRecoverProject(rf.RunCase):
    """`recover-project` clears stale ticks or moves broken `handovers.json` aside."""

    def setUp(self) -> None:
        super().setUp()
        self.folder = self.project()

    def test_clears_ticks_from_oversized_project_json(self) -> None:
        data = json.loads((self.folder / "project.json").read_text("utf-8"))
        data["ticks"] = {"pad": "x" * (rl_bounds.PROJECT_BUDGET + 200)}
        self.write_json(self.folder / "project.json", data)
        self.assertEqual(
            self.answer("open-project", {"folder": str(self.folder)})["exit"], 2
        )
        reply = self.answer(
            "recover-project",
            {"folder": str(self.folder), "op": "clear-stale-ticks"},
        )
        self.assertEqual(reply["exit"], 0, reply["report"])
        self.assertEqual(reply["result"]["project"]["ticks"], {})
        self.assertEqual(
            rl_project.open_project(self.folder).ticks,
            {},
        )

    def test_refuses_clear_ticks_when_non_tick_data_stays_oversized(self) -> None:
        data = json.loads((self.folder / "project.json").read_text("utf-8"))
        data["excludes"] = ["x" * (rl_bounds.PROJECT_BUDGET + 200)]
        self.write_json(self.folder / "project.json", data)
        reply = self.answer(
            "recover-project",
            {"folder": str(self.folder), "op": "clear-stale-ticks"},
        )
        self.assertEqual(reply["exit"], 2)
        self.assertIn("still", reply["report"])

    def test_moves_corrupt_or_symlink_handovers_json_aside(self) -> None:
        log = self.folder / "handovers.json"
        log.write_text("{not valid json", encoding="utf-8", newline="\n")
        reply = self.answer(
            "recover-project",
            {"folder": str(self.folder), "op": "move-handovers-aside"},
        )
        self.assertEqual(reply["exit"], 0, reply["report"])
        backup_name = reply["result"]["backup"]
        self.assertTrue(backup_name.startswith("handovers.bad-"))
        self.assertFalse(log.exists())
        self.assertEqual(
            (self.folder / backup_name).read_text("utf-8"), "{not valid json"
        )

        # Dangling symlink is unlinked without following target.
        log.symlink_to(self.root / "never-exists.json")
        sym_reply = self.answer(
            "recover-project",
            {"folder": str(self.folder), "op": "move-handovers-aside"},
        )
        self.assertEqual(sym_reply["exit"], 0, sym_reply["report"])
        self.assertFalse(log.is_symlink())

        # Missing handovers.json is refused cleanly.
        missing = self.answer(
            "recover-project",
            {"folder": str(self.folder), "op": "move-handovers-aside"},
        )
        self.assertEqual(missing["exit"], 2)

    def test_refuses_unknown_op_or_missing_project_json(self) -> None:
        self.assertEqual(
            self.answer(
                "recover-project", {"folder": str(self.folder), "op": "wipe-all"}
            )["exit"],
            2,
        )
        (self.folder / "project.json").unlink()
        self.assertEqual(
            self.answer(
                "recover-project",
                {"folder": str(self.folder), "op": "clear-stale-ticks"},
            )["exit"],
            2,
        )
        missing_dir = self.root / "no-such-folder"
        self.assertEqual(
            self.answer(
                "recover-project",
                {"folder": str(missing_dir), "op": "clear-stale-ticks"},
            )["exit"],
            2,
        )

    def test_clear_ticks_without_lists_and_colliding_backup_names(self) -> None:
        import rl_recovery
        from unittest import mock

        data = json.loads((self.folder / "project.json").read_text("utf-8"))
        data["lists"] = None
        data["ticks"] = {"a": "b"}
        self.write_json(self.folder / "project.json", data)
        reply = self.answer(
            "recover-project",
            {"folder": str(self.folder), "op": "clear-stale-ticks"},
        )
        self.assertEqual(reply["exit"], 0, reply["report"])
        (self.folder / "handovers.bad-20260101T000000Z.json").write_bytes(b"1")
        (self.folder / "handovers.bad-20260101T000000Z-2.json").write_bytes(b"2")
        (self.folder / "handovers.json").write_bytes(b"{bad")
        with mock.patch.object(
            rl_recovery, "_timestamp_tag", return_value="20260101T000000Z"
        ):
            moved = self.answer(
                "recover-project",
                {"folder": str(self.folder), "op": "move-handovers-aside"},
            )
        self.assertEqual(moved["exit"], 0, moved["report"])
        self.assertEqual(
            moved["result"]["backup"], "handovers.bad-20260101T000000Z-3.json"
        )

    def test_refuses_moving_valid_handovers_log_and_holds_lock(self) -> None:
        import contextlib
        import rl_handover_log

        log = self.folder / "handovers.json"
        log.write_text("[]\n", encoding="utf-8", newline="\n")
        entered = []

        @contextlib.contextmanager
        def spy_locked(project: rl_project.Project):  # type: ignore[no-untyped-def]
            entered.append(project.folder)
            yield

        from unittest import mock

        with mock.patch.object(rl_handover_log, "locked", side_effect=spy_locked):
            reply = self.answer(
                "recover-project",
                {"folder": str(self.folder), "op": "move-handovers-aside"},
            )
        self.assertEqual(reply["exit"], 2)
        self.assertIn("valid", reply["report"])
        self.assertEqual(len(entered), 1)
        self.assertTrue(log.exists())

    def test_clear_ticks_refuses_symlinked_project_json(self) -> None:
        target = self.root / "outside-project.json"
        original = (self.folder / "project.json").read_text("utf-8")
        target.write_text(original, encoding="utf-8", newline="\n")
        project_file = self.folder / "project.json"
        project_file.unlink()
        project_file.symlink_to(target)
        reply = self.answer(
            "recover-project",
            {"folder": str(self.folder), "op": "clear-stale-ticks"},
        )
        self.assertEqual(reply["exit"], 2)
        self.assertIn("symbolic link", reply["report"])
        self.assertTrue(project_file.is_symlink())
        self.assertEqual(target.read_text("utf-8"), original)

        # Non-regular entry (directory) at project.json is also refused.
        project_file.unlink()
        project_file.mkdir()
        dir_reply = self.answer(
            "recover-project",
            {"folder": str(self.folder), "op": "clear-stale-ticks"},
        )
        self.assertEqual(dir_reply["exit"], 2)
        self.assertIn("regular file", dir_reply["report"])

    def test_move_handovers_aside_handles_symlink_swapped_at_lock_entry(self) -> None:
        import contextlib
        from collections.abc import Iterator
        from unittest import mock

        import rl_handover_log

        project_file = self.folder / "project.json"
        original_project = project_file.read_text("utf-8")
        log = self.folder / "handovers.json"
        log.write_text("{bad", encoding="utf-8", newline="\n")

        @contextlib.contextmanager
        def swapping_locked(_project: rl_project.Project) -> Iterator[None]:
            # Simulate a race replacing handovers.json after any pre-lock check.
            log.unlink()
            log.symlink_to(project_file)
            yield

        with mock.patch.object(rl_handover_log, "locked", side_effect=swapping_locked):
            reply = self.answer(
                "recover-project",
                {"folder": str(self.folder), "op": "move-handovers-aside"},
            )
        self.assertEqual(reply["exit"], 0, reply["report"])
        self.assertEqual(reply["result"], {"backup": None, "removed_symlink": True})
        self.assertFalse(log.is_symlink())
        self.assertFalse(log.exists())
        self.assertTrue(project_file.exists())
        self.assertEqual(project_file.read_text("utf-8"), original_project)

    def test_move_handovers_aside_refuses_directory(self) -> None:
        log = self.folder / "handovers.json"
        log.mkdir()
        reply = self.answer(
            "recover-project",
            {"folder": str(self.folder), "op": "move-handovers-aside"},
        )
        self.assertEqual(reply["exit"], 2)
        self.assertIn("regular file", reply["report"])
        self.assertTrue(log.is_dir())


if __name__ == "__main__":  # pragma: no cover - direct-invocation entry point
    unittest.main()
