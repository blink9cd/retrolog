// kind_actions.js: what the operator does about each review kind, per tool.
//
// Data only, and the one place the page holds it. Each row is
// `[kind, error, action]`, quoted from the "What the operator does" column of
// the tool's own companion doc (<tool>/<tool>.md),
// with the code spans' backticks dropped, since the page shows plain text.
// tests/test_outcome.mjs reads those docs and fails when a row here drifts.
//
// Rows are in each doc's table order, which is the order the tool's
// review.md lists its kinds in, errors first. The Goodreads table is
// retrolog_export.md's "Goodreads review kinds" plus the five film kinds that
// doc says a book shares (held-ambiguous, held-failed, omitted, skipped, and
// formula-cell), placed errors first.
//
// APP_ACTIONS holds the few actions the page words its own way, because the
// doc's names a command-line option where the app has a setting.

/**
 * One frozen table row.
 * @param {string} kind
 * @param {boolean} error
 * @param {string} action
 * @returns {readonly [string, boolean, string]}
 */
function row(kind, error, action) {
  return Object.freeze(
    /** @type {[string, boolean, string]} */ ([kind, error, action]),
  );
}

/** The review-kind tables, by tool (and, for export, service). */
export const KIND_TABLES = Object.freeze({
  parse: Object.freeze([
    row(
      "read-error",
      true,
      "Repair or convert the file, raise --max-bytes, or exclude it.",
    ),
    row("no-medium", true, "Add a glob, or --exclude the file."),
    row(
      "rule-file-missing",
      true,
      "Fix the rule's file (relative to --path, / separators), or delete the rule.",
    ),
    row("override-mismatch", true, "Fix the override's line or expect."),
    row("term-mismatch", true, "Fix the block's lines or expect."),
    row(
      "unparsed",
      false,
      "Ignore it, or add a heading pattern or a skip override.",
    ),
    row("unrated", false, "Rate it by hand later, or add a rating override."),
    row(
      "unplaced",
      false,
      "Add a [[terms]] block, an earlier_words or later_words word, or a folder pattern.",
    ),
    row(
      "color-outlier",
      false,
      "Add that color to colors, or widen color_tolerance.",
    ),
    row(
      "shape-conflict",
      false,
      "Check the line; correct that glyph's [shapes] entry or add an override.",
    ),
    row("unknown-code", false, "Add a rating, unrated, or title override."),
    row("stray-mark", false, "Check the line by eye."),
    row("no-color", false, "Add a rating override."),
    row(
      "heading-with-rating",
      false,
      "Narrow the heading pattern or the section word if the line is an entry; otherwise nothing.",
    ),
    row("legend", false, "Nothing; it confirms the colors."),
    row("legend-order", false, "Check colors against the file's own legend."),
    row("override-applied", false, "Nothing; it records the change."),
    row("progress-skipped", false, "Nothing."),
    row("progress-unmatched", false, "Rate it, or skip it."),
    row("skipped", false, "Nothing."),
  ]),
  resolve: Object.freeze([
    row("override-unused", true, "Fix its title, file, or line, or delete it."),
    row("override-mismatch", true, "Fix its line or title."),
    row(
      "failed",
      true,
      "Re-run; settle it by an override if it keeps failing.",
    ),
    row(
      "ambiguous",
      false,
      "Add an override with the right id, unresolvable, or skip.",
    ),
    row(
      "suspect-exact",
      false,
      "Confirm by adding an override with the listed id, the right id, unresolvable, or skip.",
    ),
    row(
      "not-found",
      false,
      "Add an override, or accept it: export sends it by title (and year when known), with no id.",
    ),
    row(
      "most-voted",
      false,
      "Check the choice; if it is the wrong film, add an override with the right id.",
    ),
    row(
      "variant",
      false,
      "Check the match; if it is the wrong film, add an override with the right id.",
    ),
    row(
      "re-searched",
      false,
      "Check the match; if it is the wrong film, add an override.",
    ),
    row(
      "no-isbn",
      false,
      "Add an isbn13 override, or accept it: export sends title and author.",
    ),
    row("override-applied", false, "Nothing; it records the change."),
  ]),
  "export-letterboxd": Object.freeze([
    row(
      "held-ambiguous",
      true,
      "Settle it with a resolve override, rerun resolve, then this tool.",
    ),
    row("held-failed", true, "Rerun resolve, then this tool."),
    row(
      "held-split",
      true,
      "Settle the title with a resolve override, rerun resolve, then this tool.",
    ),
    row("held-no-title", true, "Add it on Letterboxd by hand."),
    row(
      "omitted",
      false,
      "Nothing; remove the entry to have it considered again.",
    ),
    row(
      "skipped",
      false,
      "Nothing; remove the override and rerun resolve to consider it again.",
    ),
    row(
      "on-service",
      false,
      "Nothing; check the match when it was by title alone.",
    ),
    row(
      "same-date",
      false,
      "Nothing; the diary entry already records that watch.",
    ),
    row(
      "logged-no-stars",
      false,
      "Nothing; rerate it by hand if the lists' rating should win.",
    ),
    row("watched-only", false, "Nothing."),
    row(
      "override-unchecked",
      false,
      "Rerun resolve to ask for the details again, or confirm by hand that the film is not already on the account before importing.",
    ),
    row("by-title", false, "Check the match in the import preview."),
    row("unrated", false, "Rate it by hand on Letterboxd."),
    row("undated", false, "Nothing, or log the date by hand."),
    row(
      "formula-cell",
      false,
      "Inspect review.md, and never open the import CSVs in a spreadsheet: upload them as written.",
    ),
  ]),
  "export-goodreads": Object.freeze([
    row(
      "held-ambiguous",
      true,
      "Settle it with a resolve override, rerun resolve, then this tool.",
    ),
    row("held-failed", true, "Rerun resolve, then this tool."),
    row(
      "held-split",
      true,
      "Give every read the same answer with title-only resolve overrides, one for each list title the reads carry, rerun resolve, then this tool. If the books are in fact different, name one in [[goodreads.omit]] instead and add it on Goodreads by hand; an entry cannot tell apart two books listed under one title and year.",
    ),
    row("held-no-title", true, "Add it on Goodreads by hand."),
    row(
      "omitted",
      false,
      "Nothing; remove the entry to have it considered again.",
    ),
    row(
      "skipped",
      false,
      "Nothing; remove the override and rerun resolve to consider it again.",
    ),
    row(
      "on-service",
      false,
      "Nothing; check the match when it was by title alone.",
    ),
    row(
      "remove-first",
      false,
      'Remove it from Goodreads before the import (see "Books already on a shelf").',
    ),
    row(
      "by-title",
      false,
      "After the import, check that Goodreads matched the right edition.",
    ),
    row(
      "title-only",
      false,
      "After the import, check that Goodreads found it; or omit it.",
    ),
    row("author-missing", false, "Rerun resolve to fill the author."),
    row("reread-merged", false, "Nothing."),
    row("unrated", false, "Rate it by hand on Goodreads."),
    row("undated", false, "Nothing, or add the date by hand."),
    row(
      "formula-cell",
      false,
      "Inspect review.md, and never open the import CSVs in a spreadsheet: upload them as written.",
    ),
  ]),
});

/** The app's own wording for a kind's action, in place of its table's. */
export const APP_ACTIONS = Object.freeze({
  parse: Object.freeze({
    "read-error":
      "Repair or convert the file, or add it to Excludes in Settings.",
    "no-medium":
      "If it is not a film or book list (often it is a music list), add it to Excludes in Settings; if it is one, add a glob for its name to rules.toml in Settings.",
    "rule-file-missing":
      "Fix the rule's file (relative to the lists folder in Settings, / separators), or delete the rule.",
  }),
});
