"""rl_lock: an exclusive file lock, taken with a timeout, for one read-then-write.

Recording a handover reads `handovers.json`, judges the gates, and replaces the
log by itself plus one record. Two of those at once (two app windows on one
project) would each write back the log they read, and the second would drop
the first's record. `held` takes an exclusive `flock` on a lock file beside the
log for the whole read-judge-write, polling until a deadline rather than
waiting without end, so a stuck holder is reported instead of hanging the app.

The lock uses POSIX `flock` on macOS/Linux and `msvcrt.locking` on Windows,
released automatically when the holder's file descriptor is closed or the
process exits.
"""

from __future__ import annotations

import contextlib
import errno
import os
import sys
import time
from collections.abc import Iterator
from pathlib import Path

import rl_errors
import rl_files
import survey_write

#: Seconds between attempts while another holder has the lock.
_POLL_SECONDS = 0.05

#: The lock file's mode: the operator's own.
_MODE = 0o600

# An `if`, not a module-level assert: mypy checks this file once per platform
# (win32, linux, and darwin), and an assert would hide every name below it.
if sys.platform == "win32":  # pragma: only-on win32
    import msvcrt

    def _try_lock(descriptor: int) -> bool:
        """Lock byte 0 without waiting; False while another open handle holds it."""
        os.lseek(descriptor, 0, os.SEEK_SET)
        try:
            msvcrt.locking(descriptor, msvcrt.LK_NBLCK, 1)
        except OSError as error:
            if error.errno == errno.EACCES:
                return False
            raise  # pragma: no cover - OS I/O failure on an open lock file
        return True

    def _unlock(descriptor: int) -> None:
        """Release the byte `_try_lock` locked before closing."""
        os.lseek(descriptor, 0, os.SEEK_SET)
        msvcrt.locking(descriptor, msvcrt.LK_UNLCK, 1)

else:  # pragma: only-on posix
    import fcntl

    def _try_lock(descriptor: int) -> bool:
        """Take `flock` without waiting; False while another open file holds it."""
        try:
            fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return False
        return True

    def _unlock(descriptor: int) -> None:
        """POSIX releases `flock` when `descriptor` is closed."""
        del descriptor


def _acquire(descriptor: int, timeout: float, busy: str) -> None:
    """Take the lock, polling until `timeout` seconds pass; RequestError(`busy`) then."""
    deadline = time.monotonic() + timeout
    while not _try_lock(descriptor):
        if time.monotonic() >= deadline:
            raise rl_errors.RequestError(busy)
        time.sleep(_POLL_SECONDS)


@contextlib.contextmanager
def held(path: Path, timeout: float, busy: str) -> Iterator[None]:
    """Hold an exclusive lock on `path` (made when missing) for the block.

    `busy` is the refusal given when another holder keeps it past `timeout`
    seconds. Closing the file releases the lock, so it is never left behind.
    """
    if path.is_symlink():
        raise rl_errors.RequestError(
            f"the lock file {path.name} cannot be opened (a link is refused): "
            "symbolic link not followed"
        )
    try:
        descriptor = rl_files.open_regular_fd(path, os.O_RDWR | os.O_CREAT, _MODE)
    except OSError as error:
        # A link or non-regular file planted as the lock file is refused here.
        raise rl_errors.RequestError(
            f"the lock file {path.name} cannot be opened (a link is refused): "
            f"{survey_write.describe_error(error)}"
        ) from None
    locked = False
    try:
        _acquire(descriptor, timeout, busy)
        locked = True
        yield
    finally:
        if locked:
            _unlock(descriptor)
        os.close(descriptor)
