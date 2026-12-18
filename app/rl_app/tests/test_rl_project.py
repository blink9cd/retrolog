"""Grouped suite: the project folder, `project.json`, and where the app may write.

Entry point assumptions: run by the parent aggregator's `load_tests` hook; the
fixtures import puts every module on `sys.path`, so the file also runs alone.
"""

from __future__ import annotations

import dataclasses
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import rl_fixtures as fx  # noqa: E402 - bootstraps every import below

import rl_errors  # noqa: E402 - on sys.path once the fixtures are imported
import rl_project  # noqa: E402 - same bootstrap

#: Seconds `git init` may take before the case fails rather than hangs.
_GIT_TIMEOUT = 60


def _folds_case() -> bool:
    """Whether the temporary folder's volume folds case, as the macOS default does."""
    with tempfile.TemporaryDirectory() as folder:
        (Path(folder) / "a").touch()
        return (Path(folder) / "A").exists()


#: Measured once: whether "LISTS" and "lists" name one folder here.
_CASE_INSENSITIVE = _folds_case()


def _git_init(folder: Path) -> None:
    """Make `folder` a git work tree, as an operator's clone would be."""
    # reliability: ignore[RL005] leaf: git init spawns nothing the case must reap
    subprocess.run(
        ["git", "init", "-q", str(folder)],
        check=True,
        timeout=_GIT_TIMEOUT,
        capture_output=True,
    )


class TestFromJson(unittest.TestCase):
    """`project_from_json` reads a schema 1 object, and refuses any other shape."""

    folder = Path("/p")

    def _refused(self, value: object, words: str) -> None:
        with self.assertRaisesRegex(rl_errors.RequestError, words):
            rl_project.project_from_json(self.folder, value)

    def test_the_sample_project_reads(self) -> None:
        value = json.loads((fx.SAMPLE_PROJECT / "project.json").read_text("utf-8"))
        project = rl_project.project_from_json(self.folder, value)
        self.assertEqual((project.lists, project.excludes), ("lists", ()))

    def test_every_section_reads(self) -> None:
        value = {
            "schema": 1,
            "lists": "/l",
            "excludes": ["*music*"],
            "survey": {"samples": 5},
            "resolve": {"research": True},
            "export": {"goodreads": {}},
            "ticks": {"letterboxd": {}},
            "stages": {"parse": {"outcome": "clean"}},
        }
        project = rl_project.project_from_json(self.folder, value)
        self.assertEqual(project.survey, {"samples": 5})
        self.assertEqual(rl_project.project_to_json(project), value)

    def test_a_missing_lists_is_none(self) -> None:
        project = rl_project.project_from_json(self.folder, {"schema": 1})
        self.assertIsNone(project.lists)
        self.assertIsNone(rl_project.project_to_json(project)["lists"])

    def test_refusals(self) -> None:
        cases: list[tuple[object, str]] = [
            ([], "object"),
            ({}, "schema"),
            ({"schema": True}, "schema"),
            ({"schema": 2}, "schema"),
            ({"schema": 1, "other": 1}, "unknown key 'other'"),
            ({"schema": 1, "lists": ""}, "lists"),
            ({"schema": 1, "lists": 3}, "lists"),
            ({"schema": 1, "excludes": "x"}, "excludes"),
            ({"schema": 1, "excludes": [""]}, "excludes"),
            ({"schema": 1, "survey": []}, "survey"),
        ]
        for value, words in cases:
            with self.subTest(value=value):
                self._refused(value, words)


class TestListsPath(unittest.TestCase):
    """A relative `lists` resolves against the project folder; an absolute one stands."""

    def _project(self, lists: str | None) -> rl_project.Project:
        return rl_project.project_from_json(Path("/p"), {"schema": 1, "lists": lists})

    def test_relative(self) -> None:
        self.assertEqual(rl_project.lists_path(self._project("l")), Path("/p/l"))

    def test_absolute(self) -> None:
        self.assertEqual(rl_project.lists_path(self._project("/l")), Path("/l"))

    def test_none(self) -> None:
        self.assertIsNone(rl_project.lists_path(self._project(None)))


