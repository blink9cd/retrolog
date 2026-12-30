"""rl_gates: the import guard's six gates, judged for one export round.

The import files a round writes are uploaded by hand on the service's site, and
that upload cannot be undone, so a round is handed over only when every gate
passes. Each gate is `pass`, `fail` (with the reason), or `todo` (a tick the
operator has not given yet):

- G1, the round exited 0, with no held item and no error kind (its `round.json`);
- G2, a dry run exited 0 on the round's own inputs, and they are unchanged now:
  the dry run's, the round's, and today's fingerprint (`rl_runs.fingerprint` over
  `rl_runs.export_inputs`, exactly what a run hashes) are one;
- G3, the round's files are byte for byte what it wrote, and it holds no other;
- G4, the operator's tick for this very account export (`ticks.<service>
  .fresh_export`, its digest), so a new download returns it to `todo`; and an
  export a logged handover was judged on is stale, `todo` until a fresh one;
- G5, Letterboxd only, and only when the round lists `logged-no-stars`: the
  test-film tick (`test_film`), tied to the account export's digest the same way;
- G6, Goodreads only: the remove-first tick (`remove_first`), the SHA-256 of this
  round's own `round.json`, so a round laid out again under the name needs a new one.

Each operator gate carries `tick`, the value the page stores when ticking it.
A gate that does not apply to the service is left out of the list. G1 to G3
are read from disk and G4 to G6 from `project.json` each time, so no page state
can stand in for either.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import TypeGuard

import export_select
import rl_bounds
import rl_errors
import rl_files
import rl_handover_log
import rl_lines
import rl_project
import rl_results
import rl_runs

RequestError = rl_errors.RequestError

#: A gate as a reply carries it: `id`, `state`, `reason` unless it passed, and
#: for an operator gate `tick`, the value the page stores when the operator ticks it.
Gate = dict[str, str | None]

#: The reasons a tick still to give is shown with.
TODO_FRESH = "tick needed for this account export"
TODO_TEST_FILM = (
    "tick needed: import the test film and check its diary entry shows no stars"
)
TODO_REMOVE_FIRST = "tick needed: remove the books this round lists as remove-first"

#: Why a tick for an account export already used for a handover is to do again.
TODO_STALE = "download a fresh export: this one predates the last handover"

#: The review counts G1 and G5 read, each a count from zero to a billion when present:
#: the export tool's error kinds, and its kind whose test film G5 asks for, both
#: taken from the tool so a renamed kind fails at import rather than in silence.
COUNTED_KINDS = frozenset({*export_select.ERROR_KINDS, export_select.LOGGED_NO_STARS})


def _gate(gate_id: str, state: str, reason: str | None = None) -> Gate:
    """One gate; its reason cut as a refusal's is, since it may quote a file name."""
    gate: Gate = {"id": gate_id, "state": state}
    if reason is not None:
        gate["reason"] = rl_bounds.bounded_reason(reason)
    return gate


def _passed(gate_id: str) -> Gate:
    """A gate that passed."""
    return _gate(gate_id, "pass")


@dataclass(frozen=True)
class RoundRecord:
    """A round's `round.json`, as `run-export` wrote it."""

    exit: int
    fingerprint: str | None
    files: tuple[rl_handover_log.FileEntry, ...]
    kinds: Mapping[str, object] | None
    held: int | None
    sha256: str


def _is_int(value: object) -> TypeGuard[int]:
    """Whether `value` is a JSON integer (a bool is not one)."""
    return isinstance(value, int) and not isinstance(value, bool)


def _is_digest(value: object) -> TypeGuard[str]:
    """Whether `value` is a SHA-256 in lowercase hex."""
    return isinstance(value, str) and bool(rl_handover_log.SHA256.fullmatch(value))


def _counts_ok(kinds: object, held: object) -> bool:
    """Whether `kinds` and `held` are as an export writes them, or both absent.

    Every count the gates read is a count from zero to a billion, and a round with
    review counts has its held total too; anything else cannot be judged clean.
    """
    if kinds is None:
        return held is None or rl_handover_log.is_count(held)
    if not isinstance(kinds, dict) or not rl_handover_log.is_count(held):
        return False
    return all(
        rl_handover_log.is_count(kinds[kind]) for kind in COUNTED_KINDS if kind in kinds
    )


def _round_record(
    value: Mapping[str, object], service: str, sha256: str
) -> RoundRecord | None:
    """The round record `value` holds, or None when any field is of another shape."""
    exit_code, stamp = value.get("exit"), value.get("fingerprint")
    kinds, held = value.get("kinds"), value.get("held")
    files = rl_handover_log.read_file_entries(value.get("files"), service)
    if not _is_int(exit_code) or files is None:
        return None
    if not (stamp is None or _is_digest(stamp)):
        return None
    if not _counts_ok(kinds, held):
        return None
    return RoundRecord(
        exit=exit_code,
        fingerprint=stamp,
        files=files,
        kinds=kinds if isinstance(kinds, dict) else None,
        held=held if _is_int(held) else None,
        sha256=sha256,
    )


