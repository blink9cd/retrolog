"""rl_review: the review pane's actions (load, autosave, apply), with pagination.

The pane mounts the review tool's own page scripts on the `review.json` a
resolve run wrote, so `review-load` answers the data block the standalone page
embeds (`review_read.page_data`) sliced to the requested page, its digest, its
pagination metadata, and any answers already autosaved for that digest.
`review-save` keeps the page's answers in `review/answers-<medium>-<sha12>.json`
(merging across pages when `merge` is true), and `review-apply` writes the
picks to `review/picks-<medium>-<sha12>.json` (either passed directly or built
across all pages from the saved answers when `from_saved` is true), then runs
`retrolog_review --mode overrides`: with `--out` while there is no
`overrides.toml`, and with `--append-to` on it every time after. Its counts come
from the review tool's own picks reader, never from the line it prints.
"""

from __future__ import annotations

import hashlib
import re
from collections.abc import Mapping, Sequence
from pathlib import Path
from types import MappingProxyType
from typing import cast

import review_picks
import review_read
import rl_bounds
import rl_envelope
import rl_errors
import rl_files
import rl_json
import rl_lines
import rl_lock
import rl_project
import rl_request
import rl_results
import rl_runs

RequestError = rl_errors.RequestError

#: The folder the pane's answers and picks are kept in, inside the project.
REVIEW_DIR = "review"

#: The largest `review.json` read, in bytes, as the results reader allows.
MAX_REVIEW_BYTES = rl_results.MAX_RESULT_BYTES

#: Default and allowed bounds for in-app review pagination.
DEFAULT_PAGE_SIZE = 50
MIN_PAGE_SIZE = 1
MAX_PAGE_SIZE = 100

#: How many hex digits of the review's digest name its answers and picks files.
_SHA_PREFIX = 12

#: A review digest: SHA-256, lowercase hex, as the review tool writes it.
_SHA = re.compile(r"[0-9a-f]{64}")

#: The answers and picks files' own schema versions.
_ANSWERS_SCHEMA = 1
_PICKS_SCHEMA = 1

#: The review tool, by its folder's name.
_TOOL = "retrolog_review"

#: Seconds to wait for another review save to finish before refusing.
_LOCK_TIMEOUT = 10.0

#: Kinds whose resolve result stands unless the operator changes it (`review.js`).
_KEEP_KINDS = frozenset({"most-voted", "variant", "re-searched", "no-isbn"})

#: Separator joining medium, title, and first row in an entry's answer key.
_KEY_SEPARATOR = "\u0000"


def _open(
    request: rl_request.Request, allowed: frozenset[str]
) -> tuple[rl_project.Project, str]:
    """The request's project and medium, once its fields are ones the action reads."""
    rl_lines.check_fields(request.action, request.body, allowed)
    folder = rl_request.read_folder(request.body.get("folder"))
    medium = rl_lines.read_choice(request.body, "medium", rl_lines.MEDIA)
    return rl_project.open_project(folder), medium


def _review_path(project: rl_project.Project, medium: str) -> Path:
    """The `review.json` the medium's resolve run wrote; RequestError before one did."""
    resolved_rel = rl_lines.RESOLVED_DIRS[medium]
    resolved_dir = rl_project.resolved_path(project.folder) / resolved_rel
    if rl_project.resolved_path(project.folder / resolved_rel) != resolved_dir:
        raise RequestError(f"{resolved_rel} is not a folder: it is a link elsewhere")
    path = resolved_dir / "review.json"
    if path.is_symlink():
        raise RequestError(
            f"{resolved_rel}/review.json is a symbolic link and was refused"
        )
    if not path.is_file():
        raise RequestError(f"there is no {medium} review yet: run resolve first")
    return path


def _read_review_bytes(path: Path) -> bytes:
    """The review's bytes, within the cap."""
    try:
        data = rl_files.read_regular_bounded(path, MAX_REVIEW_BYTES + 1)
    except rl_files.NotRegularFileError:
        raise RequestError("review.json is not a regular file") from None
    if len(data) > MAX_REVIEW_BYTES:
        raise RequestError(f"review.json is over {MAX_REVIEW_BYTES} bytes")
    return data


def _kept_file(project: rl_project.Project, kind: str, medium: str, sha: str) -> Path:
    """`review/<kind>-<medium>-<sha12>.json`, inside the project folder."""
    review_dir = rl_project.resolved_path(project.folder) / REVIEW_DIR
    if rl_project.resolved_path(project.folder / REVIEW_DIR) != review_dir:
        raise RequestError(f"{REVIEW_DIR} is not a folder: it is a link elsewhere")
    name = f"{kind}-{medium}-{sha[:_SHA_PREFIX]}.json"
    leaf = review_dir / name
    if leaf.is_symlink():
        raise RequestError(f"{REVIEW_DIR}/{name} is a symbolic link and was refused")
    return leaf


