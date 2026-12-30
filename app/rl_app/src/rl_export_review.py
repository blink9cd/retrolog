"""rl_export_review: bounded export `review.json` preview and paginated reader.

Export writes its review list (`held-*`, Goodreads `remove-first`, `formula-cell`,
and informational items) inside the round folder, which the import guard holds
closed until handover. `preview_entries` returns a prioritized, budget-bounded
slice for `run-export` replies so the operator sees actionable items immediately;
`read-export-review` reads any round's `review.json` with kind filtering and
pagination so every entry stays inspectable in-app before handover.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from pathlib import Path
from types import MappingProxyType
from typing import Final, cast

import export_select
import rl_bounds
import rl_envelope
import rl_errors
import rl_files
import rl_json
import rl_lines
import rl_project
import rl_request
import rl_results

RequestError = rl_errors.RequestError

#: Default and allowed bounds for export review pagination and kind counts.
DEFAULT_PAGE_SIZE: Final = 50
MAX_PAGE_SIZE: Final = 100
MAX_KIND_COUNT_KEYS: Final = 64
MAX_KIND_COUNTS_BYTES: Final = 4 * 1024
_OTHER_KIND: Final = "(other)"
_OTHER_RESERVE_BYTES: Final = 32


def _priority(entry: Mapping[str, object]) -> tuple[int, str, str]:
    """Sort key: errors first, then remove-first (G6), then formula-cell, then others."""
    kind = str(entry.get("kind", ""))
    if kind in export_select.ERROR_KINDS or entry.get("error") is True:
        rank = 0
    elif kind == "remove-first":
        rank = 1
    elif kind == "formula-cell":
        rank = 2
    else:
        rank = 3
    return (rank, kind, str(entry.get("title", "")))


def _tally_kinds(entries: Sequence[Mapping[str, object]]) -> dict[str, int]:
    """Count entries per `kind`, capping distinct keys and encoded size."""
    kind_counts: dict[str, int] = {}
    overflow = 0
    budget = MAX_KIND_COUNTS_BYTES - _OTHER_RESERVE_BYTES
    for entry in entries:
        kind = str(entry.get("kind", ""))
        if kind in kind_counts:
            kind_counts[kind] += 1
        elif (
            len(kind_counts) < MAX_KIND_COUNT_KEYS
            and kind != _OTHER_KIND
            and rl_bounds.encoded_size({**kind_counts, kind: 1}) <= budget
        ):
            kind_counts[kind] = 1
        else:
            overflow += 1
    if overflow > 0:
        kind_counts[_OTHER_KIND] = overflow
    return kind_counts


def _load_entries(path: Path) -> tuple[list[dict[str, object]], dict[str, int]]:
    """Read and validate `review.json` entries and kind counts from a regular file."""
    if path.is_symlink():
        raise RequestError("review.json is not a regular file")
    try:
        raw = rl_files.read_regular_bounded(path, rl_results.MAX_RESULT_BYTES + 1)
    except rl_files.NotRegularFileError:
        raise RequestError("review.json is not a regular file") from None
    except FileNotFoundError:
        raise RequestError("this round has no review.json") from None
    except OSError:
        raise RequestError("could not read review.json") from None
    if len(raw) > rl_results.MAX_RESULT_BYTES:
        raise RequestError("review.json is too large to read")
    try:
        doc = rl_json.loads_object(raw.decode("utf-8"), "review.json")
    except (UnicodeDecodeError, rl_errors.RequestError):
        raise RequestError("review.json is unreadable or malformed") from None
    if not isinstance(doc.get("entries"), list):
        raise RequestError("review.json is unreadable or malformed")
    entries = [
        dict(item)
        for item in cast(Sequence[object], doc["entries"])
        if isinstance(item, Mapping)
    ]
    return entries, _tally_kinds(entries)


def preview_entries(
    out: Path, *, budget: int | None = None
) -> tuple[list[dict[str, object]], bool]:
    """Prioritized, budget-bounded `review.json` entries from `out`, and whether cut."""
    limit = rl_bounds.EXPORT_REVIEW_BUDGET if budget is None else budget
    try:
        entries, _ = _load_entries(out / "review.json")
    except RequestError:
        return [], False
    ordered = sorted(entries, key=_priority)
    fallback = f"{out.name}/review.json"
    entry_cap = min(_MAX_ENTRY_BYTES, max(0, limit - 2))
    fitted: list[dict[str, object]] = []
    any_fitted = False
    for item in ordered:
        shaped, was_cut = _fit_entry(item, fallback, max_bytes=entry_cap)
        fitted.append(shaped)
        any_fitted = any_fitted or was_cut
    kept, cut = rl_bounds.cut_list(fitted, limit)
    return cast(list[dict[str, object]], kept), cut or any_fitted


def _read_positive_int(
    body: Mapping[str, object], key: str, default: int, *, maximum: int | None = None
) -> int:
    """Read an optional positive integer field from *body*."""
    if key not in body:
        return default
    value = body[key]
    if isinstance(value, bool) or not isinstance(value, int) or value < 1:
        raise RequestError(f"{key} must be a positive integer")
    if maximum is not None and value > maximum:
        raise RequestError(f"{key} must be at most {maximum}")
    return value


def _read_kind(body: Mapping[str, object]) -> str | None:
    """Read an optional non-empty kind filter from *body*."""
    if "kind" not in body or body["kind"] is None:
        return None
    value = body["kind"]
    if not isinstance(value, str) or not value:
        raise RequestError("kind must be a non-empty string")
    return value


#: Maximum encoded size of a single entry before its detail/rows are truncated to fit.
_MAX_ENTRY_BYTES: Final = rl_bounds.EXPORT_REVIEW_BUDGET - 1024


def _fit_entry(
    entry: dict[str, object],
    fallback: str,
    *,
    max_bytes: int = _MAX_ENTRY_BYTES,
) -> tuple[dict[str, object], bool]:
    """Ensure one review entry fits within *max_bytes* so a page is never empty."""
    if rl_bounds.encoded_size(entry) <= max_bytes:
        return entry, False
    fitted = dict(entry)
    note = f" [truncated; see {fallback}]"
    detail = str(fitted.get("detail", ""))
    trimmed, _ = rl_bounds.cut_text(detail, 1024)
    fitted["detail"] = f"{trimmed}{note}"
    if rl_bounds.encoded_size(fitted) > max_bytes:
        fitted["rows"] = []
        title = str(fitted.get("title", ""))
        fitted["title"] = rl_bounds.cut_text(title, 512)[0]
    if rl_bounds.encoded_size(fitted) > max_bytes:
        fitted = {
            "kind": rl_bounds.cut_text(str(entry.get("kind", "")), 128)[0],
            "title": rl_bounds.cut_text(str(entry.get("title", "")), 256)[0],
            "rows": [],
            "detail": rl_bounds.cut_text(f"entry truncated; see {fallback}", 256)[0],
            "error": bool(entry.get("error", False)),
        }
    return fitted, True


def _partition_pages(
    entries: Sequence[dict[str, object]], page_size: int, budget: int
) -> list[list[dict[str, object]]]:
    """Partition *entries* into *budget*-bounded pages of at most *page_size*."""
    pages: list[list[dict[str, object]]] = []
    current: list[dict[str, object]] = []
    used = 2  # JSON array brackets "[]"
    for entry in entries:
        size = rl_bounds.encoded_size(entry)
        step = size + (2 if current else 0)
        if current and (len(current) >= page_size or used + step > budget):
            pages.append(current)
            current = [entry]
            used = 2 + size
        else:
            current.append(entry)
            used += step
    pages.append(current)
    return pages


def read_export_review(request: rl_request.Request) -> rl_envelope.Answer:
    """Read one export round's `review.json`, optionally filtered by kind and paged."""
    allowed = frozenset({"folder", "service", "round", "kind", "page", "page_size"})
    rl_lines.check_fields(request.action, request.body, allowed)
    project = rl_project.open_project(
        rl_request.read_folder(request.body.get("folder"))
    )
    service = rl_lines.read_choice(request.body, "service", tuple(rl_lines.SERVICES))
    round_name = rl_lines.read_round_name(request.body.get("round"))
    kind = _read_kind(request.body)
    page = _read_positive_int(request.body, "page", 1)
    page_size = _read_positive_int(
        request.body, "page_size", DEFAULT_PAGE_SIZE, maximum=MAX_PAGE_SIZE
    )
    relative = Path(rl_lines.EXPORT_DIR) / service / round_name
    round_dir = rl_lines.output_dir(project, relative)
    if round_dir != rl_project.resolved_path(project.folder) / relative:
        raise RequestError(
            f"{relative.as_posix()} is not a round folder: it is a link elsewhere"
        )
    entries, kind_counts = _load_entries(round_dir / "review.json")
    ordered = sorted(entries, key=_priority)
    filtered = (
        ordered if kind is None else [e for e in ordered if e.get("kind") == kind]
    )
    fallback = f"{relative.as_posix()}/review.json"
    budget = rl_bounds.EXPORT_REVIEW_BUDGET
    fitted_all: list[dict[str, object]] = []
    fitted_flags: list[bool] = []
    for item in filtered:
        fitted, was_cut = _fit_entry(item, fallback)
        fitted_all.append(fitted)
        fitted_flags.append(was_cut)
    pages = _partition_pages(fitted_all, page_size, budget)
    total = len(fitted_all)
    total_pages = len(pages)
    clamped = min(page, total_pages)
    page_items = pages[clamped - 1]
    start = sum(len(chunk) for chunk in pages[: clamped - 1])
    any_fitted = any(fitted_flags[start : start + len(page_items)])
    kept, cut = rl_bounds.cut_list(page_items, budget)
    return rl_envelope.Answer(
        exit=rl_envelope.EXIT_OK,
        report="",
        result={
            "service": service,
            "round": round_name,
            "kind": kind,
            "kind_counts": kind_counts,
            "entries": kept,
            "total": total,
            "page": clamped,
            "page_size": page_size,
            "total_pages": total_pages,
            "truncated": cut or any_fitted,
        },
    )


#: The handler of `read-export-review`.
ACTIONS: Mapping[str, rl_request.Handler] = MappingProxyType(
    {"read-export-review": read_export_review}
)