def _record_bytes(path: Path) -> bytes | None:
    """`round.json`'s bytes, or None when it is missing, unreadable, or oversize."""
    try:
        data = rl_files.read_regular_bounded(path, rl_results.MAX_RESULT_BYTES + 1)
    except OSError:
        return None
    return data if len(data) <= rl_results.MAX_RESULT_BYTES else None


def _parsed_object(data: bytes) -> dict[str, object] | None:
    """`data` as one JSON object, or None."""
    try:
        value = json.loads(data.decode("utf-8"))
    except (ValueError, RecursionError):
        return None
    return value if isinstance(value, dict) else None


def read_round_record(folder: Path, service: str) -> RoundRecord:
    """The round's record, or RequestError when it is missing or malformed.

    Its bytes are read once, so the digest G6's tick is tied to is that of the
    very record the other gates judge.
    """
    data = _record_bytes(folder / "round.json")
    document = None if data is None else _parsed_object(data)
    record = (
        None
        if data is None or document is None
        else _round_record(document, service, hashlib.sha256(data).hexdigest())
    )
    if record is None:
        raise RequestError(
            f"{folder.name} has no readable round.json: run the round again"
        )
    return record


@dataclass(frozen=True)
class DryRun:
    """`dry-run.json`'s two fields the gate reads: the exit and the fingerprint."""

    exit: int
    fingerprint: str | None


def read_dry_run(folder: Path) -> DryRun | None:
    """The service's last dry run, or None when none is recorded in its shape."""
    document = rl_results.read_json_object(folder / "dry-run.json")
    if document is None:
        return None
    exit_code, stamp = document.get("exit"), document.get("fingerprint")
    if not _is_int(exit_code) or not (stamp is None or _is_digest(stamp)):
        return None
    return DryRun(exit=exit_code, fingerprint=stamp)


#: A digest read now, or None with the reason it could not be.
Reading = tuple[str | None, str]


def _read_now(digest: Callable[[], str], unreadable: str) -> Reading:
    """`digest()`, or None with a reason when an input is missing or unreadable."""
    try:
        return digest(), ""
    except RequestError as error:
        return None, str(error)
    except OSError:
        return None, unreadable


def current_fingerprint(project: rl_project.Project, service: str) -> Reading:
    """Today's fingerprint of what an export of `service` reads."""
    return _read_now(
        lambda: rl_runs.fingerprint(rl_runs.export_inputs(project, service)),
        "the export's inputs cannot all be read now",
    )


def _account_digest(account: Path) -> str:
    """A file's own SHA-256, or a folder's fingerprint over every file in it."""
    if account.is_dir():
        return rl_runs.fingerprint(rl_runs.account_inputs(account))
    return rl_project.file_sha256(account)


def account_digest(project: rl_project.Project, service: str) -> Reading:
    """The account export's digest, which the operator's ticks are tied to."""
    return _read_now(
        lambda: _account_digest(rl_lines.account_path(project, service)),
        "the account export cannot be read",
    )


def gate_g1(record: RoundRecord) -> Gate:
    """G1: the round exited 0, with no held item and no error kind."""
    if record.exit != 0:
        return _gate("G1", "fail", f"the round exited {record.exit}, not 0")
    if record.kinds is None:
        return _gate("G1", "fail", "the round's review counts are missing")
    if record.held:
        return _gate("G1", "fail", f"the round holds {record.held} held items")
    listed = [
        kind
        for kind in sorted(export_select.ERROR_KINDS)
        if _is_int(count := record.kinds.get(kind)) and count > 0
    ]
    if listed:
        return _gate("G1", "fail", f"the round lists {', '.join(listed)}")
    return _passed("G1")


def gate_g2(record: RoundRecord, dry: DryRun | None, now: Reading) -> Gate:
    """G2: a dry run exited 0 on the round's inputs, and they are unchanged now."""
    current, unreadable = now
    if dry is None:
        return _gate("G2", "fail", "no dry run is recorded: run one first")
    if dry.exit != 0:
        return _gate("G2", "fail", f"the dry run exited {dry.exit}, not 0")
    if record.fingerprint is None:
        return _gate("G2", "fail", "the round has no fingerprint: run it again")
    if dry.fingerprint != record.fingerprint:
        return _gate(
            "G2",
            "fail",
            "the dry run read other inputs than the round: run a dry run, then a "
            "new round, on the same inputs",
        )
    if current is None:
        return _gate("G2", "fail", unreadable)
    if current != record.fingerprint:
        return _gate(
            "G2",
            "fail",
            "the export's inputs have changed since the round ran: run a dry run "
            "and a new round",
        )
    return _passed("G2")


