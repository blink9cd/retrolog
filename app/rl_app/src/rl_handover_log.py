"""rl_handover_log: `handovers.json`, the append-only log of every handover.

A handover cannot be undone on the site, so its record is never lost or
rewritten: the log is read whole, checked record by record, and replaced
atomically by itself plus one new record (a temporary file, then `os.replace`),
so a reader sees the old log or the new one, never a half-written file. A log
that cannot be read as a list of handover records is refused rather than
overwritten, and earlier records are written back as they were read, keys of
their own included.

Each record is `{"service", "round", "at", "account", "files": [{"name",
"rows", "sha256"}]}`, `account` the account export's digest the handover was
judged on. `matching` finds the latest record a round's handover repeats: the
same round, or any of its import files already handed over, so a later round
that holds the same bytes is flagged too. `handed_over_on` says whether an
account export was already used for a handover, which makes it stale. A
recording holds `locked` from reading the log to appending to it.
"""

from __future__ import annotations

import contextlib
import json
import re
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import TypeGuard

import rl_bounds
import rl_errors
import rl_files
import rl_lines
import rl_lock
import rl_project
import rl_results
import survey_write

RequestError = rl_errors.RequestError

#: The log's file name, in the project folder.
LOG_FILE = "handovers.json"

#: The most of the log read, in bytes: far above any real log, which grows by
#: one short record a handover.
MAX_LOG_BYTES = rl_results.MAX_RESULT_BYTES

#: A handover's `at`: UTC ISO 8601 to the second, as `rl_stages.utc_now` writes it.
_AT = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z")

#: A file's digest: SHA-256, lowercase hex.
SHA256 = re.compile(r"[0-9a-f]{64}")

#: The lock file held while a handover is recorded, beside the log.
LOCK_FILE = ".handovers.lock"

#: Seconds to wait for another recording to finish before refusing.
LOCK_TIMEOUT = 10.0

#: Spaces per level in the log, so a person can read and diff it.
_INDENT = 2


#: A numbered import file's name, as the export tool writes it (`{number:03d}`).
_NUMBERED_FILE = re.compile(r"(?P<service>[a-z]+)-[0-9]{3,9}\.csv", re.ASCII)

#: The services whose export has a one-film test run, writing `<service>-test.csv`.
_TEST_FILM_SERVICES = frozenset({"letterboxd"})


@dataclass(frozen=True)
class FileEntry:
    """One import file: its name in the round folder, its data rows, its SHA-256."""

    name: str
    rows: int
    sha256: str

    def as_json(self) -> dict[str, object]:
        """The entry as the log and a round record hold it."""
        return {"name": self.name, "rows": self.rows, "sha256": self.sha256}


#: The largest count a record may hold: far past any real round, and small
#: enough that no reply or sum built from counts grows without bound.
MAX_COUNT = 10**9


def is_count(value: object) -> TypeGuard[int]:
    """Whether `value` is a JSON integer from zero to `MAX_COUNT` (a bool is not one)."""
    return (
        isinstance(value, int)
        and not isinstance(value, bool)
        and 0 <= value <= MAX_COUNT
    )


def _import_name(value: object, service: str) -> TypeGuard[str]:
    """Whether `value` names one of `service`'s import files, as the export tool names them.

    The tool writes `<service>-001.csv` onward, three digits at least, and for
    Letterboxd alone the test film's `letterboxd-test.csv`; any other name (a
    folder part, a format character that hides or reorders the name the
    confirm sheet shows) is refused before it could reach a check or the sheet.
    """
    if not isinstance(value, str):
        return False
    numbered = _NUMBERED_FILE.fullmatch(value)
    if numbered is not None:
        return numbered["service"] == service
    return service in _TEST_FILM_SERVICES and value == f"{service}-test.csv"


def read_file_entry(value: object, service: str) -> FileEntry | None:
    """One import file's entry, or None when `value` is not one of `service`'s."""
    if not isinstance(value, Mapping):
        return None
    name, rows, sha = value.get("name"), value.get("rows"), value.get("sha256")
    if not _import_name(name, service) or not is_count(rows):
        return None
    if not isinstance(sha, str) or not SHA256.fullmatch(sha):
        return None
    return FileEntry(name=name, rows=rows, sha256=sha)


def read_file_entries(value: object, service: str) -> tuple[FileEntry, ...] | None:
    """Every entry of a `files` list, or None when it is not a list of them all."""
    if not isinstance(value, list):
        return None
    entries = [read_file_entry(item, service) for item in value]
    if any(entry is None for entry in entries):
        return None
    return tuple(entry for entry in entries if entry is not None)


