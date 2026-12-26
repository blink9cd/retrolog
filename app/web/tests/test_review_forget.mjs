// Review pane Forget races: failed Forget preserving pending edits,
// single-page Forget failure not corrupting page.kept, and mid-flight picks
// surviving Forget completion.
import assert from "node:assert/strict";
import test from "node:test";

import { deferred, envelope, settle } from "./dom_helpers.mjs";
import { chooseSkip, loaded, pane } from "./review_harness.mjs";

const KEY_ONE = "film\u0000Invented One\u0000a.txt:1";
const KEY_TWO = "film\u0000Invented Two\u0000a.txt:2";

/** Build a paginated `review-load` reply with `totalPages` pages. */
function pagedLoaded(saved = null, page = 1, totalPages = 3) {
  const base = loaded(saved);
  return envelope({
    ...base.result,
    pagination: {
      page,
      page_size: 50,
      total_entries: totalPages * 50,
      total_pages: totalPages,
      start: (page - 1) * 50 + 1,
      end: page * 50,
    },
  });
}

test("paginated Forget failure preserves unsaved pending edits and stays locked while in flight", async () => {
  const wipeHeld = deferred();
  let saveCalls = 0;
  const t = pane({
    "review-load": () => pagedLoaded({ [KEY_ONE]: { unresolvable: true } }),
    confirm: () => ({ confirmed: true }),
    "review-save": () => {
      saveCalls += 1;
      return saveCalls === 1 ? wipeHeld.promise : envelope({});
    },
    "review-apply": () =>
      envelope({ written: 2, kept: 0, undecided: 0, inputs: {} }),
  });
  await t.view.show("film");
  chooseSkip(t.win, "Invented Two");
  t.win.document.getElementById("forget-picks").click();
  await settle();
  // Second click while the wipe review-save is in flight must be ignored.
  t.win.document.getElementById("forget-picks").click();
  await settle();
  assert.equal(t.posted.filter((c) => c.action === "confirm").length, 1);

  wipeHeld.resolve(envelope({}, 2, "disk full\n"));
  await settle();
  assert.equal(
    t.win.document.getElementById("progress").textContent,
    "2 of 2 decided",
  );
  assert.equal(
    t.els.status.textContent,
    "The answers were not saved: disk full",
  );

  // Clicking Apply without re-picking flushes the preserved unsaved edits first.
  await t.view.apply();
  const saves = t.posted.filter((c) => c.action === "review-save");
  assert.equal(saves.length, 2);
  assert.equal(saves[1].request.merge, true);
  assert.deepEqual(JSON.parse(JSON.stringify(saves[1].request.answers)), {
    [KEY_ONE]: { unresolvable: true },
    [KEY_TWO]: { skip: true },
  });
  assert.equal(t.posted.filter((c) => c.action === "review-apply").length, 1);
});

test("single-page Forget failure resets page.kept so later picks keep earlier answers", async () => {
  let failOnce = true;
  const t = pane({
    "review-load": () => loaded({ [KEY_ONE]: { unresolvable: true } }),
    "review-save": () => {
      if (failOnce) {
        failOnce = false;
        return envelope({}, 2, "disk full\n");
      }
      return envelope({});
    },
  });
  await t.view.show("film");
  t.win.document.getElementById("forget-picks").click();
  await settle();
  assert.equal(
    t.win.document.getElementById("progress").textContent,
    "1 of 2 decided",
  );
  assert.equal(
    t.els.status.textContent,
    "The answers were not saved: disk full",
  );

  // Making a new pick after a failed single-page Forget still saves the earlier answer too.
  chooseSkip(t.win, "Invented Two");
  t.delay.fire();
  await settle();
  const saves = t.posted.filter((c) => c.action === "review-save");
  assert.equal(saves.length, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(saves[1].request.answers)), {
    [KEY_ONE]: { unresolvable: true },
    [KEY_TWO]: { skip: true },
  });
});

test("mid-flight pick during Forget survives DOM remount on success, failure, and view switch", async () => {
  const wipeHeld = deferred();
  let saveCalls = 0;
  const t = pane({
    "review-load": () => pagedLoaded({ [KEY_ONE]: { unresolvable: true } }),
    confirm: () => ({ confirmed: true }),
    "review-save": () => {
      saveCalls += 1;
      return saveCalls === 1 ? wipeHeld.promise : envelope({});
    },
  });
  await t.view.show("film");
  t.win.document.getElementById("forget-picks").click();
  await settle();
  // Pick made while the wipe is in flight.
  chooseSkip(t.win, "Invented Two");
  wipeHeld.resolve(envelope({}));
  await settle();
  assert.equal(
    t.win.document.getElementById("progress").textContent,
    "1 of 2 decided",
  );
  assert.equal(
    t.win.document.querySelectorAll("#entries input:checked").length,
    1,
  );
  t.delay.fire();
  await settle();
  const saves = t.posted.filter((c) => c.action === "review-save");
  assert.equal(saves.length, 2);
  assert.equal(saves[1].request.merge, true);
  assert.deepEqual(JSON.parse(JSON.stringify(saves[1].request.answers)), {
    [KEY_TWO]: { skip: true },
  });

  // Mid-flight pick during a failing single-page Forget keeps both pre-forget and mid-flight picks.
  const failHeld = deferred();
  let failCalls = 0;
  const failed = pane({
    "review-load": () => loaded({ [KEY_ONE]: { unresolvable: true } }),
    "review-save": () => {
      failCalls += 1;
      return failCalls === 1 ? failHeld.promise : envelope({});
    },
  });
  await failed.view.show("film");
  failed.win.document.getElementById("forget-picks").click();
  chooseSkip(failed.win, "Invented Two");
  failHeld.resolve(envelope({}, 2, "disk full\n"));
  await settle();
  assert.equal(
    failed.win.document.getElementById("progress").textContent,
    "2 of 2 decided",
  );
  failed.delay.fire();
  await settle();
  const failedSaves = failed.posted.filter((c) => c.action === "review-save");
  assert.equal(failedSaves.length, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(failedSaves[1].request.answers)), {
    [KEY_ONE]: { unresolvable: true },
    [KEY_TWO]: { skip: true },
  });

  // View reset while Forget wipe is in flight leaves the cleared pane untouched.
  const resetHeld = deferred();
  const moved = pane({
    "review-load": () => pagedLoaded({ [KEY_ONE]: { unresolvable: true } }),
    confirm: () => ({ confirmed: true }),
    "review-save": () => resetHeld.promise,
  });
  await moved.view.show("film");
  moved.win.document.getElementById("forget-picks").click();
  await settle();
  moved.view.reset();
  resetHeld.resolve(envelope({}));
  await settle();
  assert.equal(moved.els.host.hidden, true);
  assert.equal(moved.els.status.textContent, "");
});

