// Branch-coverage tests for export_tools, handover recovery, review links, and sync.
import assert from "node:assert/strict";
import test from "node:test";

import { findElements } from "../js/elements.js";
import {
  buildExportToolControls,
  mountExportTools,
} from "../js/export_tools.js";
import { buildReviewItem } from "../js/export_tools_ui.js";
import { mountHandoverView } from "../js/handover_view.js";
import { wireReviewLinks } from "../js/review_helpers.js";
import { mountReviewPageLine } from "../js/review_page_line.js";
import {
  buildPipelineFields,
  fillPipelineForm,
  readPipelineForm,
} from "../js/settings_pipeline.js";
import { pushWindowSync } from "../js/settings_window.js";
import {
  byId,
  defaultAnswers,
  envelope,
  loadPage,
  settle,
  startedSettings,
} from "./dom_helpers.mjs";

test("export_tools & export_tools_ui cover preview, filter, paging, probe, restore, and reset", async () => {
  const doc = loadPage().document;
  const bare = buildReviewItem(doc, {});
  assert.match(bare.textContent, /\[\]/);
  const host = doc.createElement("div");
  const ui = buildExportToolControls(doc, host);
  let folder = null;
  let round = "";
  let confirmOk = false;
  let choosePath = null;
  let reviewReply = envelope({}, 2, "bad review\n");
  let probeReply = envelope({}, 2, "probe refused\n");
  let restoreReply = envelope({}, 2, "restore refused\n");
  const asked = [];
  const tools = mountExportTools(doc, ui, {
    ask: async (action, req) => {
      asked.push({ action, req });
      if (action === "confirm") return { confirmed: confirmOk };
      if (action === "choose-file") return { path: choosePath };
      if (action === "read-export-review") return reviewReply;
      if (action === "run-probe") return probeReply;
      if (action === "run-restore") return restoreReply;
      return {};
    },
    folder: () => folder,
    service: () => "letterboxd",
    round: () => round,
    setRunning: () => undefined,
  });

  tools.showPreview(null, false);
  assert.equal(ui.reviewInfo.textContent, "No review entries.");
  tools.showPreview(
    [{ kind: "k", title: "t", rows: ["r"], detail: "d", error: true }],
    false,
  );
  assert.equal(ui.reviewInfo.textContent, "1 review entry.");
  tools.showPreview([{ kind: "k" }, { kind: "k2" }], true);
  assert.match(ui.reviewInfo.textContent, /Showing 2 prioritized entries/);

  await tools.inspectReview("held-ambiguous", 1);
  assert.equal(ui.reviewInfo.textContent, "Select a round first.");
  ui.probeRun.click();
  await settle();
  assert.equal(ui.probeStatus.textContent, "Select a Letterboxd round first.");
  ui.restoreRun.click();
  await settle();
  assert.equal(ui.restorePaths.textContent, "Choose a backup export first.");

  folder = "/p";
  round = "round-001";
  reviewReply = null;
  await tools.inspectReview(undefined, 1);
  reviewReply = envelope({}, 2, "missing review\n");
  ui.reviewInspect.click();
  await settle();
  assert.equal(ui.reviewInfo.textContent, "missing review");

  reviewReply = envelope({
    entries: [
      { kind: "held-ambiguous", title: "F", rows: [], detail: "", error: true },
    ],
    page: 2,
    total_pages: 3,
    total: 120,
    truncated: true,
  });
  ui.reviewFilter.value = "held-ambiguous";
  ui.reviewFilter.dispatchEvent(new doc.defaultView.Event("change"));
  await settle();
  assert.match(ui.reviewInfo.textContent, /cut to fit/);
  ui.reviewPrev.click();
  ui.reviewNext.click();
  await settle();

  ui.probeRefresh.checked = true;
  ui.probeRefresh.dispatchEvent(new doc.defaultView.Event("change"));
  ui.probeCacheOnly.checked = true;
  ui.probeCacheOnly.dispatchEvent(new doc.defaultView.Event("change"));
  assert.equal(ui.probeRefresh.checked, false);
  ui.probeControl.value = "42";
  assert.deepEqual(tools.probeFields(), {
    cache_only: true,
    control_id: "42",
  });
  ui.probeRefresh.checked = true;
  ui.probeRefresh.dispatchEvent(new doc.defaultView.Event("change"));
  assert.equal(ui.probeCacheOnly.checked, false);
  assert.deepEqual(tools.probeFields(), { refresh: true, control_id: "42" });

  confirmOk = false;
  ui.probeRun.click();
  await settle();
  assert.equal(ui.probeStatus.textContent, "Probe canceled.");
  confirmOk = true;
  probeReply = null;
  ui.probeRun.click();
  await settle();
  probeReply = envelope({}, 2, "probe refused\n");
  ui.probeRun.click();
  await settle();
  assert.equal(ui.probeStatus.textContent, "probe refused");
  probeReply = envelope({ report_path: null }, 1);
  ui.probeRun.click();
  await settle();
  assert.match(ui.probeStatus.textContent, /missing or unknown/);
  ui.probeReveal.click();
  probeReply = envelope(
    { report_path: "export/letterboxd/probe-round-001.md", report_md: "ok" },
    0,
  );
  ui.probeCacheOnly.checked = true;
  ui.probeRun.click();
  await settle();
  ui.probeReveal.click();
  await settle();
  assert.ok(asked.some((a) => a.action === "reveal"));

  choosePath = null;
  ui.restoreBackupChoose.click();
  await settle();
  choosePath = "/d/backup.zip";
  ui.restoreBackupChoose.click();
  await settle();
  choosePath = "/d/current.zip";
  ui.restoreCurrentChoose.click();
  await settle();
  assert.equal(tools.restoreCurrent(), "/d/current.zip");
  restoreReply = null;
  ui.restoreRun.click();
  await settle();
  restoreReply = envelope({}, 2, "bad backup\n");
  ui.restoreRun.click();
  await settle();
  assert.equal(ui.restorePaths.textContent, "bad backup");
  restoreReply = envelope(
    { out_dir: "export/letterboxd/restore", restore_md: "" },
    1,
    "warn\n",
  );
  ui.restoreRun.click();
  await settle();
  assert.equal(ui.restoreReveal.hidden, true);
  ui.restoreReveal.click();
  restoreReply = envelope({ out_dir: null, restore_md: "done" }, 0);
  ui.restoreRun.click();
  await settle();
  assert.equal(ui.restoreReveal.hidden, true);
  restoreReply = envelope(
    { out_dir: "export/letterboxd/restore", restore_md: "done" },
    0,
  );
  ui.restoreRun.click();
  await settle();
  ui.restoreReveal.click();
  await settle();

  tools.setService("goodreads");
  assert.equal(ui.probeBox.hidden, true);
  tools.reset();
  assert.equal(tools.restoreCurrent(), null);
});

