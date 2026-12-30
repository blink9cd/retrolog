// Round 3 Pro Review regression tests for handover_view and app_recovery.
import assert from "node:assert/strict";
import test from "node:test";

import { mountProjectRecovery, runDoctorAction } from "../js/app_recovery.js";
import { findElements } from "../js/elements.js";
import {
  buildExportToolControls,
  mountExportTools,
} from "../js/export_tools.js";
import { mountHandoverView } from "../js/handover_view.js";
import { mountSettingsPane } from "../js/settings_pane.js";
import {
  FOLDER,
  deferred,
  envelope,
  loadPage,
  settle,
} from "./dom_helpers.mjs";

/**
 * Mount a handover view configured for moveLogAside stale-guard tests.
 * @param {(action: string, req: object) => Promise<any>} ask
 * @param {{folder: () => string | null, generation: () => number}} state
 */
function makeHandover(ask, state) {
  const win = loadPage();
  const doc = win.document;
  const els = findElements(doc).export.handover;
  const view = mountHandoverView(doc, els, {
    ask,
    folder: state.folder,
    project: () => ({ schema: 1, export: {} }),
    saveProject: async () => undefined,
    generation: state.generation,
    rounds: () => ({ letterboxd: ["round-001"] }),
    service: () => "letterboxd",
    changed: () => undefined,
    now: () => 0,
  });
  view.setRound("round-001");
  return { doc, els, view };
}

test("handover_view.moveLogAside aborts if view changes during confirm", async () => {
  const confirmWait = deferred();
  const calls = [];
  let gen = 1;
  const { els } = makeHandover(
    async (action, req) => {
      calls.push({ action, req });
      if (action === "confirm") {
        return confirmWait.promise;
      }
      return envelope({}, 0, "moved\n");
    },
    { folder: () => FOLDER, generation: () => gen },
  );
  els.moveAside.click();
  await settle();
  gen = 2;
  confirmWait.resolve({ confirmed: true });
  await settle();
  assert.deepEqual(
    calls.map((c) => c.action),
    ["confirm"],
  );
});

test("handover_view.moveLogAside aborts if folder changes during confirm", async () => {
  const confirmWait = deferred();
  const calls = [];
  let activeFolder = FOLDER;
  const { els } = makeHandover(
    async (action, req) => {
      calls.push({ action, req });
      if (action === "confirm") {
        return confirmWait.promise;
      }
      return envelope({}, 0, "moved\n");
    },
    { folder: () => activeFolder, generation: () => 1 },
  );
  els.moveAside.click();
  await settle();
  activeFolder = "/other/project";
  confirmWait.resolve({ confirmed: true });
  await settle();
  assert.deepEqual(
    calls.map((c) => c.action),
    ["confirm"],
  );
});

test("handover_view.moveLogAside skips UI update if view changes during recover-project", async () => {
  const recoverWait = deferred();
  const calls = [];
  let gen = 1;
  const { els } = makeHandover(
    async (action, req) => {
      calls.push({ action, req });
      if (action === "confirm") {
        return { confirmed: true };
      }
      if (action === "recover-project") {
        return recoverWait.promise;
      }
      return envelope({}, 0, "ok\n");
    },
    { folder: () => FOLDER, generation: () => gen },
  );
  els.result.textContent = "initial";
  els.moveAside.click();
  await settle();
  gen = 2;
  recoverWait.resolve(envelope({}, 0, "moved\n"));
  await settle();
  assert.deepEqual(
    calls.map((c) => c.action),
    ["confirm", "recover-project"],
  );
  assert.equal(els.result.textContent, "initial");
});

test("handover_view.moveLogAside skips UI update if folder changes during recover-project", async () => {
  const recoverWait = deferred();
  const calls = [];
  let activeFolder = FOLDER;
  const { els } = makeHandover(
    async (action, req) => {
      calls.push({ action, req });
      if (action === "confirm") {
        return { confirmed: true };
      }
      if (action === "recover-project") {
        return recoverWait.promise;
      }
      return envelope({}, 0, "ok\n");
    },
    { folder: () => activeFolder, generation: () => 1 },
  );
  els.result.textContent = "initial";
  els.moveAside.click();
  await settle();
  activeFolder = "/other/project";
  recoverWait.resolve(envelope({}, 0, "moved\n"));
  await settle();
  assert.deepEqual(
    calls.map((c) => c.action),
    ["confirm", "recover-project"],
  );
  assert.equal(els.result.textContent, "initial");
});

