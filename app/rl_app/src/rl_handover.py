"""rl_handover: the import guard's actions (check a round's gates, record a handover).

`check-handover` judges every gate for one round (`rl_gates`) and answers the
gate reply: `ready`, `gates`, a `summary` of the round's files for the confirm
dialog, and `handed_over`, the log record this round would repeat, or null.

`record-handover` judges every gate again itself, from disk and `project.json`,
so a page that skipped one cannot hand a round over; with any gate not passed it
is refused, naming them in `failed_gates`, and nothing is written. Otherwise it
appends the round to `handovers.json` (`rl_handover_log`) and answers the record.

`ACTIONS` maps each handover action's name to its handler.
"""

from __future__ import annotations

from collections.abc import Mapping
from pathlib import Path
from types import MappingProxyType

import rl_bounds
import rl_envelope
import rl_errors
import rl_gates
import rl_handover_log
import rl_lines
import rl_project
import rl_request
import rl_stages

RequestError = rl_errors.RequestError

#: The fields both actions read.
_FIELDS = frozenset({"folder", "service", "round"})


def _open(
    request: rl_request.Request,
) -> tuple[rl_project.Project, str, str, Path]:
    """The request's project, service, round name, and round folder (inside the project)."""
    rl_lines.check_fields(request.action, request.body, _FIELDS)
    project = rl_project.open_project(
        rl_request.read_folder(request.body.get("folder"))
    )
    service = rl_lines.read_choice(request.body, "service", tuple(rl_lines.SERVICES))
    round_name = rl_lines.read_round_name(request.body.get("round"))
    relative = Path(rl_lines.EXPORT_DIR) / service / round_name
    folder = rl_lines.output_dir(project, relative)
    if not folder.is_dir():
        raise RequestError(f"there is no {round_name} for {service}")
    # A link anywhere on the way (to another round, say) would judge one round's
    # files under another's name.
    if folder != rl_project.resolved_path(project.folder) / relative:
        raise RequestError(
            f"{relative.as_posix()} is not a round folder: it is a link elsewhere"
        )
    return project, service, round_name, folder


def summary(
    project: rl_project.Project, service: str, folder: Path, check: rl_gates.RoundCheck
) -> dict[str, object]:
    """What the confirm dialog names: each file and its rows, the total, the account.

    The list is cut to its budget, `whole` then naming the round's record, which
    keeps every file; `rows` always counts them all.
    """
    files = [{"name": e.name, "rows": e.rows} for e in check.record.files]
    kept, cut = rl_bounds.cut_list(files, rl_bounds.HANDOVER_FILES_BUDGET)
    record = (folder / "round.json").relative_to(project.folder).as_posix()
    return {
        "service": service,
        "files": kept,
        "rows": sum(entry.rows for entry in check.record.files),
        "truncated": cut,
        "whole": record if cut else None,
    }


def check_handover(request: rl_request.Request) -> rl_envelope.Answer:
    """Every gate for one round, its summary, and any handover it would repeat."""
    project, service, round_name, folder = _open(request)
    log = rl_handover_log.read_log(project)
    check = rl_gates.check_round(project, service, folder, log)
    repeated = log.matching(service, round_name, check.record.files)
    return rl_envelope.Answer(
        exit=rl_envelope.EXIT_OK,
        report="",
        result={
            "ready": all(gate["state"] == "pass" for gate in check.gates),
            "handed_over": None if repeated is None else repeated.reply(),
            "gates": list(check.gates),
            "summary": summary(project, service, folder, check),
        },
    )


def _refusal(failed: list[rl_gates.Gate]) -> rl_envelope.Answer:
    """record-handover refused: the gates not passed, and nothing written."""
    named = ", ".join(f"{gate['id']} is {gate['state']}" for gate in failed)
    return rl_envelope.refused(
        f"the handover was not recorded: {named}",
        lambda _: {"ok": False, "failed_gates": failed, "record": None},
    )


def record_handover(request: rl_request.Request) -> rl_envelope.Answer:
    """Judge every gate again, then append the round to the log; or refuse."""
    project, service, round_name, folder = _open(request)
    # Held from reading the log, through the gates, to the append, so a second
    # recording at once waits for this one and then reads the log it wrote.
    with rl_handover_log.locked(project):
        # Opened again under the lock: a recording that waited judges the ticks
        # as they are now, not as they were before it waited.
        project = rl_project.open_project(project.folder)
        log = rl_handover_log.read_log(project)
        check = rl_gates.check_round(project, service, folder, log)
        failed = [gate for gate in check.gates if gate["state"] != "pass"]
        if failed:
            return _refusal(failed)
        record = rl_handover_log.Handover(
            service=service,
            round=round_name,
            at=rl_stages.utc_now(),
            account=check.account,
            files=check.record.files,
        )
        rl_handover_log.append(project, log, record)
    return rl_envelope.Answer(
        exit=rl_envelope.EXIT_OK,
        report="",
        result={"ok": True, "failed_gates": [], "record": record.reply()},
    )


#: The handler of each handover action.
ACTIONS: Mapping[str, rl_request.Handler] = MappingProxyType(
    {"check-handover": check_handover, "record-handover": record_handover}
)
