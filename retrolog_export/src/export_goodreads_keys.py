"""The title and author keys a Goodreads book is matched by.

A title's keys (``title_keys``) are parse's ``title_key`` of it with a trailing series
parenthetical (``(Name, #3)``, ``(Name #3)``) dropped, and of that with any subtitle
after the first ``:`` dropped too. The account match adds each key's spaceless twin
(``match_title_keys``), so a title written as two words meets the same title written
as one ("Candle Maker" and "CandleMaker"), whichever side joined it.

An author's key (``author_key``) is a surname, folded (accents dropped, case folded,
punctuation dropped): the text before a name's first comma when it has one, so an
inverted name ("Writer, Ann") keys as its plain form ("Ann Writer"), and of that its
last word holding no ASCII digit, so a date ("1972-") is never the key. The account
match pairs a title with every author resolve joined into a ``creator``
(``author_keys``); the held-split rule and a book's key keep the first one alone
(``first_author_key``). A library row's Additional Authors cell is split on its
commas into names before each is keyed (``additional_author_keys``).

The functions are pure and take untrusted text: a list cell or a library cell.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Callable, Iterable
from dataclasses import dataclass

from export_types import ResolvedRow
from parse_rows import title_key
from resolve_columns import CREATOR_JOINER

# A series parenthetical holds "#" and a number: "(Name, #3)", "(Name #2.5)".
_SERIES_NUMBER = re.compile(r"#[0-9]", re.ASCII)
_SUBTITLE = ":"
# What splits an inverted name's surname from the rest ("Writer, Ann, 1972-").
_INVERTED = ","
_SPACE = " "
# A digit 0 to 9: a word holding one is a date ("1972-"), never an author key.
_ASCII_DIGIT = re.compile(r"[0-9]", re.ASCII)
# What separates the names of a library export's Additional Authors cell.
_NAME_SEPARATOR = ","
# The most names read from one Additional Authors cell: a cell is untrusted text, so
# its names are bounded as resolve's MAX_WORK_AUTHORS bounds a work's authors.
MAX_ADDITIONAL_AUTHORS = 40


def _without_series(title: str) -> str:
    """``title`` less a trailing series parenthetical, if it ends in one.

    Found by the last "(" rather than a regex, so a long cell costs one scan. A
    parenthetical with no "#<digit>", or holding a ")" of its own, is kept.
    """
    stripped = title.rstrip()
    start = stripped.rfind("(")
    inner = stripped[start + 1 : -1]
    if start < 0 or not stripped.endswith(")") or ")" in inner:
        return title
    return stripped[:start] if _SERIES_NUMBER.search(inner) else title


def title_keys(title: str) -> tuple[str, ...]:
    """The keys ``title`` matches by: the series-free title's, then its subtitle-free.

    A title that is only a series parenthetical keeps its own key; an empty one is cut.
    """
    base = _without_series(title)
    if not title_key(base):
        base = title
    main = base.split(_SUBTITLE, 1)[0]
    return tuple(dict.fromkeys(key for key in map(title_key, (base, main)) if key))


# fuzz-target
def match_title_keys(title: str) -> tuple[str, ...]:
    """``title_keys`` of ``title``, then each one's spaceless twin, each key once."""
    keys = title_keys(title)
    return tuple(dict.fromkeys((*keys, *(key.replace(_SPACE, "") for key in keys))))


def _surname_word(text: str) -> str:
    """The last word of ``text`` holding no ASCII digit, folded; "" when it has none.

    Only 0 to 9 mark a date: a CJK or other numeral is part of a name.
    """
    decomposed = unicodedata.normalize("NFKD", text)
    folded = "".join(char for char in decomposed if not unicodedata.combining(char))
    words = [
        word for word in title_key(folded).split() if not _ASCII_DIGIT.search(word)
    ]
    return words[-1] if words else ""


# fuzz-target
def author_key(name: str) -> str:
    """The surname ``name`` is keyed by (see the module docstring); "" when none.

    An inverted name's part before its first comma is asked first; when that holds
    no word (", Ann Writer", "1972, Ann"), the whole name is.
    """
    surname, comma, _ = name.partition(_INVERTED)
    return (comma and _surname_word(surname)) or _surname_word(name)


# fuzz-target
def author_keys(creator: str) -> tuple[str, ...]:
    """The ``author_key`` of each of resolve's ``creator`` names, each once, none "".

    In the creator's order; at most ``MAX_ADDITIONAL_AUTHORS`` names are read. An
    empty creator, or one of numbers alone, gives none.
    """
    names = creator.split(CREATOR_JOINER, MAX_ADDITIONAL_AUTHORS)
    keys = (author_key(name) for name in names[:MAX_ADDITIONAL_AUTHORS])
    return tuple(dict.fromkeys(key for key in keys if key))


# fuzz-target
def additional_author_keys(cell: str) -> tuple[str, ...]:
    """The ``author_key`` of each name in a library export's Additional Authors cell.

    The cell lists names in natural order, split by commas ("Ann Writer, Bo Name"), so
    it is split into names first: handed whole, ``author_key`` would read the cell as
    one inverted name. At most ``MAX_ADDITIONAL_AUTHORS`` names are read; each key
    appears once, and none is "".
    """
    names = cell.split(_NAME_SEPARATOR, MAX_ADDITIONAL_AUTHORS)
    keys = (author_key(name) for name in names[:MAX_ADDITIONAL_AUTHORS])
    return tuple(dict.fromkeys(key for key in keys if key))


def first_author_key(creator: str) -> str:
    """The ``author_key`` of the first of resolve's ``creator`` names."""
    return author_key(creator.split(CREATOR_JOINER, 1)[0])


@dataclass(frozen=True)
class ListKeys:
    """A list book's match keys: its title and author pairs, and its authorless titles.

    ``authorless`` holds the title keys of the rows with no author key, which match
    an account title by the title alone.
    """

    pairs: frozenset[tuple[str, str]]
    authorless: frozenset[str]


def _keys_of(
    rows: Iterable[ResolvedRow],
    titles_of: Callable[[str], tuple[str, ...]],
    authors_of: Callable[[str], tuple[str, ...]],
) -> ListKeys:
    """Each row's ``titles_of`` keys paired with each of its ``authors_of`` keys.

    A row whose creator gives no author key adds its titles to ``authorless``.
    """
    pairs: set[tuple[str, str]] = set()
    authorless: set[str] = set()
    for row in rows:
        authors = authors_of(row.creator)
        keys = titles_of(row.title)
        pairs.update((key, author) for key in keys for author in authors)
        authorless.update(keys if not authors else ())
    return ListKeys(frozenset(pairs), frozenset(authorless))


def list_keys(rows: Iterable[ResolvedRow]) -> ListKeys:
    """The keys the account is matched by: every title form with every author."""
    return _keys_of(rows, match_title_keys, author_keys)


def _first_author(creator: str) -> tuple[str, ...]:
    """``first_author_key`` of ``creator`` alone, or none when it is ""."""
    key = first_author_key(creator)
    return (key,) if key else ()


def split_keys(rows: Iterable[ResolvedRow]) -> ListKeys:
    """The keys a held split groups by: the spaced title keys with the first author.

    Narrower than ``list_keys`` on purpose: two reads are held as one book split
    apart only on spaced title keys and the first author, not on spaceless title
    twins or later coauthors.
    """
    return _keys_of(rows, title_keys, _first_author)
