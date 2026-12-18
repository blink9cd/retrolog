// A run Stop ended this session, as each pane's first line tells it, and the
// Report heading and box, which an empty report hides.
import assert from "node:assert/strict";
import test from "node:test";

import { BridgeError } from "../js/bridge.js";
import { findElements } from "../js/elements.js";
import { renderShownCore, statusLine } from "../js/run_shared.js";
import { mountRunView } from "../js/run_view.js";
import { timePhrase } from "../js/when.js";
import { envelope, fakeTimers, loadPage, settle } from "./dom_helpers.mjs";
import { NOW, ROUND, pane } from "./pane_harness.mjs";

/** The run's clock: 2026-12-20 at 12:35 PM UTC. */
const STOP = Date.parse("2026-12-20T12:35:00Z");

/** The ISO time a stop at `STOP` is kept as. */
const STOP_ISO = new Date(STOP).toISOString();

test("the status line: never run, last run, and a stop before or after one", () => {
  const clock = { now: STOP, timeZone: "UTC" };
  assert.deepEqual(statusLine(undefined, false, clock), {
    text: "Not run yet.",
    title: "",
  });
  const record = { outcome: "clean", at: "2026-12-19T18:04:00Z" };
  assert.deepEqual(statusLine(record, false, clock), {
    text: "Last run: Clean, yesterday at 6:04 PM.",
    title: "2026-12-19T18:04:00Z",
  });
  // A stop says what happened, with its full time as the tooltip.
  assert.deepEqual(statusLine(undefined, true, clock, STOP_ISO), {
    text: "Stopped today at 12:35 PM.",
    title: STOP_ISO,
  });
  // A run recorded before the stop is still named after it.
  assert.deepEqual(statusLine(record, true, clock, STOP_ISO), {
    text:
      "Stopped today at 12:35 PM. Last run: Clean, yesterday at 6:04 PM." +
      " Stale: an input changed since, or the stage before ran again.",
    title: STOP_ISO,
  });
  const later = { now: Date.parse("2026-12-22T09:00:00Z"), timeZone: "UTC" };
  assert.equal(
    statusLine(undefined, false, later, STOP_ISO).text,
    "Stopped on Dec 20 at 12:35 PM.",
  );
});

/** A run pane over the real page whose calls answer from `calls`, in turn. */
function runPane(calls) {
  const win = loadPage();
  const els = findElements(win.document).run;
  const view = mountRunView(win.document, els, {
    call: async () => calls.shift()(),
    ask: async () => ({}),
    folder: () => "/p",
    record: () => undefined,
    isStale: () => false,
    blockReason: () => "",
    setRunning: () => undefined,
    afterRun: async () => undefined,
    problem: () => undefined,
    refuse: () => undefined,
    copy: async () => undefined,
    checkToken: async () => null,
    now: () => STOP,
    timers: fakeTimers(),
  });
  view.show("resolve-book");
  return { els, view };
}

test("a run view stopped this session says when, until a run or a reset", async () => {
  const stopped = () => {
    throw new BridgeError("canceled", "stopped");
  };
  const clean = () => envelope({ outcome: "clean", counts: {} }, 0, "ok\n");
  const { els, view } = runPane([stopped, clean, stopped]);
  assert.equal(els.last.textContent, "Not run yet.");
  await view.run();
  assert.equal(els.outcome.textContent, "Stopped");
  const words = `Stopped ${timePhrase(STOP_ISO, { now: STOP })}.`;
  assert.equal(els.last.textContent, words);
  assert.equal(els.last.title, STOP_ISO);
  // Another stage never ran: it still says so.
  view.show("parse");
  assert.equal(els.last.textContent, "Not run yet.");
  assert.equal(els.last.title, "");
  view.show("resolve-book");
  assert.equal(els.last.textContent, words);
  // A run that ends forgets the stop.
  await view.run();
  assert.equal(els.last.textContent, "Not run yet.");
  await view.run();
  assert.equal(els.last.textContent, words);
  view.reset();
  assert.equal(els.last.textContent, "Not run yet.");
});

test("an export stopped this session says when, until its next run", async () => {
  let next = () => {
    throw new BridgeError("timeout", "limit");
  };
  const t = pane({ call: () => next() });
  await t.view.run("round");
  await settle();
  assert.equal(t.els.outcome.textContent, "Stopped at the time limit");
  const stamp = new Date(NOW).toISOString();
  assert.equal(
    t.els.last.textContent,
    `Stopped ${timePhrase(stamp, { now: NOW })}.`,
  );
  assert.equal(t.els.last.title, stamp);
  t.view.show("goodreads");
  assert.equal(t.els.last.textContent, "Not run yet.");
  t.view.show("letterboxd");
  next = () => ROUND;
  await t.view.run("round");
  assert.equal(t.els.last.textContent, "Not run yet.");
  assert.equal(t.els.last.title, "");
});

test("an empty report hides the Report heading and box; text shows them", () => {
  const win = loadPage();
  const doc = win.document;
  for (const id of ["report-heading", "export-report-heading"]) {
    assert.equal(doc.getElementById(id).hidden, true, id);
  }
  const els = findElements(doc).run;
  assert.equal(els.report.hidden, true);
  const cutLine = { show: () => undefined };
  const tomlErrorBox = { show: () => undefined };
  const shown = (report) => ({
    outcome: "Clean",
    refusal: "",
    report,
    rows: { review: [], counts: [] },
    cut: null,
  });
  renderShownCore(doc, els, cutLine, tomlErrorBox, shown(""));
  assert.equal(els.report.hidden, true);
  assert.equal(els.reportHeading.hidden, true);
  renderShownCore(doc, els, cutLine, tomlErrorBox, shown("ok\n"));
  assert.equal(els.report.hidden, false);
  assert.equal(els.reportHeading.hidden, false);
  assert.equal(els.report.textContent, "ok\n");
  renderShownCore(doc, els, cutLine, tomlErrorBox, undefined);
  assert.equal(els.report.hidden, true);
  assert.equal(els.reportHeading.hidden, true);
  const exportEls = findElements(doc).export;
  assert.equal(exportEls.reportHeading.id, "export-report-heading");
});
