"""rl_envelope: the one JSON object every answered request prints.

The envelope has six keys: `{"schema", "action", "exit", "report",
"warnings", "result"}`. `exit` is the action's own exit code (0, 1, or 2),
carried inside the reply, because the process itself exits 0 whenever it
answered. Run actions add `outcome` to their `result`; the actions here have none.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field

import rl_bounds

#: The envelope's own schema version; a reader refuses one it does not know.
SCHEMA = 1

#: Exit codes inside the envelope, as the retrolog tools use them: answered, answered
#: with items to review, refused.
EXIT_OK = 0
EXIT_ITEMS = 1
EXIT_REFUSED = 2


def envelope(
    action: str,
    exit_code: int,
    report: str,
    warnings: Sequence[str],
    result: Mapping[str, object],
) -> str:
    """The envelope for one answered action, as one line of ASCII JSON.

    ASCII so the bytes on stdout do not depend on the stream's encoding, and one
    line so a reader that splits on newlines still meets one object.
    """
    return json.dumps(
        {
            "schema": SCHEMA,
            "action": action,
            "exit": exit_code,
            "report": report,
            "warnings": list(warnings),
            "result": dict(result),
        },
        ensure_ascii=True,
        allow_nan=False,
    )


@dataclass(frozen=True)
class Answer:
    """What a handler returns: its exit code, its report, its result."""

    exit: int
    report: str
    result: Mapping[str, object]
    warnings: tuple[str, ...] = field(default=())

    def render(self, action: str) -> str:
        """This answer as the envelope for `action`."""
        return envelope(action, self.exit, self.report, self.warnings, self.result)


def refused(
    reason: str, result: Callable[[str], Mapping[str, object]] | None = None
) -> Answer:
    """A refusal: exit 2, its reason cut to its budget as the report.

    Every exit-2 answer but a tool run's (`rl_runs.run_answer`, which bounds
    the tool's report) is built here, so a reason quoting a file's key or value
    can never carry the reply past the app's cap; the suite fails on any built
    elsewhere. `result`, when given, builds the result from the cut reason, so
    a field repeating the reason is cut alike; otherwise the result is empty.
    """
    text = rl_bounds.bounded_reason(reason)
    return Answer(
        exit=EXIT_REFUSED,
        report=f"{text}\n",
        result={} if result is None else result(text),
    )