class TestInsideProject(fx.FolderCase):
    """`inside_project` returns the resolved path, or refuses one that leaves the folder."""

    def _project(self) -> rl_project.Project:
        folder = self.root / "p"
        folder.mkdir()
        return rl_project.project_from_json(folder, {"schema": 1})

    def test_a_relative_name_inside(self) -> None:
        project = self._project()
        self.assertEqual(
            rl_project.inside_project(project, Path("a/b")), project.folder / "a" / "b"
        )

    def test_dot_dot_out_is_refused(self) -> None:
        with self.assertRaisesRegex(rl_errors.PathRefused, "outside"):
            rl_project.inside_project(self._project(), Path("../x"))

    def test_a_symlink_out_is_refused(self) -> None:
        project = self._project()
        (project.folder / "rules.toml").symlink_to(self.root / "elsewhere.toml")
        with self.assertRaisesRegex(rl_errors.PathRefused, "outside"):
            rl_project.inside_project(project, Path("rules.toml"))

    def test_a_symlink_that_stays_inside_is_allowed(self) -> None:
        project = self._project()
        (project.folder / "real.toml").write_text("", encoding="utf-8", newline="\n")
        (project.folder / "rules.toml").symlink_to(project.folder / "real.toml")
        self.assertEqual(
            rl_project.inside_project(project, Path("rules.toml")),
            project.folder / "real.toml",
        )


#: What Path.resolve raises on Python 3.12 for a link loop, outside strict mode.
_LOOP = RuntimeError("Symlink loop from '/private/secret/rules.toml'")


class TestUnresolvable(fx.FolderCase):
    """A path that cannot be resolved is refused by rule, never by its path."""

    def _project(self) -> rl_project.Project:
        folder = self.root / "p"
        folder.mkdir()
        return rl_project.project_from_json(folder, {"schema": 1})

    def test_a_loop_inside_the_project_is_refused(self) -> None:
        project = self._project()
        with (
            mock.patch.object(Path, "resolve", side_effect=_LOOP),
            self.assertRaises(rl_errors.PathRefused) as caught,
        ):
            rl_project.inside_project(project, Path("rules.toml"))
        self.assertIn("cannot resolve the path", str(caught.exception))
        self.assertNotIn("secret", str(caught.exception))

    def test_a_loop_at_the_lists_folder_is_refused(self) -> None:
        with (
            mock.patch.object(Path, "resolve", side_effect=_LOOP),
            self.assertRaisesRegex(rl_errors.PathRefused, "cannot resolve"),
        ):
            rl_project._refuse_inside_lists(self.root / "p", self.root / "l")

    def test_an_unreadable_location_is_refused(self) -> None:
        with (
            mock.patch.object(Path, "resolve", side_effect=PermissionError(13, "no")),
            self.assertRaisesRegex(rl_errors.PathRefused, "cannot resolve"),
        ):
            rl_project.resolved_path(self.root)

    def test_each_project_action_answers_one_envelope(self) -> None:
        folder = self.sample_project()
        bodies = {
            "open-project": {"folder": str(folder)},
            "save-project": {"folder": str(folder), "project": {"schema": 1}},
            "run-parse": {"folder": str(folder)},
        }
        for action, body in bodies.items():
            with self.subTest(action=action):
                with mock.patch.object(Path, "resolve", side_effect=_LOOP):
                    reply = fx.envelope_of(action, body)
                self.assertEqual(reply["exit"], 2)
                self.assertNotIn("secret", reply["report"])

    def test_a_real_self_link_is_answered_not_raised(self) -> None:
        folder = self.sample_project()
        (folder / "rules.toml").unlink()
        (folder / "rules.toml").symlink_to(folder / "rules.toml")
        reply = fx.envelope_of("run-parse", {"folder": str(folder)})
        self.assertEqual(reply["exit"], 2)
        self.assertEqual(reply["result"]["outcome"], "refused")
        self.assertEqual(reply["result"]["toml_error"]["file"], "rules.toml")
        self.assertNotIn(str(folder), reply["report"])


