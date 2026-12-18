#!/usr/bin/env python3
"""The Retrolog Dock app: check its manifest, and install or remove it.

The entry point of the app's folder. Building, signing, installing, and removing the app
are `page_app_kit`'s, and what the app shows and runs is the manifest beside this file
(``retrolog.page-app.json``): the page under ``web/`` with the review tool's page
scripts, the two drawings under ``icon/``, and the backend ``rl_app/rl_app.py`` each
action runs. This file adds one step of its own: before an install it asks the backend,
run by the interpreter the app will bake in, whether that interpreter imports python-docx
and lxml (the backend's ``probe-interpreter`` action), and refuses the install when it
does not, since the survey and parse stages would then fail at every run.

Importing it puts the kit, and the bounded-subprocess library the probe runs through, on
``sys.path``, each found by searching upward from this file, so the app keeps working
wherever the project is moved; the kit puts its own sibling libraries on ``sys.path`` in
turn.

Entry point assumptions: run as a script by Python 3.12 or later, with the project's
folder layout intact; ``app.md`` beside it covers installing and using the app.
"""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Final, NoReturn, Protocol

#: The shared libraries the entry runs: the kit that builds and installs page apps, and
#: the bounded subprocess run the interpreter probe goes through.
_KIT: Final = "page_app_kit"
_BOUNDED_RUN: Final = "bounded_run"
#: The exit code when the entry could not run at all, or refused, the kit's own refusal.
EXIT_COULD_NOT_RUN: Final = 2


def _stop(message: str) -> NoReturn:
    """Print *message* as one stderr line naming this file, and exit could-not-run."""
    print(f"{Path(__file__).name}: {message}", file=sys.stderr)
    raise SystemExit(EXIT_COULD_NOT_RUN)


def find_library(start: Path, name: str) -> Path:
    """The nearest folder above *start* holding the shared library *name*.

    Checks ``utilities/<name>`` and then ``<name>`` under each ancestor folder. Exits 2
    with one stderr line naming the library when neither is found: the app cannot be
    checked or installed without the kit.
    """
    for ancestor in start.parents:
        for folder in (ancestor / "utilities" / name, ancestor / name):
            if (folder / f"{name}.py").is_file():
                return folder
    _stop(f"no {name} library above {start}")


def require_found(module_file: str | None, folder: Path, name: str) -> None:
    """Exit 2 unless the module *name* was loaded from *folder*, where the search found it.

    Each library joins the end of ``sys.path``, so the standard library stays ahead of a
    folder an upward search matched, but a same-named module earlier on the path would
    then load in its place. This makes that a refusal instead of a run of the wrong code.
    """
    if module_file is None or Path(module_file).resolve().parent != folder.resolve():
        _stop(f"another {name} earlier on sys.path shadows the one at {folder}")


#: Each library's folder, found by searching upward from this file.
_KIT_DIR: Final = find_library(Path(__file__).resolve(), _KIT)
_BOUNDED_RUN_DIR: Final = find_library(Path(__file__).resolve(), _BOUNDED_RUN)
sys.path += [str(_KIT_DIR), str(_BOUNDED_RUN_DIR)]

import bounded_run  # noqa: E402 - import follows the sys.path bootstrap above
import page_app_kit  # noqa: E402 - same bootstrap
import stdio_utf8  # noqa: E402 - on sys.path once page_app_kit is imported

require_found(page_app_kit.__file__, _KIT_DIR, _KIT)
require_found(bounded_run.__file__, _BOUNDED_RUN_DIR, _BOUNDED_RUN)

_HERE: Final = Path(__file__).resolve().parent
#: The app's manifest: its name, icons, web root, and the actions the page may ask for.
MANIFEST: Final = _HERE / "retrolog.page-app.json"
#: The backend every action runs, and the one the probe asks.
BACKEND: Final = _HERE / "rl_app" / "rl_app.py"
#: The backend's action that imports python-docx and lxml for real.
PROBE_ACTION: Final = "probe-interpreter"
#: How long the probe may take: a cold first import of lxml can take seconds, never this.
PROBE_TIMEOUT_SECONDS: Final = 60
#: The reasons given when the backend's answer does not carry one of its own.
NOT_AN_ANSWER: Final = "the backend did not answer with one JSON object"
NO_REASON_GIVEN: Final = "the backend did not report the libraries importable"

