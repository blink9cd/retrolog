"""rl_rounds: each service's numbered round folders, carried in every project reply.

The export pane picks the round to check and hand over from this list, so the
operator never types a folder name. A round is a real folder (never a link)
directly under `export/<service>/` whose name is a round's (`round-001`); a
service folder that resolves outside the project lists none. Each list is
newest first, by number, and keeps at most `MAX_ROUNDS`, so a reply stays
within `rl_bounds.ROUNDS_BUDGET`.
"""

from __future__ import annotations

from pathlib import Path

import rl_errors
import rl_lines
import rl_project

#: The most rounds a reply lists per service, newest first: far more than a
#: project holds, and small enough that two full lists fit their budget.
MAX_ROUNDS = 100


def _service_rounds(project: rl_project.Project, service: str) -> list[str]:
    """The service's round folder names, newest first, at most MAX_ROUNDS."""
    try:
        folder = rl_lines.output_dir(project, Path(rl_lines.EXPORT_DIR) / service)
    except rl_errors.PathRefused:
        return []
    if not folder.is_dir():
        return []
    numbered = [
        (int(match.group(1)), entry.name)
        for entry in folder.iterdir()
        if (match := rl_lines.ROUND_NAME.fullmatch(entry.name))
        and entry.is_dir()
        and not entry.is_symlink()
    ]
    numbered.sort(reverse=True)
    return [name for _, name in numbered[:MAX_ROUNDS]]


def round_lists(project: rl_project.Project) -> dict[str, list[str]]:
    """Each service's rounds, by service."""
    return {service: _service_rounds(project, service) for service in rl_lines.SERVICES}


def project_reply(project: rl_project.Project) -> dict[str, object]:
    """A project as a reply carries it: `rl_project.project_reply`, and `rounds`."""
    return {**rl_project.project_reply(project), "rounds": round_lists(project)}
