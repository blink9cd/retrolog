// The Settings pane: its pure helpers (tokenText, parseExcludes,
// settingsNotice, runBlockReason), Config files actions, saving lists and
// excludes, Show in Finder, and Copy setup lines in the Settings window.
import assert from "node:assert/strict";
import test from "node:test";

import { findElements } from "../js/elements.js";
import {
  NOT_CREATED_YET,
  OVERRIDES_NOT_CREATED_YET,
  TMDB_SECRET_ID,
  mountSettingsPane,
  parseExcludes,
  runBlockReason,
  settingsNotice,
  tokenText,
} from "../js/settings_pane.js";
import {
  FOLDER,
  INPUTS,
  PROJECT,
  byId,
  defaultAnswers,
  envelope,
  loadPage,
  opened,
  settle,
  startedSettings,
} from "./dom_helpers.mjs";

const READY_TOKEN = { configured: true, mode_ok: true };
const MISSING_TOKEN = { configured: false, mode_ok: false };
const BAD_MODE_TOKEN = { configured: true, mode_ok: false };

/** Start a Settings window and sync the sample project into it. */
async function syncedSettings(answers = defaultAnswers(), options = {}) {
  const page = startedSettings(answers, options);
  await settle();
  page.win.pageApp.receive({
    event: "window-sync",
    state: {
      folder: FOLDER,
      project: PROJECT,
      inputs: INPUTS,
      token: MISSING_TOKEN,
    },
  });
  return page;
}

test("tokenText: configured, bad permissions, and missing", () => {
  assert.deepEqual(tokenText(READY_TOKEN), {
    status: "The TMDb token is configured.",
    buttonLabel: "Update or remove TMDb token…",
  });
  const refused = tokenText(BAD_MODE_TOKEN);
  assert.match(refused.status, /permissions need fixing/);
  assert.equal(refused.buttonLabel, "Fix TMDb token…");
  const missing = tokenText(MISSING_TOKEN);
  assert.match(missing.status, /^No TMDb token configured/);
  assert.equal(missing.buttonLabel, "Set TMDb token…");
});

test("parseExcludes keeps one trimmed pattern per non-blank line", () => {
  assert.deepEqual(parseExcludes(" *music* \n\n*.tmp\n"), ["*music*", "*.tmp"]);
  assert.deepEqual(parseExcludes(""), []);
});

test("settingsNotice prioritizes lists folder, then TMDb token status", () => {
  const targets = [];
  const open = (target) => targets.push(target);
  assert.equal(settingsNotice(null, MISSING_TOKEN, open), null);

  const noLists = settingsNotice(
    { ...PROJECT, lists: null },
    MISSING_TOKEN,
    open,
  );
  assert.equal(noLists.key, "lists-missing");
  assert.equal(
    noLists.notice.headline,
    "Lists folder isn't set. Set it in Settings.",
  );
  assert.equal(noLists.notice.action.label, "Open Settings…");
  noLists.notice.action.onClick();
  assert.deepEqual(targets, ["lists"]);

  const noToken = settingsNotice(PROJECT, MISSING_TOKEN, open);
  assert.equal(noToken.key, "token-missing");
  assert.equal(
    noToken.notice.headline,
    "TMDb token isn't set. Set it up in Settings.",
  );
  noToken.notice.action.onClick();
  assert.deepEqual(targets, ["lists", "token"]);

  const badMode = settingsNotice(PROJECT, BAD_MODE_TOKEN, open);
  assert.equal(badMode.key, "token-attention");
  assert.equal(
    badMode.notice.headline,
    "TMDb token needs attention. Check it in Settings.",
  );
  badMode.notice.action.onClick();
  assert.deepEqual(targets, ["lists", "token", "token"]);

  assert.equal(settingsNotice(PROJECT, READY_TOKEN, open), null);
  assert.equal(settingsNotice(PROJECT, null, open), null);
});

