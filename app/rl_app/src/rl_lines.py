"""rl_lines: each run's command line, built from `project.json` and the run's own fields.

A run action and the core `command-line` action share these builders, so the line
the page shows is exactly the argv the run passes to the tool's `main`. Each
output folder is the project layout's fixed one (`survey/`, `parsed/`,
`resolved-films/`, `resolved-books/`, `export/<service>/...`), checked to resolve
inside the project folder. The lists folder and an account export are only read,
so they may lie anywhere.

A setting in `project.json` passes on as the tool's own option, in its
`--option=value` form, so a value that starts with a dash is read as a value and
never as another option. Only the settings named here pass; any other key is
refused, so a misspelled one is noticed rather than silently dropped. Each
value's range is the tool's to judge when it runs.
"""

from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from pathlib import Path
from types import MappingProxyType

import rl_errors
import rl_json
import rl_project
import rl_request

RequestError = rl_errors.RequestError

#: The project layout's output folders, relative to the project folder.
SURVEY_DIR = "survey"
PARSED_DIR = "parsed"
RESOLVED_DIRS: Mapping[str, str] = MappingProxyType(
    {"film": "resolved-films", "book": "resolved-books"}
)
EXPORT_DIR = "export"

#: A test film's own folder under `export/letterboxd/`: never a numbered round.
TEST_FILM_DIR = "test-film"

#: The two media a resolve run takes, one at a time.
MEDIA = ("film", "book")

#: Each service an export writes for, and the medium it reads.
SERVICES: Mapping[str, str] = MappingProxyType(
    {"letterboxd": "film", "goodreads": "book"}
)

#: An export run's modes, and the flag each adds to the tool's argv.
EXPORT_MODES: Mapping[str, tuple[str, ...]] = MappingProxyType(
    {"dry-run": ("--dry-run",), "round": (), "test-film": ("--test-film",)}
)

#: A numbered round's folder name: at least three digits, as `round-001`.
ROUND_NAME = re.compile(r"round-([0-9]{3,9})")
_ROUND_WIDTH = 3

#: The settings each `project.json` section passes on as a valued option.
_VALUE_OPTIONS: Mapping[str, Mapping[str, str]] = MappingProxyType(
    {
        "survey": {"group_depth": "--group-depth", "samples": "--samples"},
        "resolve": {
            "directors": "--directors",
            "vote_ratio": "--vote-ratio",
            "vote_floor": "--vote-floor",
        },
        "export": {"rows_per_file": "--rows-per-file", "max_bytes": "--max-bytes"},
    }
)

#: The settings that pass on as an on/off pair of switches.
_SWITCHES: Mapping[str, Mapping[str, tuple[str, str]]] = MappingProxyType(
    {"resolve": {"research": ("--research", "--no-research")}}
)

#: An export section's one key that is not an option: the account export's path.
_ACCOUNT = "account"


def read_choice(fields: Mapping[str, object], key: str, choices: Sequence[str]) -> str:
    """`fields[key]`, which must be one of `choices`."""
    value = fields.get(key)
    if not isinstance(value, str) or value not in choices:
        raise RequestError(f"{key} must be one of {', '.join(choices)}")
    return value


def check_fields(
    action: str, body: Mapping[str, object], allowed: frozenset[str]
) -> None:
    """RequestError naming the first field of `body` that `action` does not read."""
    unknown = sorted(set(body) - allowed)
    if unknown:
        raise RequestError(
            f"{action} does not read the field {rl_json.shown(unknown[0])}"
        )


def _value_text(where: str, value: object) -> str:
    """A setting's value as option text: a number or text, never a switch or list."""
    if isinstance(value, bool) or not isinstance(value, (int, float, str)):
        raise RequestError(f"project: {where} must be a number or text")
    return str(value)


def _setting(section: str, key: str, value: object, label: str) -> str:
    """One setting as its option; `label` names its section in a refusal."""
    where = f"{label}.{key}"
    option = _VALUE_OPTIONS.get(section, {}).get(key)
    if option is not None:
        return f"{option}={_value_text(where, value)}"
    switch = _SWITCHES.get(section, {}).get(key)
    if switch is None:
        raise RequestError(f"project: {where} is not a setting the app passes on")
    if not isinstance(value, bool):
        raise RequestError(f"project: {where} must be true or false")
    return switch[0] if value else switch[1]