class TestLocation(fx.FolderCase):
    """A project folder is refused inside a git work tree or inside the lists folder."""

    def test_inside_a_git_work_tree(self) -> None:
        _git_init(self.root / "repo")
        with self.assertRaisesRegex(rl_errors.PathRefused, "git work tree"):
            rl_project.check_location(self.root / "repo" / "p", None)

    def test_the_lists_folder_itself(self) -> None:
        lists = self.root / "lists"
        lists.mkdir()
        with self.assertRaisesRegex(rl_errors.PathRefused, "lists folder"):
            rl_project.check_location(lists, lists)

    def test_under_the_lists_folder(self) -> None:
        lists = self.root / "lists"
        lists.mkdir()
        with self.assertRaisesRegex(rl_errors.PathRefused, "lists folder"):
            rl_project.check_location(lists / "p", lists)

    @unittest.skipUnless(_CASE_INSENSITIVE, "needs a case-insensitive volume")
    def test_under_the_lists_folder_by_another_spelling(self) -> None:
        # A case-insensitive volume (the macOS default) lets "LISTS" name "lists"
        # while the resolved strings differ; only file identity tells them apart.
        lists = self.root / "lists"
        (lists / "p").mkdir(parents=True)
        with self.assertRaisesRegex(rl_errors.PathRefused, "lists folder"):
            rl_project.check_location(self.root / "LISTS" / "p", lists)

    def test_under_the_lists_folder_by_file_identity(self) -> None:
        # The same rule on any volume: file identity stood in for the alias.
        lists = self.root / "lists"
        lists.mkdir()
        (self.root / "other" / "p").mkdir(parents=True)
        with (
            mock.patch.object(os.path, "samefile", return_value=True),
            self.assertRaisesRegex(rl_errors.PathRefused, "lists folder"),
        ):
            rl_project.check_location(self.root / "other" / "p", lists)

    def test_the_lists_folder_inside_the_project_is_fine(self) -> None:
        folder = self.root / "p"
        (folder / "lists").mkdir(parents=True)
        rl_project.check_location(folder, folder / "lists")

    def test_a_missing_lists_folder_is_judged_by_path(self) -> None:
        rl_project.check_location(self.root / "p", self.root / "missing")


class TestOpen(fx.FolderCase):
    """`open_project` loads `project.json`, or adopts a folder laid out by hand."""

    def test_the_sample_project_opens(self) -> None:
        project = rl_project.open_project(self.sample_project())
        self.assertEqual((project.lists, project.adopted), ("lists", False))

    def test_a_hand_laid_folder_is_adopted(self) -> None:
        folder = self.root / "work"
        (folder / "parsed").mkdir(parents=True)
        project = rl_project.open_project(folder)
        self.assertTrue(project.adopted)
        self.assertIsNone(project.lists)
        self.assertFalse((folder / rl_project.PROJECT_FILE).exists())

    def test_a_folder_with_nothing_of_the_tools_is_refused(self) -> None:
        folder = self.root / "empty"
        folder.mkdir()
        with self.assertRaisesRegex(rl_errors.RequestError, "not a retrolog project"):
            rl_project.open_project(folder)

    def test_a_missing_folder_is_refused(self) -> None:
        with self.assertRaisesRegex(rl_errors.RequestError, "no folder"):
            rl_project.open_project(self.root / "missing")

    def test_a_bad_project_json_is_refused(self) -> None:
        folder = self.root / "p"
        folder.mkdir()
        cases = [b"{", b"[]", b"\xff", b" " * (rl_project.MAX_PROJECT_FILE_BYTES + 1)]
        for data in cases:
            with self.subTest(data=data[:8]):
                (folder / rl_project.PROJECT_FILE).write_bytes(data)
                with self.assertRaisesRegex(rl_errors.RequestError, "project.json"):
                    rl_project.open_project(folder)

    def test_a_project_json_that_is_a_folder_is_refused(self) -> None:
        folder = self.root / "p"
        (folder / rl_project.PROJECT_FILE).mkdir(parents=True)
        with self.assertRaisesRegex(rl_errors.RequestError, "project.json"):
            rl_project.open_project(folder)

    def test_a_project_inside_its_lists_folder_is_refused(self) -> None:
        folder = self.sample_project()
        self.write_json(folder / rl_project.PROJECT_FILE, {"schema": 1, "lists": "."})
        with self.assertRaisesRegex(rl_errors.PathRefused, "lists folder"):
            rl_project.open_project(folder)

    def test_a_project_json_symlink_escaping_folder_is_refused(self) -> None:
        outside = self.root / "outside.json"
        self.write_json(outside, {"schema": 1, "lists": None})
        folder = self.root / "escaped"
        folder.mkdir()
        (folder / rl_project.PROJECT_FILE).symlink_to(outside)
        with self.assertRaises(rl_errors.PathRefused):
            rl_project.open_project(folder)


