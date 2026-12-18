"""The live smoke's guards, on every host: they start no process.

``require_dry_bundle`` must accept the argv the live build runs and refuse every argv that
could install for real or build outside the scratch folder; ``run_watched`` must report a
real install path that changed across a build; ``fingerprint`` must see a child rewritten
in place. The live class beside this file is skipped off a Mac with the toolchain, so these
run apart from it.

Entry point assumptions: loaded by ``test_app.py`` from this folder's parent, which puts the
app's entry on ``sys.path``.
"""

from __future__ import annotations

import os
import sys
import tempfile
import unittest
from pathlib import Path

# This folder, so the guard module and the live suite beside this file import by bare name.
sys.path.insert(0, str(Path(__file__).resolve().parent))

from _rl_live_guard import (
    DryBundleRefused,
    InstallPathChanged,
    fingerprint,
    require_dry_bundle,
    run_watched,
)
from test_live_smoke import bundle_argv


class DryBundleGuardTest(unittest.TestCase):
    """The guard the live build passes before it runs: dry, and into the scratch folder.

    These run on every host, the live class's skips aside, since they start no process.
    """

    def setUp(self) -> None:
        """A scratch folder of the test's own, standing in for the class's."""
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.scratch = Path(scratch.name)

    def refused(self, argv: list[str], index: int, words: str) -> None:
        """Assert the guard refuses *argv* with *index*, saying *words*."""
        with self.assertRaisesRegex(DryBundleRefused, words):
            require_dry_bundle(argv, index, self.scratch)

    def test_the_real_argv_passes_and_names_its_target(self) -> None:
        """The argv the live build runs is accepted, and its target is returned resolved."""
        target = self.scratch / "bundle"
        argv, index = bundle_argv(target)
        self.assertEqual(
            require_dry_bundle(argv, index, self.scratch), target.resolve()
        )

    def test_an_index_that_is_not_the_flag_is_refused(self) -> None:
        """The builder's index must hold ``--dry-bundle``; one past the end is refused too."""
        argv, index = bundle_argv(self.scratch / "b")
        missing = [element for element in argv if element != "--dry-bundle"]
        self.refused(missing, index, "not --dry-bundle")
        self.refused(argv, len(argv), "not --dry-bundle")

    def test_a_second_dry_bundle_is_refused(self) -> None:
        """Given twice, the parser would take the last: refused."""
        argv, index = bundle_argv(self.scratch / "b")
        self.refused([*argv, "--dry-bundle", str(self.scratch / "c")], index, "once")

    def test_a_dry_bundle_with_no_path_after_it_is_refused(self) -> None:
        """A trailing ``--dry-bundle`` names no folder: refused."""
        self.refused(["python", "app.py", "--dry-bundle"], 2, "names no folder")

    def test_a_flag_that_is_another_options_value_is_refused(self) -> None:
        """``--python --dry-bundle <path>``: the flag is the value of ``--python``."""
        target = str(self.scratch / "b")
        argv = ["python", "app.py", "--mode", "install-app", "--python", "--dry-bundle"]
        self.refused([*argv, target], 5, "option and value pairs")

    def test_a_target_outside_the_scratch_folder_is_refused(self) -> None:
        """A plain outside path, a ``..`` escape, and the scratch folder itself."""
        with tempfile.TemporaryDirectory() as elsewhere:
            for target in (
                Path(elsewhere),
                self.scratch / ".." / "bundle",
                self.scratch / "a" / ".." / ".." / "bundle",
                self.scratch,
            ):
                with self.subTest(target=target):
                    self.refused(*bundle_argv(target), "outside")

    def test_a_target_that_leaves_through_a_link_is_refused(self) -> None:
        """A link inside the scratch folder pointing out of it is followed, and refused."""
        with tempfile.TemporaryDirectory() as elsewhere:
            link = self.scratch / "link"
            link.symlink_to(elsewhere, target_is_directory=True)
            self.refused(*bundle_argv(link / "bundle"), "outside")


class WatchedBuildTest(unittest.TestCase):
    """The before-and-after watch on the real install paths, around a fake build."""

    def setUp(self) -> None:
        """A watched path of the test's own, absent at first."""
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.watched = Path(scratch.name) / "Watched.app"

    def leak(self) -> None:
        """What a real install would do: put something at the watched path."""
        self.watched.mkdir()

    def test_a_clean_build_returns_its_result_and_equal_fingerprints(self) -> None:
        """Nothing changed: the build's result, with before equal to after."""
        result, before, after = run_watched(lambda: "built", [self.watched])
        self.assertEqual((result, before), ("built", after))

    def test_a_build_that_leaks_is_refused(self) -> None:
        """A build that returns but changed a watched path fails."""

        def build() -> str:
            self.leak()
            return "built"

        with self.assertRaisesRegex(InstallPathChanged, "Watched.app"):
            run_watched(build, [self.watched])

    def test_a_crashing_build_that_leaks_reports_both(self) -> None:
        """The leak is still reported, with the build's own error as its context."""

        def build() -> str:
            self.leak()
            raise RuntimeError("the build crashed")

        with self.assertRaises(InstallPathChanged) as caught:
            run_watched(build, [self.watched])
        self.assertIsInstance(caught.exception.__context__, RuntimeError)

    def test_a_crashing_build_that_leaks_nothing_raises_its_own_error(self) -> None:
        """No leak: the build's own error comes through unchanged."""

        def build() -> str:
            raise RuntimeError("the build crashed")

        with self.assertRaisesRegex(RuntimeError, "crashed"):
            run_watched(build, [self.watched])


class FingerprintTest(unittest.TestCase):
    """The fingerprint the live class takes of the real install paths, before and after."""

    def setUp(self) -> None:
        """A folder of the test's own, standing in for the kit's state folder."""
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.folder = Path(scratch.name) / "state"
        self.folder.mkdir()
        self.child = self.folder / "app.json"
        self.child.write_text("{}", encoding="utf-8", newline="\n")

    def test_an_in_place_rewrite_of_a_child_changes_it(self) -> None:
        """Rewriting a child file in place, same inode, still changes the fingerprint."""
        before = fingerprint(self.folder)
        inode = self.child.stat().st_ino
        stamp = self.child.stat().st_mtime_ns
        with self.child.open("w", encoding="utf-8", newline="\n") as handle:
            handle.write('{"bundle": "elsewhere"}')
        # The test's own stamp, one second on, so a coarse clock cannot hide the rewrite.
        os.utime(self.child, ns=(stamp + 10**9, stamp + 10**9))
        self.assertEqual(self.child.stat().st_ino, inode)
        self.assertNotEqual(fingerprint(self.folder), before)

    def test_an_unchanged_folder_keeps_it(self) -> None:
        """Two readings with nothing written in between are equal."""
        self.assertEqual(fingerprint(self.folder), fingerprint(self.folder))

    def test_a_missing_path_or_one_under_a_file_is_absent(self) -> None:
        """Nothing there, or a path through a file, reads as absent."""
        self.assertIsNone(fingerprint(self.folder / "missing"))
        self.assertIsNone(fingerprint(self.child / "under-a-file"))


if __name__ == "__main__":  # pragma: no cover - the suite's direct entry point
    unittest.main()
