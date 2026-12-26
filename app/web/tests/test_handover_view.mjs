// The handover checklist: gates as rows, the ticks, and Hand over's guard:
// confirm, then record, and only then reveal.
import assert from "node:assert/strict";
import test from "node:test";

import { canHandOver } from "../js/gates.js";
import { timePhrase } from "../js/when.js";
import {
  DECLINED,
  NO_REPLY,
  alreadyText,
  withTick,
} from "../js/handover_view.js";
import { envelope, settle } from "./dom_helpers.mjs";
import { reply } from "./fixtures.mjs";
import { FOLDER, actionsOf, view } from "./pane_harness.mjs";

const TODO = reply("check-handover-todo").reply;
const READY = reply("check-handover-ready").reply;
const TICK = "a".repeat(64);

/** A check reply holding `result`'s fields over the ready fixture's. */
const ready = (fields = {}) =>
  envelope({
    ...READY.result,
    ...fields,
    summary: { ...READY.result.summary },
  });

const cellsOf = (row) => [...row.children].map((td) => td.textContent);

test("withTick sets and removes one gate's tick, leaving the project as it was", () => {
  const project = { schema: 1, ticks: { letterboxd: { test_film: "t" } } };
  const ticked = withTick(project, "letterboxd", "G4", "x");
  assert.deepEqual(ticked.ticks.letterboxd, {
    test_film: "t",
    fresh_export: "x",
  });
  assert.deepEqual(project.ticks.letterboxd, { test_film: "t" });
  const unticked = withTick(ticked, "letterboxd", "G5", null);
  assert.deepEqual(unticked.ticks.letterboxd, { fresh_export: "x" });
  assert.deepEqual(withTick({ schema: 1 }, "goodreads", "G6", "r").ticks, {
    goodreads: { remove_first: "r" },
  });
});

test("alreadyText names the handover's readable time, or says nothing", () => {
  const clock = { now: Date.parse("2026-12-21T09:00:00Z"), timeZone: "UTC" };
  assert.equal(alreadyText(null, clock), "");
  assert.equal(
    alreadyText({ at: "2026-12-20T18:04:11Z" }, clock),
    "These files were already handed over yesterday at 6:04 PM.",
  );
  assert.equal(
    alreadyText({ at: "2026-12-02T18:04:11Z" }, clock),
    "These files were already handed over on Dec 2 at 6:04 PM.",
  );
  // A record with no readable time keeps the gates' own wording.
  assert.equal(
    alreadyText({}, clock),
    "These files were already handed over on an earlier date.",
  );
  assert.equal(
    alreadyText({ at: "soon" }, clock),
    "These files were already handed over on soon.",
  );
});

test("a check lists each gate, with a tick box only where a tick can pass", async () => {
  const todo = structuredClone(TODO);
  todo.result.gates.push({ id: "G6", state: "fail", reason: "r", tick: null });
  const t = view(
    { "check-handover": () => todo },
    { service: "letterboxd", rounds: { letterboxd: ["round-001"] } },
  );
  t.els.check.click();
  await settle();
  assert.deepEqual(t.posted[0].request, {
    folder: FOLDER,
    service: "letterboxd",
    round: "round-001",
  });
  const rows = [...t.els.gates.children];
  assert.deepEqual(
    rows.map((row) => row.firstChild.textContent),
    ["G1", "G2", "G3", "G4", "G5", "G6"],
  );
  assert.equal(rows[3].querySelector("#gate-state-G4").textContent, "To do");
  assert.equal(
    rows[3].querySelector(".hint").textContent,
    "tick needed for this account export",
  );
  assert.equal(rows[0].querySelector("input"), null);
  assert.equal(rows[5].querySelector("input"), null);
  const box = rows[3].querySelector("#gate-tick-G4");
  assert.equal(box.checked, false);
  assert.equal(
    box.getAttribute("aria-label"),
    "I downloaded this account export from the site just now, after the last import",
  );
  assert.equal(t.els.go.disabled, true);
  assert.equal(t.els.already.textContent, "");
  assert.equal(t.changes(), 1);
});

