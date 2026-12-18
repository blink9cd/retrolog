// Outcome labels and the per-kind action tables, held against the tools' own docs.
import assert from "node:assert/strict";
import test from "node:test";

import { KIND_TABLES } from "../js/kind_actions.js";
import { OUTCOMES, kindRows, outcomeLabel, tableFor } from "../js/outcome.js";
import { reply, toolDoc } from "./fixtures.mjs";

const HEADER = "| Kind | Error | Meaning | What the operator does |";

/**
 * Every review-kind table in a companion doc, in order, each as
 * `[kind, error, action]` rows with the code spans' backticks dropped.
 */
function docTables(markdown) {
  const lines = markdown.split("\n");
  const tables = [];
  lines.forEach((line, index) => {
    if (line !== HEADER) {
      return;
    }
    const rows = [];
    for (let at = index + 2; lines[at]?.startsWith("| "); at += 1) {
      const cells = lines[at].slice(2, -2).split(" | ");
      assert.equal(cells.length, 4, lines[at]);
      const [kind, error, , action] = cells.map((cell) =>
        cell.replaceAll("`", ""),
      );
      rows.push([kind, error === "yes", action]);
    }
    tables.push(rows);
  });
  return tables;
}

test("the outcomes and their labels", () => {
  assert.deepEqual(OUTCOMES, [
    "clean",
    "written-with-items",
    "refused",
    "stopped",
  ]);
  assert.equal(outcomeLabel("clean"), "Clean");
  assert.equal(
    outcomeLabel("written-with-items"),
    "Written, with review items",
  );
  assert.equal(outcomeLabel("refused"), "Refused");
  assert.equal(outcomeLabel("stopped"), "Stopped");
  assert.equal(outcomeLabel("exploded"), "Unknown outcome: exploded");
  assert.equal(outcomeLabel(undefined), "Unknown outcome: undefined");
  assert.equal(outcomeLabel("toString"), "Unknown outcome: toString");
});

test("the parse table is retrolog_parse.md's, faithfully", () => {
  assert.deepEqual(KIND_TABLES.parse, docTables(toolDoc("retrolog_parse"))[0]);
});

test("the resolve table is retrolog_resolve.md's, faithfully", () => {
  const [table] = docTables(toolDoc("retrolog_resolve"));
  assert.deepEqual(KIND_TABLES.resolve, table);
});

test("the Letterboxd export table is retrolog_export.md's, faithfully", () => {
  const [films] = docTables(toolDoc("retrolog_export"));
  assert.deepEqual(KIND_TABLES["export-letterboxd"], films);
});

test("the Goodreads export table is the book table plus the film kinds it shares", () => {
  const [films, books] = docTables(toolDoc("retrolog_export"));
  const shared = [
    "held-ambiguous",
    "held-failed",
    "omitted",
    "skipped",
    "formula-cell",
  ];
  const expected = [
    ...books,
    ...films.filter(([kind]) => shared.includes(kind)),
  ];
  const sortKey = (rows) => rows.map((row) => row[0]).sort();
  const table = KIND_TABLES["export-goodreads"];
  assert.deepEqual(sortKey(table), sortKey(expected));
  for (const row of table) {
    assert.deepEqual(
      row,
      expected.find(([kind]) => kind === row[0]),
    );
  }
  // Errors first, as each review.md orders its tables.
  const firstWarning = table.findIndex((row) => !row[1]);
  assert.ok(table.slice(firstWarning).every((row) => !row[1]));
});

test("tableFor names the table for a tool and service, or refuses", () => {
  assert.equal(tableFor("run-parse"), KIND_TABLES.parse);
  assert.equal(tableFor("run-resolve"), KIND_TABLES.resolve);
  assert.equal(
    tableFor("run-export", "letterboxd"),
    KIND_TABLES["export-letterboxd"],
  );
  assert.equal(
    tableFor("run-export", "goodreads"),
    KIND_TABLES["export-goodreads"],
  );
  assert.throws(() => tableFor("run-export", "imdb"), RangeError);
  assert.throws(() => tableFor("run-survey"), RangeError);
});

test("kindRows lists each kind that occurred, in table order, with its action", () => {
  const { result } = reply("run-parse-exit1").reply;
  const rows = kindRows(tableFor("run-parse"), result.kinds);
  assert.deepEqual(
    rows.review.map((row) => [row.kind, row.count, row.error]),
    [
      ["no-medium", 1, true],
      ["unparsed", 1, false],
      ["unrated", 2, false],
      ["unplaced", 1, false],
      ["unknown-code", 1, false],
      ["legend", 1, false],
      ["override-applied", 1, false],
      ["progress-skipped", 1, false],
    ],
  );
  assert.equal(rows.review[0].action, "Add a glob, or --exclude the file.");
  assert.deepEqual(rows.counts, []);
});

test("kindRows keeps a count that is no review kind as a tally", () => {
  const { result } = reply("run-export-held").reply;
  const rows = kindRows(tableFor("run-export", "letterboxd"), result.kinds);
  assert.equal(rows.review[0].kind, "held-ambiguous");
  assert.equal(rows.review.length, 15);
  assert.deepEqual(rows.counts, [
    { kind: "files", count: 2 },
    { kind: "films-sent", count: 6 },
    { kind: "rows-cut", count: 2 },
    { kind: "rows-sent", count: 7 },
  ]);
});

test("kindRows keeps a kind the table does not know, never dropping it", () => {
  const rows = kindRows(tableFor("run-resolve"), {
    "brand-new": 3,
    ambiguous: 0,
    failed: "2",
  });
  assert.deepEqual(rows.review, []);
  assert.deepEqual(rows.counts, [{ kind: "brand-new", count: 3 }]);
});

test("kindRows with no kinds is empty", () => {
  assert.deepEqual(kindRows(KIND_TABLES.parse, undefined), {
    review: [],
    counts: [],
  });
});
