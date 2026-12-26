"""rl_tools_run: in-app `run-restore`, `run-probe`, and `run-review-page` actions.

These three actions remove the remaining terminal-only paths in the Retrolog app:
- `run-restore` runs `retrolog_restore` with optional `--current` override and
  returns bounded `restore.md` plus restored row count.
- `run-probe` runs `retrolog_probe` into a non-colliding report file beside the
  Letterboxd rounds; network runs require `confirmed: true` so Letterboxd's
  terms warning is enforced at the backend boundary as well as in the UI.
- `run-review-page` runs `retrolog_review --mode page` for a review entry too
  large for the embedded pane, verifying the resulting `review.html` is a
  regular file inside the project folder.
"""

from __future__ import annotations

from collections.abc import Mapping
from pathlib import Path
from types import MappingProxyType

import probe_ids
import rl_bounds
import rl_envelope
import rl_errors
import rl_files
import rl_lines
import rl_project
import rl_request
import rl_results
import rl_runs

RequestError = rl_errors.RequestError


def _read_bounded_markdown(path: Path, rel_path: str) -> tuple[str, bool, str | None]:
    """Read UTF-8 Markdown from a regular file at *path*, bounded to `FIELD_BUDGET`."""
    try:
        raw = rl_files.read_regular_bounded(path, rl_results.MAX_RESULT_BYTES + 1)
    except OSError:
        return "", False, None
    if len(raw) > rl_results.MAX_RESULT_BYTES:
        return "", True, rel_path
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        return "", False, None
    cut_text, cut = rl_bounds.cut_text(text, rl_bounds.FIELD_BUDGET)
    return cut_text, cut, rel_path if cut else None


def _csv_row_count(path: Path) -> int | None:
    """Count data rows in a regular CSV file, or None when absent/unreadable."""
    try:
        raw = rl_files.read_regular_bounded(path, rl_results.MAX_RESULT_BYTES + 1)
    except OSError:
        return None
    if len(raw) > rl_results.MAX_RESULT_BYTES:
        return None
    return rl_results.csv_rows(raw)


def _read_control_id(body: Mapping[str, object]) -> str | None:
    """Read an optional TMDb control ID from *body*."""
    if "control_id" not in body or body["control_id"] is None:
        return None
    value = body["control_id"]
    if not isinstance(value, str) or not probe_ids.is_tmdb_id(value):
        raise RequestError("control_id must be a TMDb id (1-10 digits, no leading 0)")
    return value


def run_restore(request: rl_request.Request) -> rl_envelope.Answer:
    """Run `retrolog_restore` into `export/letterboxd/restore` and return `restore.md`."""
    allowed = frozenset({"folder", "backup", "current"})
    project = rl_runs.open_for_run(request, allowed)
    line = rl_lines.restore_line(project, request.body)
    run = rl_runs.run_tool(line.tool, list(line.argv))
    outcome = rl_runs.outcome_of(line.tool, run.exit)
    out_rel = f"{rl_lines.EXPORT_DIR}/letterboxd/{rl_lines.RESTORE_DIR}"
    out_dir = rl_lines.output_dir(project, out_rel)
    if run.exit == 0:
        restore_md, truncated, whole = _read_bounded_markdown(
            out_dir / "restore.md", f"{out_rel}/restore.md"
        )
        rows = _csv_row_count(out_dir / "letterboxd-restore.csv")
    else:
        restore_md, truncated, whole, rows = "", False, None, None
    return rl_runs.run_answer(
        run,
        outcome,
        {
            "restore_md": restore_md,
            "truncated": truncated,
            "whole": whole,
            "rows": rows,
            "out_dir": out_rel,
            "csv_path": f"{out_rel}/letterboxd-restore.csv"
            if rows is not None
            else None,
        },
    )


