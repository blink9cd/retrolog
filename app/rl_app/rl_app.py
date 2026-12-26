#!/usr/bin/env python3
"""rl_app: the retrolog tools' JSON backend for the Retrolog Dock app, one action per process.

The Dock app's shell runs `rl_app.py --action NAME --request PATH` once per
action. It reads the one JSON request in PATH, prints exactly one JSON envelope
to stdout, and exits 0 whenever it answered; an action's own exit code travels
inside the envelope. It exits 2, with one stderr line and nothing on stdout,
only when it could not answer: an unreadable or malformed request, or an action
no table serves.

The tools are imported, not run as children of this process: `src/rl_tools.py`
finds the project by searching upward for the tools' bootstrap and puts their
modules on `sys.path`, so the backend keeps working wherever the project is moved.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

# Its own src/ first; importing rl_tools then adds the tools' modules and the
# shared stdio library, through the tools' own bootstrap.
sys.path.insert(0, str(Path(__file__).resolve().parent / "src"))

import rl_tools  # noqa: E402, I001 - first: the path setup every import below needs

import rl_dispatch  # noqa: E402 - after the bootstrap above
import rl_files  # noqa: E402 - same bootstrap
import rl_request  # noqa: E402 - same bootstrap
import stdio_utf8  # noqa: E402 - same bootstrap

#: How diagnostics name this tool on stderr; taken from the file so a rename carries it.
_TOOL_NAME = Path(__file__).name

#: The project the tools were found in; named so the bootstrap import is used.
PROJECT = rl_tools.PROJECT

_EPILOG = """\
Prerequisites: Python 3.12 or later, with python-docx and lxml for the survey and
parse stages, and this file inside the retrolog project (it imports the
tools from the nearest folder above it holding retrolog_bootstrap). Every
write lands inside the project folder the request names. Exit 0: one JSON
envelope on stdout. Exit 2: the request could not be answered, with one line on
stderr."""


def build_parser() -> argparse.ArgumentParser:
    """The two named options: the action, and the request file it reads."""
    parser = argparse.ArgumentParser(
        description="Answer one Dock app action with one JSON envelope on stdout.",
        epilog=_EPILOG,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument(
        "--action",
        required=True,
        help="The action to answer: one any action table serves.",
    )
    parser.add_argument(
        "--request", required=True, type=Path, help="The JSON request file to read."
    )
    return parser


def read_request_file(path: Path) -> bytes:
    """The request file's bytes, at most one past the cap, or RequestError.

    Reading one byte past the cap is enough for the parser to refuse an oversize
    request, without reading the rest of a file of any size.
    """
    try:
        return rl_files.read_regular_bounded(path, rl_request.MAX_REQUEST_BYTES + 1)
    except rl_files.NotRegularFileError:
        raise rl_request.RequestError(f"{path} is not a regular file") from None
    except OSError as exc:
        raise rl_request.RequestError(
            f"could not read the request {path}: {exc}"
        ) from exc


def main(argv: list[str] | None = None) -> int:
    """Answer one action. Returns 0 when answered, 2 when it could not be."""
    # First, before anything is printed: a report may carry accented titles, and
    # a piped stream would otherwise take the locale's code page.
    stdio_utf8.force_utf8_streams(sys.stdout, sys.stderr)
    args = build_parser().parse_args(argv)
    try:
        rl_dispatch.handler_for(args.action)
        request = rl_request.parse_request(read_request_file(args.request), args.action)
    except rl_request.RequestError as exc:
        print(f"{_TOOL_NAME}: {exc}", file=sys.stderr)
        return 2
    print(rl_dispatch.answer(request))
    return 0


if __name__ == "__main__":  # pragma: no cover - CLI entry point
    sys.exit(main())
