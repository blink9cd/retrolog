"""Suite for `rl_app`: the entry point in-process, and the aggregator for `tests/`.

Entry point assumptions: run as a script, so this file's own directory is on
`sys.path` and `import rl_app` resolves the sibling subject. The behavior
suites live in `tests/`, one per module; `load_tests` below adds them, and the
floors keep one that stops being discovered from vanishing unnoticed.
"""

from __future__ import annotations

import contextlib
import io
import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

_HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(_HERE))

import rl_app  # noqa: E402 - import follows the sys.path bootstrap above
import rl_request  # noqa: E402 - on sys.path once the entry point is imported
import rl_tools  # noqa: E402 - same bootstrap

#: Per-file floors. A grouped file that stops being discovered (a rename, a
#: lost `load_tests`) would otherwise drop silently to zero. Raise a floor when
#: you add tests; never lower one to make a run pass. Tool-PREFIXED filenames:
#: mypy names a non-package module by its basename, so a bare `test_cli.py`
#: would collide with another folder's.
_MIN_GROUPED_TESTS_BY_FILE: dict[str, int] = {
    "test_rl_request.py": 31,
    "test_rl_project.py": 48,
    "test_rl_toml.py": 20,
    "test_rl_token.py": 11,
    "test_rl_dispatch.py": 17,
    "test_rl_cli.py": 7,
    "test_rl_runs.py": 32,
    "test_rl_runs_parity.py": 3,
    "test_rl_runs_export.py": 18,
    "test_rl_results.py": 14,
    "test_rl_review.py": 16,
    "test_rl_bounds.py": 17,
    "test_rl_worst_case.py": 9,
    "test_rl_handover.py": 42,
    "test_rl_handover_record.py": 22,
    "test_rl_bounded_answers.py": 9,
    "test_rl_tool_lines.py": 8,
    "test_rl_rounds.py": 10,
    "test_rl_shared.py": 6,
    "test_rl_review_page.py": 6,
    "test_rl_review_merge.py": 2,
    "test_rl_reply_shapes.py": 5,
    "test_rl_config.py": 15,
    "test_rl_doctor.py": 8,
    "test_rl_regressions.py": 13,
    "test_rl_export_review.py": 6,
    "test_rl_tools_run.py": 11,
    "test_rl_recovery.py": 5,
    "test_rl_pro_review_r1.py": 5,
    "test_rl_pro_review_r2.py": 4,
    "test_rl_pro_review_r4.py": 7,
}


def _grouped_suite() -> unittest.TestSuite:
    """Every `test_*.py` under `tests/`, loaded as top-level modules."""
    suite_dir = _HERE / "tests"
    return unittest.TestLoader().discover(str(suite_dir), top_level_dir=str(suite_dir))


def load_tests(
    loader: unittest.TestLoader, tests: unittest.TestSuite, pattern: str | None
) -> unittest.TestSuite:
    """Add the grouped suites under `tests/` to this module's own.

    The gate's walk skips a `tests/` dir, so this hook is the only thing that
    runs those files, and the only thing that measures them under this pair's
    coverage.
    """
    suite = unittest.TestSuite([tests])
    suite.addTest(_grouped_suite())
    return suite


def _tests_by_module(suite: unittest.TestSuite) -> dict[str, int]:
    """Flatten a possibly-nested suite into a per-module test count."""
    counts: dict[str, int] = {}
    for item in suite:
        if isinstance(item, unittest.TestSuite):
            for module, count in _tests_by_module(item).items():
                counts[module] = counts.get(module, 0) + count
        else:
            filename = f"{type(item).__module__}.py"
            counts[filename] = counts.get(filename, 0) + 1
    return counts


class GroupedSuiteDiscoveryTest(unittest.TestCase):
    """Fail loudly when this module's real test load is missing a grouped suite."""

    def test_module_load_includes_the_grouped_suites(self) -> None:
        loaded = unittest.TestLoader().loadTestsFromModule(sys.modules[__name__])
        counts = _tests_by_module(loaded)
        for filename, floor in _MIN_GROUPED_TESTS_BY_FILE.items():
            self.assertGreaterEqual(counts.get(filename, 0), floor, filename)