class TestNewAndSave(fx.FolderCase):
    """`new_project` lays a folder out; `save_project` writes `project.json` atomically."""

    def test_new_project_copies_the_example_tomls(self) -> None:
        folder = self.root / "new"
        project = rl_project.new_project(folder, "/lists")
        self.assertEqual(project.lists, "/lists")
        self.assertEqual(
            (folder / "rules.toml").read_text("utf-8"), fx.example_text("rules")
        )
        self.assertEqual(
            (folder / "export.toml").read_text("utf-8"), fx.example_text("export")
        )
        self.assertFalse((folder / "overrides.toml").exists())
        reopened = rl_project.open_project(folder)
        self.assertEqual(reopened, dataclasses.replace(project, adopted=False))

    def test_an_empty_folder_and_finder_litter_are_fine(self) -> None:
        folder = self.root / "new"
        folder.mkdir()
        (folder / ".DS_Store").write_bytes(b"")
        (folder / "._rules.toml").write_bytes(b"\x00")
        rl_project.new_project(folder, None)
        self.assertTrue((folder / rl_project.PROJECT_FILE).is_file())

    def test_a_folder_in_use_is_refused(self) -> None:
        folder = self.root / "new"
        folder.mkdir()
        (folder / "x").write_bytes(b"")
        with self.assertRaisesRegex(rl_errors.RequestError, "not empty"):
            rl_project.new_project(folder, None)

    def test_a_file_is_refused(self) -> None:
        path = self.root / "file"
        path.write_bytes(b"")
        with self.assertRaisesRegex(rl_errors.RequestError, "not a folder"):
            rl_project.new_project(path, None)

    def test_oversized_lists_refused_before_mkdir(self) -> None:
        folder = self.root / "too-big"
        huge = "/" + "a" * (rl_project.MAX_PROJECT_BYTES + 10)
        with self.assertRaisesRegex(rl_errors.RequestError, "too large"):
            rl_project.new_project(folder, huge)
        self.assertFalse(folder.exists())

    def test_a_folder_under_a_missing_parent_is_refused(self) -> None:
        with self.assertRaisesRegex(rl_errors.RequestError, "could not create"):
            rl_project.new_project(self.root / "a" / "b", None)

    def test_new_inside_a_git_work_tree_is_refused_and_writes_nothing(self) -> None:
        _git_init(self.root / "repo")
        with self.assertRaisesRegex(rl_errors.PathRefused, "git work tree"):
            rl_project.new_project(self.root / "repo" / "p", None)
        self.assertFalse((self.root / "repo" / "p").exists())

    def test_save_writes_and_leaves_no_temporary_file(self) -> None:
        folder = self.sample_project()
        project = rl_project.open_project(folder)
        rl_project.save_project(dataclasses.replace(project, excludes=("*x*",)))
        self.assertEqual(rl_project.open_project(folder).excludes, ("*x*",))
        self.assertEqual(
            sorted(p.name for p in folder.iterdir() if p.name.startswith(".")), []
        )

    def test_save_through_a_link_out_is_refused(self) -> None:
        folder = self.sample_project()
        project = rl_project.open_project(folder)
        outside = self.root / "outside.json"
        outside.write_text("{}", encoding="utf-8", newline="\n")
        (folder / rl_project.PROJECT_FILE).unlink()
        (folder / rl_project.PROJECT_FILE).symlink_to(outside)
        with self.assertRaisesRegex(rl_errors.PathRefused, "outside"):
            rl_project.save_project(project)
        self.assertEqual(outside.read_text("utf-8"), "{}")


