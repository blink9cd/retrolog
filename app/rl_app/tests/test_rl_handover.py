"""Grouped suite: `check-handover`, each gate in each of its states, and the reply.

Entry point assumptions: run by the parent aggregator's `load_tests` hook; the
fixtures import puts every module on `sys.path`, so the file also runs alone.
"""

from __future__ import annotations

import json
import shutil
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import rl_handover_fixtures as hf  # noqa: E402 - bootstraps every import below
import rl_run_fixtures as rf  # noqa: E402 - same bootstrap

import export_select  # noqa: E402 - on sys.path once the fixtures are imported
import rl_gates  # noqa: E402 - same bootstrap
import rl_project  # noqa: E402 - on sys.path once the fixtures are imported


class TestReady(hf.HandoverCase):
    """A round every gate passes is ready, with its summary and no handover yet."""

    def test_every_gate_passes(self) -> None:
        self.ready_round()
        reply = self.check()
        self.assertEqual((reply["exit"], reply["report"]), (0, ""))
        result = reply["result"]
        self.assertEqual(hf.ids(result["gates"]), ["G1", "G2", "G3", "G4", "G5"])
        digest = self.account_digest()
        self.assertEqual(
            result["gates"],
            [
                {"id": "G1", "state": "pass"},
                {"id": "G2", "state": "pass"},
                {"id": "G3", "state": "pass"},
                {"id": "G4", "state": "pass", "tick": digest},
                {"id": "G5", "state": "pass", "tick": digest},
            ],
        )
        self.assertIs(result["ready"], True)
        self.assertIsNone(result["handed_over"])
        summary = result["summary"]
        self.assertEqual(summary["service"], "letterboxd")
        self.assertEqual(
            summary["files"],
            [
                {"name": "letterboxd-001.csv", "rows": 2},
                {"name": "letterboxd-002.csv", "rows": 1},
            ],
        )
        self.assertEqual(summary["rows"], 3)
        self.assertNotIn("account", summary)
        self.assertEqual((summary["truncated"], summary["whole"]), (False, None))


class TestG1(hf.HandoverCase):
    """The round exited 0, with no held item and no error kind."""

    def test_a_round_with_exit_one_fails(self) -> None:
        self.lay_round(exit=1)
        gate = self.gate(self.check(), "G1")
        self.assertEqual(gate["state"], "fail")
        self.assertIn("exited 1", gate["reason"])

    def test_held_items_fail(self) -> None:
        self.lay_round(held=2)
        gate = self.gate(self.check(), "G1")
        self.assertEqual(gate["state"], "fail")
        self.assertIn("2 held", gate["reason"])

    def test_an_error_kind_fails(self) -> None:
        self.lay_round(kinds={"held-failed": 1, "logged-no-stars": 0})
        gate = self.gate(self.check(), "G1")
        self.assertEqual(gate["state"], "fail")
        self.assertIn("held-failed", gate["reason"])

    def test_missing_review_counts_fail(self) -> None:
        self.lay_round(kinds=None, held=None)
        gate = self.gate(self.check(), "G1")
        self.assertEqual(gate["state"], "fail")
        self.assertIn("review counts", gate["reason"])

    def test_malformed_counts_refuse_the_record(self) -> None:
        cases: list[dict[str, object]] = [
            {"kinds": {"held-failed": "1"}},
            {"kinds": {"held-split": -1}},
            {"kinds": {"held-ambiguous": True}},
            {"kinds": {"logged-no-stars": "many"}},
            {"kinds": {"logged-no-stars": 1}, "held": None},
            {"held": -1},
        ]
        for index, record in enumerate(cases):
            with self.subTest(record=record):
                name = f"round-{index + 1:03d}"
                self.lay_round(name)
                self.rewrite_record(name, **record)
                reply = self.check(name)
                self.assertEqual(reply["exit"], 2)
                self.assertIn("no readable round.json", reply["report"])

    def test_a_real_sample_round_holds_items_and_fails(self) -> None:
        self.set_project(
            export={"letterboxd": {"account": str(self.account), "rows_per_file": 4}}
        )
        ran = self.answer(
            "run-export",
            {"folder": str(self.folder), "service": "letterboxd", "mode": "round"},
        )
        self.assertEqual(ran["exit"], 1)
        reply = self.check()
        self.assertEqual(self.gate(reply, "G1")["state"], "fail")
        self.assertIs(reply["result"]["ready"], False)
        expected = rf.reply_fixture("check-handover-todo")["result"]["summary"]
        summary = reply["result"]["summary"]
        self.assertEqual(summary, expected)


