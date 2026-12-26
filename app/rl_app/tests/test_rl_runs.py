"""Grouped suite: running a tool in-process, the outcome table, the fingerprint, and the
survey, parse and resolve runs against the tools' own sample inputs.

Entry point assumptions: run by the parent aggregator's `load_tests` hook; the
fixtures import puts every module on `sys.path`, so the file also runs alone.
"""

from __future__ import annotations

import contextlib
import hashlib
import json
import re
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import rl_run_fixtures as rf  # noqa: E402 - bootstraps every import below

import rl_bounds  # noqa: E402 - on sys.path once the fixtures are imported
import rl_dispatch  # noqa: E402 - same bootstrap
import rl_runs  # noqa: E402 - same bootstrap
import rl_stages  # noqa: E402 - same bootstrap

#: A stage's `at`: UTC, to the second, with a Z.
_AT = re.compile(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ")


def _sha(path: Path) -> str:
    """The file's SHA-256, hex."""
    return hashlib.sha256(path.read_bytes()).hexdigest()


class TestOutcome(unittest.TestCase):
    """Exit 1 means something different in each tool; one outcome word for the page."""

    def test_the_writing_tools_map_one_to_written_with_items(self) -> None:
        for tool in (
            "retrolog_survey",
            "retrolog_parse",
            "retrolog_resolve",
            "retrolog_export",
        ):
            with self.subTest(tool=tool):
                self.assertEqual(
                    dict(rl_stages.OUTCOME[tool]),
                    {0: "clean", 1: "written-with-items", 2: "refused"},
                )

    def test_review_maps_one_to_refused(self) -> None:
        self.assertEqual(rl_runs.outcome_of("retrolog_review", 1), "refused")

    def test_an_exit_no_tool_gives_is_refused(self) -> None:
        self.assertEqual(rl_runs.outcome_of("retrolog_parse", 7), "refused")
        self.assertEqual(rl_runs.outcome_of("no_such_tool", 0), "refused")


class TestRunTool(unittest.TestCase):
    """The tool's own `main`, its streams captured; it never raises."""

    def test_streams_and_exit_are_captured(self) -> None:
        run = rl_runs.run_tool("retrolog_parse", ["--help"])
        self.assertEqual(run.exit, 0)
        self.assertIn("--rules", run.stdout)
        self.assertEqual(run.report, run.stdout + run.stderr)

    def test_an_argparse_refusal_is_exit_two_named_for_the_tool(self) -> None:
        argv_before = list(sys.argv)
        run = rl_runs.run_tool("retrolog_parse", ["--bogus"])
        self.assertEqual(run.exit, 2)
        self.assertIn("retrolog_parse.py: error", run.stderr)
        self.assertEqual(sys.argv, argv_before)

    def test_an_exception_in_the_tool_is_exit_two(self) -> None:
        module = rl_runs.tool_module("retrolog_parse")
        with mock.patch.object(module, "main", side_effect=OSError(5, "boom", "/x")):
            run = rl_runs.run_tool("retrolog_parse", [])
        self.assertEqual(run.exit, 2)
        self.assertIn("could not run: OSError: boom", run.stderr)
        self.assertNotIn("/x", run.stderr)

    def test_a_system_exit_without_a_number_is_exit_two(self) -> None:
        module = rl_runs.tool_module("retrolog_parse")
        for code, expected in ((None, 0), ("text", 2)):
            with self.subTest(code=code):
                with mock.patch.object(module, "main", side_effect=SystemExit(code)):
                    self.assertEqual(
                        rl_runs.run_tool("retrolog_parse", []).exit, expected
                    )

    def test_a_tool_that_does_not_exist_is_exit_two(self) -> None:
        run = rl_runs.run_tool("retrolog_nothing", [])
        self.assertEqual(run.exit, 2)
        self.assertIn("no tool retrolog_nothing", run.stderr)

    def test_a_tool_that_fails_to_import_is_exit_two_and_not_kept(self) -> None:
        with mock.patch.object(
            rl_runs, "_exec_module", side_effect=ImportError("no docx")
        ):
            run = rl_runs.run_tool("retrolog_probe", [])
        self.assertEqual(run.exit, 2)
        self.assertIn("ImportError: no docx", run.stderr)
        self.assertNotIn("retrolog_probe", sys.modules)

    def test_a_loaded_tool_is_reused(self) -> None:
        self.assertIs(
            rl_runs.tool_module("retrolog_parse"), rl_runs.tool_module("retrolog_parse")
        )


class TestFingerprint(rf.RunCase):
    """SHA-256 over sorted lines of each input's SHA-256 and name; any change changes it.

    The name is in it so that two inputs swapping their contents change it too
    (the earlier contract hashed the digests alone, which a swap left equal).
    """

    def _files(self) -> list[tuple[str, Path]]:
        paths = [self.root / name for name in ("a.csv", "b.toml", "c.zip")]
        for index, path in enumerate(paths):
            path.write_bytes(f"input {index}\n".encode())
        return [(f"inputs/{path.name}", path) for path in paths]

    def test_the_contract_formula(self) -> None:
        inputs = self._files()
        lines = sorted(f"{_sha(path)} {json.dumps(name)}\n" for name, path in inputs)
        expected = hashlib.sha256("".join(lines).encode()).hexdigest()
        self.assertEqual(rl_runs.fingerprint(inputs), expected)
        self.assertEqual(rl_runs.fingerprint(inputs[::-1]), expected)

    def test_any_one_input_changing_changes_it(self) -> None:
        inputs = self._files()
        before = rl_runs.fingerprint(inputs)
        for _, path in inputs:
            with self.subTest(path=path.name):
                original = path.read_bytes()
                path.write_bytes(original + b"x")
                self.assertNotEqual(rl_runs.fingerprint(inputs), before)
                path.write_bytes(original)
                self.assertEqual(rl_runs.fingerprint(inputs), before)

    def test_two_inputs_swapping_contents_changes_it(self) -> None:
        inputs = self._files()
        before = rl_runs.fingerprint(inputs)
        (_, first), (_, second) = inputs[0], inputs[1]
        first_bytes, second_bytes = first.read_bytes(), second.read_bytes()
        first.write_bytes(second_bytes)
        second.write_bytes(first_bytes)
        self.assertNotEqual(rl_runs.fingerprint(inputs), before)

    def test_inputs_are_named_from_their_own_roots(self) -> None:
        folder = self.root / "account"
        (folder / "likes").mkdir(parents=True)
        (folder / "likes" / "films.csv").write_bytes(b"a\n")
        (folder / "watched.csv").write_bytes(b"b\n")
        (folder / ".DS_Store").write_bytes(b"\x00")
        (folder / "._watched.csv").write_bytes(b"\x00")
        (folder / "likes" / "._films.csv").write_bytes(b"\x00")
        self.assertEqual(
            [name for name, _ in rl_runs.account_inputs(folder)],
            ["account/likes/films.csv", "account/watched.csv"],
        )
        single = folder / "watched.csv"
        self.assertEqual(rl_runs.account_inputs(single), [("account", single)])


class TestRunSurvey(rf.RunCase):
    """`run-survey` into `survey/`, with the report's counts and its Markdown."""

    def test_a_clean_survey(self) -> None:
        folder = self.project()
        self.survey_lists(folder)
        reply = self.answer("run-survey", {"folder": str(folder)})
        result = reply["result"]
        self.assertEqual((reply["exit"], result["outcome"]), (0, "clean"), reply)
        self.assertEqual(
            result["counts"], {"groups": 2, "files": 4, "lines": 14, "errors": 0}
        )
        report_md = (folder / "survey" / "report.md").read_text(encoding="utf-8")
        self.assertEqual(result["report_md"], report_md)
        self.assertIn("films: 2 files, 12 lines", reply["report"])
        stage = self.stages(folder)["survey"]
        self.assertEqual((stage["outcome"], stage["inputs"]), ("clean", None))
        self.assertRegex(stage["at"], _AT)
        self.assertEqual(result["project"]["stages"]["survey"], stage)
        self.assertIn("rules.toml", result["inputs"])

    def test_settings_and_excludes_reach_the_tool(self) -> None:
        folder = self.project(
            excludes=["books/*"], survey={"group_depth": 0, "samples": 2}
        )
        self.survey_lists(folder)
        reply = self.answer("run-survey", {"folder": str(folder)})
        self.assertEqual(reply["exit"], 0, reply)
        self.assertEqual(reply["result"]["counts"]["groups"], 1)
        line = self.answer("command-line", {"folder": str(folder), "run": "run-survey"})
        argv = line["result"]["argv"]
        for option in ("--group-depth=0", "--samples=2", "--exclude=books/*"):
            self.assertIn(option, argv)

    def test_no_lists_folder_is_refused_before_a_run(self) -> None:
        folder = self.project(lists=None)
        reply = self.answer("run-survey", {"folder": str(folder)})
        self.assertEqual(reply["exit"], 2)
        self.assertIn("lists folder", reply["report"])
        self.assertEqual(self.stages(folder), {})

    def test_an_unknown_setting_is_refused(self) -> None:
        folder = self.project(survey={"group_dept": 1})
        reply = self.answer("run-survey", {"folder": str(folder)})
        self.assertEqual(reply["exit"], 2)
        self.assertIn("survey.group_dept", reply["report"])

    def test_a_setting_of_the_wrong_type_is_refused(self) -> None:
        for index, value in enumerate((True, None, [1])):
            with self.subTest(value=value):
                folder = self.project(f"p{index}", survey={"samples": value})
                reply = self.answer("run-survey", {"folder": str(folder)})
                self.assertEqual(reply["exit"], 2)
                self.assertIn("survey.samples", reply["report"])

    def test_a_field_the_run_does_not_read_is_refused(self) -> None:
        folder = self.project()
        reply = self.answer("run-survey", {"folder": str(folder), "medium": "film"})
        self.assertEqual(reply["exit"], 2)
        self.assertIn("does not read the field", reply["report"])

    def test_a_missing_folder_field_is_refused(self) -> None:
        reply = self.answer("run-survey", {})
        self.assertEqual(reply["exit"], 2)
        self.assertIn("folder", reply["report"])


class TestBoundedReplies(rf.RunCase):
    """Every run reply stays under the app's 1 MiB cap, and says what it cut."""

    def test_a_huge_tool_report_is_cut_and_the_envelope_fits(self) -> None:
        folder = self.project()

        def chatty(argv: list[str], **seams: object) -> int:
            print("\u00e9" * rl_bounds.REPLY_CAP)
            return 0

        module = rl_runs.tool_module("retrolog_parse")
        with mock.patch.object(module, "main", chatty):
            text = rl_dispatch.answer(rf.fx.parse("run-parse", {"folder": str(folder)}))
        self.assertLess(len(text.encode("ascii")), rl_bounds.REPLY_CAP)
        reply = json.loads(text)
        self.assertTrue(reply["report"].endswith(rl_bounds.REPORT_CUT_NOTE))
        self.assertEqual(
            reply["warnings"], ["the report was cut to fit the app's reply"]
        )

    def test_a_survey_report_past_its_budget_names_the_whole_file(self) -> None:
        folder = self.project()
        self.survey_lists(folder)
        with mock.patch.object(rl_bounds, "FIELD_BUDGET", 64):
            reply = self.answer("run-survey", {"folder": str(folder)})
        result = reply["result"]
        self.assertEqual(
            (result["truncated"], result["whole"]), (True, "survey/report.md")
        )
        whole = (folder / "survey" / "report.md").read_text(encoding="utf-8")
        self.assertTrue(whole.startswith(result["report_md"]))
        self.assertLess(len(result["report_md"]), len(whole))


#: The run time the contract replies record for each stage, a stand-in.
_FIXTURE_AT = "2026-12-15T10:00:00Z"


def without_times(value: object) -> object:
    """`value` with each stage record's run time set to the fixtures' stand-in."""
    if not isinstance(value, dict):
        return value
    stages = value.get("stages")
    if not isinstance(stages, dict):
        return value
    timed = {name: {**record, "at": _FIXTURE_AT} for name, record in stages.items()}
    return {**value, "stages": timed}


class TestRunParse(rf.RunCase):
    """`run-parse` into `parsed/`, matching the app's contract replies."""

    def test_exit_one_matches_the_contract_reply(self) -> None:
        folder = self.project()
        self.parse_lists(folder)
        songs = folder / "lists" / "23" / "songs.txt"
        songs.write_bytes(b"Song One - a\nSong Two - b\n")
        reply = self.answer("run-parse", {"folder": str(folder)})
        expected = rf.reply_fixture("run-parse-exit1")
        self.assertEqual(reply["exit"], expected["exit"])
        self.assertEqual(reply["report"], expected["report"])
        for key, value in expected["result"].items():
            self.assertEqual(without_times(reply["result"][key]), value, key)
        stage = self.stages(folder)["parse"]
        self.assertEqual(stage["outcome"], "written-with-items")
        self.assertEqual(stage["inputs"], _sha(folder / "rules.toml"))
        self.assertEqual(reply["result"]["inputs"]["rules.toml"], stage["inputs"])

    def test_a_refusal_records_stage_and_writes_nothing(self) -> None:
        folder = self.project()
        self.parse_lists(folder)
        (folder / "rules.toml").unlink()
        reply = self.answer("run-parse", {"folder": str(folder)})
        self.assertEqual((reply["exit"], reply["result"]["outcome"]), (2, "refused"))
        self.assertNotIn("kinds", reply["result"])
        self.assertNotIn("toml_error", reply["result"])
        self.assertEqual(self.stages(folder)["parse"]["outcome"], "refused")
        self.assertFalse((folder / "parsed").exists())


class TestRunResolve(rf.RunCase):
    """`run-resolve` per medium, its fetch replaced; film needs the token file."""

    def test_a_film_run_reads_the_cache_and_the_overrides(self) -> None:
        folder = self.project()
        self.resolve_inputs(folder)
        self.write_token()
        reply = self.answer("run-resolve", {"folder": str(folder), "medium": "film"})
        result = reply["result"]
        self.assertEqual((reply["exit"], result["outcome"]), (1, "written-with-items"))
        review = json.loads(
            (folder / "resolved-films" / "review.json").read_text(encoding="utf-8")
        )
        self.assertEqual(review["medium"], "film")
        self.assertEqual(result["kinds"], review["counts"])
        undecided = sum(
            1
            for entry in review["entries"]
            if entry["kind"] in ("ambiguous", "suspect-exact", "not-found")
        )
        self.assertEqual(result["undecided"], undecided)
        self.assertGreater(undecided, 0)
        stage = self.stages(folder)["resolve-film"]
        self.assertEqual(stage["inputs"], _sha(folder / "overrides.toml"))
        line = self.answer(
            "command-line",
            {"folder": str(folder), "run": "run-resolve", "fields": {"medium": "film"}},
        )
        self.assertIn("--overrides", line["result"]["argv"])

    def test_a_book_run_needs_no_token_and_no_overrides_file(self) -> None:
        folder = self.project(resolve={"research": False, "vote_floor": 0})
        self.resolve_inputs(folder, overrides=False)
        self.fetch = rf.resolve_fakes.Answering(default=rf.resolve_fakes.EMPTY_ANSWER)
        reply = self.answer("run-resolve", {"folder": str(folder), "medium": "book"})
        self.assertIn(reply["exit"], (0, 1), reply)
        self.assertNotIn("--overrides", self._argv(folder, "book"))
        self.assertIn("--no-research", self._argv(folder, "book"))
        self.assertIsNone(self.stages(folder)["resolve-book"]["inputs"])
        self.assertIsNone(reply["result"]["inputs"]["overrides.toml"])

    def _argv(self, folder: Path, medium: str) -> list[str]:
        line = self.answer(
            "command-line",
            {"folder": str(folder), "run": "run-resolve", "fields": {"medium": medium}},
        )
        argv: list[str] = line["result"]["argv"]
        return argv

    def test_settings_pass_as_options(self) -> None:
        folder = self.project(
            resolve={
                "directors": "all",
                "vote_ratio": 4.5,
                "vote_floor": 2,
                "research": True,
            }
        )
        argv = self._argv(folder, "film")
        for option in (
            "--directors=all",
            "--vote-ratio=4.5",
            "--vote-floor=2",
            "--research",
        ):
            self.assertIn(option, argv)

    def test_a_research_setting_that_is_not_a_switch_is_refused(self) -> None:
        folder = self.project(resolve={"research": "yes"})
        reply = self.answer("run-resolve", {"folder": str(folder), "medium": "book"})
        self.assertEqual(reply["exit"], 2)
        self.assertIn("resolve.research", reply["report"])

    def test_a_film_run_without_the_token_file_is_refused_before_it_starts(
        self,
    ) -> None:
        folder = self.project()
        self.resolve_inputs(folder)
        with mock.patch.object(rl_runs, "run_tool") as run_tool:
            reply = self.answer(
                "run-resolve", {"folder": str(folder), "medium": "film"}
            )
        run_tool.assert_not_called()
        self.assertEqual((reply["exit"], reply["result"]["outcome"]), (2, "refused"))
        self.assertIn("Settings -> TMDb token", reply["report"])
        self.assertNotIn("umask", reply["report"])
        self.assertNotIn("chmod", reply["report"])
        self.assertNotIn(str(self.home), reply["report"])
        self.assertEqual(self.stages(folder), {})

    def test_a_film_run_with_a_readable_token_file_is_refused(self) -> None:
        folder = self.project()
        self.resolve_inputs(folder)
        self.write_token(mode=0o644)
        token_patch = (
            mock.patch.object(
                rl_runs.rl_token,
                "token_status",
                return_value=rl_runs.rl_token.TokenStatus(
                    True, False, "is mode 644 (must be 600 or stricter)"
                ),
            )
            if sys.platform == "win32"
            else contextlib.nullcontext()
        )
        with mock.patch.object(rl_runs, "run_tool") as run_tool, token_patch:
            reply = self.answer(
                "run-resolve", {"folder": str(folder), "medium": "film"}
            )
        run_tool.assert_not_called()
        self.assertEqual(reply["exit"], 2)
        self.assertIn("644", reply["report"])
        self.assertIn("Fix TMDb token", reply["report"])
        self.assertNotIn("chmod", reply["report"])

    def test_a_medium_that_is_not_one_is_refused(self) -> None:
        folder = self.project()
        for body in ({"medium": "music"}, {}):
            with self.subTest(body=body):
                reply = self.answer("run-resolve", {"folder": str(folder), **body})
                self.assertEqual(reply["exit"], 2)
                self.assertIn("medium", reply["report"])


class TestInputs(rf.RunCase):
    """Every reply carrying the project carries the TOMLs' digests, read now."""

    def test_open_new_and_save_carry_the_inputs(self) -> None:
        folder = self.project()
        opened = self.answer("open-project", {"folder": str(folder)})["result"]
        self.assertEqual(
            opened["inputs"],
            {
                "rules.toml": _sha(folder / "rules.toml"),
                "overrides.toml": None,
                "export.toml": _sha(folder / "export.toml"),
            },
        )
        project = opened["project"]
        saved = self.answer("save-project", {"folder": str(folder), "project": project})
        self.assertEqual(saved["result"]["inputs"], opened["inputs"])
        new = self.answer("new-project", {"folder": str(self.root / "new")})
        self.assertIsNone(new["result"]["inputs"]["overrides.toml"])
        self.assertNotIn("inputs", json.loads((folder / "project.json").read_text()))

    def test_a_toml_that_leads_out_of_the_folder_has_no_digest(self) -> None:
        folder = self.project()
        outside = self.root / "elsewhere.toml"
        outside.write_text("schema = 1\n", encoding="utf-8", newline="\n")
        (folder / "overrides.toml").symlink_to(outside)
        opened = self.answer("open-project", {"folder": str(folder)})
        self.assertIsNone(opened["result"]["inputs"]["overrides.toml"])


if __name__ == "__main__":  # pragma: no cover - direct-invocation entry point
    unittest.main()
