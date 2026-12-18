// The controller: opening and closing projects, the menu's events, the
// backend chain, the stage sidebar's outcomes and stale marks, and a run
// left behind when its project closes.
import assert from "node:assert/strict";
import test from "node:test";

import { NATIVE_ACTIONS } from "../js/calls.js";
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
} from "./dom_helpers.mjs";

const stageState = (win, stage) =>
  win.document.querySelector(`#nav-${stage} .stage-state`).textContent;
const staleShown = (win, stage) =>
  !win.document.querySelector(`#nav-${stage} .stale-mark`).hidden;

test("the native actions skip the backend chain", () => {
  assert.ok(NATIVE_ACTIONS.includes("cancel"));
  assert.ok(NATIVE_ACTIONS.includes("confirm"));
  assert.ok(NATIVE_ACTIONS.includes("open-file"));
});

test("open project checks the token, shows Survey, and joins Open Recent", async () => {
  const { win, posted } = await opened();
  assert.deepEqual(actions(posted), [
    "choose-folder",
    "open-project",
    "token-status",
    "sync-window",
    "open-recent",
  ]);
  assert.equal(byId(win, "project-name").textContent, "Sample");
  assert.equal(byId(win, "notice-headline").textContent, "Opened Sample.");
  assert.equal(byId(win, "workspace").hasAttribute("inert"), false);
  assert.equal(byId(win, "view-run").hidden, false);
  assert.equal(byId(win, "run-heading").textContent, "Survey");
  assert.ok(byId(win, "nav-survey").hasAttribute("aria-current"));
});

test("New project creates the project in the chosen folder", async () => {
  const { win, posted } = started();
  byId(win, "project-new").click();
  await settle();
  assert.deepEqual(posted[1].request, { folder: FOLDER });
  assert.equal(posted[1].action, "new-project");
  assert.equal(byId(win, "notice-headline").textContent, "Created Sample.");
});

test("a refused folder is named and nothing opens", async () => {
  const { win } = await opened(
    defaultAnswers({
      "open-project": () => envelope({}, 2, "/x is not a retrolog project\n"),
    }),
  );
  assert.equal(
    byId(win, "notice-headline").textContent,
    "That folder isn't a Retrolog project.",
  );
  assert.match(byId(win, "notice-detail").textContent, /not the lists folder/);
  assert.ok(byId(win, "notice").classList.contains("notice-refusal"));
  assert.equal(byId(win, "project-name").textContent, "No project open");
  assert.ok(byId(win, "workspace").hasAttribute("inert"));
  // A refused first Open leaves the prompt up and every pane hidden.
  assert.equal(byId(win, "workspace").hidden, true);
  assert.equal(byId(win, "empty-prompt").hidden, false);
});

test("any other refused Open names the action, its reason shortened", async () => {
  const { win } = await opened(
    defaultAnswers({
      "open-project": () =>
        envelope({}, 2, "/Users/<ann>/x is inside a git work tree\n"),
    }),
  );
  assert.equal(
    byId(win, "notice-headline").textContent,
    "Couldn't open that folder.",
  );
  assert.equal(
    byId(win, "notice-detail").textContent,
    "~/x is inside a git work tree",
  );
});

test("with no project open, one prompt shows and no pane is reachable", async () => {
  const { win } = started();
  assert.equal(byId(win, "workspace").hidden, true);
  assert.equal(byId(win, "empty-prompt").hidden, false);
  assert.equal(
    byId(win, "empty-heading").textContent,
    "Open a project folder, or start a new one.",
  );
  assert.equal(byId(win, "notice").hidden, true);
  assert.equal(byId(win, "project-name").hasAttribute("title"), false);
});

test("the prompt's buttons open and start a project", async () => {
  const { win, posted } = started();
  byId(win, "empty-open").click();
  await settle();
  assert.equal(actions(posted)[1], "open-project");
  assert.equal(byId(win, "empty-prompt").hidden, true);
  assert.equal(byId(win, "workspace").hidden, false);
  win.pageApp.receive({ event: "menu", item: "close" });
  await settle();
  assert.equal(byId(win, "empty-prompt").hidden, false);
  assert.equal(byId(win, "workspace").hidden, true);
  byId(win, "empty-new").click();
  await settle();
  assert.ok(actions(posted).includes("new-project"));
  assert.equal(byId(win, "workspace").hidden, false);
});