test("export_tools keeps cancel active across overlapping runProbe and runRestore", async () => {
  const win = loadPage();
  const ui = buildExportToolControls(
    win.document,
    win.document.createElement("div"),
  );
  let probeWait = deferred();
  let restoreWait = deferred();
  const cancels = [];
  const runningStates = [];
  let svc = "letterboxd";
  const tools = mountExportTools(win.document, ui, {
    ask: async (action) => {
      if (action === "choose-file") {
        return { path: "/tmp/backup.zip" };
      }
      if (action === "run-probe") {
        return probeWait.promise;
      }
      if (action === "run-restore") {
        return restoreWait.promise;
      }
      if (action === "cancel") {
        cancels.push(true);
        return {};
      }
      return {};
    },
    folder: () => FOLDER,
    service: () => svc,
    round: () => "round-001",
    setRunning: (running) => {
      runningStates.push(running);
    },
  });

  // Choose backup so runRestore can launch.
  ui.restoreBackupChoose.click();
  await settle();

  // Case 1: Start probe (cache-only) and restore; probe settles first.
  ui.probeCacheOnly.checked = true;
  ui.probeRun.click();
  ui.restoreRun.click();
  await settle();
  probeWait.resolve(envelope({ report_md: "ok" }, 0));
  await settle();
  // Restore is still active: setRunning(false) must not have fired yet.
  assert.equal(runningStates.at(-1), true);
  await tools.stop();
  assert.equal(cancels.length, 1);
  // Switching service while restore is still active also sends cancel.
  tools.setService("goodreads");
  assert.equal(cancels.length, 2);
  assert.equal(runningStates.at(-1), false);
  restoreWait.resolve(envelope({ restore_md: "ok" }, 0));
  await settle();

  // Case 2: Start probe and restore; restore settles first.
  svc = "letterboxd";
  tools.setService("letterboxd");
  probeWait = deferred();
  restoreWait = deferred();
  ui.probeCacheOnly.checked = true;
  ui.probeRun.click();
  ui.restoreRun.click();
  await settle();
  restoreWait.resolve(envelope({ restore_md: "ok" }, 0));
  await settle();
  assert.equal(runningStates.at(-1), true);
  await tools.stop();
  assert.equal(cancels.length, 3);
  probeWait.resolve(envelope({ report_md: "ok" }, 0));
  await settle();
  assert.equal(runningStates.at(-1), false);
});

test("app_recovery clearBtn aborts if offer is cleared during confirm", async () => {
  const win = loadPage();
  const doc = win.document;
  const box = doc.getElementById("problem-actions");
  const confirmWait = deferred();
  const calls = [];
  const recovery = mountProjectRecovery(doc, box, {
    ask: async (action, req) => {
      calls.push({ action, req });
      if (action === "confirm") {
        return confirmWait.promise;
      }
      return envelope({}, 0, "ok\n");
    },
    openProject: async () => undefined,
    say: () => undefined,
    refuse: () => undefined,
  });
  recovery.offerForOpenFailure(FOLDER, "project.json is too large");
  doc.getElementById("recovery-clear-ticks").click();
  await settle();
  recovery.clear();
  confirmWait.resolve({ confirmed: true });
  await settle();
  assert.deepEqual(
    calls.map((c) => c.action),
    ["confirm"],
  );
});

test("app_recovery clearBtn aborts if superseded during recover-project", async () => {
  const win = loadPage();
  const doc = win.document;
  const box = doc.getElementById("problem-actions");
  const recoverWait = deferred();
  const opened = [];
  const said = [];
  const recovery = mountProjectRecovery(doc, box, {
    ask: async (action) => {
      if (action === "confirm") {
        return { confirmed: true };
      }
      if (action === "recover-project") {
        return recoverWait.promise;
      }
      return envelope({}, 0, "ok\n");
    },
    openProject: async (folder) => {
      opened.push(folder);
    },
    say: (text) => {
      said.push(text);
    },
    refuse: () => undefined,
  });
  recovery.offerForOpenFailure(FOLDER, "project.json is too large");
  doc.getElementById("recovery-clear-ticks").click();
  await settle();
  recovery.offerForOpenFailure("/other/project", "project.json is too large");
  recoverWait.resolve(envelope({}, 0, "cleared\n"));
  await settle();
  assert.deepEqual(opened, []);
  assert.deepEqual(said, []);
});

test("app_recovery runDoctorAction skips post-recovery work when folder changes during recover-project", async () => {
  const recoverWait = deferred();
  let activeFolder = FOLDER;
  const said = [];
  let reran = 0;
  const pending = runDoctorAction(
    { id: "clear-stale-ticks", label: "Clear ticks" },
    {
      folder: () => activeFolder,
      ask: async (action) => {
        if (action === "confirm") {
          return { confirmed: true };
        }
        if (action === "recover-project") {
          return recoverWait.promise;
        }
        return envelope({}, 0, "ok\n");
      },
      openSettings: () => undefined,
      configureToken: async () => undefined,
      showExport: () => undefined,
      rerunDoctor: async () => {
        reran += 1;
      },
      refuse: () => undefined,
      say: (text) => {
        said.push(text);
      },
    },
  );
  await settle();
  activeFolder = "/other/project";
  recoverWait.resolve(envelope({}, 0, "cleared\n"));
  await pending;
  assert.deepEqual(said, []);
  assert.equal(reran, 0);
});

test("settings_pane.focusTarget('overrides') does not open editor when no folder is open", async () => {
  const win = loadPage();
  const doc = win.document;
  const els = findElements(doc).settings;
  const asked = [];
  const pane = mountSettingsPane(doc, els, {
    ask: async (action) => {
      asked.push(action);
      return envelope({});
    },
    folder: () => null,
    project: () => null,
    inputs: () => ({}),
    saveProject: async () => undefined,
    checkToken: async () => ({ status: "Missing", buttonLabel: "Set…" }),
    configureToken: async () => ({ status: "Missing", buttonLabel: "Set…" }),
    onToken: () => undefined,
    onConfigSaved: () => undefined,
  });
  await pane.focusTarget("overrides");
  assert.deepEqual(asked, []);
});
