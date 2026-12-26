// Additional pane-level coverage tests for Wave 2B parity modules.
import assert from "node:assert/strict";
import test from "node:test";

import { mountConfigEditor } from "../js/config_editor.js";
import { findElements } from "../js/elements.js";
import { mountExportPane } from "../js/export_pane.js";
import {
  byId,
  defaultAnswers,
  envelope,
  loadPage,
  opened,
  settle,
  startedSettings,
} from "./dom_helpers.mjs";

test("config_editor: unknown key removal, overrides save, and read-config failure", async () => {
  const win = loadPage();
  const box = win.document.createElement("div");
  const asked = [];
  let readReply = envelope({
    exists: true,
    has_comments: false,
    config: {
      schema: 1,
      bogus: 1,
      overrides: [{ medium: "film", title: "X", tmdb_id: "5" }],
    },
  });
  const saveReply = envelope({ ok: true, inputs: {} });
  const editor = mountConfigEditor(win.document, box, {
    folder: () => "/p",
    ask: async (action, req) => {
      asked.push({ action, req });
      if (action === "read-config") return readReply;
      if (action === "save-config") return saveReply;
      return {};
    },
    say: () => undefined,
    onSaved: () => undefined,
  });

  await editor.open("overrides");
  const unknownBox = box.querySelector("#config-unknown-keys");
  const removeBtn = unknownBox.querySelector("button");
  assert.ok(removeBtn);
  assert.match(removeBtn.textContent, /bogus/);
  removeBtn.click();
  assert.equal(unknownBox.hidden, true);
  box.querySelector("#config-editor-save").click();
  await settle();
  const saved = asked.find((m) => m.action === "save-config");
  assert.ok(saved);
  assert.equal(saved.req.name, "overrides");
  assert.deepEqual(saved.req.config, {
    schema: 1,
    overrides: [{ medium: "film", title: "X", tmdb_id: "5" }],
  });

  readReply = envelope({}, 2, "cannot read rules.toml\n");
  await editor.open("rules");
  assert.equal(box.querySelector("#config-editor-save").disabled, true);
  assert.equal(box.querySelector("#config-editor-open").hidden, false);
  assert.equal(box.querySelector("#config-editor-reveal").hidden, false);
  assert.match(
    box.querySelector("#config-editor-error").textContent,
    /cannot read rules\.toml/,
  );
});

test("export_pane: copyRestore forwards chosen current export path", async () => {
  const win = loadPage();
  const els = findElements(win.document).export;
  const asked = [];
  let pickCount = 0;
  mountExportPane(win.document, els, {
    call: async () => envelope({}),
    ask: async (action, req) => {
      asked.push({ action, req });
      if (action === "choose-file") {
        pickCount += 1;
        return { path: pickCount === 1 ? "/d/current.zip" : "/d/backup.zip" };
      }
      if (action === "command-line") {
        return envelope({ argv: [], text: "restore line" });
      }
      return {};
    },
    folder: () => "/p",
    project: () => ({ schema: 1, export: {} }),
    saveProject: async () => undefined,
    generation: () => 1,
    record: () => undefined,
    isStale: () => false,
    rounds: () => ({ letterboxd: ["round-001"], goodreads: [] }),
    afterRun: async () => undefined,
    setRunning: () => undefined,
    refuse: () => undefined,
    problem: () => undefined,
    copy: async () => undefined,
    now: () => 0,
  });
  byId(win, "restore-current-choose").click();
  await settle();
  els.restore.click();
  await settle();
  const cmd = asked.find((m) => m.action === "command-line");
  assert.deepEqual(cmd.req.fields, {
    backup: "/d/backup.zip",
    current: "/d/current.zip",
  });
});

test("run_view: resolve flags toggle exclusively, cache-only unblocks film, and Settings button routes", async () => {
  const { win, posted } = await opened(
    defaultAnswers({
      "command-line": () => envelope({ argv: [], text: "cmd" }),
      "run-resolve": () =>
        envelope({ outcome: "clean", kinds: {}, undecided: 0 }, 0, "ok\n"),
    }),
  );
  byId(win, "nav-resolve-film").click();
  await settle();
  assert.equal(byId(win, "run-blocked-settings").hidden, false);
  byId(win, "run-blocked-settings").click();
  await settle();
  assert.deepEqual(posted.at(-1).request, { target: "token" });

  const refresh = byId(win, "run-resolve-refresh");
  const cacheOnly = byId(win, "run-resolve-cache-only");
  refresh.checked = true;
  refresh.dispatchEvent(new win.Event("change"));
  cacheOnly.checked = true;
  cacheOnly.dispatchEvent(new win.Event("change"));
  assert.equal(refresh.checked, false);
  assert.equal(byId(win, "run-start").disabled, false);
  byId(win, "run-start").click();
  await settle();
  const runCall = posted.find((m) => m.action === "run-resolve");
  assert.equal(runCall.request.cache_only, true);

  refresh.checked = true;
  refresh.dispatchEvent(new win.Event("change"));
  assert.equal(cacheOnly.checked, false);
  byId(win, "run-copy").click();
  await settle();
  const copyCall = posted.find((m) => m.action === "command-line");
  assert.equal(copyCall.request.fields.refresh, true);

  byId(win, "nav-survey").click();
  byId(win, "run-blocked-settings").click();
  await settle();
});

