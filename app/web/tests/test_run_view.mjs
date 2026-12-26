// The run pane: Run, Stop, the elapsed time, a reply's outcome, kinds, and
// report, a refusal beside Run, and Copy command.
import assert from "node:assert/strict";
import test from "node:test";

import { BridgeError } from "../js/bridge.js";
import { findElements } from "../js/elements.js";
import { countsSummary } from "../js/run_shared.js";
import { readableTime } from "../js/when.js";
import {
  RESUMES,
  RUNS,
  itemLine,
  reportText,
  mountRunView,
  shownFromError,
  shownFromReply,
} from "../js/run_view.js";
import {
  actions,
  byId,
  defaultAnswers,
  deferred,
  envelope,
  fakeTimers,
  loadPage,
  opened,
  settle,
} from "./dom_helpers.mjs";
import { reply } from "./fixtures.mjs";

const parseReply = () => reply("run-parse-exit1").reply;

test("the four stages this pane runs, with their actions and fields", () => {
  assert.deepEqual(
    Object.entries(RUNS).map(([stage, run]) => [stage, run.action, run.fields]),
    [
      ["survey", "run-survey", {}],
      ["parse", "run-parse", {}],
      ["resolve-film", "run-resolve", { medium: "film" }],
      ["resolve-book", "run-resolve", { medium: "book" }],
    ],
  );
});

test("shownFromReply: a parse with review kinds, and a refusal", () => {
  const shown = shownFromReply("parse", parseReply());
  assert.equal(shown.outcome, "Written, with review items");
  assert.equal(shown.refusal, "");
  assert.ok(shown.rows.review.some((row) => row.kind === "no-medium"));
  const refused = shownFromReply("parse", reply("refusal").reply);
  assert.equal(refused.outcome, "Refused");
  assert.match(refused.refusal, /^retrolog_parse.py: invalid --rules/);
});

test("shownFromReply: survey counts are tallies; no result is no rows", () => {
  const survey = shownFromReply(
    "survey",
    envelope({ outcome: "clean", counts: { files: 3 } }),
  );
  assert.deepEqual(survey.rows, {
    review: [],
    counts: [{ kind: "files", count: 3 }],
  });
  const bare = shownFromReply("resolve-book", envelope(undefined));
  assert.equal(bare.outcome, "Unknown outcome: undefined");
  assert.deepEqual(bare.rows, { review: [], counts: [] });
});

test("shownFromError: Stop, the time limit, and a failure", () => {
  const stopped = shownFromError(
    "resolve-film",
    new BridgeError("canceled", ""),
  );
  assert.equal(stopped.outcome, "Stopped");
  assert.equal(stopped.note, RESUMES);
  const timedOut = shownFromError("survey", new BridgeError("timeout", ""));
  assert.equal(timedOut.outcome, "Stopped at the time limit");
  assert.equal(timedOut.note, "");
  const failed = shownFromError("resolve-book", new BridgeError("backend", ""));
  assert.equal(failed.outcome, "The run failed");
  assert.equal(failed.note, "");
});

/** Open the project and show stage `stage`'s pane. */
async function showStage(answers, stage, options) {
  const page = await opened(answers, options);
  byId(page.win, `nav-${stage}`).click();
  return page;
}

