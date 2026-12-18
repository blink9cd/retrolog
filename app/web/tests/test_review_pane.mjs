// The review pane: the review tool's own mount over the bridge, autosave,
// Forget, Apply, and the refusal of a review too large for the pane.
import assert from "node:assert/strict";
import test from "node:test";

import {
  AUTOSAVE_MS,
  NO_APPLY_REPLY,
  answersMap,
  appliedText,
  reviewData,
} from "../js/review_pane.js";
import { envelope, settle } from "./dom_helpers.mjs";
import {
  FOLDER,
  SHA,
  actionsOf,
  chooseNone,
  chooseSkip,
  loaded,
  pane,
  review,
} from "./review_harness.mjs";

test("reviewData fills the review tool's defaults", () => {
  assert.deepEqual(reviewData(undefined), {
    review_sha256: "",
    not_shown: { errors: 0, applied: 0 },
    entries: [],
  });
  assert.deepEqual(reviewData({ not_shown: {}, entries: "x" }).entries, []);
  const full = review();
  assert.deepEqual(reviewData(full), {
    review_sha256: SHA,
    not_shown: full.not_shown,
    entries: full.entries,
  });
});

test("answersMap reads an object of answers, and nothing else", () => {
  assert.deepEqual([...answersMap({ k: "keep" })], [["k", "keep"]]);
  for (const saved of [null, undefined, [], "keep"]) {
    assert.equal(answersMap(saved).size, 0);
  }
});

test("appliedText names the apply's three counts", () => {
  assert.equal(
    appliedText({ written: 2, kept: 1, undecided: 0 }),
    "Applied: 2 written, 1 kept, 0 undecided.",
  );
});

test("show mounts the review with its saved answers, titled for its medium", async () => {
  const t = pane({
    "review-load": () =>
      loaded(
        { "book\u0000Invented One\u0000a.txt:1": { unresolvable: true } },
        "book",
      ),
  });
  await t.view.show("book");
  assert.equal(t.els.heading.textContent, "Review books");
  assert.equal(t.els.host.hidden, false);
  assert.equal(t.els.apply.disabled, false);
  assert.equal(
    t.win.document.getElementById("progress").textContent,
    "1 of 2 decided",
  );
  assert.deepEqual(t.posted[0], {
    action: "review-load",
    request: { folder: FOLDER, medium: "book" },
  });
});

test("a choice is saved once the operator pauses, the last one winning", async () => {
  const t = pane({ "review-load": () => loaded() });
  await t.view.show("film");
  chooseNone(t.win, "Invented One");
  chooseNone(t.win, "Invented Two");
  // The first pause was cleared by the second choice.
  assert.equal(t.delay.live.size, 1);
  assert.equal([...t.delay.live.values()][0].ms, AUTOSAVE_MS);
  assert.ok(!actionsOf(t.posted).includes("review-save"));
  t.delay.fire();
  await settle();
  const saves = t.posted.filter((call) => call.action === "review-save");
  assert.equal(saves.length, 1);
  assert.equal(saves[0].request.sha, SHA);
  assert.equal(saves[0].request.medium, "film");
  // As the bridge carries it: JSON, out of the page's own realm.
  const answers = JSON.parse(JSON.stringify(saves[0].request.answers));
  assert.deepEqual(Object.values(answers), [
    { unresolvable: true },
    { unresolvable: true },
  ]);
});

test("a refused save says so, unless the pane moved on", async () => {
  const refused = () => envelope({}, 2, "answers are over the bound\n");
  const t = pane({ "review-load": () => loaded(), "review-save": refused });
  await t.view.show("film");
  chooseNone(t.win, "Invented One");
  t.delay.fire();
  await settle();
  assert.equal(
    t.els.status.textContent,
    "The answers were not saved: answers are over the bound",
  );
  let answer;
  const held = pane({
    "review-load": () => loaded(),
    "review-save": () => new Promise((resolve) => (answer = resolve)),
  });
  await held.view.show("film");
  chooseNone(held.win, "Invented One");
  held.delay.fire();
  held.view.reset();
  answer(refused());
  await settle();
  assert.equal(held.els.status.textContent, "");
});

test("Forget saves no answers at once and says so", async () => {
  const t = pane({ "review-load": () => loaded() });
  await t.view.show("film");
  chooseNone(t.win, "Invented One");
  t.win.document.getElementById("forget-picks").click();
  await settle();
  const saves = t.posted.filter((call) => call.action === "review-save");
  assert.deepEqual(saves.at(-1).request.answers, {});
  assert.equal(saves.length, 1);
  assert.equal(t.delay.live.size, 0);
  assert.equal(
    t.els.status.textContent,
    "Forgot the saved answers for this review.",
  );
});

test("another refusal shows its line without a page to reveal", async () => {
  const report = "there is no film review yet: run resolve first\n";
  const t = pane({ "review-load": () => envelope({}, 2, report) });
  await t.view.show("film");
  assert.equal(
    t.els.status.textContent,
    "there is no film review yet: run resolve first",
  );
  assert.equal(t.els.page.box.hidden, true);
});