def _file_fault(folder: Path, entry: rl_handover_log.FileEntry) -> str | None:
    """Why one of the round's files is not the one it wrote, or None when it is."""
    path = folder / entry.name
    if path.is_symlink():
        return f"{entry.name} is a link, not the file the round wrote"
    if not path.is_file():
        return f"{entry.name} is missing from the round"
    try:
        same = rl_project.file_sha256(path, follow_symlinks=False) == entry.sha256
    except OSError:
        return f"{entry.name} cannot be read"
    return None if same else f"{entry.name} has changed since the round wrote it"


def gate_g3(folder: Path, record: RoundRecord, service: str) -> Gate:
    """G3: the round's files are byte for byte what it wrote, and nothing more."""
    for entry in record.files:
        fault = _file_fault(folder, entry)
        if fault is not None:
            return _gate("G3", "fail", fault)
    written = {entry.name for entry in record.files}
    # Listed and case-folded, not globbed: a case-insensitive volume and an
    # importer that ignores case both take `Letterboxd-003.CSV` as an import file.
    prefix, suffix = f"{service}-".casefold(), ".csv"
    for name in sorted(entry.name for entry in folder.iterdir()):
        folded = name.casefold()
        if (
            folded.startswith(prefix)
            and folded.endswith(suffix)
            and name not in written
        ):
            return _gate(
                "G3", "fail", f"{name} is in the round, but the round did not write it"
            )
    return _passed("G3")


@dataclass(frozen=True)
class Tick:
    """What one operator gate is judged on: the value stored and the value due.

    `due` is what the page stores when the operator ticks the gate, or None
    when no tick can pass it (`blocked` then says why).
    """

    stored: object
    due: str | None
    todo: str
    blocked: str


def _ticked(gate_id: str, tick: Tick, state_when_blocked: str = "fail") -> Gate:
    """An operator gate: passed when the stored tick is the one due, else to do."""
    if tick.due is None:
        gate = _gate(gate_id, state_when_blocked, tick.blocked)
    elif tick.stored == tick.due:
        gate = _passed(gate_id)
    else:
        gate = _gate(gate_id, "todo", tick.todo)
    gate["tick"] = tick.due
    return gate


def _account_tick(
    stored: object, account: Reading, stale: bool, todo: str
) -> tuple[Tick, str]:
    """A tick tied to the account export, and the state it takes when none can pass.

    An export already used for a handover predates that import, so it is to do
    again, with nothing to tick, until a fresh one is downloaded.
    """
    digest, unreadable = account
    if stale:
        return Tick(stored, None, todo, TODO_STALE), "todo"
    return Tick(stored, digest, todo, unreadable), "fail"


def _lists_logged_no_stars(record: RoundRecord) -> bool:
    """Whether the round lists a film already logged, sent without stars."""
    count = (
        None
        if record.kinds is None
        else record.kinds.get(export_select.LOGGED_NO_STARS)
    )
    return _is_int(count) and count > 0


@dataclass(frozen=True)
class RoundCheck:
    """One round's gates, its record, and the account export's digest (or None)."""

    gates: tuple[Gate, ...]
    record: RoundRecord
    account: str | None


def _ticks(project: rl_project.Project, service: str) -> Mapping[str, object]:
    """The service's ticks in `project.json`; none when they are not an object."""
    ticks = project.ticks.get(service)
    return ticks if isinstance(ticks, Mapping) else {}


def _operator_gates(
    project: rl_project.Project,
    service: str,
    record: RoundRecord,
    log: rl_handover_log.Log,
    account: Reading,
) -> list[Gate]:
    """G4, and G5 or G6 where they apply, from the ticks in `project.json`."""
    ticks = _ticks(project, service)
    stale = account[0] is not None and log.handed_over_on(service, account[0])
    gates = [
        _ticked(
            "G4", *_account_tick(ticks.get("fresh_export"), account, stale, TODO_FRESH)
        )
    ]
    if service == "letterboxd" and _lists_logged_no_stars(record):
        film = _account_tick(ticks.get("test_film"), account, stale, TODO_TEST_FILM)
        gates.append(_ticked("G5", *film))
    if service == "goodreads":
        removed = Tick(ticks.get("remove_first"), record.sha256, TODO_REMOVE_FIRST, "")
        gates.append(_ticked("G6", removed))
    return gates


def check_round(
    project: rl_project.Project,
    service: str,
    folder: Path,
    log: rl_handover_log.Log,
) -> RoundCheck:
    """Every gate that applies to `service`, for the round in `folder`.

    `log` is the handover log as read, under its lock when recording, so a tick
    for an account export already handed over on is to do again.
    """
    record = read_round_record(folder, service)
    account = account_digest(project, service)
    gates = [
        gate_g1(record),
        gate_g2(
            record, read_dry_run(folder.parent), current_fingerprint(project, service)
        ),
        gate_g3(folder, record, service),
        *_operator_gates(project, service, record, log, account),
    ]
    return RoundCheck(gates=tuple(gates), record=record, account=account[0])
