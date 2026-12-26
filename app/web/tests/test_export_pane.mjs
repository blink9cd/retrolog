// The export pane: the account export, the three run modes, the results, the
// round a run names for the handover, probe's and restore's lines, and the
// fresh check.
import assert from "node:assert/strict";
import test from "node:test";

import { BridgeError } from "../js/bridge.js";
import {
  ACCOUNT_TYPES,
  fileLines,
  exportShown,
  exportStopped,
} from "../js/export_pane.js";
import { envelope, settle } from "./dom_helpers.mjs";
import { reply } from "./fixtures.mjs";
import { FOLDER, NOW, ROUND, actionsOf, pane } from "./pane_harness.mjs";
import { readableTime } from "../js/when.js";

const HELD = reply("run-export-held").reply;

test("exportShown reads a run's outcome, kinds, files, and refusal", () => {
  const shown = exportShown("letterboxd", HELD);
  assert.equal(shown.outcome, "Written, with review items");
  assert.equal(shown.refusal, "");
  assert.ok(shown.rows.review.some((row) => row.kind === "held-ambiguous"));
  assert.deepEqual(
    shown.files.map((file) => file.name),
    ["letterboxd-001.csv", "letterboxd-002.csv"],
  );
  assert.equal(shown.cut, null);
  const refused = exportShown("goodreads", {
    exit: 2,
    report: "choose the goodreads account export before exporting\n",
  });
  assert.equal(refused.outcome, "Unknown outcome: undefined");
  assert.equal(
    refused.refusal,
    "choose the goodreads account export before exporting",
  );
  assert.deepEqual(refused.files, []);
  const dry = exportShown("letterboxd", envelope({ kinds: null, files: "x" }));
  assert.deepEqual(dry.rows, { review: [], counts: [] });
});

test("exportStopped names Stop, the time limit, and a failure", () => {
  assert.equal(
    exportStopped(new BridgeError("canceled", "")).outcome,
    "Stopped",
  );
  assert.equal(
    exportStopped(new BridgeError("timeout", "")).outcome,
    "Stopped at the time limit",
  );
  assert.equal(
    exportStopped(new BridgeError("backend", "")).outcome,
    "The run failed",
  );
});

test("fileLines lists each file with its rows, and no tally", () => {
  const shown = {
    files: [
      { name: "a.csv", rows: 1 },
      { name: "b.csv", rows: 3 },
    ],
    rows: { review: [], counts: [{ kind: "rows-sent", count: 4 }] },
  };
  assert.deepEqual(fileLines(shown), ["a.csv: 1 row", "b.csv: 3 rows"]);
});

test("Letterboxd shows the test film and the tool lines; Goodreads neither", () => {
  const t = pane();
  assert.equal(t.els.heading.textContent, "Export Letterboxd");
  assert.equal(t.els.last.textContent, "Not run yet.");
  assert.equal(t.els.account.textContent, "Not chosen yet.");
  assert.equal(t.els.test.hidden, false);
  assert.equal(t.els.tools.hidden, false);
  assert.equal(t.els.fresh.hidden, true);
  // A real round's command line is never offered: it would number a new
  // round, whose files no handover guards.
  assert.equal(t.win.document.getElementById("export-copy-round"), null);
  assert.equal(t.els.copyRound, undefined);
  t.view.show("goodreads");
  assert.equal(t.els.heading.textContent, "Export Goodreads");
  assert.equal(t.els.test.hidden, true);
  assert.equal(t.els.copyTest.hidden, true);
  assert.equal(t.els.tools.hidden, true);
});

test("the last run, its staleness, and the account", () => {
  const t = pane({
    project: { schema: 1, export: { letterboxd: { account: "/x/a.zip" } } },
    record: (stage) =>
      stage === "export-letterboxd"
        ? { outcome: "clean", at: "2026-12-15T10:00:00Z" }
        : undefined,
    isStale: () => true,
  });
  assert.equal(t.els.account.textContent, "/x/a.zip");
  assert.ok(
    t.els.last.textContent.startsWith(
      `Last run: Clean, ${readableTime("2026-12-15T10:00:00Z", { now: NOW })}. Stale:`,
    ),
  );
  assert.equal(t.els.last.title, "2026-12-15T10:00:00Z");
  assert.equal(t.els.blocked.textContent, "");
  for (const button of [t.els.dry, t.els.round, t.els.test, t.els.freshRun]) {
    assert.equal(button.disabled, false);
  }
  const fresh = pane({
    record: () => ({ outcome: "clean", at: "now" }),
  });
  assert.equal(fresh.els.last.textContent, "Last run: Clean, now.");
});

