// The separate Settings window (#settings) and two-window state sync
// (open-settings, sync-window, window-sync).
import assert from "node:assert/strict";
import test from "node:test";

import { NATIVE_ACTIONS } from "../js/calls.js";
import {
  CONFIG_FILES,
  OVERRIDES_NOT_CREATED_YET,
} from "../js/settings_pane.js";
import { isWindowSync } from "../js/settings_window.js";
import {
  FOLDER,
  INPUTS,
  PROJECT,
  actions,
  byId,
  defaultAnswers,
  deferred,
  envelope,
  opened,
  settle,
  started,
  startedSettings,
} from "./dom_helpers.mjs";

const READY_TOKEN = { configured: true, mode_ok: true };
const MISSING_TOKEN = { configured: false, mode_ok: false };
const BAD_MODE_TOKEN = { configured: true, mode_ok: false };

test("open-settings and sync-window are native actions", () => {
  assert.ok(NATIVE_ACTIONS.includes("open-settings"));
  assert.ok(NATIVE_ACTIONS.includes("sync-window"));
});

test("Settings window (#settings) hides main frame chrome and shows Settings", async () => {
  const { win } = startedSettings();
  await settle();
  assert.ok(win.document.body.classList.contains("settings-window"));
  assert.equal(win.document.querySelector("header.toolbar").hidden, true);
  assert.equal(byId(win, "notice").hidden, true);
  assert.equal(byId(win, "settings-notice").hidden, true);
  assert.equal(byId(win, "empty-prompt").hidden, true);
  assert.equal(byId(win, "workspace").hidden, true);
  assert.equal(byId(win, "settings-done").hidden, true);
  assert.equal(byId(win, "view-settings").hidden, false);
  assert.equal(byId(win, "settings-heading").textContent, "Settings");
  const headings = [...win.document.querySelectorAll("#view-settings h3")].map(
    (h) => h.textContent,
  );
  assert.deepEqual(headings, ["This project", "App", "Config files"]);
  assert.equal(byId(win, "settings-no-project").hidden, false);
  assert.equal(byId(win, "settings-project-controls").hidden, true);
  for (const file of CONFIG_FILES) {
    const key = file.replace(".toml", "");
    assert.equal(byId(win, `config-${key}-open`).disabled, true);
    assert.equal(byId(win, `config-${key}-reveal`).disabled, true);
  }
  assert.equal(byId(win, "token-configure").textContent, "Set TMDb token…");
});

test("Settings window mode is injectable via options.mode", async () => {
  const { win } = started(defaultAnswers(), { mode: "settings" });
  await settle();
  assert.equal(byId(win, "view-settings").hidden, false);
  assert.equal(win.document.querySelector("header.toolbar").hidden, true);
});

test("Settings window updates all sections on window-sync and resets when closed", async () => {
  const { win } = startedSettings();
  await settle();
  win.pageApp.receive({
    event: "window-sync",
    state: {
      folder: FOLDER,
      project: PROJECT,
      inputs: INPUTS,
      token: READY_TOKEN,
    },
  });
  assert.equal(byId(win, "settings-no-project").hidden, true);
  assert.equal(byId(win, "settings-project-controls").hidden, false);
  assert.equal(byId(win, "project-folder").textContent, FOLDER);
  assert.equal(byId(win, "project-lists").textContent, "lists");
  assert.equal(byId(win, "project-excludes").value, "*music*");
  assert.equal(
    byId(win, "token-status").textContent,
    "The TMDb token is configured.",
  );
  assert.equal(
    byId(win, "token-configure").textContent,
    "Update or remove TMDb token…",
  );
  assert.equal(byId(win, "config-rules-open").disabled, false);
  assert.equal(byId(win, "config-overrides-open").disabled, true);
  assert.equal(
    byId(win, "config-overrides-note").textContent,
    OVERRIDES_NOT_CREATED_YET,
  );
  // Closing the project in the main window syncs null folder/project/token.
  win.pageApp.receive({
    event: "window-sync",
    state: { folder: null, project: null, token: null },
  });
  assert.equal(byId(win, "settings-no-project").hidden, false);
  assert.equal(byId(win, "settings-project-controls").hidden, true);
  // App-wide token status is preserved across project close even when token is null.
  assert.equal(
    byId(win, "token-status").textContent,
    "The TMDb token is configured.",
  );
  // Sync with no token property leaves existing token alone; malformed sync is ignored.
  win.pageApp.receive({
    event: "window-sync",
    state: { folder: FOLDER, project: PROJECT, inputs: INPUTS },
  });
  assert.equal(byId(win, "project-folder").textContent, FOLDER);
  assert.equal(byId(win, "config-rules-open").disabled, false);
  // Partial window-sync for the same folder preserves inputs.
  win.pageApp.receive({
    event: "window-sync",
    state: { folder: FOLDER, project: { ...PROJECT, lists: "/lists/updated" } },
  });
  assert.equal(byId(win, "project-lists").textContent, "/lists/updated");
  assert.equal(byId(win, "config-rules-open").disabled, false);
  // Switching to a different folder without inputs resets inputs.
  win.pageApp.receive({
    event: "window-sync",
    state: { folder: "/projects/Other", project: PROJECT },
  });
  assert.equal(byId(win, "config-rules-open").disabled, true);
  win.pageApp.receive({ event: "window-sync", state: null });
  win.pageApp.receive({ event: "window-sync", state: [] });
  win.pageApp.receive({ event: "other" });
  assert.equal(byId(win, "project-folder").textContent, "/projects/Other");
  assert.equal(isWindowSync({ event: "window-sync", state: [] }), false);
});

