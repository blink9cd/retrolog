// What the run pane and the export pane draw alike, kept in one module.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  STOPPED,
  STOPPED_SUMMARY,
  errorOutcome,
  isStoppedOutcome,
  kindRow,
  lastRunText,
  lastRunTitle,
  listItems,
  mountTomlErrorBox,
  renderShownCore,
  tomlErrorFrom,
  viewCheck,
} from "../js/run_shared.js";
import { loadPage } from "./dom_helpers.mjs";

/** A pane module's own source text. */
const source = (name) =>
  readFileSync(new URL(`../js/${name}`, import.meta.url), "utf8");

test("no pane keeps its own copy of the shared pieces", () => {
  const panes = ["run_view.js", "export_pane.js", "review_pane.js"];
  for (const name of [...panes, "handover_view.js"]) {
    const text = source(name);
    for (const own of [
      "const STOPPED",
      "function kindRow",
      "function lastRunText",
      "function sameView",
    ]) {
      assert.equal(text.includes(own), false, `${name}: ${own}`);
    }
  }
});

test("a bridge error is a stop or a failure", () => {
  assert.equal(errorOutcome("canceled"), STOPPED.canceled);
  assert.equal(errorOutcome("timeout"), STOPPED.timeout);
  assert.equal(errorOutcome("busy"), "The run failed");
  assert.equal(errorOutcome("toString"), "The run failed");
  assert.equal(isStoppedOutcome("Stopped"), true);
  assert.equal(isStoppedOutcome("Stopped at the time limit"), true);
  assert.equal(isStoppedOutcome("Clean"), false);
  assert.equal(isStoppedOutcome(undefined), false);
  assert.equal(STOPPED_SUMMARY, "stopped");
});

test("a kind row marks an error and holds only text", () => {
  const doc = loadPage().document;
  const row = kindRow(doc, {
    kind: "<b>held</b>",
    count: 2,
    error: true,
    action: "fix",
  });
  assert.deepEqual(
    [...row.children].map((td) => td.textContent),
    ["<b>held</b> (error)", "2", "fix"],
  );
  assert.equal(row.querySelector("b"), null);
  const plain = kindRow(doc, { kind: "by-title", count: 1 });
  assert.equal(plain.children[0].textContent, "by-title");
  // A tally has nothing to do: its third cell is empty, not "undefined".
  assert.equal(plain.children[2].textContent, "");
});

test("the last run line names the outcome, the readable time, and staleness", () => {
  const clock = { now: Date.parse("2026-12-20T18:00:00Z"), timeZone: "UTC" };
  assert.equal(lastRunText(undefined, true, clock), "Not run yet.");
  const record = { outcome: "clean", at: "2026-12-20T17:22:56.691Z" };
  assert.equal(
    lastRunText(record, false, clock),
    "Last run: Clean, today at 5:22 PM.",
  );
  assert.equal(
    lastRunText(
      { outcome: "refused", at: "2026-12-14T09:05:00Z" },
      false,
      clock,
    ),
    "Last run: Refused, Dec 14 at 9:05 AM.",
  );
  assert.equal(
    lastRunText({ outcome: "clean", at: "now" }, false, clock),
    "Last run: Clean, now.",
  );
  assert.match(
    lastRunText(record, true, clock),
    /Stale: an input changed since/,
  );
});

test("a last run with no time names only its outcome", () => {
  const clock = { now: Date.parse("2026-12-20T18:00:00Z"), timeZone: "UTC" };
  // A record with no time, or one not a string, says no "undefined".
  for (const at of [undefined, null, 42]) {
    const record = { outcome: "clean", at };
    assert.equal(lastRunText(record, false, clock), "Last run: Clean.");
    assert.equal(lastRunTitle(record), "");
  }
  assert.equal(
    lastRunText({ outcome: "clean" }, false, clock),
    "Last run: Clean.",
  );
  assert.match(
    lastRunText({ outcome: "clean" }, true, clock),
    /^Last run: Clean\. Stale: /u,
  );
});

test("the last run line keeps the full time as its title", () => {
  assert.equal(lastRunTitle(undefined), "");
  assert.equal(
    lastRunTitle({ outcome: "clean", at: "2026-12-20T17:22:56.691Z" }),
    "2026-12-20T17:22:56.691Z",
  );
  assert.equal(lastRunTitle({ outcome: "clean" }), "");
});

