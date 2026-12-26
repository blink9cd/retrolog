"""Grouped suite: the envelope, the one action table, and the two answer-only actions.

Entry point assumptions: run by the parent aggregator's `load_tests` hook; the
fixtures import puts every module on `sys.path`, so the file also runs alone.
"""

from __future__ import annotations

import json
import os
import shlex
import shutil
import sys
import tempfile
import unittest
from collections.abc import Mapping
from pathlib import Path
from types import MappingProxyType
from unittest import mock

from hypothesis import HealthCheck, given, settings
from hypothesis import strategies as st

sys.path.insert(0, str(Path(__file__).resolve().parent))

import rl_fixtures as fx  # noqa: E402 - bootstraps every import below

import rl_actions  # noqa: E402 - on sys.path once the fixtures are imported
import rl_bounds  # noqa: E402 - same bootstrap
import rl_dispatch  # noqa: E402 - same bootstrap
import rl_envelope  # noqa: E402 - same bootstrap
import rl_export_run  # noqa: E402 - same bootstrap
import rl_errors  # noqa: E402 - same bootstrap
import rl_handover  # noqa: E402 - same bootstrap
import rl_interpreter  # noqa: E402 - same bootstrap
import rl_project  # noqa: E402 - same bootstrap
import rl_request  # noqa: E402 - same bootstrap
import rl_review  # noqa: E402 - same bootstrap
import rl_runs  # noqa: E402 - same bootstrap
import rl_tools  # noqa: E402 - same bootstrap

# Derandomized so the in-suite run is reproducible; no deadline, because a
# per-example wall clock measures machine load rather than correctness.
settings.register_profile(
    "rl_app_dispatch_properties",
    derandomize=True,
    deadline=None,
    suppress_health_check=[HealthCheck.too_slow],
)
settings.load_profile("rl_app_dispatch_properties")

#: Every core action, in the order `rl_actions.ACTIONS` lists them.
_CORE = (
    "new-project",
    "open-project",
    "save-project",
    "validate-toml",
    "probe-interpreter",
    "command-line",
)


class TestEnvelope(unittest.TestCase):
    """One line of ASCII JSON with the six keys."""

    def test_the_shape(self) -> None:
        text = rl_envelope.envelope("a", 1, "ré", ["w"], {"k": 1})
        self.assertTrue(text.isascii())
        self.assertNotIn("\n", text)
        self.assertEqual(
            json.loads(text),
            {
                "schema": 1,
                "action": "a",
                "exit": 1,
                "report": "ré",
                "warnings": ["w"],
                "result": {"k": 1},
            },
        )

    def test_a_refusal(self) -> None:
        answer = rl_envelope.refused("no")
        self.assertEqual((answer.exit, answer.report, answer.result), (2, "no\n", {}))


class TestTable(unittest.TestCase):
    """One table from the four modules; a name in none of them is refused."""

    def test_the_core_actions_are_served(self) -> None:
        self.assertEqual(tuple(rl_actions.ACTIONS), _CORE)
        for action in _CORE:
            self.assertIs(rl_dispatch.handler_for(action), rl_actions.ACTIONS[action])

    def test_the_run_and_review_tables(self) -> None:
        self.assertEqual(
            sorted(rl_runs.ACTIONS), ["run-parse", "run-resolve", "run-survey"]
        )
        self.assertEqual(sorted(rl_export_run.ACTIONS), ["run-export"])
        # Every run has a line, and so do the three lines the app only shows.
        shown_only = ["probe", "restore", "review-page"]
        self.assertEqual(
            sorted(rl_runs.COMMAND_LINES),
            sorted([*rl_runs.ACTIONS, *rl_export_run.ACTIONS, *shown_only]),
        )
        self.assertEqual(
            sorted(rl_review.ACTIONS), ["review-apply", "review-load", "review-save"]
        )
        self.assertEqual(
            sorted(rl_handover.ACTIONS), ["check-handover", "record-handover"]
        )

    def test_an_unknown_action_is_refused(self) -> None:
        with self.assertRaisesRegex(rl_errors.RequestError, "no handler"):
            rl_dispatch.handler_for("run-bogus")

    def test_a_name_in_two_tables_is_refused(self) -> None:
        def handler(request: rl_request.Request) -> rl_envelope.Answer:
            return rl_envelope.refused("x")  # pragma: no cover - never called

        with self.assertRaisesRegex(ValueError, "twice"):
            rl_dispatch.merge_tables([{"a": handler}, {"a": handler}])

    def test_merged_tables_keep_every_name(self) -> None:
        def handler(request: rl_request.Request) -> rl_envelope.Answer:
            return rl_envelope.refused("x")  # pragma: no cover - never called

        merged = rl_dispatch.merge_tables([{"a": handler}, {"b": handler}])
        self.assertEqual(sorted(merged), ["a", "b"])

    def test_an_os_error_while_answering_is_a_refusal_naming_no_path(self) -> None:
        with mock.patch.object(
            rl_project, "open_project", side_effect=OSError(5, "io", "/secret/path")
        ):
            reply = fx.envelope_of(
                "open-project", {"folder": str(Path("/a").absolute())}
            )
        self.assertEqual((reply["exit"], reply["report"]), (2, "OSError: io\n"))