test("handover_view covers moveLogAside, revealLog, and RangeError confirm error", async () => {
  const win = loadPage();
  const els = findElements(win.document).export.handover;
  let folder = null;
  let confirmOk = false;
  let recoverReply = envelope({}, 0, "moved\n");
  const asked = [];
  mountHandoverView(win.document, els, {
    ask: async (action, req) => {
      asked.push({ action, req });
      if (action === "confirm") return { confirmed: confirmOk };
      if (action === "recover-project") return recoverReply;
      return {};
    },
    folder: () => folder,
    project: () => ({ schema: 1, rounds: { letterboxd: ["round-001"] } }),
    saveProject: async () => undefined,
    generation: () => 1,
    rounds: () => ({ letterboxd: ["round-001"] }),
    service: () => "letterboxd",
    changed: () => undefined,
    now: () => 0,
  });
  els.revealLog.click();
  els.moveAside.click();
  await settle();
  folder = "/p";
  els.revealLog.click();
  await settle();
  assert.deepEqual(asked.at(-1), {
    action: "reveal",
    req: { path: "/p/handovers.json" },
  });
  confirmOk = false;
  els.moveAside.click();
  await settle();
  confirmOk = true;
  recoverReply = null;
  els.moveAside.click();
  await settle();
  recoverReply = envelope({}, 2, "fail move\n");
  els.moveAside.click();
  await settle();
  assert.equal(els.result.textContent, "fail move");
  recoverReply = envelope({}, 0, "moved\n");
  els.moveAside.click();
  await settle();
  assert.equal(els.recovery.hidden, true);

  const hvBad = mountHandoverView(win.document, els, {
    ask: async () =>
      envelope({
        ready: true,
        handed_over: null,
        gates: [{ id: "G1", state: "pass" }],
        summary: {
          service: "unknown",
          files: [{ name: "x.csv", rows: 1 }],
          rows: 1,
        },
      }),
    folder: () => "/p",
    project: () => ({ schema: 1, rounds: { letterboxd: ["round-001"] } }),
    saveProject: async () => undefined,
    generation: () => 1,
    rounds: () => ({ letterboxd: ["round-001"] }),
    service: () => "letterboxd",
    changed: () => undefined,
    now: () => 0,
  });
  hvBad.show();
  await hvBad.check();
  await hvBad.handOver();
  assert.match(els.result.textContent, /Not handed over:/);
});