def _entry_key(entry: Mapping[str, object]) -> str:
    """An entry's storage key: medium, title, and first row, matching `review.js`."""
    rows = cast(Sequence[str], entry["rows"])
    return _KEY_SEPARATOR.join([str(entry["medium"]), str(entry["title"]), rows[0]])


def _load_saved_answers_strict(path: Path, sha: str) -> dict[str, object]:
    """Read existing saved answers for `sha`, returning `{}` only when absent.

    Refuses corrupt, non-regular, unreadable, oversized, or wrong-schema files
    so a paginated `review-save` merge never silently wipes other pages' work.
    """
    if not path.exists() and not path.is_symlink():
        return {}
    try:
        data = rl_files.read_regular_bounded(path, rl_results.MAX_RESULT_BYTES + 1)
    except FileNotFoundError:  # pragma: no cover - TOCTOU removal after exists() check
        return {}
    except rl_files.NotRegularFileError:
        raise RequestError("saved answers file is not a regular file") from None
    except OSError:
        raise RequestError("could not read saved answers file") from None
    if len(data) > rl_results.MAX_RESULT_BYTES:
        raise RequestError("saved answers file is too large to merge")
    try:
        document = rl_json.loads_object(data.decode("utf-8"), path.name)
    except (UnicodeDecodeError, RequestError):
        raise RequestError("saved answers file is unreadable or malformed") from None
    schema = document.get("schema")
    raw_answers = document.get("answers")
    if (
        type(schema) is not int
        or schema != _ANSWERS_SCHEMA
        or document.get("review_sha256") != sha
        or not isinstance(raw_answers, dict)
    ):
        raise RequestError("saved answers file does not match this review")
    return dict(raw_answers)


def _raw_saved_answers(path: Path, sha: str) -> dict[str, object] | None:
    """The raw answers mapping saved for review `sha`, or None when absent/invalid."""
    document = rl_results.read_json_object(path)
    if (
        document is None
        or type(document.get("schema")) is not int
        or document.get("schema") != _ANSWERS_SCHEMA
        or document.get("review_sha256") != sha
    ):
        return None
    answers = document.get("answers")
    return dict(answers) if isinstance(answers, dict) else None


def _saved_answers(
    path: Path, sha: str, page_keys: frozenset[str] | None
) -> dict[str, object] | None:
    """The answers autosaved for `sha`, scoped to `page_keys` when paginated."""
    answers = _raw_saved_answers(path, sha)
    if answers is None:
        return None
    if page_keys is not None:
        answers = {k: v for k, v in answers.items() if k in page_keys}
    # A file edited past the save's bound is not loaded: it would push the
    # reply past the app's cap.
    fits = rl_bounds.encoded_size(answers) <= rl_bounds.ANSWERS_BUDGET
    return answers if fits else None


def _read_positive_int(
    body: Mapping[str, object], key: str, default: int, *, maximum: int | None = None
) -> int:
    """Read an optional positive integer from *body*."""
    if key not in body:
        return default
    value = body[key]
    if isinstance(value, bool) or not isinstance(value, int) or value < 1:
        raise RequestError(f"{key} must be a positive integer")
    if maximum is not None and value > maximum:
        raise RequestError(f"{key} must be at most {maximum}")
    return value


def _too_large(
    project: rl_project.Project, data_block: Mapping[str, object], medium: str
) -> rl_envelope.Answer | None:
    """The refusal when even one page cannot fit `REVIEW_BUDGET`, or None."""
    if rl_bounds.encoded_size(data_block) <= rl_bounds.REVIEW_BUDGET:
        return None
    page = f"{rl_lines.RESOLVED_DIRS[medium]}/{rl_lines.REVIEW_PAGE}"
    path = rl_lines.output_dir(project, page)
    named = project.folder / page
    exists = path.is_file() and not named.is_symlink()
    return rl_envelope.refused(
        "this review entry is too large for the app's review pane; generate the "
        f"standalone review page, {page}, from this pane and open or reveal it",
        lambda _cut: {"medium": medium, "page": page, "page_exists": exists},
    )


def _partition_pages(
    data_block: Mapping[str, object],
    all_entries: Sequence[Mapping[str, object]],
    page_size: int,
) -> list[tuple[int, list[Mapping[str, object]]]]:
    """Partition *all_entries* into budget-bounded pages of at most *page_size*."""
    if not all_entries:
        return [(0, [])]
    base_size = rl_bounds.encoded_size({**data_block, "entries": []})
    pages: list[tuple[int, list[Mapping[str, object]]]] = []
    current: list[Mapping[str, object]] = []
    offset = 0
    used = base_size
    for idx, entry in enumerate(all_entries):
        step = rl_bounds.encoded_size(entry) + 2
        if current and (
            len(current) >= page_size or used + step > rl_bounds.REVIEW_BUDGET
        ):
            pages.append((offset, current))
            current = [entry]
            offset = idx
            used = base_size + step
        else:
            current.append(entry)
            used += step
    pages.append((offset, current))
    return pages