test("a broken-TOML export refusal shows the error and opens export.toml in Editor", async () => {
  const t = pane({
    call: () =>
      envelope(
        {
          exit: 2,
          outcome: "refused",
          toml_error: {
            file: "export.toml",
            error: "letterboxd: unknown key 'unknown_opt'",
          },
        },
        2,
        "export.toml: letterboxd: unknown key 'unknown_opt'\n",
      ),
  });
  await t.view.run("dry-run");
  assert.equal(t.els.tomlError.box.hidden, false);
  assert.equal(
    t.els.tomlError.headline.textContent,
    "Couldn't run Export Letterboxd: export.toml has an error.",
  );
  assert.equal(
    t.els.tomlError.detail.textContent,
    "letterboxd: unknown key 'unknown_opt'",
  );
  assert.equal(t.els.refusal.textContent, "");
  t.els.tomlError.open.click();
  await settle();
  assert.deepEqual(t.log.posted.at(-1), {
    action: "open-file",
    request: { path: `${FOLDER}/export.toml` },
  });
});

test("a round runs, shows its files, and names its round for the handover", async () => {
  let release;
  const t = pane({
    call: () => new Promise((resolve) => (release = resolve)),
  });
  t.els.round.click();
  await settle();
  assert.equal(t.els.stop.disabled, false);
  assert.equal(t.els.dry.disabled, true);
  t.els.stop.click();
  release(ROUND);
  await settle();
  assert.deepEqual(t.log.posted[0], {
    action: "run-export",
    request: { folder: FOLDER, service: "letterboxd", mode: "round" },
  });
  assert.ok(actionsOf(t.log.posted).includes("cancel"));
  assert.deepEqual(t.log.running, [true, false]);
  assert.deepEqual(t.log.after, [ROUND]);
  assert.equal(t.els.outcome.textContent, "Clean");
  assert.deepEqual(
    [...t.els.files.children].map((li) => li.textContent),
    ["letterboxd-001.csv: 1 row"],
  );
  // The tallies are rows of the kinds table, with nothing to do.
  assert.deepEqual(
    [...t.els.kinds.children].map((tr) =>
      [...tr.children].map((td) => td.textContent),
    ),
    [
      ["files", "1", ""],
      ["rows-sent", "4", ""],
    ],
  );
  assert.equal(t.els.kindsTable.hidden, false);
  assert.equal(t.els.handover.round.value, "round-004");
  assert.equal(t.els.stop.disabled, true);
});

test("the held fixture lists its kinds with their actions", async () => {
  const t = pane({ call: () => HELD });
  t.els.handover.round.value = "round-001";
  await t.view.run("round");
  const kinds = [...t.els.kinds.children].map(
    (tr) => tr.firstChild.textContent,
  );
  assert.ok(kinds.includes("held-ambiguous (error)"));
  assert.ok(kinds.includes("logged-no-stars"));
  // A reply without a round name leaves the field as it was.
  assert.equal(t.els.handover.round.value, "round-001");
});

test("a dry run and a test film name no round", async () => {
  const t = pane();
  t.els.handover.round.value = "round-001";
  t.els.dry.click();
  await settle();
  t.els.test.click();
  await settle();
  assert.deepEqual(
    t.log.posted.map((call) => call.request.mode),
    ["dry-run", "test-film"],
  );
  assert.equal(t.els.handover.round.value, "round-001");
});

test("a stopped run says so; a failed one opens the problem panel", async () => {
  const stopped = pane({
    call: () => {
      throw new BridgeError("canceled", "stopped");
    },
  });
  await stopped.view.run("round");
  assert.equal(stopped.els.outcome.textContent, "Stopped");
  assert.deepEqual(stopped.log.problems, []);
  const failed = pane({
    call: () => {
      throw new BridgeError("backend", "Traceback");
    },
  });
  await failed.view.run("dry-run");
  assert.equal(failed.els.outcome.textContent, "The run failed");
  assert.deepEqual(failed.log.problems, [
    "The export failed (backend): Traceback",
  ]);
  const broken = pane({
    call: () => {
      throw new TypeError("a bug");
    },
  });
  await assert.rejects(broken.view.run("round"), TypeError);
});