test("a parse run shows its kinds with actions, counts, and report", async () => {
  const answers = defaultAnswers({ "run-parse": () => parseReply() });
  const { win, posted } = await showStage(answers, "parse");
  assert.equal(byId(win, "run-heading").textContent, "Parse");
  assert.equal(byId(win, "run-last").textContent, "Not run yet.");
  byId(win, "run-start").click();
  await settle();
  assert.equal(
    posted.find((m) => m.action === "run-parse").request.folder,
    "/projects/Sample",
  );
  assert.equal(
    byId(win, "run-outcome").textContent,
    "Written, with review items",
  );
  const rows = [...win.document.querySelectorAll("#run-kinds tbody tr")];
  const noMedium = rows.find((row) =>
    row.cells[0].textContent.startsWith("no-medium"),
  );
  assert.equal(noMedium.cells[0].textContent, "no-medium (error)");
  assert.equal(noMedium.cells[1].textContent, "1");
  assert.notEqual(noMedium.cells[2].textContent, "");
  assert.ok(rows.some((row) => row.cells[0].textContent === "unrated"));
  assert.match(byId(win, "run-report").textContent, /^rows: 18/);
  assert.match(byId(win, "run-report").textContent, /Review items:\n/);
  // The reply carries its project, as the backend's does: nothing is read again,
  // only synced to the Settings window.
  assert.deepEqual(actions(posted).slice(-2), ["run-parse", "sync-window"]);
  assert.equal(
    win.document.querySelector("#nav-parse .stage-state").textContent,
    "Written, with review items",
  );
});

test("a survey's reply with its project updates the sidebar", async () => {
  const record = { outcome: "clean", at: "2026-12-15T10:00:00Z", inputs: null };
  const answers = defaultAnswers({
    "run-survey": () =>
      envelope({
        outcome: "clean",
        counts: { files: 7 },
        project: {
          schema: 1,
          lists: "lists",
          excludes: [],
          stages: { survey: record },
        },
      }),
  });
  const { win, posted } = await showStage(answers, "survey");
  byId(win, "run-start").click();
  await settle();
  assert.deepEqual(actions(posted).slice(-2), ["run-survey", "sync-window"]);
  assert.equal(byId(win, "run-counts"), null);
  assert.deepEqual(
    [...win.document.querySelectorAll("#run-kinds tbody tr")].map((tr) =>
      [...tr.children].map((td) => td.textContent),
    ),
    [["files", "7", ""]],
  );
  assert.equal(
    win.document.querySelector("#nav-survey .stage-state").textContent,
    "Clean",
  );
  assert.equal(
    byId(win, "run-last").textContent,
    `Last run: Clean, ${readableTime("2026-12-15T10:00:00Z", { now: 0 })}.`,
  );
  assert.equal(byId(win, "run-last").title, "2026-12-15T10:00:00Z");
});

test("Stop cancels the run, which a resolve resumes from its cache", async () => {
  const held = deferred();
  const timers = fakeTimers();
  let now = 0;
  const answers = defaultAnswers({ "run-resolve": () => held.promise });
  const { win, posted } = await showStage(answers, "resolve-book", {
    timers,
    now: () => now,
  });
  byId(win, "run-start").click();
  await settle();
  assert.equal(byId(win, "run-start").disabled, true);
  assert.equal(byId(win, "run-stop").disabled, false);
  assert.equal(byId(win, "run-copy").disabled, true);
  assert.equal(byId(win, "excludes-save").disabled, true);
  assert.equal(byId(win, "run-elapsed").textContent, "0:00");
  now = 61_000;
  timers.fire();
  assert.equal(byId(win, "run-elapsed").textContent, "1:01");
  // Another stage's pane shows no clock and no Stop for this run.
  byId(win, "nav-parse").click();
  timers.fire();
  assert.equal(byId(win, "run-elapsed").textContent, "");
  assert.equal(byId(win, "run-stop").disabled, true);
  byId(win, "nav-resolve-book").click();
  byId(win, "run-stop").click();
  await settle();
  assert.equal(actions(posted).filter((a) => a === "cancel").length, 1);
  held.resolve({ error: { kind: "canceled", detail: "stopped" } });
  await settle();
  assert.equal(byId(win, "run-outcome").textContent, "Stopped");
  assert.equal(byId(win, "run-note").textContent, RESUMES);
  assert.equal(byId(win, "run-start").disabled, false);
  assert.equal(byId(win, "problem").hidden, true);
  assert.equal(timers.live.size, 0);
});

