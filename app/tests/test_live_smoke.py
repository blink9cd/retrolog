"""Live boundary smoke for the Retrolog app: the real bundle, shell, page, and backend.

Nothing here is faked. The app is built and signed into a temporary folder by the kit's
``install-app --dry-bundle`` (which installs nothing and writes nothing under the home),
and its signature is checked with ``codesign --verify --strict``. A sample project is laid
out from the retrolog tools' own sample builders. Then the kit's Swift package runs its
environment-gated live tests against what the bundle holds, twice and in order: first a
``run-parse`` of the sample project through the backend the bundle bakes in, which must
reply exit 0, beside the bundle's own page loaded through the app's window (its module
sets up ``pageApp.receive``, its three ``vendor/`` classic scripts define
``RetrologReview``, and its stylesheet applies) and the confirm sheet, both the kit's own
and the one Retrolog's page asks for over that page; then a ``run-export`` dry run, which
must reply exit 1, as the export sample holds films back by design. The files each run
wrote are then read here.

The whole class is skipped, with the reason, off macOS, outside a GUI login session, without
Swift or codesign, without the signing setting the kit signs with, without Inkscape when
the pre-rendered ``icon/AppIcon.icns`` is absent, or when this interpreter cannot import python-docx and lxml, since the
install's interpreter probe would refuse it.

Entry point assumptions: loaded by ``test_app.py`` from this folder's parent, which puts the
app's entry on ``sys.path``; its import puts the kit and its libraries there in turn.
"""

from __future__ import annotations

import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from typing import ClassVar

# This folder, so the guard module beside this file imports by bare name.
sys.path.insert(0, str(Path(__file__).resolve().parent))

import app
import page_app_kit  # on sys.path once app is imported
import pak_install  # the kit's src/, on sys.path once page_app_kit is imported
from _rl_live_guard import DRY_BUNDLE, Fingerprint, require_dry_bundle, run_watched
from bounded_run import run_bounded  # on sys.path once app is imported
from pak_manifest import load_manifest  # the kit's src/, as above

_APP_DIR = Path(__file__).resolve().parent.parent
_PREBUILT_ICON = _APP_DIR / "icon" / "AppIcon.icns"
_TOOLS = _APP_DIR.parent
_DISPLAY_NAME = "Retrolog"
_SWIFT_PACKAGE = app.find_library(_APP_DIR / "app.py", "page_app_kit") / "app"

sys.path.append(str(app.find_library(_APP_DIR / "app.py", "inkscape_locate")))
from inkscape_locate import discover_inkscape  # noqa: E402 - appended just above

#: The kit's default signing setting, the one ``--dry-bundle`` signs with here.
_SIGNING_CONFIG = Path(page_app_kit.DEFAULT_SIGNING_CONFIG).expanduser()
#: How long building and signing the bundle may take.
_BUNDLE_TIMEOUT_SECONDS = 300
#: How long building the Swift package's tests and running one round of live tests may take.
_SWIFT_TIMEOUT_SECONDS = 480
#: How long ``codesign --verify``, a sample builder, or ``launchctl`` may take.
_TOOL_TIMEOUT_SECONDS = 60
#: The first round: the parse, the page, and both confirm sheets.
_FIRST_FILTER = "test_real_backend_roundtrip|test_real_page_|ConfirmSheet"
_FIRST_TESTS = (
    r"test_real_backend_roundtrip\(\)",
    r"test_real_page_loads\(\)",
    r"test_real_page_confirm_sheet\(\)",
    r"theConfirmSheetIsAWarningWhoseDefaultButtonIsCancel\(\)",
    r"returnOrEscapeOnTheConfirmSheetAnswersNotConfirmed\(key:code:\)",
)
#: The second round: the export dry run alone.
_SECOND_FILTER = "test_real_backend_roundtrip"
#: The export sample's dry run exits 1: it holds five films back by design.
_DRY_RUN_EXIT = 1
#: One rule of the page's own stylesheet (``css/app.css``): the header is a flex row.
_PAGE_STYLE = {"selector": ".toolbar", "property": "display", "value": "flex"}
#: The global the review tool's three classic scripts define between them.
_PAGE_GLOBALS = ["RetrologReview"]
#: The confirm button's words, as the page's ``js/gates.js`` exports them.
_CONFIRM_LABEL = re.compile(r'^export const CONFIRM_LABEL = "([^"]+)";$', re.MULTILINE)
#: The review tool's page scripts the manifest ships under ``vendor/``.
_VENDOR = ("review_storage.js", "review_view.js", "review.js")