test("choosing the account export saves it for the service shown", async () => {
  const t = pane({
    project: { schema: 1, export: { goodreads: { account: "g.csv" } } },
    answers: { "choose-file": () => ({ path: "/d/export.zip" }) },
  });
  t.els.chooseAccount.click();
  await settle();
  assert.deepEqual(t.log.posted[0].request, {
    extensions: ACCOUNT_TYPES.letterboxd,
    directories: true,
  });
  assert.deepEqual(t.log.saved[0].export, {
    goodreads: { account: "g.csv" },
    letterboxd: { account: "/d/export.zip" },
  });
  assert.equal(t.els.account.textContent, "/d/export.zip");
  const bare = pane({
    answers: { "choose-file": () => ({ path: "/d/library.csv" }) },
  });
  bare.view.show("goodreads");
  bare.els.freshChoose.click();
  await settle();
  assert.deepEqual(bare.log.posted[0].request.extensions, ["csv"]);
  assert.deepEqual(bare.log.saved[0].export, {
    goodreads: { account: "/d/library.csv" },
  });
});

test("a dismissed panel, no project, or a Close saves or shows nothing", async () => {
  const dismissed = pane({
    answers: { "choose-file": () => ({ path: null }) },
  });
  dismissed.els.chooseAccount.click();
  await settle();
  assert.deepEqual(dismissed.log.saved, []);
  const failed = pane({ answers: { "choose-file": () => null } });
  failed.els.chooseAccount.click();
  await settle();
  assert.deepEqual(failed.log.saved, []);
  const none = pane({ answers: { "choose-file": () => ({ path: "/a.zip" }) } });
  none.state.project = null;
  none.els.chooseAccount.click();
  await settle();
  assert.deepEqual(none.log.saved, []);
  const closed = pane({
    answers: { "choose-file": () => ({ path: "/a.zip" }) },
  });
  closed.state.onSave = closed.bump;
  closed.els.chooseAccount.click();
  await settle();
  assert.equal(closed.log.saved.length, 1);
  assert.equal(closed.els.account.textContent, "Not chosen yet.");
});

test("Copy command copies a dry run's and a test film's line", async () => {
  const line = envelope({ argv: [], text: "python -I retrolog_export.py" });
  const t = pane({ answers: { "command-line": () => line } });
  t.els.copyDry.click();
  await settle();
  t.els.copyTest.click();
  await settle();
  assert.deepEqual(
    t.log.posted.map((call) => call.request),
    [
      {
        folder: FOLDER,
        run: "run-export",
        fields: { service: "letterboxd", mode: "dry-run" },
      },
      {
        folder: FOLDER,
        run: "run-export",
        fields: { service: "letterboxd", mode: "test-film" },
      },
    ],
  );
  assert.equal(t.els.command.textContent, "python -I retrolog_export.py");
  assert.deepEqual(t.log.copied.at(-1), [
    "python -I retrolog_export.py",
    "Copied the command.",
  ]);
});

test("a handed-over round shows the fresh check, and no round command", async () => {
  const handed = envelope({
    ready: false,
    handed_over: { at: "2026-12-20" },
    gates: [],
    summary: { service: "letterboxd", files: [], rows: 0 },
  });
  const t = pane({ answers: { "check-handover": () => handed } });
  t.els.handover.round.value = "round-001";
  await t.view.handover.check();
  assert.equal(t.els.fresh.hidden, false);
  assert.ok(
    !t.log.posted.some((call) => call.request.fields?.mode === "round"),
  );
  // Another round picked: the fresh check hides again.
  t.els.handover.round.value = "round-003";
  t.els.handover.round.dispatchEvent(new t.win.Event("change"));
  assert.equal(t.els.fresh.hidden, true);
});

