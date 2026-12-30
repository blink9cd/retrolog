// Round 2 Pro Review regression tests for app/web JS modules.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";

import { runDoctorAction } from "../js/app_recovery.js";
import { mountConfigEditor } from "../js/config_editor.js";
import { findElements } from "../js/elements.js";
import { mountExportPane } from "../js/export_pane.js";
import {
  buildExportToolControls,
  mountExportTools,
} from "../js/export_tools.js";
import { mountRunView } from "../js/run_view.js";
import { mountSettingsPane } from "../js/settings_pane.js";
import {
  FOLDER,
  deferred,
  envelope,
  loadPage,
  settle,
} from "./dom_helpers.mjs";

test("mock_panes review-load returns start and end pagination keys", async () => {
  const source = fs.readFileSync(
    new URL("../dev/mock_panes.js", import.meta.url),
    "utf8",
  );
  const sandbox = { window: {} };
  vm.runInNewContext(source, sandbox);
  const parts = sandbox.window.mockBackendParts({
    envelope: (action, result, exit = 0, report = "") => ({
      action,
      result,
      exit,
      report,
    }),
    state: {},
  });
  const reply = await parts["review-load"]({
    folder: FOLDER,
    medium: "film",
  });
  assert.equal(reply.exit, 0);
  const { pagination } = reply.result;
  assert.equal("start" in pagination, true);
  assert.equal("end" in pagination, true);
  assert.equal("first_index" in pagination, false);
  assert.equal("last_index" in pagination, false);
  assert.equal(pagination.start, 1);
  assert.equal(pagination.end, pagination.total_entries);
});

test("export_pane.show(sameService) cancels busy probe and export_tools gates cancel on busy", async () => {
  const win = loadPage();
  const els = findElements(win.document).export;
  const cancels = [];
  const confirmWait = deferred();
  const probeWait = deferred();
  const pane = mountExportPane(win.document, els, {
    call: async () => envelope({}),
    ask: async (action) => {
      if (action === "cancel") {
        cancels.push(true);
        return {};
      }
      if (action === "confirm") {
        return confirmWait.promise;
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
  // Start live probe (opens confirm dialog, NOT yet busy): stop() must NOT send cancel.
  win.document.getElementById("probe-cache-only").checked = false;
  win.document.getElementById("probe-run").click();
  await settle();
  await pane.stop();
  assert.equal(cancels.length, 0);

  // Confirm probe so backend run-probe starts (now busy).
  confirmWait.resolve({ confirmed: true });
  await settle();
  // Re-showing the same service must still cancel the in-flight probe.
  pane.show("letterboxd");
  assert.equal(cancels.length, 1);
  probeWait.resolve(envelope({}, 0));
  await settle();

  // Direct export_tools.setService() sends cancel only when busy, not during confirm.
  const win2 = loadPage();
  const cancels2 = [];
  const probeWait2 = deferred();
  const confirmWait2 = deferred();
  let svc = "letterboxd";
  const ui2 = buildExportToolControls(
    win2.document,
    win2.document.createElement("div"),
  );
  const tools = mountExportTools(win2.document, ui2, {
    ask: async (action) => {
      if (action === "cancel") {
        cancels2.push(true);
        return {};
      }
      if (action === "confirm") {
        return confirmWait2.promise;
      }
      if (action === "run-probe") {
        return probeWait2.promise;
      }
      return {};
    },
    folder: () => FOLDER,
    service: () => svc,
    round: () => "round-001",
    setRunning: () => undefined,
  });
  ui2.probeCacheOnly.checked = false;
  ui2.probeRun.click();
  await settle();
  tools.setService("goodreads");
  assert.equal(cancels2.length, 0);
  confirmWait2.resolve({ confirmed: false });
  await settle();

  svc = "letterboxd";
  tools.setService("letterboxd");
  ui2.probeCacheOnly.checked = true;
  ui2.probeRun.click();
  await settle();
  tools.setService("goodreads");
  assert.equal(cancels2.length, 1);
  probeWait2.resolve(envelope({}, 0));
  await settle();
});

test("run_view skips render if reset happens during afterRun", async () => {
  const win = loadPage();
  const els = findElements(win.document).run;
  const afterWait = deferred();
  let staleChecks = 0;
  const rv = mountRunView(win.document, els, {
    call: async () => envelope({ outcome: "clean" }, 0, "ok\n"),
    ask: async () => null,
    folder: () => FOLDER,
    excludes: () => [],
    exclude: async () => undefined,
    openSettings: () => undefined,
    record: () => undefined,
    isStale: () => {
      staleChecks += 1;
      return false;
    },
    blockReason: () => "",
    setRunning: () => undefined,
    afterRun: () => afterWait.promise,
    problem: () => undefined,
    refuse: () => undefined,
    copy: async () => undefined,
    checkToken: async () => ({ status: "Configured", buttonLabel: "Change…" }),
    configureToken: async () => ({
      status: "Configured",
      buttonLabel: "Change…",
    }),
    now: () => 0,
    timers: { setInterval: () => 1, clearInterval: () => undefined },
  });
  rv.show("survey");
  const running = rv.run();
  await settle();
  rv.reset();
  const checksAfterReset = staleChecks;
  afterWait.resolve(undefined);
  await running;
  assert.equal(staleChecks, checksAfterReset);
});

test("app_recovery aborts recover-project when folder changes during confirm", async () => {
  const confirmWait = deferred();
  const calls = [];
  let activeFolder = FOLDER;
  const pending = runDoctorAction(
    { id: "clear-stale-ticks" },
    {
      folder: () => activeFolder,
      ask: async (action, req) => {
        calls.push({ action, req });
        if (action === "confirm") {
          return confirmWait.promise;
        }
        return envelope({}, 0, "ok\n");
      },
      openSettings: () => undefined,
      configureToken: async () => undefined,
      showExport: () => undefined,
      rerunDoctor: async () => undefined,
      refuse: () => undefined,
      say: () => undefined,
    },
  );
  await settle();
  activeFolder = "/other/project";
  confirmWait.resolve({ confirmed: true });
  await pending;
  assert.equal(calls.length, 1);
  assert.equal(calls[0].action, "confirm");
});

test("settings_pane.focusTarget('overrides') keeps focus on editor heading and config_editor focuses heading on error", async () => {
  const win = loadPage();
  const doc = win.document;
  const els = findElements(doc).settings;
  const pane = mountSettingsPane(doc, els, {
    ask: async (action) => {
      if (action === "read-config") {
        return envelope({
          exists: true,
          config: { schema: 1, entries: [] },
          has_comments: false,
        });
      }
      return envelope({});
    },
    folder: () => FOLDER,
    project: () => ({ schema: 1, lists: "", excludes: [] }),
    inputs: () => ({}),
    saveProject: async () => undefined,
    checkToken: async () => ({ status: "Missing", buttonLabel: "Set…" }),
    configureToken: async () => ({ status: "Missing", buttonLabel: "Set…" }),
    onToken: () => undefined,
    onConfigSaved: () => undefined,
  });
  await pane.focusTarget("overrides");
  assert.equal(doc.activeElement, doc.getElementById("config-editor-heading"));

  const win2 = loadPage();
  const doc2 = win2.document;
  const ed = mountConfigEditor(doc2, doc2.getElementById("config-editor"), {
    ask: async () => envelope({}, 2, "unreadable file\n"),
    folder: () => FOLDER,
    onSaved: () => undefined,
  });
  await ed.open("export");
  assert.equal(
    doc2.activeElement,
    doc2.getElementById("config-editor-heading"),
  );
});
