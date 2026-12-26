// The review pane's catalog links, drawn as text with Copy since the app's
// window opens no link, Stop during Apply, and a review too large for the
// pane offering the runnable line that writes its own page, with Copy, and
// Show in Finder once that page exists.
import assert from "node:assert/strict";
import test from "node:test";

import { APPLY_STOPPED } from "../js/review_pane.js";
import { deferred, envelope, settle } from "./dom_helpers.mjs";
import {
  FOLDER,
  actionsOf,
  chooseNone,
  chooseSkip,
  loaded,
  pane,
} from "./review_harness.mjs";

test("Stop shows while Apply runs, and cancels it", async () => {
  const held = deferred();
  const t = pane({
    "review-load": () => loaded(),
    "review-apply": () => held.promise,
  });
  await t.view.show("film");
  assert.equal(t.els.stop.hidden, true);
  const applying = t.view.apply();
  await settle();
  assert.equal(t.els.stop.hidden, false);
  t.els.stop.click();
  await settle();
  assert.equal(actionsOf(t.posted).at(-1), "cancel");
  // A canceled call reads as no reply: the bridge says nothing of it.
  held.resolve(null);
  await applying;
  assert.equal(t.els.status.textContent, APPLY_STOPPED);
  assert.equal(t.els.stop.hidden, true);
  assert.equal(t.els.apply.disabled, false);
  // A Stop with nothing running asks nothing.
  const count = t.posted.length;
  await t.view.stop();
  assert.equal(t.posted.length, count);
});

/** The refusal of a review too large for the pane, its page there or not. */
const tooLarge = (exists, medium = "film") =>
  envelope(
    {
      medium,
      page: `resolved-${medium}s/review.html`,
      page_exists: exists,
    },
    2,
    "this review is too large for the app's review pane; review it on the " +
      `review tool's own page, resolved-${medium}s/review.html, which works ` +
      "standalone: copy the pane's command line to write it\n",
  );

test("a review too large offers Generate review page and Open page", async () => {
  const t = pane({
    "review-load": () => tooLarge(false),
    "run-review-page": () =>
      envelope({ page: "resolved-films/review.html", page_exists: true }, 0),
    "open-file": () => ({}),
  });
  await t.view.show("film");
  assert.equal(t.els.host.hidden, true);
  assert.equal(t.els.apply.disabled, true);
  assert.equal(t.els.page.box.hidden, false);
  assert.equal(
    t.els.page.text.textContent,
    "This review entry is too large for the pane. Generate its standalone page, resolved-films/review.html, here and open it:",
  );
  assert.equal(t.els.pageLine.generate.hidden, false);
  assert.equal(t.els.pageLine.open.hidden, true);
  assert.equal(t.els.pageLine.command.hidden, true);
  assert.equal(t.els.pageLine.copy.hidden, true);
  // The page is not written yet: nothing to show in Finder.
  assert.equal(t.els.page.reveal.hidden, true);
  t.els.pageLine.generate.click();
  await settle();
  assert.deepEqual(t.posted.at(-1), {
    action: "run-review-page",
    request: { folder: FOLDER, medium: "film" },
  });
  assert.equal(t.els.pageLine.open.hidden, false);
  assert.equal(t.els.page.reveal.hidden, false);
  assert.equal(
    t.els.status.textContent,
    "Generated resolved-films/review.html.",
  );
  t.els.pageLine.open.click();
  await settle();
  assert.deepEqual(t.posted.at(-1), {
    action: "open-file",
    request: { path: `${FOLDER}/resolved-films/review.html` },
  });
});

test("Show in Finder is offered once the page exists", async () => {
  const t = pane({
    "review-load": () => tooLarge(true, "book"),
  });
  await t.view.show("book");
  assert.equal(t.els.page.reveal.hidden, false);
  assert.equal(t.els.pageLine.open.hidden, false);
  t.els.page.reveal.click();
  await settle();
  assert.deepEqual(t.posted.at(-1), {
    action: "reveal",
    request: { path: `${FOLDER}/resolved-books/review.html` },
  });
});

