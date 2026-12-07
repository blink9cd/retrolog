"""Aggregator: imports every tests/ suite so one coverage run measures them as one unit.

The floor below is deliberately RESTATED, not derived. A floor computed from discovery
compares discovery against itself and passes for an empty suite, which is the defect
this guard exists to catch. What IS derived is the file SET: `_tests_by_module`
flattens the suite `load_tests` actually folds into the real run into a per-file count,
and `GroupedSuiteDiscoveryTest.test_grouped_suite_meets_its_own_per_file_floor` checks
that count's key set against `_MIN_TESTS_BY_FILE`'s, so a new tests/test_*.py arrives
unfloored loudly, not silently absorbed into a combined total.

``_SUITE_DIR`` is the discovery root for ``_grouped_suite()``, with
``top_level_dir=str(_SUITE_DIR)`` so a grouped module's ``__module__`` is its bare
filename (``test_export_input``, not ``tests.test_export_input``). That avoids the
mypy "Source file found twice under different module names" conflict a package-style
``from tests import test_export_input`` import produces the moment ``discover()`` and
an explicit import disagree on one file's qualified name.
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

_HERE = Path(__file__).resolve().parent
_SUITE_DIR = _HERE / "tests"

# Restated, not derived (see module docstring): a floor computed from discovery would
# compare discovery against itself and pass for an empty suite.
_MIN_TESTS_BY_FILE: dict[str, int] = {
    # The export config (export_config): loading it, then check_keys.
    "test_export_config.py": 41,
    # Reading resolve's film CSVs back (export_input).
    "test_export_input.py": 37,
    # Selection (export_select): the cutoff, the held films, the diff, the order.
    "test_export_select.py": 33,
    # Selection's title matching: TMDb titles, split titles, the
    # on-service detail and films with no title.
    "test_export_select_titles.py": 26,
    # Selection's property tests: every row placed once, no held watch lost.
    "test_export_select_props.py": 4,
    # Selection's account classes: watched only, logged, imported, same date.
    "test_export_select_account.py": 18,
    # One resolve row as one Letterboxd import row (export_letterboxd).
    "test_export_letterboxd.py": 31,
    # The review note's rating sentence: its config keys and the review text.
    "test_export_rating_note.py": 22,
    # Films packed whole into files under the row and byte caps (export_pack).
    "test_export_pack.py": 15,
    # Account exports (export_account): the films already on the service.
    "test_export_account.py": 44,
    # The account zip's bounds and a fuzz of damaged zip bytes.
    "test_export_account_limits.py": 11,
    # The export reader opened to other tools: named members, subfolders, the option.
    "test_export_account_texts.py": 12,
    # Each account file's part: the watched, logged, and imported films, the
    # retrolog tag rule, the diary's dates, and its tagged entries' dates.
    "test_export_account_classes.py": 17,
    # Matching beyond an exact key (export_match) and the hyphen fold.
    "test_export_match.py": 13,
    # Selection's near-year and tagged-date account checks.
    "test_export_select_match.py": 16,
    # The service table, import file names, and review text (export_services,
    # export_output).
    "test_export_output.py": 19,
    # The command line end to end, and the committed sample.
    "test_export_cli.py": 35,
    # What a run leaves in --out: stale files, the write order, and the
    # formula-cell flag.
    "test_export_cli_writes.py": 7,
    # Every account class end to end.
    "test_export_cli_account.py": 3,
    # The omit list: its config entries, the stale-entry check, and selection.
    "test_export_omit.py": 19,
    # The dry run, the one-film test run, and the omit list end to end.
    "test_export_cli_modes.py": 19,
    # The tool and its sample builder on a bare interpreter.
    "test_export_stdlib_only.py": 3,
    # The service seam a book service fills: book input, a stub spec's select, and
    # the table name and noun the checks, packer, and review take from the caller.
    "test_export_service_seam.py": 22,
    # The library export reader: ISBN cells, the read signals, the title and author
    # keys, every refusal, and a fuzz of library CSVs.
    "test_export_goodreads_account.py": 35,
    # A book's fate on the account, the holds a held book passes on, and its key.
    "test_export_goodreads_match.py": 23,
    # The match keys: joined titles' spaceless twins, inverted and dated author
    # names, and every coauthor; and a fuzz of each key function.
    "test_export_goodreads_keys.py": 21,
    # Those keys on the read, shelved, and hold paths, with the split rule unchanged.
    "test_export_goodreads_joined.py": 14,
    # Goodreads rows and config: one book as one import row, the reread
    # merge, the [goodreads] table, and the undated-row check.
    "test_export_goodreads.py": 34,
    "test_export_goodreads_config.py": 27,
    # The book review kinds a sent book earns.
    "test_export_goodreads_review.py": 24,
    # --service goodreads end to end: sent, on-service, merged, refused, the caps,
    # and the sample's run against samples/expected-goodreads.
    "test_export_goodreads_cli.py": 28,
    # Books removed first: the [goodreads.shelf_tags] table, each shelved book's
    # shelf, shelved_on, the remove-first entry, and the tag a mapped shelf adds to
    # Bookshelves.
    "test_export_goodreads_remove_first.py": 26,
    # A book whose reads are keyed apart is held as split, never sent twice; reads
    # sharing one key still merge.
    "test_export_goodreads_split.py": 10,
}
# This module's OWN tests: the guards below, which are the only reason the file exists.
# Kept apart from the grouped floors rather than summed into one total, so no amount of
# grouped growth pays for a deleted guard. Restated, not counted off the class below: a
# count taken from that class falls by one when a guard is deleted, so it would pass for
# exactly the deletion it exists to catch. Exact rather than a floor: under ``>=`` an
# added guard becomes room a later deletion can hide in.
_OWN_GUARD_TESTS = 2


def _grouped_suite() -> unittest.TestSuite:
    """Every test in tests/, discovered by walking the directory."""
    loader = unittest.TestLoader()
    return loader.discover(
        str(_SUITE_DIR), pattern="test_*.py", top_level_dir=str(_SUITE_DIR)
    )


def _tests_by_module(suite: unittest.TestSuite) -> dict[str, int]:
    """Flatten a (possibly nested) test suite into a per-module test count.

    ``unittest.TestLoader.discover`` returns a suite of suites (one layer per
    directory/module it walked), so this recurses through the nesting rather than
    assuming a fixed depth. Each leaf test case's ``__module__`` (e.g.
    ``"test_export_input"``) becomes a ``"test_export_input.py"`` key, matching
    ``_MIN_TESTS_BY_FILE``'s keys.
    """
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
    """Fail loudly when THIS MODULE's real test load is missing a grouped suite --
    not merely when `tests/`, read directly off disk, is missing one.

    A guard that called `_grouped_suite()` directly would share its subject's failure
    mode: deleting or renaming `load_tests` (which silently stops every suite under
    `tests/` from running in the real invocation) would leave it re-deriving the same
    count off disk and staying green. `unittest.TestLoader().loadTestsFromModule` is
    what `python test_retrolog_export.py` and a coverage run use to build
    the real suite, and it honors the `load_tests` protocol, so this is what actually
    depends on that wiring.
    """

    def test_module_load_includes_the_grouped_suites(self) -> None:
        loaded = _tests_by_module(
            unittest.TestLoader().loadTestsFromModule(sys.modules[__name__])
        )
        own_found = loaded.pop(f"{__name__}.py", 0)
        self.assertEqual(
            own_found,
            _OWN_GUARD_TESTS,
            f"this module contributed {own_found} of its own tests, expected exactly "
            f"{_OWN_GUARD_TESTS}; a guard above may have been deleted, or a new one "
            f"added without raising _OWN_GUARD_TESTS",
        )
        # Derived from the per-file floors rather than restated as a second total: that
        # dict is a written-down literal, not a count taken from discovery.
        grouped_found = sum(loaded.values())
        grouped_floor = sum(_MIN_TESTS_BY_FILE.values())
        self.assertGreaterEqual(
            grouped_found,
            grouped_floor,
            f"loading this module yielded {grouped_found} grouped tests, expected at "
            f"least {grouped_floor}; load_tests may have been removed or renamed, "
            f"silently dropping a tests/ suite from the real run",
        )

    def test_grouped_suite_meets_its_own_per_file_floor(self) -> None:
        """Fail loudly when ONE grouped file has lost tests, and when a new
        tests/test_*.py arrives with no floor entry in `_MIN_TESTS_BY_FILE` at all.
        """
        found_by_file = _tests_by_module(_grouped_suite())
        # The full key set is compared both ways: an unmapped new file (or a mapped
        # file that no longer exists) fails here, before any count is compared.
        self.assertEqual(
            found_by_file.keys(),
            _MIN_TESTS_BY_FILE.keys(),
            "tests/ discovery and _MIN_TESTS_BY_FILE disagree on which files exist: "
            f"found {sorted(found_by_file)}, mapped {sorted(_MIN_TESTS_BY_FILE)}",
        )
        for filename, floor in _MIN_TESTS_BY_FILE.items():
            found = found_by_file.get(filename, 0)
            self.assertGreaterEqual(
                found,
                floor,
                f"tests/{filename} yielded {found} tests, expected at least "
                f"{floor}; a test may have been removed from it",
            )


def load_tests(
    _loader: unittest.TestLoader, tests: unittest.TestSuite, _pattern: str | None
) -> unittest.TestSuite:
    """unittest's hook: fold the grouped suite in beside this file's own guards."""
    return unittest.TestSuite([tests, _grouped_suite()])


if __name__ == "__main__":
    unittest.main()