class TestG2(hf.HandoverCase):
    """A dry run exited 0 on the same inputs as the round, and they are unchanged."""

    def test_no_dry_run_fails(self) -> None:
        self.lay_round()
        gate = self.gate(self.check(), "G2")
        self.assertEqual(gate["state"], "fail")
        self.assertIn("no dry run", gate["reason"])

    def test_a_dry_run_that_did_not_exit_zero_fails(self) -> None:
        self.lay_round()
        self.lay_dry_run(exit=1)
        gate = self.gate(self.check(), "G2")
        self.assertEqual(gate["state"], "fail")
        self.assertIn("exited 1", gate["reason"])

    def test_a_dry_run_on_another_account_export_fails(self) -> None:
        self.lay_dry_run()
        watched = self.account / "watched.csv"
        watched.write_bytes(watched.read_bytes() + b"\n")
        self.lay_round()
        gate = self.gate(self.check(), "G2")
        self.assertEqual(gate["state"], "fail")
        self.assertIn("other inputs", gate["reason"])

    def test_a_round_on_the_old_account_export_fails(self) -> None:
        self.lay_round()
        self.lay_dry_run()
        watched = self.account / "watched.csv"
        watched.write_bytes(watched.read_bytes() + b"\n")
        gate = self.gate(self.check(), "G2")
        self.assertEqual(gate["state"], "fail")
        self.assertIn("changed since the round", gate["reason"])

    def test_a_round_with_no_fingerprint_fails(self) -> None:
        self.lay_round(fingerprint=None)
        self.lay_dry_run()
        gate = self.gate(self.check(), "G2")
        self.assertEqual(gate["state"], "fail")
        self.assertIn("no fingerprint", gate["reason"])

    def test_inputs_that_cannot_be_read_now_fail(self) -> None:
        self.ready_round()
        shutil.rmtree(self.account)
        reply = self.check()
        self.assertEqual(self.gate(reply, "G2")["state"], "fail")
        self.assertIn("cannot all be read", self.gate(reply, "G2")["reason"])

    def test_a_malformed_dry_run_record_fails(self) -> None:
        self.lay_round()
        self.lay_dry_run(exit="zero")
        gate = self.gate(self.check(), "G2")
        self.assertEqual(gate["state"], "fail")
        self.assertIn("no dry run", gate["reason"])


