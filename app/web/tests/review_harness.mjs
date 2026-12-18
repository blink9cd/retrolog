// The review pane's test harness: an invented review, a fake autosave delay,
// and the pane mounted over the real page and the review tool's scripts with
// fake deps that record what they are handed. Named without the `test_`
// prefix, so `node --test` does not collect it.
import { findElements } from "../js/elements.js";
import { mountReviewPane } from "../js/review_pane.js";
import { envelope, loadReviewPage } from "./dom_helpers.mjs";

export const FOLDER = "/projects/Sample";
export const SHA = "a".repeat(64);

/** An invented review of `medium` with two undecided entries. */
export function review(medium = "film") {
  const entry = (title, row, candidates = []) => ({
    kind: candidates.length > 0 ? "ambiguous" : "not-found",
    medium,
    title,
    rows: [row],
    detail: "",
    candidates,
  });
  const candidate = {
    title: "Invented One",
    original_title: "Invented One",
    year: 1990,
    creator: "Invented Maker",
    id: medium === "film" ? "1000001" : "/works/OL1000001W",
    isbn13: "",
    votes: 10,
  };
  return {
    schema: 1,
    review_sha256: SHA,
    medium,
    not_shown: { errors: 0, applied: 0 },
    entries: [
      entry("Invented One", "a.txt:1", [candidate]),
      entry("Invented Two", "a.txt:2"),
    ],
  };
}

export const loaded = (saved = null, medium = "film") =>
  envelope({ review: review(medium), sha: SHA, answers: saved });

/** A fake delay: `fire()` runs the last callback set and not cleared. */
export function fakeDelay() {
  const live = new Map();
  let next = 0;
  return {
    set(fn, ms) {
      next += 1;
      live.set(next, { fn, ms });
      return next;
    },
    clear(handle) {
      live.delete(handle);
    },
    fire() {
      for (const [handle, { fn }] of [...live]) {
        live.delete(handle);
        fn();
      }
    },
    live,
  };
}

/**
 * A mounted pane over the real page and review scripts, with a fake `ask`
 * answering from `answers[action](request)`; `posted` records each call.
 */
export function pane(answers = {}, extra = {}) {
  const win = loadReviewPage();
  const els = findElements(win.document).review;
  const posted = [];
  const applied = [];
  const runs = [];
  const copied = [];
  const delay = fakeDelay();
  const deps = {
    ask: async (action, request) => {
      posted.push({ action, request });
      const answer = answers[action];
      return answer === undefined ? envelope({}) : answer(request);
    },
    folder: () => FOLDER,
    review: () => win.RetrologReview,
    delay,
    afterApply: (result) => applied.push(result),
    showRun: (stage) => runs.push(stage),
    copy: async (text, done) => copied.push([text, done]),
    ...extra,
  };
  const view = mountReviewPane(els, deps);
  return {
    win,
    els,
    view,
    posted,
    applied,
    runs,
    copied,
    delay,
  };
}

/** Choose the radio with `value` for the entry titled `title`. */
export function chooseValue(win, title, value) {
  const part = [...win.document.querySelectorAll("#entries .entry")].find(
    (section) => section.querySelector("h2").textContent === title,
  );
  const radio = part.querySelector(`input[value="${value}"]`);
  radio.checked = true;
  radio.dispatchEvent(new win.Event("change", { bubbles: true }));
}

/** Choose "None of these" for the entry titled `title`. */
export function chooseNone(win, title) {
  chooseValue(win, title, "none");
}

/** Choose "Skip (do not import)" for the entry titled `title`. */
export function chooseSkip(win, title) {
  chooseValue(win, title, "skip");
}

export const actionsOf = (posted) => posted.map((call) => call.action);