test("the header names the open folder, its full path as the tooltip", async () => {
  const answers = defaultAnswers({
    "choose-folder": () => ({ path: "/Users/<ann>/media_retrolog" }),
  });
  const { win } = await opened(answers);
  const name = byId(win, "project-name");
  assert.equal(name.textContent, "media_retrolog");
  assert.equal(name.title, "~/media_retrolog");
  win.pageApp.receive({ event: "menu", item: "close" });
  await settle();
  assert.equal(name.textContent, "No project open");
  assert.equal(name.hasAttribute("title"), false);
});

test("a dismissed or failed chooser opens nothing", async () => {
  const answers = defaultAnswers({ "choose-folder": () => ({ path: null }) });
  const { win, posted } = await opened(answers);
  assert.deepEqual(actions(posted), ["choose-folder"]);
  answers["choose-folder"] = () => ({ path: FOLDER });
  answers["open-project"] = () => ({ error: { kind: "busy", detail: "x" } });
  byId(win, "project-open").click();
  await settle();
  assert.equal(
    byId(win, "problem-text").textContent,
    "open-project failed (busy): x",
  );
  assert.equal(byId(win, "project-name").textContent, "No project open");
});

test("the menu: new, open, close, Open Recent, and a missing folder", async () => {
  const { win, posted } = started();
  win.pageApp.receive({ event: "menu", item: "new" });
  await settle();
  assert.equal(actions(posted)[1], "new-project");
  win.pageApp.receive({ event: "menu", item: "close" });
  await settle();
  assert.equal(byId(win, "project-name").textContent, "No project open");
  win.pageApp.receive({ event: "menu", item: "open" });
  await settle();
  assert.equal(byId(win, "notice-headline").textContent, "Opened Sample.");
  win.pageApp.receive({
    event: "menu",
    item: "open-recent",
    path: "/r/Recent",
  });
  await settle();
  assert.equal(byId(win, "project-name").textContent, "Recent");
  win.pageApp.receive({ event: "recent-missing", path: "/home/<ann>/Gone" });
  assert.equal(
    byId(win, "notice-headline").textContent,
    "The project ~/Gone is no longer there.",
  );
  assert.ok(byId(win, "notice").classList.contains("notice-warning"));
  const before = posted.length;
  win.pageApp.receive({ event: "menu", item: "export-svg" });
  win.pageApp.receive({ event: "other" });
  await settle();
  assert.equal(posted.length, before);
});

test("an open overtaken by Close does not show its project", async () => {
  const held = deferred();
  const answers = defaultAnswers({ "token-status": () => held.promise });
  const { win } = started(answers);
  byId(win, "project-open").click();
  await settle();
  win.pageApp.receive({ event: "menu", item: "close" });
  await settle();
  held.resolve(envelope({ present: true, mode_ok: true, reason: null }));
  await settle();
  assert.ok(byId(win, "workspace").hasAttribute("inert"));
  assert.equal(byId(win, "workspace").hidden, true);
  assert.equal(byId(win, "notice-headline").textContent, "");
});

test("backend actions wait their turn; a failed one frees the chain", async () => {
  const held = deferred();
  const answers = defaultAnswers({
    "command-line": () => held.promise,
    "save-project": (request) => envelope({ project: request.project }),
  });
  const { win, posted, app } = await opened(answers);
  byId(win, "run-copy").click();
  app.ask("save-project", { folder: FOLDER, project: PROJECT });
  await settle();
  assert.equal(actions(posted).at(-1), "command-line");
  // A native action is not held behind it.
  app.ask("open-file", { path: `${FOLDER}/rules.toml` });
  await settle();
  assert.equal(actions(posted).at(-1), "open-file");
  held.resolve({ error: { kind: "backend", detail: "x" } });
  await settle();
  assert.ok(actions(posted).includes("save-project"));
});

test("a call the bridge itself refuses is not a bridge error", async () => {
  const { app } = started();
  await assert.rejects(app.ask("", {}), TypeError);
});

