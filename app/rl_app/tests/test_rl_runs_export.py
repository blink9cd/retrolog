"""Grouped suite: `run-export` in its three modes, its records, and its stage.

Entry point assumptions: run by the parent aggregator's `load_tests` hook; the
fixtures import puts every module on `sys.path`, so the file also runs alone.
"""

from __future__ import annotations

import json
import shutil
import sys
import unittest
from pathlib import Path
from typing import Any
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import rl_run_fixtures as rf  # noqa: E402 - bootstraps every import below

import rl_bounds  # noqa: E402 - on sys.path once the fixtures are imported
import rl_project  # noqa: E402 - same bootstrap
import rl_runs  # noqa: E402 - same bootstrap


class ExportCase(rf.RunCase):
    """A project holding export's sample inputs, its account export outside it."""

    def setUp(self) -> None:
        """Lay out the project, with the account set for the service."""
        super().setUp()
        self.folder = self.project()
        self.account = self.export_inputs(self.folder)
        self._set_account("letterboxd", self.account)

    def _set_account(self, service: str, account: Path) -> None:
        """Point `service` at `account`; Letterboxd's files hold four rows, as the
        contract reply's run did, so its sample splits into two files."""
        path = self.folder / "project.json"
        data = json.loads(path.read_text(encoding="utf-8"))
        settings: dict[str, object] = {"account": str(account)}
        if service == "letterboxd":
            settings["rows_per_file"] = 4
        data["export"] = {service: settings}
        self.write_json(path, data)

    def run_export(self, mode: str, service: str = "letterboxd") -> dict[str, Any]:
        """The `run-export` envelope for `mode`."""
        return self.answer(
            "run-export",
            {"folder": str(self.folder), "service": service, "mode": mode},
        )

    def read(self, path: Path) -> dict[str, Any]:
        """A JSON record the backend wrote."""
        value: dict[str, Any] = json.loads(path.read_text(encoding="utf-8"))
        return value

    def inputs_fingerprint(self, service: str = "letterboxd") -> str:
        """The fingerprint of what an export of `service` reads now."""
        project = rl_project.open_project(self.folder)
        return rl_runs.fingerprint(rl_runs.export_inputs(project, service))


class TestRound(ExportCase):
    """A real round: numbered folders, the round record, and the held outcome."""

    def test_held_items_give_written_with_items_and_the_contract_fields(self) -> None:
        reply = self.run_export("round")
        expected = rf.reply_fixture("run-export-held")
        result = reply["result"]
        self.assertEqual(reply["exit"], 1)
        self.assertEqual(reply["report"], expected["report"])
        for key in ("exit", "outcome", "kinds", "held", "files"):
            self.assertEqual(result[key], expected["result"][key], key)
        self.assertEqual(result["round"], "round-001")
        self.assertEqual(result["fingerprint"], self.inputs_fingerprint())
        record = self.read(
            self.folder / "export" / "letterboxd" / "round-001" / "round.json"
        )
        self.assertEqual(
            record,
            {
                key: result[key]
                for key in ("exit", "fingerprint", "files", "kinds", "held")
            },
        )
        stage = self.stages(self.folder)["export-letterboxd"]
        self.assertEqual(stage["outcome"], "written-with-items")
        self.assertEqual(stage["inputs"], result["inputs"]["export.toml"])

    def test_each_round_takes_the_next_number(self) -> None:
        self.run_export("round")
        (self.folder / "export" / "letterboxd" / "round-notes").mkdir()
        self.assertEqual(self.run_export("round")["result"]["round"], "round-002")

    def test_the_account_export_is_part_of_the_fingerprint(self) -> None:
        first = self.run_export("round")["result"]["fingerprint"]
        watched = self.account / "watched.csv"
        watched.write_bytes(watched.read_bytes() + b"\n")
        self.assertNotEqual(self.run_export("round")["result"]["fingerprint"], first)

    def test_a_refused_round_writes_no_record(self) -> None:
        self.account.rename(self.root / "moved")
        reply = self.run_export("round")
        self.assertEqual((reply["exit"], reply["result"]["outcome"]), (2, "refused"))
        self.assertFalse((self.folder / "export" / "letterboxd" / "round-001").exists())
        self.assertEqual(
            self.stages(self.folder)["export-letterboxd"]["outcome"], "refused"
        )

    def test_broken_export_toml_is_refused_before_run(self) -> None:
        (self.folder / "export.toml").write_text(
            "schema = 9\n", encoding="utf-8", newline="\n"
        )
        for mode in ("round", "dry-run"):
            with self.subTest(mode=mode):
                with mock.patch.object(rl_runs, "run_tool") as run_tool:
                    reply = self.run_export(mode)
                run_tool.assert_not_called()
                self.assertEqual(
                    (reply["exit"], reply["result"]["outcome"]), (2, "refused")
                )
                toml_error = reply["result"]["toml_error"]
                self.assertEqual(toml_error["file"], "export.toml")
                self.assertTrue(toml_error["error"].startswith("export.toml: "))
                self.assertEqual(reply["report"], f"{toml_error['error']}\n")
        self.assertFalse((self.folder / "export" / "letterboxd").exists())
        self.assertEqual(self.stages(self.folder), {})

    def test_a_goodreads_round_reads_the_book_folder(self) -> None:
        account = self.export_inputs(self.folder, "goodreads")
        self._set_account("goodreads", account)
        reply = self.run_export("round", "goodreads")
        result = reply["result"]
        self.assertEqual((reply["exit"], result["held"]), (1, 1), reply)
        self.assertEqual(
            [item["name"] for item in result["files"]], ["goodreads-001.csv"]
        )
        self.assertEqual(result["fingerprint"], self.inputs_fingerprint("goodreads"))
        self.assertIn("export-goodreads", self.stages(self.folder))