test("every gate passed turns Hand over on, its ticks shown as ticked", async () => {
  const t = view({ "check-handover": () => READY });
  await t.handover.check();
  assert.equal(t.els.go.disabled, false);
  assert.equal(t.win.document.getElementById("gate-tick-G4").checked, true);
  assert.equal(cellsOf(t.els.gates.children[0]).length, 4);
});

test("a refused check says why; a failed or overtaken one writes nothing", async () => {
  const refused = view({
    "check-handover": () => envelope({}, 2, "no round.json in round-009\n"),
  });
  await refused.handover.check();
  assert.equal(refused.els.result.textContent, "no round.json in round-009");
  assert.equal(refused.els.gates.children.length, 0);
  const bare = view({
    "check-handover": () => envelope({ ready: false, handed_over: null }),
  });
  await bare.handover.check();
  assert.equal(bare.els.gates.children.length, 0);
  assert.equal(bare.els.go.disabled, true);
  const failed = view({ "check-handover": () => null });
  await failed.handover.check();
  assert.equal(failed.changes(), 0);
  let answer;
  const t = view({
    "check-handover": () => new Promise((resolve) => (answer = resolve)),
  });
  const checking = t.handover.check();
  await settle();
  t.els.round.value = "round-002";
  t.els.round.dispatchEvent(new t.win.Event("change"));
  answer(READY);
  await checking;
  assert.equal(t.els.gates.children.length, 0);
  assert.equal(t.els.go.disabled, true);
});

test("ticking stores the gate's own tick and checks again; unticking removes it", async () => {
  const t = view(
    { "check-handover": () => TODO },
    { project: { ticks: { goodreads: { remove_first: "r" } } } },
  );
  await t.handover.check();
  const box = t.win.document.getElementById("gate-tick-G4");
  box.checked = true;
  box.dispatchEvent(new t.win.Event("change"));
  await settle();
  assert.deepEqual(t.saved[0].ticks.goodreads, {
    remove_first: "r",
    fresh_export: TICK,
  });
  assert.deepEqual(actionsOf(t.posted), ["check-handover", "check-handover"]);
  const again = t.win.document.getElementById("gate-tick-G4");
  again.checked = false;
  again.dispatchEvent(new t.win.Event("change"));
  await settle();
  assert.deepEqual(t.saved[1].ticks.goodreads, { remove_first: "r" });
});

test("a tick with no project, or one a Close overtook, checks nothing again", async () => {
  const t = view({ "check-handover": () => TODO });
  await t.handover.check();
  t.state.project = null;
  const box = t.win.document.getElementById("gate-tick-G4");
  box.checked = true;
  box.dispatchEvent(new t.win.Event("change"));
  await settle();
  assert.deepEqual(t.saved, []);
  const closed = view({ "check-handover": () => TODO });
  await closed.handover.check();
  closed.state.onSave = closed.bump;
  const other = closed.win.document.getElementById("gate-tick-G4");
  other.checked = true;
  other.dispatchEvent(new closed.win.Event("change"));
  await settle();
  assert.equal(closed.saved.length, 1);
  assert.deepEqual(actionsOf(closed.posted), ["check-handover"]);
});

test("a cut file list says so, with no Show in Finder into the held round", async () => {
  for (const handedOver of [null, { at: "2026-12-20" }]) {
    const cut = ready({ handed_over: handedOver });
    cut.result.summary.truncated = true;
    cut.result.summary.whole = "export/goodreads/round-001/round.json";
    const t = view({ "check-handover": () => cut });
    await t.handover.check();
    assert.equal(t.els.cut.box.hidden, false);
    assert.match(t.els.cut.text.textContent, /round-001\/round\.json/);
    assert.equal(t.els.cut.reveal.hidden, true);
    t.els.cut.reveal.click();
    await settle();
    assert.ok(!actionsOf(t.posted).includes("reveal"));
  }
});

