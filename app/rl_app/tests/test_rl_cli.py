"""Grouped suite: `rl_app.py` run as a child process under a temporary HOME.

The boundary a Dock app actually crosses: a fresh interpreter, named options,
one request file, one JSON object on stdout. HOME points at an empty temporary
folder, so nothing the run does can reach the real one.

Entry point assumptions: run by the parent aggregator's `load_tests` hook; the
fixtures import puts every module on `sys.path`, so the file also runs alone.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import rl_fixtures as fx  # noqa: E402 - bootstraps every import below

#: Seconds a child run may take before the case fails rather than hangs.
_TIMEOUT = 60


class TestChildProcess(fx.FolderCase):
    """Each case runs the real entry point in its own interpreter."""

    def setUp(self) -> None:
        """Make the empty HOME every child runs under."""
        super().setUp()
        self.home = self.root / "home"
        self.home.mkdir()

    def _run(self, action: str, body: object) -> subprocess.CompletedProcess[str]:
        """Run `action` on `body` (JSON-encoded into a request file)."""
        request = self.root / "request.json"
        request.write_text(json.dumps(body), encoding="utf-8", newline="\n")
        # reliability: ignore[RL005] leaf: rl_app.py answers in-process and spawns nothing it leaves
        return subprocess.run(
            [
                sys.executable,
                str(fx.SCRIPT),
                "--action",
                action,
                "--request",
                str(request),
            ],
            capture_output=True,
            text=True,
            encoding="utf-8",
            env={**os.environ, "HOME": str(self.home), "USERPROFILE": str(self.home)},
            cwd=self.root,
            timeout=_TIMEOUT,
            check=False,
        )

    def test_opening_the_sample_project(self) -> None:
        folder = self.sample_project()
        run = self._run("open-project", {"folder": str(folder)})
        self.assertEqual((run.returncode, run.stderr), (0, ""))
        reply = json.loads(run.stdout)
        self.assertEqual(
            sorted(reply), ["action", "exit", "report", "result", "schema", "warnings"]
        )
        self.assertEqual(reply["result"]["project"]["lists"], "lists")

    def test_a_project_in_a_git_work_tree_is_refused(self) -> None:
        repo = self.root / "repo"
        # reliability: ignore[RL005] leaf: git init spawns nothing the case must reap
        subprocess.run(
            ["git", "init", "-q", str(repo)],
            check=True,
            capture_output=True,
            timeout=_TIMEOUT,
        )
        run = self._run("new-project", {"folder": str(repo / "p")})
        self.assertEqual(json.loads(run.stdout)["exit"], 2)
        self.assertFalse((repo / "p").exists())

    def test_doctor_under_an_empty_home(self) -> None:
        run = self._run("doctor", {})
        self.assertEqual(run.returncode, 0)
        by_id = {c["id"]: c for c in json.loads(run.stdout)["result"]["checks"]}
        self.assertEqual(by_id["token"]["status"], "warn")

    def test_a_bad_request_is_exit_two_and_one_stderr_line(self) -> None:
        run = self._run("open-project", {"folder": "relative"})
        self.assertEqual((run.returncode, run.stdout), (2, ""))
        self.assertEqual(len(run.stderr.splitlines()), 1)

    def test_an_unknown_action_is_exit_two_and_one_stderr_line(self) -> None:
        run = self._run("run-bogus", {})
        self.assertEqual((run.returncode, run.stdout), (2, ""))
        self.assertEqual(len(run.stderr.splitlines()), 1)
        self.assertIn("run-bogus", run.stderr)

    def test_the_shipped_samples_are_what_the_backend_prints(self) -> None:
        for name in ("good", "bad"):
            with self.subTest(sample=name):
                request = fx.TOOL / "samples" / f"validate-toml-{name}.request.json"
                body = json.loads(request.read_text(encoding="utf-8"))
                reply = fx.TOOL / "samples" / f"validate-toml-{name}.reply.json"
                self.assertEqual(
                    self._run("validate-toml", body).stdout,
                    reply.read_text(encoding="utf-8"),
                )

    def test_nothing_is_written_to_home(self) -> None:
        folder = self.sample_project()
        self._run("save-project", {"folder": str(folder), "project": {"schema": 1}})
        self._run("doctor", {})
        self.assertEqual(list(self.home.iterdir()), [])


if __name__ == "__main__":  # pragma: no cover - direct-invocation entry point
    unittest.main()