test("the sidebar shows each stage's outcome and its stale mark", async () => {
  const at = (minute) => `2026-12-15T10:0${minute}:00Z`;
  const stages = {
    parse: { outcome: "clean", at: at(5), inputs: "old-rules" },
    "resolve-book": { outcome: "written-with-items", at: at(6), inputs: null },
  };
  const { win } = await opened(
    defaultAnswers({
      "open-project": () =>
        envelope({
          project: { ...PROJECT, stages },
          inputs: { "rules.toml": "r1" },
        }),
    }),
  );
  assert.equal(stageState(win, "parse"), "Clean");
  assert.equal(stageState(win, "resolve-book"), "Written, with review items");
  assert.equal(stageState(win, "survey"), "Not run");
  assert.ok(staleShown(win, "parse"));
  assert.ok(staleShown(win, "resolve-book"));
  assert.ok(!staleShown(win, "survey"));
  byId(win, "nav-parse").click();
  assert.match(
    byId(win, "run-last").textContent,
    /Stale: an input changed since/,
  );
});

test("a reply with no stages anywhere shows every stage as not run", async () => {
  const { win } = await opened(
    defaultAnswers({
      "open-project": () =>
        envelope({ project: { schema: 1, lists: null, excludes: [] } }),
    }),
  );
  assert.equal(stageState(win, "parse"), "Not run");
});

test("a refresh dropped by the bridge, refused, or for a closed project changes nothing", async () => {
  const answers = defaultAnswers({
    "run-survey": () => envelope({ outcome: "clean" }),
  });
  const { win } = await opened(answers);
  const runSurvey = async () => {
    byId(win, "nav-survey").click();
    byId(win, "run-start").click();
    await settle();
  };
  answers["open-project"] = () => ({ error: { kind: "backend", detail: "x" } });
  await runSurvey();
  answers["open-project"] = () => envelope({}, 2, "gone\n");
  await runSurvey();
  const held = deferred();
  answers["open-project"] = () => held.promise;
  await runSurvey();
  win.pageApp.receive({ event: "menu", item: "close" });
  await settle();
  held.resolve(
    envelope({
      project: {
        ...PROJECT,
        stages: { survey: { outcome: "clean", at: "x" } },
      },
    }),
  );
  await settle();
  assert.equal(stageState(win, "survey"), "Not run");
});

test("Close during a run stops it, and its late answer shows nothing", async () => {
  const held = deferred();
  const answers = defaultAnswers({ "run-parse": () => held.promise });
  const { win, posted } = await opened(answers);
  byId(win, "nav-parse").click();
  byId(win, "run-start").click();
  await settle();
  win.pageApp.receive({ event: "menu", item: "close" });
  await settle();
  assert.ok(actions(posted).includes("cancel"));
  held.resolve({ error: { kind: "canceled", detail: "stopped" } });
  await settle();
  assert.equal(byId(win, "run-outcome").textContent, "");
  assert.equal(byId(win, "run-start").disabled, false);
  // No project open after Close, so project settings controls stay disabled.
  assert.equal(byId(win, "excludes-save").disabled, true);
});

test("the window's own clock and timers time a run", async () => {
  const answers = defaultAnswers({
    "run-survey": () => envelope({ outcome: "clean" }),
  });
  const { win } = await opened(answers, { now: undefined, timers: undefined });
  byId(win, "nav-survey").click();
  byId(win, "run-start").click();
  assert.equal(byId(win, "run-elapsed").textContent, "0:00");
  await settle();
  assert.equal(byId(win, "run-outcome").textContent, "Clean");
});

test("a click in the sidebar off any button changes no view", async () => {
  const { win } = await opened();
  byId(win, "nav-parse").click();
  win.document.querySelector(".nav-heading").click();
  assert.equal(byId(win, "view-run").hidden, false);
  assert.equal(byId(win, "run-heading").textContent, "Parse");
});

test("an open overtaken by Close writes nothing, even after its reply", async () => {
  const held = deferred();
  const answers = defaultAnswers({ "open-project": () => held.promise });
  const { win, app, posted } = started(answers);
  byId(win, "project-open").click();
  await settle();
  win.pageApp.receive({ event: "menu", item: "close" });
  await settle();
  held.resolve(
    envelope({ project: PROJECT, stages: {}, inputs: INPUTS, adopted: false }),
  );
  await settle();
  assert.equal(byId(win, "project-name").textContent, "No project open");
  assert.equal(app.state.folder, null);
  assert.equal(byId(win, "project-folder").textContent, "");
  assert.ok(!actions(posted).includes("token-status"));
});