test("review_helpers, review_page_line, settings_pipeline, and settings_window edge paths", async () => {
  const win = loadPage();
  const els = findElements(win.document).review;
  const asked = [];
  let folder = null;
  let medium = "film";
  wireReviewLinks(els, () => medium, {
    folder: () => folder,
    ask: async (action, req) => asked.push({ action, req }),
    showRun: () => undefined,
  });
  els.openMd.click();
  folder = "/p/";
  els.openMd.click();
  medium = "book";
  els.openMd.click();
  els.editOverrides.click();
  await settle();
  assert.deepEqual(asked[0], {
    action: "open-file",
    req: { path: "/p/resolved-films/review.md" },
  });
  assert.deepEqual(asked[1], {
    action: "open-file",
    req: { path: "/p/resolved-books/review.md" },
  });
  assert.deepEqual(asked[2], {
    action: "open-settings",
    req: { target: "overrides" },
  });

  const openOverridesCalls = [];
  wireReviewLinks(els, () => medium, {
    folder: () => folder,
    ask: async (action, req) => asked.push({ action, req }),
    showRun: () => undefined,
    openOverrides: () => openOverridesCalls.push(true),
  });
  els.editOverrides.click();
  assert.equal(openOverridesCalls.length, 1);

  const pl = mountReviewPageLine(els.page, els.pageLine, {
    folder: () => null,
    ask: async () => null,
    copy: async () => undefined,
    say: () => undefined,
  });
  els.pageLine.generate.click();
  els.pageLine.open.click();
  assert.equal(typeof pl.clear, "function");

  const pipeHost = win.document.createElement("div");
  const pipeUi = buildPipelineFields(win.document, pipeHost);
  fillPipelineForm(pipeUi, {});
  const cleared = readPipelineForm(pipeUi, {
    survey: { group_depth: 1, no_convert: true },
    resolve: { directors: "all", research: true, contact: "a@b.c" },
    export: { letterboxd: { rows_per_file: 10 }, goodreads: { max_bytes: 50 } },
  });
  assert.deepEqual(cleared.survey, {});
  assert.deepEqual(cleared.resolve, {});
  assert.deepEqual(cleared.export, {});
  pipeUi.resolveResearch.value = "true";
  assert.equal(readPipelineForm(pipeUi, {}).resolve.research, true);

  const errors = [];
  await pushWindowSync(
    async () => {
      throw { detail: "disk full" };
    },
    { folder: null, project: null, inputs: {}, token: null },
    (text) => errors.push(text),
  );
  await pushWindowSync(
    async () => {
      throw {};
    },
    { folder: null, project: null, inputs: {}, token: null },
    (text) => errors.push(text),
  );
  assert.match(errors[0], /disk full/);
  assert.match(errors[1], /unknown error/);

  const sw = startedSettings(
    defaultAnswers({
      "sync-window": () => ({ error: { kind: "io", detail: "boom" } }),
      "save-project": (req) => envelope({ project: req.project }),
    }),
  );
  sw.win.pageApp.receive({
    event: "window-sync",
    state: {
      folder: "/p",
      project: { schema: 1, lists: "l", excludes: [] },
      inputs: {},
    },
  });
  await settle();
  byId(sw.win, "project-excludes").value = "*x*";
  byId(sw.win, "excludes-save").click();
  await settle();
  assert.match(byId(sw.win, "problem-text").textContent, /boom/);
});