class TestDryRunAndTestFilm(ExportCase):
    """The dry run's record beside the rounds, and the test film's own folder."""

    def test_a_dry_run_records_its_exit_and_fingerprint_and_writes_no_round(
        self,
    ) -> None:
        reply = self.run_export("dry-run")
        result = reply["result"]
        self.assertEqual((reply["exit"], result["outcome"]), (1, "written-with-items"))
        self.assertIsNone(result["kinds"])
        self.assertIsNone(result["held"])
        self.assertEqual(result["files"], [])
        record = self.read(self.folder / "export" / "letterboxd" / "dry-run.json")
        self.assertEqual(record["exit"], 1)
        self.assertEqual(record["fingerprint"], self.inputs_fingerprint())
        self.assertEqual(
            sorted(p.name for p in (self.folder / "export" / "letterboxd").iterdir()),
            ["dry-run.json"],
        )

    def test_only_a_round_records_the_export_stage(self) -> None:
        for mode in ("dry-run", "test-film"):
            with self.subTest(mode=mode):
                self.run_export(mode)
                self.assertNotIn("export-letterboxd", self.stages(self.folder))
        self.run_export("round")
        self.assertIn("export-letterboxd", self.stages(self.folder))

    def test_a_refused_dry_run_records_its_exit_without_a_fingerprint(self) -> None:
        self.account.rename(self.root / "moved")
        reply = self.run_export("dry-run")
        self.assertEqual(reply["exit"], 2)
        record = self.read(self.folder / "export" / "letterboxd" / "dry-run.json")
        self.assertEqual((record["exit"], record["fingerprint"]), (2, None))

    def test_a_dry_run_with_no_resolve_folder_still_fingerprints_the_rest(
        self,
    ) -> None:
        shutil.rmtree(self.folder / "resolved-films")
        reply = self.run_export("dry-run")
        self.assertEqual(reply["exit"], 2)
        self.assertEqual(reply["result"]["fingerprint"], self.inputs_fingerprint())

    def test_a_goodreads_test_film_is_refused_by_the_tool(self) -> None:
        account = self.export_inputs(self.folder, "goodreads")
        self._set_account("goodreads", account)
        reply = self.run_export("test-film", "goodreads")
        self.assertEqual((reply["exit"], reply["result"]["outcome"]), (2, "refused"))
        self.assertNotIn("files", reply["result"])

    def test_a_test_film_is_written_to_its_own_folder(self) -> None:
        reply = self.run_export("test-film")
        result = reply["result"]
        self.assertEqual((reply["exit"], result["outcome"]), (0, "clean"), reply)
        self.assertEqual(
            [(f["name"], f["rows"]) for f in result["files"]],
            [("letterboxd-test.csv", 1)],
        )
        self.assertTrue(
            (
                self.folder
                / "export"
                / "letterboxd"
                / "test-film"
                / "letterboxd-test.csv"
            ).is_file()
        )
        self.assertIsNone(result["fingerprint"])

    def test_the_command_line_for_each_mode(self) -> None:
        for mode, flag in (("dry-run", "--dry-run"), ("test-film", "--test-film")):
            with self.subTest(mode=mode):
                line = self.answer(
                    "command-line",
                    {
                        "folder": str(self.folder),
                        "run": "run-export",
                        "fields": {"service": "letterboxd", "mode": mode},
                    },
                )
                self.assertEqual(line["result"]["argv"][-1], flag)
        round_line = self.answer(
            "command-line",
            {
                "folder": str(self.folder),
                "run": "run-export",
                "fields": {"service": "letterboxd", "mode": "round"},
            },
        )
        argv = round_line["result"]["argv"]
        self.assertTrue(argv[argv.index("--out") + 1].endswith("round-001"))


