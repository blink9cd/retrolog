"""rl_results: a run's structured fields, read from the files the tool wrote.

A reply's `result` never parses the tool's printed report: the counts come from
the `report.json` or `review.json` the run just wrote, and each import file's
rows and digest from the file itself. A file that is missing or of another shape
gives None for the fields it would have filled, never a refusal, since the run
itself has already happened and its report says what it did.
"""

from __future__ import annotations

import csv
import hashlib
import io
import json
import os
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import BinaryIO, cast

import export_account
import export_select
import rl_bounds
import rl_files

#: A run's field reader: the output folder and its project-relative name in, the
#: reply's fields out.
Reader = Callable[[Path, str], dict[str, object]]

#: The largest tool JSON read back, in bytes: far above any real report or review.
MAX_RESULT_BYTES = 64 * 1024 * 1024

#: The review kinds the review page starts undecided (`retrolog_review.md`, "What
#: the page shows"); every other decidable kind starts on Keep.
UNDECIDED_KINDS = frozenset({"ambiguous", "suspect-exact", "not-found"})


def read_json_object(path: Path) -> dict[str, object] | None:
    """The JSON object in `path`, or None when it is missing, oversize, or not one."""
    try:
        data = rl_files.read_regular_bounded(path, MAX_RESULT_BYTES + 1)
        if len(data) > MAX_RESULT_BYTES:
            return None
        value = json.loads(data.decode("utf-8"))
    except (OSError, UnicodeDecodeError, ValueError, RecursionError):
        return None
    return value if isinstance(value, dict) else None


def read_text(path: Path) -> str | None:
    """`path`'s UTF-8 text, or None when it is missing, non-regular, or not UTF-8."""
    try:
        with rl_files.open_regular_read(path) as stream:
            return stream.read().decode("utf-8")
    except (OSError, UnicodeDecodeError):
        return None


def _object(document: Mapping[str, object] | None, key: str) -> object:
    """`document[key]`, or None when there is no document."""
    return None if document is None else document.get(key)


def _counts(document: Mapping[str, object] | None) -> dict[str, object] | None:
    """A review's `counts` object, as the tool wrote it."""
    counts = _object(document, "counts")
    return counts if isinstance(counts, dict) else None


def _group_total(group: Mapping[str, object]) -> dict[str, int]:
    """One survey group's files, lines, and errors."""
    files, kinds, errors = group["files"], group["line_kinds"], group["errors"]
    if not (
        isinstance(files, dict) and isinstance(kinds, dict) and isinstance(errors, list)
    ):
        raise TypeError("not a survey group")
    return {
        "files": sum(files.values()),
        "lines": sum(kinds.values()),
        "errors": len(errors),
    }


def _survey_counts(report: Mapping[str, object] | None) -> dict[str, int] | None:
    """The survey's totals over its groups: what its printed lines sum."""
    groups = _object(report, "groups")
    if not isinstance(groups, list):
        return None
    try:
        totals = [_group_total(group) for group in groups]
    except (TypeError, KeyError, AttributeError):
        return None
    counts = {"groups": len(groups), "files": 0, "lines": 0, "errors": 0}
    for total in totals:
        for key, value in total.items():
            counts[key] += value
    return counts


def bounded(
    value: object, whole: str, *, budget: int | None = None
) -> tuple[object, dict[str, object]]:
    """A large field (text or a list) within its budget, and its `truncated` and `whole`.

    `whole` is the project-relative file (or folder) holding the uncut field, named only
    when the field was cut.
    """
    limit = rl_bounds.FIELD_BUDGET if budget is None else budget
    cut = False
    if isinstance(value, str):
        value, cut = rl_bounds.cut_text(value, limit)
    elif isinstance(value, list):
        value, cut = rl_bounds.cut_list(value, limit)
    return value, {"truncated": cut, "whole": whole if cut else None}


def survey_fields(out: Path, folder: str) -> dict[str, object]:
    """`counts` over the survey's groups, and `report.md`, cut to its budget.

    `folder` is the output folder's project-relative name, for `whole`.
    """
    report_md, bound = bounded(read_text(out / "report.md"), f"{folder}/report.md")
    return {
        "counts": _survey_counts(read_json_object(out / "report.json")),
        "report_md": report_md,
        **bound,
    }


def parse_fields(out: Path, folder: str) -> dict[str, object]:
    """The review counts parse wrote, every kind, and its items, cut to their budget."""
    review = read_json_object(out / "review.json")
    items = _object(review, "items")
    listed, bound = bounded(
        items if isinstance(items, list) else None, f"{folder}/review.json"
    )
    return {"kinds": _counts(review), "items": listed, **bound}