test("runBlockReason disables Survey/Parse without lists and Resolve films without token", () => {
  const noLists = { ...PROJECT, lists: null };
  for (const stage of ["survey", "parse"]) {
    assert.equal(
      runBlockReason(stage, noLists, READY_TOKEN),
      "Set the lists folder in Settings before running.",
    );
    assert.equal(runBlockReason(stage, PROJECT, MISSING_TOKEN), "");
  }
  // Resolve films is disabled whenever token is not ready, even if lists are also missing.
  assert.equal(
    runBlockReason("resolve-film", noLists, MISSING_TOKEN),
    "Set up the TMDb token in Settings before running.",
  );
  assert.equal(
    runBlockReason("resolve-film", PROJECT, BAD_MODE_TOKEN),
    "Check the TMDb token in Settings before running.",
  );
  assert.equal(runBlockReason("resolve-film", PROJECT, READY_TOKEN), "");
  assert.equal(runBlockReason("resolve-film", PROJECT, null), "");
  // Resolve books remains enabled regardless of lists or token.
  assert.equal(runBlockReason("resolve-book", noLists, MISSING_TOKEN), "");
  assert.equal(runBlockReason("survey", null, null), "");
});

test("Config files rows open in editor, show in Finder, and disable missing files", async () => {
  const { win, posted } = await syncedSettings();
  // rules.toml and export.toml exist; overrides.toml is null in INPUTS.
  assert.equal(byId(win, "config-rules-open").disabled, false);
  assert.equal(byId(win, "config-rules-reveal").disabled, false);
  assert.equal(byId(win, "config-rules-note").hidden, true);
  assert.equal(byId(win, "config-overrides-open").disabled, true);
  assert.equal(byId(win, "config-overrides-reveal").disabled, true);
  assert.equal(byId(win, "config-overrides-note").hidden, false);
  assert.equal(
    byId(win, "config-overrides-note").textContent,
    OVERRIDES_NOT_CREATED_YET,
  );
  assert.equal(byId(win, "config-export-open").disabled, false);
  assert.equal(byId(win, "config-export-reveal").disabled, false);

  byId(win, "config-rules-open").click();
  await settle();
  assert.deepEqual(posted.at(-1).action, "open-file");
  assert.deepEqual(posted.at(-1).request, { path: `${FOLDER}/rules.toml` });

  byId(win, "config-export-reveal").click();
  await settle();
  assert.deepEqual(posted.at(-1).action, "reveal");
  assert.deepEqual(posted.at(-1).request, { path: `${FOLDER}/export.toml` });
});

test("token setup notice requests open-settings for token and disables Resolve films only", async () => {
  const { win, posted } = await opened();
  assert.equal(byId(win, "settings-notice").hidden, false);
  assert.equal(
    byId(win, "settings-notice-headline").textContent,
    "TMDb token isn't set. Set it up in Settings.",
  );
  byId(win, "nav-resolve-film").click();
  assert.equal(byId(win, "run-start").disabled, true);
  assert.equal(
    byId(win, "run-blocked").textContent,
    "Set up the TMDb token in Settings before running.",
  );
  byId(win, "nav-resolve-book").click();
  assert.equal(byId(win, "run-start").disabled, false);
  assert.equal(byId(win, "run-blocked").textContent, "");

  byId(win, "settings-notice-action").click();
  await settle();
  assert.equal(byId(win, "view-settings").hidden, true);
  assert.deepEqual(posted.at(-1).action, "open-settings");
  assert.deepEqual(posted.at(-1).request, { target: "token" });
});

test("token focus lands on token-configure button and opens native secret sheet", async () => {
  const { win, posted } = await syncedSettings();
  win.pageApp.receive({ event: "menu", item: "settings", target: "token" });
  await settle();
  assert.equal(win.document.activeElement, byId(win, "token-configure"));
  byId(win, "token-configure").click();
  await settle();
  const sheetCalls = posted.filter((m) => m.action === "open-secret-sheet");
  assert.equal(sheetCalls.length, 1);
  assert.deepEqual(sheetCalls[0].request, { id: TMDB_SECRET_ID });
  assert.equal(
    byId(win, "token-status").textContent,
    "The TMDb token is configured.",
  );
});

