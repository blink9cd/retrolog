"""rl_stages: what each run records in `project.json`, and room for it.

A run's stage record is `{outcome, at, inputs}` under one of `STAGE_KEYS`. The
record is written after the tool ran, so a project must have room for every
stage's largest record before any run starts: `check_stage_room` refuses one
that has not, at open, so a run's report and stage are never lost to a save
refused after the fact.
"""

from __future__ import annotations

import datetime
from collections.abc import Mapping
from dataclasses import replace
from types import MappingProxyType

import rl_lines
import rl_project

#: Each tool's exit codes as the page's outcome words. A code a tool does not
#: give (none should arrive) reads as refused.
_WRITES = MappingProxyType({0: "clean", 1: "written-with-items", 2: "refused"})
OUTCOME: Mapping[str, Mapping[int, str]] = MappingProxyType(
    {
        "retrolog_survey": _WRITES,
        "retrolog_parse": _WRITES,
        "retrolog_resolve": _WRITES,
        "retrolog_export": _WRITES,
        "retrolog_probe": _WRITES,
        "retrolog_restore": _WRITES,
        "retrolog_review": MappingProxyType({0: "clean", 1: "refused", 2: "refused"}),
    }
)

#: The form `at` takes, so every record's `at` is the same length.
_AT_FORMAT = "%Y-%m-%dT%H:%M:%SZ"

#: Every key a run records its stage under: survey, parse, each medium's
#: resolve, and each service's export.
STAGE_KEYS = (
    "survey",
    "parse",
    *(f"resolve-{medium}" for medium in rl_lines.MEDIA),
    *(f"export-{service}" for service in rl_lines.SERVICES),
)

#: The largest record a stage can hold: the longest outcome word, an `at`, and
#: a SHA-256 hex digest as its inputs.
LARGEST_STAGE: Mapping[str, object] = MappingProxyType(
    {
        "outcome": max(
            (word for words in OUTCOME.values() for word in words.values()), key=len
        ),
        "at": datetime.datetime(2000, 1, 1, tzinfo=datetime.UTC).strftime(_AT_FORMAT),
        "inputs": "0" * 64,
    }
)


def utc_now() -> str:
    """Now, in UTC, as ISO 8601 to the second with a `Z`."""
    return datetime.datetime.now(datetime.UTC).strftime(_AT_FORMAT)


def with_full_stages(project: rl_project.Project) -> rl_project.Project:
    """`project` with every stage holding its largest record; other keys kept."""
    full = dict.fromkeys(STAGE_KEYS, dict(LARGEST_STAGE))
    return replace(project, stages=MappingProxyType({**project.stages, **full}))


#: How a refusal for want of room starts, at open; a save names itself first.
NO_ROOM = f"{rl_project.PROJECT_FILE} leaves no room to record its stages"


def check_stage_room(project: rl_project.Project, what: str = NO_ROOM) -> None:
    """RequestError, starting `what`, when every stage's record would not fit.

    Every stage holding its largest record must leave the project within its bound.
    """
    rl_project.check_project_size(with_full_stages(project), what)


def record_stage(
    project: rl_project.Project, key: str, outcome: str, inputs: str | None
) -> rl_project.Project:
    """Record one stage's run in `project.json`, and return the project as saved."""
    stage = {"outcome": outcome, "at": utc_now(), "inputs": inputs}
    stages = MappingProxyType({**project.stages, key: stage})
    updated = replace(project, stages=stages, adopted=False)
    rl_project.save_project(updated)
    return updated
