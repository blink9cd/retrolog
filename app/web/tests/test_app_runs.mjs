// The controller and runs in flight: a refused Open stops an export and
// leaves nothing stuck; the sidebar counts this session's runs:
// an export's counts, a stopped one, and a resolve's undecided; after a
// review's Apply the overrides pane shows the file as Apply left it;
// and Close stops an Apply in flight.
import assert from "node:assert/strict";
import test from "node:test";

import { startApp } from "../js/app.js";
import {
  FOLDER,
  actions,
  byId,
  defaultAnswers,
  deferred,
  envelope,
  fakeShell,
  fakeTimers,
  loadReviewPage,
  opened,
  settle,
} from "./dom_helpers.mjs";

const counts = (win, id) =>
  win.document.querySelector(`#${id} .stage-counts`).textContent;

test("a refused Open stops an export in flight; nothing stays running", async () => {
  const held = deferred();
  const answers = defaultAnswers({ "run-export": () => held.promise });
  const { win, app, posted } = await opened(answers);
  byId(win, "nav-export-goodreads").click();
  byId(win, "export-dry").click();
  await settle();
  assert.equal(byId(win, "export-stop").disabled, false);
  answers["choose-folder"] = () => ({ path: "/elsewhere/Nope" });
  answers["open-project"] = () =>
    envelope({}, 2, "/elsewhere/Nope is not a retrolog project\n");
  byId(win, "project-open").click();
  await settle();
  // The folder cannot be checked while the export holds the backend.
  assert.equal(actions(posted).at(-1), "cancel");
  held.resolve({ error: { kind: "canceled", detail: "stopped" } });
  await settle();
  assert.equal(app.state.folder, FOLDER);
  assert.equal(byId(win, "export-outcome").textContent, "Stopped");
  assert.equal(byId(win, "export-dry").disabled, false);
  assert.equal(byId(win, "export-stop").disabled, true);
  // The row reads Stopped, amber: a stop is not a failure.
  assert.equal(counts(win, "nav-export-goodreads"), "");
  const row = win.document.querySelector("#nav-export-goodreads");
  assert.equal(row.querySelector(".stage-state").textContent, "Stopped");
  assert.equal(row.querySelector(".state-dot").dataset.state, "stopped");
});

test("an export row counts its run; a Review row its resolve's undecided", async () => {
  const answers = defaultAnswers({
    "secret-status": () => ({
      id: "tmdb-token",
      configured: true,
      mode_ok: true,
    }),
    "run-export": () =>
      envelope({
        exit: 0,
        outcome: "clean",
        kinds: { "rows-sent": 3 },
        files: [{ name: "goodreads-001.csv", rows: 3 }],
      }),
    "run-resolve": () =>
      envelope({ exit: 1, outcome: "written-with-items", undecided: 5 }, 1),
    "command-line": () => envelope({ argv: ["x"], text: "x --mode dry-run" }),
  });
  const { win } = await opened(answers);
  assert.equal(counts(win, "nav-review-film"), "");
  byId(win, "nav-export-goodreads").click();
  byId(win, "export-dry").click();
  await settle();
  assert.equal(counts(win, "nav-export-goodreads"), "rows-sent 3");
  byId(win, "export-copy-dry").click();
  await settle();
  assert.equal(byId(win, "export-command").textContent, "x --mode dry-run");
  byId(win, "nav-resolve-film").click();
  byId(win, "run-start").click();
  await settle();
  assert.equal(counts(win, "nav-review-film"), "5 undecided");
  assert.equal(counts(win, "nav-review-book"), "");
});

/** An invented film review with one undecided entry. */
const REVIEW = {
  schema: 1,
  review_sha256: "c".repeat(64),
  medium: "film",
  not_shown: { errors: 0, applied: 0 },
  entries: [
    {
      kind: "not-found",
      medium: "film",
      title: "Invented One",
      rows: ["a.txt:1"],
      detail: "",
      candidates: [],
    },
  ],
};

/** A project opened in a page that ran the review tool's scripts. */
async function openedWithReview(answers) {
  const win = loadReviewPage();
  const posted = fakeShell(win, answers);
  const app = startApp(win.document, win, {
    timers: fakeTimers(),
    now: () => 0,
    clipboard: { writeText: async () => undefined },
  });
  byId(win, "project-open").click();
  await settle();
  return { win, app, posted };
}

test("after Apply, updated inputs with overrides.toml sync to the Settings window", async () => {
  const answers = defaultAnswers({
    "review-load": () =>
      envelope({ review: REVIEW, sha: REVIEW.review_sha256, answers: null }),
    "review-apply": () =>
      envelope({
        exit: 0,
        written: 1,
        kept: 0,
        undecided: 0,
        inputs: {
          "rules.toml": "r1",
          "overrides.toml": "o1",
          "export.toml": "e1",
        },
      }),
  });
  const { win, posted } = await openedWithReview(answers);
  byId(win, "nav-review-film").click();
  await settle();
  byId(win, "review-apply").click();
  await settle();
  const lastSync = posted.filter((m) => m.action === "sync-window").at(-1);
  assert.equal(lastSync.request.state.inputs["overrides.toml"], "o1");
});

test("Close while Apply runs stops it", async () => {
  const held = deferred();
  const answers = defaultAnswers({
    "review-load": () =>
      envelope({ review: REVIEW, sha: REVIEW.review_sha256, answers: null }),
    "review-apply": () => held.promise,
  });
  const { win, posted } = await openedWithReview(answers);
  byId(win, "nav-review-film").click();
  await settle();
  byId(win, "review-apply").click();
  await settle();
  assert.equal(byId(win, "review-stop").hidden, false);
  win.pageApp.receive({ event: "menu", item: "close" });
  await settle();
  assert.ok(actions(posted).includes("cancel"));
  held.resolve({ error: { kind: "canceled", detail: "stopped" } });
  await settle();
  assert.equal(byId(win, "review-stop").hidden, true);
  assert.equal(byId(win, "review-host").hidden, true);
});

test("a refused Open during Apply leaves the review pane usable", async () => {
  const held = deferred();
  const answers = defaultAnswers({
    "review-load": () =>
      envelope({ review: REVIEW, sha: REVIEW.review_sha256, answers: null }),
    "review-apply": () => held.promise,
  });
  const { win, app, posted } = await openedWithReview(answers);
  byId(win, "nav-review-film").click();
  await settle();
  byId(win, "review-apply").click();
  await settle();
  answers["choose-folder"] = () => ({ path: "/elsewhere/Nope" });
  answers["open-project"] = () =>
    envelope({}, 2, "/elsewhere/Nope is not a retrolog project\n");
  byId(win, "project-open").click();
  await settle();
  assert.equal(actions(posted).at(-1), "cancel");
  held.resolve({ error: { kind: "canceled", detail: "stopped" } });
  await settle();
  assert.equal(app.state.folder, FOLDER);
  assert.equal(byId(win, "review-apply").disabled, false);
  assert.equal(byId(win, "review-stop").hidden, true);
  assert.match(byId(win, "review-status").textContent, /^Apply stopped/);
});
