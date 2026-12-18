// The export pane's runs against the project's life: a Close or an accepted
// Open overtaking one, a refused Open letting one settle, Stop, and the
// sidebar's counts of the session's latest run.
import assert from "node:assert/strict";
import test from "node:test";

import { BridgeError } from "../js/bridge.js";
import { envelope, settle } from "./dom_helpers.mjs";
import { ROUND, pane } from "./pane_harness.mjs";

test("a run a Close overtook writes nothing; one the pane left keeps its result", async () => {
  let release;
  const closed = pane({
    call: () => new Promise((resolve) => (release = resolve)),
  });
  const closing = closed.view.run("round");
  await settle();
  closed.bump();
  closed.view.reset();
  release(ROUND);
  assert.equal(await closing, null);
  assert.deepEqual(closed.log.after, []);
  const left = pane({
    call: () => new Promise((resolve) => (release = resolve)),
  });
  const leaving = left.view.run("round");
  await settle();
  left.view.show("goodreads");
  release(ROUND);
  assert.equal(await leaving, null);
  assert.deepEqual(left.log.after, [ROUND]);
  assert.equal(left.els.handover.round.value, "");
  left.view.show("letterboxd");
  assert.equal(left.els.outcome.textContent, "Clean");
});

test("a refused Open during a run lets it settle: nothing is stuck", async () => {
  let release;
  const t = pane({
    call: () => new Promise((resolve) => (release = resolve)),
    answers: { cancel: () => ({}) },
  });
  const running = t.view.run("dry-run");
  await settle();
  assert.equal(t.els.dry.disabled, true);
  assert.equal(t.els.stop.disabled, false);
  // A project generation bumped with no reset (an Open overtaken before it reset the panes) resets nothing.
  await t.view.stop();
  t.bump();
  release(envelope({ outcome: "clean", files: [] }, 0, "dry\n"));
  assert.notEqual(await running, null);
  assert.deepEqual(t.log.running, [true, false]);
  assert.equal(t.els.dry.disabled, false);
  assert.equal(t.els.stop.disabled, true);
  assert.equal(t.els.outcome.textContent, "Clean");
  assert.deepEqual(
    t.log.posted.map((call) => call.action),
    ["run-export", "cancel"],
  );
});

test("stop asks nothing when no export runs", async () => {
  const t = pane();
  await t.view.stop();
  assert.deepEqual(t.log.posted, []);
});

test("an export row's counts, and a stopped one's", async () => {
  const t = pane({ call: () => ROUND });
  assert.equal(t.view.summary("export-letterboxd"), "");
  await t.view.run("round");
  assert.equal(t.view.summary("export-letterboxd"), "files 1, rows-sent 4");
  const stopped = pane({
    call: () => Promise.reject(new BridgeError("canceled", "stopped")),
  });
  await stopped.view.run("round");
  assert.equal(stopped.view.summary("export-letterboxd"), "stopped");
  assert.equal(stopped.view.summary("export-goodreads"), "");
});

test("a Close while the run's project is read again writes nothing more", async () => {
  const t = pane({ afterRun: async () => t.view.reset() });
  assert.equal(await t.view.run("round"), null);
  assert.equal(t.els.outcome.textContent, "");
  assert.equal(t.view.summary("export-letterboxd"), "");
});
