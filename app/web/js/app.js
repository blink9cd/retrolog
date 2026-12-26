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
import {
  makeMainEventHandler,
  makeViewSwitcher,
  mountProjectRecovery,
  runDoctorAction,
  wireMainControls,
} from "./app_recovery.js";
import { createBridge } from "./bridge.js";
import { makeCalls } from "./calls.js";
import { mountDoctorPanel } from "./doctor_panel.js";
import { findElements } from "./elements.js";
import { mountExportPane } from "./export_pane.js";
import { infoNotice, refusalNotice, warningNotice } from "./notice.js";
import { mountNoticeBar } from "./notice_bar.js";
import { nameProject, showWorkspace } from "./open_state.js";
import { mountReviewPane } from "./review_pane.js";
import { mountRunView } from "./run_view.js";
import {
  TMDB_SECRET_ID,
  runBlockReason,
  settingsNotice,
  tokenFromSecret,
  tokenText,
} from "./settings_pane.js";
import {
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
    (m) => handler.postMessage(m),
    (m) => handleEvent(m),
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

  const emptyState = () => ({
    /** @type {string | null} */ folder: null,
    /** @type {any} */ project: null,
    /** @type {Record<string, any>} */ stages: {},
    /** @type {Record<string, string | null>} */ inputs: {},
    /** @type {Record<string, string[]>} */ rounds: {},
    /** @type {import("./settings_pane.js").TokenStatus | null} */ token: null,
  });
  const state = emptyState();
  const say = (/** @type {string} */ text) => notices.show(infoNotice(text));
  const syncWindow = () => pushWindowSync(call, state, problem);
  /** @type {string | null} */
  let lastSettingsKey = null;

  function applyProject(/** @type {Record<string, any>} */ result) {
    state.project = result.project;
    state.stages = result.stages ?? result.project.stages ?? {};
    state.inputs = result.inputs ?? state.inputs;
    state.rounds = result.rounds ?? state.rounds;
  }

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
  let openings = 0;
  let requests = 0;

  function openSettings(
    /** @type {import("./settings_pane.js").FocusTarget | null} */ target = null,
  ) {
    syncWindow();
    ask("open-settings", { target: target ?? null });
  }

  /** Update token state from `secret-status` or `open-secret-sheet`. */
  async function queryToken(
    /** @type {string} */ action,
    /** @type {boolean} */ rerender,
  ) {
    const mine = openings;
    const reply = await ask(action, { id: TMDB_SECRET_ID });
    if (reply === null || mine !== openings) {
      return null;
    }
    state.token = tokenFromSecret(reply);
    syncSettingsNotice();
    syncWindow();
    if (rerender) {
      renderStages();
    }
    return tokenText(state.token);
  }

  let excludeQueue = Promise.resolve();

  const exclude = (/** @type {string} */ pattern) => {
    const [target, mine] = [state.folder, openings];
    return (excludeQueue = excludeQueue.then(async () => {
      const proj = state.project;
      if (
        mine === openings &&
        state.folder === target &&
        proj !== null &&
        !proj.excludes.includes(pattern)
      ) {
        await saveProject({ ...proj, excludes: [...proj.excludes, pattern] });
      }
    }));
  };

  let lastAttemptedFolder = /** @type {string | null} */ (null);
  const recovery = mountProjectRecovery(doc, els.problemActions, {
    ask,
    openProject: (folder) => openFolder("open-project", folder),
    say,
    refuse,
  });
  const doctorPanel = mountDoctorPanel(doc, els.doctor, {
    ask,
    folder: () => state.folder ?? lastAttemptedFolder,
    refuse,
    onAction: (action) =>
      runDoctorAction(action, {
        folder: () => state.folder ?? lastAttemptedFolder,
        ask,
        openSettings,
        configureToken: () => queryToken("open-secret-sheet", true),
        showExport: (service) => showView("export", service),
        rerunDoctor: () => doctorPanel.run("doctor"),
        refuse,
        say,
      }),
  });

  const now = options.now ?? (() => Date.now());
  const runView = mountRunView(doc, els.run, {
    call,
    ask,
    folder: () => state.folder,
    excludes: () => state.project.excludes,
    exclude,
    openSettings: (target) =>
      openSettings(/** @type {any} */ (target ?? "excludes")),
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
    checkToken: () => queryToken("secret-status", false),
    configureToken: () => queryToken("open-secret-sheet", true),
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
    openOverrides: () => openSettings("overrides"),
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

  const showView = makeViewSwitcher(els, {
    run: runView,
    review: reviewPane,
    export: exportPane,
  });

  function leavePanes() {
    reviewPane.reset();
    exportPane.reset();
  }
  async function stopAll() {
    await runView.stop();
    await exportPane.stop();
    await reviewPane.stop();
  }
  async function openFolder(
    /** @type {string} */ action,
    /** @type {string} */ folder,
  ) {
    const asked = ++requests;
    await stopAll();
    const reply = await ask(action, { folder });
    if (reply === null || asked !== requests) {
      return;
    }
    if (reply.exit !== 0) {
      refuse(action, reply.report);
      if (action === "open-project") {
        lastAttemptedFolder = folder;
        const text = String(reply.report ?? "");
        const notProject = text.includes("is not a retrolog project");
        if (!notProject && /too large|no room|project\.json/.test(text)) {
          problem(text.trim());
          recovery.offerForOpenFailure(folder, text);
        }
      }
      return;
    }
    recovery.clear();
    lastAttemptedFolder = null;
    els.problem.hidden = true;
    const mine = ++openings;
    const current = () => mine === openings;
    runView.reset();
    setRunning(false);
    state.rounds = {};
    leavePanes();
    state.folder = folder;
    state.inputs = {};
    state.token = null;
    applyProject(reply.result);
    nameProject(els, folder);
    const tokenReply = await ask("secret-status", { id: TMDB_SECRET_ID });
    if (!current()) {
      return;
    }
    if (tokenReply !== null) {
      state.token = tokenFromSecret(tokenReply);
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
    lastAttemptedFolder = null;
    recovery.clear();
    await stopAll();
    runView.reset();
    setRunning(false);
    Object.assign(state, emptyState());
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
    doctor: (/** @type {any} */ message) =>
      doctorPanel.run(
        typeof message.target === "string" && message.target
          ? message.target
          : "doctor",
      ),
    "open-recent": (/** @type {any} */ message) =>
      openFolder("open-project", String(message.path)),
  };

  handleEvent = makeMainEventHandler(MENU, {
    onSync: (incoming) => {
      mergeMainSync(state, incoming);
      syncSettingsNotice();
      renderStages();
    },
    onRecentMissing: (path) =>
      notices.show(warningNotice(`The project ${path} is no longer there.`)),
  });
  win.pageApp = { receive: bridge.receive };

  wireMainControls(els, {
    chooseProject,
    clearRecovery: () => recovery.clear(),
    showView,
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
