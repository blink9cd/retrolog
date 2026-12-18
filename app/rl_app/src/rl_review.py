"""rl_review: the review pane's actions (load, autosave, apply).

The pane mounts the review tool's own page scripts on the `review.json` a
resolve run wrote, so `review-load` answers exactly the data block the
standalone page embeds (`review_read.page_data`), with its digest and any
answers already autosaved for that digest. `review-save` keeps the page's
answers in `review/answers-<medium>-<sha12>.json`, and `review-apply` writes the
page's picks to `review/picks-<medium>-<sha12>.json`, then runs
`retrolog_review --mode overrides`: with `--out` while there is no
`overrides.toml`, and with `--append-to` on it every time after. Its counts come
from the review tool's own picks reader, never from the line it prints.
"""

from __future__ import annotations

import hashlib
import re
from collections.abc import Mapping
from pathlib import Path
from types import MappingProxyType

import review_picks
import review_read
import rl_bounds
import rl_envelope
import rl_errors
import rl_json
import rl_lines
import rl_project
import rl_request
import rl_results
import rl_runs

RequestError = rl_errors.RequestError

#: The folder the pane's answers and picks are kept in, inside the project.
REVIEW_DIR = "review"

#: The largest `review.json` read, in bytes, as the results reader allows.
MAX_REVIEW_BYTES = rl_results.MAX_RESULT_BYTES

#: How many hex digits of the review's digest name its answers and picks files.
_SHA_PREFIX = 12

#: A review digest: SHA-256, lowercase hex, as the review tool writes it.
_SHA = re.compile(r"[0-9a-f]{64}")

#: The answers file's own schema version.
_ANSWERS_SCHEMA = 1

#: The review tool, by its folder's name.
_TOOL = "retrolog_review"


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
    path = rl_lines.output_dir(
        project, Path(rl_lines.RESOLVED_DIRS[medium]) / "review.json"
    )
    if not path.is_file():
        raise RequestError(f"there is no {medium} review yet: run resolve first")
    return path


def _read_review_bytes(path: Path) -> bytes:
    """The review's bytes, within the cap."""
    with path.open("rb") as stream:
        data = stream.read(MAX_REVIEW_BYTES + 1)
    if len(data) > MAX_REVIEW_BYTES:
        raise RequestError(f"review.json is over {MAX_REVIEW_BYTES} bytes")
    return data


def _kept_file(project: rl_project.Project, kind: str, medium: str, sha: str) -> Path:
    """`review/<kind>-<medium>-<sha12>.json`, inside the project folder."""
    name = f"{kind}-{medium}-{sha[:_SHA_PREFIX]}.json"
    return rl_lines.output_dir(project, Path(REVIEW_DIR) / name)


def _saved_answers(path: Path, sha: str) -> object:
    """The answers autosaved for review `sha`, or None when none were."""
    document = rl_results.read_json_object(path)
    if document is None or document.get("review_sha256") != sha:
        return None
    answers = document.get("answers")
    # A file edited past the save's bound is not loaded: it would push the
    # reply past the app's cap.
    if not isinstance(answers, dict):
        return None
    fits = rl_bounds.encoded_size(answers) <= rl_bounds.ANSWERS_BUDGET
    return answers if fits else None


def _too_large(
    project: rl_project.Project, data_block: Mapping[str, object], medium: str
) -> rl_envelope.Answer | None:
    """The refusal of a review too large for one reply, or None when it fits.

    The pane needs every entry, so the review is never cut: the review tool's
    standalone page holds any size. The refusal names that page, and whether it
    exists yet (a file, not a link), so the pane offers its runnable line
    (`command-line`'s `review-page`) and Show in Finder only for a page there.
    """
    if rl_bounds.encoded_size(data_block) <= rl_bounds.REVIEW_BUDGET:
        return None
    page = f"{rl_lines.RESOLVED_DIRS[medium]}/{rl_lines.REVIEW_PAGE}"
    path = rl_lines.output_dir(project, page)
    named = project.folder / page
    exists = path.is_file() and not named.is_symlink()
    return rl_envelope.refused(
        "this review is too large for the app's review pane; review it on the "
        f"review tool's own page, {page}, which works standalone: copy the "
        "pane's command line to write it",
        lambda _cut: {"medium": medium, "page": page, "page_exists": exists},
    )


