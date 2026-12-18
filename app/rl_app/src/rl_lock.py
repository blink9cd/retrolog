"""rl_lock: an exclusive file lock, taken with a timeout, for one read-then-write.

Recording a handover reads `handovers.json`, judges the gates, and replaces the
log by itself plus one record. Two of those at once (two app windows on one
project) would each write back the log they read, and the second would drop
the first's record. `held` takes an exclusive `flock` on a lock file beside the
log for the whole read-judge-write, polling until a deadline rather than
waiting without end, so a stuck holder is reported instead of hanging the app.

The lock is POSIX `flock`, released by the system when the holder's file is
closed, the process included; the app runs on macOS only.
"""

from __future__ import annotations

import contextlib
import os
import sys
import time
from collections.abc import Iterator
from pathlib import Path

import rl_errors
import survey_write

#: Seconds between attempts while another holder has the lock.
_POLL_SECONDS = 0.05

#: The lock file's mode: the operator's own.
_MODE = 0o600

# An `if`, not a module-level assert: mypy checks this file once per platform
# (win32, linux, and darwin), and an assert would hide every name below it.
if sys.platform == "win32":  # pragma: only-on win32

    def _try_lock(descriptor: int) -> bool:  # pragma: only-on win32
        """Refuse: the handover log's lock is POSIX `flock`, which Windows lacks."""
        raise rl_errors.RequestError(
            "recording a handover needs a POSIX file lock, which this system lacks"
        )

    _NO_FOLLOW = 0  # pragma: only-on win32

else:  # pragma: only-on posix
    import fcntl

    #: Refuse a link planted as the lock file's last part.
    _NO_FOLLOW = os.O_NOFOLLOW

    def _try_lock(descriptor: int) -> bool:
        """Take `flock` without waiting; False while another open file holds it."""
        try:
            fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return False
        return True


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
    try:
        descriptor = os.open(path, os.O_RDWR | os.O_CREAT | _NO_FOLLOW, _MODE)
    except OSError as error:
        # A link planted as the lock file meets O_NOFOLLOW here.
        raise rl_errors.RequestError(
            f"the lock file {path.name} cannot be opened (a link is refused): "
            f"{survey_write.describe_error(error)}"
        ) from None
    try:
        _acquire(descriptor, timeout, busy)
        yield
    finally:
        os.close(descriptor)
