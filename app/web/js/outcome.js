// outcome.js: a run's outcome as a label, and its review kinds as table rows.
//
// The backend maps each tool's exit code into one `outcome`, the same four
// values for every run, and reports `kinds`, a count per kind. The page shows
// each review kind that occurred beside the operator's action for it, from
// kind_actions.js; any other count (export's `files`, `rows-sent`) is a tally,
// and a kind no table knows is kept as a tally too, never dropped.

import { KIND_TABLES } from "./kind_actions.js";

/** Every outcome the backend reports for a run. */
export const OUTCOMES = Object.freeze([
  "clean",
  "written-with-items",
  "refused",
  "stopped",
]);

/** @type {Readonly<Record<string, string>>} */
const LABELS = Object.freeze({
  clean: "Clean",
  "written-with-items": "Written, with review items",
  refused: "Refused",
  stopped: "Stopped",
});

/**
 * The label for an outcome; an unknown one is named as such.
 * @param {unknown} outcome
 */
export function outcomeLabel(outcome) {
  const key = String(outcome);
  return Object.hasOwn(LABELS, key) ? LABELS[key] : `Unknown outcome: ${key}`;
}

/** @type {Readonly<Record<string, string>>} */
const TABLE_KEYS = Object.freeze({
  "run-parse": "parse",
  "run-resolve": "resolve",
  "run-export letterboxd": "export-letterboxd",
  "run-export goodreads": "export-goodreads",
});

/**
 * The kind table for a run action (and, for `run-export`, its service).
 * @param {string} action
 * @param {string} [service]
 * @returns {ReadonlyArray<readonly [string, boolean, string]>}
 */
export function tableFor(action, service) {
  const key = service === undefined ? action : `${action} ${service}`;
  if (!Object.hasOwn(TABLE_KEYS, key)) {
    throw new RangeError(`no review-kind table for ${key}`);
  }
  return /** @type {Record<string, ReadonlyArray<readonly [string, boolean, string]>>} */ (
    KIND_TABLES
  )[TABLE_KEYS[key]];
}

/**
 * The review kinds that occurred, in table order with their actions, and the
 * other positive counts as tallies, by name. A count that is not a number is
 * not a count, and is left out. `appActions` rewords a kind's action.
 * @param {ReadonlyArray<readonly [string, boolean, string]>} table
 * @param {Record<string, unknown> | undefined} kinds
 * @param {Readonly<Record<string, string>>} [appActions]
 */
export function kindRows(table, kinds, appActions = {}) {
  const counts = Object.entries(kinds ?? {}).filter(
    ([, count]) => typeof count === "number" && count > 0,
  );
  const known = new Set(table.map(([kind]) => kind));
  const found = new Map(counts);
  const review = table
    .filter(([kind]) => found.has(kind))
    .map(([kind, error, action]) => ({
      kind,
      count: /** @type {number} */ (found.get(kind)),
      error,
      action: appActions[kind] ?? action,
    }));
  const tallies = counts
    .filter(([kind]) => !known.has(kind))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([kind, count]) => ({ kind, count: /** @type {number} */ (count) }));
  return { review, counts: tallies };
}
