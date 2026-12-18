// app.js: the page's controller, wiring the panes to the project and the bridge.
//
// The page runs in the app's WKWebView (`window.webkit.messageHandlers.pageApp`
// and `window.pageApp.receive(json)`). Without that handler it warns and stays
// inert. One project is open at a time: its folder, `project.json` settings,
// recorded stages, TOML input hashes, and round lists. Backend actions go one
// at a time (calls.js); native actions skip the wait. Settings runs in its own
// window (`index.html#settings`, wired by `settings_window.js`) and stays in
// sync with the main window over `sync-window` / `window-sync`. Review mounts
// `RetrologReview` (vendor/); Export holds the handover.
import { createBridge } from "./bridge.js";
import { makeCalls } from "./calls.js";
import { findElements } from "./elements.js";
import { mountExportPane } from "./export_pane.js";
import { infoNotice, refusalNotice, warningNotice } from "./notice.js";
import { mountNoticeBar } from "./notice_bar.js";
import { nameProject, showWorkspace } from "./open_state.js";
import { mountReviewPane } from "./review_pane.js";
import { mountRunView } from "./run_view.js";
import { runBlockReason, settingsNotice, tokenText } from "./settings_pane.js";
import {
  isWindowSync,
  mergeMainSync,
  pushWindowSync,
  startSettingsWindow,
} from "./settings_window.js";
import { renderSidebar } from "./sidebar.js";
import { staleStages } from "./stages.js";
import { folderName } from "./text.js";

const NO_BRIDGE = warningNotice(
  "The app's backend isn't connected.",
  "This page runs inside the Retrolog app, which was not found.",
);

/**
 * @typedef {{
 *   now?: () => number,
 *   timers?: import("./run_view.js").RunDeps["timers"],
 *   clipboard?: {writeText: (text: string) => Promise<void>},
 *   delay?: import("./review_pane.js").Delay,
 *   mode?: "main" | "settings",
 * }} Options
 */

/**
 * Start the page against the shell's bridge. Returns the controller, or null
 * when the page is not inside the app. `options` replaces the window's clock,
 * timers, clipboard, and the review's autosave delay, for tests.
 * @param {Document} doc
 * @param {Window & {webkit?: any, pageApp?: any, RetrologReview?: any}} win
 * @param {Options} [options]
 */
