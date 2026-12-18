"""rl_request: one request file's bytes, read into a typed `Request` for one action.

The request is untrusted: it arrives from a web page through the app's shell.
So every byte sequence either becomes a `Request` or raises `RequestError`,
never anything else; the property suite holds the parser to that.

Each core action reads its own fields (`REQUEST_FIELDS`), and a field it does
not read is refused rather than ignored, so a page sending a misspelled field
learns so at once. An action served by another table (the run, review, and
handover actions) is read only as far as one JSON object, kept whole as
`body`, for its own handler to read with the public field readers here. A
folder must be absolute: the backend runs in no particular working directory.

The types every action table shares live here too: `Handler`, and the
`ToolLine` a stage's command-line builder returns.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from pathlib import Path
from types import MappingProxyType
from typing import TypeVar, cast

import rl_envelope
import rl_errors
import rl_json
import rl_project
import rl_toml

#: Re-exported: the error a request is refused with.
RequestError = rl_errors.RequestError

#: Whatever one field reader returns.
_T = TypeVar("_T")

#: The largest request accepted, in bytes: the shell's own message cap.
MAX_REQUEST_BYTES = 4 * 1024 * 1024

#: A run's name, as the manifest's action names are written.
_RUN_NAME = re.compile(r"[a-z][a-z0-9-]{0,31}")


@dataclass(frozen=True)
class Request:
    """One parsed request: the action, its whole body, and the core fields it reads."""

    action: str
    body: Mapping[str, object]
    folder: Path | None = None
    lists: str | None = None
    project: rl_project.Project | None = None
    name: rl_toml.TomlName | None = None
    text: str | None = None
    run: str | None = None
    fields: Mapping[str, object] | None = None


#: A handler: one parsed request in, one answer out.
Handler = Callable[[Request], rl_envelope.Answer]


@dataclass(frozen=True)
class ToolLine:
    """One tool's command line: the tool's folder name, and the argv its `main` takes."""

    tool: str
    argv: tuple[str, ...]


#: A stage's command-line builder: the project and the request's `fields` in.
CommandLine = Callable[[rl_project.Project, Mapping[str, object]], ToolLine]


def read_folder(value: object) -> Path:
    """An absolute project folder."""
    if not rl_json.is_text(value):
        raise RequestError("folder must be non-empty text")
    path = Path(str(value))
    if not path.is_absolute():
        raise RequestError(
            f"folder must be an absolute path, not {rl_json.shown(str(value))}"
        )
    return path


def _name(value: object) -> rl_toml.TomlName:
    """One of the three TOML config names."""
    if value not in rl_toml.TOML_NAMES:
        raise RequestError(f"name must be one of {', '.join(rl_toml.TOML_NAMES)}")
    return cast(rl_toml.TomlName, value)


def _text(value: object) -> str:
    """A TOML file's text: UTF-8, within `MAX_TOML_BYTES`; empty is allowed."""
    if not isinstance(value, str):
        raise RequestError("text must be a string")
    try:
        size = len(value.encode("utf-8"))
    except UnicodeEncodeError:
        raise RequestError("text cannot be encoded as UTF-8") from None
    if size > rl_toml.MAX_TOML_BYTES:
        raise RequestError(f"text is over {rl_toml.MAX_TOML_BYTES} bytes")
    return value


def _run(value: object) -> str:
    """The name of the run whose command line is asked for."""
    if not isinstance(value, str) or not _RUN_NAME.fullmatch(value):
        raise RequestError("run must be a run's action name, such as run-parse")
    return value


def _fields(value: object) -> Mapping[str, object]:
    """The run's own fields, an object its command-line builder reads."""
    if not isinstance(value, dict):
        raise RequestError("fields must be an object")
    return MappingProxyType(value)


#: Each core action's fields: its required ones, then its optional ones.
REQUEST_FIELDS: Mapping[str, tuple[frozenset[str], frozenset[str]]] = MappingProxyType(
    {
        "new-project": (frozenset({"folder"}), frozenset({"lists"})),
        "open-project": (frozenset({"folder"}), frozenset()),
        "save-project": (frozenset({"folder", "project"}), frozenset()),
        "validate-toml": (frozenset({"name", "text"}), frozenset()),
        "token-status": (frozenset(), frozenset()),
        "probe-interpreter": (frozenset(), frozenset()),
        "command-line": (frozenset({"folder", "run"}), frozenset({"fields"})),
    }
)


def _payload_object(payload: bytes) -> dict[str, object]:
    """`payload` decoded as one JSON object, or RequestError."""
    if len(payload) > MAX_REQUEST_BYTES:
        raise RequestError(f"the request is over {MAX_REQUEST_BYTES} bytes")
    try:
        text = payload.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise RequestError(f"the request is not UTF-8: {exc}") from None
    return rl_json.loads_object(text, "the request")


def _optional(
    body: Mapping[str, object], key: str, read: Callable[[object], _T]
) -> _T | None:
    """`read` applied to `body[key]`, or None when the request does not carry `key`."""
    return read(body[key]) if key in body else None


def _check_fields(action: str, body: Mapping[str, object]) -> None:
    """RequestError when `body` lacks a required field or holds one `action` does not read."""
    required, optional = REQUEST_FIELDS[action]
    missing = sorted(required - set(body))
    if missing:
        raise RequestError(f"{action} needs the field {rl_json.shown(missing[0])}")
    unknown = sorted(set(body) - required - optional)
    if unknown:
        raise RequestError(
            f"{action} does not read the field {rl_json.shown(unknown[0])}"
        )


def _core_request(action: str, body: Mapping[str, object]) -> Request:
    """The typed request of a core action, every field it reads checked."""
    _check_fields(action, body)
    folder = _optional(body, "folder", read_folder)
    # Only save-project reads a project, and it requires the folder too, which
    # `_check_fields` has already made sure of.
    project = (
        rl_project.project_from_json(cast(Path, folder), body["project"])
        if "project" in body
        else None
    )
    return Request(
        action=action,
        body=body,
        folder=folder,
        lists=_optional(body, "lists", rl_project.read_lists),
        project=project,
        name=_optional(body, "name", _name),
        text=_optional(body, "text", _text),
        run=_optional(body, "run", _run),
        fields=_optional(body, "fields", _fields),
    )


# fuzz-target
def parse_request(raw: bytes, action: str) -> Request:
    """The request `raw` holds for `action`, or RequestError saying why not.

    An action with no core shape is kept as its body alone; whether any table
    serves it is the dispatcher's question, asked before this one.
    """
    body = MappingProxyType(_payload_object(raw))
    if action not in REQUEST_FIELDS:
        return Request(action=action, body=body)
    return _core_request(action, body)
