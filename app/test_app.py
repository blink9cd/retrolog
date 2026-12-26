"""Suite for `app`: the Retrolog Dock app's manifest, its entry file, and its icons.

Nothing here builds, signs or installs the app, and nothing touches the real home
folder: the manifest is only loaded, each run of the entry file points ``HOME`` at a
temporary folder, and the install branch runs with the interpreter probe's subprocess
seam and the kit's own entry both replaced by fakes.

Entry point assumptions: run as a script, so this file's own directory is on `sys.path`
and `import app` resolves the sibling subject, whose import puts the kit on `sys.path`.
"""

from __future__ import annotations

import ast
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from collections.abc import Sequence
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

_HERE = Path(__file__).resolve().parent
_PROJECT = _HERE.parent
sys.path.insert(0, str(_HERE))
# The backend's own modules, imported by bare name; rl_tools first, since its import
# puts the tools' modules on sys.path for the action tables that follow it.
sys.path.insert(1, str(_HERE / "rl_app" / "src"))

import app  # noqa: E402 - beside this file; its import puts the kit on sys.path
import rl_tools  # noqa: E402, F401, I001 - first: the bootstrap rl_dispatch needs
import rl_dispatch  # noqa: E402 - the backend's src/, inserted above
from bounded_run import run_bounded  # noqa: E402 - on sys.path once app is imported
from pak_manifest import Manifest, describe, load_manifest  # noqa: E402 - via app

#: How long one run of the entry file may take.
_RUN_TIMEOUT_SECONDS = 60
#: The quick actions' limit, and the runs': the long runs may be stopped.
_QUICK = (30.0, False)
_RUN = (300.0, True)
#: Each action's timeout and whether the page may cancel it.
_LIMITS = {
    "new-project": _QUICK,
    "open-project": _QUICK,
    "save-project": _QUICK,
    "validate-toml": _QUICK,
    "read-config": _QUICK,
    "save-config": _QUICK,
    "doctor": _QUICK,
    "probe-interpreter": _QUICK,
    "command-line": _QUICK,
    "run-survey": _RUN,
    "run-parse": _RUN,
    "run-resolve": (3600.0, True),
    "run-export": _RUN,
    "read-export-review": _QUICK,
    "run-restore": _RUN,
    "run-probe": (3600.0, True),
    "run-review-page": _RUN,
    "recover-project": _QUICK,
    "review-load": _QUICK,
    "review-save": _QUICK,
    "review-apply": _RUN,
    "check-handover": _QUICK,
    "record-handover": _QUICK,
}
#: The web root's entries that must never ship: development files and tool configs.
_NEVER_SHIPPED = (
    "dev",
    "tests",
    "node_modules",
    "package.json",
    "package-lock.json",
    "eslint.config.mjs",
    "tsconfig.json",
    "playwright.config.mjs",
)
_ICON_DIR = _HERE / "icon"
_SAMPLE_REPORT = _HERE / "samples" / "check-manifest.txt"
#: The review tool, whose page scripts the review pane loads in its own order.
_REVIEW_TOOL = _PROJECT / "retrolog_review"


def _manifest() -> Manifest:
    """The app's manifest, loaded and validated by the kit."""
    return load_manifest(app.MANIFEST)


def _review_scripts() -> tuple[str, ...]:
    """The review tool's page scripts, in the order it inlines them (its ``_SCRIPTS``)."""
    tree = ast.parse((_REVIEW_TOOL / "retrolog_review.py").read_text(encoding="utf-8"))
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(
            isinstance(t, ast.Name) and t.id == "_SCRIPTS" for t in node.targets
        ):
            value = ast.literal_eval(node.value)
            return tuple(str(name) for name in value)
    raise AssertionError("no _SCRIPTS in retrolog_review.py")


