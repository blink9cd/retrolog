"""rl_files: bounded, regular-file-only opens shared across backend modules.

Every request, lock, review, TOML, and result read uses this helper so opening
a path never follows a final symlink (on POSIX via `O_NOFOLLOW`), never blocks
on a FIFO (`O_NONBLOCK`), and verifies `fstat` reports a regular file before
reading or locking.
"""

from __future__ import annotations

import os
import stat
import sys
from pathlib import Path
from typing import BinaryIO

# An `if`, not a module-level assert: mypy checks this file once per platform
# (win32, linux, and darwin), and an assert would hide every name below it.
if sys.platform == "win32":  # pragma: only-on win32
    NO_FOLLOW = 0  # pragma: only-on win32
    NON_BLOCK = 0  # pragma: only-on win32
else:  # pragma: only-on posix
    #: Refuse a link swapped in as the final path component after resolution.
    NO_FOLLOW = os.O_NOFOLLOW
    #: Avoid blocking when opening a FIFO before `fstat` rejects it.
    NON_BLOCK = os.O_NONBLOCK


class NotRegularFileError(OSError):
    """Raised when an opened path is not a regular file."""


def open_regular_fd(
    path: Path, flags: int, mode: int = 0o600, *, follow_symlinks: bool = False
) -> int:
    """Open `path` without blocking, optionally refusing final symlinks, and verify regular."""
    open_flags = flags | NON_BLOCK | (0 if follow_symlinks else NO_FOLLOW)
    try:
        descriptor = os.open(path, open_flags, mode)
    except PermissionError:
        if path.is_dir():  # pragma: only-on win32
            raise NotRegularFileError("is not a regular file") from None
        raise
    try:
        is_regular = stat.S_ISREG(os.fstat(descriptor).st_mode)
    except BaseException:
        os.close(descriptor)
        raise
    if not is_regular:
        os.close(descriptor)
        raise NotRegularFileError("is not a regular file")
    return descriptor


def open_regular_read(path: Path, *, follow_symlinks: bool = False) -> BinaryIO:
    """Open `path` read-only as a verified regular file."""
    descriptor = open_regular_fd(path, os.O_RDONLY, follow_symlinks=follow_symlinks)
    try:
        return os.fdopen(descriptor, "rb")
    except BaseException:
        os.close(descriptor)
        raise


def read_regular_bounded(
    path: Path, max_bytes: int, *, follow_symlinks: bool = False
) -> bytes:
    """Read at most `max_bytes` from `path`, verifying it is a regular file."""
    with open_regular_read(path, follow_symlinks=follow_symlinks) as stream:
        return stream.read(max_bytes)
