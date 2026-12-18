// review.js's `mount`: the review drawn into any element, its answers kept
// through hooks the caller hands in rather than through localStorage. The
// standalone page's `boot` passes a localStorage adapter; an app passes its
// own. Every title and id is invented (review_test_helpers.mjs).
import assert from "node:assert/strict";
import test from "node:test";

import {
  SHA,
  choose,
  loadReview,
  makeDom,
  sampleData,
  section,
} from "./review_test_helpers.mjs";

const review = loadReview();

/**
 * Hooks over a plain Map, recording each call. `load` hands out a copy, so
 * only `save` can change what is stored.
 */
function fakeHooks(initial = new Map(), extra = {}) {
  const calls = { saved: [], forgotten: 0, picks: [] };
  const store = new Map(initial);
  const hooks = {
    load: () => new Map(store),
    save(answers) {
      calls.saved.push(new Map(answers));
      store.clear();
      for (const [key, value] of answers) store.set(key, value);
    },
    forget() {
      calls.forgotten += 1;
      store.clear();
    },
    ...extra,
  };
  return { hooks, calls, store };
}

/**
 * A pane inside another page: the template's body markup copied into a div,
 * so nothing outside the div is the review's. The document has a real
 * localStorage, which mount must never touch.
 */
function paneFixture() {
  const dom = makeDom(sampleData());
  const { document } = dom.window;
  const pane = document.createElement("div");
  pane.append(...document.body.childNodes);
  document.body.append(pane);
  return { dom, document, pane };
}

/** The pane's own element named by `selector`. */
function inPane(pane, selector) {
  return pane.querySelector(selector);
}

/** A click on a pane button. */
function click(document, pane, selector) {
  const { MouseEvent } = document.defaultView;
  inPane(pane, selector).dispatchEvent(new MouseEvent("click"));
}

test("mount is exposed beside boot, and the view namespace is frozen", () => {
  assert.equal(typeof review.mount, "function");
  assert.ok(Object.isFrozen(globalThis.RetrologReviewView));
});

test("an answer chosen in the pane goes to the save hook", () => {
  const { document, pane } = paneFixture();
  const { hooks, calls } = fakeHooks();
  review.mount(pane, sampleData(), hooks);
  choose(document, 1, "none");
  const key = review.entryKey(sampleData().entries[1]);
  assert.equal(calls.saved.length, 1);
  assert.deepEqual(calls.saved[0].get(key), { unresolvable: true });
  assert.equal(document.defaultView.localStorage.length, 0);
});

test("the loaded answers are drawn and counted", () => {
  const { document, pane } = paneFixture();
  const data = sampleData();
  const key = review.entryKey(data.entries[0]);
  const { hooks } = fakeHooks(new Map([[key, { tmdb_id: "1000004" }]]));
  const view = review.mount(pane, data, hooks);
  const checked = section(document, 0).querySelector("input:checked");
  assert.equal(checked.value, "candidate-1");
  assert.equal(view.undecided(), 1);
  assert.equal(inPane(pane, "#progress").textContent, "4 of 5 decided");
});

test("picks() is buildPicks over the same answers", () => {
  const { document, pane } = paneFixture();
  const data = sampleData();
  const { hooks, calls } = fakeHooks();
  const view = review.mount(pane, data, hooks);
  assert.equal(view.undecided(), 2);
  choose(document, 0, "candidate-0");
  choose(document, 1, "none");
  const answers = calls.saved.at(-1);
  assert.deepEqual(view.picks(), review.buildPicks(data, answers));
  assert.equal(view.picks().review_sha256, SHA);
  assert.equal(view.undecided(), 0);
});

test("Forget calls the forget hook and keeps the picks on the pane", () => {
  const { document, pane } = paneFixture();
  const { hooks, calls, store } = fakeHooks();
  const view = review.mount(pane, sampleData(), hooks);
  choose(document, 1, "none");
  const before = view.picks();
  assert.equal(store.size, 1);
  click(document, pane, "#forget-picks");
  assert.equal(calls.forgotten, 1);
  assert.equal(store.size, 0);
  assert.deepEqual(view.picks(), before);
});

test("after Forget, save is handed only the answers picked since", () => {
  const { document, pane } = paneFixture();
  const data = sampleData();
  const [film, book] = data.entries.map((entry) => review.entryKey(entry));
  const { hooks, calls, store } = fakeHooks();
  const view = review.mount(pane, data, hooks);
  choose(document, 1, "none");
  click(document, pane, "#forget-picks");
  choose(document, 0, "candidate-0");
  assert.deepEqual([...calls.saved.at(-1)], [[film, { tmdb_id: "1000003" }]]);
  assert.equal(store.has(book), false);
  // The forgotten pick is still on the pane, so the picks file keeps it.
  const titles = view.picks().picks.map((pick) => pick.title);
  assert.ok(titles.includes("Placeholder Book One"));
  assert.ok(titles.includes("Placeholder Film Two"));
});