test("a cut round's list shows its text with no Show in Finder", async () => {
  const cut = envelope({
    ...ROUND.result,
    truncated: true,
    whole: "export/letterboxd/round-004/round.json",
  });
  const t = pane({ call: () => cut });
  await t.view.run("round");
  assert.equal(t.els.cut.box.hidden, false);
  assert.match(t.els.cut.text.textContent, /round-004\/round\.json/);
  assert.equal(t.els.cut.reveal.hidden, true);
  t.els.cut.reveal.click();
  await settle();
  assert.ok(!actionsOf(t.log.posted).includes("reveal"));
  // A dry run's cut list lies outside every round, so it keeps its Reveal.
  const dry = envelope({
    ...ROUND.result,
    round: undefined,
    truncated: true,
    whole: "export/letterboxd/dry-run.json",
  });
  const d = pane({ call: () => dry });
  await d.view.run("dry-run");
  assert.equal(d.els.cut.reveal.hidden, false);
  d.els.cut.reveal.click();
  await settle();
  assert.deepEqual(d.log.posted.at(-1), {
    action: "reveal",
    request: { path: `${FOLDER}/export/letterboxd/dry-run.json` },
  });
});

test("a new account export forgets the check at once, before its save", async () => {
  const t = pane({
    answers: {
      "check-handover": () => reply("check-handover-ready").reply,
      "choose-file": () => ({ path: "/d/new.zip" }),
      confirm: () => ({ confirmed: true }),
    },
  });
  t.els.handover.round.value = "round-001";
  await t.view.handover.check();
  assert.equal(t.els.handover.go.disabled, false);
  let release;
  t.state.hold = new Promise((resolve) => (release = resolve));
  t.els.chooseAccount.click();
  await settle();
  assert.equal(t.els.handover.go.disabled, true);
  await t.view.handover.handOver();
  assert.ok(!actionsOf(t.log.posted).includes("confirm"));
  release();
  await settle();
});

test("a refused, failed, or overtaken command line copies nothing", async () => {
  const refused = pane({
    answers: { "command-line": () => envelope({}, 2, "no account chosen\n") },
  });
  refused.els.copyDry.click();
  await settle();
  assert.deepEqual(refused.log.refused, [
    ["command-line", "no account chosen\n"],
  ]);
  assert.deepEqual(refused.log.copied, []);
  const failed = pane({ answers: { "command-line": () => null } });
  failed.els.copyDry.click();
  await settle();
  assert.deepEqual(failed.log.copied, []);
  let answer;
  const left = pane({
    answers: {
      "command-line": () => new Promise((resolve) => (answer = resolve)),
    },
  });
  left.els.copyDry.click();
  await settle();
  left.view.show("goodreads");
  answer(envelope({ text: "line" }));
  await settle();
  assert.deepEqual(left.log.copied, []);
});

test("probe's line names the round; restore's the backup chosen", async () => {
  const line = envelope({ argv: [], text: "python -I retrolog_probe.py" });
  const files = [{ path: "/d/before.zip" }, { path: null }];
  const t = pane({
    answers: {
      "command-line": () => line,
      "choose-file": () => files.shift(),
    },
  });
  t.els.handover.round.value = "round-003";
  t.els.probe.click();
  await settle();
  t.els.restore.click();
  await settle();
  t.els.restore.click();
  await settle();
  const requests = t.log.posted.map((call) => [call.action, call.request]);
  assert.deepEqual(requests, [
    [
      "command-line",
      { folder: FOLDER, run: "probe", fields: { round: "round-003" } },
    ],
    ["choose-file", { extensions: ["zip"], directories: true }],
    [
      "command-line",
      { folder: FOLDER, run: "restore", fields: { backup: "/d/before.zip" } },
    ],
    ["choose-file", { extensions: ["zip"], directories: true }],
  ]);
  assert.equal(t.els.toolsCommand.textContent, "python -I retrolog_probe.py");
});

test("the fresh check runs a dry run and shows its report", async () => {
  const dry = envelope({ outcome: "clean", files: [] }, 0, "films sent: 0\n");
  const t = pane({ call: () => dry });
  t.els.freshRun.click();
  await settle();
  assert.equal(t.log.posted[0].request.mode, "dry-run");
  assert.equal(t.els.freshReport.textContent, "films sent: 0\n");
  let release;
  const closed = pane({
    call: () => new Promise((resolve) => (release = resolve)),
  });
  closed.els.freshRun.click();
  await settle();
  closed.view.reset();
  release(dry);
  await settle();
  assert.equal(closed.els.freshReport.textContent, "");
});

test("reset forgets every result and the handover's", async () => {
  const t = pane();
  await t.view.run("round");
  t.els.command.textContent = "x";
  t.state.rounds = {};
  t.view.reset();
  assert.equal(t.els.outcome.textContent, "");
  assert.equal(t.els.command.textContent, "");
  assert.equal(t.els.handover.round.value, "");
});