def _undecided(review: Mapping[str, object] | None) -> int | None:
    """How many review entries the review page starts undecided."""
    entries = _object(review, "entries")
    if not isinstance(entries, list) or not all(isinstance(e, dict) for e in entries):
        return None
    return sum(1 for entry in entries if entry.get("kind") in UNDECIDED_KINDS)


def resolve_fields(out: Path, folder: str) -> dict[str, object]:
    """The review counts resolve wrote, and how many entries wait for a decision.

    Both are small, so nothing is cut and `folder` goes unused.
    """
    review = read_json_object(out / "review.json")
    return {"kinds": _counts(review), "undecided": _undecided(review)}


def csv_rows(data: bytes) -> int | None:
    """The data rows of an import file: its records after the header.

    Read as CSV with the exporter's field limit and ``newline=""``, so a quoted
    cell holding a line break is one row, not two. Returns None on malformed CSV.
    """
    try:
        with export_account.csv_field_limit():
            reader = csv.reader(
                io.StringIO(data.decode("utf-8", "replace"), newline="")
            )
            records = sum(1 for _ in reader)
    except csv.Error:
        return None
    return max(records - 1, 0)


#: Chunk size used when draining a CSV stream for its SHA-256 digest.
_HASH_CHUNK = 64 * 1024


class _LimitExceeded(Exception):
    """Raised when a streamed import file exceeds `MAX_RESULT_BYTES`."""


class _BoundedHashStream(io.BufferedIOBase):
    """Read-only wrapper that hashes bytes read and enforces a hard byte cap."""

    def __init__(self, raw: BinaryIO, limit: int) -> None:
        self._raw = raw
        self._limit = limit
        self._total = 0
        self.digest = hashlib.sha256()

    def readable(self) -> bool:  # pragma: no cover - probed by io.TextIOWrapper
        return True

    def read(self, size: int | None = -1) -> bytes:
        wanted = _HASH_CHUNK if size is None or size < 0 else size
        chunk = self._raw.read(min(self._limit + 1 - self._total, wanted))
        if not chunk:
            return b""
        self._total += len(chunk)
        if self._total > self._limit:
            raise _LimitExceeded
        self.digest.update(chunk)
        return chunk

    def read1(self, size: int = -1) -> bytes:
        return self.read(size)


def _inspect_import_file(path: Path) -> tuple[int | None, str | None]:
    """Read `(rows, sha256)` from one verified regular CSV file, bounded."""
    try:
        with rl_files.open_regular_read(path) as raw:
            if os.fstat(raw.fileno()).st_size > MAX_RESULT_BYTES:
                return None, None
            stream = _BoundedHashStream(raw, MAX_RESULT_BYTES)
            text = io.TextIOWrapper(
                cast(BinaryIO, stream), encoding="utf-8", errors="replace", newline=""
            )
            try:
                with export_account.csv_field_limit():
                    records = sum(1 for _ in csv.reader(text))
                rows: int | None = max(records - 1, 0)
            except csv.Error:
                rows = None
            finally:
                text.detach()
            while stream.read():
                pass
            return rows, stream.digest.hexdigest()
    except (_LimitExceeded, OSError):
        return None, None


def import_files(out: Path, stem: str) -> list[dict[str, object]]:
    """Each import file `<stem>-*.csv` in `out`: name, data rows, SHA-256.

    A link or folder of that name is not listed: the tool never writes one.
    """
    files: list[dict[str, object]] = []
    for path in sorted(out.glob(f"{stem}-*.csv")):
        if path.is_symlink() or not path.is_file():
            continue
        rows, sha256 = _inspect_import_file(path)
        files.append({"name": path.name, "rows": rows, "sha256": sha256})
    return files


def _held(counts: Mapping[str, object] | None) -> int | None:
    """The review's held items: the count of every `held-*` kind."""
    if counts is None:
        return None
    values = [counts.get(kind, 0) for kind in sorted(export_select.ERROR_KINDS)]
    if not all(isinstance(v, int) and not isinstance(v, bool) for v in values):
        return None
    return sum(v for v in values if isinstance(v, int))


def export_fields(out: Path, stem: str) -> dict[str, object]:
    """The review counts export wrote (totals included), its held items, and files."""
    counts = _counts(read_json_object(out / "review.json"))
    return {"kinds": counts, "held": _held(counts), "files": import_files(out, stem)}
