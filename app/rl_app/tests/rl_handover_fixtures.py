"""Shared fixtures for the handover suites: rounds and records built in a sample project.

A real export round on the tools' own samples always holds items back (the
samples are built to show every review kind), so it can never pass the first
gate. A round that can pass is laid out here by hand instead: import files, the
`round.json` and `dry-run.json` records `run-export` writes, and the operator's
ticks, each built from what the gates read, so the gates are judged on exactly
the shapes a run leaves.

Named `*_fixtures.py` rather than `test_*.py` so discovery skips it.
"""

from __future__ import annotations

import hashlib
import json
import sys
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

import rl_run_fixtures as rf  # noqa: E402 - bootstraps every import below

import rl_project  # noqa: E402 - on sys.path once the fixtures are imported
import rl_runs  # noqa: E402 - same bootstrap

#: The import files a hand-laid round writes, by service: name to CSV text.
ROUND_FILES: Mapping[str, Mapping[str, str]] = {
    "letterboxd": {
        "letterboxd-001.csv": "Title,Year\nA Film,1999\nB Film,2001\n",
        "letterboxd-002.csv": "Title,Year\nC Film,2003\n",
    },
    "goodreads": {"goodreads-001.csv": "Title,Author\nA Book,An Author\n"},
}

#: The review counts a hand-laid round records, by service: a clean round.
ROUND_KINDS: Mapping[str, Mapping[str, int]] = {
    "letterboxd": {"logged-no-stars": 1, "same-date": 0},
    "goodreads": {"remove-first": 2},
}


def sha256_text(text: str) -> str:
    """The SHA-256 of `text`'s UTF-8 bytes, as lowercase hex."""
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


class HandoverCase(rf.RunCase):
    """A sample project with one service's export inputs and its account set."""

    service = "letterboxd"

    def setUp(self) -> None:
        """Lay out the project and point the service at its account export."""
        super().setUp()
        self.folder = self.project()
        self.account = self.export_inputs(self.folder, self.service)
        self.set_project(export={self.service: {"account": str(self.account)}})

    def read_project(self) -> dict[str, Any]:
        """The folder's `project.json`, parsed."""
        data: dict[str, Any] = json.loads(
            (self.folder / "project.json").read_text(encoding="utf-8")
        )
        return data

    def set_project(self, **sections: object) -> None:
        """Merge `sections` into the folder's `project.json`."""
        data = self.read_project()
        data.update(sections)
        self.write_json(self.folder / "project.json", data)

    def current_fingerprint(self) -> str:
        """The fingerprint of what an export of the service reads now."""
        project = rl_project.open_project(self.folder)
        return rl_runs.fingerprint(rl_runs.export_inputs(project, self.service))

    def account_digest(self) -> str:
        """The account export's digest, as the gates tie the ticks to it."""
        if self.account.is_dir():
            return rl_runs.fingerprint(rl_runs.account_inputs(self.account))
        return rl_project.file_sha256(self.account)

    def service_dir(self) -> Path:
        """`export/<service>/` in the project."""
        return self.folder / "export" / self.service

    def lay_round(
        self,
        name: str = "round-001",
        *,
        files: Mapping[str, str] | None = None,
        **record: object,
    ) -> Path:
        """A round folder with its import files and `round.json`; `record` overrides."""
        files = ROUND_FILES[self.service] if files is None else files
        folder = self.service_dir() / name
        folder.mkdir(parents=True)
        listed = []
        for file_name, text in files.items():
            (folder / file_name).write_text(text, encoding="utf-8", newline="\n")
            rows = text.count("\n") - 1
            listed.append(
                {"name": file_name, "rows": rows, "sha256": sha256_text(text)}
            )
        written: dict[str, object] = {
            "exit": 0,
            "fingerprint": self.current_fingerprint(),
            "files": listed,
            "kinds": dict(ROUND_KINDS[self.service]),
            "held": 0,
        }
        written.update(record)
        self.write_json(folder / "round.json", written)
        return folder

    def rewrite_record(self, name: str, **changes: object) -> None:
        """Change fields of a laid round's `round.json`, as a hand edit would."""
        path = self.service_dir() / name / "round.json"
        record = json.loads(path.read_text(encoding="utf-8"))
        record.update(changes)
        self.write_json(path, record)

    def lay_dry_run(self, **record: object) -> None:
        """`dry-run.json` as a clean dry run on today's inputs; `record` overrides."""
        written: dict[str, object] = {
            "exit": 0,
            "fingerprint": self.current_fingerprint(),
            "files": [],
            "kinds": None,
            "held": None,
        }
        written.update(record)
        self.service_dir().mkdir(parents=True, exist_ok=True)
        self.write_json(self.service_dir() / "dry-run.json", written)

    def tick(self, **ticks: object) -> None:
        """Set the service's ticks in `project.json`."""
        self.set_project(ticks={self.service: ticks})

    def tick_all(self, round_name: str = "round-001") -> None:
        """Every tick the service's gates read, as the page would store them.

        The account export as it is now, and for Goodreads the round's own
        `round.json`, so the round must be laid first.
        """
        digest = self.account_digest()
        if self.service == "letterboxd":
            self.tick(fresh_export=digest, test_film=digest)
        else:
            record = self.service_dir() / round_name / "round.json"
            self.tick(fresh_export=digest, remove_first=rl_project.file_sha256(record))

    def ready_round(self, name: str = "round-001") -> Path:
        """A round every gate passes: clean, dry-run matched, untouched, ticked."""
        folder = self.lay_round(name)
        self.lay_dry_run()
        self.tick_all(name)
        return folder

    def check(self, round_name: str = "round-001") -> dict[str, Any]:
        """The `check-handover` envelope for one round."""
        return self.answer(
            "check-handover",
            {"folder": str(self.folder), "service": self.service, "round": round_name},
        )

    def record(self, round_name: str = "round-001") -> dict[str, Any]:
        """The `record-handover` envelope for one round."""
        return self.answer(
            "record-handover",
            {"folder": str(self.folder), "service": self.service, "round": round_name},
        )

    def gates(self, reply: Mapping[str, Any]) -> dict[str, dict[str, Any]]:
        """The reply's gates, by id."""
        return {gate["id"]: gate for gate in reply["result"]["gates"]}

    def gate(self, reply: Mapping[str, Any], gate_id: str) -> dict[str, Any]:
        """One gate of the reply, by id."""
        return self.gates(reply)[gate_id]

    def log(self) -> list[dict[str, Any]]:
        """`handovers.json` as written, or an empty list before any handover."""
        path = self.folder / "handovers.json"
        if not path.exists():
            return []
        records: list[dict[str, Any]] = json.loads(path.read_text(encoding="utf-8"))
        return records


def ids(gates: Sequence[Mapping[str, Any]]) -> list[str]:
    """Each gate's id, in order."""
    return [str(gate["id"]) for gate in gates]