class ManifestTest(unittest.TestCase):
    """The manifest loads through the kit and names exactly the backend's actions."""

    def test_loads_with_the_app_identity(self) -> None:
        """Name, display name, document, icons and root are Retrolog's."""
        manifest = _manifest()
        self.assertEqual(manifest.name, "retrolog")
        self.assertEqual(manifest.display_name, "Retrolog")
        self.assertEqual(manifest.bundle_id, "local.pageappkit.retrolog")
        self.assertEqual(manifest.document_kind, "folder")
        self.assertEqual(manifest.new_title, "New Retrolog Project")
        self.assertEqual(manifest.icon, _ICON_DIR / "app-icon.svg")
        self.assertEqual(manifest.small_icon, _ICON_DIR / "app-icon-small.svg")
        self.assertEqual(manifest.python_floor, (3, 12))
        self.assertEqual(manifest.root, _PROJECT)

    def test_declares_exactly_the_backend_actions(self) -> None:
        """Every backend action is declared, and no action the backend lacks."""
        self.assertEqual(set(_manifest().actions), set(rl_dispatch.ACTION_NAMES))

    def test_each_action_runs_the_backend_with_its_own_name(self) -> None:
        """One command shape for all: isolated mode, the backend, its action, the request.

        `-I` runs the child as the install probe certified the interpreter, with no
        user site folder, no PYTHON* variable, and no script folder ahead of the path.
        """
        for name, action in _manifest().actions.items():
            with self.subTest(action=name):
                self.assertEqual(
                    action.command,
                    (
                        "{python}",
                        "-I",
                        "./rl_app/rl_app.py",
                        "--action",
                        name,
                        "--request",
                        "{request}",
                    ),
                )

    def test_each_action_has_its_timeout_and_cancel_flag(self) -> None:
        """The runs get long timeouts and may be canceled; the quick actions not."""
        actions = _manifest().actions
        found = {n: (a.timeout_seconds, a.cancelable) for n, a in actions.items()}
        self.assertEqual(found, _LIMITS)

    def test_adds_no_menu_items(self) -> None:
        """The File menu keeps the kit's fixed items only."""
        self.assertEqual(tuple(_manifest().menu_items), ())

    def test_enables_settings_menu_and_toml_open_file(self) -> None:
        """The manifest enables Settings menu, ``.toml``/``.md``/``.html`` open-file, secrets, and doctor."""
        manifest = _manifest()
        self.assertIs(manifest.settings_menu, True)
        self.assertEqual(manifest.open_file_extensions, (".toml", ".md", ".html"))
        self.assertEqual(manifest.doctor_action, "doctor")
        self.assertEqual(len(manifest.secrets), 1)
        secret = manifest.secrets[0]
        self.assertEqual(secret.id, "tmdb-token")
        self.assertEqual(secret.target, "~/.config/retrolog/tmdb.env")
        self.assertEqual(secret.env_key, "RETROLOG_TMDB_TOKEN")
        self.assertEqual(secret.mode, 0o600)

    def test_ships_only_runtime_web_entries(self) -> None:
        """The page ships, and no development file or tool config does."""
        include = _manifest().web_include
        self.assertEqual(include, ("index.html", "css", "js"))
        for name in _NEVER_SHIPPED:
            with self.subTest(entry=name):
                self.assertNotIn(name, include)

    def test_web_extra_is_the_review_scripts_in_their_order(self) -> None:
        """Each review page script ships under ``vendor/``, from the review tool itself."""
        page = (_REVIEW_TOOL / "page").resolve()
        found = [
            (bundle, source.resolve())
            for bundle, source in _manifest().web_extra.items()
        ]
        expected = [(f"vendor/{name}", page / name) for name in _review_scripts()]
        self.assertEqual(found, expected)

    def test_sample_report_is_what_check_manifest_prints(self) -> None:
        """The hand-verification sample matches the kit's report for this manifest."""
        expected = _SAMPLE_REPORT.read_text(encoding="utf-8")
        self.assertEqual("\n".join(describe(_manifest())) + "\n", expected)