test("a failed run opens the problem panel with the shell's detail", async () => {
  const answers = defaultAnswers({
    "secret-status": () => ({
      id: "tmdb-token",
      configured: true,
      mode_ok: true,
    }),
    "run-resolve": () => ({
      error: { kind: "backend", detail: "stderr tail" },
    }),
  });
  const { win } = await showStage(answers, "resolve-film");
  byId(win, "run-start").click();
  await settle();
  assert.equal(byId(win, "run-outcome").textContent, "The run failed");
  assert.equal(
    byId(win, "problem-text").textContent,
    "The Resolve films run failed (backend): stderr tail",
  );
  byId(win, "problem-dismiss").click();
  assert.equal(byId(win, "problem").hidden, true);
});

test("a refusal is shown beside Run", async () => {
  const answers = defaultAnswers({ "run-parse": () => reply("refusal").reply });
  const { win } = await showStage(answers, "parse");
  byId(win, "run-start").click();
  await settle();
  assert.match(
    byId(win, "run-refusal").textContent,
    /unknown key 'split_marker'/,
  );
  assert.equal(byId(win, "run-toml-error").hidden, true);
});

test("Copy command copies the backend's line, or shows its refusal", async () => {
  const copied = [];
  const answers = defaultAnswers({
    "command-line": () => envelope({ argv: ["x"], text: "python3 -I x" }),
  });
  const { win, posted } = await showStage(answers, "resolve-book", {
    clipboard: { writeText: async (text) => copied.push(text) },
  });
  byId(win, "run-copy").click();
  await settle();
  assert.deepEqual(posted.at(-1).request, {
    folder: "/projects/Sample",
    run: "run-resolve",
    fields: { medium: "book" },
  });
  assert.equal(byId(win, "run-command").textContent, "python3 -I x");
  assert.deepEqual(copied, ["python3 -I x"]);
  assert.equal(byId(win, "notice-headline").textContent, "Copied the command.");
  assert.ok(byId(win, "notice").classList.contains("notice-info"));
  answers["command-line"] = () =>
    envelope({}, 2, "no command line for that run\n");
  byId(win, "run-copy").click();
  await settle();
  assert.equal(
    byId(win, "notice-detail").textContent,
    "no command line for that run",
  );
  assert.equal(
    byId(win, "notice-headline").textContent,
    "Couldn't make the command line.",
  );
  answers["command-line"] = () => ({ error: { kind: "busy", detail: "x" } });
  byId(win, "run-copy").click();
  await settle();
  assert.equal(
    byId(win, "notice-detail").textContent,
    "no command line for that run",
  );
});

test("a run that throws something other than a bridge error rethrows", async () => {
  const doc = loadPage().document;
  const els = findElements(doc).run;
  const timers = fakeTimers();
  const view = mountRunView(doc, els, {
    call: async () => {
      throw new TypeError("not a bridge error");
    },
    ask: async () => null,
    folder: () => "/p",
    record: () => undefined,
    isStale: () => false,
    blockReason: () => "",
    setRunning: () => undefined,
    afterRun: async () => undefined,
    problem: () => undefined,
    refuse: () => undefined,
    copy: async () => undefined,
    checkToken: async () => null,
    now: () => 0,
    timers,
  });
  // Stop with nothing in flight asks the shell nothing.
  await view.stop();
  await assert.rejects(view.run(), TypeError);
  assert.equal(timers.live.size, 0);
});

test("countsSummary: review items first, else the first tallies, else none", () => {
  const shown = (review, counts) => ({
    outcome: "Clean",
    rows: { review, counts },
  });
  assert.equal(
    countsSummary(
      shown(
        [
          { kind: "a", count: 2 },
          { kind: "b", count: 1 },
        ],
        [],
      ),
    ),
    "3 to review",
  );
  assert.equal(
    countsSummary(
      shown(
        [],
        [
          { kind: "files", count: 7 },
          { kind: "folders", count: 3 },
          { kind: "groups", count: 1 },
        ],
      ),
    ),
    "files 7, folders 3",
  );
  assert.equal(countsSummary(shown([], [])), "");
});