test("export_tools guards mid-flight view switches and disables probe/restore while in flight", async () => {
  const { deferred } = await import("./dom_helpers.mjs");
  const doc = loadPage().document;
  const ui = buildExportToolControls(doc, doc.createElement("div"));
  let gen = 1;
  const waits = {
    review: deferred(),
    confirm: deferred(),
    probe: deferred(),
    choose: deferred(),
    restore: deferred(),
  };
  let nextProbe = waits.probe.promise;
  let running = 0;
  const makeTools = () =>
    mountExportTools(doc, ui, {
      ask: (a) => {
        if (a === "read-export-review") return waits.review.promise;
        if (a === "confirm") return waits.confirm.promise;
        if (a === "run-probe") return nextProbe;
        if (a === "choose-file") return waits.choose.promise;
        if (a === "run-restore") return waits.restore.promise;
        return Promise.resolve({});
      },
      folder: () => "/p",
      service: () => "letterboxd",
      round: () => "round-001",
      viewCheck: () => {
        const mine = gen;
        return () => mine === gen;
      },
      setRunning: (r) => {
        running += r ? 1 : -1;
      },
    });
  const tools = makeTools();
  const inspectCall = tools.inspectReview(undefined, 1);
  gen += 1;
  waits.review.resolve(
    envelope({
      entries: [{ kind: "held-ambiguous", title: "Stale" }],
      page: 1,
      total_pages: 1,
      total: 1,
      truncated: false,
    }),
  );
  await inspectCall;
  assert.equal(ui.reviewList.children.length, 0);

  ui.probeCacheOnly.checked = false;
  ui.probeRun.click();
  await settle();
  assert.equal(ui.probeRun.disabled, true);
  // Programmatic click event while disabled exercises the in-flight guard.
  ui.probeRun.dispatchEvent(new doc.defaultView.Event("click"));
  tools.reset();
  assert.equal(ui.probeRun.disabled, false);
  waits.confirm.resolve({ confirmed: true });
  await settle();
  assert.equal(ui.probeStatus.textContent, "");

  ui.probeCacheOnly.checked = true;
  ui.probeRun.click();
  assert.equal(ui.probeRun.disabled, true);
  tools.setService("goodreads");
  assert.equal(ui.probeRun.disabled, false);
  waits.probe.resolve(
    envelope({ report_path: "export/letterboxd/p.md", report_md: "stale" }, 0),
  );
  await settle();
  assert.equal(ui.probeReport.textContent, "");

  const probe2 = deferred();
  nextProbe = probe2.promise;
  tools.setService("letterboxd");
  ui.probeRun.click();
  assert.equal(ui.probeRun.disabled, true);
  // Same-service re-render keeps the in-flight probe intact.
  tools.setService("letterboxd");
  assert.equal(ui.probeRun.disabled, true);
  probe2.resolve(
    envelope({ report_path: "export/letterboxd/p2.md", report_md: "ok" }, 0),
  );
  await settle();
  assert.equal(ui.probeRun.disabled, false);
  assert.equal(ui.probeReport.textContent, "ok");

  ui.restoreBackupChoose.click();
  gen += 1;
  waits.choose.resolve({ path: "/stale/backup.zip" });
  await settle();
  assert.match(ui.restorePaths.textContent, /Backup: not chosen/);

  waits.choose = deferred();
  ui.restoreBackupChoose.click();
  waits.choose.resolve({ path: "/d/b.zip" });
  await settle();
  ui.restoreRun.click();
  assert.equal(ui.restoreRun.disabled, true);
  ui.restoreRun.dispatchEvent(new doc.defaultView.Event("click"));
  tools.reset();
  assert.equal(ui.restoreRun.disabled, false);
  waits.restore.resolve(
    envelope({ out_dir: "export/letterboxd/restore", restore_md: "stale" }, 0),
  );
  await settle();
  assert.equal(ui.restoreReport.textContent, "");
  assert.equal(running, 0);
});
