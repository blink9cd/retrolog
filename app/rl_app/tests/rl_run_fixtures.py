"""Shared fixtures for the run and review suites: projects built from the tools' samples.

Every input comes from a retrolog tool's own sample builder, so nothing here is a
real list or a real account. Each case runs under a fresh HOME with the TMDb and
contact variables removed, and every tool seam that could reach the host (resolve's
fetch and pacing wait, the converters) is replaced through `rl_runs.SEAMS`.

Named `*_fixtures.py` rather than `test_*.py` so discovery skips it.
"""

from __future__ import annotations

import importlib
import json
import os
import shutil
import sys
from collections.abc import Callable, Iterator, Mapping, Sequence
from contextlib import contextmanager
from pathlib import Path
from typing import Any
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import rl_fixtures as fx  # noqa: E402 - bootstraps every import below

import rl_runs  # noqa: E402 - on sys.path once the fixtures are imported
import rl_tools  # noqa: E402 - same bootstrap

# Each tool's sample builder, by its own folder; each puts its tool's test
# fixture builders on sys.path itself when imported.
sys.path[:0] = [
    str(rl_tools.TOOLS / tool / "samples")
    for tool in (
        "retrolog_survey",
        "retrolog_parse",
        "retrolog_resolve",
        "retrolog_export",
    )
]


def _builder(name: str) -> Any:
    """A tool's sample builder, imported by name at run time.

    Imported dynamically, not by an import statement, so the type checker does
    not follow it into the tool's own test fixtures, which only that tool's
    gate puts on its path; the builders are the tools' to type-check.
    """
    return importlib.import_module(name)


build_export_inputs = _builder("build_export_inputs")
build_parse_tree = _builder("build_parse_tree")
build_resolve_inputs = _builder("build_resolve_inputs")
build_sample_tree = _builder("build_sample_tree")

#: resolve's own fetch fakes, which its sample builder imports as `fx`.
resolve_fakes: Any = build_resolve_inputs.fx

#: The variables a resolve run would read from the real environment.
_TOOL_VARIABLES = ("RETROLOG_TMDB_TOKEN", "RETROLOG_CONTACT")

#: The review tool's invented sample review and its two rounds of picks.
REVIEW_SAMPLES = rl_tools.TOOLS / "retrolog_review" / "samples"

#: The app's contract fixtures: the replies a run must give.
REPLIES = rl_tools.PROJECT / "app" / "samples" / "replies"


def no_converter(*args: object, **kwargs: object) -> object:
    """A converter runner that fails the test: no sample here needs one."""
    raise AssertionError("a converter was run")


def reply_fixture(name: str) -> dict[str, Any]:
    """One contract reply's `reply` object."""
    reply: dict[str, Any] = json.loads(
        (REPLIES / f"{name}.json").read_text(encoding="utf-8")
    )["reply"]
    return reply


class RunCase(fx.FolderCase):
    """A sample project under a fresh HOME, with every host-reaching seam replaced."""

    def setUp(self) -> None:
        """Make the HOME, clear the tools' variables, and fake the converters."""
        super().setUp()
        self.home = self.root / "home"
        self.home.mkdir()
        patcher = mock.patch.dict(
            os.environ, {"HOME": str(self.home), "USERPROFILE": str(self.home)}
        )
        patcher.start()
        self.addCleanup(patcher.stop)
        for name in _TOOL_VARIABLES:
            os.environ.pop(name, None)
        self.clock = resolve_fakes.FakeClock()
        self.fetch: Callable[..., bytes] = resolve_fakes.Answering()
        self.seams_patch = mock.patch.object(rl_runs, "SEAMS", self._seams())
        self.seams_patch.start()
        self.addCleanup(self.seams_patch.stop)

    def _seams(self) -> Mapping[str, Mapping[str, object]]:
        """The seams each tool's `main` is given in these cases."""
        quiet = {"run": no_converter, "soffice": None}
        return {
            "retrolog_survey": {**quiet, "which": lambda name: None},
            "retrolog_parse": quiet,
            "retrolog_resolve": {"fetch": self.call_fetch, "sleep": self.clock.sleep},
        }

    def call_fetch(self, url: str, timeout: float, headers: Mapping[str, str]) -> bytes:
        """Forward to the case's current fetch fake, so a test may swap it."""
        return self.fetch(url, timeout, headers)

    def project(self, name: str = "project", **sections: object) -> Path:
        """The app's sample project, with `sections` merged into its `project.json`."""
        folder = self.sample_project(name)
        path = folder / "project.json"
        data = json.loads(path.read_text(encoding="utf-8"))
        data.update(sections)
        self.write_json(path, data)
        return folder

    def survey_lists(self, folder: Path) -> None:
        """The survey sample's tree as the project's lists, without its `.doc`."""
        build_sample_tree.write_tree(folder / "lists")
        (folder / "lists" / "films" / "older.doc").unlink()

    def parse_lists(self, folder: Path) -> None:
        """The parse sample's tree as the project's lists."""
        build_parse_tree.write_tree(folder / "lists")

    def resolve_inputs(self, folder: Path, *, overrides: bool = True) -> None:
        """The resolve sample's parse folder, and its canned cache in both output folders."""
        built = self.root / "resolve-inputs"
        build_resolve_inputs.write_inputs(built)
        shutil.copytree(built / "parsed", folder / "parsed")
        for name in ("resolved-films", "resolved-books"):
            shutil.copytree(built / "out", folder / name)
        if overrides:
            shutil.copyfile(built / "overrides.toml", folder / "overrides.toml")

    def export_inputs(self, folder: Path, service: str = "letterboxd") -> Path:
        """The export sample's resolve folder and config in the project; the account's path.

        The account export stays outside the project, as a real download would.
        """
        built = self.root / f"export-{service}"
        build_export_inputs.main(["--out", str(built), "--service", service])
        medium = "films" if service == "letterboxd" else "books"
        shutil.copytree(built / "resolved", folder / f"resolved-{medium}")
        shutil.copyfile(built / "export.toml", folder / "export.toml")
        if service == "letterboxd":
            return built / "account"
        return built / "account" / "goodreads_library_export.csv"

    def write_token(self, mode: int = 0o600) -> Path:
        """An invented token file at resolve's default path under the fake HOME."""
        path = self.home / ".config" / "retrolog" / "tmdb.env"
        path.parent.mkdir(parents=True)
        path.write_bytes(b"RETROLOG_TMDB_TOKEN=invented-test-token\n")
        path.chmod(mode)
        return path

    def answer(self, action: str, payload: object) -> dict[str, Any]:
        """The envelope the dispatcher prints for `payload`, parsed."""
        return fx.envelope_of(action, payload)

    def stages(self, folder: Path) -> dict[str, Any]:
        """The `stages` the folder's `project.json` holds now."""
        stages: dict[str, Any] = json.loads(
            (folder / "project.json").read_text(encoding="utf-8")
        )["stages"]
        return stages


@contextmanager
def replaced(module: object, name: str, value: object) -> Iterator[None]:
    """`module.name` replaced by `value` for the block."""
    with mock.patch.object(module, name, value):
        yield


def names(paths: Sequence[Path]) -> list[str]:
    """Each path's last part, in order."""
    return [path.name for path in paths]
