// run_shared.js: what the run pane and the export pane draw alike.
//
// Both show a run the same way: its outcome, a refusal's one line, its
// review kinds as table rows with the operator's action for each, then its
// other counts as rows with nothing to do, its report, and a cut list's
// notice; both name the stage's last recorded run, its time in words
// (when.js) with the full time as the tooltip, and whether it is stale, and
// both call a run ended by Stop or its time limit "stopped", the first line
// then saying when it stopped. An empty report hides the Report heading and
// box. Each pane keeps its own extras (the token box, the files). `viewCheck` is the one form of the check every async
// handler makes after each await: that the pane still shows what it showed
// when the handler began, in the same project. Every string reaches the DOM
// through textContent.
import { outcomeLabel } from "./outcome.js";
import { inFolder } from "./reveal_line.js";
import { readableTime, timePhrase } from "./when.js";

/** The bridge errors that mean the run was stopped, by Stop or its limit. */
export const STOPPED = Object.freeze({
  canceled: "Stopped",
  timeout: "Stopped at the time limit",
});

/** What a sidebar row says for this session's run that was stopped. */
export const STOPPED_SUMMARY = "stopped";

/**
 * The outcome a bridge error gives a run: stopped, or failed.
 * @param {string} kind
 */
export function errorOutcome(kind) {
  return Object.hasOwn(STOPPED, kind)
    ? STOPPED[/** @type {keyof typeof STOPPED} */ (kind)]
    : "The run failed";
}

/**
 * Whether `outcome` is one a stopped run is shown with.
 * @param {string | undefined} outcome
 */
export function isStoppedOutcome(outcome) {
  return Object.values(STOPPED).some((label) => label === outcome);
}

/** How many tallies a stage's sidebar row names, at most. */
const SUMMARY_TALLIES = 2;

/**
 * A run's counts in a few words, for the sidebar: "stopped" for a run Stop
 * or its time limit ended, else the review items to look at, else its first
 * tallies; "" when it counted nothing.
 * @param {{outcome: string, rows: {review: Array<{count: number}>,
 *   counts: Array<{kind: string, count: number}>}}} shown
 */
export function countsSummary(shown) {
  if (isStoppedOutcome(shown.outcome)) {
    return STOPPED_SUMMARY;
  }
  const review = shown.rows.review.reduce((sum, row) => sum + row.count, 0);
  if (review > 0) {
    return `${review} to review`;
  }
  return shown.rows.counts
    .slice(0, SUMMARY_TALLIES)
    .map((row) => `${row.kind} ${row.count}`)
    .join(", ");
}

/**
 * One review kind as a table row: the kind (marked when an error), its
 * count, and the operator's action, empty for a tally.
 * @param {Document} doc
 * @param {{kind: string, count: number, error?: boolean, action?: string}} row
 */
export function kindRow(doc, row) {
  const tr = doc.createElement("tr");
  const label = row.error ? `${row.kind} (error)` : row.kind;
  for (const text of [label, String(row.count), row.action ?? ""]) {
    const td = doc.createElement("td");
    td.textContent = text;
    tr.append(td);
  }
  return tr;
}

/**
 * The line naming a stage's last recorded run, when in words (left out when
 * the record holds no time), and whether it is stale.
 * @param {Record<string, any> | undefined} record
 * @param {boolean} stale
 * @param {import("./when.js").Clock} clock
 */
export function lastRunText(record, stale, clock) {
  if (record === undefined) {
    return "Not run yet.";
  }
  // A record with no time (or a time not a string) names only its outcome.
  const when =
    typeof record.at === "string" ? `, ${readableTime(record.at, clock)}` : "";
  const last = `Last run: ${outcomeLabel(record.outcome)}${when}.`;
  return stale
    ? `${last} Stale: an input changed since, or the stage before ran again.`
    : last;
}

/**
 * The last run line's tooltip: the record's full time, or "" when none.
 * @param {Record<string, any> | undefined} record
 */
export function lastRunTitle(record) {
  return typeof record?.at === "string" ? record.at : "";
}

/**
 * The pane's first line and its tooltip. A run Stop or its time limit ended
 * this session says so first, "Stopped today at 12:35 PM.", its full time
 * the tooltip, then names any recorded run; else the last run line.
 * @param {Record<string, any> | undefined} record
 * @param {boolean} stale
 * @param {import("./when.js").Clock} clock
 * @param {string} [stoppedAt] the stop's ISO time, when this session's run stopped
 */
