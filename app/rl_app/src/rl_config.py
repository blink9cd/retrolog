"""rl_config: structured reading and atomic saving of `rules.toml`, `overrides.toml`, and `export.toml`.

The guided form UI in Settings reads any of the three TOMLs as a JSON-safe
dictionary (`read-config`, converting TOML dates to ISO strings) and saves edits
back through `save-config`, which renders deterministic TOML, validates it with
the tool's own loader (`rl_toml.validate_toml`), and writes atomically inside
the project folder (`survey_write.write_atomic`). Invalid edits are refused with
the loader's exact message and never touch the file on disk.
"""

from __future__ import annotations

import datetime
import json
import math
import re
import tomllib
from collections.abc import Mapping
from types import MappingProxyType
from typing import Final, Literal, cast

import rl_bounds
import rl_envelope
import rl_errors
import rl_lines
import rl_project
import rl_request
import rl_toml
import survey_write

RequestError = rl_errors.RequestError

#: Config names supported by the guided form UI.
ConfigName = Literal["rules", "overrides", "export"]

#: Allowed names for `read-config` and `save-config`.
CONFIG_NAMES: Final[tuple[ConfigName, ...]] = ("rules", "overrides", "export")

#: Dotted field paths whose string values render as unquoted TOML local dates.
_DATE_PATHS: Final[Mapping[ConfigName, frozenset[str]]] = MappingProxyType(
    {
        "rules": frozenset({"terms.date"}),
        "overrides": frozenset(),
        "export": frozenset({"goodreads.undated_date_added"}),
    }
)

#: Bare TOML key pattern: ASCII letters, digits, underscores, and hyphens.
_BARE_KEY: Final = re.compile(r"^[A-Za-z0-9_-]+$")

#: ISO local date pattern (`YYYY-MM-DD`).
_ISO_DATE: Final = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _to_json_value(value: object) -> object:
    """Convert a `tomllib` value into a JSON-serializable structure."""
    if isinstance(value, (datetime.date, datetime.time)):
        return value.isoformat()
    if isinstance(value, float) and not math.isfinite(value):
        return str(value)
    if isinstance(value, list):
        return [_to_json_value(item) for item in value]
    if isinstance(value, dict):
        return {str(k): _to_json_value(v) for k, v in value.items()}
    return value


def _toml_string(text: str) -> str:
    r"""Format *text* as a TOML 1.0 basic string, escaping DEL (`\x7f`)."""
    return json.dumps(text, ensure_ascii=False).replace("\x7f", "\\u007f")


def _toml_key(key: str) -> str:
    """Format one TOML key: bare when safe, otherwise a JSON-quoted basic string."""
    if _BARE_KEY.fullmatch(key):
        return key
    return _toml_string(key)


def _format_date(value: object, path: str) -> str:
    """Validate and format a `YYYY-MM-DD` string as an unquoted TOML local date."""
    if not isinstance(value, str) or _ISO_DATE.fullmatch(value) is None:
        raise ValueError(f"{path} must be an ISO date (YYYY-MM-DD)")
    try:
        datetime.date.fromisoformat(value)
    except ValueError:
        raise ValueError(f"{path} is not a valid calendar date") from None
    return value


def _format_scalar(value: object, path: str, date_paths: frozenset[str]) -> str:
    """Format a TOML scalar or inline array value."""
    if path in date_paths:
        return _format_date(value, path)
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float):
        if math.isnan(value) or math.isinf(value):
            raise ValueError(f"{path} must be a finite number")
        return repr(value)
    if isinstance(value, str):
        return _toml_string(value)
    if isinstance(value, list):
        items = [_format_scalar(item, path, date_paths) for item in value]
        return "[" + ", ".join(items) + "]"
    raise ValueError(f"{path} holds an unsupported value")


def _is_table_array(value: object) -> bool:
    """Whether *value* is a non-empty list of mappings rendered as `[[...]]`."""
    return (
        isinstance(value, list)
        and len(value) > 0
        and all(isinstance(item, Mapping) for item in value)
    )


def _render_table(
    table: Mapping[str, object],
    prefix: tuple[str, ...],
    date_paths: frozenset[str],
    lines: list[str],
) -> None:
    """Append TOML lines for *table* at dotted *prefix*."""
    scalars: list[tuple[str, object]] = []
    subtables: list[tuple[str, Mapping[str, object]]] = []
    arrays: list[tuple[str, list[Mapping[str, object]]]] = []
    for key, value in table.items():
        if isinstance(value, Mapping):
            subtables.append((key, value))
        elif _is_table_array(value):
            arrays.append((key, cast(list[Mapping[str, object]], value)))
        else:
            scalars.append((key, value))
    if prefix:
        header = ".".join(_toml_key(part) for part in prefix)
        lines.append(f"[{header}]")
    for key, value in scalars:
        dotted = ".".join((*prefix, key))
        lines.append(f"{_toml_key(key)} = {_format_scalar(value, dotted, date_paths)}")
    for key, subtable in subtables:
        if lines:
            lines.append("")
        _render_table(subtable, (*prefix, key), date_paths, lines)
    for key, entries in arrays:
        header = ".".join(_toml_key(part) for part in (*prefix, key))
        for entry in entries:
            if lines:
                lines.append("")
            lines.append(f"[[{header}]]")
            for item_key, item_value in entry.items():
                dotted = ".".join((*prefix, key, item_key))
                formatted = _format_scalar(item_value, dotted, date_paths)
                lines.append(f"{_toml_key(item_key)} = {formatted}")


