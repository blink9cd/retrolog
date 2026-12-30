"""rl_tools: where the retrolog tools are, and their modules put on `sys.path`.

The backend imports the tools rather than running them as children: their
loaders, their output guard, their atomic writer, and resolve's own token-file
default. The project is found by searching upward from this file for the
tools' bootstrap, a search rather than a fixed depth, so the app keeps working
wherever the project is moved. Importing this module does the path setup the
tools' own entry points do: the shared libraries through `retrolog_bootstrap`,
then each tool's `src/` and resolve's entry folder, inserted first.
"""

from __future__ import annotations

import sys
from pathlib import Path

#: The tools' bootstrap, relative to the project root: the marker the search looks for.
_BOOTSTRAP = Path("retrolog_bootstrap") / "retrolog_bootstrap.py"


def find_project(start: Path) -> Path:
    """The nearest folder above `start` holding the tools' bootstrap.

    Raises SystemExit naming the file when none does: the backend cannot run
    without the tools it drives.
    """
    for folder in start.parents:
        if (folder / _BOOTSTRAP).is_file():
            return folder
    raise SystemExit(f"{Path(__file__).name}: no {_BOOTSTRAP.as_posix()} above {start}")


#: The retrolog project this backend belongs to, and its tools folder (the repo root).
PROJECT = find_project(Path(__file__).resolve())
TOOLS = PROJECT

#: The tools' own invented example TOMLs a new project starts from.
RULES_EXAMPLE = TOOLS / "retrolog_parse" / "samples" / "rules.example.toml"
EXPORT_EXAMPLE = TOOLS / "retrolog_export" / "samples" / "export.example.toml"

#: The folders whose modules the backend imports by bare name: each loader's
#: tool, the survey's guard and writer, the review tool's reader and picks, and
#: resolve's entry for its token default.
SOURCE_DIRS = (
    TOOLS / "retrolog_parse" / "src",
    TOOLS / "retrolog_resolve" / "src",
    TOOLS / "retrolog_export" / "src",
    TOOLS / "retrolog_survey" / "src",
    TOOLS / "retrolog_review" / "src",
    TOOLS / "retrolog_probe" / "src",
    TOOLS / "retrolog_resolve",
)

# The shared libraries go on sys.path through the project's one bootstrap, as
# every tool's entry point does it.
_BOOTSTRAP_DIR = TOOLS / "retrolog_bootstrap"
_BOOTSTRAP_FILE = (_BOOTSTRAP_DIR / "retrolog_bootstrap.py").resolve()
sys.path.append(str(_BOOTSTRAP_DIR))
import retrolog_bootstrap  # noqa: E402 - after the sys.path append above

if (
    retrolog_bootstrap.__file__ is None
    or Path(retrolog_bootstrap.__file__).resolve() != _BOOTSTRAP_FILE
):  # pragma: no cover - defensive guard against a shadowed retrolog_bootstrap on sys.path
    raise SystemExit(
        f"{Path(__file__).name}: retrolog_bootstrap resolved to "
        f"{retrolog_bootstrap.__file__!r}, not {_BOOTSTRAP_FILE}"
    )

retrolog_bootstrap.add_shared("stdio_utf8")
sys.path[:0] = [str(folder) for folder in SOURCE_DIRS if str(folder) not in sys.path]


def tool_script(tool: str) -> Path | None:
    """The entry point of the tool named `tool`, or None when there is none."""
    script = TOOLS / tool / f"{tool}.py"
    return script if script.is_file() else None
