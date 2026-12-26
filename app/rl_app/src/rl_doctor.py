"""rl_doctor: preflight and doctor checks for Retrolog.

Wired to `page_app_kit`'s `doctor_action` (`App > Preflight / Doctor…`). Checks
the Python interpreter and required libraries (`docx`, `lxml`), the TMDb token
file's presence, symlink status, and owner-only permissions (via `stat`/`lstat`
alone, aligned with `page_app_kit`'s `SecretStore`), the availability of every
sibling retrolog tool, and, when a project folder is open, the project folder,
its stage room, its lists folder, its `handovers.json` log, its export account
paths, and its TOML config files. Each actionable row includes an `action`
object the Doctor panel renders as a button.
"""

from __future__ import annotations

from collections.abc import Mapping
from pathlib import Path
from types import MappingProxyType
from typing import Final

import rl_bounds
import rl_envelope
import rl_errors
import rl_handover_log
import rl_interpreter
import rl_lines
import rl_project
import rl_request
import rl_stages
import rl_token
import rl_toml
import rl_tools

#: Sibling tools required for the full Retrolog pipeline.
_REQUIRED_TOOLS: Final[tuple[str, ...]] = (
    "retrolog_survey",
    "retrolog_parse",
    "retrolog_resolve",
    "retrolog_review",
    "retrolog_export",
)


def _check(
    check_id: str,
    label: str,
    status: str,
    detail: str,
    action: Mapping[str, str] | None = None,
) -> dict[str, object]:
    """Build one doctor check record with bounded detail text and optional action."""
    bounded, _ = rl_bounds.cut_text(detail, rl_bounds.REASON_BUDGET)
    item: dict[str, object] = {
        "id": check_id,
        "label": label,
        "status": status,
        "detail": bounded,
    }
    if action is not None:
        item["action"] = dict(action)
    return item


def _check_python() -> dict[str, object]:
    """Check Python version and required `docx` and `lxml` imports."""
    probe = rl_interpreter.probe()
    missing = [name for name, ok in probe.modules.items() if not ok]
    if missing:
        return _check(
            "python",
            "Python and libraries",
            "fail",
            f"Python {probe.python}: cannot import {', '.join(missing)}",
        )
    return _check(
        "python",
        "Python and libraries",
        "ok",
        f"Python {probe.python} with docx and lxml",
    )


def _check_token() -> dict[str, object]:
    """Check TMDb token file status by `lstat`/`stat` alone (aligned with SecretStore)."""
    path = rl_token.default_token_path()
    if rl_token.token_is_symlink(path):
        return _check(
            "token",
            "TMDb token",
            "fail",
            "Token file is a symbolic link; remove or replace it safely in Settings.",
            {"id": "open-secret-sheet", "label": "Fix TMDb token…"},
        )
    status = rl_token.token_status(path)
    if status.present and status.mode_ok:
        return _check(
            "token",
            "TMDb token",
            "ok",
            "Configured with owner-only permissions (0600 or 0400).",
        )
    if status.present:
        return _check(
            "token",
            "TMDb token",
            "fail",
            f"Token file permissions rejected: {status.reason}. "
            "Use Fix TMDb token to tighten permissions to mode 0600.",
            {"id": "open-secret-sheet", "label": "Fix TMDb token…"},
        )
    if status.reason is not None:
        return _check(
            "token",
            "TMDb token",
            "fail",
            status.reason,
            {"id": "open-settings", "label": "Open Settings…", "target": "token"},
        )
    return _check(
        "token",
        "TMDb token",
        "warn",
        "Not configured (needed for Resolve films; books run without it).",
        {"id": "open-secret-sheet", "label": "Set TMDb token…"},
    )


def _check_tools() -> dict[str, object]:
    """Check that every sibling retrolog tool entry script exists."""
    missing = [name for name in _REQUIRED_TOOLS if rl_tools.tool_script(name) is None]
    if missing:
        return _check(
            "tools",
            "Retrolog tools",
            "fail",
            f"Missing tool scripts: {', '.join(missing)}",
        )
    return _check(
        "tools",
        "Retrolog tools",
        "ok",
        f"All {len(_REQUIRED_TOOLS)} pipeline tools found.",
    )


def _check_unreadable_project(folder: Path, error: str) -> list[dict[str, object]]:
    """Build recovery-aware doctor row(s) when `open_project` refused *folder*."""
    project_file = folder / rl_project.PROJECT_FILE
    action: dict[str, str] | None = None
    if project_file.exists() or project_file.is_symlink():
        if "too large" in error or "no room" in error:
            action = {"id": "clear-stale-ticks", "label": "Clear stale ticks…"}
        else:
            action = {
                "id": "reveal",
                "label": "Show in Finder",
                "path": rl_project.PROJECT_FILE,
            }
    return [_check("project", "Project folder", "fail", error, action)]


def _check_stage_room(project: rl_project.Project) -> dict[str, object]:
    """Check that `project.json` has room for every stage's largest record."""
    try:
        rl_stages.check_stage_room(project)
    except rl_errors.RequestError as exc:
        return _check(
            "stage-room",
            "project.json stage room",
            "fail",
            str(exc),
            {"id": "clear-stale-ticks", "label": "Clear stale ticks…"},
        )
    return _check(
        "stage-room",
        "project.json stage room",
        "ok",
        "Room available for stage records.",
    )