class TestG3(hf.HandoverCase):
    """The round's files are byte for byte what it wrote."""

    def test_an_edited_round_file_fails_naming_it(self) -> None:
        folder = self.ready_round()
        (folder / "letterboxd-002.csv").write_text(
            "Title\nD Film\n", encoding="utf-8", newline="\n"
        )
        reply = self.check()
        gate = self.gate(reply, "G3")
        self.assertEqual(gate["state"], "fail")
        self.assertIn("letterboxd-002.csv", gate["reason"])
        self.assertIs(reply["result"]["ready"], False)

    def test_a_missing_round_file_fails(self) -> None:
        folder = self.ready_round()
        (folder / "letterboxd-001.csv").unlink()
        gate = self.gate(self.check(), "G3")
        self.assertEqual(gate["state"], "fail")
        self.assertIn("letterboxd-001.csv is missing", gate["reason"])

    def test_an_import_file_the_round_did_not_write_fails(self) -> None:
        folder = self.ready_round()
        (folder / "letterboxd-003.csv").write_text(
            "Title\nE\n", encoding="utf-8", newline="\n"
        )
        gate = self.gate(self.check(), "G3")
        self.assertEqual(gate["state"], "fail")
        self.assertIn("letterboxd-003.csv", gate["reason"])

    def test_an_import_file_in_another_case_fails(self) -> None:
        folder = self.ready_round()
        (folder / "Letterboxd-003.CSV").write_text(
            "Title\nE\n", encoding="utf-8", newline="\n"
        )
        gate = self.gate(self.check(), "G3")
        self.assertEqual(gate["state"], "fail")
        self.assertIn("Letterboxd-003.CSV", gate["reason"])

    def test_a_round_file_replaced_by_a_link_fails(self) -> None:
        folder = self.ready_round()
        target = self.root / "elsewhere.csv"
        shutil.copyfile(folder / "letterboxd-001.csv", target)
        (folder / "letterboxd-001.csv").unlink()
        (folder / "letterboxd-001.csv").symlink_to(target)
        self.assertEqual(self.gate(self.check(), "G3")["state"], "fail")

    def test_a_round_file_that_cannot_be_read_fails(self) -> None:
        folder = self.ready_round()
        path = folder / "letterboxd-001.csv"
        if sys.platform == "win32":
            real_sha = rl_project.file_sha256

            def _deny(target: Path, *, follow_symlinks: bool = True) -> str:
                if target == path:
                    raise PermissionError("denied")
                return real_sha(target, follow_symlinks=follow_symlinks)

            with mock.patch.object(rl_project, "file_sha256", side_effect=_deny):
                gate = self.gate(self.check(), "G3")
        else:
            path.chmod(0)
            self.addCleanup(path.chmod, 0o600)
            gate = self.gate(self.check(), "G3")
        self.assertEqual(gate["state"], "fail")
        self.assertIn("letterboxd-001.csv cannot be read", gate["reason"])


class TestG4(hf.HandoverCase):
    """The operator's tick for this very account export."""

    def test_no_tick_is_todo(self) -> None:
        self.lay_round()
        self.lay_dry_run()
        gate = self.gate(self.check(), "G4")
        self.assertEqual(
            gate,
            {
                "id": "G4",
                "state": "todo",
                "reason": "tick needed for this account export",
                "tick": self.account_digest(),
            },
        )

    def test_a_new_account_export_returns_the_tick_to_todo(self) -> None:
        self.ready_round()
        self.assertEqual(self.gate(self.check(), "G4")["state"], "pass")
        watched = self.account / "watched.csv"
        watched.write_bytes(watched.read_bytes() + b"\n")
        reply = self.check()
        self.assertEqual(self.gate(reply, "G4")["state"], "todo")
        self.assertEqual(self.gate(reply, "G2")["state"], "fail")

    def test_an_account_export_that_cannot_be_read_fails(self) -> None:
        self.ready_round()
        shutil.rmtree(self.account)
        reply = self.check()
        self.assertEqual(self.gate(reply, "G4")["state"], "fail")
        self.assertIsNone(self.gate(reply, "G4")["tick"])

    def test_ticks_that_are_not_an_object_are_todo(self) -> None:
        self.ready_round()
        self.set_project(ticks={"letterboxd": "all of them"})
        self.assertEqual(self.gate(self.check(), "G4")["state"], "todo")