def _skip_reason() -> str | None:
    """Why this host cannot run the live smoke, or None when it can."""
    if sys.platform != "darwin":
        return "the Dock app builds and runs on macOS only"
    for tool in ("swift", "codesign", "launchctl"):
        if shutil.which(tool) is None:
            return (
                f"no {tool} on PATH: the bundle cannot be built, signed, or shown here"
            )
    if not _SIGNING_CONFIG.is_file():
        return f"no signing setting at {page_app_kit.DEFAULT_SIGNING_CONFIG}: nothing to sign with"
    if not _PREBUILT_ICON.is_file() and shutil.which(discover_inkscape(None)) is None:
        return (
            "no Inkscape and no pre-rendered icon/AppIcon.icns: "
            "the bundle's icon cannot be drawn"
        )
    if any(importlib.util.find_spec(name) is None for name in ("docx", "lxml")):
        return (
            "this interpreter cannot import python-docx and lxml: the probe refuses it"
        )
    session = run_bounded(["launchctl", "managername"], timeout=_TOOL_TIMEOUT_SECONDS)
    if session.stdout.strip() != "Aqua":
        return "no GUI login session: the page's window and sheets cannot be shown"
    return None


def _real_install_paths() -> tuple[Path, Path]:
    """Where a real install of this app writes under the real home: the app and its state."""
    home = Path.home()
    state = pak_install.state_dir(load_manifest(app.MANIFEST), home)
    return home / "Applications" / f"{_DISPLAY_NAME}.app", state


def bundle_argv(target: Path) -> tuple[list[str], int]:
    """The argv that builds and signs the app into *target* with the kit's dry bundle.

    Returned with the index at which the builder put ``--dry-bundle``, so the guard checks
    the position the builder chose rather than searching for one.
    """
    argv = [sys.executable, str(_APP_DIR / "app.py"), "--mode", "install-app"]
    argv += ["--python", sys.executable]
    index = len(argv)
    argv += [DRY_BUNDLE, str(target), "--signing-config", str(_SIGNING_CONFIG)]
    return argv, index


def _confirm_words() -> dict[str, str]:
    """Handover words in the page's shape, with the page's own confirm label."""
    gates = (_APP_DIR / "web" / "js" / "gates.js").read_text(encoding="utf-8")
    label = _CONFIRM_LABEL.search(gates)
    assert label is not None, "js/gates.js no longer exports CONFIRM_LABEL"
    message = "letterboxd-001.csv: 4 rows\nletterboxd-002.csv: 3 rows\n\n"
    return {
        "title": "Hand over Letterboxd round-001?",
        "message": message + "Letterboxd cannot undo an import.",
        "confirm": label.group(1),
    }


def _write_json(path: Path, value: object) -> Path:
    """Write *value* to *path* as JSON; return the path."""
    path.write_text(json.dumps(value), encoding="utf-8", newline="\n")
    return path


def _read_json(path: Path) -> dict[str, object]:
    """One JSON object read from *path*."""
    value: dict[str, object] = json.loads(path.read_text(encoding="utf-8"))
    return value


