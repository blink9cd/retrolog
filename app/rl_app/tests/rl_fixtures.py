"""Shared fixtures for rl_app's grouped suites.

Importing this module is the bootstrap every suite relies on: it puts the tool
folder on `sys.path` and imports the entry point, which adds the backend's own
`src/` and the retrolog tools' modules, so the suites import `rl_*` modules and
the tools' modules by bare name.

Named `*_fixtures.py` rather than `test_*.py` so discovery skips it.
"""

from __future__ import annotations

import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from typing import Any

TOOL = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(TOOL))

import rl_app  # noqa: E402 - import follows the sys.path bootstrap above
import rl_dispatch  # noqa: E402 - on sys.path once the entry point is imported
import rl_request  # noqa: E402 - same bootstrap
import rl_tools  # noqa: E402 - same bootstrap

#: The entry point, for the black-box runs.
SCRIPT = TOOL / "rl_app.py"

#: The app's sample project folder (contract fixture).
SAMPLE_PROJECT = rl_tools.PROJECT / "app" / "samples" / "project"

#: The tools' own invented example TOMLs, by name.
EXAMPLES = {
    "rules": rl_tools.TOOLS / "retrolog_parse" / "samples" / "rules.example.toml",
    "overrides": rl_tools.TOOLS
    / "retrolog_resolve"
    / "samples"
    / "overrides.example.toml",
    "export": rl_tools.TOOLS / "retrolog_export" / "samples" / "export.example.toml",
}

#: Keep the entry point's module referenced: importing it is the bootstrap.
ENTRY = rl_app


def example_text(name: str) -> str:
    """One of the tools' example TOMLs, as text."""
    return EXAMPLES[name].read_text(encoding="utf-8")


def parse(action: str, payload: object) -> rl_request.Request:
    """`payload` encoded as JSON and parsed as a request for `action`."""
    return rl_request.parse_request(json.dumps(payload).encode("utf-8"), action)


def envelope_of(action: str, payload: object) -> dict[str, Any]:
    """The envelope the dispatcher prints for `payload`, parsed."""
    parsed: dict[str, Any] = json.loads(rl_dispatch.answer(parse(action, payload)))
    return parsed


class FolderCase(unittest.TestCase):
    """A case with a fresh, resolved temporary directory as `self.root`."""

    def setUp(self) -> None:
        """Make the directory, removed again when the case ends."""
        self.root = Path(tempfile.mkdtemp()).resolve()
        self.addCleanup(shutil.rmtree, self.root)

    def sample_project(self, name: str = "project") -> Path:
        """A copy of the app's sample project under the case's directory."""
        folder = self.root / name
        shutil.copytree(SAMPLE_PROJECT, folder)
        return folder

    def write_json(self, path: Path, value: object) -> Path:
        """Write `value` as JSON to `path`, returning `path`."""
        path.write_text(json.dumps(value), encoding="utf-8", newline="\n")
        return path