test("the shown core draws a run and clears to nothing", () => {
  const doc = loadPage().document;
  const make = (tag) => doc.createElement(tag);
  const els = {
    outcome: make("p"),
    refusal: make("p"),
    report: make("pre"),
    reportHeading: make("h3"),
    kindsHeading: make("h3"),
    kindsTable: make("table"),
    kinds: make("tbody"),
  };
  const cuts = [];
  const cutLine = { show: (notice) => cuts.push(notice) };
  const tomlErrors = [];
  const tomlErrorBox = { show: (err) => tomlErrors.push(err) };
  const shown = {
    outcome: "Written with items",
    refusal: "",
    report: "<i>report</i>",
    rows: {
      review: [{ kind: "k", count: 1, action: "a" }],
      counts: [
        { kind: "files", count: 7 },
        { kind: "folders", count: 3 },
      ],
    },
    cut: { text: "cut", path: null },
  };
  renderShownCore(doc, els, cutLine, tomlErrorBox, shown);
  assert.equal(els.report.textContent, "<i>report</i>");
  // Each review kind, then each tally, is one row of the table.
  assert.deepEqual(
    [...els.kinds.children].map((tr) =>
      [...tr.children].map((td) => td.textContent),
    ),
    [
      ["k", "1", "a"],
      ["files", "7", ""],
      ["folders", "3", ""],
    ],
  );
  assert.equal(els.kindsTable.hidden, false);
  assert.equal(els.kindsHeading.hidden, false);
  renderShownCore(doc, els, cutLine, tomlErrorBox, undefined);
  assert.equal(els.outcome.textContent, "");
  assert.equal(els.kinds.children.length, 0);
  // No rows: no headers over nothing.
  assert.equal(els.kindsTable.hidden, true);
  assert.equal(els.kindsHeading.hidden, true);
  assert.deepEqual(cuts, [shown.cut, null]);
  assert.deepEqual(tomlErrors, [null, null]);
  assert.equal(listItems(doc, []).length, 0);
});

test("a view check fails once the view or the project moves on", () => {
  let view = 0;
  let generation = 0;
  const check = viewCheck(
    () => view,
    () => generation,
  );
  const first = check();
  assert.equal(first(), true);
  view += 1;
  assert.equal(first(), false);
  const second = check();
  generation += 1;
  assert.equal(second(), false);
});

test("tomlErrorFrom allowlists config files and rejects invalid or missing errors", () => {
  for (const file of ["rules.toml", "overrides.toml", "export.toml"]) {
    assert.deepEqual(
      tomlErrorFrom("Parse", {
        exit: 2,
        result: { toml_error: { file, error: "bad key" } },
      }),
      {
        headline: `Couldn't run Parse: ${file} has an error.`,
        error: "bad key",
        file,
      },
    );
  }
  const rejected = [
    null,
    undefined,
    { exit: 1, result: { toml_error: { file: "rules.toml", error: "x" } } },
    { exit: 2, result: {} },
    { exit: 2, result: { toml_error: { file: "", error: "x" } } },
    { exit: 2, result: { toml_error: { file: "../rules.toml", error: "x" } } },
    { exit: 2, result: { toml_error: { file: "sub/rules.toml", error: "x" } } },
    { exit: 2, result: { toml_error: { file: "other.toml", error: "x" } } },
    { exit: 2, result: { toml_error: { file: 42, error: "x" } } },
    { exit: 2, result: { toml_error: { file: "rules.toml", error: null } } },
    { exit: 2, result: { toml_error: { file: "rules.toml" } } },
  ];
  for (const reply of rejected) {
    assert.equal(tomlErrorFrom("Parse", reply), null);
  }
});

test("mountTomlErrorBox guards null folder or file and normalizes trailing slashes", () => {
  const doc = loadPage().document;
  const els = {
    box: doc.createElement("div"),
    headline: doc.createElement("p"),
    detail: doc.createElement("pre"),
    open: doc.createElement("button"),
  };
  /** @type {string | null} */
  let folder = "/projects/Sample/";
  const calls = [];
  const box = mountTomlErrorBox(els, {
    ask: async (action, request) => calls.push({ action, request }),
    folder: () => folder,
  });
  // Before any error is shown, Open in Editor asks nothing.
  els.open.click();
  assert.deepEqual(calls, []);
  const err = {
    headline: "Couldn't run Parse: rules.toml has an error.",
    error: "bad key",
    file: "rules.toml",
  };
  box.show(err);
  assert.equal(els.box.hidden, false);
  assert.equal(els.headline.textContent, err.headline);
  assert.equal(els.detail.textContent, err.error);
  // With no open folder, Open in Editor asks nothing.
  folder = null;
  els.open.click();
  assert.deepEqual(calls, []);
  // With a folder carrying a trailing slash, inFolder joins cleanly.
  folder = "/projects/Sample/";
  els.open.click();
  assert.deepEqual(calls, [
    { action: "open-file", request: { path: "/projects/Sample/rules.toml" } },
  ]);
  // Clearing the error hides the box and disables subsequent clicks.
  box.show(null);
  assert.equal(els.box.hidden, true);
  assert.equal(els.headline.textContent, "");
  assert.equal(els.detail.textContent, "");
  els.open.click();
  assert.equal(calls.length, 1);
});
