#!/usr/bin/env python3
"""retrolog_init: write commented starter rules.toml and export.toml into a folder.

Copies the invented, commented example configs shipped beside ``retrolog_parse`` and
``retrolog_export`` into ``--out`` (creating missing parent directories after verifying
the target lies outside any git work tree). Existing files are left untouched and the
command exits 1 unless ``--force`` is passed.

Entry point assumptions: run as a script by Python 3.12 or later with the repository
layout intact, where ``retrolog_bootstrap``, ``retrolog_survey``, ``retrolog_parse``,
and ``retrolog_export`` sit beside this folder.
"""

from __future__ import annotations

import argparse
import math
import os
import sys
from collections.abc import Sequence
from pathlib import Path
from typing import Final

# The shared libraries go on sys.path through the project's one bootstrap, in the
# retrolog_bootstrap folder beside this tool's own.
sys.path.append(str(Path(__file__).resolve().parents[1] / "retrolog_bootstrap"))
import retrolog_bootstrap  # noqa: E402 - after the sys.path append above

retrolog_bootstrap.add_shared("stdio_utf8", "help_formatter")

import help_formatter  # noqa: E402 - after the bootstrap above
import stdio_utf8  # noqa: E402 - after the bootstrap above

_HERE: Final = Path(__file__).resolve().parent
_TOOLS: Final = _HERE.parent
sys.path.insert(0, str(_TOOLS / "retrolog_survey" / "src"))

import survey_guard  # noqa: E402 - after inserting retrolog_survey/src above
import survey_write  # noqa: E402 - after inserting retrolog_survey/src above

#: Starter config templates read from the sibling tools' sample folders.
RULES_EXAMPLE: Final = _TOOLS / "retrolog_parse" / "samples" / "rules.example.toml"
EXPORT_EXAMPLE: Final = _TOOLS / "retrolog_export" / "samples" / "export.example.toml"
_TEMPLATES: Final = (
    ("rules.toml", RULES_EXAMPLE),
    ("export.toml", EXPORT_EXAMPLE),
)

#: Exit codes documented in ``--help`` and ``retrolog_init.md``.
EXIT_WRITTEN: Final = 0
EXIT_EXISTS: Final = 1
EXIT_REFUSED: Final = 2
_DEFAULT_TIMEOUT_SECONDS: Final = 30.0
_MAX_TIMEOUT_SECONDS: Final = 3600.0


def _seconds(value: str) -> float:
    """Parse a positive, finite timeout in seconds up to 3600."""
    try:
        parsed = float(value)
    except ValueError:
        raise argparse.ArgumentTypeError(
            f"not a positive number of seconds: {value!r}"
        ) from None
    if not math.isfinite(parsed) or parsed <= 0 or parsed > _MAX_TIMEOUT_SECONDS:
        raise argparse.ArgumentTypeError(
            f"not a positive number of seconds up to {_MAX_TIMEOUT_SECONDS:g}: {value!r}"
        )
    return parsed


def build_parser() -> argparse.ArgumentParser:
    """Build the command-line parser with named options only."""
    parser = stdio_utf8.EscapingArgumentParser(
        prog=os.path.basename(sys.argv[0]),
        description=(
            "Write commented starter rules.toml and export.toml files into --out "
            "(created if missing, refused inside a git work tree)."
        ),
        epilog=(
            "Prerequisites: none. Run this before editing rules.toml and export.toml "
            "for a new Retrolog work folder.\n\n"
            "Exit codes:\n"
            "  0  both starter files were written; stdout lists one path per line\n"
            "  1  rules.toml or export.toml already exists and --force was not given; "
            "nothing was written\n"
            "  2  bad arguments, --out inside a git work tree or not a directory, "
            "or a file/directory could not be created or written\n"
        ),
        formatter_class=help_formatter.RawNoneHidingFormatter,
    )
    parser.add_argument(
        "--out",
        type=Path,
        required=True,
        metavar="DIR",
        help="Target folder for rules.toml and export.toml (created if missing; "
        "refused inside a git work tree).",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        default=None,
        help="Overwrite existing rules.toml or export.toml files.",
    )
    parser.add_argument(
        "--timeout",
        type=_seconds,
        default=_DEFAULT_TIMEOUT_SECONDS,
        metavar="SECONDS",
        help="Seconds allowed for the git work-tree check.",
    )
    return parser


def _fail(message: str) -> int:
    """Print *message* to stderr and return :data:`EXIT_REFUSED`."""
    print(f"{os.path.basename(sys.argv[0])}: {message}", file=sys.stderr)
    return EXIT_REFUSED


def run(args: argparse.Namespace) -> int:
    """Validate *args*, check the work-tree guard, and write both starter configs."""
    out: Path = args.out
    if out.exists() and not out.is_dir():
        return _fail(f"--out exists and is not a directory: {out}")
    try:
        survey_guard.check_outside_work_tree(
            out, run_git=survey_guard.real_git, timeout=args.timeout
        )
    except survey_guard.OutRefused as exc:
        return _fail(str(exc))
    targets: list[tuple[Path, bytes]] = []
    for name, template in _TEMPLATES:
        try:
            targets.append((out / name, template.read_bytes()))
        except OSError as exc:
            return _fail(
                f"could not read {template}: {survey_write.describe_error(exc)}"
            )
    existing = [path for path, _data in targets if os.path.lexists(path)]
    if existing and not args.force:
        prog = os.path.basename(sys.argv[0])
        for path in existing:
            print(f"{prog}: {path} already exists", file=sys.stderr)
        print(
            f"{prog}: nothing was written; pass --force to overwrite",
            file=sys.stderr,
        )
        return EXIT_EXISTS
    try:
        out.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        return _fail(f"could not create {out}: {survey_write.describe_error(exc)}")
    for path, data in targets:
        try:
            survey_write.write_atomic_bytes(path, data)
        except OSError as exc:
            return _fail(f"could not write {path}: {survey_write.describe_error(exc)}")
        print(path, file=sys.stdout)
    return EXIT_WRITTEN


def main(argv: Sequence[str] | None = None) -> int:
    """CLI entry point; returns the exit code."""
    stdio_utf8.force_utf8_streams(sys.stdout, sys.stderr)
    return run(build_parser().parse_args(argv))


if __name__ == "__main__":  # pragma: no cover - CLI entry point
    raise SystemExit(main())
