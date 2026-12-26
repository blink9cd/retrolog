"""rl_export_run: the `run-export` action, in its three modes, and the records it writes.

A dry run, a numbered round, or Letterboxd's one-film test run, each through
`rl_runs.run_tool`, so the reply's report and exit are the tool's own. A round
writes its record `round.json` in its folder and a dry run `dry-run.json` beside
the rounds, each holding the exit and the fingerprint of what the run read, which
the handover's gates check. Only a round records the `export-<service>` stage.

The tool runs and the inputs' fingerprint are `rl_runs`', reached through the
module so a test's replacement of either is the one used here.
"""

from __future__ import annotations

from collections.abc import Mapping
from pathlib import Path
from types import MappingProxyType

import rl_bounds
import rl_envelope
import rl_export_review
import rl_json
import rl_lines
import rl_project
import rl_request
import rl_results
import rl_rounds
import rl_runs
import rl_stages


def _write_record(
    project: rl_project.Project, path: Path, record: Mapping[str, object]
) -> None:
    """Write a JSON record inside the project folder (`rl_json.write_json`)."""
    rl_json.write_json(rl_project.inside_project(project, path), record)


def _fingerprint_or_none(project: rl_project.Project, service: str) -> str | None:
    """The fingerprint of what the export reads, or None when an input cannot be read."""
    try:
        return rl_runs.fingerprint(rl_runs.export_inputs(project, service))
    except OSError:
        return None


#: Fields, and any warnings, of one export mode's run.
_ModeFields = tuple[dict[str, object], tuple[str, ...]]

#: The warning a written round gives when its inputs could not all be hashed.
_NO_FINGERPRINT = (
    "the round was written, but its inputs could not all be read to fingerprint "
    "it, so its record has none and its handover gates cannot pass: run it again"
)


def _round_fields(
    project: rl_project.Project, service: str, out: Path, exit_code: int
) -> _ModeFields:
    """A round's fields; when it wrote, its record `round.json` in its folder.

    The round is written by then, so an input that cannot be hashed (moved or
    made unreadable during the run) is recorded as no fingerprint, with a
    warning, rather than refusing a run that did happen.
    """
    if exit_code not in rl_runs.WROTE:
        return {}, ()
    fields = rl_results.export_fields(out, service)
    stamp = _fingerprint_or_none(project, service)
    record = {
        "exit": exit_code,
        "fingerprint": stamp,
        "files": fields["files"],
        "kinds": fields["kinds"],
        "held": fields["held"],
    }
    record_path = out / "round.json"
    _write_record(project, record_path, record)
    warnings = (_NO_FINGERPRINT,) if stamp is None else ()
    # The record keeps every file; the reply's list and review preview share FIELD_BUDGET.
    files, bound = rl_results.bounded(
        record["files"],
        _relative(project, record_path),
        budget=rl_bounds.EXPORT_FILES_BUDGET,
    )
    review_entries, review_truncated = rl_export_review.preview_entries(out)
    return {
        **record,
        "files": files,
        **bound,
        "round": out.name,
        "review_entries": review_entries,
        "review_truncated": review_truncated,
    }, warnings


def _dry_run_fields(
    project: rl_project.Project, service: str, out: Path, exit_code: int
) -> _ModeFields:
    """A dry run's fields, recorded in `dry-run.json` whatever its exit.

    A dry run writes no review, so it has no kinds and no held count to read;
    its exit code and fingerprint are what the handover's dry-run gate checks.
    """
    record: dict[str, object] = {
        "exit": exit_code,
        "fingerprint": _fingerprint_or_none(project, service),
        "files": [],
        "kinds": None,
        "held": None,
    }
    _write_record(project, out.parent / "dry-run.json", record)
    return {
        **record,
        "truncated": False,
        "whole": None,
        "review_entries": [],
        "review_truncated": False,
    }, ()


def _test_film_fields(
    project: rl_project.Project, service: str, out: Path, exit_code: int
) -> _ModeFields:
    """A test film's file, in its own folder; no review, so no kinds and no record."""
    if exit_code not in rl_runs.WROTE:
        return {}, ()
    files, bound = rl_results.bounded(
        rl_results.import_files(out, service), _relative(project, out)
    )
    fields = {
        "kinds": None,
        "held": None,
        "files": files,
        "fingerprint": None,
        "review_entries": [],
        "review_truncated": False,
    }
    return {**fields, **bound}, ()


def _relative(project: rl_project.Project, path: Path) -> str:
    """`path` as a reply names it: from the project folder, with `/` separators."""
    return path.relative_to(project.folder).as_posix()


#: Each export mode's fields, read after the run.
_EXPORT_FIELDS = MappingProxyType(
    {"round": _round_fields, "dry-run": _dry_run_fields, "test-film": _test_film_fields}
)


def run_export(request: rl_request.Request) -> rl_envelope.Answer:
    """`retrolog_export` for one service: a dry run, a numbered round, or a test film."""
    project = rl_runs.open_for_run(request, frozenset({"folder", "service", "mode"}))
    service = rl_lines.read_choice(request.body, "service", tuple(rl_lines.SERVICES))
    mode = rl_lines.read_choice(request.body, "mode", tuple(rl_lines.EXPORT_MODES))
    toml_error = rl_runs.toml_refusal(project, "export")
    if toml_error is not None:
        return toml_error
    line = rl_lines.export_line(project, request.body)
    out = rl_lines.export_out(project, service, mode)
    inputs = rl_project.input_digest(project, "export.toml")
    run = rl_runs.run_tool(line.tool, list(line.argv))
    outcome = rl_runs.outcome_of(line.tool, run.exit)
    fields, warnings = _EXPORT_FIELDS[mode](project, service, out, run.exit)
    # Only a round is the stage: a dry run and a test film write no import files
    # to hand over, so neither may mark the stage done or clear its staleness.
    if mode == "round":
        project = rl_stages.record_stage(project, f"export-{service}", outcome, inputs)
    reply = {**fields, **rl_rounds.project_reply(project)}
    return rl_runs.run_answer(run, outcome, reply, warnings)


#: The handler of the export run action.
ACTIONS: Mapping[str, rl_request.Handler] = MappingProxyType({"run-export": run_export})
