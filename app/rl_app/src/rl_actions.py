"""rl_actions: the seven core actions, which manage a project rather than run a tool.

`new-project`, `open-project`, `save-project`, `validate-toml`, `token-status`,
`probe-interpreter`, and `command-line`. Each takes a parsed `Request` and
returns an `Answer`: exit 0 answered, exit 2 refused with the reason as the
report. A `RequestError` a handler raises (a folder in a git work tree, a path
that escapes the project) is answered the same way by the dispatcher.
"""

from __future__ import annotations

import shlex
import sys
from collections.abc import Mapping
from dataclasses import replace
from types import MappingProxyType
from typing import TypeVar

import rl_bounds
import rl_envelope
import rl_errors
import rl_interpreter
import rl_project
import rl_request
import rl_runs
import rl_stages
import rl_token
import rl_toml
import rl_rounds
import rl_tools

Answer = rl_envelope.Answer

#: Whatever type a required request field holds.
_V = TypeVar("_V")


def required(value: _V | None, name: str) -> _V:
    """A field the request parser guarantees for this action."""
    if value is None:  # pragma: no cover - parse_request requires the field first
        raise rl_errors.RequestError(f"the request carries no {name}")
    return value


def _project_result(project: rl_project.Project) -> dict[str, object]:
    """A project as a reply carries it, with its TOMLs' current digests."""
    return rl_rounds.project_reply(project)


def new_project(request: rl_request.Request) -> Answer:
    """Make a project in a new or empty folder, from the tools' example TOMLs."""
    folder = required(request.folder, "folder")
    project = rl_project.new_project(folder, request.lists)
    return Answer(
        exit=rl_envelope.EXIT_OK,
        report=f"created the project {project.folder}\n",
        result=_project_result(project),
    )


def open_project(request: rl_request.Request) -> Answer:
    """Answer the folder's project, its stages, and whether it was adopted."""
    project = rl_project.open_project(required(request.folder, "folder"))
    rl_stages.check_stage_room(project)
    verb = "adopted" if project.adopted else "opened"
    return Answer(
        exit=rl_envelope.EXIT_OK,
        report=f"{verb} the project {project.folder}\n",
        result={
            **_project_result(project),
            "stages": dict(project.stages),
            "adopted": project.adopted,
        },
    )


def save_project(request: rl_request.Request) -> Answer:
    """Write the page's settings to `project.json`, keeping the stages on disk.

    The backend alone records `stages`, after each run, so whatever the page
    sent for them is replaced by what the folder already holds.
    """
    sent = required(request.project, "project")
    current = rl_project.open_project(required(request.folder, "folder"))
    project = replace(sent, folder=current.folder, stages=current.stages, adopted=False)
    rl_project.check_location(project.folder, rl_project.lists_path(project))
    # Settings that leave no room to record a stage would open but never run.
    rl_stages.check_stage_room(
        project,
        "the project is too large to save: it leaves no room to record its stages",
    )
    rl_project.save_project(project)
    return Answer(
        exit=rl_envelope.EXIT_OK,
        report=f"saved {rl_project.PROJECT_FILE}\n",
        result=_project_result(project),
    )


def _checked(error: str | None, done: str) -> Answer:
    """A loader verdict: exit 0 and `done`, or exit 2 with the loader's message."""
    if error is None:
        return Answer(
            exit=rl_envelope.EXIT_OK,
            report=f"{done}\n",
            result={"ok": True, "error": None},
        )
    return rl_envelope.refused(error, lambda cut: {"ok": False, "error": cut})


def validate_toml(request: rl_request.Request) -> Answer:
    """Check text not yet saved with the config's own loader."""
    name: rl_toml.TomlName = required(request.name, "name")
    error = rl_toml.validate_toml(name, required(request.text, "text"))
    return _checked(error, f"{rl_toml.toml_file(name)} is valid")


def token_status(request: rl_request.Request) -> Answer:
    """Answer whether resolve's default token file is present and private."""
    status = rl_token.token_status(rl_token.default_token_path())
    return Answer(
        exit=rl_envelope.EXIT_OK,
        report="",
        result={
            "present": status.present,
            "mode_ok": status.mode_ok,
            "reason": status.reason,
        },
    )


def probe_interpreter(request: rl_request.Request) -> Answer:
    """Answer the interpreter's version and whether docx and lxml import: exit 2 if not."""
    probe = rl_interpreter.probe()
    missing = [name for name, imported in probe.modules.items() if not imported]
    if missing:
        # The version is the interpreter's own text, so it is cut with the reason.
        return rl_envelope.refused(
            f"Python {probe.python}: cannot import {', '.join(missing)}",
            lambda _: {
                "python": rl_bounds.cut_text(
                    probe.python, rl_bounds.REASON_BUDGET // 2
                )[0],
                "modules": dict(probe.modules),
                "ok": False,
            },
        )
    return Answer(
        exit=rl_envelope.EXIT_OK,
        report=f"Python {probe.python}: docx and lxml import\n",
        result={"python": probe.python, "modules": dict(probe.modules), "ok": True},
    )


def command_line(request: rl_request.Request) -> Answer:
    """The run's equivalent command line: its argv, and the text to paste.

    The line names this interpreter and the tool's entry point by absolute
    path, with `-I` as the tools' README runs them, so it runs as pasted.
    """
    project = rl_project.open_project(required(request.folder, "folder"))
    run = required(request.run, "run")
    build = rl_runs.COMMAND_LINES.get(run)
    if build is None:
        return rl_envelope.refused(f"there is no command line for {run}")
    line = build(project, request.fields or MappingProxyType({}))
    script = rl_tools.tool_script(line.tool)
    if script is None:
        return rl_envelope.refused(f"there is no tool {line.tool}")
    argv = [sys.executable, "-I", str(script), *line.argv]
    result = {"argv": argv, "text": shlex.join(argv)}
    size = rl_bounds.encoded_size(result)
    if size > rl_bounds.COMMAND_LINE_BUDGET:
        return rl_envelope.refused(
            f"the command line for {run} is too long to show: it takes {size} "
            f"bytes, over the {rl_bounds.COMMAND_LINE_BUDGET} the app allows; "
            "remove excludes no longer needed"
        )
    # The line travels once, in the result: the report only names it.
    return Answer(
        exit=rl_envelope.EXIT_OK,
        report=f"the command line for {run}\n",
        result=result,
    )


#: The handler of each core action.
ACTIONS: Mapping[str, rl_request.Handler] = MappingProxyType(
    {
        "new-project": new_project,
        "open-project": open_project,
        "save-project": save_project,
        "validate-toml": validate_toml,
        "token-status": token_status,
        "probe-interpreter": probe_interpreter,
        "command-line": command_line,
    }
)