def run_probe(request: rl_request.Request) -> rl_envelope.Answer:
    """Run `retrolog_probe` on one Letterboxd round into a non-colliding report file."""
    allowed = frozenset(
        {"folder", "round", "refresh", "cache_only", "control_id", "confirmed"}
    )
    project = rl_runs.open_for_run(request, allowed)
    round_name = rl_lines.read_round_name(request.body.get("round"))
    refresh = rl_lines.read_optional_bool(request.body, "refresh")
    cache_only = rl_lines.read_optional_bool(request.body, "cache_only")
    confirmed = rl_lines.read_optional_bool(request.body, "confirmed")
    control_id = _read_control_id(request.body)
    if refresh and cache_only:
        raise RequestError("refresh and cache_only cannot both be true")
    if not cache_only and not confirmed:
        return rl_envelope.refused(
            "probe contacts Letterboxd over the network; confirm before running"
        )
    letterboxd_dir = rl_lines.output_dir(
        project, Path(rl_lines.EXPORT_DIR) / "letterboxd"
    )
    out_name = rl_lines.next_probe_report(letterboxd_dir, round_name)
    fields: dict[str, object] = {
        "round": round_name,
        "out_name": out_name,
        "refresh": refresh,
        "cache_only": cache_only,
    }
    if control_id is not None:
        fields["control_id"] = control_id
    line = rl_lines.probe_line(project, fields)
    run = rl_runs.run_tool(line.tool, list(line.argv))
    outcome = rl_runs.outcome_of(line.tool, run.exit)
    rel_report = f"{rl_lines.EXPORT_DIR}/letterboxd/{out_name}"
    if run.exit in rl_runs.WROTE:
        report_md, truncated, whole = _read_bounded_markdown(
            letterboxd_dir / out_name, rel_report
        )
    else:
        report_md, truncated, whole = "", False, None
    return rl_runs.run_answer(
        run,
        outcome,
        {
            "report_md": report_md,
            "truncated": truncated,
            "whole": whole,
            "report_path": rel_report if run.exit in rl_runs.WROTE else None,
        },
    )


def _validate_review_input(
    project: rl_project.Project, medium: str
) -> tuple[Path, str] | rl_envelope.Answer:
    """Confirm `resolved-<medium>s/review.json` is a regular non-symlink file."""
    resolved_rel = rl_lines.RESOLVED_DIRS[medium]
    resolved_dir = rl_lines.output_dir(project, resolved_rel)
    if resolved_dir != rl_project.resolved_path(project.folder) / resolved_rel:
        return rl_envelope.refused(
            f"{resolved_rel} is not a review folder: it is a link elsewhere"
        )
    review_path = resolved_dir / "review.json"
    if review_path.is_symlink():
        return rl_envelope.refused(f"{resolved_rel}/review.json is not a regular file")
    try:
        with rl_files.open_regular_read(review_path):
            pass
    except (FileNotFoundError, rl_files.NotRegularFileError, OSError):
        return rl_envelope.refused(f"{resolved_rel}/review.json is not a regular file")
    return review_path, resolved_rel


def run_review_page(request: rl_request.Request) -> rl_envelope.Answer:
    """Run `retrolog_review --mode page` to write standalone `review.html` in-app."""
    allowed = frozenset({"folder", "medium"})
    project = rl_runs.open_for_run(request, allowed)
    medium = rl_lines.read_choice(request.body, "medium", rl_lines.MEDIA)
    checked = _validate_review_input(project, medium)
    if isinstance(checked, rl_envelope.Answer):
        return checked
    review_path, resolved_rel = checked
    line = rl_lines.review_page_line(project, {"medium": medium})
    run = rl_runs.run_tool(line.tool, list(line.argv))
    outcome = rl_runs.outcome_of(line.tool, run.exit)
    if review_path.is_symlink():
        return rl_envelope.refused(
            f"{resolved_rel}/review.json is a symbolic link and was refused"
        )
    page_rel = f"{resolved_rel}/{rl_lines.REVIEW_PAGE}"
    page_path = project.folder / page_rel
    if page_path.is_symlink():
        return rl_envelope.refused(f"{page_rel} is a symbolic link and was refused")
    exists = page_path.is_file()
    return rl_runs.run_answer(
        run,
        outcome,
        {"medium": medium, "page": page_rel, "page_exists": exists},
    )


#: The handlers exposed by this module.
ACTIONS: Mapping[str, rl_request.Handler] = MappingProxyType(
    {
        "run-restore": run_restore,
        "run-probe": run_probe,
        "run-review-page": run_review_page,
    }
)
