// The review pane's catalog links, drawn as text with Copy since the app's
// window opens no link, Stop during Apply, and a review too large for the
// pane offering the runnable line that writes its own page, with Copy, and
// Show in Finder once that page exists.
import assert from "node:assert/strict";
import test from "node:test";

import { APPLY_STOPPED } from "../js/review_pane.js";
import { deferred, envelope, settle } from "./dom_helpers.mjs";
import { FOLDER, actionsOf, loaded, pane } from "./review_harness.mjs";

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

const LINE = "python -I retrolog_review.py --mode page";

test("a review too large offers its page's line, with Copy", async () => {
  const t = pane({
    "review-load": () => tooLarge(false),
    "command-line": () => envelope({ argv: [LINE], text: LINE }),
  });
  await t.view.show("film");
  assert.equal(t.els.host.hidden, true);
  assert.equal(t.els.apply.disabled, true);
  assert.deepEqual(t.posted.at(-1), {
    action: "command-line",
    request: { folder: FOLDER, run: "review-page", fields: { medium: "film" } },
  });
  assert.equal(t.els.page.box.hidden, false);
  assert.equal(
    t.els.page.text.textContent,
    "Write the review's own page, resolved-films/review.html, with this command, then open it:",
  );
  assert.equal(t.els.pageLine.command.textContent, LINE);
  // The page is not written yet: nothing to show in Finder.
  assert.equal(t.els.page.reveal.hidden, true);
  t.els.pageLine.copy.click();
  await settle();
  assert.deepEqual(t.copied, [[LINE, "Copied the command."]]);
});

test("Show in Finder is offered once the page exists", async () => {
  const t = pane({
    "review-load": () => tooLarge(true, "book"),
    "command-line": () => envelope({ argv: [LINE], text: LINE }),
  });
  await t.view.show("book");
  assert.equal(t.els.page.reveal.hidden, false);
  t.els.page.reveal.click();
  await settle();
  assert.deepEqual(t.posted.at(-1), {
    action: "reveal",
    request: { path: `${FOLDER}/resolved-books/review.html` },
  });
});

test("a page line refused, lost, or overtaken shows no command", async () => {
  const refused = pane({
    "review-load": () => tooLarge(false),
    "command-line": () => envelope({}, 2, "the command line is too long\n"),
  });
  await refused.view.show("film");
  assert.equal(refused.els.pageLine.command.textContent, "");
  assert.equal(refused.els.pageLine.copy.hidden, true);
  assert.equal(refused.els.status.textContent, "the command line is too long");
  const lost = pane({
    "review-load": () => tooLarge(false),
    "command-line": () => null,
  });
  await lost.view.show("film");
  assert.equal(lost.els.pageLine.copy.hidden, true);
  const held = deferred();
  const moved = pane({
    "review-load": () => tooLarge(false),
    "command-line": () => held.promise,
  });
  const showing = moved.view.show("film");
  await settle();
  moved.view.reset();
  held.resolve(envelope({ argv: [LINE], text: LINE }));
  await showing;
  assert.equal(moved.els.pageLine.command.textContent, "");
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