class MainCase(unittest.TestCase):
    """Drives `rl_app.main` with a request file in a fresh temporary folder."""

    def setUp(self) -> None:
        """Make the folder, removed again when the case ends."""
        self.root = Path(tempfile.mkdtemp()).resolve()
        self.addCleanup(shutil.rmtree, self.root)

    def _main(self, *argv: str) -> tuple[int, str, str]:
        """`main(argv)`'s exit code, stdout and stderr."""
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = rl_app.main(list(argv))
        return code, out.getvalue(), err.getvalue()

    def _request(self, body: bytes) -> str:
        """A request file holding `body`, by path."""
        path = self.root / "request.json"
        path.write_bytes(body)
        return str(path)


class TestMain(MainCase):
    """One action per process: an envelope and exit 0, or exit 2 and one stderr line."""

    def test_an_answered_request_prints_one_envelope(self) -> None:
        request = self._request(b'{"name": "rules", "text": "schema = 9"}')
        code, out, err = self._main("--action", "validate-toml", "--request", request)
        self.assertEqual((code, err), (0, ""))
        self.assertEqual(json.loads(out)["result"]["ok"], False)

    def test_an_unparsable_request_is_exit_two(self) -> None:
        request = self._request(b"{")
        code, out, err = self._main(
            "--action", "probe-interpreter", "--request", request
        )
        self.assertEqual((code, out), (2, ""))
        self.assertEqual(len(err.splitlines()), 1)
        self.assertIn("JSON", err)

    def test_a_missing_request_file_is_exit_two(self) -> None:
        missing = str(self.root / "missing.json")
        code, _, err = self._main("--action", "probe-interpreter", "--request", missing)
        self.assertEqual(code, 2)
        self.assertIn("could not read", err)

    def test_a_request_file_that_is_a_folder_is_exit_two(self) -> None:
        code, _, err = self._main(
            "--action", "probe-interpreter", "--request", str(self.root)
        )
        self.assertEqual(code, 2)
        self.assertIn("not a regular file", err)

    def test_an_oversize_request_file_is_exit_two(self) -> None:
        request = self._request(b" " * (rl_request.MAX_REQUEST_BYTES + 1))
        code, _, err = self._main("--action", "probe-interpreter", "--request", request)
        self.assertEqual(code, 2)
        self.assertIn("bytes", err)

    def test_an_action_in_no_table_is_exit_two(self) -> None:
        request = self._request(b"{}")
        code, out, err = self._main("--action", "run-bogus", "--request", request)
        self.assertEqual((code, out), (2, ""))
        self.assertIn("no handler", err)


class TestProjectRoot(unittest.TestCase):
    """The retrolog project is found by searching upward for the tools' bootstrap."""

    def test_this_tool_finds_its_project(self) -> None:
        self.assertEqual(
            rl_tools.find_project(Path(rl_tools.__file__).resolve()), rl_tools.PROJECT
        )
        self.assertTrue((rl_tools.TOOLS / "retrolog_bootstrap").is_dir())

    def test_a_tree_without_one_is_a_clear_exit(self) -> None:
        root = Path(tempfile.mkdtemp()).resolve()
        self.addCleanup(shutil.rmtree, root)
        with self.assertRaises(SystemExit) as caught:
            rl_tools.find_project(root / "a" / "rl_tools.py")
        self.assertIn("retrolog_bootstrap", str(caught.exception.code))


class TestHelp(unittest.TestCase):
    """`--help` documents both options and the run order."""

    def test_help_names_the_options_and_prerequisites(self) -> None:
        out = io.StringIO()
        with contextlib.redirect_stdout(out), self.assertRaises(SystemExit):
            rl_app.main(["--help"])
        for words in ("--action", "--request", "Prerequisites"):
            self.assertIn(words, out.getvalue())


if __name__ == "__main__":  # pragma: no cover - direct-invocation entry point
    unittest.main()
