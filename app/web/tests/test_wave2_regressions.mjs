// Regression tests for Wave 2 audit findings RLG-01, RLG-07, RLG-08, RLG-09, RLG-10.
import assert from "node:assert/strict";
import test from "node:test";

import {
  linesToListMap,
  linesToMap,
  linesToNumberMap,
} from "../js/config_forms.js";
import { mountConfigEditor } from "../js/config_editor.js";
import { findElements } from "../js/elements.js";
import { fileLines } from "../js/export_pane.js";
import { appliedText } from "../js/review_helpers.js";
import { mountRunView } from "../js/run_view.js";
import {
  FOLDER,
  INPUTS,
  PROJECT,
  byId,
  defaultAnswers,
  deferred,
  envelope,
  loadPage,
  opened,
  settle,
  startedSettings,
} from "./dom_helpers.mjs";

const FOLDER_B = "/projects/ProjectB";
const PROJECT_B = { ...PROJECT, excludes: ["*other*"] };

test("RLG-01: switching projects via window-sync closes open config editor", async () => {
  const { win, posted } = startedSettings(
    defaultAnswers({
      "read-config": () =>
        envelope({
          exists: true,
          valid: true,
          error: null,
          config: { terms: { rating: 1 } },
          has_comments: false,
        }),
      "save-config": () => envelope({ ok: true, inputs: INPUTS }),
    }),
  );
  await settle();
  win.pageApp.receive({
    event: "window-sync",
    state: { folder: FOLDER, project: PROJECT, inputs: INPUTS },
  });
  byId(win, "config-rules-edit").click();
  await settle();
  assert.equal(byId(win, "config-editor").hidden, false);

  // Switch to Project B while the guided editor is open.
  win.pageApp.receive({
    event: "window-sync",
    state: { folder: FOLDER_B, project: PROJECT_B, inputs: INPUTS },
  });
  assert.equal(byId(win, "config-editor").hidden, true);

  // Clicking Save must not write Project A's config into Project B.
  byId(win, "config-editor-save").click();
  await settle();
  assert.equal(posted.filter((m) => m.action === "save-config").length, 0);
});

test("RLG-01: config_editor.save refuses when deps.folder changed after open", async () => {
  const win = loadPage();
  let currentFolder = FOLDER;
  const calls = [];
  const editor = mountConfigEditor(win.document, byId(win, "config-editor"), {
    ask: async (action, req) => {
      calls.push({ action, req });
      if (action === "read-config") {
        return envelope({
          exists: true,
          valid: true,
          error: null,
          config: {},
          has_comments: false,
        });
      }
      return envelope({ ok: true, inputs: INPUTS });
    },
    folder: () => currentFolder,
    onSaved: () => undefined,
  });

  await editor.open("rules");
  currentFolder = FOLDER_B;
  byId(win, "config-editor-save").click();
  byId(win, "config-editor-open").click();
  await settle();
  assert.equal(calls.filter((c) => c.action === "save-config").length, 0);
  assert.equal(calls.filter((c) => c.action === "open-file").length, 0);
});

