r"""rl_bounds: keep every reply under the app's 1 MiB reply cap.

The shell keeps only the first 1 MiB of the backend's stdout, so an envelope any
longer cannot parse. The envelope is printed as ASCII JSON (`rl_envelope`), where
one non-ASCII character can take up to twelve bytes (a `\uXXXX` surrogate pair),
so every bound here is measured on the encoded text, never on characters or on
the file's own bytes.

The large fields get budgets whose sum stays well under the cap: a run's
captured report, and one field of the run's own (survey's `report.md`, parse's
review items). A field cut to its budget says so, and names the file in the
project that holds the whole. The review pane's data is never cut, since the
pane needs every entry: a review past its budget is refused instead.
"""

from __future__ import annotations

import json
from collections.abc import Sequence

#: The most the app reads of one reply, in bytes.
REPLY_CAP = 1024 * 1024

#: A run's captured report (stdout, then stderr), encoded.
REPORT_BUDGET = 128 * 1024

#: The one large field a run's result carries (report.md, the review items), encoded.
FIELD_BUDGET = 384 * 1024

#: Export splits `FIELD_BUDGET` between its file list and its bounded review preview.
EXPORT_FILES_BUDGET = 320 * 1024
EXPORT_REVIEW_BUDGET = FIELD_BUDGET - EXPORT_FILES_BUDGET

#: The shell's `sync-window` state limit (`NativeRequest.maxSyncWindowBytes` in page_app_kit).
SYNC_WINDOW_BUDGET = 262_144

#: The review pane's data, encoded; a review past it is refused, never cut.
REVIEW_BUDGET = 512 * 1024

#: The project a reply carries (`project.json`'s content), encoded; a larger one
#: is refused at open and at save, so every reply carrying it stays bounded.
PROJECT_BUDGET = 128 * 1024

#: The review pane's autosaved answers, encoded; a save past it is refused.
ANSWERS_BUDGET = 128 * 1024

#: Each file list a handover reply carries, encoded: the round's summary and the
#: matching handover record each get one, so two fit where a run's one field does.
HANDOVER_FILES_BUDGET = 192 * 1024

#: Each service's round folder names, which every project reply carries
#: (`rl_rounds`, at most its MAX_ROUNDS each), encoded.
ROUNDS_BUDGET = 8 * 1024

#: A command line's argv and its pasteable text together, encoded. Each exclude
#: is one argument, and shell quoting can grow an apostrophe sevenfold, so a
#: line past it is refused rather than cut: a cut line would not run.
COMMAND_LINE_BUDGET = 384 * 1024

#: Room for everything a reply holds besides its budgeted fields: the envelope's
#: own keys, a run's counts and kinds, the TOMLs' digests.
OVERHEAD_BUDGET = 64 * 1024

#: The share of the cap the largest reply's budgets may use, leaving the rest as
#: margin, so a later change to one budget fails loudly rather than at the cap.
WORST_CASE_SHARE = 0.75

#: A refusal's reason, encoded: a sentence or two, but one may quote a key or a
#: value from a file, so it is cut here rather than trusted to be short.
REASON_BUDGET = 4 * 1024

#: What a cut refusal reason ends with.
REASON_CUT_NOTE = " [cut to fit the app's reply]"

#: The line a cut report ends with, so the page and the reader see it was cut.
REPORT_CUT_NOTE = (
    "\n[the report was cut here to fit the app's reply; "
    "see the saved output file in the project folder for the full details]\n"
)


def encoded_size(value: object) -> int:
    """The bytes `value` takes inside the envelope: its ASCII JSON text."""
    return len(json.dumps(value, ensure_ascii=True))


def cut_text(text: str, budget: int) -> tuple[str, bool]:
    """`text`, or its longest prefix whose encoding fits `budget`; and whether it was cut.

    The encoded size only grows with the prefix, so a binary search finds it,
    over no more than `budget` characters: each encodes to at least one byte.
    """
    if encoded_size(text) <= budget:
        return text, False
    low, high = 0, min(len(text), budget)
    while low < high:
        middle = (low + high + 1) // 2
        if encoded_size(text[:middle]) <= budget:
            low = middle
        else:
            high = middle - 1
    return text[:low], True


def cut_list(items: Sequence[object], budget: int) -> tuple[list[object], bool]:
    """The longest leading run of `items` whose encoding fits `budget`; whether cut."""
    kept: list[object] = []
    # Two brackets, then each item and its ", " separator.
    used = 2
    for item in items:
        used += encoded_size(item) + 2
        if used > budget:
            return kept, True
        kept.append(item)
    return kept, False


def bounded_report(report: str) -> tuple[str, tuple[str, ...]]:
    """A run's report within its budget, and the warning to give when it was cut."""
    budget = REPORT_BUDGET - encoded_size(REPORT_CUT_NOTE)
    text, cut = cut_text(report, budget)
    if not cut:
        return report, ()
    return text + REPORT_CUT_NOTE, ("the report was cut to fit the app's reply",)


def bounded_reason(reason: str) -> str:
    """A refusal's reason within its budget, ending with a note when it was cut."""
    # The budget holds the reason, its note and the report's closing newline.
    budget = REASON_BUDGET - encoded_size(REASON_CUT_NOTE + "\n")
    text, cut = cut_text(reason, budget)
    return text + REASON_CUT_NOTE if cut else reason


def largest_replies() -> dict[str, int]:
    """Each kind of reply's worst-case encoded size, by the budgets above.

    A run or an export carries the project, its report, one capped field (an
    export's is its file list), and the round lists; review-load the review data and its answers;
    open-project the project, its stages again, and the round lists; check-handover the round's
    file list and the matching handover's, and record-handover the record's;
    command-line its argv and text, refused past their budget.
    Every gate's reason is bounded as a refusal's is, within the overhead. The
    suite holds each under
    the cap's share, and renders each to check the sum covers what it holds.
    """
    run = (
        PROJECT_BUDGET + REPORT_BUDGET + FIELD_BUDGET + ROUNDS_BUDGET + OVERHEAD_BUDGET
    )
    return {
        "run": run,
        "export": run,
        "review-load": REVIEW_BUDGET + ANSWERS_BUDGET + OVERHEAD_BUDGET,
        "open-project": 2 * PROJECT_BUDGET + ROUNDS_BUDGET + OVERHEAD_BUDGET,
        "check-handover": 2 * HANDOVER_FILES_BUDGET + OVERHEAD_BUDGET,
        "record-handover": HANDOVER_FILES_BUDGET + OVERHEAD_BUDGET,
        "command-line": COMMAND_LINE_BUDGET + OVERHEAD_BUDGET,
    }
