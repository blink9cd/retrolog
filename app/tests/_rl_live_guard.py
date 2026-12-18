"""The live smoke's guards on its one real-home step: the dry-bundle build.

The build of the Retrolog Dock app runs with the real home, because codesign finds the
signing identity through the user's keychain search list, read from the home. So it is
guarded twice: ``require_dry_bundle`` holds the exact argv to a dry build into the scratch
folder before any process starts, and ``run_watched`` fails when a real install path
changed across the build, whether or not the build raised. Neither starts a process.

Kept beside this app's live smoke suite so the app's tests ship self-contained.

Entry point assumptions: imported by bare name from ``test_live_smoke.py`` and
``test_live_guard.py`` beside it, with this folder on ``sys.path``.
"""

from __future__ import annotations

import stat
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import TypeVar

#: What ``fingerprint`` reads of one path; None when nothing is there.
Fingerprint = tuple[object, ...] | None


def fingerprint(path: Path) -> Fingerprint:
    """What can show *path* changed: absent (None), or its inode and times, links not followed.

    A folder adds each direct child's name, inode and modification time, so a child file
    rewritten in place (a state folder's ``app.json``) changes the folder's fingerprint
    although the folder's own entry list does not. Only direct children are read, never
    deeper: that is enough here, because a real install never edits inside an existing
    bundle, it replaces the bundle whole in one swap, which changes the containing folder's
    own mtime and its children's inodes. Any ``OSError`` reading *path* (nothing there, or
    a path through a file) reads as absent.
    """
    try:
        status = path.lstat()
        if not stat.S_ISDIR(status.st_mode):
            return status.st_ino, status.st_mtime_ns, status.st_ctime_ns
        children = sorted(
            (child.name, child.lstat().st_ino, child.lstat().st_mtime_ns)
            for child in path.iterdir()
        )
    except OSError:
        return None
    return status.st_ino, status.st_mtime_ns, tuple(children)


class DryBundleRefused(AssertionError):
    """The build argv could install for real, or build outside the scratch folder."""


#: Where the entry's options begin: the interpreter and the entry script come first.
_OPTIONS_START = 2
#: The flag that keeps the kit's install-app from installing.
DRY_BUNDLE = "--dry-bundle"


def _pairs_up(options: Sequence[str]) -> bool:
    """Whether *options* is whole ``--name value`` pairs, so none swallows the next flag."""
    names, values = options[0::2], options[1::2]
    return (
        len(names) == len(values)
        and all(name.startswith("--") for name in names)
        and not any(value.startswith("-") for value in values)
    )


def require_dry_bundle(argv: Sequence[str], index: int, scratch: Path) -> Path:
    """The resolved dry-bundle folder of *argv*, or DryBundleRefused.

    The build runs with the real home (codesign needs it), so a build that is not dry would
    install a Dock app there, unattended. *index* is where the builder put the flag. It is
    refused unless ``argv[index]`` is ``--dry-bundle``, the flag appears nowhere else, the
    options before it are whole option and value pairs (so it is not another option's
    value), and the next element is a folder that resolves (``..`` and links followed)
    strictly inside the resolved *scratch* folder. Starts no process.
    """
    if not 0 <= index < len(argv) or argv[index] != DRY_BUNDLE:
        raise DryBundleRefused(f"argv[{index}] is not {DRY_BUNDLE}: {argv}")
    if list(argv).count(DRY_BUNDLE) != 1:
        raise DryBundleRefused(f"the build argv must hold {DRY_BUNDLE} once: {argv}")
    if not _pairs_up(argv[_OPTIONS_START:index]):
        raise DryBundleRefused(
            f"the options before {DRY_BUNDLE} are not option and value pairs"
        )
    if index + 1 >= len(argv):
        raise DryBundleRefused(f"{DRY_BUNDLE} names no folder")
    target = Path(argv[index + 1]).resolve()
    if scratch.resolve() not in target.parents:
        raise DryBundleRefused(
            f"the dry bundle {target} is outside {scratch.resolve()}"
        )
    return target


class InstallPathChanged(AssertionError):
    """A real install path changed while the build ran."""


#: Whatever the watched build returns.
_T = TypeVar("_T")


def run_watched(
    build: Callable[[], _T], paths: Sequence[Path]
) -> tuple[_T, list[Fingerprint], list[Fingerprint]]:
    """Run *build*, then fail if any of *paths* changed, whether or not *build* raised.

    Returns the build's result with the fingerprints before and after. The comparison sits
    in a ``finally``, so a build that crashes after leaking still reports the leak, with
    the crash as its context; a crash with no leak propagates unchanged.
    """
    before = [fingerprint(path) for path in paths]
    try:
        result = build()
    finally:
        after = [fingerprint(path) for path in paths]
        if after != before:
            changed = [
                str(p) for p, b, a in zip(paths, before, after, strict=True) if b != a
            ]
            raise InstallPathChanged(
                f"the build changed a real install path: {changed}"
            )
    return result, before, after