def _paginate_block(
    data_block: Mapping[str, object], page: int, page_size: int
) -> tuple[dict[str, object], dict[str, int]]:
    """Slice *data_block*'s entries to *page*/*page_size*, fitting `REVIEW_BUDGET`."""
    all_entries = list(cast(Sequence[Mapping[str, object]], data_block["entries"]))
    pages = _partition_pages(data_block, all_entries, page_size)
    total_pages = len(pages)
    clamped = min(page, total_pages)
    offset, page_entries = pages[clamped - 1]
    paged = {**data_block, "entries": page_entries}
    pagination = {
        "page": clamped,
        "page_size": page_size,
        "total_entries": len(all_entries),
        "total_pages": total_pages,
        "start": offset + 1 if page_entries else 0,
        "end": offset + len(page_entries),
    }
    return paged, pagination


def review_load(request: rl_request.Request) -> rl_envelope.Answer:
    """The medium's review page data, its digest, pagination, and saved answers."""
    allowed = frozenset({"folder", "medium", "page", "page_size"})
    project, medium = _open(request, allowed)
    page = _read_positive_int(request.body, "page", 1)
    page_size = _read_positive_int(
        request.body, "page_size", DEFAULT_PAGE_SIZE, maximum=MAX_PAGE_SIZE
    )
    data = _read_review_bytes(_review_path(project, medium))
    try:
        review = review_read.read_review(data)
    except review_read.ReviewError as error:
        raise RequestError(f"review.json: {error}") from None
    data_block = review_read.page_data(review)
    paged, pagination = _paginate_block(data_block, page, page_size)
    refusal = _too_large(project, paged, medium)
    if refusal is not None:
        return refusal
    page_keys = (
        frozenset(
            _entry_key(entry)
            for entry in cast(Sequence[Mapping[str, object]], paged["entries"])
        )
        if pagination["total_pages"] > 1
        else None
    )
    answers = _saved_answers(
        _kept_file(project, "answers", medium, review.sha256),
        review.sha256,
        page_keys,
    )
    return rl_envelope.Answer(
        exit=rl_envelope.EXIT_OK,
        report="",
        result={
            "review": paged,
            "sha": review.sha256,
            "answers": answers,
            "pagination": pagination,
        },
    )


def _validate_answers(medium: str, answers: Mapping[str, object]) -> None:
    """Validate every answer in `answers` for `medium`; RequestError on bad shape."""
    for index, (_key, value) in enumerate(answers.items()):
        if value is None:
            continue
        try:
            review_picks.validate_answer(f"answers[{index}]", medium, value)
        except review_picks.PicksError as exc:
            raise RequestError(str(exc)) from None


def review_save(request: rl_request.Request) -> rl_envelope.Answer:
    """Autosave the page's answers for one review digest (optionally merging)."""
    allowed = frozenset({"folder", "medium", "sha", "answers", "merge"})
    project, medium = _open(request, allowed)
    sha, answers = request.body.get("sha"), request.body.get("answers")
    merge = request.body.get("merge", False)
    if not isinstance(sha, str) or not _SHA.fullmatch(sha):
        raise RequestError("sha must be the review's SHA-256, as lowercase hex")
    if not isinstance(answers, Mapping):
        raise RequestError("answers must be an object of entry keys to answers")
    if not isinstance(merge, bool):
        raise RequestError("merge must be a boolean")
    _validate_answers(medium, answers)
    if not merge and rl_bounds.encoded_size(answers) > rl_bounds.ANSWERS_BUDGET:
        raise RequestError(
            f"answers are over {rl_bounds.ANSWERS_BUDGET} bytes as a reply carries "
            "them, so they could not be loaded again; nothing was saved"
        )
    target = _kept_file(project, "answers", medium, sha)
    target.parent.mkdir(parents=True, exist_ok=True)
    lock_path = (
        rl_project.resolved_path(project.folder)
        / REVIEW_DIR
        / f".answers-{medium}-{sha[:_SHA_PREFIX]}.lock"
    )
    with rl_lock.held(
        lock_path,
        _LOCK_TIMEOUT,
        "another review save is in progress in this project; try again",
    ):
        target = _kept_file(project, "answers", medium, sha)
        merged: dict[str, object]
        if merge:
            existing = _load_saved_answers_strict(target, sha)
            merged = {**existing, **answers}
            _validate_answers(medium, merged)
        else:
            merged = dict(answers)
        if rl_bounds.encoded_size(merged) > rl_bounds.ANSWERS_BUDGET:
            raise RequestError(
                f"answers are over {rl_bounds.ANSWERS_BUDGET} bytes as a reply carries "
                "them, so they could not be loaded again; nothing was saved"
            )
        document = {
            "schema": _ANSWERS_SCHEMA,
            "review_sha256": sha,
            "answers": merged,
        }
        rl_json.write_json(target, document)
    return rl_envelope.Answer(exit=rl_envelope.EXIT_OK, report="", result={})