def _fake_import(missing: str | None) -> mock.Mock:
    """An importer that fails for `missing` and returns a module for anything else."""

    def load(name: str) -> object:
        if name == missing:
            raise ImportError(name)
        return object()

    return mock.Mock(side_effect=load)


class TestProbe(unittest.TestCase):
    """`probe-interpreter`: whether docx and lxml import, and the Python version."""

    def test_this_interpreter(self) -> None:
        reply = fx.envelope_of("probe-interpreter", {})
        version = ".".join(str(part) for part in sys.version_info[:3])
        self.assertEqual(reply["result"]["python"], version)
        self.assertEqual(set(reply["result"]["modules"]), {"docx", "lxml"})

    def test_all_present(self) -> None:
        probe = rl_interpreter.probe(_fake_import(None))
        self.assertEqual(
            (probe.ok, dict(probe.modules)), (True, {"docx": True, "lxml": True})
        )

    def test_one_missing(self) -> None:
        probe = rl_interpreter.probe(_fake_import("docx"))
        self.assertFalse(probe.ok)
        self.assertEqual(dict(probe.modules), {"docx": False, "lxml": True})

    def test_a_missing_module_is_exit_two(self) -> None:
        with mock.patch.object(
            rl_interpreter, "import_module", _fake_import("lxml.etree")
        ):
            reply = fx.envelope_of("probe-interpreter", {})
        self.assertEqual((reply["exit"], reply["result"]["ok"]), (2, False))
        self.assertIn("lxml", reply["report"])

    def test_a_huge_version_is_cut_to_the_reason_budget(self) -> None:
        probe = rl_interpreter.Probe(
            python="\u00e9" * rl_bounds.REPLY_CAP,
            modules={"docx": False, "lxml": True},
        )
        with mock.patch.object(rl_interpreter, "probe", return_value=probe):
            reply = fx.envelope_of("probe-interpreter", {})
        self.assertEqual(reply["exit"], 2)
        self.assertLessEqual(
            rl_bounds.encoded_size(reply["report"]), rl_bounds.REASON_BUDGET
        )
        self.assertLessEqual(
            rl_bounds.encoded_size(reply["result"]), rl_bounds.REASON_BUDGET
        )


def _parse_line(
    project: rl_project.Project, fields: Mapping[str, object]
) -> rl_request.ToolLine:
    """A stand-in for the parse stage's command line."""
    return rl_request.ToolLine(
        "retrolog_parse", ("--path", str(project.folder / "my lists"), *fields)
    )


