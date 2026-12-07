"""Tests for the account match's looser keys: joined titles, inverted names, coauthors.

A list title written apart meets the account's title written joined (and back), an
inverted or dated author name meets its plain form, and every list author is asked,
not the first alone: on the read path (``account_fate``), the shelved path
(``shelved_on``), and the holds (``grow_holds``), which match as ``account_fate``
does. The held-split rule (``book_splits``) keeps grouping by the first author and
the spaced title. Every title and name is invented.
"""

from __future__ import annotations

import sys
import unittest
from collections.abc import Sequence
from pathlib import Path
from types import MappingProxyType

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
import export_goodreads_account as gr  # noqa: E402 - after the sys.path inserts above
from export_select import Hold, Item  # noqa: E402 - after the sys.path inserts above
from export_types import ResolvedRow  # noqa: E402 - after the sys.path inserts above
from goodreads_account_fixtures import (  # noqa: E402 - after the sys.path inserts above
    LIBRARY_HEADER,
    book_row,
    isbn13,
    library_book,
    library_csv,
)

_CONFIG = object()
_SHELF = "donation-shelf"
# A list title apart, and the account's joined spelling of it; both directions.
_JOINED = (
    ("Candle Maker", "CandleMaker: An Invented Memoir"),
    ("Paperlantern", "Paper Lantern"),
    ("the invented.file", "theInvented.file"),
)
# A list book's coauthors, and an account row naming only the second of them.
_COAUTHORS, _SECOND = "Ann Placeholder & Bo di Writer", "Bo di Writer"
# A list creator inverted and dated, and the account's plain name for it.
_INVERTED = (("Writer, Ann B., 1972-", "Ann B. Writer"), ("Writer, A. B.", "A Writer"))


def _list_book(title: str, creator: str) -> Item:
    """A list book of ``title`` by ``creator`` with no ISBN-13, so titles decide."""
    return Item("book", (book_row(title=title, creator=creator, isbn13=""),))


def _library(title: str, author: str, **cells: str) -> gr.GoodreadsAccount:
    """An account whose one row is ``title`` by ``author``, with no ISBN-13."""
    row = library_book(Title=title, Author=author, ISBN13='=""', **cells)
    return gr.parse_library_csv(library_csv([row]))


def _read(title: str, author: str) -> gr.GoodreadsAccount:
    """An account that read ``title`` by ``author``."""
    return _library(title, author, **{"Exclusive Shelf": "read"})


def _shelved(title: str, author: str) -> gr.GoodreadsAccount:
    """An account that shelved ``title`` by ``author`` on ``_SHELF``."""
    return _library(title, author, **{"Exclusive Shelf": _SHELF})


def _cases() -> list[tuple[str, str, str, str]]:
    """Each (list title, list creator, account title, account author) that must meet."""
    titles = [(apart, joined) for apart, joined in _JOINED]
    titles += [(joined, apart) for apart, joined in _JOINED]
    cases = [(mine, "Ann Writer", theirs, "Ann Writer") for mine, theirs in titles]
    cases += [("Lamp Oil", mine, "Lamp Oil", theirs) for mine, theirs in _INVERTED]
    cases.append(("Lamp Oil", _COAUTHORS, "Lamp Oil", _SECOND))
    return cases


class ReadMatchTest(unittest.TestCase):
    def test_each_case_is_on_service(self) -> None:
        for title, creator, account_title, author in _cases():
            with self.subTest(title=title, creator=creator):
                sent, entries = gr.account_fate(
                    _list_book(title, creator), _read(account_title, author), _CONFIG
                )
                self.assertIsNone(sent)
                self.assertEqual([entry.kind for entry in entries], ["on-service"])
                self.assertNotIn("title alone", entries[0].detail)

    def test_an_author_on_no_list_book_is_still_sent(self) -> None:
        book = _list_book("Lamp Oil", _COAUTHORS)
        account = _read("Lamp Oil", "Cy Stranger")
        self.assertEqual(gr.account_fate(book, account, _CONFIG), (book, []))

    def test_the_account_keys_a_dated_author_by_surname(self) -> None:
        account = _read("CandleMaker", "Ann Writer, 1972-")
        self.assertEqual(account.read_titles, frozenset({("candlemaker", "writer")}))


class ShelvedMatchTest(unittest.TestCase):
    def test_each_case_names_its_shelf(self) -> None:
        for title, creator, account_title, author in _cases():
            with self.subTest(title=title, creator=creator):
                book = _list_book(title, creator)
                account = _shelved(account_title, author)
                self.assertEqual(gr.account_fate(book, account, _CONFIG), (book, []))
                self.assertEqual(gr.shelved_on(book, account), _SHELF)

    def test_an_authorless_book_meets_a_joined_title_alone(self) -> None:
        book = _list_book("Candle Maker", "")
        self.assertEqual(gr.shelved_on(book, _shelved("CandleMaker", "Ann W")), _SHELF)