def _check_handovers(project: rl_project.Project) -> dict[str, object] | None:
    """Check `handovers.json` when present or symlinked."""
    log_path = project.folder / rl_handover_log.LOG_FILE
    if not log_path.exists() and not log_path.is_symlink():
        return None
    try:
        rl_handover_log.read_log(project)
    except rl_errors.RequestError as exc:
        return _check(
            "handovers.json",
            "handovers.json",
            "fail",
            str(exc),
            {"id": "move-handovers-aside", "label": "Move aside…"},
        )
    return _check("handovers.json", "handovers.json", "ok", "Valid handover log.")


def _check_export_accounts(project: rl_project.Project) -> list[dict[str, object]]:
    """Check configured `export.<service>.account` paths."""
    rows: list[dict[str, object]] = []
    for service in rl_lines.SERVICES:
        if service not in project.export:
            continue
        label = f"export.{service}.account"
        try:
            account = rl_lines.account_path(project, service)
        except rl_errors.RequestError as exc:
            rows.append(
                _check(
                    label,
                    label,
                    "warn",
                    str(exc),
                    {"id": "open-export", "label": "Open Export", "service": service},
                )
            )
            continue
        exists = (
            account.is_file()
            if service == "goodreads"
            else account.is_file() or account.is_dir()
        )
        if exists:
            rows.append(_check(label, label, "ok", "Account export found."))
        else:
            rows.append(
                _check(
                    label,
                    label,
                    "fail",
                    "Configured account export does not exist.",
                    {"id": "open-export", "label": "Open Export", "service": service},
                )
            )
    return rows


def _check_tomls(project: rl_project.Project) -> list[dict[str, object]]:
    """Check each project TOML config file and attach Editor actions."""
    checks: list[dict[str, object]] = []
    for name in rl_toml.TOML_NAMES:
        filename = str(rl_toml.toml_file(name))
        path = project.folder / filename
        if not path.exists() and not path.is_symlink():
            if name == "overrides":
                continue
            checks.append(
                _check(
                    filename,
                    filename,
                    "warn",
                    "Not created yet in this project.",
                    {
                        "id": "open-settings",
                        "label": "Open Settings…",
                        "target": "config",
                    },
                )
            )
            continue
        error = rl_toml.check_project_toml(project.folder, name)
        if error is None:
            checks.append(_check(filename, filename, "ok", "Valid."))
        else:
            checks.append(
                _check(
                    filename,
                    filename,
                    "fail",
                    error,
                    {
                        "id": "open-file",
                        "label": "Open in Editor",
                        "path": filename,
                    },
                )
            )
    return checks


def _check_project(folder: Path) -> list[dict[str, object]]:
    """Check the open project folder, stage room, lists, handovers, accounts, TOMLs."""
    try:
        project = rl_project.open_project(folder)
    except rl_errors.RequestError as exc:
        return _check_unreadable_project(folder, str(exc))
    checks: list[dict[str, object]] = [
        _check("project", "Project folder", "ok", "Valid Retrolog project."),
        _check_stage_room(project),
    ]
    lists = rl_project.lists_path(project)
    if lists is None:
        checks.append(
            _check(
                "lists",
                "Lists folder",
                "warn",
                "Not set yet in Settings.",
                {"id": "open-settings", "label": "Open Settings…", "target": "lists"},
            )
        )
    elif lists.is_dir():
        checks.append(_check("lists", "Lists folder", "ok", "Folder exists."))
    else:
        checks.append(
            _check(
                "lists",
                "Lists folder",
                "fail",
                "Configured lists folder does not exist.",
                {"id": "open-settings", "label": "Open Settings…", "target": "lists"},
            )
        )
    handover = _check_handovers(project)
    if handover is not None:
        checks.append(handover)
    checks.extend(_check_export_accounts(project))
    checks.extend(_check_tomls(project))
    return checks


def doctor(request: rl_request.Request) -> rl_envelope.Answer:
    """Run preflight checks for environment, token, tools, and optional project."""
    rl_lines.check_fields(request.action, request.body, frozenset({"folder"}))
    raw_folder = request.body.get("folder")
    folder = None if raw_folder is None else rl_request.read_folder(raw_folder)
    checks = [_check_python(), _check_token(), _check_tools()]
    if folder is not None:
        checks.extend(_check_project(folder))
    ok = all(item["status"] != "fail" for item in checks)
    lines = [
        f"[{str(item['status']).upper()}] {item['label']}: {item['detail']}"
        for item in checks
    ]
    report, warnings = rl_bounds.bounded_report("\n".join(lines) + "\n")
    return rl_envelope.Answer(
        exit=rl_envelope.EXIT_OK,
        report=report,
        warnings=warnings,
        result={"ok": ok, "checks": checks},
    )


#: The handler of the doctor action.
ACTIONS: Mapping[str, rl_request.Handler] = MappingProxyType({"doctor": doctor})
