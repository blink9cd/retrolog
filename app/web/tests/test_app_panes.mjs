// The controller's review and export panes: the sidebar opens each, an Apply
// marks the resolves stale, and Close leaves both empty.
import assert from "node:assert/strict";
import test from "node:test";

import { startApp } from "../js/app.js";
import {
  FOLDER,
  PROJECT,
  byId,
  defaultAnswers,
  envelope,
  fakeShell,
  fakeTimers,
  loadReviewPage,
  settle,
} from "./dom_helpers.mjs";

const SHA = "b".repeat(64);

/** An invented film review with two undecided entries. */
const REVIEW = {
  schema: 1,
  review_sha256: SHA,
  medium: "film",
  not_shown: { errors: 0, applied: 0 },
  entries: ["Invented One", "Invented Two"].map((title, at) => ({
    kind: "not-found",
    medium: "film",
    title,
    rows: [`a.txt:${at + 1}`],
    detail: "",
    candidates: [],
  })),
};

/** The project as opened: the film resolve ran on the overrides as they were. */
const STAGES = {
  "resolve-film": {
    outcome: "clean",
    at: "2026-12-15T10:00:00Z",
    inputs: "o1",
  },
  "export-goodreads": {
    outcome: "clean",
    at: "2026-12-15T11:00:00Z",
    inputs: "e1",
  },
};

/** A project opened in a page that ran the review tool's scripts. */
async function openedWithReview(answers) {
  const win = loadReviewPage();
  const posted = fakeShell(win, defaultAnswers(answers));
  startApp(win.document, win, {
    timers: fakeTimers(),
    now: () => 0,
    clipboard: { writeText: async () => undefined },
  });
  byId(win, "project-open").click();
  await settle();
  return { win, posted };
}

/** Choose "None of these" for the entry titled `title`. */
function chooseNone(win, title) {
  const part = [...win.document.querySelectorAll("#entries .entry")].find(
    (section) => section.querySelector("h2").textContent === title,
  );
  const radio = part.querySelector('input[value="none"]');
  radio.checked = true;
  radio.dispatchEvent(new win.Event("change", { bubbles: true }));
}

test("the review pane autosaves on the window's timer, and Apply marks the resolve stale", async () => {
  const inputs = {
    "rules.toml": "r1",
    "overrides.toml": "o1",
    "export.toml": "e1",
  };
  const applies = [
    envelope({
      exit: 0,
      outcome: "clean",
      written: 0,
      kept: 0,
      undecided: 2,
      inputs: { ...inputs, "overrides.toml": "o2" },
    }),
  ];
  const { win, posted } = await openedWithReview({
    "open-project": () =>
      envelope({ project: PROJECT, stages: STAGES, inputs, adopted: false }),
    "review-load": () => envelope({ review: REVIEW, sha: SHA, answers: null }),
    "review-save": () => envelope({}),
    // The second apply's reply carries no digests: the last ones stand.
    "review-apply": () =>
      applies.shift() ??
      envelope({
        exit: 0,
        outcome: "clean",
        written: 0,
        kept: 0,
        undecided: 2,
      }),
  });
  byId(win, "nav-review-film").click();
  await settle();
  assert.ok(byId(win, "nav-review-film").hasAttribute("aria-current"));
  assert.equal(byId(win, "view-review").hidden, false);
  chooseNone(win, "Invented One");
  chooseNone(win, "Invented Two");
  // The window's own timer, which the second choice restarted.
  await new Promise((resolve) => setTimeout(resolve, 700));
  await settle();
  const saves = posted.filter((message) => message.action === "review-save");
  assert.equal(saves.length, 1);
  assert.equal(saves[0].request.folder, FOLDER);
  assert.equal(
    win.document.querySelector("#nav-resolve-film .stale-mark").hidden,
    true,
  );
  byId(win, "review-apply").click();
  await settle();
  assert.equal(
    win.document.querySelector("#nav-resolve-film .stale-mark").hidden,
    false,
  );
  byId(win, "review-apply").click();
  await settle();
  assert.equal(
    win.document.querySelector("#nav-resolve-film .stale-mark").hidden,
    false,
  );
  byId(win, "review-rerun").click();
  assert.equal(byId(win, "view-run").hidden, false);
  assert.equal(byId(win, "run-heading").textContent, "Resolve films");
});

test("the export pane opens from the sidebar, and Close empties both panes", async () => {
  const { win, posted } = await openedWithReview({
    "open-project": () =>
      envelope({
        project: PROJECT,
        stages: STAGES,
        inputs: { "export.toml": "e2" },
        rounds: { goodreads: ["round-002", "round-001"], letterboxd: [] },
        adopted: false,
      }),
    "run-export": () =>
      envelope({
        exit: 0,
        outcome: "clean",
        files: [],
        project: PROJECT,
        rounds: { goodreads: ["round-003", "round-002", "round-001"] },
      }),
  });
  const rounds = () =>
    [...byId(win, "handover-round").options].map((option) => option.value);
  byId(win, "nav-export-goodreads").click();
  assert.ok(byId(win, "nav-export-goodreads").hasAttribute("aria-current"));
  assert.equal(byId(win, "view-export").hidden, false);
  assert.equal(byId(win, "export-heading").textContent, "Export Goodreads");
  // export.toml changed since the last round: the pane says it is stale.
  assert.match(byId(win, "export-last").textContent, /Stale:/);
  // The round is picked from the open project's list, newest first.
  assert.deepEqual(rounds(), ["round-002", "round-001"]);
  assert.equal(byId(win, "handover-round").value, "round-002");
  byId(win, "export-dry").click();
  await settle();
  const runs = posted.filter((message) => message.action === "run-export");
  assert.deepEqual(runs[0].request, {
    folder: FOLDER,
    service: "goodreads",
    mode: "dry-run",
  });
  assert.equal(byId(win, "export-outcome").textContent, "Clean");
  // A run's reply carries the list again; the round picked stays picked.
  assert.deepEqual(rounds(), ["round-003", "round-002", "round-001"]);
  assert.equal(byId(win, "handover-round").value, "round-002");
  win.pageApp.receive(JSON.stringify({ event: "menu", item: "close" }));
  await settle();
  assert.equal(byId(win, "handover-round").value, "");
  assert.deepEqual(rounds(), [""]);
  assert.equal(byId(win, "handover-round").disabled, true);
  assert.equal(byId(win, "review-host").hidden, true);
  assert.equal(byId(win, "empty-prompt").hidden, false);
});

test("an Open of a project with no rounds leaves none of the last one's", async () => {
  const replies = [
    { goodreads: ["round-002", "round-001"], letterboxd: [] },
    undefined,
  ];
  let hold = null;
  const { win } = await openedWithReview({
    "open-project": () =>
      envelope({
        project: PROJECT,
        stages: STAGES,
        inputs: {},
        rounds: replies.shift(),
        adopted: false,
      }),
    "token-status": () =>
      hold ?? envelope({ present: true, mode_ok: true, reason: null }),
  });
  byId(win, "nav-export-goodreads").click();
  assert.equal(byId(win, "handover-round").value, "round-002");
  // The second Open is checked while it still checks the new project's token.
  hold = new Promise(() => undefined);
  byId(win, "project-open").click();
  await settle();
  const options = [...byId(win, "handover-round").options];
  assert.deepEqual(
    options.map((option) => option.value),
    [""],
  );
  assert.equal(byId(win, "handover-round").disabled, true);
});
