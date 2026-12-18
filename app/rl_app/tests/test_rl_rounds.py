"""Grouped suite: `rounds`, each service's round folders, in every project reply.

The export pane picks the round to hand over from this list, so the operator
never types a folder name.

Entry point assumptions: run by the parent aggregator's `load_tests` hook; the
fixtures import puts every module on `sys.path`, so the file also runs alone.
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import rl_run_fixtures as rf  # noqa: E402 - bootstraps every import below

import rl_bounds  # noqa: E402 - on sys.path once the fixtures are imported
import rl_project  # noqa: E402 - same bootstrap
import rl_rounds  # noqa: E402 - same bootstrap


class RoundsCase(rf.RunCase):
    """A project with an `export/` folder to lay rounds out in."""

    def setUp(self) -> None:
        """Lay out the sample project."""
        super().setUp()
        self.folder = self.project()

    def make(self, service: str, *names: str) -> Path:
        """Each of `names` as a folder under `export/<service>/`; that folder."""
        folder = self.folder / "export" / service
        folder.mkdir(parents=True, exist_ok=True)
        for name in names:
            (folder / name).mkdir()
        return folder

    def rounds(self) -> dict[str, list[str]]:
        """The rounds the project's reply carries."""
        project = rl_project.open_project(self.folder)
        return rl_rounds.round_lists(project)


class TestRoundLists(RoundsCase):
    """Only real round folders inside the project, newest first."""

    def test_no_export_folder_lists_no_rounds(self) -> None:
        self.assertEqual(self.rounds(), {"letterboxd": [], "goodreads": []})

    def test_rounds_newest_first_by_number(self) -> None:
        self.make("letterboxd", "round-002", "round-010", "round-001", "round-1000")
        self.make("goodreads", "round-001")
        self.assertEqual(
            self.rounds(),
            {
                "letterboxd": ["round-1000", "round-010", "round-002", "round-001"],
                "goodreads": ["round-001"],
            },
        )

    def test_files_links_and_other_names_are_not_rounds(self) -> None:
        folder = self.make("letterboxd", "round-001", "test-film", "round-1")
        (folder / "round-002").write_text(
            "not a folder", encoding="utf-8", newline="\n"
        )
        (folder / "round-003").symlink_to(self.root)
        (folder / "round-004").symlink_to(folder / "round-001")
        (folder / "dry-run.json").write_text("{}", encoding="utf-8", newline="\n")
        self.assertEqual(self.rounds()["letterboxd"], ["round-001"])

    def test_a_service_folder_leading_out_of_the_project_lists_none(self) -> None:
        outside = self.root / "elsewhere"
        (outside / "round-001").mkdir(parents=True)
        (self.folder / "export").mkdir()
        (self.folder / "export" / "letterboxd").symlink_to(outside)
        self.assertEqual(self.rounds()["letterboxd"], [])

    def test_the_list_is_capped_keeping_the_newest(self) -> None:
        names = [f"round-{n:03d}" for n in range(1, rl_rounds.MAX_ROUNDS + 6)]
        self.make("goodreads", *names)
        listed = self.rounds()["goodreads"]
        self.assertEqual(len(listed), rl_rounds.MAX_ROUNDS)
        self.assertEqual(listed[0], names[-1])
        self.assertEqual(listed[-1], names[5])

    def test_the_largest_list_fits_its_budget(self) -> None:
        widest = [f"round-{999999999 - n}" for n in range(rl_rounds.MAX_ROUNDS)]
        value = {service: widest for service in ("letterboxd", "goodreads")}
        self.assertLessEqual(rl_bounds.encoded_size(value), rl_bounds.ROUNDS_BUDGET)


class TestReplies(RoundsCase):
    """open-project, save-project, new-project, and every run carry `rounds`."""

    def test_open_and_save_carry_the_rounds(self) -> None:
        self.make("letterboxd", "round-001")
        opened = self.answer("open-project", {"folder": str(self.folder)})
        self.assertEqual(opened["result"]["rounds"]["letterboxd"], ["round-001"])
        project = opened["result"]["project"]
        saved = self.answer(
            "save-project", {"folder": str(self.folder), "project": project}
        )
        self.assertEqual(saved["result"]["rounds"]["letterboxd"], ["round-001"])

    def test_a_new_project_has_no_rounds(self) -> None:
        folder = self.root / "fresh"
        reply = self.answer("new-project", {"folder": str(folder)})
        self.assertEqual(reply["result"]["rounds"], {"letterboxd": [], "goodreads": []})

    def test_a_round_run_lists_the_round_it_wrote(self) -> None:
        account = self.export_inputs(self.folder)
        path = self.folder / "project.json"
        data = rl_project.open_project(self.folder)
        self.write_json(
            path,
            {
                **rl_project.project_to_json(data),
                "export": {"letterboxd": {"account": str(account)}},
            },
        )
        reply = self.answer(
            "run-export",
            {"folder": str(self.folder), "service": "letterboxd", "mode": "round"},
        )
        self.assertEqual(reply["result"]["rounds"]["letterboxd"], ["round-001"])


class TestContractFixture(RoundsCase):
    """`samples/replies/open-project-rounds.json` is what open-project answers."""

    def test_the_fixture_matches_a_rendered_reply(self) -> None:
        self.make("letterboxd", "round-001", "round-002")
        self.make("goodreads", "round-001")
        rendered = self.answer("open-project", {"folder": str(self.folder)})
        fixture = rf.reply_fixture("open-project-rounds")
        self.assertEqual(rendered["result"], fixture["result"])
        self.assertEqual(rendered["report"], f"opened the project {self.folder}\n")