test("RLG-07: queued exclude from Project A does not leak into Project B on switch", async () => {
  const firstSave = deferred();
  const savedFolders = [];
  const { win } = await opened(
    defaultAnswers({
      "run-survey": () =>
        envelope({
          outcome: "clean",
          counts: { groups: 1, files: 2, lines: 10, errors: 0 },
          report_md: "ok",
          truncated: false,
          whole: null,
          project: PROJECT,
          inputs: INPUTS,
          stages: {},
        }),
      "run-parse": () =>
        envelope(
          {
            outcome: "items",
            kinds: { "no-medium": 2 },
            items: [
              { kind: "no-medium", rel_path: "first.docx", line: 1, text: "a" },
              {
                kind: "no-medium",
                rel_path: "second.docx",
                line: 2,
                text: "b",
              },
            ],
            truncated: false,
            whole: null,
            project: PROJECT,
            inputs: INPUTS,
            stages: {},
          },
          1,
        ),
      "save-project": (req) => {
        savedFolders.push(req.folder);
        if (savedFolders.length === 1) {
          return firstSave.promise;
        }
        return envelope({ project: req.project, inputs: INPUTS });
      },
      "open-project": (req) =>
        envelope({
          project: req.folder === FOLDER_B ? PROJECT_B : PROJECT,
          inputs: INPUTS,
          stages: {},
          rounds: {},
        }),
    }),
  );

  // Switch to Parse and run it to show two Exclude buttons.
  byId(win, "nav-parse").click();
  byId(win, "run-start").click();
  await settle();

  const excludeButtons = [
    ...byId(win, "run-exclude-list").querySelectorAll("button"),
  ];
  assert.ok(excludeButtons.length >= 2);

  // Queue two excludes on Project A; the first blocks on firstSave.
  excludeButtons[0].click();
  excludeButtons[1].click();
  await settle();
  assert.deepEqual(savedFolders, [FOLDER]);

  // Close Project A and open Project B while Project A's exclude queue still has a second entry pending.
  win.pageApp.receive({ event: "menu", item: "close" });
  win.pageApp.receive({ event: "menu", item: "open-recent", path: FOLDER_B });
  await settle();

  // Now resolve Project A's first save so the queued second exclude runs.
  firstSave.resolve(envelope({ project: PROJECT, inputs: INPUTS }));
  await settle();

  assert.deepEqual(savedFolders, [FOLDER]);
});

test("RLG-08: linesToMap throws RangeError on missing '=' and all map builders use null prototype", () => {
  assert.throws(() => linesToMap("missing_equals"), RangeError);
  assert.throws(() => linesToMap("= no_key"), RangeError);

  const strMap = linesToMap("__proto__ = evil\nfoo = bar");
  assert.equal(Object.getPrototypeOf(strMap), null);
  assert.equal(Object.hasOwn(strMap, "__proto__"), true);
  assert.equal(strMap["__proto__"], "evil");

  const numMap = linesToNumberMap("__proto__ = 42");
  assert.equal(Object.getPrototypeOf(numMap), null);
  assert.equal(Object.hasOwn(numMap, "__proto__"), true);
  assert.equal(numMap["__proto__"], 42);

  const listMap = linesToListMap("__proto__ = a, b");
  assert.equal(Object.getPrototypeOf(listMap), null);
  assert.equal(Object.hasOwn(listMap, "__proto__"), true);
  assert.deepEqual(listMap["__proto__"], ["a", "b"]);
});

test("RLG-09: stale copyCommand reply after stage switch does not overwrite DOM or clipboard", async () => {
  const win = loadPage();
  const els = findElements(win.document);
  const cmdReply = deferred();
  const copied = [];
  const view = mountRunView(win.document, els.run, {
    call: async () => envelope({}),
    ask: async (action) => {
      if (action === "command-line") {
        return cmdReply.promise;
      }
      return null;
    },
    folder: () => FOLDER,
    excludes: () => [],
    exclude: () => Promise.resolve(),
    openSettings: () => undefined,
    record: () => undefined,
    isStale: () => false,
    blockReason: () => null,
    setRunning: () => undefined,
    afterRun: async () => undefined,
    problem: { show: () => undefined, hide: () => undefined },
    refuse: () => undefined,
    copy: async (text) => {
      copied.push(text);
    },
    now: () => 0,
    timers: { setInterval: () => 1, clearInterval: () => undefined },
  });

  view.show("survey");
  byId(win, "run-copy").click();
  // Switch to another stage before the command-line reply arrives.
  view.show("parse");
  cmdReply.resolve(envelope({ text: "retrolog_survey --stale" }));
  await settle();

  assert.equal(byId(win, "run-command").textContent, "");
  assert.deepEqual(copied, []);
});

