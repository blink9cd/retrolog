"""rl_project: a project folder, its `project.json`, and where the app may write.

A project folder holds `project.json` (schema 1: the lists folder, the survey's
excludes, each stage's settings, the operator's ticks, and each stage's last
run), the three TOMLs, and one output folder per stage. A folder already laid
out by hand, holding any of the tools' own files, is adopted on open: it opens
with every default and gains `project.json` the first time it is saved.

Two rules guard every project folder, at create, open, and save: it is refused
inside a git work tree (the tools' own guard, `survey_guard`) and inside the
lists folder. And every write lands inside it, checked on the resolved path, so
a `..` part, an absolute path elsewhere, and a link leading out are refused alike.
"""

from __future__ import annotations

import hashlib
import json
import os
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from types import MappingProxyType

import rl_bounds
import rl_errors
import rl_files
import rl_json
import rl_tools
import survey_guard
import survey_write

#: The project file's name in a project folder.
PROJECT_FILE = "project.json"

#: The one schema this version reads and writes.
SCHEMA = 1

#: The largest project, measured as a reply carries it (ASCII JSON, `rl_bounds`):
#: settings, ticks, and stages are a few kilobytes, and every reply carrying the
#: project must stay under the app's reply cap.
MAX_PROJECT_BYTES = rl_bounds.PROJECT_BUDGET

#: The most of `project.json` read from disk: the file is indented and keeps
#: non-ASCII text unescaped, so its bytes are not the reply's; this only stops a
#: huge file being read before the real check, on the parsed content.
MAX_PROJECT_FILE_BYTES = 4 * MAX_PROJECT_BYTES

#: Seconds the git work-tree question may take, as the tools allow it.
GIT_TIMEOUT = 15.0

#: The sections that each hold one JSON object, in the order the file lists them.
SECTIONS = ("survey", "resolve", "export", "ticks", "stages")

#: Every key `project.json` may hold.
_KEYS = frozenset({"schema", "lists", "excludes", *SECTIONS})

#: Entries any one of which marks a folder as the tools' own, laid out as the
#: app lays it out or as the tools' README lays out its working folder.
ADOPT_ENTRIES = frozenset(
    {
        "rules.toml",
        "overrides.toml",
        "export.toml",
        "handovers.json",
        "survey",
        "parsed",
        "resolved",
        "resolved-films",
        "resolved-books",
        "review",
        "export",
        "exported",
        "exported-books",
        "account",
        "goodreads",
        "restore",
    }
)

#: Entries that leave a folder empty for New project, and that no fingerprint
#: hashes: Finder writes `.DS_Store` into any folder merely opened in it.
IGNORED_ENTRIES = frozenset({".DS_Store"})

#: The prefix of macOS's AppleDouble files (`._<name>`), which a copy to a volume
#: without extended attributes writes beside each file: ignored like `.DS_Store`.
APPLE_DOUBLE_PREFIX = "._"


def is_ignored(name: str) -> bool:
    """Whether an entry named `name` is the system's litter, never the operator's file."""
    return name in IGNORED_ENTRIES or name.startswith(APPLE_DOUBLE_PREFIX)


#: Spaces per level in `project.json`, so a person can read and diff it.
_INDENT = 2

#: The TOMLs whose digests every reply carrying the project reports, read at reply
#: time and never stored: the page compares them with each stage's `inputs`.
INPUT_FILES = ("rules.toml", "overrides.toml", "export.toml")

#: Bytes hashed at a time, so a large file is never held whole.
_HASH_CHUNK = 1 << 16


@dataclass(frozen=True)
class Project:
    """One project: its folder and the settings `project.json` holds.

    `lists` is the text as written (relative to `folder`, or absolute), or None
    before one is chosen; `lists_path` resolves it. Each section is the JSON
    object as read: its values are the tools' to judge, when a run passes them on.
    `adopted` is true for a folder opened without a `project.json`.
    """

    folder: Path
    lists: str | None = None
    excludes: tuple[str, ...] = ()
    survey: Mapping[str, object] = MappingProxyType({})
    resolve: Mapping[str, object] = MappingProxyType({})
    export: Mapping[str, object] = MappingProxyType({})
    ticks: Mapping[str, object] = MappingProxyType({})
    stages: Mapping[str, object] = MappingProxyType({})
    adopted: bool = False


def read_lists(value: object) -> str | None:
    """`lists`: null (not chosen yet), or non-empty path text."""
    if value is None:
        return None
    if not rl_json.is_text(value):
        raise rl_errors.RequestError("project: lists must be null or a non-empty path")
    return str(value)


def _excludes(value: object) -> tuple[str, ...]:
    """`excludes`: a list of non-empty glob patterns."""
    if not isinstance(value, list) or not all(rl_json.is_text(item) for item in value):
        raise rl_errors.RequestError("project: excludes must be a list of patterns")
    return tuple(str(item) for item in value)


def _section(name: str, value: object) -> Mapping[str, object]:
    """One section: a JSON object, kept read-only."""
    if not isinstance(value, dict):
        raise rl_errors.RequestError(f"project: {name} must be an object")
    return MappingProxyType(dict(value))