test("Generate review page handles refusal, lost reply, and overtaken show", async () => {
  const refused = pane({
    "review-load": () => tooLarge(false),
    "run-review-page": () => envelope({ page_exists: false }, 2, "failed\n"),
  });
  await refused.view.show("film");
  refused.els.pageLine.generate.click();
  await settle();
  assert.equal(refused.els.pageLine.open.hidden, true);
  assert.equal(refused.els.status.textContent, "failed");
  const lost = pane({
    "review-load": () => tooLarge(false),
    "run-review-page": () => null,
  });
  await lost.view.show("film");
  lost.els.pageLine.generate.click();
  await settle();
  assert.equal(lost.els.pageLine.open.hidden, true);
  const held = deferred();
  const moved = pane({
    "review-load": () => held.promise,
  });
  const showing = moved.view.show("film");
  await settle();
  moved.view.reset();
  held.resolve(tooLarge(false));
  await showing;
  assert.equal(moved.els.pageLine.generate.hidden, true);
});

test("catalog links are drawn as text, and Copy copies the URL", async () => {
  const t = pane({ "review-load": () => loaded() });
  await t.view.show("film");
  const doc = t.win.document;
  assert.equal(doc.querySelector("a.catalog-link"), null);
  assert.equal(
    doc.querySelector(".catalog-url").textContent,
    "https://www.themoviedb.org/movie/1000001",
  );
  doc.querySelector(".catalog-copy").click();
  await settle();
  assert.deepEqual(t.copied, [
    ["https://www.themoviedb.org/movie/1000001", "Copied the link."],
  ]);
});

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

test("paginated Forget warns across pages; declining keeps answers and selections intact", async () => {
  const t = pane({
    "review-load": () =>
      pagedLoaded({
        "film\u0000Invented One\u0000a.txt:1": { unresolvable: true },
      }),
    confirm: () => ({ confirmed: false }),
  });
  await t.view.show("film");
  chooseSkip(t.win, "Invented Two");
  t.win.document.getElementById("forget-picks").click();
  await settle();
  const confirms = t.posted.filter((c) => c.action === "confirm");
  assert.equal(confirms.length, 1);
  assert.match(confirms[0].request.message, /3 pages/);
  assert.equal(t.posted.filter((c) => c.action === "review-save").length, 0);
  assert.equal(
    t.win.document.getElementById("progress").textContent,
    "2 of 2 decided",
  );
  assert.equal(t.els.status.textContent, "Kept saved answers.");
  // Pending choice was not dropped when Forget was declined.
  t.delay.fire();
  await settle();
  const saves = t.posted.filter((c) => c.action === "review-save");
  assert.equal(saves.length, 1);
  assert.equal(saves[0].request.merge, true);
  assert.equal(Object.keys(saves[0].request.answers).length, 2);
});

test("paginated Forget after confirming clears saved answers and resets rendered selections", async () => {
  const t = pane({
    "review-load": () =>
      pagedLoaded({
        "film\u0000Invented One\u0000a.txt:1": { unresolvable: true },
      }),
    confirm: () => ({ confirmed: true }),
    "review-apply": () =>
      envelope({ written: 0, kept: 0, undecided: 2, inputs: {} }),
  });
  await t.view.show("film");
  assert.equal(
    t.win.document.getElementById("progress").textContent,
    "1 of 2 decided",
  );
  t.win.document.getElementById("forget-picks").click();
  await settle();
  const saves = t.posted.filter((c) => c.action === "review-save");
  assert.equal(saves.length, 1);
  assert.deepEqual(saves[0].request.answers, {});
  assert.equal(saves[0].request.merge, undefined);
  // Rendered picks are cleared to match what Apply (from_saved) will use.
  assert.equal(
    t.win.document.querySelectorAll("#entries input:checked").length,
    0,
  );
  assert.equal(
    t.win.document.getElementById("progress").textContent,
    "0 of 2 decided",
  );
  assert.match(t.els.status.textContent, /all pages/);

  // A new choice after Forget merges cleanly and a second Forget still confirms.
  chooseNone(t.win, "Invented Two");
  t.els.apply.click();
  await settle();
  const allSaves = t.posted.filter((c) => c.action === "review-save");
  assert.equal(allSaves.length, 2);
  assert.equal(allSaves[1].request.merge, true);
  assert.deepEqual(
    Object.values(JSON.parse(JSON.stringify(allSaves[1].request.answers))),
    [{ unresolvable: true }],
  );
  assert.equal(t.posted.filter((c) => c.action === "review-apply").length, 1);
});