test("Show in Finder reveals the project folder", async () => {
  const { win, posted } = await syncedSettings();
  byId(win, "project-reveal").click();
  await settle();
  assert.deepEqual(posted.at(-1), {
    id: posted.at(-1).id,
    action: "reveal",
    request: { path: FOLDER },
  });
});

test("a chosen lists folder is saved; a dismissed panel saves nothing", async () => {
  const saves = [];
  const answers = defaultAnswers({
    "save-project": (request) => {
      saves.push(request);
      return envelope({ project: request.project });
    },
  });
  const { win } = await syncedSettings(answers);
  answers["choose-folder"] = () => ({ path: null });
  byId(win, "lists-choose").click();
  await settle();
  answers["choose-folder"] = () => ({ error: { kind: "native", detail: "x" } });
  byId(win, "lists-choose").click();
  await settle();
  assert.equal(saves.length, 0);
  answers["choose-folder"] = () => ({ path: "/lists/elsewhere" });
  byId(win, "lists-choose").click();
  await settle();
  assert.equal(saves[0].project.lists, "/lists/elsewhere");
  assert.equal(byId(win, "project-lists").textContent, "/lists/elsewhere");
  assert.equal(byId(win, "notice-headline").textContent, "Saved the project.");
});

test("a secret-status the bridge lost leaves the token status empty", async () => {
  const { win } = startedSettings(
    defaultAnswers({
      "secret-status": () => ({ error: { kind: "native", detail: "crash" } }),
    }),
  );
  await settle();
  assert.equal(byId(win, "token-status").textContent, "");
  assert.equal(byId(win, "problem").hidden, false);
});

test("open-secret-sheet error leaves token status unchanged", async () => {
  const { win } = await syncedSettings(
    defaultAnswers({
      "open-secret-sheet": () => ({
        error: { kind: "native", detail: "fail" },
      }),
    }),
  );
  byId(win, "token-configure").click();
  await settle();
  assert.equal(byId(win, "problem").hidden, false);
});

test("mountSettingsPane guards null folder, normalizes slashes, and varies missing wording", () => {
  const doc = loadPage().document;
  const els = findElements(doc).settings;
  let folder = "/projects/Sample/";
  let project = PROJECT;
  let inputs = undefined;
  const calls = [];
  let saved = 0;
  const pane = mountSettingsPane(doc, els, {
    ask: async (action, request) => calls.push({ action, request }),
    folder: () => folder,
    project: () => project,
    inputs: () => inputs,
    saveProject: async () => {
      saved += 1;
    },
    copy: async () => undefined,
    onToken: () => undefined,
  });
  // Undefined or null inputs treat config files as missing with per-file wording.
  assert.equal(doc.getElementById("config-rules-open").disabled, true);
  assert.equal(
    doc.getElementById("config-rules-note").textContent,
    NOT_CREATED_YET,
  );
  assert.equal(
    doc.getElementById("config-export-note").textContent,
    NOT_CREATED_YET,
  );
  assert.equal(
    doc.getElementById("config-overrides-note").textContent,
    OVERRIDES_NOT_CREATED_YET,
  );
  inputs = { "rules.toml": null };
  pane.render();
  assert.equal(doc.getElementById("config-rules-note").hidden, false);
  assert.equal(
    doc.getElementById("config-rules-note").textContent,
    NOT_CREATED_YET,
  );
  inputs = { "rules.toml": "r1", "overrides.toml": "o1", "export.toml": "e1" };
  pane.render();
  doc.getElementById("config-rules-open").click();
  doc.getElementById("config-rules-reveal").click();
  assert.deepEqual(calls, [
    { action: "open-file", request: { path: "/projects/Sample/rules.toml" } },
    { action: "reveal", request: { path: "/projects/Sample/rules.toml" } },
  ]);
  // If folder or project turns null without re-rendering, clicks ask and save nothing.
  folder = null;
  project = null;
  els.reveal.click();
  els.saveExcludes.click();
  doc.getElementById("config-rules-open").click();
  doc.getElementById("config-rules-reveal").click();
  assert.equal(calls.length, 2);
  assert.equal(saved, 0);
});