class AdditionalAuthorsMatchTest(unittest.TestCase):
    """A list book credited to one author, the account row to another plus it."""

    def _account(
        self, shelf: str, header: Sequence[str] = LIBRARY_HEADER
    ) -> gr.GoodreadsAccount:
        """``Lamp Oil`` by Bo di Writer, with two additional authors, on ``shelf``."""
        cells = {
            "Additional Authors": "Ann Placeholder, Cy Invented",
            "Exclusive Shelf": shelf,
        }
        row = library_book(
            Title="Lamp Oil", Author="Bo di Writer", ISBN13='=""', **cells
        )
        return gr.parse_library_csv(library_csv([row], header=header))

    def test_a_read_book_matches_an_additional_author(self) -> None:
        account = self._account("read")
        sent, entries = gr.account_fate(
            _list_book("Lamp Oil", "Ann Placeholder"), account, _CONFIG
        )
        self.assertIsNone(sent)
        self.assertEqual([entry.kind for entry in entries], ["on-service"])
        self.assertIn(("lamp oil", "writer"), account.read_titles)
        self.assertIn(("lamp oil", "invented"), account.read_titles)

    def test_a_shelved_book_matches_an_additional_author(self) -> None:
        account = self._account(_SHELF)
        book = _list_book("Lamp Oil", "Cy Invented")
        self.assertEqual(gr.shelved_on(book, account), _SHELF)

    def test_a_header_without_the_column_reads_as_empty(self) -> None:
        header = [name for name in LIBRARY_HEADER if name != "Additional Authors"]
        account = self._account("read", header=header)
        self.assertEqual(
            account.read_titles,
            frozenset({("lamp oil", "writer"), ("lampoil", "writer")}),
        )


def _grown(books: list[Item], holds: dict[str, Hold]) -> dict[str, Hold]:
    """``holds`` after ``grow_holds`` grew it in place over ``books``."""
    gr.grow_holds(books, holds, _CONFIG)
    return holds


def _row(title: str, creator: str, number: int, line: int) -> ResolvedRow:
    """A read of ``title`` by ``creator`` with its own ISBN-13 and work, on ``line``."""
    return book_row(
        title=title,
        creator=creator,
        isbn13=isbn13(number),
        ol_work=f"/works/OL{number}W",
        source_line=line,
    )


class HoldTest(unittest.TestCase):
    def test_a_free_book_joined_to_a_held_title_is_held(self) -> None:
        held = Item("held", (_row("Candle Maker", "Ann Writer", 2, 1),))
        free = Item("free", (_row("CandleMaker", "Ann Writer", 3, 2),))
        holds = _grown([held, free], {"held": ("held-ambiguous", None)})
        self.assertEqual(holds["free"], ("held-ambiguous", gr.HELD_WITH_ANOTHER))

    def test_a_free_book_by_a_held_books_coauthor_is_held(self) -> None:
        held = Item("held", (_row("Lamp Oil", _COAUTHORS, 2, 1),))
        free = Item("free", (_row("Lamp Oil", _SECOND, 3, 2),))
        holds = _grown([held, free], {"held": ("held-failed", None)})
        self.assertEqual(holds["free"], ("held-failed", gr.HELD_WITH_ANOTHER))

    def test_a_free_book_by_an_inverted_held_author_is_held(self) -> None:
        held = Item("held", (_row("Lamp Oil", "Writer, Ann, 1972-", 2, 1),))
        free = Item("free", (_row("Lamp Oil", "Ann Writer", 3, 2),))
        holds = _grown([held, free], {"held": ("held-failed", None)})
        self.assertEqual(holds["free"], ("held-failed", gr.HELD_WITH_ANOTHER))

    def test_a_long_reverse_transitive_chain_propagates_linearly(self) -> None:
        # Regression: a reverse-ordered chain of N books took O(N^3) passes.
        count = 400

        def surname(at: int) -> str:
            return chr(ord("a") + at // 26) + chr(ord("a") + at % 26)

        chain = [
            Item(
                f"k{at}",
                (
                    _row(
                        "Lamp Oil",
                        f"Ann {surname(at)} & Bo {surname(at + 1)}",
                        at + 1,
                        at + 1,
                    ),
                ),
            )
            for at in range(count)
        ]
        holds = _grown(list(reversed(chain)), {"k0": ("held-ambiguous", None)})
        self.assertEqual(len(holds), count)
        self.assertEqual(
            holds[f"k{count - 1}"], ("held-ambiguous", gr.HELD_WITH_ANOTHER)
        )


class SplitUnchangedTest(unittest.TestCase):
    def _splits(self, *rows: ResolvedRow) -> dict[str, str]:
        """``book_splits`` of one item per row, against an empty account."""
        empty = gr.GoodreadsAccount(
            read_isbns=frozenset(),
            read_titles=frozenset(),
            shelved_isbns=MappingProxyType({}),
            shelved_titles=MappingProxyType({}),
        )
        items = [Item(f"isbn:{row.isbn13}", (row,)) for row in rows]
        return gr.book_splits(items, empty, _CONFIG)

    def test_a_joined_title_alone_does_not_split(self) -> None:
        apart = _row("Candle Maker", "Ann Writer", 2, 1)
        joined = _row("CandleMaker", "Ann Writer", 3, 2)
        self.assertEqual(self._splits(apart, joined), {})

    def test_a_second_coauthor_alone_does_not_split(self) -> None:
        both = _row("Lamp Oil", _COAUTHORS, 2, 1)
        second = _row("Lamp Oil", _SECOND, 3, 2)
        self.assertEqual(self._splits(both, second), {})

    def test_the_first_author_still_splits(self) -> None:
        both = _row("Lamp Oil", _COAUTHORS, 2, 1)
        first = _row("Lamp Oil", "Ann Placeholder", 3, 2)
        self.assertEqual(len(self._splits(both, first)), 2)


if __name__ == "__main__":
    unittest.main()