test("a stopped run's sidebar row says stopped", () => {
  for (const kind of ["canceled", "timeout"]) {
    const shown = shownFromError("parse", new BridgeError(kind, "x"));
    assert.equal(countsSummary(shown), "stopped");
  }
  const failed = shownFromError("parse", new BridgeError("busy", "x"));
  assert.equal(countsSummary(failed), "");
});

test("the report area shows survey's report.md and parse's items", () => {
  assert.equal(
    reportText("ran\n", { report_md: "# Survey\n" }),
    "ran\n\n# Survey\n",
  );
  const item = {
    rel_path: "23/books.txt",
    line: 10,
    kind: "unplaced",
    text: "<b>Odd</b>",
    detail: "no date",
  };
  assert.equal(
    itemLine(item),
    "23/books.txt:10: unplaced: <b>Odd</b> (no date)",
  );
  assert.equal(
    itemLine({ ...item, detail: "" }),
    "23/books.txt:10: unplaced: <b>Odd</b>",
  );
  assert.equal(
    reportText("ran\n", { items: [item] }),
    `ran\n\nReview items:\n${itemLine(item)}\n`,
  );
  assert.equal(reportText("ran\n", { items: [] }), "ran\n");
  assert.equal(reportText("ran\n", {}), "ran\n");
  const resolved = shownFromReply(
    "resolve-film",
    envelope({ outcome: "clean", kinds: {}, undecided: 4 }),
  );
  assert.equal(resolved.undecided, 4);
  const parsed = shownFromReply(
    "parse",
    envelope({ outcome: "written-with-items", kinds: {}, items: [item] }, 1),
  );
  assert.ok(parsed.report.includes("Review items:"));
  assert.equal(parsed.undecided, null);
});

test("no-medium parse errors offer one-click Exclude and serialize rapid clicks", async () => {
  const saves = [];
  const answers = defaultAnswers({
    "run-parse": () =>
      envelope(
        {
          outcome: "written-with-items",
          kinds: { "no-medium": 3 },
          items: [
            { kind: "no-medium", rel_path: "23/songs.txt", line: 0, text: "" },
            { kind: "no-medium", rel_path: "23/songs.txt", line: 0, text: "" },
            { kind: "no-medium", rel_path: "23/notes.txt", line: 0, text: "" },
            { kind: "unrated", rel_path: "23/books.txt", line: 1, text: "x" },
          ],
        },
        1,
      ),
    "save-project": (req) => {
      saves.push(req);
      return envelope({ project: req.project });
    },
  });
  const { win } = await showStage(answers, "parse");
  byId(win, "run-start").click();
  await settle();
  assert.equal(byId(win, "run-exclude").hidden, false);
  const rows = [...byId(win, "run-exclude-list").querySelectorAll("li")];
  assert.equal(rows.length, 2);
  assert.equal(rows[0].querySelector("code").textContent, "23/songs.txt");
  assert.equal(rows[1].querySelector("code").textContent, "23/notes.txt");
  // Click both Exclude buttons back-to-back before the first save settles.
  rows[0].querySelector("button").click();
  rows[1].querySelector("button").click();
  await settle();
  assert.equal(saves.length, 2);
  assert.ok(saves[1].project.excludes.includes("23/songs.txt"));
  assert.ok(saves[1].project.excludes.includes("23/notes.txt"));
  const updatedBtns = [
    ...byId(win, "run-exclude-list").querySelectorAll("button"),
  ];
  assert.deepEqual(
    updatedBtns.map((b) => [b.textContent, b.disabled]),
    [
      ["Excluded", true],
      ["Excluded", true],
    ],
  );
});

test("copy warns when the clipboard refuses the command", async () => {
  const answers = defaultAnswers({
    "command-line": () => envelope({ argv: ["x"], text: "python3 -I x" }),
    "secret-status": () => ({ error: { kind: "native", detail: "err" } }),
  });
  const { win } = await showStage(answers, "survey", { clipboard: undefined });
  byId(win, "run-copy").click();
  await settle();
  assert.match(
    byId(win, "notice-headline").textContent,
    /clipboard refused the text/,
  );
});