class _FakeRunner:
    """A stand-in for the bounded subprocess run: records each call, answers or raises."""

    def __init__(
        self,
        returncode: int = 0,
        stdout: str = "",
        stderr: str = "",
        error: BaseException | None = None,
    ) -> None:
        """Answer every call with this outcome, or raise *error*."""
        self.done = (returncode, stdout, stderr)
        self.error = error
        self.calls: list[tuple[list[str], float, str]] = []

    def __call__(
        self, argv: Sequence[str], *, timeout: float
    ) -> subprocess.CompletedProcess[str]:
        """Record *argv*, the timeout, and the request file's text; the set outcome."""
        args = list(argv)
        request = Path(args[args.index("--request") + 1]).read_text(encoding="utf-8")
        self.calls.append((args, timeout, request))
        if self.error is not None:
            raise self.error
        code, out, err = self.done
        return subprocess.CompletedProcess(args, code, out, err)


def _reply(exit_code: int, report: str, ok: bool) -> str:
    """A backend envelope answering ``probe-interpreter``."""
    return json.dumps(
        {
            "schema": 1,
            "action": "probe-interpreter",
            "exit": exit_code,
            "report": report,
            "warnings": [],
            "result": {"python": "3.12.1", "modules": {}, "ok": ok},
        }
    )


_PASSING = _reply(0, "Python 3.12.1: docx and lxml import\n", True)


class ProbeTest(unittest.TestCase):
    """The interpreter probe: the backend's own answer decides, and any doubt refuses."""

    def test_runs_the_backend_isolated_with_an_empty_request(self) -> None:
        """The probe is the backend's own action, run by the named interpreter."""
        runner = _FakeRunner(stdout=_PASSING)
        py = Path("/opt/py/bin/python3")
        self.assertIsNone(app.probe_interpreter(py, runner))
        argv, timeout, request = runner.calls[0]
        self.assertEqual(argv[:3], [str(py), "-I", str(app.BACKEND)])
        self.assertEqual(argv[3:5], ["--action", "probe-interpreter"])
        self.assertEqual(json.loads(request), {})
        self.assertEqual(timeout, app.PROBE_TIMEOUT_SECONDS)

    def test_a_refused_probe_gives_the_backend_reason(self) -> None:
        """The backend's own report names the library that does not import."""
        runner = _FakeRunner(
            stdout=_reply(2, "Python 3.12.1: cannot import docx\n", False)
        )
        reason = app.probe_interpreter(Path("python3"), runner)
        self.assertEqual(reason, "Python 3.12.1: cannot import docx")

    def test_an_answer_not_ok_refuses(self) -> None:
        """Exit 0 without ``ok`` true is not a pass."""
        runner = _FakeRunner(stdout=_reply(0, "", False))
        self.assertEqual(
            app.probe_interpreter(Path("python3"), runner), app.NO_REASON_GIVEN
        )

    def test_a_crashed_backend_gives_its_last_stderr_line(self) -> None:
        """A nonzero process exit refuses, naming the backend's last stderr line."""
        runner = _FakeRunner(returncode=1, stderr="Traceback\nSyntaxError: bad\n")
        reason = app.probe_interpreter(Path("python3"), runner)
        self.assertEqual(reason, "the backend exited 1: SyntaxError: bad")

    def test_a_silent_crash_gives_its_exit_code(self) -> None:
        """A nonzero exit with nothing on stderr still refuses."""
        runner = _FakeRunner(returncode=3)
        self.assertEqual(
            app.probe_interpreter(Path("python3"), runner), "the backend exited 3"
        )

    def test_output_that_is_not_one_json_object_refuses(self) -> None:
        """Non-JSON output, or JSON that is not an object, refuses."""
        for out in ("not json", "[1]"):
            with self.subTest(stdout=out):
                runner = _FakeRunner(stdout=out)
                self.assertEqual(
                    app.probe_interpreter(Path("python3"), runner), app.NOT_AN_ANSWER
                )

    def test_a_result_that_is_not_an_object_refuses(self) -> None:
        """A reply without a result object is not a pass."""
        runner = _FakeRunner(stdout=json.dumps({"exit": 0, "result": None}))
        self.assertEqual(
            app.probe_interpreter(Path("python3"), runner), app.NO_REASON_GIVEN
        )

    def test_a_probe_past_its_time_limit_refuses(self) -> None:
        """A hung interpreter is refused, not waited on."""
        runner = _FakeRunner(error=subprocess.TimeoutExpired(["python3"], 60))
        reason = app.probe_interpreter(Path("python3"), runner)
        self.assertEqual(reason, f"no answer in {app.PROBE_TIMEOUT_SECONDS} seconds")

    def test_an_interpreter_that_cannot_start_refuses(self) -> None:
        """An interpreter the system cannot run is refused with its OS reason."""
        runner = _FakeRunner(error=PermissionError(13, "Permission denied"))
        reason = app.probe_interpreter(Path("python3"), runner)
        self.assertEqual(reason, "could not run it: Permission denied")