class TestFileListBound(ExportCase):
    """A file list past its budget is cut in the reply and kept whole on disk."""

    def _writer(self, files: int) -> Any:
        """A `run_tool` writing `files` import files where the line says."""

        def fake(tool: str, argv: list[str]) -> rl_runs.ToolRun:
            out = Path(argv[argv.index("--out") + 1])
            out.mkdir(parents=True, exist_ok=True)
            for index in range(files):
                (out / f"letterboxd-{index:05d}.csv").write_bytes(b"Title\nA\n")
            (out / "review.json").write_bytes(b'{"counts": {}}')
            return rl_runs.ToolRun(exit=0, stdout="", stderr="")

        return fake

    def test_a_round_past_the_budget_names_its_record(self) -> None:
        with mock.patch.object(rl_runs, "run_tool", self._writer(4000)):
            result = self.run_export("round")["result"]
        whole = "export/letterboxd/round-001/round.json"
        self.assertEqual((result["truncated"], result["whole"]), (True, whole))
        self.assertLessEqual(
            rl_bounds.encoded_size(result["files"]), rl_bounds.FIELD_BUDGET
        )
        self.assertEqual(len(self.read(self.folder / whole)["files"]), 4000)

    def test_a_test_film_past_the_budget_names_its_folder(self) -> None:
        with mock.patch.object(rl_runs, "run_tool", self._writer(4000)):
            result = self.run_export("test-film")["result"]
        whole = "export/letterboxd/test-film"
        self.assertEqual((result["truncated"], result["whole"]), (True, whole))

    def test_lists_that_fit_and_a_dry_run_are_not_cut(self) -> None:
        for mode in ("round", "dry-run", "test-film"):
            with self.subTest(mode=mode):
                result = self.run_export(mode)["result"]
                self.assertEqual((result["truncated"], result["whole"]), (False, None))


class TestConfinedOutput(ExportCase):
    """The whole `--out` resolves inside the project, its last part too."""

    def test_a_test_film_folder_that_leads_out_is_refused_before_the_run(
        self,
    ) -> None:
        outside = self.root / "outside"
        outside.mkdir()
        services = self.folder / "export" / "letterboxd"
        services.mkdir(parents=True)
        (services / "test-film").symlink_to(outside)
        with mock.patch.object(rl_runs, "run_tool") as run_tool:
            reply = self.run_export("test-film")
        run_tool.assert_not_called()
        self.assertEqual(reply["exit"], 2)
        self.assertIn("outside the project folder", reply["report"])
        self.assertEqual(list(outside.iterdir()), [])

    def test_a_dangling_round_link_is_never_chosen(self) -> None:
        services = self.folder / "export" / "letterboxd"
        services.mkdir(parents=True)
        (services / "round-001").symlink_to(self.root / "gone")
        reply = self.run_export("round")
        self.assertEqual(reply["result"]["round"], "round-002")
        self.assertFalse((self.root / "gone").exists())


class TestFingerprintInputs(ExportCase):
    """Only what the tool reads is hashed; a failed hash after a round is a warning."""

    def test_folders_and_finder_files_are_not_hashed(self) -> None:
        before = self.inputs_fingerprint()
        (self.folder / "resolved-films" / "film-1999.csv").mkdir()
        (self.account / ".DS_Store").write_bytes(b"\x00")
        self.assertEqual(self.inputs_fingerprint(), before)

    def test_a_round_whose_inputs_cannot_be_hashed_is_still_recorded(self) -> None:
        missing = [("missing.csv", self.root / "missing.csv")]
        with mock.patch.object(rl_runs, "export_inputs", return_value=missing):
            reply = self.run_export("round")
        self.assertEqual(reply["exit"], 1)
        self.assertIsNone(reply["result"]["fingerprint"])
        self.assertIn("could not all be read", reply["warnings"][0])
        record = self.read(
            self.folder / "export" / "letterboxd" / "round-001" / "round.json"
        )
        self.assertIsNone(record["fingerprint"])
        self.assertIn("export-letterboxd", self.stages(self.folder))


class TestRefusals(ExportCase):
    """A service with no account export, or a field it does not read, runs nothing."""

    def test_no_account_export_is_refused(self) -> None:
        reply = self.run_export("round", "goodreads")
        self.assertEqual(reply["exit"], 2)
        self.assertIn("account export", reply["report"])

    def test_an_account_that_is_not_text_is_refused(self) -> None:
        path = self.folder / "project.json"
        data = json.loads(path.read_text(encoding="utf-8"))
        data["export"] = {"letterboxd": {"account": 7}}
        self.write_json(path, data)
        reply = self.run_export("round")
        self.assertEqual(reply["exit"], 2)
        self.assertIn("export.letterboxd.account", reply["report"])

    def test_a_service_section_that_is_not_an_object_is_refused(self) -> None:
        path = self.folder / "project.json"
        data = json.loads(path.read_text(encoding="utf-8"))
        data["export"] = {"letterboxd": "zip"}
        self.write_json(path, data)
        reply = self.run_export("round")
        self.assertEqual(reply["exit"], 2)
        self.assertIn("export.letterboxd", reply["report"])

    def test_a_relative_account_is_read_against_the_folder(self) -> None:
        moved = self.folder / "account"
        self.account.rename(moved)
        self._set_account("letterboxd", Path("account"))
        self.assertEqual(self.run_export("dry-run")["exit"], 1)

    def test_a_mode_that_is_not_one_is_refused(self) -> None:
        reply = self.run_export("final")
        self.assertEqual(reply["exit"], 2)
        self.assertIn("mode", reply["report"])


if __name__ == "__main__":  # pragma: no cover - direct-invocation entry point
    unittest.main()