test("Hand over does nothing before a passing check", async () => {
  const t = view({ "check-handover": () => TODO });
  await t.handover.handOver();
  await t.handover.check();
  await t.handover.handOver();
  assert.deepEqual(actionsOf(t.posted), ["check-handover"]);
});

test("a confirm answered false, or not answered, reveals nothing", async () => {
  for (const answer of [{ confirmed: false }, null, { confirmed: "yes" }]) {
    const t = view({ "check-handover": () => READY, confirm: () => answer });
    await t.handover.check();
    await t.handover.handOver();
    assert.equal(t.els.result.textContent, DECLINED);
    assert.deepEqual(actionsOf(t.posted), ["check-handover", "confirm"]);
  }
});

test("the confirm names the files, and a yes records, then reveals the round", async () => {
  const handed = {
    ...READY.result,
    ready: false,
    handed_over: { at: "2026-12-20T18:04:11Z" },
  };
  const checks = [READY, envelope(handed)];
  const t = view({
    "check-handover": () => checks.shift(),
    confirm: () => ({ confirmed: true }),
    "record-handover": () =>
      envelope({ ok: true, failed_gates: [], record: {} }),
  });
  await t.handover.check();
  assert.equal(t.handover.handedOver(), false);
  await t.handover.handOver();
  assert.deepEqual(actionsOf(t.posted), [
    "check-handover",
    "confirm",
    "record-handover",
    "reveal",
    "check-handover",
  ]);
  const confirm = t.posted[1].request;
  assert.equal(confirm.title, "Hand over the Goodreads import files?");
  assert.match(confirm.message, /goodreads-001\.csv: 9 rows/);
  assert.deepEqual(t.posted[2].request, {
    folder: FOLDER,
    service: "goodreads",
    round: "round-001",
  });
  assert.deepEqual(t.posted[3].request, {
    path: `${FOLDER}/export/goodreads/round-001`,
  });
  assert.equal(
    t.els.result.textContent,
    "Handed over round-001: upload its files yourself on Goodreads's import page.",
  );
  assert.equal(
    t.els.already.textContent,
    `These files were already handed over ${timePhrase("2026-12-20T18:04:11Z", { now: t.now })}.`,
  );
  assert.equal(t.els.already.title, "2026-12-20T18:04:11Z");
  assert.equal(t.handover.handedOver(), true);
  assert.equal(t.els.go.disabled, true);
});

test("a recording refused shows the failed gates and reveals nothing", async () => {
  const failed = [{ id: "G4", state: "todo", reason: "stale", tick: null }];
  const t = view({
    "check-handover": () => READY,
    confirm: () => ({ confirmed: true }),
    "record-handover": () =>
      envelope(
        { ok: false, failed_gates: failed, record: null },
        2,
        "refused\n",
      ),
  });
  await t.handover.check();
  await t.handover.handOver();
  assert.equal(t.els.result.textContent, "Not handed over: refused");
  assert.equal(t.els.gates.children.length, 1);
  assert.equal(t.els.go.disabled, true);
  assert.ok(!actionsOf(t.posted).includes("reveal"));
  // The refused check is forgotten: Hand over asks nothing until checked again.
  await t.handover.handOver();
  assert.equal(actionsOf(t.posted).filter((a) => a === "confirm").length, 1);
  const bare = view({
    "check-handover": () => READY,
    confirm: () => ({ confirmed: true }),
    "record-handover": () => envelope({}, 2, "malformed log\n"),
  });
  await bare.handover.check();
  await bare.handover.handOver();
  assert.equal(bare.els.gates.children.length, 0);
});