class _FakeKit:
    """A stand-in for the kit's entry: records the argv it was given; returns 0."""

    def __init__(self) -> None:
        """No calls yet."""
        self.calls: list[list[str]] = []

    def __call__(self, argv: Sequence[str]) -> int:
        """Record *argv*; done."""
        self.calls.append(list(argv))
        return 0


class _FakeProbe:
    """A stand-in for the interpreter probe: records the interpreter; the set reason."""

    def __init__(self, reason: str | None) -> None:
        """Answer every probe with *reason*, ``None`` for a pass."""
        self.reason = reason
        self.calls: list[Path] = []

    def __call__(self, python: Path) -> str | None:
        """Record *python*; the set reason."""
        self.calls.append(python)
        return self.reason


class RunTest(unittest.TestCase):
    """The entry: the probe guards install, and every mode then runs the kit."""

    def test_other_modes_run_the_kit_without_probing(self) -> None:
        """check-manifest and uninstall-app need no interpreter probe."""
        for mode in ("check-manifest", "uninstall-app"):
            with self.subTest(mode=mode):
                kit, probe = _FakeKit(), _FakeProbe("unused")
                code = app.run(["--mode", mode], probe=probe, kit_main=kit)
                self.assertEqual(code, 0)
                self.assertEqual(kit.calls, [["--mode", mode]])
                self.assertEqual(probe.calls, [])

    def test_install_probes_the_named_python_then_runs_the_kit(self) -> None:
        """A passing probe of ``--python`` hands the same argv to the kit."""
        argv = ["--mode", "install-app", "--python", "/opt/py/bin/python3"]
        kit, probe = _FakeKit(), _FakeProbe(None)
        self.assertEqual(app.run(argv, probe=probe, kit_main=kit), 0)
        self.assertEqual(probe.calls, [Path("/opt/py/bin/python3")])
        self.assertEqual(kit.calls, [argv])

    def test_install_without_python_probes_this_interpreter(self) -> None:
        """The kit's own default, this interpreter, is the one probed."""
        kit, probe = _FakeKit(), _FakeProbe(None)
        app.run(["--mode", "install-app"], probe=probe, kit_main=kit)
        self.assertEqual(probe.calls, [Path(sys.executable)])

    def test_a_failed_probe_refuses_the_install_with_exit_2(self) -> None:
        """No kit call, one stderr line naming the interpreter and the reason."""
        kit, probe = _FakeKit(), _FakeProbe("Python 3.12.1: cannot import docx")
        err = io.StringIO()
        with redirect_stderr(err):
            code = app.run(
                ["--mode", "install-app", "--python", "/opt/py/bin/python3"],
                probe=probe,
                kit_main=kit,
            )
        self.assertEqual(code, app.EXIT_COULD_NOT_RUN)
        self.assertEqual(kit.calls, [])
        self.assertEqual(err.getvalue().count("\n"), 1)
        self.assertIn(str(Path("/opt/py/bin/python3")), err.getvalue())
        self.assertIn("cannot import docx", err.getvalue())

    def test_the_default_kit_entry_names_this_manifest(self) -> None:
        """The real kit entry checks this app's manifest."""
        out = io.StringIO()
        with redirect_stderr(io.StringIO()), redirect_stdout(out):
            code = app.run_kit(["--mode", "check-manifest"])
        self.assertEqual(code, 0)
        self.assertIn("manifest OK: retrolog", out.getvalue())


