"""Tests for export_goodreads_keys: the title and author keys a book is matched by.

Every title and name here is invented. The account match pairs each of a title's
``match_title_keys`` with every list author's ``author_key``; the held-split rule
keeps ``title_keys`` and ``first_author_key``, so both families are pinned.
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

from hypothesis import given
from hypothesis import strategies as st

_TESTS = Path(__file__).resolve().parent
_TOOL = _TESTS.parent
# The tool's own src/ first, then resolve's, parse's, and the survey's: the order
# retrolog_export.SOURCE_DIRS puts them on sys.path.
sys.path[:0] = [
    str(_TOOL / "src"),
    str(_TOOL.parent / "retrolog_resolve" / "src"),
    str(_TOOL.parent / "retrolog_parse" / "src"),
    str(_TOOL.parent / "retrolog_survey" / "src"),
    str(_TESTS / "fixtures"),
    str(_TOOL),
]
sys.path.insert(0, str(_TESTS))
import _retrolog_export_fuzz_profile  # noqa: E402, F401 - loads the deterministic profile before any @given
import export_goodreads_keys as keys  # noqa: E402 - after the sys.path inserts above

# The characters that alone mark a word as a date, and so never an author key.
_ASCII_DIGITS = frozenset("0123456789")


class JoinedTitleTest(unittest.TestCase):
    def test_each_key_gains_its_spaceless_twin(self) -> None:
        self.assertEqual(
            keys.match_title_keys("Candle Maker: An Invented Memoir"),
            (
                "candle maker an invented memoir",
                "candle maker",
                "candlemakeraninventedmemoir",
                "candlemaker",
            ),
        )

    def test_a_joined_title_meets_its_spaced_form(self) -> None:
        for spaced, joined in (
            ("Candle Maker", "CandleMaker: An Invented Memoir"),
            ("Paper Lantern", "Paperlantern"),
            ("the invented.file", "theInvented.file"),
        ):
            with self.subTest(spaced=spaced):
                shared = set(keys.match_title_keys(spaced)) & set(
                    keys.match_title_keys(joined)
                )
                self.assertTrue(shared)

    def test_a_one_word_title_has_no_second_twin(self) -> None:
        self.assertEqual(keys.match_title_keys("Placeholder"), ("placeholder",))

    def test_a_title_with_no_key_has_no_twin(self) -> None:
        self.assertEqual(keys.match_title_keys(":"), ())

    def test_title_keys_keep_their_spaces(self) -> None:
        self.assertEqual(keys.title_keys("Candle Maker"), ("candle maker",))


class AuthorKeyTest(unittest.TestCase):
    def test_an_inverted_name_is_keyed_by_its_surname(self) -> None:
        for name in ("Writer, Ann B.", "Ann B. Writer", "Writer, A. B."):
            with self.subTest(name=name):
                self.assertEqual(keys.author_key(name), "writer")

    def test_a_dated_name_is_keyed_by_its_last_word_not_its_dates(self) -> None:
        for name in (
            "Writer, Ann, 1972-",
            "Ann Writer",
            "Ann Writer 1972-",
            "Writer, Ann, 1901-1980",
            "Ann Writer (1901-1980)",
        ):
            with self.subTest(name=name):
                self.assertEqual(keys.author_key(name), "writer")

    def test_a_suffix_after_a_comma_is_not_the_surname(self) -> None:
        self.assertEqual(keys.author_key("Ann Invented Writer, Jr."), "writer")

    def test_a_numeral_that_is_not_an_ascii_digit_stays_in_the_key(self) -> None:
        # An invented spaceless name whose middle character is a CJK numeral: only
        # the digits 0 to 9 mark a date, so the whole name is the key.
        self.assertEqual(keys.author_key("\u5c71\u4e09\u90ce"), "\u5c71\u4e09\u90ce")

    def test_a_name_of_digits_alone_has_no_key(self) -> None:
        for name in ("1972", "1901-1980", "1972, 1980", ", 1972"):
            with self.subTest(name=name):
                self.assertEqual(keys.author_key(name), "")

    def test_an_inverted_name_with_no_surname_falls_back_to_the_rest(self) -> None:
        self.assertEqual(keys.author_key(", Ann Writer"), "writer")

    def test_every_author_of_a_creator_is_keyed(self) -> None:
        self.assertEqual(
            keys.author_keys("Ann Placeholder & Bo di Writer & Ann Placeholder"),
            ("placeholder", "writer"),
        )
        self.assertEqual(keys.author_keys("1972 & Ann Writer"), ("writer",))
        self.assertEqual(keys.author_keys(""), ())

    def test_creator_names_past_the_bound_are_dropped(self) -> None:
        limit = keys.MAX_ADDITIONAL_AUTHORS
        names = [f"Ann {'x' * (at + 1)}" for at in range(limit + 3)]
        found = keys.author_keys(" & ".join(names))
        self.assertEqual(len(found), limit)
        self.assertEqual(found[-1], keys.author_key(names[limit - 1]))

    def test_the_first_author_alone_is_keyed_for_splits(self) -> None:
        self.assertEqual(
            keys.first_author_key("Writer, Ann & Bo Placeholder"), "writer"
        )


class AdditionalAuthorsTest(unittest.TestCase):
    def test_each_name_of_the_cell_is_keyed(self) -> None:
        self.assertEqual(
            keys.additional_author_keys(
                "Ann Placeholder, Cy Ínvented, Ann Placeholder"
            ),
            ("placeholder", "invented"),
        )

    def test_the_cell_is_split_before_any_name_is_keyed(self) -> None:
        # Handed whole, author_key would read "Ann Writer" as an inverted surname.
        self.assertEqual(
            keys.additional_author_keys("Ann Writer, Bo Placeholder"),
            ("writer", "placeholder"),
        )

    def test_an_empty_cell_or_one_of_numbers_adds_nothing(self) -> None:
        for cell in ("", " , ", "1972, 1980"):
            with self.subTest(cell=cell):
                self.assertEqual(keys.additional_author_keys(cell), ())

    def test_names_past_the_bound_are_not_read(self) -> None:
        limit = keys.MAX_ADDITIONAL_AUTHORS
        names = [f"Ann {'x' * (at + 1)}" for at in range(limit + 3)]
        found = keys.additional_author_keys(", ".join(names))
        self.assertEqual(len(found), limit)
        self.assertEqual(found[-1], keys.author_key(names[limit - 1]))


class KeyPropertyTest(unittest.TestCase):
    @given(st.text(max_size=80))
    def test_fuzz_additional_author_keys(self, cell: str) -> None:
        """At most the bound, each once, none empty, each one an author_key."""
        found = keys.additional_author_keys(cell)
        self.assertLessEqual(len(found), keys.MAX_ADDITIONAL_AUTHORS)
        self.assertEqual(len(found), len(set(found)))
        self.assertTrue(all(found))
        self.assertFalse(any(" " in key for key in found))

    @given(st.text(max_size=60))
    def test_fuzz_match_title_keys(self, title: str) -> None:
        """Every key is non-empty, distinct, and the title_keys lead in order."""
        found = keys.match_title_keys(title)
        base = keys.title_keys(title)
        self.assertEqual(found[: len(base)], base)
        self.assertEqual(len(found), len(set(found)))
        self.assertTrue(all(found))
        self.assertEqual(set(found), set(base) | {k.replace(" ", "") for k in base})

    @given(st.text(max_size=60))
    def test_fuzz_author_key(self, name: str) -> None:
        """A key is one word holding no ASCII digit, or empty."""
        found = keys.author_key(name)
        self.assertNotIn(" ", found)
        self.assertFalse(any(char in _ASCII_DIGITS for char in found))

    @given(st.lists(st.text(max_size=20), max_size=4))
    def test_fuzz_author_keys(self, names: list[str]) -> None:
        """Each name's non-empty key, once, in the creator's order."""
        creator = " & ".join(names)
        found = keys.author_keys(creator)
        self.assertEqual(len(found), len(set(found)))
        self.assertTrue(all(found))
        if found:
            self.assertIn(keys.first_author_key(creator), (found[0], ""))


if __name__ == "__main__":
    unittest.main()