test("mounting twice on one root draws each entry once, wired once", () => {
  const { document, pane } = paneFixture();
  const first = fakeHooks();
  review.mount(pane, sampleData(), first.hooks);
  const second = fakeHooks(new Map(), { savePicks: () => {} });
  review.mount(pane, sampleData(), second.hooks);
  assert.equal(pane.querySelectorAll("section.entry").length, 5);
  choose(document, 1, "none");
  click(document, pane, "#forget-picks");
  assert.equal(first.calls.saved.length + first.calls.forgotten, 0);
  assert.equal(second.calls.saved.length, 1);
  assert.equal(second.calls.forgotten, 1);
  assert.equal(inPane(pane, "#save-picks").hidden, false);
});

test("a remount with nothing left off hides the not-shown line", () => {
  const { pane } = paneFixture();
  review.mount(pane, sampleData(), fakeHooks().hooks);
  assert.equal(inPane(pane, "#not-shown").hidden, false);
  const data = { ...sampleData(), not_shown: { errors: 0, applied: 0 } };
  review.mount(pane, data, fakeHooks().hooks);
  assert.equal(inPane(pane, "#not-shown").hidden, true);
});

test("no Save picks file button without a savePicks hook", () => {
  const { pane } = paneFixture();
  const { hooks } = fakeHooks();
  review.mount(pane, sampleData(), hooks);
  assert.equal(inPane(pane, "#save-picks").hidden, true);
  assert.ok(inPane(pane, "#forget-picks") !== null);
});

test("Save picks file hands the picks to the savePicks hook", () => {
  const { document, pane } = paneFixture();
  const data = sampleData();
  const handed = [];
  const { hooks } = fakeHooks(new Map(), {
    savePicks: (picks) => handed.push(picks),
  });
  const view = review.mount(pane, data, hooks);
  click(document, pane, "#save-picks");
  assert.equal(handed.length, 1);
  assert.deepEqual(handed[0], view.picks());
});

test("linkAsText draws each catalog link as selectable text with Copy", () => {
  const { document, pane } = paneFixture();
  const copied = [];
  const { hooks } = fakeHooks(new Map(), {
    linkAsText: (url) => copied.push(url),
  });
  review.mount(pane, sampleData(), hooks);
  // No anchor at all: a host whose window cannot open a link gets none.
  assert.equal(pane.querySelector("a.catalog-link"), null);
  const film = pane.querySelectorAll(".entry")[0];
  const url = film.querySelector(".catalog-url");
  assert.equal(url.tagName, "SPAN");
  assert.equal(url.textContent, "https://www.themoviedb.org/movie/1000003");
  assert.equal(url.querySelector("*"), null);
  const copy = film.querySelector("button.catalog-copy");
  assert.equal(copy.type, "button");
  assert.equal(copy.textContent, "Copy TMDb link");
  copy.dispatchEvent(new document.defaultView.MouseEvent("click"));
  assert.deepEqual(copied, ["https://www.themoviedb.org/movie/1000003"]);
  const book = pane.querySelectorAll(".entry")[3];
  assert.equal(
    book.querySelector(".catalog-url").textContent,
    "https://openlibrary.org/works/OL100W",
  );
  // The Copy button is no answer: clicking it chose nothing.
  assert.equal(film.querySelector("input:checked"), null);
});

test("without linkAsText the links stay anchors", () => {
  const { pane } = paneFixture();
  const { hooks } = fakeHooks();
  review.mount(pane, sampleData(), hooks);
  assert.ok(pane.querySelector("a.catalog-link") !== null);
  assert.equal(pane.querySelector(".catalog-url"), null);
});

test("a loaded answer that is no answer, or does not fit, is dropped", () => {
  const { pane } = paneFixture();
  const data = sampleData();
  const [film, book] = data.entries.map((entry) => review.entryKey(entry));
  const loaded = new Map([
    [film, null],
    [book, { tmdb_id: "1000003" }],
  ]);
  const view = review.mount(pane, data, fakeHooks(loaded).hooks);
  assert.equal(view.undecided(), 2);
  assert.deepEqual(
    view.picks().picks.map((pick) => pick.title),
    [
      "Placeholder Film Three",
      "Placeholder Book Two",
      "Placeholder Book Three",
    ],
  );
});

test("a pane without the optional controls still mounts", () => {
  const { pane } = paneFixture();
  for (const id of ["#save-picks", "#forget-picks", "#not-shown"]) {
    inPane(pane, id).remove();
  }
  const { hooks } = fakeHooks(new Map(), { savePicks: () => {} });
  const view = review.mount(pane, sampleData(), hooks);
  assert.equal(view.undecided(), 2);
  assert.equal(pane.querySelectorAll("section.entry").length, 5);
});