class EntryRunTest(unittest.TestCase):
    """The entry file run as a script, in a fresh interpreter, under a temporary home."""

    def setUp(self) -> None:
        """A temporary home, so no run can read or write the real one."""
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.home = Path(scratch.name)

    def run_entry(self, *argv: str) -> subprocess.CompletedProcess[str]:
        """Run ``app.py`` with *argv* in an isolated interpreter; the finished run."""
        env = {**os.environ, "HOME": str(self.home), "PYTHONDONTWRITEBYTECODE": "1"}
        return run_bounded(
            [sys.executable, "-I", str(_HERE / "app.py"), *argv],
            timeout=_RUN_TIMEOUT_SECONDS,
            env=env,
        )

    def test_help_names_the_modes_the_probe_and_prerequisites(self) -> None:
        """``--help`` runs and documents itself, the interpreter probe included."""
        done = self.run_entry("--help")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn("check-manifest", done.stdout)
        self.assertIn("Prerequisites", done.stdout)
        self.assertIn("python-docx", done.stdout)

    def test_check_manifest_prints_the_sample_report(self) -> None:
        """``--mode check-manifest`` accepts the manifest and prints the sample's report."""
        done = self.run_entry("--mode", "check-manifest")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(done.stdout, _SAMPLE_REPORT.read_text(encoding="utf-8"))
        self.assertEqual(list(self.home.iterdir()), [])


class FindLibraryTest(unittest.TestCase):
    """The upward search for a shared library."""

    def test_finds_the_kit_above_the_entry(self) -> None:
        """The kit is found under an ancestor folder above this file."""
        found = app.find_library(Path(app.__file__).resolve(), "page_app_kit")
        self.assertTrue((found / "page_app_kit.py").is_file())

    def test_a_missing_library_exits_2_naming_it(self) -> None:
        """No library above the start: exit 2, could not run, with one stderr line."""
        err = io.StringIO()
        with tempfile.TemporaryDirectory() as scratch:
            start = Path(scratch) / "app" / "app.py"
            with self.assertRaises(SystemExit) as caught, redirect_stderr(err):
                app.find_library(start, "no_such_library")
        self.assertEqual(caught.exception.code, 2)
        self.assertIn("no_such_library", err.getvalue())
        self.assertEqual(err.getvalue().count("\n"), 1)


class KitShadowTest(unittest.TestCase):
    """A same-named module earlier on ``sys.path`` never runs in the kit's place."""

    def test_a_module_from_elsewhere_is_refused(self) -> None:
        """A module loaded from another folder, or from no file, exits 2 naming it."""
        kit_dir = app.find_library(_HERE / "app.py", "page_app_kit")
        for module_file in (str(_HERE / "page_app_kit.py"), None):
            with self.subTest(module_file=module_file):
                err = io.StringIO()
                with self.assertRaises(SystemExit) as caught, redirect_stderr(err):
                    app.require_found(module_file, kit_dir, "page_app_kit")
                self.assertEqual(caught.exception.code, 2)
                self.assertIn("page_app_kit", err.getvalue())


#: Each suite under `tests/`, run by the hook below (not by top-level discovery), and
#: its floor, skipped tests included, so a file that stops loading fails, never vanishes.
_FLOORS = {"test_live_smoke.py": 8, "test_live_guard.py": 14, "test_icons.py": 3}


def load_tests(
    _loader: unittest.TestLoader, tests: unittest.TestSuite, _pattern: str | None
) -> unittest.TestSuite:
    """unittest's hook: this module's own tests and the grouped suites under `tests/`."""
    folder = str(_HERE / "tests")
    # A loader of its own: the one passed in is still loading this module's folder.
    found = {n: unittest.TestLoader().discover(folder, n, folder) for n in _FLOORS}
    short = [n for n, s in found.items() if s.countTestCases() < _FLOORS[n]]
    assert not short, f"grouped suites below their floors: {short}"
    return unittest.TestSuite([tests, *found.values()])


if __name__ == "__main__":  # pragma: no cover - the suite's direct entry point
    unittest.main()
