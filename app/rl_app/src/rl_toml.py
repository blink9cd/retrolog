"""rl_toml: TOML validation by the tools' own loaders, in memory and on disk.

`rules.toml` is parse's, `overrides.toml` is resolve's, and `export.toml` is
export's. Each file is checked by the very loader its tool runs
(`parse_rules.load_rules`, `resolve_overrides.load_overrides`, and
`export_config.load_config`, each given the text's bytes), so the message the
page shows is the one a run would print, naming the key at fault.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
from pathlib import Path
from types import MappingProxyType
from typing import Literal, get_args

import export_config
import parse_checks
import parse_rules
import resolve_overrides
import rl_errors
import rl_files
import rl_project
import survey_write

#: A TOML config's name: its file is `<name>.toml`.
TomlName = Literal["rules", "overrides", "export"]

#: Every TOML config, in the order the pipeline uses them.
TOML_NAMES: tuple[TomlName, ...] = get_args(TomlName)

#: The largest TOML validated, in bytes. A reply carries one whole text,
#: which ASCII escaping can grow up to sixfold, under the app's 1 MiB reply cap.
MAX_TOML_BYTES = 160 * 1024

#: Each TOML's loader: the tool's own, given the file's bytes.
_LOADERS: Mapping[str, Callable[[bytes], object]] = MappingProxyType(
    {
        "rules": parse_rules.load_rules,
        "overrides": resolve_overrides.load_overrides,
        "export": export_config.load_config,
    }
)

#: What the loaders raise for a file they refuse, each naming the key at fault.
_LOADER_ERRORS = (
    parse_checks.RulesError,
    resolve_overrides.OverridesError,
    export_config.ConfigError,
)


def toml_file(name: TomlName) -> Path:
    """The config's file name in the project folder."""
    return Path(f"{name}.toml")


def _oversize(size: int) -> str:
    """The refusal for a text past `MAX_TOML_BYTES`."""
    return f"the text is {size} bytes, over the {MAX_TOML_BYTES} bytes allowed"


def validate_toml(name: TomlName, text: str) -> str | None:
    """The tool's loader message for `text` as `<name>.toml`, or None when it loads.

    A lone surrogate is passed through as the bytes it stands for, so the loader,
    not an encoding error here, says the text is not UTF-8.
    """
    data = text.encode("utf-8", errors="surrogatepass")
    if len(data) > MAX_TOML_BYTES:
        return _oversize(len(data))
    try:
        _LOADERS[name](data)
    except _LOADER_ERRORS as exc:
        return str(exc)
    return None


def _read_bounded_bytes(path: Path) -> bytes | str:
    """Open `path` without following a final link, verify it is regular, and read bounded bytes."""
    try:
        data = rl_files.read_regular_bounded(path, MAX_TOML_BYTES + 1)
    except rl_files.NotRegularFileError:
        return "is not a regular file"
    except OSError as exc:
        return survey_write.describe_error(exc)
    if len(data) > MAX_TOML_BYTES:
        return _oversize(len(data))
    return data


def check_project_toml(folder: Path, name: TomlName) -> str | None:
    """Validate `<folder>/<name>.toml` on disk; return an error string or None.

    When the file does not exist and is not a symlink, returns None so the
    caller's missing-file path handles it (and optional `overrides.toml` can be
    absent). Otherwise verifies it resolves inside `folder`, is a regular file,
    is within `MAX_TOML_BYTES`, is valid UTF-8, and passes `validate_toml`.
    """
    path = folder / toml_file(name)
    if not path.exists() and not path.is_symlink():
        return None
    try:
        root = rl_project.resolved_path(folder)
        resolved = rl_project.resolved_path(path)
    except rl_errors.PathRefused as exc:
        return str(exc)
    if resolved != root and root not in resolved.parents:
        return "resolves outside the project folder"
    data = _read_bounded_bytes(resolved)
    if isinstance(data, str):
        return data
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        return "is not UTF-8"
    return validate_toml(name, text)