test("a failed load, or one a later show overtook, mounts nothing", async () => {
  const failed = pane({ "review-load": () => null });
  await failed.view.show("film");
  assert.equal(failed.els.host.hidden, true);
  const replies = [];
  const t = pane({
    "review-load": (request) =>
      new Promise((resolve) => replies.push({ request, resolve })),
  });
  const first = t.view.show("film");
  await settle();
  const second = t.view.show("book");
  await settle();
  replies[0].resolve(loaded());
  await first;
  assert.equal(t.els.host.hidden, true);
  replies[1].resolve(loaded(null, "book"));
  await second;
  assert.equal(t.els.host.hidden, false);
  assert.equal(t.els.heading.textContent, "Review books");
});

test("Apply saves what waits, sends the picks, and offers the resolve again", async () => {
  const result = { written: 1, kept: 0, undecided: 1, inputs: { a: "b" } };
  const t = pane({
    "review-load": () => loaded(),
    "review-apply": () => envelope(result),
  });
  await t.view.apply();
  assert.deepEqual(t.posted, []);
  await t.view.show("film");
  chooseNone(t.win, "Invented One");
  t.els.apply.click();
  await settle();
  assert.deepEqual(actionsOf(t.posted), [
    "review-load",
    "review-save",
    "review-apply",
  ]);
  const apply = t.posted.at(-1).request;
  assert.equal(apply.folder, FOLDER);
  assert.equal(apply.medium, "film");
  assert.equal(apply.picks.review_sha256, SHA);
  assert.equal(apply.picks.picks.length, 1);
  assert.equal(t.els.status.textContent, appliedText(result));
  assert.deepEqual(t.applied, [result]);
  assert.equal(t.els.rerun.hidden, false);
  assert.equal(t.els.apply.disabled, false);
  t.els.rerun.click();
  assert.deepEqual(t.runs, ["resolve-film"]);
});

test("Skip (do not import) autosaves and applies { skip: true }", async () => {
  const result = { written: 1, kept: 0, undecided: 1, inputs: { a: "b" } };
  const t = pane({
    "review-load": () => loaded(),
    "review-apply": () => envelope(result),
  });
  await t.view.show("film");
  chooseSkip(t.win, "Invented Two");
  t.els.apply.click();
  await settle();
  const save = t.posted.find((call) => call.action === "review-save");
  const savedAnswers = JSON.parse(JSON.stringify(save.request.answers));
  assert.deepEqual(Object.values(savedAnswers), [{ skip: true }]);
  const apply = t.posted.at(-1).request;
  assert.equal(apply.picks.picks.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(apply.picks.picks[0].answer)), {
    skip: true,
  });
  assert.equal(t.els.status.textContent, appliedText(result));
});

test("a refused or failed Apply says so and offers nothing", async () => {
  const refused = pane({
    "review-load": () => loaded(),
    "review-apply": () =>
      envelope({}, 1, "picks made against another review\n"),
  });
  await refused.view.show("film");
  await refused.view.apply();
  assert.equal(
    refused.els.status.textContent,
    "picks made against another review",
  );
  assert.equal(refused.els.rerun.hidden, true);
  assert.deepEqual(refused.applied, []);
  const failed = pane({
    "review-load": () => loaded(),
    "review-apply": () => null,
  });
  await failed.view.show("film");
  await failed.view.apply();
  assert.equal(failed.els.status.textContent, NO_APPLY_REPLY);
  assert.equal(failed.els.apply.disabled, false);
  assert.equal(failed.els.rerun.hidden, true);
});

test("an Apply whose pane moved on while it saved sends no picks", async () => {
  let saved;
  const t = pane({
    "review-load": (request) => loaded(null, request.medium),
    "review-save": () => new Promise((resolve) => (saved = resolve)),
  });
  await t.view.show("film");
  chooseNone(t.win, "Invented One");
  const applying = t.view.apply();
  await settle();
  const switching = t.view.show("book");
  await settle();
  saved(envelope({}));
  await applying;
  await switching;
  assert.ok(!actionsOf(t.posted).includes("review-apply"));
  assert.equal(t.els.heading.textContent, "Review books");
});

test("a show a Close overtook while it saved loads nothing", async () => {
  let saved;
  const t = pane({
    "review-load": () => loaded(),
    "review-save": () => new Promise((resolve) => (saved = resolve)),
  });
  await t.view.show("film");
  chooseNone(t.win, "Invented One");
  const showing = t.view.show("book");
  await settle();
  t.view.reset();
  saved(envelope({}));
  await showing;
  assert.deepEqual(actionsOf(t.posted), ["review-load", "review-save"]);
  assert.equal(t.els.host.hidden, true);
});

test("an Apply a Close overtook writes nothing", async () => {
  let answer;
  const t = pane({
    "review-load": () => loaded(),
    "review-apply": () => new Promise((resolve) => (answer = resolve)),
  });
  await t.view.show("film");
  const applying = t.view.apply();
  await settle();
  t.view.reset();
  answer(envelope({ written: 0, kept: 0, undecided: 2 }));
  await applying;
  assert.equal(t.els.status.textContent, "");
  assert.deepEqual(t.applied, []);
  assert.equal(t.els.apply.disabled, true);
});

test("reset saves what waits, then clears the pane", async () => {
  const t = pane({ "review-load": () => loaded() });
  await t.view.show("film");
  chooseNone(t.win, "Invented One");
  await t.view.reset();
  assert.ok(actionsOf(t.posted).includes("review-save"));
  assert.equal(t.els.host.hidden, true);
  assert.equal(t.els.entries.children.length, 0);
  assert.equal(t.els.apply.disabled, true);
});
