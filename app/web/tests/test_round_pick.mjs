// The round to check and hand over is picked from the project reply's
// `rounds`, newest first: the checklist lists them, and the export pane lists
// them again with each reply.
import assert from "node:assert/strict";
import test from "node:test";

import { reply } from "./fixtures.mjs";
import { pane, view } from "./pane_harness.mjs";

const READY = reply("check-handover-ready").reply;

test("the round is picked from the project's list, newest first", async () => {
  const t = view({ "check-handover": () => READY });
  t.handover.show();
  const names = [...t.els.round.options].map((option) => option.value);
  assert.deepEqual(names, ["round-002", "round-001"]);
  assert.equal(t.els.round.tagName, "SELECT");
  assert.equal(t.handover.round(), "round-002");
  assert.equal(t.els.check.disabled, false);
  // A round run's new round is listed once the reply's list holds it.
  t.state.rounds = { goodreads: ["round-003", "round-002", "round-001"] };
  t.handover.setRound("round-003");
  assert.equal(t.handover.round(), "round-003");
  // A list that lost the round picked moves to the newest, forgetting the check.
  await t.handover.check();
  t.state.rounds = { goodreads: ["round-002"] };
  t.handover.listRounds();
  assert.equal(t.handover.round(), "round-002");
  assert.equal(t.els.gates.children.length, 0);
  // A list still holding it keeps both the round and the check.
  await t.handover.check();
  t.handover.listRounds();
  assert.equal(t.els.gates.children.length, READY.result.gates.length);
});

test("with no round yet there is nothing to check", async () => {
  const t = view({}, { rounds: { goodreads: [] } });
  assert.equal(t.handover.round(), "");
  assert.equal(t.els.round.disabled, true);
  assert.equal(t.els.check.disabled, true);
  assert.equal(t.els.round.options[0].textContent, "No round yet");
  await t.handover.check();
  assert.deepEqual(t.posted, []);
  const unlisted = view({}, { rounds: {} });
  assert.equal(unlisted.handover.round(), "");
});

test("the round list follows the project's replies", async () => {
  const t = pane();
  const names = () =>
    [...t.els.handover.round.options].map((option) => option.value);
  assert.deepEqual(names(), ["round-004", "round-003", "round-001"]);
  t.state.rounds = { letterboxd: ["round-005", "round-004"] };
  t.view.render();
  assert.deepEqual(names(), ["round-005", "round-004"]);
  assert.equal(t.els.handover.round.value, "round-004");
});
