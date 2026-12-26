"""rl_runs: the run actions (survey, parse, resolve, export), and each stage's command line.

A run calls the tool's own `main(argv)` in this process, with its standard
output and error captured (`run_tool`), so the reply's `report` is exactly what
a terminal run prints, and its exit code is the tool's. Exit 1 means something
different in each tool, so `rl_stages.OUTCOME` maps each tool's exits into the one word
the page reads. The structured fields come from the files the run wrote
(`rl_results`), and each run records its stage in `project.json`: its outcome,
when, and the digest of the one TOML it read.

`ACTIONS` maps each run action's name to its handler, and `COMMAND_LINES` each
run's name to the builder of its argv (`rl_lines`), which the core
`command-line` action answers with, so the line shown is the line run.
"""

from __future__ import annotations

import contextlib
import hashlib
import importlib.util
import io
import json
import os
import sys
import unicodedata
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass
from importlib.machinery import ModuleSpec
from pathlib import Path
from types import MappingProxyType, ModuleType

import parse_output
import retrolog_resolve
import rl_bounds
import rl_envelope
import rl_errors
import rl_lines
import rl_project
import rl_request
import rl_results
import rl_rounds
import rl_stages
import rl_token
import rl_toml
import rl_tools
import survey_write

#: The keyword arguments each tool's `main` is called with: none in use. The
#: tools' own seams (resolve's fetch, the converters) default to the real ones;
#: the tests replace them here, and only here.
SEAMS: Mapping[str, Mapping[str, object]] = MappingProxyType({})

#: The exits after which a tool has written its output.
WROTE = frozenset({0, 1})

#: The exits a tool's `main` may give; any other reads as not run.
_EXITS = frozenset(
    {rl_envelope.EXIT_OK, rl_envelope.EXIT_ITEMS, rl_envelope.EXIT_REFUSED}
)

#: The exit a run is given when the tool could not be run at all.
_EXIT_UNRUN = rl_envelope.EXIT_REFUSED


@dataclass(frozen=True)
class ToolRun:
    """One tool run: its exit code, and its standard output and error as printed."""

    exit: int
    stdout: str
    stderr: str

    @property
    def report(self) -> str:
        """The reply's report: standard output, then standard error, verbatim."""
        return self.stdout + self.stderr


def outcome_of(tool: str, exit_code: int) -> str:
    """The page's word for `tool`'s exit code."""
    return rl_stages.OUTCOME.get(tool, {}).get(exit_code, "refused")


def _exec_module(spec: ModuleSpec, module: ModuleType) -> None:
    """Run a tool's entry module: its own path setup and imports."""
    if spec.loader is None:  # pragma: no cover - a .py file's spec always has one
        raise ImportError(f"no loader for {spec.name}")
    spec.loader.exec_module(module)