test("failed prior autosave cannot resurrect forgotten answers via pending", async () => {
  const save1 = deferred();
  const save2 = deferred();
  let saveCalls = 0;
  const t = pane({
    "review-load": () => loaded({ [KEY_ONE]: { unresolvable: true } }),
    "review-save": () => {
      saveCalls += 1;
      return saveCalls === 1 ? save1.promise : save2.promise;
    },
  });
  await t.view.show("film");
  chooseSkip(t.win, "Invented Two");
  t.delay.fire();
  await settle();
  t.win.document.getElementById("forget-picks").click();
  await settle();
  assert.equal(t.posted.filter((c) => c.action === "review-save").length, 2);

  // Order A: prior autosave fails before Forget succeeds.
  save1.resolve(envelope({}, 2, "disk full\n"));
  await settle();
  save2.resolve(envelope({}));
  await settle();
  assert.equal(await t.view.flush(), true);
  assert.equal(t.posted.filter((c) => c.action === "review-save").length, 2);

  // Order B: Forget succeeds before a prior in-flight autosave fails.
  const late1 = deferred();
  const late2 = deferred();
  let lateCalls = 0;
  const outOfOrder = pane({
    "review-load": () => loaded({ [KEY_ONE]: { unresolvable: true } }),
    "review-save": () => {
      lateCalls += 1;
      return lateCalls === 1 ? late1.promise : late2.promise;
    },
  });
  await outOfOrder.view.show("film");
  chooseSkip(outOfOrder.win, "Invented Two");
  outOfOrder.delay.fire();
  await settle();
  outOfOrder.win.document.getElementById("forget-picks").click();
  await settle();
  late2.resolve(envelope({}));
  await settle();
  late1.resolve(envelope({}, 2, "disk full\n"));
  await settle();
  assert.equal(
    outOfOrder.els.status.textContent,
    "Forgot the saved answers for this review.",
  );
  assert.equal(await outOfOrder.view.flush(), true);
  assert.equal(
    outOfOrder.posted.filter((c) => c.action === "review-save").length,
    2,
  );
});

test("single-page Forget success clears knownAnswers so a later failed Forget does not resurrect old answers", async () => {
  let saveCalls = 0;
  const t = pane({
    "review-load": () => loaded({ [KEY_ONE]: { unresolvable: true } }),
    "review-save": () => {
      saveCalls += 1;
      // Call 1: Forget #1 succeeds. Call 2: Forget #2 fails. Call 3: later pick succeeds.
      return saveCalls === 2 ? envelope({}, 2, "disk full\n") : envelope({});
    },
  });
  await t.view.show("film");
  t.win.document.getElementById("forget-picks").click();
  await settle();
  assert.equal(
    t.els.status.textContent,
    "Forgot the saved answers for this review.",
  );

  chooseSkip(t.win, "Invented Two");
  t.win.document.getElementById("forget-picks").click();
  await settle();
  assert.equal(
    t.win.document.getElementById("progress").textContent,
    "1 of 2 decided",
  );
  assert.equal(
    t.els.status.textContent,
    "The answers were not saved: disk full",
  );
  await t.view.flush();
  const saves = t.posted.filter((c) => c.action === "review-save");
  assert.equal(saves.length, 3);
  assert.deepEqual(JSON.parse(JSON.stringify(saves[2].request.answers)), {
    [KEY_TWO]: { skip: true },
  });

  // Single-page Forget succeeding with a mid-flight pick syncs knownAnswers to that pick only.
  const firstForget = deferred();
  let midCalls = 0;
  const mid = pane({
    "review-load": () => loaded({ [KEY_ONE]: { unresolvable: true } }),
    "review-save": () => {
      midCalls += 1;
      if (midCalls === 1) {
        return firstForget.promise;
      }
      return midCalls === 2 ? envelope({}, 2, "disk full\n") : envelope({});
    },
  });
  await mid.view.show("film");
  mid.win.document.getElementById("forget-picks").click();
  chooseSkip(mid.win, "Invented Two");
  firstForget.resolve(envelope({}));
  await settle();
  mid.win.document.getElementById("forget-picks").click();
  await settle();
  assert.equal(
    mid.win.document.getElementById("progress").textContent,
    "1 of 2 decided",
  );
  await mid.view.flush();
  const midSaves = mid.posted.filter((c) => c.action === "review-save");
  assert.equal(midSaves.length, 3);
  assert.deepEqual(JSON.parse(JSON.stringify(midSaves[2].request.answers)), {
    [KEY_TWO]: { skip: true },
  });
});
