// stages.js: which recorded stages are stale.
//
// `project.stages` holds each stage's last run as the backend recorded it
// (`{outcome, at, inputs}`, `inputs` the SHA-256 of the one TOML the stage
// reads, null when that file did not exist). `project.inputs` holds the
// current SHA-256 of each TOML by file name (null when absent), as the
// backend last reported it. A stage is stale when its TOML changed since it
// ran (a save, an appended override), or when the stage it builds on ran
// after it. Staleness is transitive: a stale stage marks every stage
// downstream of it stale too, so a saved rules.toml marks parse, both
// resolves, and both exports. A stage never run is not stale (nor does it
// pass staleness on), and an input the project does not report is not
// judged.

/** Every stage the sidebar marks, upstream before downstream. */
export const STAGES = Object.freeze([
  "survey",
  "parse",
  "resolve-film",
  "resolve-book",
  "export-letterboxd",
  "export-goodreads",
]);

/** The TOML each stage reads; survey reads none. */
export const INPUT_FILE = Object.freeze({
  parse: "rules.toml",
  "resolve-film": "overrides.toml",
  "resolve-book": "overrides.toml",
  "export-letterboxd": "export.toml",
  "export-goodreads": "export.toml",
});

/** The stage whose output each stage reads. */
export const UPSTREAM = Object.freeze({
  "resolve-film": "parse",
  "resolve-book": "parse",
  "export-letterboxd": "resolve-film",
  "export-goodreads": "resolve-book",
});

/**
 * `value` when it is a plain object, else an empty one.
 * @param {unknown} value
 * @returns {Record<string, any>}
 */
function objectOr(value) {
  const isObject =
    value !== null && typeof value === "object" && !Array.isArray(value);
  return isObject ? /** @type {Record<string, any>} */ (value) : {};
}

/**
 * Whether time `later` is readably after time `earlier`.
 * @param {unknown} later
 * @param {unknown} earlier
 */
function isAfter(later, earlier) {
  // Date.parse of a non-string, or of unreadable text, is NaN, and every
  // comparison with NaN is false: an unreadable time is never "later".
  return Date.parse(String(later)) > Date.parse(String(earlier));
}

/**
 * Whether a stage's TOML changed since its run.
 * @param {string} stage
 * @param {Record<string, any>} record
 * @param {Record<string, any>} inputs
 */
function inputChanged(stage, record, inputs) {
  const file = /** @type {Record<string, string>} */ (INPUT_FILE)[stage];
  if (file === undefined || !Object.hasOwn(inputs, file)) {
    return false;
  }
  return (record.inputs ?? null) !== (inputs[file] ?? null);
}

/**
 * The stages an input change or a later upstream run has outdated, directly
 * or through a stale stage upstream of them.
 * @param {unknown} project
 * @returns {Set<string>}
 */
export function staleStages(project) {
  const known = objectOr(project);
  const stages = objectOr(known.stages);
  const inputs = objectOr(known.inputs);
  /** @type {Set<string>} */
  const stale = new Set();
  for (const stage of STAGES) {
    if (!Object.hasOwn(stages, stage)) {
      continue;
    }
    const record = objectOr(stages[stage]);
    const upstream = /** @type {Record<string, string>} */ (UPSTREAM)[stage];
    const before = upstream === undefined ? undefined : stages[upstream];
    const outdated =
      before !== undefined &&
      (stale.has(upstream) || isAfter(objectOr(before).at, record.at));
    if (outdated || inputChanged(stage, record, inputs)) {
      stale.add(stage);
    }
  }
  return stale;
}
