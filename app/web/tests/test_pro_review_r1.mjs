// Round 1 Pro Review regression tests for app/web JS modules.
import assert from "node:assert/strict";
import test from "node:test";

import { mountConfigEditor } from "../js/config_editor.js";
import { detectUnknownKeys, removeUnknownKey } from "../js/config_schema.js";
import { findElements } from "../js/elements.js";
import { mountExportPane } from "../js/export_pane.js";
import { mountReviewPageLine } from "../js/review_page_line.js";
import { mountReviewPane } from "../js/review_pane.js";
import { mountRunView } from "../js/run_view.js";
import {
  FOLDER,
  deferred,
  envelope,
  loadPage,
  settle,
} from "./dom_helpers.mjs";

test("export_pane stop, service switch, and stop button cancel active probe and restore", async () => {
  const win = loadPage();
  const els = findElements(win.document).export;
  const cancels = [];
  const probeWait = deferred();
  const restoreWait = deferred();
  const pane = mountExportPane(win.document, els, {
    call: async () => envelope({}),
    ask: async (action) => {
      if (action === "cancel") {
        cancels.push(true);
        return {};
      }
      if (action === "check-handover") {
        return envelope({
          ready: false,
          handed_over: null,
          gates: [],
          summary: { service: "letterboxd", files: [], rows: 0 },
        });
      }
      if (action === "run-probe") {
        return probeWait.promise;
      }
      if (action === "choose-file") {
        return { path: "/d/backup.zip" };
      }
      if (action === "run-restore") {
        return restoreWait.promise;
      }
      return {};
    },
    folder: () => FOLDER,
    project: () => ({ schema: 1, export: {} }),
    saveProject: async () => undefined,
    generation: () => 1,
    rounds: () => ({ letterboxd: ["round-001"], goodreads: [] }),
    record: () => undefined,
    isStale: () => false,
    setRunning: () => undefined,
    afterRun: async () => undefined,
    problem: () => undefined,
    refuse: () => undefined,
    copy: async () => undefined,
    now: () => 0,
  });

  pane.show("letterboxd");
  await settle();
  assert.equal(els.stop.disabled, true);

  // Start cache-only probe: Stop becomes enabled and pane.stop() sends cancel.
  win.document.getElementById("probe-cache-only").checked = true;
  win.document.getElementById("probe-run").click();
  await settle();
  assert.equal(els.stop.disabled, false);
  await pane.stop();
  assert.equal(cancels.length, 1);

  // Switching service while probe is active also sends cancel and resets safely.
  pane.show("goodreads");
  assert.equal(cancels.length, 2);
  assert.equal(els.stop.disabled, true);
  probeWait.resolve(
    envelope({ report_path: "export/letterboxd/p.md", report_md: "late" }, 0),
  );
  await settle();
  assert.equal(win.document.getElementById("probe-report").textContent, "");

  // Start restore: Stop becomes enabled, pane.stop() cancels, late reply ignored on reset.
  pane.show("letterboxd");
  await settle();
  win.document.getElementById("restore-backup-choose").click();
  await settle();
  win.document.getElementById("restore-run").click();
  await settle();
  assert.equal(els.stop.disabled, false);
  await pane.stop();
  assert.equal(cancels.length, 3);
  pane.reset();
  restoreWait.resolve(envelope({ out_dir: "out", restore_md: "late" }, 0));
  await settle();
  assert.equal(win.document.getElementById("restore-report").textContent, "");
});

test("review_page_line guards double-clicks and stale view switches during run-review-page", async () => {
  const win = loadPage();
  const els = findElements(win.document).review;
  const calls = [];
  const said = [];
  let gen = 1;
  const wait = deferred();
  const line = mountReviewPageLine(els.page, els.pageLine, {
    folder: () => FOLDER,
    ask: (action, req) => {
      calls.push({ action, req });
      return wait.promise;
    },
    copy: async () => undefined,
    say: (text) => said.push(text),
    viewCheck: () => {
      const mine = gen;
      return () => mine === gen;
    },
  });
  await line.show(
    { page: "resolved-films/review.html", page_exists: false },
    "film",
    () => true,
  );
  els.pageLine.generate.click();
  // Second click while in flight is ignored.
  els.pageLine.generate.dispatchEvent(new win.Event("click"));
  assert.equal(calls.length, 1);
  assert.equal(els.pageLine.generate.disabled, true);
  // Switching view before reply arrives discards the late reply and re-enables button.
  gen += 1;
  wait.resolve(envelope({ page_exists: true }, 0));
  await settle();
  // Without viewCheck, generate still works and updates controls.
  const win2 = loadPage();
  const els2 = findElements(win2.document).review;
  const lineNoCheck = mountReviewPageLine(els2.page, els2.pageLine, {
    folder: () => FOLDER,
    ask: async () => envelope({ page_exists: true }, 0),
    copy: async () => undefined,
    say: (text) => said.push(text),
  });
  await lineNoCheck.show(
    { page: "resolved-films/review.html", page_exists: false },
    "film",
    () => true,
  );
  els2.pageLine.generate.click();
  await settle();
  assert.deepEqual(said, ["Generated resolved-films/review.html."]);
});