def _skip_basic_string(text: str, pos: int, *, multiline: bool) -> int:
    """Advance past a TOML basic string starting after its opening delimiter."""
    end = len(text)
    while pos < end:
        ch = text[pos]
        if not multiline and ch in "\n\r":
            return pos + 1
        if ch == "\\":
            if not multiline and pos + 1 < end and text[pos + 1] in "\n\r":
                return pos + 2
            pos += 2
        elif multiline and text.startswith('"""', pos):
            while pos + 3 < end and text[pos + 3] == '"':
                pos += 1
            return pos + 3
        elif not multiline and ch == '"':
            return pos + 1
        else:
            pos += 1
    return end


def _skip_literal_string(text: str, pos: int, *, multiline: bool) -> int:
    """Advance past a TOML literal string starting after its opening delimiter."""
    end = len(text)
    if multiline:
        idx = text.find("'''", pos)
        if idx == -1:
            return end
        while idx + 3 < end and text[idx + 3] == "'":
            idx += 1
        return idx + 3
    while pos < end:
        if text[pos] in "'\n\r":
            return pos + 1
        pos += 1
    return end


def has_toml_comments(text: str) -> bool:
    """Whether *text* contains any TOML `#` comment outside quoted strings."""
    pos = 0
    end = len(text)
    while pos < end:
        if text.startswith('"""', pos):
            pos = _skip_basic_string(text, pos + 3, multiline=True)
        elif text.startswith("'''", pos):
            pos = _skip_literal_string(text, pos + 3, multiline=True)
        elif text[pos] == '"':
            pos = _skip_basic_string(text, pos + 1, multiline=False)
        elif text[pos] == "'":
            pos = _skip_literal_string(text, pos + 1, multiline=False)
        elif text[pos] == "#":
            return True
        else:
            pos += 1
    return False


def render_toml(config: Mapping[str, object], *, date_paths: frozenset[str]) -> str:
    """Render *config* into clean, deterministic TOML text with a trailing newline."""
    lines: list[str] = []
    _render_table(config, (), date_paths, lines)
    return "\n".join(lines) + "\n"


def _read_name(body: Mapping[str, object]) -> ConfigName:
    """Read and validate the `name` field (`rules`, `overrides`, or `export`)."""
    raw = rl_lines.read_choice(body, "name", CONFIG_NAMES)
    return cast(ConfigName, raw)


def _open(
    request: rl_request.Request, allowed: frozenset[str]
) -> tuple[rl_project.Project, ConfigName]:
    """Open the project and validate `name` for a config action."""
    rl_lines.check_fields(request.action, request.body, allowed)
    folder = rl_request.read_folder(request.body.get("folder"))
    return rl_project.open_project(folder), _read_name(request.body)


def read_config(request: rl_request.Request) -> rl_envelope.Answer:
    """Read `rules.toml`, `overrides.toml`, or `export.toml` into a structured dict plus loader status."""
    project, name = _open(request, frozenset({"folder", "name"}))
    path = project.folder / rl_toml.toml_file(name)
    if not path.exists() and not path.is_symlink():
        return rl_envelope.Answer(
            exit=rl_envelope.EXIT_OK,
            report="",
            result={
                "exists": False,
                "valid": False,
                "error": None,
                "config": None,
                "has_comments": False,
            },
        )
    resolved = rl_project.inside_project(project, rl_toml.toml_file(name))
    data = rl_toml.read_bounded_bytes(resolved)
    if isinstance(data, str):
        raise RequestError(f"{rl_toml.toml_file(name)}: {data}")
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        raise RequestError(f"{rl_toml.toml_file(name)} is not UTF-8") from None
    comments = has_toml_comments(text)
    try:
        parsed = tomllib.loads(text)
    except (tomllib.TOMLDecodeError, ValueError, RecursionError) as exc:
        return rl_envelope.Answer(
            exit=rl_envelope.EXIT_OK,
            report="",
            result={
                "exists": True,
                "valid": False,
                "error": rl_bounds.bounded_reason(str(exc)),
                "config": None,
                "has_comments": comments,
            },
        )
    error = rl_toml.validate_toml(name, text)
    return rl_envelope.Answer(
        exit=rl_envelope.EXIT_OK,
        report="",
        result={
            "exists": True,
            "valid": error is None,
            "error": None if error is None else rl_bounds.bounded_reason(error),
            "config": _to_json_value(parsed),
            "has_comments": comments,
        },
    )


def save_config(request: rl_request.Request) -> rl_envelope.Answer:
    """Render, validate, and atomically save `rules.toml`, `overrides.toml`, or `export.toml`."""
    project, name = _open(request, frozenset({"folder", "name", "config"}))
    config = request.body.get("config")
    if not isinstance(config, Mapping):
        raise RequestError("config must be a JSON object")
    filename = rl_toml.toml_file(name)
    target = rl_project.inside_project(project, filename)
    try:
        toml_text = render_toml(config, date_paths=_DATE_PATHS[name])
    except ValueError as exc:
        return rl_envelope.refused(str(exc), lambda cut: {"ok": False, "error": cut})
    error = rl_toml.validate_toml(name, toml_text)
    if error is not None:
        return rl_envelope.refused(error, lambda cut: {"ok": False, "error": cut})
    survey_write.write_atomic(target, toml_text)
    return rl_envelope.Answer(
        exit=rl_envelope.EXIT_OK,
        report=f"saved {filename}\n",
        result={
            "ok": True,
            "inputs": rl_project.project_reply(project)["inputs"],
        },
    )


#: The handler of each config action.
ACTIONS: Mapping[str, rl_request.Handler] = MappingProxyType(
    {
        "read-config": read_config,
        "save-config": save_config,
    }
)