test("Settings window menu settings refreshes token, focuses target, and syncs back", async () => {
  const answers = defaultAnswers();
  const { win, posted } = startedSettings(answers);
  await settle();
  win.pageApp.receive({
    event: "window-sync",
    state: {
      folder: FOLDER,
      project: { ...PROJECT, lists: null },
      inputs: INPUTS,
      token: MISSING_TOKEN,
    },
  });
  // Track scrollIntoView when present.
  const scrolled = [];
  byId(win, "lists-choose").scrollIntoView = (opts) => scrolled.push(opts);
  win.pageApp.receive({ event: "menu", item: "settings", target: "lists" });
  await settle();
  assert.equal(win.document.activeElement, byId(win, "lists-choose"));
  assert.deepEqual(scrolled, [{ block: "nearest" }]);

  // Excludes target focuses the excludes field.
  win.pageApp.receive({ event: "menu", item: "settings", target: "excludes" });
  await settle();
  assert.equal(win.document.activeElement.id, "project-excludes");

  // Token target focuses token-configure and refreshes token status.
  const held = deferred();
  answers["secret-status"] = () => held.promise;
  win.pageApp.receive({ event: "menu", item: "settings", target: "token" });
  assert.equal(win.document.activeElement, byId(win, "token-configure"));
  held.resolve({ id: "tmdb-token", ...READY_TOKEN });
  await settle();
  assert.equal(win.document.activeElement, byId(win, "token-configure"));
  const syncs = posted.filter((m) => m.action === "sync-window");
  assert.deepEqual(syncs.at(-1).request.state.token, READY_TOKEN);

  // An overtaken token refresh does not re-focus or overwrite.
  const stale = deferred();
  answers["secret-status"] = () => stale.promise;
  win.pageApp.receive({ event: "menu", item: "settings", target: "token" });
  answers["secret-status"] = () => ({ id: "tmdb-token", ...BAD_MODE_TOKEN });
  win.pageApp.receive({ event: "menu", item: "settings" });
  await settle();
  assert.equal(win.document.activeElement, byId(win, "settings-heading"));
  stale.resolve({ id: "tmdb-token", ...MISSING_TOKEN });
  await settle();
  assert.match(
    byId(win, "token-status").textContent,
    /permissions need fixing/,
  );
});

test("Settings window saving lists or excludes sends sync-window back", async () => {
  const answers = defaultAnswers({
    "save-project": (request) =>
      envelope({ project: request.project, inputs: INPUTS }),
  });
  const { win, posted } = startedSettings(answers);
  await settle();
  win.pageApp.receive({
    event: "window-sync",
    state: {
      folder: FOLDER,
      project: { ...PROJECT, lists: null },
      inputs: INPUTS,
      token: MISSING_TOKEN,
    },
  });
  answers["choose-folder"] = () => ({ path: "/lists/chosen" });
  byId(win, "lists-choose").click();
  await settle();
  assert.equal(byId(win, "project-lists").textContent, "/lists/chosen");
  let lastSync = posted.filter((m) => m.action === "sync-window").at(-1);
  assert.equal(lastSync.request.state.folder, FOLDER);
  assert.equal(lastSync.request.state.project.lists, "/lists/chosen");

  byId(win, "project-excludes").value = "*draft*\n";
  byId(win, "excludes-save").click();
  await settle();
  lastSync = posted.filter((m) => m.action === "sync-window").at(-1);
  assert.deepEqual(lastSync.request.state.project.excludes, ["*draft*"]);
  assert.equal(byId(win, "notice-headline").textContent, "Saved the project.");
});