def _picks_from_saved(
    medium: str, review_bytes: bytes, saved: Mapping[str, object]
) -> dict[str, object]:
    """Build `picks.json` across every entry in *review_bytes* using *saved* answers."""
    _validate_answers(medium, saved)
    try:
        review = review_read.read_review(review_bytes)
    except review_read.ReviewError as exc:
        raise RequestError(str(exc)) from None
    data_block = review_read.page_data(review)
    entries = cast(Sequence[Mapping[str, object]], data_block["entries"])
    picks: list[dict[str, object]] = []
    for entry in entries:
        key = _entry_key(entry)
        answer: object
        if key in saved:
            answer = saved[key]
            if answer is None:
                continue
        elif entry.get("kind") in _KEEP_KINDS:
            answer = "keep"
        else:
            continue
        picks.append(
            {
                "medium": entry["medium"],
                "title": entry["title"],
                "rows": list(cast(Sequence[str], entry["rows"])),
                "answer": answer,
            }
        )
    return {
        "schema": _PICKS_SCHEMA,
        "review_sha256": review.sha256,
        "picks": picks,
    }


#: Warning returned when overrides were written but post-run counts could not be parsed.
_NO_COUNTS_WARNING = (
    "overrides were written, but the summary counts could not be read back"
)


def _apply_counts(
    picks: bytes, review: bytes
) -> tuple[Mapping[str, object], tuple[str, ...]]:
    """What the picks came to, by the review tool's own reader of them."""
    try:
        built = review_picks.build_overrides(picks, review_read.read_review(review))
    except (review_read.ReviewError, review_picks.PicksError):
        return _NO_COUNTS, (_NO_COUNTS_WARNING,)
    return {
        "written": built.written,
        "kept": built.kept,
        "undecided": built.undecided,
    }, ()


#: The counts of an apply the review tool refused.
_NO_COUNTS: Mapping[str, object] = MappingProxyType(
    {"written": None, "kept": None, "undecided": None}
)


def review_apply(request: rl_request.Request) -> rl_envelope.Answer:
    """Write the picks file, then the overrides: `--out` first, `--append-to` after."""
    allowed = frozenset({"folder", "medium", "picks", "from_saved"})
    project, medium = _open(request, allowed)
    from_saved = request.body.get("from_saved", False)
    if not isinstance(from_saved, bool):
        raise RequestError("from_saved must be a boolean")
    picks_input = request.body.get("picks")
    if not from_saved and not isinstance(picks_input, Mapping):
        raise RequestError("picks must be an object, as the page's picks file holds")
    review_path = _review_path(project, medium)
    overrides = rl_project.resolved_path(project.folder) / "overrides.toml"
    if overrides.is_symlink():
        raise RequestError("overrides.toml is a symbolic link and was refused")
    toml_error = rl_runs.toml_refusal(project, "overrides")
    if toml_error is not None:
        return toml_error
    review = _read_review_bytes(review_path)
    sha = hashlib.sha256(review).hexdigest()
    if from_saved:
        saved = _load_saved_answers_strict(
            _kept_file(project, "answers", medium, sha), sha
        )
        picks_doc = _picks_from_saved(medium, review, saved)
    else:
        picks_doc = dict(cast(Mapping[str, object], picks_input))
    picks_path = _kept_file(project, "picks", medium, sha)
    picks_bytes = rl_json.write_json(picks_path, picks_doc)
    target = "--append-to" if overrides.exists() else "--out"
    argv = ["--mode", "overrides", "--review", str(review_path)]
    argv += ["--picks", str(picks_path), target, str(overrides)]
    run = rl_runs.run_tool(_TOOL, argv)
    counts, warnings = (
        _apply_counts(picks_bytes, review) if run.exit == 0 else (_NO_COUNTS, ())
    )
    return rl_runs.run_answer(
        run,
        rl_runs.outcome_of(_TOOL, run.exit),
        {
            **counts,
            "inputs": rl_project.project_reply(project)["inputs"],
        },
        warnings=warnings,
    )


#: The handler of each review action.
ACTIONS: Mapping[str, rl_request.Handler] = MappingProxyType(
    {
        "review-load": review_load,
        "review-save": review_save,
        "review-apply": review_apply,
    }
)