class TestG5(hf.HandoverCase):
    """Letterboxd's test-film tick, only when the round lists logged-no-stars."""

    def test_listed_logged_no_stars_without_a_tick_is_todo(self) -> None:
        self.lay_round()
        digest = self.account_digest()
        self.tick(fresh_export=digest)
        gate = self.gate(self.check(), "G5")
        self.assertEqual(gate["state"], "todo")
        expected = rf.reply_fixture("check-handover-todo")["result"]["gates"][4]
        self.assertEqual(
            {key: gate[key] for key in ("id", "state", "reason")},
            {key: expected[key] for key in ("id", "state", "reason")},
        )
        self.assertEqual(gate["tick"], digest)

    def test_a_round_without_logged_no_stars_has_no_g5(self) -> None:
        self.lay_round(kinds={"logged-no-stars": 0, "same-date": 1})
        self.lay_dry_run()
        self.tick(fresh_export=self.account_digest())
        reply = self.check()
        self.assertEqual(hf.ids(reply["result"]["gates"]), ["G1", "G2", "G3", "G4"])
        self.assertIs(reply["result"]["ready"], True)

    def test_a_tick_for_another_account_export_is_todo(self) -> None:
        self.ready_round()
        self.tick(fresh_export=self.account_digest(), test_film="0" * 64)
        self.assertEqual(self.gate(self.check(), "G5")["state"], "todo")


class TestKindsPinnedToTheTool(hf.HandoverCase):
    """The kinds the gates read are the export tool's own, through a real round."""

    def test_the_counted_kinds_are_the_tools_names(self) -> None:
        self.assertEqual(
            rl_gates.COUNTED_KINDS,
            export_select.ERROR_KINDS | {export_select.LOGGED_NO_STARS},
        )

    def test_a_real_round_listing_the_kind_asks_for_g5_and_fails_g1(self) -> None:
        round_reply = self.answer(
            "run-export",
            {"folder": str(self.folder), "service": "letterboxd", "mode": "round"},
        )
        self.assertEqual(round_reply["exit"], 1, round_reply["report"])
        review = json.loads(
            (self.service_dir() / "round-001" / "review.json").read_text("utf-8")
        )
        errors = {entry["kind"] for entry in review["entries"] if entry["error"]}
        self.assertTrue(errors)
        self.assertLessEqual(errors, export_select.ERROR_KINDS)
        self.assertGreater(review["counts"][export_select.LOGGED_NO_STARS], 0)
        gates = self.check()["result"]["gates"]
        self.assertIn("G5", hf.ids(gates))
        self.assertEqual({g["id"]: g["state"] for g in gates}["G1"], "fail")


class TestGoodreads(hf.HandoverCase):
    """Goodreads has G6, its remove-first tick for this round, and never G5."""

    service = "goodreads"

    def test_every_gate_passes_with_g6_and_no_g5(self) -> None:
        self.ready_round()
        reply = self.check()
        self.assertEqual(
            hf.ids(reply["result"]["gates"]), ["G1", "G2", "G3", "G4", "G6"]
        )
        self.assertIs(reply["result"]["ready"], True)
        record = self.service_dir() / "round-001" / "round.json"
        self.assertEqual(self.gate(reply, "G6")["tick"], rl_project.file_sha256(record))

    def test_a_remove_first_tick_for_another_round_is_todo(self) -> None:
        self.ready_round("round-002")
        self.tick(fresh_export=self.account_digest(), remove_first="round-001")
        gate = self.gate(self.check("round-002"), "G6")
        self.assertEqual(gate["state"], "todo")
        self.assertIn("remove-first", gate["reason"])

    def test_a_tick_for_a_deleted_round_of_the_same_name_is_todo(self) -> None:
        old = self.ready_round("round-002")
        self.assertEqual(self.gate(self.check("round-002"), "G6")["state"], "pass")
        shutil.rmtree(old)
        self.lay_round("round-002", files={"goodreads-001.csv": "Title,Author\nB,C\n"})
        gate = self.gate(self.check("round-002"), "G6")
        self.assertEqual(gate["state"], "todo")
        record = self.service_dir() / "round-002" / "round.json"
        self.assertEqual(gate["tick"], rl_project.file_sha256(record))

    def test_a_real_round_summary_matches_the_contract(self) -> None:
        ran = self.answer(
            "run-export",
            {"folder": str(self.folder), "service": "goodreads", "mode": "round"},
        )
        self.assertEqual(ran["exit"], 1)
        summary = self.check()["result"]["summary"]
        expected = rf.reply_fixture("check-handover-ready")["result"]["summary"]
        self.assertEqual(summary, expected)