def project_from_json(folder: Path, value: object) -> Project:
    """The project `value` describes for `folder`, or RequestError naming the fault."""
    if not isinstance(value, dict):
        raise rl_errors.RequestError("project: must be a JSON object")
    unknown = sorted(set(value) - _KEYS)
    if unknown:
        raise rl_errors.RequestError(
            f"project: unknown key {rl_json.shown(unknown[0])}"
        )
    schema = value.get("schema")
    if type(schema) is not int or schema != SCHEMA:
        raise rl_errors.RequestError(f"project: schema must be {SCHEMA}")
    return Project(
        folder=folder,
        lists=read_lists(value.get("lists")),
        excludes=_excludes(value.get("excludes", [])),
        survey=_section("survey", value.get("survey", {})),
        resolve=_section("resolve", value.get("resolve", {})),
        export=_section("export", value.get("export", {})),
        ticks=_section("ticks", value.get("ticks", {})),
        stages=_section("stages", value.get("stages", {})),
    )


def project_to_json(project: Project) -> dict[str, object]:
    """`project` as `project.json` holds it, and as a reply carries it."""
    return {
        "schema": SCHEMA,
        "lists": project.lists,
        "excludes": list(project.excludes),
        **{name: dict(getattr(project, name)) for name in SECTIONS},
    }


def lists_path(project: Project) -> Path | None:
    """The lists folder: `lists` read against the project folder, or None when unset."""
    return None if project.lists is None else project.folder / project.lists


#: What resolving a path can raise: a permission error, or, before Python 3.13,
#: RuntimeError for a symbolic-link loop (the tools' guard treats both alike).
_RESOLVE_ERRORS = (OSError, RuntimeError)


def resolved_path(path: Path) -> Path:
    """`path` resolved, or PathRefused naming no path when it cannot be.

    Both errors carry the path in their message, so neither is passed on.
    """
    try:
        return path.resolve()
    except _RESOLVE_ERRORS:
        raise rl_errors.PathRefused(
            "cannot resolve the path: a link loop or a location that cannot be read"
        ) from None


def inside_project(project: Project, path: Path) -> Path:
    """`path` resolved, or PathRefused when it resolves outside the project folder.

    A relative `path` is read against the folder. Both sides are resolved
    first, so a link is judged by where it leads, never by its name.
    """
    root = resolved_path(project.folder)
    resolved = resolved_path(root / path)
    if resolved != root and root not in resolved.parents:
        raise rl_errors.PathRefused(
            f"{path} resolves outside the project folder {root}, "
            "and the app writes only inside it"
        )
    return resolved


def _names_lists(path: Path, lists: Path) -> bool:
    """Whether `path`, or a folder above it, is the lists folder by file identity.

    A case-insensitive volume (the macOS default) lets two spellings name one
    folder, so the resolved strings alone can miss it.
    """
    for candidate in (path, *path.parents):
        if candidate.exists() and os.path.samefile(candidate, lists):
            return True
    return False


def _refuse_inside_lists(folder: Path, lists: Path) -> None:
    """PathRefused when `folder` is the lists folder or lies under it."""
    resolved, resolved_lists = resolved_path(folder), resolved_path(lists)
    under = resolved == resolved_lists or resolved_lists in resolved.parents
    if under or (resolved_lists.is_dir() and _names_lists(resolved, resolved_lists)):
        raise rl_errors.PathRefused(
            f"the project folder {folder} is inside the lists folder, "
            "which the tools only read"
        )


def _refuse_work_tree(folder: Path) -> None:
    """PathRefused when `folder` lies inside a git work tree, by the tools' own guard."""
    try:
        survey_guard.check_outside_work_tree(
            folder, run_git=survey_guard.real_git, timeout=GIT_TIMEOUT
        )
    except survey_guard.OutRefused as exc:
        # The guard's message names the rule and never the path; the reply adds it.
        raise rl_errors.PathRefused(
            f"the project folder {folder} is refused: {exc}"
        ) from None


def check_location(folder: Path, lists: Path | None) -> None:
    """PathRefused when `folder` may not be a project folder: in git, or in the lists."""
    _refuse_work_tree(folder)
    if lists is not None:
        _refuse_inside_lists(folder, lists)


def read_project_file(path: Path) -> object:
    """`project.json`'s parsed value, or RequestError naming the file."""
    try:
        data = rl_files.read_regular_bounded(
            path, MAX_PROJECT_FILE_BYTES + 1, follow_symlinks=False
        )
    except OSError as exc:
        raise rl_errors.RequestError(
            f"could not read {PROJECT_FILE}: {survey_write.describe_error(exc)}"
        ) from None
    if len(data) > MAX_PROJECT_FILE_BYTES:
        raise rl_errors.RequestError(
            f"{PROJECT_FILE} is over {MAX_PROJECT_FILE_BYTES} bytes"
        )
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        raise rl_errors.RequestError(f"{PROJECT_FILE} is not UTF-8") from None
    return rl_json.loads_object(text, PROJECT_FILE)