test("settings_pane: pipeline save validates numbers and saves project", async () => {
  const saved = [];
  const sw = startedSettings(
    defaultAnswers({
      "save-project": (req) => {
        saved.push(req.project);
        return envelope({ project: req.project });
      },
    }),
  );
  // Click with no project loaded first (no-op guard when button clicked programmatically).
  const saveBtn = byId(sw.win, "pipeline-settings-save");
  saveBtn.disabled = false;
  saveBtn.click();
  await settle();
  assert.equal(saved.length, 0);

  sw.win.pageApp.receive({
    event: "window-sync",
    state: {
      folder: "/p",
      project: { schema: 1, lists: "l", excludes: [] },
      inputs: {},
    },
  });
  await settle();
  const depthInput = byId(sw.win, "pipe-survey-group-depth");
  Object.defineProperty(depthInput, "value", {
    value: "abc",
    writable: true,
    configurable: true,
  });
  saveBtn.click();
  await settle();
  assert.equal(byId(sw.win, "pipeline-settings-error").hidden, false);

  depthInput.value = "2";
  saveBtn.click();
  await settle();
  assert.equal(
    byId(sw.win, "pipeline-settings-error").hidden,
    true,
    byId(sw.win, "pipeline-settings-error").textContent,
  );
  assert.equal(saved.length, 1);
  assert.equal(saved[0].survey.group_depth, 2);
});