class TestRefusals(hf.HandoverCase):
    """A request the gates cannot be judged for is refused, exit 2."""

    def assertRefused(self, reply: dict[str, object], words: str) -> None:  # noqa: N802 - unittest style
        """`reply` is an exit-2 refusal whose report holds `words`."""
        self.assertEqual(reply["exit"], 2)
        self.assertIn(words, str(reply["report"]))

    def test_a_field_it_does_not_read(self) -> None:
        payload = {
            "folder": str(self.folder),
            "service": "letterboxd",
            "round": "round-001",
            "ticks": {},
        }
        self.assertRefused(self.answer("check-handover", payload), "ticks")

    def test_a_round_name_that_is_not_one(self) -> None:
        self.assertRefused(self.check("../round-001"), "round must be")

    def test_a_service_that_is_not_one(self) -> None:
        payload = {"folder": str(self.folder), "service": "imdb", "round": "round-001"}
        self.assertRefused(self.answer("check-handover", payload), "service")

    def test_a_round_that_does_not_exist(self) -> None:
        self.assertRefused(self.check(), "there is no round-001")

    def test_a_record_that_is_not_json(self) -> None:
        folder = self.lay_round()
        (folder / "round.json").write_bytes(b"{")
        self.assertRefused(self.check(), "no readable round.json")

    def test_a_round_without_a_record(self) -> None:
        folder = self.lay_round()
        (folder / "round.json").unlink()
        self.assertRefused(self.check(), "no readable round.json")

    def test_a_record_naming_a_file_outside_the_round(self) -> None:
        self.lay_round()
        files = [{"name": "../letterboxd-001.csv", "rows": 1, "sha256": "0" * 64}]
        self.rewrite_record("round-001", files=files)
        self.assertRefused(self.check(), "no readable round.json")

    def test_record_shapes_that_are_not_a_round_record(self) -> None:
        bad_files = [
            [{"name": "letterboxd-001.csv", "rows": True, "sha256": "0" * 64}],
            [{"name": "letterboxd-001.csv", "rows": 1, "sha256": "XYZ"}],
            [{"name": "goodreads-001.csv", "rows": 1, "sha256": "0" * 64}],
            ["letterboxd-001.csv"],
            "letterboxd-001.csv",
        ]
        for index, files in enumerate(bad_files):
            with self.subTest(files=files):
                name = f"round-{index + 1:03d}"
                self.lay_round(name)
                self.rewrite_record(name, files=files)
                self.assertRefused(self.check(name), "no readable round.json")
        records: list[dict[str, object]] = [
            {"exit": True},
            {"fingerprint": 7},
            {"kinds": []},
            {"held": "two"},
        ]
        for index, record in enumerate(records):
            with self.subTest(record=record):
                name = f"round-{index + 10:03d}"
                self.lay_round(name)
                self.rewrite_record(name, **record)
                self.assertRefused(self.check(name), "no readable round.json")

    def test_a_round_folder_that_is_a_link_inside_is_refused(self) -> None:
        self.ready_round("round-001")
        (self.service_dir() / "round-003").symlink_to(self.service_dir() / "round-001")
        reply = self.check("round-003")
        self.assertEqual(reply["exit"], 2)
        self.assertIn("is not a round folder", reply["report"])

    def test_a_round_folder_that_leads_out_is_refused(self) -> None:
        outside = self.root / "outside"
        outside.mkdir()
        self.service_dir().mkdir(parents=True)
        (self.service_dir() / "round-001").symlink_to(outside)
        self.assertRefused(self.check(), "outside the project folder")

    def test_no_account_export_chosen_fails_the_input_gates(self) -> None:
        self.ready_round()
        self.set_project(export={})
        reply = self.check()
        self.assertEqual(self.gate(reply, "G2")["state"], "fail")
        self.assertIn("account export", self.gate(reply, "G4")["reason"])


if __name__ == "__main__":  # pragma: no cover - direct-invocation entry point
    unittest.main()