def tool_module(tool: str) -> ModuleType:
    """The tool's entry module, loaded once by its file and kept by its own name.

    A tool that fails to load (python-docx missing, say) is not kept, so the
    next run tries again rather than meeting half a module.
    """
    loaded = sys.modules.get(tool)
    if loaded is not None:
        return loaded
    script = rl_tools.tool_script(tool)
    spec = (
        None if script is None else importlib.util.spec_from_file_location(tool, script)
    )
    if spec is None:
        raise ImportError(f"there is no tool {tool}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[tool] = module
    try:
        _exec_module(spec, module)
    except BaseException:
        del sys.modules[tool]
        raise
    return module


def _exit_code(value: object) -> int:
    """A `main` return or `SystemExit` code as an envelope exit: 0, 1, or 2."""
    if value is None:
        return 0
    if isinstance(value, int) and not isinstance(value, bool) and value in _EXITS:
        return value
    return _EXIT_UNRUN


def _call_main(tool: str, argv: Sequence[str]) -> int:
    """`tool`'s `main(argv)`, with argv[0] its own script so its messages name it."""
    script = rl_tools.tool_script(tool)
    sys.argv = [str(script) if script else f"{tool}.py", *argv]
    try:
        module = tool_module(tool)
        return _exit_code(module.main(list(argv), **SEAMS.get(tool, {})))
    except SystemExit as stop:
        return _exit_code(stop.code)
    except Exception as error:  # noqa: BLE001 - any failure is the run's exit 2
        name = Path(sys.argv[0]).name
        reason = survey_write.describe_error(error)
        print(f"{name}: could not run: {reason}", file=sys.stderr)
        return _EXIT_UNRUN


def run_tool(tool: str, argv: list[str]) -> ToolRun:
    """Run `tool`'s `main(argv)` in this process; never raises.

    argparse's refusals (SystemExit) and any exception become exit 2, the
    exception named by its class and reason only, since its message may carry a
    path. `sys.argv` is restored afterward.
    """
    stdout, stderr = io.StringIO(), io.StringIO()
    saved = sys.argv
    try:
        with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            code = _call_main(tool, argv)
    finally:
        sys.argv = saved
    return ToolRun(exit=code, stdout=stdout.getvalue(), stderr=stderr.getvalue())


#: One input a fingerprint covers: its name from its own root, and its path.
Input = tuple[str, Path]


def fingerprint(inputs: Sequence[Input]) -> str:
    r"""The SHA-256 of sorted lines, one per input: its SHA-256, a space, its name.

    Each line is `<sha256 hex> <name as a JSON string>\n`; the name is JSON so a
    name holding a newline or a space cannot be mistaken for another line.
    Sorted, so the order the inputs are listed in does not matter. The name is
    the input's place from its own root (`rl_runs.export_inputs`), so two inputs
    swapping their bytes change it, as does any one input's bytes changing.
    """
    lines = sorted(
        f"{rl_project.file_sha256(path)} {json.dumps(name)}\n" for name, path in inputs
    )
    return hashlib.sha256("".join(lines).encode("ascii")).hexdigest()


def _resolved_csvs(folder: Path, medium: str) -> list[Input]:
    """The resolved CSVs of `medium` in `folder`, by parse's own name pattern."""
    if not folder.is_dir():
        return []
    # Files only, as the export tool's own reader takes them: a folder of that
    # name is not read, so it is not hashed either.
    return sorted(
        (f"resolved/{path.name}", path)
        for path in folder.iterdir()
        if (match := parse_output.CSV_NAME.fullmatch(path.name))
        and match.group(1) == medium
        and path.is_file()
    )


#: The account export's name in a fingerprint: the file itself, or a folder's root.
_ACCOUNT_NAME = "account"


def account_inputs(account: Path) -> list[Input]:
    """The account export's files: the file itself, or every file of a folder.

    A file is named `account`, so renaming a download does not change it; a
    folder's files are named `account/<path inside it>`. Finder's `.DS_Store`
    and AppleDouble `._*` files (`rl_project.is_ignored`) are left out, since merely
    opening the folder writes them.
    """
    if not account.is_dir():
        return [(_ACCOUNT_NAME, account)]
    return sorted(
        (f"{_ACCOUNT_NAME}/{path.relative_to(account).as_posix()}", path)
        for path in account.rglob("*")
        if path.is_file() and not rl_project.is_ignored(path.name)
    )


def export_inputs(project: rl_project.Project, service: str) -> list[Input]:
    """What an export of `service` reads: its resolved CSVs, the config, the account."""
    medium = rl_lines.SERVICES[service]
    resolved = rl_lines.output_dir(project, rl_lines.RESOLVED_DIRS[medium])
    return [
        *_resolved_csvs(resolved, medium),
        ("export.toml", rl_lines.output_dir(project, "export.toml")),
        *account_inputs(rl_lines.account_path(project, service)),
    ]


def open_for_run(
    request: rl_request.Request, allowed: frozenset[str]
) -> rl_project.Project:
    """The request's project, once its fields are ones the action reads."""
    rl_lines.check_fields(request.action, request.body, allowed)
    project = rl_project.open_project(
        rl_request.read_folder(request.body.get("folder"))
    )
    rl_stages.check_stage_room(project)
    return project


def run_answer(
    run: ToolRun,
    outcome: str,
    fields: Mapping[str, object],
    warnings: tuple[str, ...] = (),
) -> rl_envelope.Answer:
    """A run's answer: the tool's exit and report (within its budget), outcome, fields."""
    report, cut = rl_bounds.bounded_report(run.report)
    return rl_envelope.Answer(
        exit=run.exit,
        report=report,
        result={"exit": run.exit, "outcome": outcome, **fields},
        warnings=(*warnings, *cut),
    )


def _staged_run(
    project: rl_project.Project,
    line: rl_request.ToolLine,
    stage: tuple[str, str | None],
    read: tuple[rl_results.Reader, str],
) -> rl_envelope.Answer:
    """Run `line`, read its fields when it wrote, and record `stage` (key, input)."""
    key, toml = stage
    inputs = None if toml is None else rl_project.input_digest(project, toml)
    run = run_tool(line.tool, list(line.argv))
    outcome = outcome_of(line.tool, run.exit)
    reader, folder = read
    out = rl_lines.output_dir(project, folder)
    fields = reader(out, folder) if run.exit in WROTE else {}
    project = rl_stages.record_stage(project, key, outcome, inputs)
    return run_answer(run, outcome, {**fields, **rl_rounds.project_reply(project)})


_FOLDER = frozenset({"folder"})


def run_survey(request: rl_request.Request) -> rl_envelope.Answer:
    """`retrolog_survey` into `survey/`: its counts and `report.md`."""
    project = open_for_run(request, _FOLDER)
    line = rl_lines.survey_line(project, request.body)
    return _staged_run(
        project, line, ("survey", None), (rl_results.survey_fields, rl_lines.SURVEY_DIR)
    )


def toml_refusal(
    project: rl_project.Project, name: rl_toml.TomlName
) -> rl_envelope.Answer | None:
    """Refuse a run before it starts when `project`'s `<name>.toml` fails validation."""
    error = rl_toml.check_project_toml(project.folder, name)
    if error is None:
        return None
    filename = str(rl_toml.toml_file(name))
    return rl_envelope.refused(
        f"{filename}: {error}",
        lambda cut: {
            "exit": rl_envelope.EXIT_REFUSED,
            "outcome": "refused",
            "toml_error": {"file": filename, "error": cut},
            **rl_rounds.project_reply(project),
        },
    )


def run_parse(request: rl_request.Request) -> rl_envelope.Answer:
    """`retrolog_parse` into `parsed/`: its review kinds and items."""
    project = open_for_run(request, _FOLDER)
    refusal = toml_refusal(project, "rules")
    if refusal is not None:
        return refusal
    line = rl_lines.parse_line(project, request.body)
    return _staged_run(
        project,
        line,
        ("parse", "rules.toml"),
        (rl_results.parse_fields, rl_lines.PARSED_DIR),
    )


#: Where resolve's token file is, as its own default names it: never expanded,
#: so no reply carries the home folder's path.
_TOKEN_FILE = retrolog_resolve.DEFAULT_TOKEN_FILE


def token_refusal() -> str | None:
    """Why a film resolve may not start, pointing to Settings / TMDb token sheet; or None.

    Judged by `stat` alone (`rl_token`): the token itself is never read.
    """
    path = rl_token.default_token_path()
    if rl_token.token_is_symlink(path):
        return (
            f"resolve's film run needs the TMDb token file {_TOKEN_FILE}: "
            "it is a symbolic link. Open Settings -> TMDb token (or click Fix TMDb "
            "token beside Run) to remove or replace it safely. Books resolve without it.\n"
        )
    status = rl_token.token_status(path)
    if status.present and status.mode_ok:
        return None
    reason = status.reason or "there is no token file"
    return (
        f"resolve's film run needs the TMDb token file {_TOKEN_FILE}: {reason}.\n"
        "Open Settings -> TMDb token (or click Set / Fix TMDb token beside Run) "
        "to save the token or tighten permissions to mode 0600 (0400 is also accepted). "
        "Books resolve without it.\n"
    )


def _read_contact(project: rl_project.Project) -> str | None:
    """Validate optional `resolve.contact` for `RETROLOG_CONTACT`."""
    raw = project.resolve.get(rl_lines.CONTACT_KEY)
    if raw is None or raw == "":
        return None
    if not isinstance(raw, str) or any(
        unicodedata.category(ch) in ("Cc", "Cf") for ch in raw
    ):
        raise rl_errors.RequestError(
            "project: resolve.contact must be a single line with no control characters"
        )
    return raw.strip() or None


@contextlib.contextmanager
def _contact_env(contact: str | None) -> Iterator[None]:
    """Temporarily set `RETROLOG_CONTACT` when running `retrolog_resolve`."""
    if contact is None:
        yield
        return
    previous = os.environ.get("RETROLOG_CONTACT")
    os.environ["RETROLOG_CONTACT"] = contact
    try:
        yield
    finally:
        if previous is None:
            os.environ.pop("RETROLOG_CONTACT", None)
        else:
            os.environ["RETROLOG_CONTACT"] = previous


def run_resolve(request: rl_request.Request) -> rl_envelope.Answer:
    """`retrolog_resolve` for one medium; film runs need a token unless `--cache-only`."""
    allowed = frozenset({"folder", "medium", "refresh", "cache_only"})
    project = open_for_run(request, allowed)
    medium = rl_lines.read_choice(request.body, "medium", rl_lines.MEDIA)
    contact = _read_contact(project)
    rl_lines.read_optional_bool(request.body, "refresh")
    cache_only = rl_lines.read_optional_bool(request.body, "cache_only")
    refusal = token_refusal() if medium == "film" and not cache_only else None
    if refusal is not None:
        return rl_envelope.refused(
            refusal.rstrip("\n"),
            lambda _: {
                "exit": rl_envelope.EXIT_REFUSED,
                "outcome": "refused",
                **rl_rounds.project_reply(project),
            },
        )
    toml_error = toml_refusal(project, "overrides")
    if toml_error is not None:
        return toml_error
    line = rl_lines.resolve_line(project, request.body)
    stage = (f"resolve-{medium}", "overrides.toml")
    read = (rl_results.resolve_fields, rl_lines.RESOLVED_DIRS[medium])
    with _contact_env(contact):
        return _staged_run(project, line, stage, read)


#: The handler of each run action.
ACTIONS: Mapping[str, rl_request.Handler] = MappingProxyType(
    {
        "run-survey": run_survey,
        "run-parse": run_parse,
        "run-resolve": run_resolve,
    }
)

#: The command-line builder of each run, by the run action's name, and of the
#: three copyable lines whose in-app actions are `run-probe`, `run-restore`,
#: and `run-review-page`.
COMMAND_LINES: Mapping[str, rl_request.CommandLine] = MappingProxyType(
    {
        "run-survey": rl_lines.survey_line,
        "run-parse": rl_lines.parse_line,
        "run-resolve": rl_lines.resolve_line,
        "run-export": rl_lines.export_line,
        # Shown beside the in-app probe and restore actions for Letterboxd rounds.
        "probe": rl_lines.probe_line,
        "restore": rl_lines.restore_line,
        # Shown beside the in-app review-page generator for large reviews.
        "review-page": rl_lines.review_page_line,
    }
)
