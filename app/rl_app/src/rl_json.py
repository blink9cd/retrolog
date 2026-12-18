"""rl_json: untrusted JSON text read into one object, and the one writer of JSON records.

Both JSON inputs the backend reads (a request from the page, and a project
folder's `project.json`) come through here, because `json.loads` fails in more
ways than `json.JSONDecodeError` names: an over-long integer literal raises a
plain `ValueError`, and deep nesting raises `RecursionError`. Three things that
parse are refused as well: `NaN` and the infinities (not JSON, and not
writable back as JSON), a key written twice in one object (Python keeps the
last silently), and nesting deeper than `MAX_DEPTH`, which would otherwise
parse here and overflow the stack later, when the value is written back out.

`write_json` is how every JSON record the backend keeps is written (a run's
`round.json` and `dry-run.json`, the review's picks and answers): atomically,
with its folder made, indented, as UTF-8.
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from pathlib import Path
from typing import NoReturn

import rl_errors
import survey_write

#: The deepest a value may nest, counting every object and array on the way down.
#: `project.json` needs four (the file, `ticks`, a service, its ticks); the
#: margin leaves room for a later schema without letting a stack overflow in.
MAX_DEPTH = 32

#: Characters of a key or value a refusal quotes before cutting it.
SHOWN_MAX_CHARS = 60


def shown(value: str) -> str:
    """`value` as a refusal quotes it: its `repr`, cut after `SHOWN_MAX_CHARS` characters.

    `repr` writes every control character as an escape, so the quote is safe to
    print whatever the value holds.
    """
    text = repr(value)
    if len(text) <= SHOWN_MAX_CHARS:
        return text
    return f"{text[:SHOWN_MAX_CHARS]}... ({len(value)} characters)"


def is_text(value: object) -> bool:
    """Whether `value` is non-empty text a file and an argv can both carry.

    A NUL cannot travel in an argv or a path, and a lone surrogate cannot be
    encoded as UTF-8, so neither can reach `project.json` or a command line.
    """
    if not isinstance(value, str) or not value or "\x00" in value:
        return False
    try:
        value.encode("utf-8")
    except UnicodeEncodeError:
        return False
    return True


def _refuse_constant(name: str) -> NoReturn:
    """`parse_constant` hook: `NaN`, `Infinity`, and `-Infinity` are not JSON."""
    raise ValueError(f"{name} is not a JSON value")


def _unique_keys(pairs: list[tuple[str, object]]) -> dict[str, object]:
    """`object_pairs_hook`: an object, refusing a key it writes twice."""
    result: dict[str, object] = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"the key {shown(key)} is written twice in one object")
        result[key] = value
    return result


def _children(value: object) -> Iterator[object]:
    """The members of an object or an array; nothing for any other value."""
    if isinstance(value, dict):
        yield from value.values()
    elif isinstance(value, list):
        yield from value


def _deeper_than(value: object, limit: int) -> bool:
    """Whether `value` nests more than `limit` objects and arrays deep.

    Iterative, so the check itself cannot overflow the stack it guards.
    """
    stack = [(value, 1 if isinstance(value, (dict, list)) else 0)]
    while stack:
        current, depth = stack.pop()
        if depth > limit:
            return True
        stack.extend(
            (child, depth + 1 if isinstance(child, (dict, list)) else depth)
            for child in _children(current)
        )
    return False


def loads_object(text: str, what: str) -> dict[str, object]:
    """`text` as one JSON object, or RequestError naming `what` and the fault."""
    try:
        value = json.loads(
            text, object_pairs_hook=_unique_keys, parse_constant=_refuse_constant
        )
    except (ValueError, RecursionError) as exc:
        raise rl_errors.RequestError(f"{what} is not valid JSON: {exc}") from None
    if not isinstance(value, dict):
        raise rl_errors.RequestError(f"{what} must be a JSON object")
    if _deeper_than(value, MAX_DEPTH):
        raise rl_errors.RequestError(
            f"{what} is not valid JSON: it nests more than {MAX_DEPTH} levels deep"
        )
    return value


def write_json(path: Path, value: object) -> bytes:
    """Write `value` as JSON to `path` atomically, making its folder; the bytes written."""
    try:
        data = f"{json.dumps(value, indent=2, ensure_ascii=False)}\n".encode()
    except UnicodeEncodeError:
        raise rl_errors.RequestError(
            "JSON content cannot be encoded as UTF-8"
        ) from None
    path.parent.mkdir(parents=True, exist_ok=True)
    survey_write.write_atomic_bytes(path, data)
    return data