test("paginated Forget keeps rendered selections if review-save fails or view moves on", async () => {
  const t = pane({
    "review-load": () =>
      pagedLoaded({
        "film\u0000Invented One\u0000a.txt:1": { unresolvable: true },
      }),
    confirm: () => ({ confirmed: true }),
    "review-save": () => envelope({}, 2, "disk full\n"),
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
  // A failed Forget does not leave an empty wipe queued for the next flush.
  assert.equal(await t.view.flush(), true);
  assert.equal(t.posted.filter((c) => c.action === "review-save").length, 1);

  // Overtaken during confirm does nothing.
  const held = deferred();
  const moved = pane({
    "review-load": () => pagedLoaded(),
    confirm: () => held.promise,
  });
  await moved.view.show("film");
  moved.win.document.getElementById("forget-picks").click();
  // Second click while confirm is open is ignored.
  moved.win.document.getElementById("forget-picks").click();
  await settle();
  assert.equal(moved.posted.filter((c) => c.action === "confirm").length, 1);
  moved.view.reset();
  held.resolve({ confirmed: true });
  await settle();
  assert.equal(
    moved.posted.filter((c) => c.action === "review-save").length,
    0,
  );
});

test("Apply aborts when flush fails with refusal or null reply, and preserves pending for retry", async () => {
  let failSave = true;
  const t = pane({
    "review-load": () => pagedLoaded(),
    "review-save": () =>
      failSave ? envelope({}, 2, "answers are over the bound\n") : envelope({}),
    "review-apply": () =>
      envelope({ written: 1, kept: 0, undecided: 1, inputs: {} }),
  });
  await t.view.show("film");
  chooseNone(t.win, "Invented One");
  await t.view.apply();
  assert.equal(t.posted.filter((c) => c.action === "review-apply").length, 0);
  assert.equal(t.els.apply.disabled, false);
  assert.match(
    t.els.status.textContent,
    /Not applied:.*answers are over the bound/,
  );

  // Retrying Apply without re-picking still flushes the failed edit first.
  failSave = false;
  await t.view.apply();
  assert.equal(t.posted.filter((c) => c.action === "review-save").length, 2);
  assert.equal(t.posted.filter((c) => c.action === "review-apply").length, 1);

  // Bridge failure (null reply) on flush also aborts Apply cleanly.
  const lost = pane({
    "review-load": () => pagedLoaded(),
    "review-save": () => null,
    "review-apply": () =>
      envelope({ written: 1, kept: 0, undecided: 1, inputs: {} }),
  });
  await lost.view.show("film");
  chooseNone(lost.win, "Invented One");
  await lost.view.apply();
  assert.equal(
    lost.posted.filter((c) => c.action === "review-apply").length,
    0,
  );
  assert.equal(lost.els.apply.disabled, false);
  assert.equal(
    lost.els.status.textContent,
    "Not applied: The answers were not saved.",
  );

  // A newer choice made while a failing save is in flight is not overwritten by the old failed request.
  const saveHeld = deferred();
  const race = pane({
    "review-load": () => pagedLoaded(),
    "review-save": () => saveHeld.promise,
  });
  await race.view.show("film");
  chooseNone(race.win, "Invented One");
  const flushing = race.view.flush();
  chooseSkip(race.win, "Invented Two");
  saveHeld.resolve(envelope({}, 2, "save failed\n"));
  assert.equal(await flushing, false);
  assert.equal(race.delay.live.size, 1);
});

test("Apply waits for an in-flight autosave and aborts if it fails, or flushes newer picks on success", async () => {
  const saveHeld = deferred();
  const t = pane({
    "review-load": () => pagedLoaded(),
    "review-save": () => saveHeld.promise,
    "review-apply": () =>
      envelope({ written: 1, kept: 0, undecided: 1, inputs: {} }),
  });
  await t.view.show("film");
  chooseNone(t.win, "Invented One");
  // Autosave starts and clears `pending` while `review-save` is still in flight.
  t.delay.fire();
  const applying = t.view.apply();
  await settle();
  saveHeld.resolve(envelope({}, 2, "autosave failed\n"));
  await applying;
  assert.equal(t.posted.filter((c) => c.action === "review-apply").length, 0);
  assert.equal(t.els.apply.disabled, false);
  assert.match(t.els.status.textContent, /Not applied:.*autosave failed/);

  // When an in-flight autosave succeeds and a newer choice arrived mid-flight,
  // Apply flushes the newer choice before sending review-apply.
  const firstSave = deferred();
  let saveCount = 0;
  const ok = pane({
    "review-load": () => pagedLoaded(),
    "review-save": () => {
      saveCount += 1;
      return saveCount === 1 ? firstSave.promise : envelope({});
    },
    "review-apply": () =>
      envelope({ written: 2, kept: 0, undecided: 0, inputs: {} }),
  });
  await ok.view.show("film");
  chooseNone(ok.win, "Invented One");
  ok.delay.fire();
  chooseSkip(ok.win, "Invented Two");
  const applyingOk = ok.view.apply();
  await settle();
  firstSave.resolve(envelope({}));
  await applyingOk;
  assert.equal(ok.posted.filter((c) => c.action === "review-save").length, 2);
  assert.equal(ok.posted.filter((c) => c.action === "review-apply").length, 1);

  // Closing/resetting the pane while Apply awaits flush aborts without applying.
  const closeSave = deferred();
  const closed = pane({
    "review-load": () => pagedLoaded(),
    "review-save": () => closeSave.promise,
  });
  await closed.view.show("film");
  chooseNone(closed.win, "Invented One");
  const applyingClosed = closed.view.apply();
  await settle();
  closed.view.reset();
  closeSave.resolve(envelope({}));
  await applyingClosed;
  assert.equal(
    closed.posted.filter((c) => c.action === "review-apply").length,
    0,
  );
});

test("show aborts navigation and restores page size when flush fails, preserving pending edits", async () => {
  let failSave = true;
  const t = pane({
    "review-load": (req) => pagedLoaded(null, req.page ?? 1, 3),
    "review-save": () =>
      failSave ? envelope({}, 2, "disk full\n") : envelope({}),
  });
  await t.view.show("film");
  chooseNone(t.win, "Invented One");

  // Navigating to page 2 aborts when flush fails, leaving edits and error visible.
  const moved = await t.view.show("film", 2);
  assert.equal(moved, false);
  assert.equal(t.posted.filter((c) => c.action === "review-load").length, 1);
  assert.equal(
    t.win.document.getElementById("progress").textContent,
    "1 of 2 decided",
  );
  assert.match(t.els.status.textContent, /disk full/);

  // Changing page size also aborts on flush failure and restores the select control.
  t.els.pagination.size.value = "25";
  t.els.pagination.size.dispatchEvent(new t.win.Event("change"));
  await settle();
  assert.equal(t.posted.filter((c) => c.action === "review-load").length, 1);
  assert.equal(t.els.pagination.size.value, "50");

  // Once saving succeeds, navigation flushes the preserved edit and loads page 2 at size 50.
  failSave = false;
  t.els.pagination.next.click();
  await settle();
  const loads = t.posted.filter((c) => c.action === "review-load");
  assert.equal(loads.length, 2);
  assert.deepEqual(loads[1].request, {
    folder: FOLDER,
    medium: "film",
    page: 2,
    page_size: 50,
  });
});

test("concurrent apply and show awaiting the same failing save do not nest status prefixes", async () => {
  const saveHeld = deferred();
  const t = pane({
    "review-load": () => pagedLoaded(),
    "review-save": () => saveHeld.promise,
    "review-apply": () =>
      envelope({ written: 1, kept: 0, undecided: 1, inputs: {} }),
  });
  await t.view.show("film");
  chooseNone(t.win, "Invented One");
  t.delay.fire();
  await settle();
  const applying = t.view.apply();
  const moving = t.view.show("film", 2);
  await settle();
  saveHeld.resolve(envelope({}, 2, "disk full\n"));
  await applying;
  assert.equal(await moving, false);
  assert.equal(
    t.els.status.textContent,
    "Could not leave this page: The answers were not saved: disk full",
  );
  assert.equal(t.posted.filter((c) => c.action === "review-apply").length, 0);
  assert.equal(t.posted.filter((c) => c.action === "review-load").length, 1);
});
