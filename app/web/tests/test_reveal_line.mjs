// The reveal line: a reply's cut notice, the review page a refusal may name,
// and the Reveal button that shows the file in Finder.
import assert from "node:assert/strict";
import test from "node:test";

import { findElements } from "../js/elements.js";
import { cutNotice, inFolder, mountRevealLine } from "../js/reveal_line.js";
import { isReviewPage, pageLineText } from "../js/review_page_line.js";
import { loadPage } from "./dom_helpers.mjs";

test("cutNotice: only a cut list with its whole gives a notice", () => {
  assert.equal(cutNotice(undefined), null);
  assert.equal(cutNotice({ truncated: false, whole: null }), null);
  assert.equal(cutNotice({ truncated: true, whole: null }), null);
  assert.deepEqual(cutNotice({ truncated: true, whole: "survey/report.md" }), {
    text: "This list was cut to fit the reply; all of it is in survey/report.md.",
    path: "survey/report.md",
  });
});

test("only a resolve folder's review page is one a refusal may name", () => {
  assert.equal(isReviewPage("resolved-books/review.html"), true);
  assert.equal(isReviewPage("resolved-films/review.html"), true);
  for (const page of ["../review.html", "resolved-films/x.html", 7, null]) {
    assert.equal(isReviewPage(page), false);
  }
  assert.match(
    pageLineText("resolved-films/review.html"),
    /^This review entry is too large/,
  );
});

test("inFolder joins with one slash", () => {
  assert.equal(
    inFolder("/p/Project/", "parsed/review.json"),
    "/p/Project/parsed/review.json",
  );
  assert.equal(inFolder("/p/Project", "survey"), "/p/Project/survey");
});

test("the line reveals its file in the open project, and hides with none", () => {
  const doc = loadPage().document;
  const els = findElements(doc).run.cut;
  const asked = [];
  let folder = "/p/Project";
  const line = mountRevealLine(els, {
    folder: () => folder,
    ask: async (action, request) => asked.push([action, request]),
  });
  els.reveal.click();
  assert.deepEqual(asked, []);
  line.show({ text: "cut", path: "resolved-films/review.html" });
  assert.equal(els.box.hidden, false);
  assert.equal(els.text.textContent, "cut");
  els.reveal.click();
  assert.deepEqual(asked, [
    ["reveal", { path: "/p/Project/resolved-films/review.html" }],
  ]);
  folder = null;
  els.reveal.click();
  assert.equal(asked.length, 1);
  line.show(null);
  assert.equal(els.box.hidden, true);
  assert.equal(els.text.textContent, "");
});

test("a cut list inside a round folder names no path to reveal", () => {
  for (const whole of [
    "export/letterboxd/round-004/round.json",
    "export/goodreads/round-1000",
  ]) {
    assert.deepEqual(cutNotice({ truncated: true, whole }), {
      text: `This list was cut to fit the reply; all of it is in ${whole}.`,
      path: null,
    });
  }
  for (const whole of ["export/letterboxd/dry-run.json", "survey/report.md"]) {
    assert.equal(cutNotice({ truncated: true, whole }).path, whole);
  }
});

test("a notice with no path shows its text with no Reveal", () => {
  const doc = loadPage().document;
  const els = findElements(doc).run.cut;
  const asked = [];
  const line = mountRevealLine(els, {
    folder: () => "/p/Project",
    ask: async (action, request) => asked.push([action, request]),
  });
  line.show({ text: "cut", path: null });
  assert.equal(els.box.hidden, false);
  assert.equal(els.text.textContent, "cut");
  assert.equal(els.reveal.hidden, true);
  els.reveal.click();
  assert.deepEqual(asked, []);
  line.show({ text: "cut", path: "survey/report.md" });
  assert.equal(els.reveal.hidden, false);
});