test("RLG-10: same-project window-sync preserves unsaved project-excludes edits", async () => {
  const { win } = startedSettings(
    defaultAnswers({
      "save-project": (req) =>
        envelope({ project: req.project, inputs: INPUTS }),
    }),
  );
  await settle();
  win.pageApp.receive({
    event: "window-sync",
    state: { folder: FOLDER, project: PROJECT, inputs: INPUTS },
  });
  const excludes = byId(win, "project-excludes");
  assert.equal(excludes.value, "*music*");

  // User starts typing unsaved excludes.
  excludes.value = "*music*\n*draft*";

  // Same-project window-sync must NOT wipe the unsaved edit.
  win.pageApp.receive({
    event: "window-sync",
    state: {
      folder: FOLDER,
      project: { ...PROJECT, excludes: ["*music*", "*synced*"] },
      inputs: INPUTS,
    },
  });
  assert.equal(excludes.value, "*music*\n*draft*");

  // Explicit Save resets to the saved value and marks clean.
  byId(win, "excludes-save").click();
  await settle();
  assert.equal(excludes.value, "*music*\n*draft*");

  // Now clean: a subsequent same-project sync updates excludes.
  win.pageApp.receive({
    event: "window-sync",
    state: {
      folder: FOLDER,
      project: { ...PROJECT, excludes: ["*music*", "*fresh*"] },
      inputs: INPUTS,
    },
  });
  assert.equal(excludes.value, "*music*\n*fresh*");

  // Dirty again, then switch to Project B: folder change resets excludes.
  excludes.value = "*unsaved*";
  win.pageApp.receive({
    event: "window-sync",
    state: { folder: FOLDER_B, project: PROJECT_B, inputs: INPUTS },
  });
  assert.equal(excludes.value, "*other*");
});

test("RLG-10: chooseLists and in-flight excludes edits do not force-overwrite excludes", async () => {
  const inFlightSave = deferred();
  let saveCalls = 0;
  const { win } = startedSettings(
    defaultAnswers({
      "choose-folder": () => ({ path: "/lists/new" }),
      "save-project": (req) => {
        saveCalls += 1;
        if (saveCalls === 2) {
          return inFlightSave.promise;
        }
        return envelope({ project: req.project, inputs: INPUTS });
      },
    }),
  );
  await settle();
  win.pageApp.receive({
    event: "window-sync",
    state: { folder: FOLDER, project: PROJECT, inputs: INPUTS },
  });
  const excludes = byId(win, "project-excludes");
  excludes.value = "*music*\n*draft*";

  // Choosing a lists folder saves project.lists without wiping unsaved excludes.
  byId(win, "lists-choose").click();
  await settle();
  assert.equal(excludes.value, "*music*\n*draft*");

  // Starting an excludes save, then typing more before it completes, preserves new typing.
  byId(win, "excludes-save").click();
  excludes.value = "*music*\n*draft*\n*more*";
  inFlightSave.resolve(
    envelope({
      project: {
        ...PROJECT,
        lists: "/lists/new",
        excludes: ["*music*", "*draft*"],
      },
      inputs: INPUTS,
    }),
  );
  await settle();
  assert.equal(excludes.value, "*music*\n*draft*\n*more*");
});

test("RLG-02 & RLG-05: fileLines and appliedText render clean fallbacks for null counts", () => {
  assert.deepEqual(
    fileLines({
      files: [
        { name: "a.csv", rows: null },
        { name: "b.csv", rows: 1 },
      ],
    }),
    ["a.csv: unknown rows", "b.csv: 1 row"],
  );
  assert.equal(
    appliedText({ written: null, kept: null, undecided: null }),
    "Applied (counts unavailable).",
  );
  assert.equal(
    appliedText({ written: 1, kept: null, undecided: 0 }),
    "Applied (counts unavailable).",
  );
});