test("a recording that failed, or that the pane left, writes nothing", async () => {
  const lost = view({
    "check-handover": () => READY,
    confirm: () => ({ confirmed: true }),
    "record-handover": () => null,
  });
  await lost.handover.check();
  await lost.handover.handOver();
  assert.deepEqual(actionsOf(lost.posted), [
    "check-handover",
    "confirm",
    "record-handover",
  ]);
  // No reply: the pane says nothing was revealed, and asks for a new check.
  assert.equal(lost.els.result.textContent, NO_REPLY);
  assert.equal(lost.els.go.disabled, true);
  await lost.handover.handOver();
  assert.equal(lost.posted.length, 3);
  // Refused after the pane moved on: nothing shown.
  let refuse;
  const left = view({
    "check-handover": () => READY,
    confirm: () => ({ confirmed: true }),
    "record-handover": () => new Promise((resolve) => (refuse = resolve)),
  });
  await left.handover.check();
  const going = left.handover.handOver();
  await settle();
  left.bump();
  refuse(envelope({ ok: false, failed_gates: [] }, 2, "refused\n"));
  await going;
  assert.equal(left.els.result.textContent, "");
  // Logged after the pane moved on: still revealed, nothing shown.
  let record;
  const moved = view({
    "check-handover": () => READY,
    confirm: () => ({ confirmed: true }),
    "record-handover": () => new Promise((resolve) => (record = resolve)),
  });
  await moved.handover.check();
  const handing = moved.handover.handOver();
  await settle();
  moved.bump();
  record(envelope({ ok: true, failed_gates: [], record: {} }));
  await handing;
  assert.deepEqual(actionsOf(moved.posted).at(-1), "reveal");
  assert.equal(moved.els.result.textContent, "");
});

test("a confirm the pane left behind goes no further", async () => {
  let answer;
  const t = view({
    "check-handover": () => READY,
    confirm: () => new Promise((resolve) => (answer = resolve)),
  });
  await t.handover.check();
  const going = t.handover.handOver();
  await settle();
  t.bump();
  answer({ confirmed: true });
  await going;
  assert.deepEqual(actionsOf(t.posted), ["check-handover", "confirm"]);
  assert.equal(t.els.result.textContent, "");
});

test("a round with no files is refused before any sheet", async () => {
  const empty = ready();
  empty.result.summary.files = [];
  const t = view({ "check-handover": () => empty });
  await t.handover.check();
  assert.equal(canHandOver(empty.result), false);
  assert.equal(t.els.go.disabled, true);
  await t.handover.handOver();
  assert.equal(
    t.els.result.textContent,
    "This round wrote no import files to hand over.",
  );
  const broken = view({
    "check-handover": () =>
      envelope({
        ready: true,
        handed_over: null,
        gates: [{ id: "G1", state: "pass" }],
      }),
  });
  await broken.handover.check();
  await assert.rejects(broken.handover.handOver(), TypeError);
});

test("setRound, show, and reset each forget the last check", async () => {
  const t = view({
    "check-handover": () => ready({ handed_over: { at: "2026-12-20" } }),
  });
  await t.handover.check();
  assert.equal(t.handover.handedOver(), true);
  t.handover.setRound("round-002");
  assert.equal(t.handover.round(), "round-002");
  assert.equal(t.handover.handedOver(), false);
  assert.equal(t.els.gates.children.length, 0);
  t.handover.setRound("round-001");
  assert.equal(t.handover.handedOver(), true);
  t.handover.show();
  assert.equal(t.handover.round(), "round-002");
  t.els.round.value = "round-001";
  assert.equal(t.handover.handedOver(), true);
  t.handover.reset();
  assert.equal(t.handover.round(), "");
  assert.equal(t.els.round.options.length, 0);
  assert.equal(t.handover.handedOver(), false);
  assert.equal(t.changes(), 1);
});

test("a tick change forgets the check at once, so Hand over waits for the save", async () => {
  const t = view({
    "check-handover": () => READY,
    confirm: () => ({ confirmed: true }),
  });
  await t.handover.check();
  assert.equal(t.els.go.disabled, false);
  let release;
  t.state.hold = new Promise((resolve) => (release = resolve));
  const box = t.win.document.getElementById("gate-tick-G4");
  box.checked = false;
  box.dispatchEvent(new t.win.Event("change"));
  await settle();
  assert.equal(t.els.go.disabled, true);
  await t.handover.handOver();
  assert.ok(!actionsOf(t.posted).includes("confirm"));
  release();
  await settle();
  assert.deepEqual(actionsOf(t.posted), ["check-handover", "check-handover"]);
});