export function startApp(doc, win, options = {}) {
  const els = findElements(doc);
  const notices = mountNoticeBar(els.noticeBar);
  const settingsNotices = mountNoticeBar(els.settingsNotice);
  const handler = win.webkit?.messageHandlers?.pageApp;
  if (handler === undefined) {
    notices.show(NO_BRIDGE);
    return null;
  }
  /** Show a backend refusal of `action` in the notice bar. */
  const refuse = (
    /** @type {string} */ action,
    /** @type {unknown} */ report,
  ) => notices.show(refusalNotice(action, report));
  const problem = (/** @type {string} */ text) => {
    els.problemText.textContent = text;
    els.problem.hidden = false;
  };

  /** @type {(message: Record<string, any>) => void} */
  let handleEvent;
  const bridge = createBridge(
    (message) => handler.postMessage(message),
    (message) => handleEvent(message),
  );
  const { call, ask, copy } = makeCalls(bridge, {
    problem,
    notify: notices.show,
    clipboard: () => options.clipboard ?? win.navigator.clipboard,
  });

  const mode =
    options.mode ?? (win.location?.hash === "#settings" ? "settings" : "main");
  if (mode === "settings") {
    const settingsWin = startSettingsWindow(doc, els, {
      call,
      ask,
      copy,
      notices,
      settingsNotices,
      refuse,
    });
    handleEvent = settingsWin.onEvent;
    win.pageApp = { receive: bridge.receive };
    return settingsWin;
  }

  const state = {
    /** @type {string | null} */ folder: null,
    /** @type {any} */ project: null,
    /** @type {Record<string, any>} */ stages: {},
    /** @type {Record<string, string | null>} */ inputs: {},
    /** @type {Record<string, string[]>} */ rounds: {},
    /** @type {import("./settings_pane.js").TokenStatus | null} */ token: null,
  };
  const say = (/** @type {string} */ text) => notices.show(infoNotice(text));

  const syncWindow = () => pushWindowSync(call, state);

  /** @type {string | null} */
  let lastSettingsKey = null;

  /**
   * Take a reply's project, its stages, its input hashes, and its round
   * lists. A reply that omits the hashes or the lists leaves the last ones
   * known, so no stale mark is lost.
   */
  function applyProject(/** @type {Record<string, any>} */ result) {
    state.project = result.project;
    state.stages = result.stages ?? result.project.stages ?? {};
    state.inputs = result.inputs ?? state.inputs;
    state.rounds = result.rounds ?? state.rounds;
  }

  /** Sync the persistent settings notice whenever its state changes. */
  function syncSettingsNotice() {
    const next = settingsNotice(
      state.folder === null ? null : state.project,
      state.token,
      (target) => openSettings(target),
    );
    const key = next?.key ?? null;
    if (key === lastSettingsKey) {
      return;
    }
    lastSettingsKey = key;
    if (next === null) {
      settingsNotices.clear();
    } else {
      settingsNotices.show(next.notice);
    }
  }

  function renderStages() {
    renderSidebar(els.nav, {
      stages: state.stages,
      stale: staleStages({ stages: state.stages, inputs: state.inputs }),
      summary: (stage) =>
        stage.startsWith("export-")
          ? exportPane.summary(stage)
          : runView.summary(stage),
      undecided: (stage) => runView.undecided(stage),
    });
    runView.render();
    exportPane.render();
  }

  /** Read the open project again: its stages and input hashes moved. */
  async function refresh() {
    const folder = state.folder;
    const reply = await ask("open-project", { folder });
    if (reply !== null && reply.exit === 0 && folder === state.folder) {
      applyProject(reply.result);
      syncSettingsNotice();
      renderStages();
    }
  }

  /** @param {any} project */
  async function saveProject(project) {
    const folder = state.folder;
    const reply = await ask("save-project", { folder, project });
    if (reply === null || folder !== state.folder) {
      return;
    }
    if (reply.exit !== 0) {
      refuse("save-project", reply.report);
      return;
    }
    applyProject(reply.result);
    say("Saved the project.");
    syncSettingsNotice();
    renderStages();
    syncWindow();
  }

  /** Take a run's project from its reply, or read it again, and redraw. */
  async function afterRun(/** @type {any} */ reply) {
    if (reply?.result?.project === undefined) {
      await refresh();
    } else {
      applyProject(reply.result);
    }
    syncSettingsNotice();
    renderStages();
    syncWindow();
  }

  /** @type {(running: boolean) => void} */
  const setRunning = () => undefined;

  // `openings` bumps on accepted opens and closes; `requests` on each open/close.
  let openings = 0;
  let requests = 0;

  /**
   * Sync current state and ask the shell to bring the Settings window to front.
   * @param {import("./settings_pane.js").FocusTarget | null} [target]
   */
  function openSettings(target = null) {
    syncWindow();
    ask("open-settings", { target: target ?? null });
  }

  /**
   * Ask for the token file's status and store it, unless overtaken.
   * @param {() => boolean} current
   */
  async function refreshToken(current) {
    const reply = await ask("token-status", {});
    if (reply !== null && current()) {
      state.token = reply.result;
    }
  }

  // The clock the run timer and every readable time read.
  const now = options.now ?? (() => Date.now());
  const runView = mountRunView(doc, els.run, {
    call,
    ask,
    folder: () => state.folder,
    record: (stage) => state.stages[stage],
    isStale: (stage) =>
      staleStages({ stages: state.stages, inputs: state.inputs }).has(stage),
    blockReason: (stage) =>
      runBlockReason(
        stage,
        state.folder === null ? null : state.project,
        state.token,
      ),
    setRunning,
    afterRun,
    problem,
    refuse,
    copy,
    checkToken: async () => {
      // A Close or another Open while this was asked leaves the pane reset:
      // the old project's answer writes nothing into it.
      const mine = openings;
      const reply = await ask("token-status", {});
      if (reply === null || mine !== openings) {
        return null;
      }
      state.token = reply.result;
      syncSettingsNotice();
      syncWindow();
      return tokenText(reply.result);
    },
    now,
    timers: options.timers ?? {
      setInterval: (fn, ms) => win.setInterval(fn, ms),
      clearInterval: (handle) => win.clearInterval(handle),
    },
  });

  const reviewPane = mountReviewPane(els.review, {
    ask,
    folder: () => state.folder,
    review: () => win.RetrologReview,
    delay: options.delay ?? {
      set: (fn, ms) => win.setTimeout(fn, ms),
      clear: (handle) => win.clearTimeout(handle),
    },
    afterApply: (result) => {
      // The apply changed overrides.toml, so the resolves that read it go stale
      // and overrides.toml becomes available in Settings -> Config files.
      state.inputs = result.inputs ?? state.inputs;
      renderStages();
      syncWindow();
    },
    showRun: (stage) => showView("run", stage),
    copy,
  });
  const exportPane = mountExportPane(doc, els.export, {
    call,
    ask,
    folder: () => state.folder,
    project: () => state.project,
    saveProject,
    generation: () => openings,
    rounds: () => state.rounds,
    record: (/** @type {string} */ stage) => state.stages[stage],
    isStale: (/** @type {string} */ stage) =>
      staleStages({ stages: state.stages, inputs: state.inputs }).has(stage),
    setRunning,
    afterRun,
    problem,
    refuse,
    copy,
    now,
  });

  /** Each view's sidebar button id, by its key. */
  const NAV_IDS = {
    run: (/** @type {string} */ key) => `nav-${key}`,
    review: (/** @type {string} */ key) => `nav-review-${key}`,
    export: (/** @type {string} */ key) => `nav-export-${key}`,
  };

  /**
   * Show one main view: "run" with a stage, "review" with a medium, or
   * "export" with a service.
   * @param {keyof typeof NAV_IDS} view
   * @param {string} key
   */
  function showView(view, key) {
    for (const [name, section] of Object.entries(els.views)) {
      section.hidden = name !== view;
    }
    const id = NAV_IDS[view](key);
    for (const button of els.nav.querySelectorAll("button")) {
      button.toggleAttribute("aria-current", button.id === id);
    }
    if (view === "run") {
      runView.show(key);
    } else if (view === "review") {
      reviewPane.show(key);
    } else {
      exportPane.show(key);
    }
  }

  function leavePanes() {
    reviewPane.reset();
    exportPane.reset();
  }
  async function stopAll() {
    await runView.stop();
    await exportPane.stop();
    await reviewPane.stop();
  }
  async function leaveRun() {
    await stopAll();
    runView.reset();
    setRunning(false);
  }

  /**
   * Run `action` ("new-project" or "open-project") on `folder` and show it.
   * @param {string} action
   * @param {string} folder
   */
  async function openFolder(action, folder) {
    const asked = ++requests;
    // The shell runs one backend action at a time, so a run in flight would
    // hold the folder's check for as long as it runs (resolve, up to an hour):
    // the run is stopped first. A folder then refused leaves the open project
    // as it was, its run shown as stopped; only an accepted one replaces it.
    await stopAll();
    const reply = await ask(action, { folder });
    if (reply === null || asked !== requests) {
      return;
    }
    if (reply.exit !== 0) {
      refuse(action, reply.report);
      return;
    }
    const mine = ++openings;
    const current = () => mine === openings;
    runView.reset();
    setRunning(false);
    // Cleared before the panes are left: their reset lists the rounds again,
    // and must not list the last project's.
    state.rounds = {};
    leavePanes();
    state.folder = folder;
    state.inputs = {};
    state.token = null;
    applyProject(reply.result);
    nameProject(els, folder);
    await refreshToken(current);
    if (!current()) {
      return;
    }
    showWorkspace(els, true);
    showView("run", "survey");
    lastSettingsKey = null;
    syncSettingsNotice();
    renderStages();
    syncWindow();
    // The shell keeps Open Recent; an opened project joins it.
    ask("open-recent", { path: folder });
    const verb =
      action === "new-project"
        ? "Created"
        : reply.result.adopted
          ? "Adopted"
          : "Opened";
    say(`${verb} ${folderName(folder)}.`);
  }

  /** @param {string} action */
  async function chooseProject(action) {
    const chosen = await ask("choose-folder", {});
    if (chosen !== null && chosen.path !== null) {
      await openFolder(action, chosen.path);
    }
  }

  async function closeProject() {
    requests += 1;
    openings += 1;
    await leaveRun();
    Object.assign(state, {
      folder: null,
      project: null,
      stages: {},
      inputs: {},
      rounds: {},
      token: null,
    });
    lastSettingsKey = null;
    settingsNotices.clear();
    leavePanes();
    nameProject(els, null);
    showWorkspace(els, false);
    showView("run", "survey");
    renderStages();
    syncWindow();
  }

  /** What each menu item does; open-recent carries the folder chosen. */
  const MENU = {
    new: () => chooseProject("new-project"),
    open: () => chooseProject("open-project"),
    close: () => closeProject(),
    settings: (/** @type {any} */ message) => openSettings(message.target),
    "open-recent": (/** @type {any} */ message) =>
      openFolder("open-project", String(message.path)),
  };

  /** The shell's menu items and its notices. @param {Record<string, any>} message */
  function onEvent(message) {
    if (isWindowSync(message)) {
      mergeMainSync(state, message.state);
      syncSettingsNotice();
      renderStages();
    } else if (message.event === "recent-missing") {
      notices.show(
        warningNotice(`The project ${message.path} is no longer there.`),
      );
    } else if (message.event === "menu" && Object.hasOwn(MENU, message.item)) {
      MENU[/** @type {keyof typeof MENU} */ (message.item)](message);
    }
  }
  handleEvent = onEvent;
  win.pageApp = { receive: bridge.receive };

  // The header's buttons and the no-project prompt's do the same.
  for (const button of [els.newProject, els.emptyNew]) {
    button.addEventListener("click", () => chooseProject("new-project"));
  }
  for (const button of [els.openProject, els.emptyOpen]) {
    button.addEventListener("click", () => chooseProject("open-project"));
  }
  els.problemDismiss.addEventListener("click", () => {
    els.problem.hidden = true;
  });
  els.nav.addEventListener("click", (event) => {
    const button = /** @type {HTMLElement} */ (event.target).closest("button");
    if (button?.dataset.stage !== undefined) {
      showView("run", button.dataset.stage);
    } else if (button?.dataset.review !== undefined) {
      showView("review", button.dataset.review);
    } else if (button?.dataset.export !== undefined) {
      showView("export", button.dataset.export);
    }
  });
  renderStages();

  return {
    state,
    call,
    ask,
    say,
    showView,
    openSettings,
    runView,
    reviewPane,
    exportPane,
  };
}