def _adoptable(folder: Path) -> bool:
    """Whether `folder` holds any of the tools' own files or folders."""
    return any((folder / name).exists() for name in sorted(ADOPT_ENTRIES))


def open_project(folder: Path) -> Project:
    """The project in `folder`: its `project.json`, or a hand-laid folder adopted.

    Nothing is written: an adopted folder gains `project.json` on its first save.
    """
    if not folder.is_dir():
        raise rl_errors.RequestError(f"there is no folder at {folder}")
    root = resolved_path(folder)
    # First, so a folder in a clone is refused for that, whatever it holds.
    _refuse_work_tree(root)
    path = root / PROJECT_FILE
    if path.exists() or path.is_symlink():
        path = inside_project(Project(folder=root), Path(PROJECT_FILE))
        project = project_from_json(root, read_project_file(path))
        check_project_size(project, f"{PROJECT_FILE} is too large to open")
    elif _adoptable(root):
        project = Project(folder=root, adopted=True)
    else:
        raise rl_errors.RequestError(
            f"{folder} is not a retrolog project: it holds no {PROJECT_FILE} "
            "and none of the tools' files"
        )
    lists = lists_path(project)
    if lists is not None:
        _refuse_inside_lists(root, lists)
    return project


def reply_size(project: Project) -> int:
    """The bytes the project takes in a reply: its JSON form, ASCII-escaped."""
    return rl_bounds.encoded_size(project_to_json(project))


def check_project_size(project: Project, what: str) -> None:
    """RequestError, starting `what`, when the project is too large for a reply.

    Measured as the reply carries it, ASCII JSON, where one non-ASCII character
    can take twelve bytes, never by the file's own size.
    """
    size = reply_size(project)
    if size > MAX_PROJECT_BYTES:
        raise rl_errors.RequestError(
            f"{what}: its settings take {size} bytes in a reply, over the "
            f"{MAX_PROJECT_BYTES} the app allows; remove ticks or excludes no "
            "longer needed"
        )


def save_project(project: Project) -> None:
    """Write `project.json` atomically, inside the project folder, if it fits a reply."""
    check_project_size(project, "the project is too large to save")
    path = inside_project(project, Path(PROJECT_FILE))
    text = json.dumps(project_to_json(project), indent=_INDENT, ensure_ascii=False)
    survey_write.write_atomic(path, f"{text}\n")


def _refuse_occupied(folder: Path) -> None:
    """RequestError unless `folder` is missing, or a folder with nothing of its own."""
    if folder.exists() and not folder.is_dir():
        raise rl_errors.RequestError(f"{folder} is not a folder")
    if folder.is_dir() and any(
        not is_ignored(entry.name) for entry in folder.iterdir()
    ):
        raise rl_errors.RequestError(
            f"{folder} is not empty: a new project needs a folder of its own"
        )


def new_project(folder: Path, lists: str | None) -> Project:
    """Lay out a new project in `folder` (new, or empty): `project.json` and two TOMLs.

    `rules.toml` and `export.toml` start as the tools' invented examples, as the
    tools' README starts them; `overrides.toml` waits for the first review Apply.
    """
    _refuse_occupied(folder)
    project = Project(folder=folder, lists=lists)
    check_location(folder, lists_path(project))
    check_project_size(project, "the project is too large to save")
    try:
        folder.mkdir(exist_ok=True)
    except OSError as exc:
        raise rl_errors.RequestError(
            f"could not create the project folder {folder}: "
            f"{survey_write.describe_error(exc)}"
        ) from None
    project = Project(folder=resolved_path(folder), lists=lists)
    for example, name in (
        (rl_tools.RULES_EXAMPLE, "rules.toml"),
        (rl_tools.EXPORT_EXAMPLE, "export.toml"),
    ):
        survey_write.write_atomic_bytes(
            inside_project(project, Path(name)), example.read_bytes()
        )
    save_project(project)
    return project


def file_sha256(path: Path, *, follow_symlinks: bool = True) -> str:
    """The SHA-256 of the verified regular file at `path`, as lowercase hex, read in chunks."""
    digest = hashlib.sha256()
    with rl_files.open_regular_read(path, follow_symlinks=follow_symlinks) as stream:
        for chunk in iter(lambda: stream.read(_HASH_CHUNK), b""):
            digest.update(chunk)
    return digest.hexdigest()


def input_digest(project: Project, name: str) -> str | None:
    """The SHA-256 of one of the project's TOMLs, or None when it is not there.

    A TOML that resolves outside the project folder (a link leading out) has no
    digest either: the app reads only inside the folder, so it reports the file
    as it reports one that is absent, rather than refusing the whole reply.
    """
    candidate = project.folder / name
    if not candidate.is_file():
        return None
    try:
        path = inside_project(project, Path(name))
    except rl_errors.PathRefused:
        return None
    return file_sha256(path)


def project_reply(project: Project) -> dict[str, object]:
    """A project as a reply carries it: `project.json`'s content, and the TOMLs' digests."""
    return {
        "project": project_to_json(project),
        "inputs": {name: input_digest(project, name) for name in INPUT_FILES},
    }
