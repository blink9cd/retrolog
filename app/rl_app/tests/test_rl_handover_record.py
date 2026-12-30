"""Grouped suite: `record-handover`, the append-only log, and `handed_over`.

Entry point assumptions: run by the parent aggregator's `load_tests` hook; the
fixtures import puts every module on `sys.path`, so the file also runs alone.
"""

from __future__ import annotations

import errno
import json
import os
import shutil
import sys
import threading
import unittest
from pathlib import Path
from typing import Any
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import rl_handover_fixtures as hf  # noqa: E402 - bootstraps every import below

import rl_gates  # noqa: E402 - on sys.path once the fixtures are imported
import rl_handover_log  # noqa: E402 - same bootstrap
import rl_lock  # noqa: E402 - same bootstrap
import rl_project  # noqa: E402 - same bootstrap


class TestRecord(hf.HandoverCase):
    """A round every gate passes is appended to the log, with its files and `at`."""

    def test_a_ready_round_is_recorded(self) -> None:
        self.ready_round()
        reply = self.record()
        self.assertEqual((reply["exit"], reply["report"]), (0, ""))
        result = reply["result"]
        self.assertIs(result["ok"], True)
        self.assertEqual(result["failed_gates"], [])
        record = result["record"]
        self.assertEqual(
            [key for key in record if key not in ("truncated", "whole")],
            ["service", "round", "at", "account", "files"],
        )
        self.assertEqual(record["account"], self.account_digest())
        self.assertEqual(
            (record["service"], record["round"]), ("letterboxd", "round-001")
        )
        self.assertRegex(record["at"], r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$")
        self.assertEqual(
            [(f["name"], f["rows"]) for f in record["files"]],
            [("letterboxd-001.csv", 2), ("letterboxd-002.csv", 1)],
        )
        logged = self.log()
        self.assertEqual(len(logged), 1)
        self.assertEqual(
            logged[0],
            {k: record[k] for k in ("service", "round", "at", "account", "files")},
        )

    def test_a_round_with_no_ticks_is_refused_and_nothing_logged(self) -> None:
        self.lay_round()
        self.lay_dry_run()
        reply = self.record()
        self.assertEqual(reply["exit"], 2)
        result = reply["result"]
        self.assertIs(result["ok"], False)
        self.assertIsNone(result["record"])
        self.assertEqual(hf.ids(result["failed_gates"]), ["G4", "G5"])
        self.assertIn("G4", reply["report"])
        self.assertFalse((self.folder / "handovers.json").exists())

    def test_files_edited_after_the_check_are_refused(self) -> None:
        folder = self.ready_round()
        self.assertIs(self.check()["result"]["ready"], True)
        (folder / "letterboxd-001.csv").write_text(
            "Title\nX\n", encoding="utf-8", newline="\n"
        )
        reply = self.record()
        self.assertEqual(reply["exit"], 2)
        self.assertEqual(hf.ids(reply["result"]["failed_gates"]), ["G3"])
        self.assertEqual(self.log(), [])

    def test_a_second_handover_appends_and_keeps_the_first(self) -> None:
        self.ready_round()
        self.record()
        first = (self.folder / "handovers.json").read_text(encoding="utf-8")
        # The same account export cannot pass again; a fresh download can.
        self.assertEqual(self.record()["exit"], 2)
        watched = self.account / "watched.csv"
        watched.write_bytes(watched.read_bytes() + b"\n")
        self.ready_round("round-002")
        self.assertEqual(self.record("round-002")["exit"], 0)
        logged = self.log()
        self.assertEqual(len(logged), 2)
        self.assertEqual(logged[0], json.loads(first)[0])

    def test_earlier_records_are_kept_whole_even_with_keys_of_their_own(self) -> None:
        self.ready_round()
        earlier = {
            "service": "goodreads",
            "round": "round-009",
            "at": "2026-12-01T10:00:00Z",
            "files": [{"name": "goodreads-001.csv", "rows": 1, "sha256": "a" * 64}],
            "note": "kept as written",
        }
        self.write_json(self.folder / "handovers.json", [earlier])
        self.assertEqual(self.record()["exit"], 0)
        self.assertEqual(self.log()[0], earlier)

    def test_the_log_is_replaced_atomically(self) -> None:
        self.ready_round()
        with mock.patch.object(os, "replace", wraps=os.replace) as replaced:
            self.record()
        target = Path(replaced.call_args.args[1])
        self.assertEqual(target.name, "handovers.json")


class TestStaleAccount(hf.HandoverCase):
    """An account export from before the last handover cannot pass G4 or G5."""

    def test_a_tick_from_before_a_handover_reads_todo(self) -> None:
        self.ready_round("round-001")
        self.assertEqual(self.record("round-001")["exit"], 0)
        self.lay_round(
            "round-002",
            files={"letterboxd-001.csv": "Title,Year\nD Film,2005\n"},
        )
        reply = self.check("round-002")
        for gate_id in ("G4", "G5"):
            with self.subTest(gate=gate_id):
                gate = self.gate(reply, gate_id)
                self.assertEqual(gate["state"], "todo")
                self.assertEqual(
                    gate["reason"],
                    "download a fresh export: this one predates the last handover",
                )
        self.assertEqual(self.record("round-002")["exit"], 2)
        self.assertEqual(len(self.log()), 1)

    def test_a_fresh_download_clears_it(self) -> None:
        self.ready_round("round-001")
        self.record("round-001")
        watched = self.account / "watched.csv"
        watched.write_bytes(watched.read_bytes() + b"\n")
        self.ready_round("round-002")
        self.assertIs(self.check("round-002")["result"]["ready"], True)

    def test_finder_files_neither_count_nor_clear_staleness(self) -> None:
        self.ready_round("round-001")
        self.record("round-001")
        before = self.account_digest()
        (self.account / "._watched.csv").write_bytes(b"\x00\x05\x16\x07")
        self.assertEqual(self.account_digest(), before)
        self.lay_round(
            "round-002", files={"letterboxd-001.csv": "Title,Year\nD Film,2005\n"}
        )
        gate = self.gate(self.check("round-002"), "G4")
        self.assertEqual((gate["state"], gate["tick"]), ("todo", None))


class TestConcurrentAppends(hf.HandoverCase):
    """Two handovers recorded at once both reach the log."""

    def test_interleaved_appends_keep_both_records(self) -> None:
        letterboxd_account = self.account
        goodreads_account = self.export_inputs(self.folder, "goodreads")
        self.set_project(
            export={
                "letterboxd": {"account": str(letterboxd_account)},
                "goodreads": {"account": str(goodreads_account)},
            }
        )
        self.ready_round()
        letterboxd_ticks = self.read_project()["ticks"]["letterboxd"]
        self.service, self.account = "goodreads", goodreads_account
        self.ready_round()
        goodreads_ticks = self.read_project()["ticks"]["goodreads"]
        self.set_project(
            ticks={"letterboxd": letterboxd_ticks, "goodreads": goodreads_ticks}
        )
        inside, release = threading.Event(), threading.Event()
        original = rl_gates.check_round

        def held(
            project: rl_project.Project,
            service: str,
            folder: Path,
            log: rl_handover_log.Log,
        ) -> rl_gates.RoundCheck:
            """The real gates, held for Letterboxd until the test releases them."""
            if service == "letterboxd":
                inside.set()
                release.wait(timeout=30)
            return original(project, service, folder, log)

        replies: dict[str, Any] = {}

        def run(service: str) -> None:
            replies[service] = self.answer(
                "record-handover",
                {"folder": str(self.folder), "service": service, "round": "round-001"},
            )

        with mock.patch.object(rl_gates, "check_round", held):
            first = threading.Thread(target=run, args=("letterboxd",))
            first.start()
            self.assertTrue(inside.wait(timeout=30))
            second = threading.Thread(target=run, args=("goodreads",))
            second.start()
            # Without the lock the second handover finishes here, on a stale log.
            second.join(timeout=2)
            release.set()
            first.join(timeout=60)
            second.join(timeout=60)
        self.assertEqual(replies["letterboxd"]["exit"], 0, replies["letterboxd"])
        self.assertEqual(replies["goodreads"]["exit"], 0, replies["goodreads"])
        self.assertEqual(
            sorted(record["service"] for record in self.log()),
            ["goodreads", "letterboxd"],
        )

    def test_a_lock_file_planted_as_a_link_is_refused(self) -> None:
        self.ready_round()
        (self.folder / ".handovers.lock").symlink_to(self.folder / "handovers.json")
        reply = self.record()
        self.assertEqual(reply["exit"], 2)
        self.assertIn(".handovers.lock", reply["report"])
        self.assertFalse((self.folder / "handovers.json").exists())

    def test_ticks_withdrawn_while_waiting_for_the_lock_are_seen(self) -> None:
        self.ready_round()
        waiting = threading.Event()
        original = rl_lock._acquire

        def acquire(descriptor: int, timeout: float, busy: str) -> None:
            """The real wait, after saying the recording has reached it."""
            waiting.set()
            original(descriptor, timeout, busy)

        replies: list[dict[str, Any]] = []
        project = rl_project.open_project(self.folder)
        with rl_handover_log.locked(project):
            with mock.patch.object(rl_lock, "_acquire", acquire):
                worker = threading.Thread(target=lambda: replies.append(self.record()))
                worker.start()
                self.assertTrue(waiting.wait(timeout=30))
                self.set_project(ticks={})
        worker.join(timeout=60)
        self.assertEqual(replies[0]["exit"], 2, replies[0])
        self.assertIn("G4", hf.ids(replies[0]["result"]["failed_gates"]))
        self.assertEqual(self.log(), [])

    def test_a_held_lock_times_out_with_a_refusal(self) -> None:
        self.ready_round()
        with (
            rl_handover_log.locked(rl_project.open_project(self.folder)),
            mock.patch.object(rl_handover_log, "LOCK_TIMEOUT", 0.2),
        ):
            reply = self.record()
        self.assertEqual(reply["exit"], 2)
        self.assertIn("another handover", reply["report"])
        self.assertEqual(self.log(), [])


class TestHandedOver(hf.HandoverCase):
    """`handed_over` is the matching log record, or null."""

    def test_a_recorded_round_reports_its_record(self) -> None:
        self.ready_round()
        record = self.record()["result"]["record"]
        handed = self.check()["result"]["handed_over"]
        self.assertEqual(handed, record)

    def test_a_later_round_with_the_same_hashes_reports_the_first(self) -> None:
        self.ready_round("round-001")
        record = self.record("round-001")["result"]["record"]
        shutil.copytree(
            self.service_dir() / "round-001", self.service_dir() / "round-002"
        )
        handed = self.check("round-002")["result"]["handed_over"]
        self.assertEqual(handed, record)
        self.assertEqual(handed["round"], "round-001")

    def test_the_most_recent_match_is_reported(self) -> None:
        self.ready_round("round-001")
        first = self.record("round-001")["result"]["record"]
        older = {**first, "at": "2026-01-01T00:00:00Z"}
        for key in ("truncated", "whole"):
            older.pop(key)
        self.write_json(self.folder / "handovers.json", [*self.log(), older])
        handed = self.check("round-001")["result"]["handed_over"]
        self.assertEqual(handed["at"], "2026-01-01T00:00:00Z")

    def test_another_service_or_other_files_do_not_match(self) -> None:
        self.ready_round("round-001")
        other = {
            "service": "goodreads",
            "round": "round-001",
            "at": "2026-12-01T10:00:00Z",
            "files": [{"name": "goodreads-001.csv", "rows": 1, "sha256": "b" * 64}],
        }
        same_service = {
            **other,
            "service": "letterboxd",
            "round": "round-007",
            "files": [{"name": "letterboxd-001.csv", "rows": 1, "sha256": "b" * 64}],
        }
        self.write_json(self.folder / "handovers.json", [other, same_service])
        self.assertIsNone(self.check()["result"]["handed_over"])


class TestLogRefusals(hf.HandoverCase):
    """A log that cannot be read is refused, never overwritten."""

    def assertRefused(self, reply: dict[str, Any], words: str) -> None:  # noqa: N802 - unittest style
        """`reply` is an exit-2 refusal whose report holds `words`."""
        self.assertEqual(reply["exit"], 2, reply)
        self.assertIn(words, reply["report"])

    def test_a_log_that_is_not_a_list_of_records(self) -> None:
        self.ready_round()
        bad: list[object] = [
            {"handovers": []},
            ["round-001"],
            [{"service": "letterboxd"}],
            [{"service": "imdb", "round": "round-001", "at": "x", "files": []}],
            [
                {
                    "service": "letterboxd",
                    "round": "round-001",
                    "at": "yesterday",
                    "files": [],
                }
            ],
            [
                {
                    "service": "letterboxd",
                    "round": "round-001",
                    "at": "2026-12-01T10:00:00Z",
                    "files": "letterboxd-001.csv",
                }
            ],
            [
                {
                    "service": "letterboxd",
                    "round": "round-001",
                    "at": "2026-12-01T10:00:00Z",
                    "account": "not a digest",
                    "files": [],
                }
            ],
        ]
        for value in bad:
            with self.subTest(value=value):
                self.write_json(self.folder / "handovers.json", value)
                before = (self.folder / "handovers.json").read_bytes()
                for action in ("check-handover", "record-handover"):
                    payload = {
                        "folder": str(self.folder),
                        "service": "letterboxd",
                        "round": "round-001",
                    }
                    self.assertRefused(self.answer(action, payload), "handovers.json")
                self.assertEqual((self.folder / "handovers.json").read_bytes(), before)

    def test_a_log_that_is_not_json(self) -> None:
        self.ready_round()
        (self.folder / "handovers.json").write_bytes(b"[{")
        self.assertRefused(self.check(), "handovers.json")

    def test_an_oversize_log(self) -> None:
        self.ready_round()
        (self.folder / "handovers.json").write_bytes(b"[]")
        with mock.patch.object(rl_handover_log, "MAX_LOG_BYTES", 1):
            self.assertRefused(self.check(), "handovers.json is over")

    def test_a_dangling_log_link_is_refused(self) -> None:
        self.ready_round()
        (self.folder / "handovers.json").symlink_to(self.folder / "gone.json")
        self.assertRefused(self.check(), "handovers.json")
        self.assertRefused(self.record(), "handovers.json")
        self.assertFalse((self.folder / "gone.json").exists())

    def test_a_log_that_leads_out_of_the_project(self) -> None:
        self.ready_round()
        outside = self.root / "outside.json"
        outside.write_text("[]", encoding="utf-8", newline="\n")
        (self.folder / "handovers.json").symlink_to(outside)
        self.assertRefused(self.record(), "outside the project folder")
        self.assertEqual(outside.read_text(encoding="utf-8"), "[]")

    def test_a_lock_open_os_error_is_refused(self) -> None:
        self.ready_round()
        real_open = rl_lock.os.open

        def _fail_lock(
            path: str | bytes | os.PathLike[str] | os.PathLike[bytes],
            flags: int,
            mode: int = 0o777,
        ) -> int:
            if str(path).endswith(rl_handover_log.LOCK_FILE):
                raise OSError(errno.ELOOP, "loop")
            return real_open(path, flags, mode)

        with mock.patch.object(rl_lock.os, "open", side_effect=_fail_lock):
            self.assertRefused(self.record(), "cannot be opened")


class TestFileEntry(unittest.TestCase):
    """`read_file_entry` takes only the names the export tool writes."""

    def entry(self, name: object, rows: object = 1) -> object:
        """The entry read from one file's record, or None."""
        value = {"name": name, "rows": rows, "sha256": "0" * 64}
        return rl_handover_log.read_file_entry(value, "letterboxd")

    def test_the_tools_names_are_read(self) -> None:
        for name in (
            "letterboxd-001.csv",
            "letterboxd-1234.csv",
            "letterboxd-test.csv",
        ):
            with self.subTest(name=name):
                self.assertIsNotNone(self.entry(name))

    def test_any_other_name_is_refused(self) -> None:
        for name in (
            "letterboxd-.csv",
            "letterboxd-01.csv",
            "letterboxd-001.CSV",
            "letterboxd-001.csv.csv",
            "letterboxd-\u202e001.csv",
            "letterboxd-\u200b001.csv",
            "letterboxd-001\n.csv",
            "letterboxd-x.csv",
            "letterboxd-001 .csv",
            7,
            None,
        ):
            with self.subTest(name=name):
                self.assertIsNone(self.entry(name))

    def test_a_row_count_past_a_billion_is_refused(self) -> None:
        self.assertIsNotNone(self.entry("letterboxd-001.csv", rows=10**9))
        for rows in (10**9 + 1, 10**400, -1, True, 1.0):
            with self.subTest(rows=rows):
                self.assertIsNone(self.entry("letterboxd-001.csv", rows=rows))

    def test_only_letterboxd_has_a_test_film_file(self) -> None:
        value = {"name": "goodreads-test.csv", "rows": 1, "sha256": "0" * 64}
        self.assertIsNone(rl_handover_log.read_file_entry(value, "goodreads"))


if __name__ == "__main__":  # pragma: no cover - direct-invocation entry point
    unittest.main()