def review_load(request: rl_request.Request) -> rl_envelope.Answer:
    """The medium's review as the page's data block, its digest, and its saved answers."""
    project, medium = _open(request, frozenset({"folder", "medium"}))
    data = _read_review_bytes(_review_path(project, medium))
    try:
        review = review_read.read_review(data)
    except review_read.ReviewError as error:
        raise RequestError(f"review.json: {error}") from None
    data_block = review_read.page_data(review)
    refusal = _too_large(project, data_block, medium)
    if refusal is not None:
        return refusal
    answers = _saved_answers(
        _kept_file(project, "answers", medium, review.sha256), review.sha256
    )
    return rl_envelope.Answer(
        exit=rl_envelope.EXIT_OK,
        report="",
        result={
            "review": data_block,
            "sha": review.sha256,
            "answers": answers,
        },
    )


def review_save(request: rl_request.Request) -> rl_envelope.Answer:
    """Autosave the page's answers for one review digest."""
    allowed = frozenset({"folder", "medium", "sha", "answers"})
    project, medium = _open(request, allowed)
    sha, answers = request.body.get("sha"), request.body.get("answers")
    if not isinstance(sha, str) or not _SHA.fullmatch(sha):
        raise RequestError("sha must be the review's SHA-256, as lowercase hex")
    if not isinstance(answers, Mapping):
        raise RequestError("answers must be an object of entry keys to answers")
    if rl_bounds.encoded_size(dict(answers)) > rl_bounds.ANSWERS_BUDGET:
        raise RequestError(
            f"answers are over {rl_bounds.ANSWERS_BUDGET} bytes as a reply carries "
            "them, so they could not be loaded again; nothing was saved"
        )
    document = {
        "schema": _ANSWERS_SCHEMA,
        "review_sha256": sha,
        "answers": dict(answers),
    }
    rl_json.write_json(_kept_file(project, "answers", medium, sha), document)
    return rl_envelope.Answer(exit=rl_envelope.EXIT_OK, report="", result={})


def _apply_counts(picks: bytes, review: bytes) -> dict[str, object]:
    """What the picks came to, by the review tool's own reader of them."""
    built = review_picks.build_overrides(picks, review_read.read_review(review))
    return {"written": built.written, "kept": built.kept, "undecided": built.undecided}


#: The counts of an apply the review tool refused.
_NO_COUNTS: Mapping[str, object] = MappingProxyType(
    {"written": None, "kept": None, "undecided": None}
)


def review_apply(request: rl_request.Request) -> rl_envelope.Answer:
    """Write the picks file, then the overrides: `--out` first, `--append-to` after."""
    project, medium = _open(request, frozenset({"folder", "medium", "picks"}))
    picks = request.body.get("picks")
    if not isinstance(picks, Mapping):
        raise RequestError("picks must be an object, as the page's picks file holds")
    review_path = _review_path(project, medium)
    review = _read_review_bytes(review_path)
    sha = hashlib.sha256(review).hexdigest()
    picks_path = _kept_file(project, "picks", medium, sha)
    picks_bytes = rl_json.write_json(picks_path, dict(picks))
    overrides = rl_lines.output_dir(project, "overrides.toml")
    target = "--append-to" if overrides.exists() else "--out"
    argv = ["--mode", "overrides", "--review", str(review_path)]
    argv += ["--picks", str(picks_path), target, str(overrides)]
    run = rl_runs.run_tool(_TOOL, argv)
    counts = _apply_counts(picks_bytes, review) if run.exit == 0 else _NO_COUNTS
    return rl_runs.run_answer(
        run,
        rl_runs.outcome_of(_TOOL, run.exit),
        {
            **counts,
            "inputs": rl_project.project_reply(project)["inputs"],
        },
    )


#: The handler of each review action.
ACTIONS: Mapping[str, rl_request.Handler] = MappingProxyType(
    {
        "review-load": review_load,
        "review-save": review_save,
        "review-apply": review_apply,
    }
)