test("a refused Open stops the run but keeps the open project", async () => {
  const held = deferred();
  const answers = defaultAnswers({ "run-parse": () => held.promise });
  const { win, app, posted } = await opened(answers);
  byId(win, "nav-parse").click();
  byId(win, "run-start").click();
  await settle();
  answers["choose-folder"] = () => ({ path: "/elsewhere/Nope" });
  answers["open-project"] = () =>
    envelope({}, 2, "/elsewhere/Nope is not a retrolog project\n");
  byId(win, "project-open").click();
  await settle();
  // The folder cannot be checked while the run holds the backend: Stop first.
  assert.equal(actions(posted).at(-1), "cancel");
  held.resolve({ error: { kind: "canceled", detail: "stopped" } });
  await settle();
  assert.equal(
    byId(win, "notice-headline").textContent,
    "That folder isn't a Retrolog project.",
  );
  // The open project stays shown.
  assert.equal(byId(win, "workspace").hidden, false);
  assert.equal(app.state.folder, FOLDER);
  assert.equal(byId(win, "project-name").textContent, "Sample");
  assert.equal(byId(win, "run-outcome").textContent, "Stopped");
  assert.equal(byId(win, "run-start").disabled, false);
});

test("a reply without input hashes keeps the last ones known, and saveProject handles errors", async () => {
  const stages = {
    parse: { outcome: "clean", at: "2026-12-15T10:00:00Z", inputs: "old" },
  };
  const answers = defaultAnswers({
    "choose-file": () => ({ path: "/x/account.zip" }),
    "open-project": () =>
      envelope({
        project: { ...PROJECT, stages },
        inputs: { "rules.toml": "new" },
      }),
    "save-project": (request) =>
      envelope({ project: { ...request.project, stages } }),
  });
  const { win, app } = await opened(answers);
  assert.ok(staleShown(win, "parse"));
  byId(win, "nav-export-letterboxd").click();
  byId(win, "export-account-choose").click();
  await settle();
  assert.deepEqual(app.state.inputs, { "rules.toml": "new" });
  assert.ok(staleShown(win, "parse"));
  assert.equal(byId(win, "notice-headline").textContent, "Saved the project.");
  answers["save-project"] = () => envelope({}, 2, "project: refused\n");
  byId(win, "export-account-choose").click();
  await settle();
  assert.equal(
    byId(win, "notice-headline").textContent,
    "Couldn't save the project.",
  );
  answers["save-project"] = () => ({ error: { kind: "busy", detail: "x" } });
  byId(win, "export-account-choose").click();
  await settle();
  assert.match(byId(win, "problem-text").textContent, /save-project failed/);
});

test("a new project does not inherit the last project's hashes", async () => {
  const answers = defaultAnswers({
    "new-project": () => envelope({ project: PROJECT }),
  });
  const { win, app } = await opened(answers);
  answers["choose-folder"] = () => ({ path: "/projects/Fresh" });
  byId(win, "project-new").click();
  await settle();
  assert.deepEqual(app.state.inputs, {});
});

test("a token status answered after its project closed is not shown", async () => {
  const held = deferred();
  const answers = defaultAnswers({ "token-status": () => held.promise });
  const { win } = started(answers);
  byId(win, "project-open").click();
  await settle();
  win.pageApp.receive({ event: "menu", item: "close" });
  await settle();
  held.resolve(envelope({ present: false, mode_ok: false, reason: null }));
  await settle();
  assert.equal(byId(win, "token-status").textContent, "");
});

test("a token status for a film refusal answered after Close is not shown", async () => {
  const held = deferred();
  const answers = defaultAnswers({
    "token-status": () =>
      envelope({ present: true, mode_ok: true, reason: null }),
    "run-resolve": () =>
      envelope(
        { exit: 2, outcome: "refused" },
        2,
        "resolve's film run needs the TMDb token file ~/.config/retrolog/tmdb.env: there is no token file.\n",
      ),
  });
  const { win } = await opened(answers);
  answers["token-status"] = () => held.promise;
  byId(win, "nav-resolve-film").click();
  byId(win, "run-start").click();
  await settle();
  win.pageApp.receive({ event: "menu", item: "close" });
  await settle();
  held.resolve(envelope({ present: false, mode_ok: false, reason: null }));
  await settle();
  assert.equal(byId(win, "token-status").textContent, "");
  assert.equal(byId(win, "token-setup").hidden, true);
  assert.equal(byId(win, "run-token").hidden, true);
});
