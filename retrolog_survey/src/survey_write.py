"""Write an output file atomically, and describe a failure without naming its path.

`write_atomic_bytes` and `write_atomic` replace a file so that a reader sees the old
file or the new one, never part of either, and so that a crash or a power loss after
they return cannot leave the name pointing at bytes never written out; `describe_error` turns an exception into a
``Class: reason`` string that holds no path. They use the standard library only, so
retrolog_resolve, which imports this module directly, needs nothing the survey's .docx
reader does; `survey_report` re-exports all three for its own importers.
"""

from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path

if sys.platform == "win32":  # pragma: only-on win32

    def _full_sync(descriptor: int) -> bool:
        """False: Windows has no full flush, and its `os.fsync` is FlushFileBuffers."""
        return False

    def _sync_folder(folder: Path) -> None:
        """Nothing: Windows cannot open a folder to sync it, and NTFS journals renames."""

else:  # pragma: only-on posix
    import fcntl

    #: macOS's flush to the disk itself: its `fsync` stops at the drive's cache.
    _FULL_SYNC = getattr(fcntl, "F_FULLFSYNC", None)

    def _full_sync(descriptor: int) -> bool:
        """Ask for the full flush; False where the platform or the filesystem lacks it.

        A filesystem without it (a network share, say) refuses it with an OSError,
        and then the plain fsync is the most it offers.
        """
        if _FULL_SYNC is None:
            return False
        try:
            fcntl.fcntl(descriptor, _FULL_SYNC)
        except OSError:
            return False
        return True

    def _sync_folder(folder: Path) -> None:
        """Sync `folder`, so a rename inside it is on the disk too."""
        descriptor = os.open(folder, os.O_RDONLY)
        try:
            _sync(descriptor)
        finally:
            os.close(descriptor)


def _sync(descriptor: int) -> None:
    """Push the open file's data to the disk: the full flush where it exists, else fsync."""
    if not _full_sync(descriptor):
        os.fsync(descriptor)


def sync_fd(descriptor: int) -> None:
    """Flush an open descriptor to durable storage (`F_FULLFSYNC` on macOS, else fsync)."""
    _sync(descriptor)


def sync_folder(folder: Path) -> None:
    """Flush directory entry changes in *folder* to durable storage on POSIX."""
    _sync_folder(folder)


def describe_error(error: Exception) -> str:
    """``Class: reason`` for a report, never a path.

    An OSError's message embeds the path it failed on, so only its ``strerror`` is
    kept; the survey's and its callers' own exceptions carry no path by construction.
    """
    reason = error.strerror if isinstance(error, OSError) else str(error)
    name = type(error).__name__
    return f"{name}: {reason}" if reason else name


def write_atomic_bytes(path: Path, data: bytes) -> None:
    """Write ``data`` to ``path`` through a temporary file in the same directory.

    ``os.replace`` swaps the finished file in, so a reader sees the old file or the
    new one, never part of either; it also replaces a link at ``path`` rather than
    writing through it. The temporary file is flushed and synced before the rename,
    and the folder after it, so neither the bytes nor the rename can be lost to a
    crash once this returns. On failure the temporary file is removed.
    """
    descriptor, temporary = tempfile.mkstemp(
        dir=path.parent, prefix=f".{path.name}.", suffix=".tmp"
    )
    try:
        with os.fdopen(descriptor, "wb") as handle:
            handle.write(data)
            handle.flush()
            _sync(handle.fileno())
        os.replace(temporary, path)
        _sync_folder(path.parent)
    except BaseException:
        Path(temporary).unlink(missing_ok=True)
        raise


def write_atomic(path: Path, text: str) -> None:
    r"""Write ``text`` as UTF-8 to ``path`` atomically (see `write_atomic_bytes`).

    A file name that is not valid UTF-8 reaches a report as a relative path holding
    surrogate escapes, which UTF-8 cannot encode; ``backslashreplace`` writes each as
    a visible ``\udcXX`` escape rather than failing the whole report on one name.
    """
    write_atomic_bytes(path, text.encode("utf-8", errors="backslashreplace"))
