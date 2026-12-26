// sidebar.js: the sidebar's rows drawn from the open project and this
// session's runs.
//
// A stage row shows its last recorded outcome, a Stale mark, and the counts
// of this session's latest run, with a colored dot before the outcome:
// decorative only (the text carries the meaning), it names the row's state
// for the stylesheet. A run Stop or its time limit ended this session reads
// "Stopped" in the outcome's place, with no counts, and its dot is amber, not
// red: a stop is the operator's choice, not a failure. A
// Review row shows how many entries its medium's latest resolve this session
// left undecided, with a dot for that count alone, never a run's outcome. Every string reaches the DOM through textContent.
import { outcomeLabel } from "./outcome.js";
import { STOPPED_SUMMARY } from "./run_shared.js";
import { STAGES } from "./stages.js";

/** Each Review row's medium and the resolve stage that counts its entries. */
const REVIEW_ROWS = Object.freeze({
  film: "resolve-film",
  book: "resolve-book",
});

/**
 * A Review row's counts: "<n> undecided", or "" when no resolve ran.
 * @param {number | null} count
 */
export function undecidedText(count) {
  return count === null ? "" : `${count} undecided`;
}

/**
 * A Review row's dot: "none" (gray) when no resolve said, "undecided" (amber)
 * while any entry is, else "decided" (green).
 * @param {number | null} count
 */
export function reviewDotState(count) {
  if (count === null) {
    return "none";
  }
  return count > 0 ? "undecided" : "decided";
}

/** The outcomes of a run that finished its work. */
const DONE_OUTCOMES = Object.freeze(["clean", "written-with-items"]);

/** What a run row says, in the outcome's place, for a run that was stopped. */
const STOPPED_STATE = "Stopped";

/**
 * A run row's dot: "none" (gray) never run, "stopped" (amber) stopped,
 * "failed" (red) refused or an outcome the page does not know, "stale"
 * (amber), else "done" (green). A run this session that Stop or its time
 * limit ended (its counts read `stopped`) is "stopped" whatever the record
 * from before it says.
 * @param {{outcome: unknown} | undefined} record
 * @param {boolean} stale
 * @param {string} counts
 */
export function dotState(record, stale, counts) {
  if (counts === STOPPED_SUMMARY || record?.outcome === "stopped") {
    return "stopped";
  }
  if (record === undefined) {
    return "none";
  }
  if (!DONE_OUTCOMES.includes(String(record.outcome))) {
    return "failed";
  }
  return stale ? "stale" : "done";
}

/**
 * A run row's state text from its record: "Not run", or the outcome's label.
 * @param {{outcome: unknown} | undefined} record
 */
function stateText(record) {
  return record === undefined ? "Not run" : outcomeLabel(record.outcome);
}

/**
 * @typedef {{
 *   stages: Record<string, any>,
 *   stale: Set<string>,
 *   summary: (stage: string) => string,
 *   undecided: (stage: string) => number | null,
 * }} SidebarState
 */

/**
 * Draw every sidebar row from `state`.
 * @param {HTMLElement} nav
 * @param {SidebarState} state
 */
export function renderSidebar(nav, state) {
  /** @type {(selector: string) => HTMLElement} */
  const find = (selector) =>
    /** @type {HTMLElement} */ (nav.querySelector(selector));
  for (const stage of STAGES) {
    const record = state.stages[stage];
    const stale = state.stale.has(stage);
    const counts = state.summary(stage);
    const stopped = counts === STOPPED_SUMMARY;
    find(`#nav-${stage} .stage-state`).textContent = stopped
      ? STOPPED_STATE
      : stateText(record);
    find(`#nav-${stage} .stale-mark`).hidden = !stale;
    find(`#nav-${stage} .stage-counts`).textContent = stopped ? "" : counts;
    find(`#nav-${stage} .state-dot`).dataset.state = dotState(
      record,
      stale,
      counts,
    );
  }
  for (const [medium, stage] of Object.entries(REVIEW_ROWS)) {
    const count = state.undecided(stage);
    find(`#nav-review-${medium} .stage-counts`).textContent =
      undecidedText(count);
    find(`#nav-review-${medium} .state-dot`).dataset.state =
      reviewDotState(count);
  }
}
