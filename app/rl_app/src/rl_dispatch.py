"""rl_dispatch: the backend's one action table, built from every module's own.

Each action module exports `ACTIONS`, a name-to-handler mapping: the core
actions here (`rl_actions`), the runs (`rl_runs`), the review pane
(`rl_review`), and the import guard (`rl_handover`). `HANDLERS` merges them,
refusing a name two modules both claim, and `ACTION_NAMES` is every name the
app's manifest may list. A name in no table is refused cleanly (`handler_for`),
as a request the backend could not answer.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from types import MappingProxyType

import rl_actions
import rl_envelope
import rl_export_run
import rl_errors
import rl_handover
import rl_request
import rl_review
import rl_runs
import survey_write


def merge_tables(
    tables: Iterable[Mapping[str, rl_request.Handler]],
) -> Mapping[str, rl_request.Handler]:
    """One table from several, or ValueError naming an action two of them serve."""
    merged: dict[str, rl_request.Handler] = {}
    for table in tables:
        for name, handler in table.items():
            if name in merged:
                raise ValueError(f"the action {name} is served twice")
            merged[name] = handler
    return MappingProxyType(merged)


#: The handler of every action, from every module's table.
HANDLERS = merge_tables(
    [
        rl_actions.ACTIONS,
        rl_runs.ACTIONS,
        rl_export_run.ACTIONS,
        rl_review.ACTIONS,
        rl_handover.ACTIONS,
    ]
)

#: Every action the app may ask for.
ACTION_NAMES: tuple[str, ...] = tuple(HANDLERS)


def handler_for(action: str) -> rl_request.Handler:
    """`action`'s handler, or RequestError when no table serves it."""
    handler = HANDLERS.get(action)
    if handler is None:
        raise rl_errors.RequestError(
            f"the action {action} has no handler in this backend"
        )
    return handler


# fuzz-target
def answer(request: rl_request.Request) -> str:
    """The envelope answering `request`; a refusal while handling it is answered exit 2.

    A RequestError carries its own reason. An OSError (a disk full, a folder
    made unreadable mid-run) is answered by its class and reason only, since
    its message names the path.
    """
    try:
        reply = handler_for(request.action)(request)
    except rl_errors.RequestError as exc:
        reply = rl_envelope.refused(str(exc))
    except OSError as exc:
        reply = rl_envelope.refused(survey_write.describe_error(exc))
    return reply.render(request.action)