test("config_schema detects and removes quoted dotted TOML keys", () => {
  const cfg = {
    schema: 1,
    "top.dotted": true,
    ratings: { letters: {}, "bad.key": 42 },
  };
  const found = detectUnknownKeys("rules", cfg);
  assert.deepEqual(found, [
    { label: '"top.dotted"', path: ["top.dotted"] },
    { label: 'ratings."bad.key"', path: ["ratings", "bad.key"] },
  ]);
  const after1 = removeUnknownKey(cfg, ["ratings", "bad.key"]);
  assert.deepEqual(after1.ratings, { letters: {} });
  assert.equal(after1["top.dotted"], true);
  const after2 = removeUnknownKey(after1, ["top.dotted"]);
  assert.deepEqual(after2, { schema: 1, ratings: { letters: {} } });
});

test("review_pane.apply calls afterApply when switching mediums within the same project", async () => {
  const win = loadPage();
  const els = findElements(win.document).review;
  const applyWait = deferred();
  const afterApplies = [];
  const rev = mountReviewPane(els, {
    ask: async (action) => {
      if (action === "review-load") {
        return envelope({
          review: { schema: 1, medium: "film", entries: [] },
          sha: "a".repeat(64),
          answers: null,
        });
      }
      if (action === "review-apply") {
        return applyWait.promise;
      }
      return envelope({});
    },
    folder: () => FOLDER,
    review: () => ({
      mount: (host) => {
        const btn = win.document.createElement("button");
        btn.id = "forget-picks";
        host.replaceChildren(btn);
        return { picks: () => ({ picks: [] }) };
      },
    }),
    delay: { set: () => 1, clear: () => undefined },
    afterApply: (result) => afterApplies.push(result),
    showRun: () => undefined,
    copy: async () => undefined,
  });
  await rev.show("film");
  const applying = rev.apply();
  await settle();
  // Switch to books in the same project while apply is in flight.
  await rev.show("book");
  applyWait.resolve(
    envelope({ written: 1, kept: 0, inputs: { "overrides.toml": "abc" } }, 0),
  );
  await applying;
  assert.equal(afterApplies.length, 1);
  assert.deepEqual(afterApplies[0].inputs, { "overrides.toml": "abc" });
  // Status was NOT overwritten on the book view.
  assert.equal(els.status.textContent, "");
});

test("run_view token-sheet handler guards against reset and stage switches", async () => {
  const win = loadPage();
  const els = findElements(win.document).run;
  const tokenWait = deferred();
  const rv = mountRunView(win.document, els, {
    call: async () =>
      envelope(
        { outcome: "refused" },
        2,
        "resolve's film run needs the TMDb token file /x\n",
      ),
    ask: async () => null,
    folder: () => FOLDER,
    excludes: () => [],
    exclude: async () => undefined,
    openSettings: () => undefined,
    record: () => undefined,
    isStale: () => false,
    blockReason: () => "",
    setRunning: () => undefined,
    afterRun: async () => undefined,
    problem: () => undefined,
    refuse: () => undefined,
    copy: async () => undefined,
    checkToken: async () => ({ status: "Missing", buttonLabel: "Set…" }),
    configureToken: () => tokenWait.promise,
    now: () => 0,
    timers: { setInterval: () => 1, clearInterval: () => undefined },
  });
  rv.show("resolve-film");
  await rv.run();
  assert.equal(els.token.status.textContent, "Missing");

  // Click configure token, then reset project before reply arrives.
  els.token.configure.click();
  rv.reset();
  tokenWait.resolve({ status: "Configured", buttonLabel: "Change…" });
  await settle();
  assert.equal(els.token.box.hidden, true);
});

test("config_editor updates heading on read-config non-zero exit", async () => {
  const doc = loadPage().document;
  const ed = mountConfigEditor(doc, doc.getElementById("config-editor"), {
    ask: async () => envelope({}, 2, "unreadable file\n"),
    folder: () => FOLDER,
    onSaved: () => undefined,
  });
  await ed.open("export");
  assert.equal(
    doc.getElementById("config-editor-heading").textContent,
    "Edit export.toml",
  );
  assert.equal(
    doc.getElementById("config-editor-error").textContent,
    "unreadable file",
  );
});