export function statusLine(record, stale, clock, stoppedAt) {
  if (stoppedAt === undefined) {
    return {
      text: lastRunText(record, stale, clock),
      title: lastRunTitle(record),
    };
  }
  const stopped = `Stopped ${timePhrase(stoppedAt, clock)}.`;
  return {
    text:
      record === undefined
        ? stopped
        : `${stopped} ${lastRunText(record, stale, clock)}`,
    title: stoppedAt,
  };
}

/**
 * The stop time to keep for a run that ended as `shown`: its ISO time when
 * Stop or the time limit ended it, else undefined.
 * @param {{outcome: string}} shown
 * @param {number} now
 */
export function stopTime(shown, now) {
  return isStoppedOutcome(shown.outcome)
    ? new Date(now).toISOString()
    : undefined;
}

/**
 * Each line as an `li`, for a list.
 * @param {Document} doc
 * @param {string[]} lines
 */
export function listItems(doc, lines) {
  return lines.map((text) => {
    const li = doc.createElement("li");
    li.textContent = text;
    return li;
  });
}

/**
 * @typedef {{headline: string, error: string, file: string}} TomlError
 */

/** Config file names that a broken-TOML refusal may open in the editor. */
const ALLOWED_TOML_FILES = new Set([
  "rules.toml",
  "overrides.toml",
  "export.toml",
]);

/**
 * The structured broken-TOML refusal from a backend run reply, or null when
 * the reply carries none.
 * @param {string} stageLabel
 * @param {any} reply
 * @returns {TomlError | null}
 */
export function tomlErrorFrom(stageLabel, reply) {
  const err = reply?.result?.toml_error;
  if (
    reply?.exit !== 2 ||
    typeof err?.file !== "string" ||
    !ALLOWED_TOML_FILES.has(err.file) ||
    typeof err?.error !== "string"
  ) {
    return null;
  }
  return {
    headline: `Couldn't run ${stageLabel}: ${err.file} has an error.`,
    error: err.error,
    file: err.file,
  };
}

/**
 * Wire a broken-TOML refusal box: headline, loader error, and Open in Editor.
 * @param {{box: HTMLElement, headline: HTMLElement, detail: HTMLElement,
 *   open: HTMLButtonElement}} els
 * @param {{ask: (action: string, request: object) => Promise<any>,
 *   folder: () => string | null}} deps
 */
export function mountTomlErrorBox(els, deps) {
  /** @type {string | null} */
  let file = null;
  els.open.addEventListener("click", () => {
    const folder = deps.folder();
    if (folder !== null && file !== null) {
      deps.ask("open-file", { path: inFolder(folder, file) });
    }
  });
  return {
    /** @param {TomlError | null} error */
    show(error) {
      file = error === null ? null : error.file;
      els.box.hidden = error === null;
      els.headline.textContent = error === null ? "" : error.headline;
      els.detail.textContent = error === null ? "" : error.error;
    },
  };
}

/**
 * Draw what both panes show of a run, or clear it when `shown` is undefined:
 * the outcome, the refusal or broken-TOML error, the report, the kinds table,
 * and the cut line. An empty report hides the Report heading and box. The table
 * holds each review kind, then each other count, one row apiece; with no rows
 * it and its heading are hidden, so no headers sit over nothing.
 * @param {Document} doc
 * @param {Record<string, any>} els
 * @param {{show: (notice: any) => void}} cutLine
 * @param {{show: (error: TomlError | null) => void}} tomlErrorBox
 * @param {{outcome: string, refusal: string, report: string,
 *   rows: {review: any[], counts: any[]}, cut: any,
 *   tomlError?: TomlError | null} | undefined} shown
 */
export function renderShownCore(doc, els, cutLine, tomlErrorBox, shown) {
  els.outcome.textContent = shown?.outcome ?? "";
  els.refusal.textContent = shown?.refusal ?? "";
  tomlErrorBox.show(shown?.tomlError ?? null);
  const report = shown?.report ?? "";
  els.report.textContent = report;
  // An empty report draws no box: the heading and box show only with text.
  els.report.hidden = report === "";
  els.reportHeading.hidden = report === "";
  const rows = [...(shown?.rows.review ?? []), ...(shown?.rows.counts ?? [])];
  els.kinds.replaceChildren(...rows.map((row) => kindRow(doc, row)));
  els.kindsTable.hidden = rows.length === 0;
  els.kindsHeading.hidden = rows.length === 0;
  cutLine.show(shown?.cut ?? null);
}

/**
 * A maker of view checks: each call takes the view and the project now, and
 * answers a check that both are still the same.
 * @param {() => number} view the pane's own counter
 * @param {() => number} generation the open project's
 * @returns {() => () => boolean}
 */
export function viewCheck(view, generation) {
  return () => {
    const mine = view();
    const project = generation();
    return () => mine === view() && project === generation();
  };
}