def setting_options(
    section: str, settings: Mapping[str, object], label: str | None = None
) -> list[str]:
    """Each setting of `section` as its option, in key order, so a line is stable.

    `label` is how a refusal names the section (`export.letterboxd`), when it is
    not the section's own name.
    """
    shown = section if label is None else label
    return [_setting(section, key, settings[key], shown) for key in sorted(settings)]


def _excludes(project: rl_project.Project) -> list[str]:
    """The project's exclude patterns, each as its own `--exclude=` option."""
    return [f"--exclude={pattern}" for pattern in project.excludes]


def output_dir(project: rl_project.Project, name: str | Path) -> Path:
    """An output path inside the project folder, resolved; PathRefused otherwise."""
    return rl_project.inside_project(project, Path(name))


def _lists(project: rl_project.Project) -> str:
    """The lists folder, which survey and parse read; RequestError before one is chosen."""
    lists = rl_project.lists_path(project)
    if lists is None:
        raise RequestError("choose the lists folder before running survey or parse")
    return str(lists)


def survey_line(
    project: rl_project.Project, fields: Mapping[str, object]
) -> rl_request.ToolLine:
    """`retrolog_survey` from the lists into `survey/`."""
    argv = [
        "--path",
        _lists(project),
        "--out",
        str(output_dir(project, SURVEY_DIR)),
        *_excludes(project),
        *setting_options("survey", project.survey),
    ]
    return rl_request.ToolLine(tool="retrolog_survey", argv=tuple(argv))


def parse_line(
    project: rl_project.Project, fields: Mapping[str, object]
) -> rl_request.ToolLine:
    """`retrolog_parse` from the lists, by `rules.toml`, into `parsed/`."""
    argv = [
        "--path",
        _lists(project),
        "--rules",
        str(output_dir(project, "rules.toml")),
        "--out",
        str(output_dir(project, PARSED_DIR)),
        *_excludes(project),
    ]
    return rl_request.ToolLine(tool="retrolog_parse", argv=tuple(argv))


def resolve_line(
    project: rl_project.Project, fields: Mapping[str, object]
) -> rl_request.ToolLine:
    """`retrolog_resolve` for one medium, with `--overrides` once the file exists."""
    medium = read_choice(fields, "medium", MEDIA)
    overrides = output_dir(project, "overrides.toml")
    argv = [
        "--parsed",
        str(output_dir(project, PARSED_DIR)),
        "--out",
        str(output_dir(project, RESOLVED_DIRS[medium])),
        "--medium",
        medium,
        *(["--overrides", str(overrides)] if overrides.is_file() else []),
        *setting_options("resolve", project.resolve),
    ]
    return rl_request.ToolLine(tool="retrolog_resolve", argv=tuple(argv))


#: The review tool's own page, which holds a review of any size.
REVIEW_PAGE = "review.html"


def review_page_line(
    project: rl_project.Project, fields: Mapping[str, object]
) -> rl_request.ToolLine:
    """`retrolog_review --mode page` for one medium, writing its review's own page.

    That page is where a review too large for the app's pane is reviewed. The app
    shows this line only; it never runs it.
    """
    medium = read_choice(fields, "medium", MEDIA)
    resolved = output_dir(project, RESOLVED_DIRS[medium])
    argv = [
        "--mode",
        "page",
        "--review",
        str(resolved / "review.json"),
        "--out",
        str(resolved / REVIEW_PAGE),
    ]
    return rl_request.ToolLine(tool="retrolog_review", argv=tuple(argv))


def service_settings(project: rl_project.Project, service: str) -> Mapping[str, object]:
    """The `export.<service>` section of `project.json`: empty until one is set."""
    section = project.export.get(service, {})
    if not isinstance(section, Mapping):
        raise RequestError(f"project: export.{service} must be an object")
    return section


def account_path(project: rl_project.Project, service: str) -> Path:
    """The service's account export, read against the project folder when relative."""
    value = service_settings(project, service).get(_ACCOUNT)
    if value is None:
        raise RequestError(f"choose the {service} account export before exporting")
    if not rl_json.is_text(value):
        raise RequestError(f"project: export.{service}.account must be a path")
    return project.folder / str(value)