test("Settings window handles save refusal, bridge failure, problem dismiss, and late choose", async () => {
  const held = deferred();
  const answers = defaultAnswers({
    "save-project": () => envelope({}, 2, "project: excludes refused\n"),
    "sync-window": () => ({ error: { kind: "native", detail: "no main" } }),
  });
  const { win, posted } = startedSettings(answers);
  await settle();
  // Swallowed sync-window failure does not show the problem panel.
  assert.equal(byId(win, "problem").hidden, true);

  win.pageApp.receive({
    event: "window-sync",
    state: { folder: FOLDER, project: PROJECT, inputs: INPUTS },
  });
  byId(win, "excludes-save").click();
  await settle();
  assert.equal(
    byId(win, "notice-headline").textContent,
    "Couldn't save the project.",
  );

  answers["save-project"] = () => ({ error: { kind: "busy", detail: "x" } });
  byId(win, "excludes-save").click();
  await settle();
  assert.equal(byId(win, "problem").hidden, false);
  byId(win, "problem-dismiss").click();
  assert.equal(byId(win, "problem").hidden, true);

  // A lists folder chosen after the project closed via window-sync is not saved.
  const beforeSaves = posted.filter((m) => m.action === "save-project").length;
  answers["choose-folder"] = () => held.promise;
  byId(win, "lists-choose").click();
  await settle();
  win.pageApp.receive({
    event: "window-sync",
    state: { folder: null, project: null, token: null },
  });
  held.resolve({ path: "/lists/late" });
  await settle();
  assert.equal(
    posted.filter((m) => m.action === "save-project").length,
    beforeSaves,
  );
});

test("Main window Open Settings sends sync-window and open-settings without hiding workspace", async () => {
  const { win, posted } = await opened(
    defaultAnswers({
      "open-project": () =>
        envelope({
          project: { ...PROJECT, lists: null },
          inputs: INPUTS,
          adopted: true,
        }),
    }),
  );
  assert.equal(byId(win, "view-settings").hidden, true);
  assert.equal(byId(win, "workspace").hidden, false);
  assert.equal(byId(win, "run-start").disabled, true);

  byId(win, "settings-notice-action").click();
  await settle();
  assert.equal(byId(win, "view-settings").hidden, true);
  assert.equal(byId(win, "workspace").hidden, false);
  const tail = posted.slice(-2);
  assert.deepEqual(actions(tail), ["sync-window", "open-settings"]);
  assert.equal(tail[0].request.state.folder, FOLDER);
  assert.deepEqual(tail[1].request, { target: "lists" });

  // Menu settings in main window also opens separate Settings without hiding workspace.
  win.pageApp.receive({ event: "menu", item: "settings" });
  await settle();
  assert.equal(byId(win, "view-settings").hidden, true);
  assert.deepEqual(posted.at(-1).request, { target: null });
});

test("Main window receiving window-sync updates project, token, notice, and Run buttons", async () => {
  const { win, app } = await opened(
    defaultAnswers({
      "open-project": () =>
        envelope({
          project: { ...PROJECT, lists: null },
          inputs: INPUTS,
          adopted: false,
        }),
    }),
  );
  assert.equal(byId(win, "run-start").disabled, true);
  assert.equal(
    byId(win, "settings-notice-headline").textContent,
    "Lists folder isn't set. Set it in Settings.",
  );

  // Sync from Settings setting lists folder enables Survey/Parse and switches notice to token.
  win.pageApp.receive({
    event: "window-sync",
    state: {
      folder: FOLDER,
      project: { ...PROJECT, lists: "/lists/now" },
      inputs: { ...INPUTS, "overrides.toml": "o1" },
      token: MISSING_TOKEN,
    },
  });
  assert.equal(byId(win, "run-start").disabled, false);
  assert.equal(
    byId(win, "settings-notice-headline").textContent,
    "TMDb token isn't set. Set it up in Settings.",
  );

  // Resolve films is still blocked until token is ready.
  byId(win, "nav-resolve-film").click();
  assert.equal(byId(win, "run-start").disabled, true);

  // Sync with mismatched folder does not clobber project, but still updates app-wide token.
  win.pageApp.receive({
    event: "window-sync",
    state: {
      folder: "/other/Project",
      project: { ...PROJECT, lists: null },
      token: READY_TOKEN,
    },
  });
  assert.equal(byId(win, "settings-notice").hidden, true);
  assert.equal(byId(win, "run-start").disabled, false);
  byId(win, "nav-survey").click();
  assert.equal(byId(win, "run-start").disabled, false);

  // Sync with matching folder but null project/null token leaves state and token intact.
  win.pageApp.receive({
    event: "window-sync",
    state: { folder: FOLDER, project: null, token: null },
  });
  assert.deepEqual(app.state.token, READY_TOKEN);
  assert.equal(byId(win, "settings-notice").hidden, true);
  assert.equal(byId(win, "run-start").disabled, false);
  byId(win, "nav-resolve-film").click();
  assert.equal(byId(win, "run-start").disabled, false);
  // Malformed window-sync (null or array state) is ignored.
  win.pageApp.receive({ event: "window-sync", state: null });
  win.pageApp.receive({ event: "window-sync", state: [] });
});