_PROBE_HELP: Final = """
interpreter probe: install-app first runs the backend's probe-interpreter action
with the interpreter --python names (this one unless given), and refuses the install,
exit 2, unless that interpreter imports python-docx and lxml, which the survey and
parse stages need.
"""


class Runner(Protocol):
    """The bounded subprocess run the probe goes through: argv and a time limit in."""

    def __call__(
        self, argv: Sequence[str], *, timeout: float
    ) -> subprocess.CompletedProcess[str]:
        """Run *argv* to completion within *timeout* seconds, capturing text output."""
        ...  # pragma: no cover - a protocol's signature has no body to run


def _last_line(text: str) -> str:
    """The last non-blank line of *text*, stripped; empty when there is none."""
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    return lines[-1] if lines else ""


def read_probe_reply(done: subprocess.CompletedProcess[str]) -> str | None:
    """Why the finished probe *done* fails, or ``None`` when the interpreter passes.

    The backend exits 0 whenever it answered, with the action's own exit inside its
    reply; only a reply whose ``exit`` is 0 and whose ``result.ok`` is true passes.
    """
    if done.returncode != 0:
        tail = _last_line(done.stderr)
        exited = f"the backend exited {done.returncode}"
        return f"{exited}: {tail}" if tail else exited
    try:
        reply = json.loads(done.stdout)
    except ValueError:
        return NOT_AN_ANSWER
    if not isinstance(reply, dict):
        return NOT_AN_ANSWER
    result = reply.get("result")
    if reply.get("exit") == 0 and isinstance(result, dict) and result.get("ok") is True:
        return None
    return _last_line(str(reply.get("report", ""))) or NO_REASON_GIVEN


def probe_interpreter(
    python: Path, runner: Runner = bounded_run.run_bounded
) -> str | None:
    """Why *python* cannot run every stage, or ``None`` when it can.

    Runs the backend's probe with *python* in isolated mode (``-I``: no ``PYTHONPATH``
    and no user site folder, closer to the app's own launch than this shell's), with an
    empty request file in a private temporary folder.
    """
    with tempfile.TemporaryDirectory() as scratch:
        request = Path(scratch) / "request.json"
        request.write_text("{}", encoding="utf-8", newline="\n")
        argv = [
            str(python),
            "-I",
            str(BACKEND),
            "--action",
            PROBE_ACTION,
            "--request",
            str(request),
        ]
        try:
            done = runner(argv, timeout=PROBE_TIMEOUT_SECONDS)
        except subprocess.TimeoutExpired:
            return f"no answer in {PROBE_TIMEOUT_SECONDS} seconds"
        except OSError as error:
            return f"could not run it: {error.strerror or error}"
    return read_probe_reply(done)


def run_kit(argv: Sequence[str]) -> int:
    """The kit's own entry for this app's manifest; its exit code."""
    return page_app_kit.main(list(argv), manifest=MANIFEST, entry=Path(__file__))


def run(
    argv: Sequence[str],
    *,
    probe: Callable[[Path], str | None] = probe_interpreter,
    kit_main: Callable[[Sequence[str]], int] = run_kit,
) -> int:
    """Run one ``--mode``: probe the interpreter before an install, then the kit.

    The options are read with the kit's own parser, so ``--help`` and a usage error
    are the kit's, and the interpreter probed is the one the kit would bake in.
    """
    stdio_utf8.force_utf8_streams(sys.stdout, sys.stderr)
    parser = page_app_kit.build_parser(None, direct=False)
    parser.epilog = f"{parser.epilog}{_PROBE_HELP}"
    args = parser.parse_args(list(argv))
    if args.mode == page_app_kit.INSTALL_APP:
        python = args.python or Path(sys.executable)
        reason = probe(python)
        if reason is not None:
            print(
                f"{Path(__file__).name}: refused --python {python}: {reason}; "
                "the app needs Python 3.12 or later with python-docx and lxml",
                file=sys.stderr,
            )
            return EXIT_COULD_NOT_RUN
    return kit_main(argv)


if __name__ == "__main__":  # pragma: no cover - the script's direct entry point
    sys.exit(run(sys.argv[1:]))
