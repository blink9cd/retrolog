"""rl_recovery: in-app recovery for oversized `project.json` and corrupt `handovers.json`.

Two explicit recovery operations:
- `clear-stale-ticks`: reads a schema-1 `project.json` even when it exceeds
  `PROJECT_BUDGET` (still bounded by `MAX_PROJECT_FILE_BYTES`), clears `ticks`
  to `{}`, verifies the remaining settings fit stage room, saves atomically,
  and returns the reopened project reply.
- `move-handovers-aside`: renames a corrupt or unreadable `handovers.json` to a
  non-colliding `handovers.bad-<timestamp>.json` backup inside the project
  folder, or unlinks a leaf symlink without following its target.
"""

from __future__ import annotations

import datetime
import os
import stat
from collections.abc import Mapping
from dataclasses import replace
from pathlib import Path
from types import MappingProxyType
from typing import Final

import rl_envelope
import rl_errors
import rl_handover_log
import rl_lines
import rl_project
import rl_request
import rl_rounds
import rl_stages

RequestError = rl_errors.RequestError

#: Supported recovery operation names.
RECOVERY_OPS: Final[tuple[str, ...]] = ("clear-stale-ticks", "move-handovers-aside")


def _timestamp_tag() -> str:
    """UTC timestamp suitable for a backup filename."""
    return datetime.datetime.now(datetime.UTC).strftime("%Y%m%dT%H%M%SZ")


def _next_backup_name(folder: Path, tag: str) -> str:
    """Pick a non-colliding `handovers.bad-<tag>[-N].json` filename inside *folder*."""
    base = f"handovers.bad-{tag}.json"
    candidate = folder / base
    if not candidate.exists() and not candidate.is_symlink():
        return base
    index = 2
    while True:
        name = f"handovers.bad-{tag}-{index}.json"
        path = folder / name
        if not path.exists() and not path.is_symlink():
            return name
        index += 1


def _clear_stale_ticks(folder: Path) -> rl_envelope.Answer:
    """Clear `ticks` from an existing schema-1 `project.json` and save atomically."""
    if not folder.is_dir():
        raise RequestError(f"there is no folder at {folder}")
    root = rl_project.resolved_path(folder)
    rl_project.check_location(root, None)
    project_path = root / rl_project.PROJECT_FILE
    try:
        entry_stat = os.lstat(project_path)
    except FileNotFoundError:
        raise RequestError(
            f"there is no {rl_project.PROJECT_FILE} to recover"
        ) from None
    if stat.S_ISLNK(entry_stat.st_mode):
        raise RequestError(
            f"{rl_project.PROJECT_FILE} is a symbolic link and was refused"
        )
    if not stat.S_ISREG(entry_stat.st_mode):
        raise RequestError(f"{rl_project.PROJECT_FILE} is not a regular file")
    safe_path = rl_project.inside_project(
        rl_project.Project(folder=root), Path(rl_project.PROJECT_FILE)
    )
    parsed = rl_project.project_from_json(
        root, rl_project._read_project_file(safe_path)
    )
    lists = rl_project.lists_path(parsed)
    if lists is not None:
        rl_project.check_location(root, lists)
    cleared = replace(parsed, ticks=MappingProxyType({}), adopted=False)
    rl_stages.check_stage_room(
        cleared,
        "after clearing ticks, project.json is still too large to open",
    )
    rl_project.save_project(cleared)
    return rl_envelope.Answer(
        exit=rl_envelope.EXIT_OK,
        report=f"cleared stale ticks in {rl_project.PROJECT_FILE}\n",
        result={
            **rl_rounds.project_reply(cleared),
            "stages": dict(cleared.stages),
            "adopted": False,
        },
    )


def _move_handovers_aside(folder: Path) -> rl_envelope.Answer:
    """Rename corrupt `handovers.json` to a backup file or unlink a leaf symlink."""
    project = rl_project.open_project(folder)
    log_path = project.folder / rl_handover_log.LOG_FILE
    with rl_handover_log.locked(project):
        try:
            entry_stat = os.lstat(log_path)
        except FileNotFoundError:
            raise RequestError(
                f"there is no {rl_handover_log.LOG_FILE} to move aside"
            ) from None
        if stat.S_ISLNK(entry_stat.st_mode):
            log_path.unlink()
            return rl_envelope.Answer(
                exit=rl_envelope.EXIT_OK,
                report=f"removed symbolic link {rl_handover_log.LOG_FILE}\n",
                result={"backup": None, "removed_symlink": True},
            )
        if not stat.S_ISREG(entry_stat.st_mode):
            raise RequestError(f"{rl_handover_log.LOG_FILE} is not a regular file")
        try:
            rl_handover_log.read_log(project)
        except RequestError:
            pass
        else:
            raise RequestError(
                f"{rl_handover_log.LOG_FILE} is valid and was not moved aside"
            )
        backup_name = _next_backup_name(project.folder, _timestamp_tag())
        # Rename the un-resolved leaf entry directly so a symlink cannot redirect the move.
        os.replace(log_path, project.folder / backup_name)
    return rl_envelope.Answer(
        exit=rl_envelope.EXIT_OK,
        report=f"moved {rl_handover_log.LOG_FILE} aside to {backup_name}\n",
        result={"backup": backup_name, "removed_symlink": False},
    )


def recover_project(request: rl_request.Request) -> rl_envelope.Answer:
    """Run one explicit recovery operation on the project folder."""
    rl_lines.check_fields(request.action, request.body, frozenset({"folder", "op"}))
    folder = rl_request.read_folder(request.body.get("folder"))
    op = rl_lines.read_choice(request.body, "op", RECOVERY_OPS)
    if op == "clear-stale-ticks":
        return _clear_stale_ticks(folder)
    return _move_handovers_aside(folder)


#: The handler of `recover-project`.
ACTIONS: Mapping[str, rl_request.Handler] = MappingProxyType(
    {"recover-project": recover_project}
)