test("Settings window ignores in-flight choose-folder and save-project after project switch", async () => {
  const heldChoose = deferred();
  const heldSave = deferred();
  const answers = defaultAnswers({
    "secret-status": () => ({ error: { kind: "native", detail: "offline" } }),
    "choose-folder": () => heldChoose.promise,
    "save-project": () => heldSave.promise,
  });
  const { win, posted } = startedSettings(answers);
  await settle();
  // Sync while state.token is still null leaves token blank.
  win.pageApp.receive({
    event: "window-sync",
    state: { folder: FOLDER, project: PROJECT, inputs: INPUTS },
  });
  assert.equal(byId(win, "token-status").textContent, "");

  // Switching project while choose-folder is in flight drops the late pick.
  const savesBeforeChoose = posted.filter(
    (m) => m.action === "save-project",
  ).length;
  byId(win, "lists-choose").click();
  await settle();
  win.pageApp.receive({
    event: "window-sync",
    state: {
      folder: "/projects/Other",
      project: { ...PROJECT, lists: "/lists/other" },
      inputs: INPUTS,
    },
  });
  heldChoose.resolve({ path: "/lists/stale" });
  await settle();
  assert.equal(
    posted.filter((m) => m.action === "save-project").length,
    savesBeforeChoose,
  );
  assert.equal(byId(win, "project-lists").textContent, "/lists/other");

  // Switching project while save-project is in flight drops the late reply.
  const syncsBeforeSave = posted.filter(
    (m) => m.action === "sync-window",
  ).length;
  byId(win, "excludes-save").click();
  await settle();
  win.pageApp.receive({
    event: "window-sync",
    state: { folder: null, project: null, token: null },
  });
  heldSave.resolve(envelope({ project: { ...PROJECT, excludes: ["*late*"] } }));
  await settle();
  assert.equal(byId(win, "settings-no-project").hidden, false);
  assert.equal(byId(win, "notice-headline").textContent, "");
  assert.equal(
    posted.filter((m) => m.action === "sync-window").length,
    syncsBeforeSave,
  );
});

test("Main window ignores in-flight save-project after project close", async () => {
  const heldSave = deferred();
  const answers = defaultAnswers({
    "choose-file": () => ({ path: "/x/account.zip" }),
    "save-project": () => heldSave.promise,
  });
  const { win, app, posted } = await opened(answers);
  byId(win, "nav-export-letterboxd").click();
  byId(win, "export-account-choose").click();
  await settle();
  win.pageApp.receive({ event: "menu", item: "close" });
  await settle();
  const syncsAfterClose = posted.filter(
    (m) => m.action === "sync-window",
  ).length;
  heldSave.resolve(
    envelope({ project: { ...PROJECT, account: "/x/account.zip" } }),
  );
  await settle();
  assert.equal(app.state.folder, null);
  assert.equal(app.state.project, null);
  assert.notEqual(
    byId(win, "notice-headline").textContent,
    "Saved the project.",
  );
  assert.equal(
    posted.filter((m) => m.action === "sync-window").length,
    syncsAfterClose,
  );
});

test("Main window swallows sync-window errors cleanly without showing problem panel", async () => {
  const { win } = await opened(
    defaultAnswers({
      "sync-window": () => ({ error: { kind: "native", detail: "closed" } }),
    }),
  );
  assert.equal(byId(win, "problem").hidden, true);
});

test("Settings says an exclude matches the whole path, with an example", () => {
  const { win } = startedSettings();
  const hint = byId(win, "excludes-hint");
  assert.match(hint.textContent, /path from the lists folder/);
  assert.match(hint.textContent, /\*\/music\*\.docx/);
  assert.equal(
    byId(win, "project-excludes").getAttribute("aria-describedby"),
    "excludes-hint",
  );
});