class TestProjectActions(fx.FolderCase):
    """The three project actions, through the dispatcher."""

    def test_new_project(self) -> None:
        folder = self.root / "new"
        reply = fx.envelope_of("new-project", {"folder": str(folder)})
        self.assertEqual(reply["exit"], 0)
        self.assertEqual(reply["result"]["project"]["schema"], 1)

    def test_new_project_refused(self) -> None:
        folder = self.root / "new"
        folder.mkdir()
        (folder / "x").write_bytes(b"")
        reply = fx.envelope_of("new-project", {"folder": str(folder)})
        self.assertEqual((reply["exit"], reply["result"]), (2, {}))
        self.assertIn("not empty", reply["report"])

    def test_open_project(self) -> None:
        folder = self.sample_project()
        reply = fx.envelope_of("open-project", {"folder": str(folder)})
        self.assertEqual(reply["exit"], 0)
        self.assertEqual(reply["result"]["stages"], {})
        self.assertFalse(reply["result"]["adopted"])
        self.assertEqual(reply["result"]["project"]["lists"], "lists")

    def test_open_project_in_a_git_work_tree_is_answered_refused(self) -> None:
        _git_init(self.root / "repo")
        folder = self.root / "repo" / "p"
        folder.mkdir()
        reply = fx.envelope_of("open-project", {"folder": str(folder)})
        self.assertEqual(reply["exit"], 2)
        self.assertIn("git work tree", reply["report"])

    def test_save_project_keeps_the_stages_on_disk(self) -> None:
        folder = self.sample_project()
        stages = {"parse": {"outcome": "clean"}}
        self.write_json(
            folder / rl_project.PROJECT_FILE,
            {"schema": 1, "lists": "lists", "stages": stages},
        )
        sent = {"schema": 1, "lists": "/l", "stages": {"parse": {"outcome": "x"}}}
        reply = fx.envelope_of("save-project", {"folder": str(folder), "project": sent})
        self.assertEqual(reply["exit"], 0)
        self.assertEqual(reply["result"]["project"]["stages"], stages)
        on_disk = json.loads((folder / rl_project.PROJECT_FILE).read_text("utf-8"))
        self.assertEqual((on_disk["lists"], on_disk["stages"]), ("/l", stages))

    def test_save_project_adopts_a_hand_laid_folder(self) -> None:
        folder = self.root / "work"
        (folder / "survey").mkdir(parents=True)
        reply = fx.envelope_of(
            "save-project", {"folder": str(folder), "project": {"schema": 1}}
        )
        self.assertEqual(reply["exit"], 0)
        self.assertTrue((folder / rl_project.PROJECT_FILE).is_file())

    def test_save_project_into_its_lists_folder_is_refused(self) -> None:
        folder = self.sample_project()
        before = (folder / rl_project.PROJECT_FILE).read_bytes()
        reply = fx.envelope_of(
            "save-project",
            {"folder": str(folder), "project": {"schema": 1, "lists": str(folder)}},
        )
        self.assertEqual(reply["exit"], 2)
        self.assertEqual((folder / rl_project.PROJECT_FILE).read_bytes(), before)

    def test_a_write_failure_is_answered_refused(self) -> None:
        folder = self.sample_project()
        with mock.patch.object(os, "replace", side_effect=PermissionError(13, "no")):
            reply = fx.envelope_of(
                "save-project", {"folder": str(folder), "project": {"schema": 1}}
            )
        self.assertEqual(reply["exit"], 2)
        self.assertIn("PermissionError", reply["report"])


if __name__ == "__main__":  # pragma: no cover - direct-invocation entry point
    unittest.main()