test("coverage: app recovery/overrides, editor reveal, overrides defaults, export inspect, review without tomlError, settings without pipelineForm", async () => {
  const {
    buildOverridesFields,
    buildRuleEntriesEditor,
    buildExportEntriesEditor,
    fillOverridesForm,
    fillRuleEntries,
    fillExportEntries,
    readRuleEntries,
  } = await import("../js/config_overrides.js");
  const { mountReviewPane } = await import("../js/review_pane.js");
  const { mountSettingsPane } = await import("../js/settings_pane.js");
  const { ensureParityDom } = await import("../js/parity_dom.js");
  const { started } = await import("./dom_helpers.mjs");

  // App: oversized open -> clear ticks -> doctor with lastAttemptedFolder -> openOverrides.
  let openCalls = 0;
  const page = started(
    defaultAnswers({
      "open-project": () => {
        openCalls += 1;
        if (openCalls === 1) {
          return envelope({}, 2, "project.json is too large to open\n");
        }
        return envelope({
          project: { schema: 1, lists: "lists", excludes: [], stages: {} },
          stages: {},
          inputs: {
            "rules.toml": "r1",
            "overrides.toml": null,
            "export.toml": "e1",
          },
          adopted: false,
        });
      },
      confirm: () => ({ confirmed: true }),
      "recover-project": () => envelope({}, 0, "cleared\n"),
      doctor: () =>
        envelope({
          ok: false,
          checks: [
            {
              id: "proj",
              label: "Project",
              status: "fail",
              detail: "bad",
              action: { id: "reveal", label: "Show", path: "project.json" },
            },
          ],
        }),
    }),
  );
  byId(page.win, "project-open").click();
  await settle();
  page.win.pageApp.receive({ event: "menu", item: "doctor" });
  await settle();
  byId(page.win, "doctor-list").querySelector(".doctor-action").click();
  await settle();
  byId(page.win, "recovery-clear-ticks").click();
  await settle();
  byId(page.win, "review-edit-overrides").click();
  await settle();
  assert.ok(page.posted.some((m) => m.action === "recover-project"));
  assert.ok(
    page.posted.some(
      (m) => m.action === "open-settings" && m.request?.target === "overrides",
    ),
  );

  // Config editor reveal button click.
  const win = loadPage();
  ensureParityDom(win.document);
  const edBox = win.document.createElement("div");
  const edAsked = [];
  const editor = mountConfigEditor(win.document, edBox, {
    folder: () => "/p",
    ask: async (action, req) => {
      edAsked.push({ action, req });
      return action === "read-config"
        ? envelope({ exists: true, has_comments: false, config: { schema: 1 } })
        : {};
    },
    say: () => undefined,
    onSaved: () => undefined,
  });
  await editor.open("rules");
  edBox.querySelector("#config-editor-reveal").click();
  await settle();
  assert.ok(edAsked.some((m) => m.action === "reveal"));

  // Overrides/rules/export entry default branches + Add button click + action: "title".
  const ovUi = buildOverridesFields(
    win.document,
    win.document.createElement("div"),
  );
  fillOverridesForm(ovUi, { overrides: [{}] });
  ovUi.section.add();
  const ovHost = win.document.createElement("div");
  buildOverridesFields(win.document, ovHost);
  ovHost.querySelector("button").click();
  const rUi = buildRuleEntriesEditor(
    win.document,
    win.document.createElement("div"),
  );
  fillRuleEntries(rUi, { terms: [{}], overrides: [{}] });
  fillRuleEntries(rUi, {
    terms: [],
    overrides: [{ line: 1, action: "title", value: "T" }],
  });
  assert.equal(readRuleEntries(rUi).overrides[0].value, "T");
  const eUi = buildExportEntriesEditor(
    win.document,
    win.document.createElement("div"),
  );
  fillExportEntries(eUi, { letterboxd: { cutoff: {}, omit: [{}] } });

  // Export pane with toolsExtra present (inspectReview via G6 button) and null.
  const exEls = findElements(win.document).export;
  const exAsked = [];
  const ex = mountExportPane(win.document, exEls, {
    call: async () => envelope({}),
    ask: async (action, req) => {
      exAsked.push({ action, req });
      if (action === "check-handover") {
        return envelope({
          ready: false,
          handed_over: null,
          gates: [
            { id: "G1", state: "fail", reason: "held" },
            { id: "G6", state: "todo", reason: "remove first", tick: "t" },
          ],
          summary: { service: "goodreads", files: [], rows: 0 },
        });
      }
      if (action === "read-export-review") {
        return envelope({
          entries: [],
          page: 1,
          total_pages: 1,
          total: 0,
          truncated: false,
        });
      }
      return {};
    },
    folder: () => "/p",
    project: () => ({ schema: 1, export: {} }),
    saveProject: async () => undefined,
    generation: () => 1,
    record: () => undefined,
    isStale: () => false,
    rounds: () => ({ letterboxd: ["round-001"], goodreads: ["round-001"] }),
    afterRun: async () => undefined,
    setRunning: () => undefined,
    refuse: () => undefined,
    problem: () => undefined,
    copy: async () => undefined,
    now: () => 0,
  });
  ex.show("goodreads");
  await ex.handover.check();
  const inspectBtns = [...exEls.handover.gates.querySelectorAll("button")];
  for (const btn of inspectBtns) {
    btn.click();
  }
  await settle();
  byId(win, "export-review-inspect").click();
  await settle();
  assert.ok(exAsked.some((m) => m.action === "read-export-review"));

  const exNoExtraDoc = loadPage().document;
  const exNoExtra = findElements(exNoExtraDoc).export;
  exNoExtra.toolsExtra = null;
  mountExportPane(exNoExtraDoc, exNoExtra, {
    call: async () => envelope({}),
    ask: async () => envelope({ argv: [], text: "probe" }),
    folder: () => "/p",
    project: () => null,
    saveProject: async () => undefined,
    generation: () => 1,
    record: () => undefined,
    isStale: () => false,
    rounds: () => undefined,
    afterRun: async () => undefined,
    setRunning: () => undefined,
    refuse: () => undefined,
    problem: () => undefined,
    copy: async () => undefined,
    now: () => 0,
  });
  exNoExtra.probe.click();
  await settle();

  // Review pane without tomlError container, and settings pane without pipelineForm.
  const revEls = findElements(loadPage().document).review;
  revEls.tomlError = null;
  const rev = mountReviewPane(revEls, {
    ask: async () => envelope({}, 2, "oops\n"),
    folder: () => "/p",
    review: () => ({ mount: () => ({ picks: () => ({}) }) }),
    delay: { set: () => 1, clear: () => undefined },
    afterApply: () => undefined,
    showRun: () => undefined,
    copy: async () => undefined,
  });
  rev.reset();

  const setEls = findElements(loadPage().document).settings;
  setEls.pipelineForm = null;
  mountSettingsPane(loadPage().document, setEls, {
    ask: async () => ({}),
    folder: () => null,
    project: () => null,
    inputs: () => ({}),
    token: () => null,
    saveProject: async () => undefined,
    checkToken: async () => null,
    configureToken: async () => null,
    copy: async () => undefined,
    done: () => undefined,
  });
});