@dataclass(frozen=True)
class Handover:
    """One logged handover: which round of which service, when, and its files."""

    service: str
    round: str
    at: str
    account: str | None
    files: tuple[FileEntry, ...]

    def as_json(self) -> dict[str, object]:
        """The record as the log holds it, keys in the contract's order.

        `account` is the account export's digest the handover was judged on;
        a record logged before it was kept reads as null.
        """
        return {
            "service": self.service,
            "round": self.round,
            "at": self.at,
            "account": self.account,
            "files": [entry.as_json() for entry in self.files],
        }

    def reply(self) -> dict[str, object]:
        """The record as a reply carries it: its file list cut to its budget.

        `truncated` says whether it was cut, and `whole` names the log, which
        holds every file, when it was.
        """
        files = [entry.as_json() for entry in self.files]
        kept, cut = rl_bounds.cut_list(files, rl_bounds.HANDOVER_FILES_BUDGET)
        return {
            **self.as_json(),
            "files": kept,
            "truncated": cut,
            "whole": LOG_FILE if cut else None,
        }


def _read_handover(value: object) -> Handover | None:
    """The handover `value` records, or None when it is not a handover record."""
    if not isinstance(value, Mapping):
        return None
    service, name, at = value.get("service"), value.get("round"), value.get("at")
    if not isinstance(service, str) or service not in rl_lines.SERVICES:
        return None
    if not isinstance(name, str) or not rl_lines.ROUND_NAME.fullmatch(name):
        return None
    if not isinstance(at, str) or not _AT.fullmatch(at):
        return None
    account = value.get("account")
    if account is not None and not (
        isinstance(account, str) and SHA256.fullmatch(account)
    ):
        return None
    files = read_file_entries(value.get("files"), service)
    if files is None:
        return None
    return Handover(service=service, round=name, at=at, account=account, files=files)


@dataclass(frozen=True)
class Log:
    """The log as read: each record as written, and each as a checked handover."""

    written: tuple[object, ...] = ()
    records: tuple[Handover, ...] = ()

    def matching(
        self, service: str, round_name: str, files: Sequence[FileEntry]
    ) -> Handover | None:
        """The most recent handover this round repeats, or None.

        It repeats one of the same service that names the same round, or that
        handed over any file with the same bytes: either way the site would be
        given those rows a second time.
        """
        digests = {entry.sha256 for entry in files}
        for record in reversed(self.records):
            if record.service != service:
                continue
            if record.round == round_name or digests & {
                entry.sha256 for entry in record.files
            }:
                return record
        return None

    def handed_over_on(self, service: str, account: str) -> bool:
        """Whether a handover of `service` was judged on this very account export.

        Such an export predates that handover's import, so it cannot show what
        the account holds now: ticks given for it no longer count.
        """
        return any(
            record.service == service and record.account == account
            for record in self.records
        )


def _log_path(project: rl_project.Project) -> Path:
    """The log's path, resolved inside the project folder; PathRefused otherwise."""
    return rl_project.inside_project(project, Path(LOG_FILE))


def _parse_log(data: bytes) -> list[object]:
    """The log's records as written, or RequestError when it is not a JSON list."""
    try:
        value = json.loads(data.decode("utf-8"))
    except (ValueError, RecursionError):
        value = None
    if not isinstance(value, list):
        raise RequestError(f"{LOG_FILE} is not a JSON list of handover records")
    return value


def read_log(project: rl_project.Project) -> Log:
    """The project's log; empty before the first handover; RequestError when unreadable."""
    link = project.folder / LOG_FILE
    if link.is_symlink() and not link.exists():
        # Read as empty, the next append would write wherever the link leads.
        raise RequestError(f"{LOG_FILE} is a link to nothing; move it aside")
    path = _log_path(project)
    if not path.exists():
        return Log()
    try:
        data = rl_files.read_regular_bounded(
            path, MAX_LOG_BYTES + 1, follow_symlinks=False
        )
    except rl_files.NotRegularFileError:
        raise RequestError(f"{LOG_FILE} is not a regular file") from None
    if len(data) > MAX_LOG_BYTES:
        raise RequestError(f"{LOG_FILE} is over {MAX_LOG_BYTES} bytes")
    written = _parse_log(data)
    records = []
    for index, value in enumerate(written, start=1):
        record = _read_handover(value)
        if record is None:
            raise RequestError(
                f"{LOG_FILE}: record {index} is not a handover record, so the "
                "log is left as it is"
            )
        records.append(record)
    return Log(written=tuple(written), records=tuple(records))


@contextlib.contextmanager
def locked(project: rl_project.Project) -> Iterator[None]:
    """Hold the log's lock for a read-judge-append, so no record is lost.

    The lock file sits beside the log, inside the project folder. Its last
    part is not resolved, so a link planted there is refused when opened
    (`rl_lock` opens it with `O_NOFOLLOW`) rather than followed.
    """
    path = rl_project.resolved_path(project.folder) / LOCK_FILE
    with rl_lock.held(
        path,
        LOCK_TIMEOUT,
        "another handover is being recorded in this project; try again",
    ):
        yield


def append(project: rl_project.Project, log: Log, record: Handover) -> None:
    """Replace the log atomically by itself plus `record`, earlier records as written."""
    entries = [*log.written, record.as_json()]
    text = json.dumps(entries, indent=_INDENT, ensure_ascii=False)
    survey_write.write_atomic(_log_path(project), f"{text}\n")