class TestCommandLine(fx.FolderCase):
    """`command-line`: the run's argv from the runs table, and a line to paste."""

    def _reply(self, body: dict[str, object]) -> dict[str, object]:
        table = MappingProxyType({"run-parse": _parse_line})
        with mock.patch.object(rl_runs, "COMMAND_LINES", table):
            return fx.envelope_of("command-line", body)

    def test_a_known_run(self) -> None:
        folder = self.sample_project()
        reply = self._reply(
            {"folder": str(folder), "run": "run-parse", "fields": {"--x": 1}}
        )
        script = rl_tools.TOOLS / "retrolog_parse" / "retrolog_parse.py"
        argv = [
            sys.executable,
            "-I",
            str(script),
            "--path",
            str(folder / "my lists"),
            "--x",
        ]
        self.assertEqual(reply["result"], {"argv": argv, "text": shlex.join(argv)})

    def test_an_unknown_run_is_refused(self) -> None:
        folder = self.sample_project()
        reply = self._reply({"folder": str(folder), "run": "run-nothing"})
        self.assertEqual(reply["exit"], 2)
        self.assertIn("no command line", str(reply["report"]))

    def test_a_tool_that_is_not_there_is_refused(self) -> None:
        def line(
            project: rl_project.Project, fields: Mapping[str, object]
        ) -> rl_request.ToolLine:
            return rl_request.ToolLine("retrolog_nothing", ())

        folder = self.sample_project()
        table = MappingProxyType({"run-parse": line})
        with mock.patch.object(rl_runs, "COMMAND_LINES", table):
            reply = fx.envelope_of(
                "command-line", {"folder": str(folder), "run": "run-parse"}
            )
        self.assertEqual(reply["exit"], 2)
        self.assertIn("retrolog_nothing", reply["report"])


#: The six keys of every envelope.
_ENVELOPE_KEYS = ["action", "exit", "report", "result", "schema", "warnings"]

#: Stand-ins for a request's folder, resolved against the example's own folder:
#: the project itself, a missing folder, a file, and a relative path.
_FOLDERS = st.sampled_from(["project", "missing", "project/rules.toml", "rel"])

#: Text values a pane, a lists path, or a run name might hold.
_TEXTS = st.one_of(
    st.text(max_size=24),
    st.sampled_from(["schema = 1\n", "[ratings]\n", "run-parse", "lists", "/"]),
)

#: JSON values of any small shape.
_VALUES = st.recursive(
    st.none() | st.booleans() | st.integers() | _TEXTS,
    lambda inner: (
        st.lists(inner, max_size=3) | st.dictionaries(_TEXTS, inner, max_size=3)
    ),
    max_leaves=8,
)

#: A request body keyed as the core actions key theirs.
_BODIES = st.fixed_dictionaries(
    {},
    optional={
        "folder": _FOLDERS,
        "name": st.sampled_from(["rules", "overrides", "export", "other"]),
        "text": _TEXTS,
        "lists": st.one_of(st.none(), _TEXTS),
        "project": st.one_of(
            _VALUES,
            st.fixed_dictionaries(
                {"schema": st.just(1)},
                optional={
                    "lists": st.one_of(st.none(), _TEXTS),
                    "excludes": _VALUES,
                    "stages": _VALUES,
                },
            ),
        ),
        "run": _TEXTS,
        "fields": _VALUES,
    },
)


def _placed(body: dict[str, object], root: Path) -> dict[str, object]:
    """`body` with a folder stand-in made absolute under `root`, except "rel"."""
    folder = body.get("folder")
    if isinstance(folder, str) and folder != "rel":
        return {**body, "folder": str(root / folder)}
    return body


def _answered(action: str, payload: bytes) -> None:
    """Assert `payload` is refused as a request (exit 2) or answered by one envelope."""
    try:
        request = rl_request.parse_request(payload, action)
    except rl_request.RequestError:
        return
    reply = json.loads(rl_dispatch.answer(request))
    assert sorted(reply) == _ENVELOPE_KEYS
    assert reply["exit"] in (0, 1, 2)


@settings(max_examples=60)
@given(st.sampled_from(sorted(rl_actions.ACTIONS)), _BODIES)
def test_fuzz_answer(action: str, body: dict[str, object]) -> None:
    """Every request is one envelope or a request refusal; never a traceback.

    Each example runs in a fresh copy of the sample project under a fresh HOME,
    so nothing it writes or stats can reach the real host.
    """
    root = Path(tempfile.mkdtemp()).resolve()
    try:
        shutil.copytree(fx.SAMPLE_PROJECT, root / "project")
        (root / "home").mkdir()
        payload = json.dumps(_placed(body, root)).encode("utf-8")
        with mock.patch.dict(
            os.environ, {"HOME": str(root / "home"), "USERPROFILE": str(root / "home")}
        ):
            _answered(action, payload)
    finally:
        shutil.rmtree(root)


class TestAnswerProperty(unittest.TestCase):
    """Runs the dispatcher property under unittest so standard test discovery reaches it."""

    def test_answer_never_crashes(self) -> None:
        test_fuzz_answer()


if __name__ == "__main__":  # pragma: no cover - direct-invocation entry point
    unittest.main()
