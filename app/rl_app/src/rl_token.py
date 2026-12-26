"""rl_token: whether the TMDb token file is in place, judged by `stat` alone.

The app never reads, takes, or stores the token. It asks only what the file's
metadata says: whether it exists, and whether resolve would accept its mode and
owner (a regular file, owned by the current user, mode 600 or 400, aligned with
`page_app_kit`'s `SecretStore`). The judgment is resolve's own
(`resolve_token.mode_refusal`), and so is the default path
(`retrolog_resolve.DEFAULT_TOKEN_FILE`), so the two cannot drift apart.
Nothing here opens the file.
"""

from __future__ import annotations

import os
import stat
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

import resolve_token
import retrolog_resolve

#: Whether this platform has owner and mode bits to judge; resolve skips the check
#: elsewhere, and so does this.
_POSIX = os.name == "posix"

#: Errors that mean nothing is at the path: it, or a folder on the way, is missing.
_ABSENT = (FileNotFoundError, NotADirectoryError)


@dataclass(frozen=True)
class TokenStatus:
    """The token file's status: there at all, and acceptable to resolve.

    `reason` is resolve's own refusal (naming the mode, never the path), or why
    the location could not be inspected; None when there is nothing to say.
    """

    present: bool
    mode_ok: bool
    reason: str | None


def default_token_path() -> Path:
    """Resolve's default token file, its `~` expanded against the current HOME."""
    return Path(retrolog_resolve.DEFAULT_TOKEN_FILE).expanduser()


def current_uid() -> int:
    """The current user's id, or -1 off POSIX, where no owner is compared.

    Looked up rather than called by name, as resolve does, so the type checker,
    run for Windows too, accepts it.
    """
    getuid: Callable[[], int] | None = getattr(os, "getuid", None)
    return getuid() if getuid is not None else -1


def _is_symlink_entry(path: Path) -> bool:
    """Whether a single path entry is a symbolic link, checked via `os.lstat`."""
    try:
        return stat.S_ISLNK(os.lstat(path).st_mode)
    except OSError:
        return False


def token_is_symlink(path: Path) -> bool:
    """Whether `path` or any parent component below `HOME` is a symbolic link."""
    home = Path.home()
    try:
        rel = path.relative_to(home)
    except ValueError:
        return _is_symlink_entry(path)
    current = home
    for part in rel.parts:
        current = current / part
        if _is_symlink_entry(current):
            return True
    return False


def token_status(path: Path) -> TokenStatus:
    """The status of the token file at `path`, from `os.stat` alone; never opened.

    `os.stat` follows symbolic links; callers that refuse symlinks (including
    parent-directory symlinks below `HOME`) must call `token_is_symlink` first.
    """
    try:
        status = os.stat(path)
    except _ABSENT:
        return TokenStatus(present=False, mode_ok=False, reason=None)
    except OSError as exc:
        # The class only: an OSError's message carries the path.
        reason = f"cannot inspect the token file: {type(exc).__name__}"
        return TokenStatus(present=False, mode_ok=False, reason=reason)
    refusal = resolve_token.mode_refusal(
        status.st_mode, status.st_uid, current_uid(), _POSIX
    )
    return TokenStatus(present=True, mode_ok=refusal is None, reason=refusal)