@unittest.skipIf(_skip_reason() is not None, _skip_reason() or "")
class LiveBoundaryTest(unittest.TestCase):
    """The signed bundle, and the real shell running the real backend it bakes in."""

    root: ClassVar[Path]
    bundle: ClassVar[Path]
    project: ClassVar[Path]
    built: ClassVar[subprocess.CompletedProcess[str]]
    #: The real install paths' fingerprints before the build, and after it.
    install_paths_before: ClassVar[list[Fingerprint]]
    install_paths_after: ClassVar[list[Fingerprint]]
    settings: ClassVar[dict[str, object]]
    first: ClassVar[subprocess.CompletedProcess[str]]
    second: ClassVar[subprocess.CompletedProcess[str]]

    @classmethod
    def setUpClass(cls) -> None:
        """Build the bundle and the project once, then run both rounds, for every test."""
        scratch = tempfile.TemporaryDirectory(prefix="rl-app-live-")
        # Registered at once, so a setUpClass that fails part way leaks no scratch tree.
        cls.addClassCleanup(scratch.cleanup)
        cls.root = Path(scratch.name)
        (cls.root / "home").mkdir()
        # Compared in the setup, not only in a test, so deselecting that test cannot hide
        # a leak, and compared even when the build raises.
        cls.built, cls.install_paths_before, cls.install_paths_after = run_watched(
            cls._build_bundle, _real_install_paths()
        )
        assert cls.built.returncode == 0, cls.built.stderr[-4000:]
        cls.bundle = cls.root / "bundle" / f"{_DISPLAY_NAME}.app"
        settings_file = cls.bundle / "Contents" / "Resources" / "page-app.json"
        cls.settings = _read_json(settings_file) if settings_file.is_file() else {}
        cls.project = cls._lay_out_project()
        cls.first = cls._run_live_swift_tests(cls._first_round(), _FIRST_FILTER)
        cls.second = cls._run_live_swift_tests(cls._second_round(), _SECOND_FILTER)

    @classmethod
    def _build_bundle(cls) -> subprocess.CompletedProcess[str]:
        """Build and sign the app into ``bundle/`` with the kit's dry bundle; never install."""
        target = cls.root / "bundle"
        target.mkdir()
        argv, index = bundle_argv(target)
        # The real HOME, unlike the Swift runs: codesign finds the signing identity through
        # the user's keychain search list, read from the home. So the exact argv run is
        # first held to a dry build inside the scratch folder, before any process starts,
        # and the class checks the real app path and the kit's real state folder after it.
        require_dry_bundle(argv, index, cls.root)
        return run_bounded(argv, timeout=_BUNDLE_TIMEOUT_SECONDS)

    @classmethod
    def _build_sample(cls, builder: Path, *options: str) -> None:
        """Run one tool's sample builder in isolated mode, as its README does."""
        argv = [sys.executable, "-I", str(builder), *options]
        done = run_bounded(argv, timeout=_TOOL_TIMEOUT_SECONDS)
        assert done.returncode == 0, f"{builder.name} failed: {done.stderr}"

    @classmethod
    def _lay_out_project(cls) -> Path:
        """The app's sample project, with the parse sample's lists and the export sample's
        resolved films and account export (outside the project, as a download would be)."""
        project = cls.root / "project"
        shutil.copytree(_APP_DIR / "samples" / "project", project)
        parse = _TOOLS / "retrolog_parse" / "samples" / "build_parse_tree.py"
        cls._build_sample(parse, "--out", str(project / "lists"))
        export = cls.root / "export-inputs"
        builder = _TOOLS / "retrolog_export" / "samples" / "build_export_inputs.py"
        cls._build_sample(builder, "--out", str(export), "--service", "letterboxd")
        shutil.copytree(export / "resolved", project / "resolved-films")
        shutil.copyfile(export / "export.toml", project / "export.toml")
        data = _read_json(project / "project.json")
        data["export"] = {"letterboxd": {"account": str(export / "account")}}
        _write_json(project / "project.json", data)
        return project

    @classmethod
    def _baked_argv(cls, action: str) -> list[str]:
        """The baked command for *action*, with the baked interpreter in its slot."""
        actions = cls.settings.get("actions")
        assert isinstance(actions, dict), "the bundle baked no actions"
        command = list(actions[action]["command"])
        return [str(cls.settings["python"]), *command[1:]]

    @classmethod
    def _first_round(cls) -> dict[str, str]:
        """The variables for the parse, the page, and the confirm sheets."""
        request = _write_json(cls.root / "parse.json", {"folder": str(cls.project)})
        return {
            "PAGE_APP_KIT_LIVE_ARGV": json.dumps(cls._baked_argv("run-parse")),
            "PAGE_APP_KIT_LIVE_REQUEST": str(request),
            # The page the bundle ships, loaded as the installed app loads it.
            "PAGE_APP_KIT_LIVE_WEB_ROOT": str(
                cls.bundle / "Contents" / "Resources" / "web"
            ),
            "PAGE_APP_KIT_LIVE_WEB_STYLE": json.dumps(_PAGE_STYLE),
            "PAGE_APP_KIT_LIVE_WEB_GLOBALS": json.dumps(_PAGE_GLOBALS),
            "PAGE_APP_KIT_LIVE_CONFIRM": json.dumps(_confirm_words()),
        }

    @classmethod
    def _second_round(cls) -> dict[str, str]:
        """The variables for the export dry run, once the parse has run."""
        fields = {
            "folder": str(cls.project),
            "service": "letterboxd",
            "mode": "dry-run",
        }
        return {
            "PAGE_APP_KIT_LIVE_ARGV": json.dumps(cls._baked_argv("run-export")),
            "PAGE_APP_KIT_LIVE_REQUEST": str(
                _write_json(cls.root / "export.json", fields)
            ),
            "PAGE_APP_KIT_LIVE_EXIT": str(_DRY_RUN_EXIT),
        }

    @classmethod
    def _run_live_swift_tests(
        cls, variables: dict[str, str], pattern: str
    ) -> subprocess.CompletedProcess[str]:
        """Run the kit's live tests matching *pattern* with *variables*, under a temporary
        HOME, so nothing they write reaches the real home, in a build folder of our own."""
        env = {**os.environ, "HOME": str(cls.root / "home"), **variables}
        argv = ["swift", "test", "--package-path", str(_SWIFT_PACKAGE)]
        argv += ["--scratch-path", str(cls.root / "swift-build"), "--filter", pattern]
        return run_bounded(argv, timeout=_SWIFT_TIMEOUT_SECONDS, env=env)

    def assert_passed(
        self, done: subprocess.CompletedProcess[str], tests: tuple[str, ...]
    ) -> None:
        """*done* exited 0 and each of *tests* reported that it passed, not that it skipped."""
        output = done.stdout + done.stderr
        self.assertEqual(done.returncode, 0, output[-4000:])
        for name in tests:
            with self.subTest(test=name):
                # A parameterized test reports its cases' count before "passed".
                self.assertRegex(output, rf"Test {name}( with \d+ test cases)? passed")

    def test_the_dry_bundle_builds_and_left_the_real_install_paths_alone(self) -> None:
        """``install-app --dry-bundle`` exits 0; the real app and state paths are unchanged."""
        self.assertEqual(self.built.returncode, 0, self.built.stderr)
        self.assertIn("built (not installed)", self.built.stdout)
        self.assertEqual(self.install_paths_after, self.install_paths_before)

    def test_the_bundle_verifies_strictly(self) -> None:
        """``codesign --verify --strict`` accepts the signed bundle, vendor scripts and all."""
        argv = ["codesign", "--verify", "--strict", str(self.bundle)]
        done = run_bounded(argv, timeout=_TOOL_TIMEOUT_SECONDS)
        self.assertEqual(done.returncode, 0, done.stderr)

    def test_the_bundle_ships_the_review_scripts_unchanged(self) -> None:
        """``web/vendor/`` holds the review tool's three page scripts, byte for byte."""
        vendor = self.bundle / "Contents" / "Resources" / "web" / "vendor"
        self.assertEqual(sorted(p.name for p in vendor.iterdir()), sorted(_VENDOR))
        for name in _VENDOR:
            source = _TOOLS / "retrolog_review" / "page" / name
            self.assertEqual((vendor / name).read_bytes(), source.read_bytes(), name)

    def test_the_baked_settings_name_the_interpreter_and_the_backend(self) -> None:
        """``page-app.json`` names this interpreter, ``-I``, and an absolute ``rl_app.py``."""
        self.assertEqual(self.settings.get("python"), sys.executable)
        argv = self._baked_argv("run-parse")
        self.assertEqual(argv[1], "-I")
        self.assertEqual(Path(argv[2]), app.BACKEND)

    def test_the_parse_page_and_confirm_round_passes(self) -> None:
        """The parse replied exit 0; the page and both confirm sheets passed."""
        self.assert_passed(self.first, _FIRST_TESTS)

    def test_the_export_dry_run_round_passes(self) -> None:
        """The export dry run replied with its exit, 1, parsed by the core."""
        self.assert_passed(self.second, (r"test_real_backend_roundtrip\(\)",))

    def test_only_the_parse_recorded_its_stage(self) -> None:
        """``project.json`` records the parse clean; only a round records the export stage."""
        stages = _read_json(self.project / "project.json")["stages"]
        assert isinstance(stages, dict)
        self.assertEqual(stages["parse"]["outcome"], "clean")
        self.assertNotIn("export-letterboxd", stages)
        self.assertTrue((self.project / "parsed" / "review.json").is_file())

    def test_the_dry_run_recorded_a_fingerprint_and_wrote_no_round(self) -> None:
        """``export/letterboxd/`` holds the dry run's record alone, with a fingerprint."""
        folder = self.project / "export" / "letterboxd"
        self.assertEqual([p.name for p in folder.iterdir()], ["dry-run.json"])
        record = _read_json(folder / "dry-run.json")
        self.assertEqual(record["exit"], _DRY_RUN_EXIT)
        self.assertRegex(str(record["fingerprint"]), r"^[0-9a-f]{64}$")


if __name__ == "__main__":  # pragma: no cover - the suite's direct entry point
    unittest.main()