def next_round(folder: Path) -> str:
    """The next numbered round's folder name in `folder`: one past the highest there.

    Every entry of a round's name counts, a link (dangling or not) and a file
    included, so the name chosen is never one something already holds.
    """
    numbers = [
        int(match.group(1))
        for entry in (folder.iterdir() if folder.is_dir() else ())
        if (match := ROUND_NAME.fullmatch(entry.name))
    ]
    return f"round-{max(numbers, default=0) + 1:0{_ROUND_WIDTH}d}"


def export_out(project: rl_project.Project, service: str, mode: str) -> Path:
    """Where an export run writes: the test film's folder, or the next round's.

    A dry run names the next round's folder too, so it checks the very `--out`
    the round will write; it writes nothing there, not even the folder.
    """
    folder = output_dir(project, Path(EXPORT_DIR) / service)
    name = TEST_FILM_DIR if mode == "test-film" else next_round(folder)
    # The whole path is confined, its last part too: the reused test-film
    # folder could be a link leading out of the project.
    return output_dir(project, Path(EXPORT_DIR) / service / name)


def export_line(
    project: rl_project.Project, fields: Mapping[str, object]
) -> rl_request.ToolLine:
    """`retrolog_export` for one service, in one mode."""
    service = read_choice(fields, "service", tuple(SERVICES))
    mode = read_choice(fields, "mode", tuple(EXPORT_MODES))
    settings = service_settings(project, service)
    options = {key: value for key, value in settings.items() if key != _ACCOUNT}
    argv = [
        "--service",
        service,
        "--resolved",
        str(output_dir(project, RESOLVED_DIRS[SERVICES[service]])),
        "--account",
        str(account_path(project, service)),
        "--config",
        str(output_dir(project, "export.toml")),
        "--out",
        str(export_out(project, service, mode)),
        *setting_options("export", options, f"export.{service}"),
        *EXPORT_MODES[mode],
    ]
    return rl_request.ToolLine(tool="retrolog_export", argv=tuple(argv))


#: Probe's report and cache, beside the Letterboxd rounds: never inside a round
#: folder, which probe refuses as its `--files`.
_PROBE_REPORT = "probe-{round}.md"
_PROBE_CACHE = "probe-cache.json"

#: Restore's output folder, which it reuses through its own marker.
RESTORE_DIR = "restore"


def read_round_name(value: object) -> str:
    """`value` as a numbered round's folder name such as `round-001`; refused otherwise.

    The one check of a round's name: the probe line and both handover actions
    read it here.
    """
    if not isinstance(value, str) or not ROUND_NAME.fullmatch(value):
        raise RequestError("round must be a round's folder name, such as round-001")
    return value


def probe_line(
    project: rl_project.Project, fields: Mapping[str, object]
) -> rl_request.ToolLine:
    """`retrolog_probe` on one Letterboxd round's import files: shown, never run.

    Its report is named for the round, so each round has its own; probe refuses
    an existing report, which the operator removes to probe a round again. The
    cache is shared, so a rerun asks only about ids not yet settled.
    """
    name = read_round_name(fields.get("round"))
    letterboxd = Path(EXPORT_DIR) / "letterboxd"
    argv = [
        "--files",
        str(output_dir(project, letterboxd / name)),
        "--out",
        str(output_dir(project, letterboxd / _PROBE_REPORT.format(round=name))),
        "--cache",
        str(output_dir(project, letterboxd / _PROBE_CACHE)),
    ]
    return rl_request.ToolLine(tool="retrolog_probe", argv=tuple(argv))


def _backup_path(project: rl_project.Project, fields: Mapping[str, object]) -> Path:
    """The operator's backup account export, read against the project when relative."""
    value = fields.get("backup")
    if not rl_json.is_text(value):
        raise RequestError(
            "choose the backup account export, the one downloaded before the deletion"
        )
    return project.folder / str(value)


def restore_line(
    project: rl_project.Project, fields: Mapping[str, object]
) -> rl_request.ToolLine:
    """`retrolog_restore` after the import: shown, never run.

    `--current` is the Letterboxd account export the project names, the one the
    round was judged on, which restore's run order takes after the deletion;
    `--backup` is the export the operator kept from before it, which the project
    does not hold, so the page names it in `fields`. Both are only read.
    """
    argv = [
        "--backup",
        str(_backup_path(project, fields)),
        "--current",
        str(account_path(project, "letterboxd")),
        "--out",
        str(output_dir(project, Path(EXPORT_DIR) / "letterboxd" / RESTORE_DIR)),
    ]
    return rl_request.ToolLine(tool="retrolog_restore", argv=tuple(argv))
