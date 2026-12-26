// settings_window.js: controller for the separate macOS Settings window
// (`index.html#settings`).
//
// Hides the main workspace chrome, shows `#view-settings` filling the window,
// stays in sync with the main window through `window-sync` events and the
// native `sync-window` action, and handles `menu` `"settings"` target jumps.
import { infoNotice } from "./notice.js";
import { mountSettingsPane } from "./settings_pane.js";

/** Benign `sync-window` errors when the peer window is not open yet. */
const BENIGN_SYNC_ERRORS =
  /^(?:no main(?: window)?|no (?:peer )?window|window (?:is )?(?:closed|not open|unavailable)|closed|not open)$/i;

/**
 * Push shared project and token state to the other window, swallowing only
 * benign peer-window-absent errors and surfacing real failures via `onError`.
 * @param {(action: string, request: object) => Promise<any>} call
 * @param {{folder: string | null, project: any, inputs: Record<string, string | null>, token: any}} state
 * @param {(text: string) => void} [onError]
 */
export function pushWindowSync(call, state, onError) {
  return call("sync-window", {
    state: {
      folder: state.folder,
      project: state.project,
      inputs: state.inputs,
      token: state.token,
    },
  }).catch((error) => {
    const detail = String(error?.detail ?? error?.message ?? "");
    if (!BENIGN_SYNC_ERRORS.test(detail)) {
      onError?.(`Could not sync window state: ${detail || "unknown error"}`);
    }
  });
}

/**
 * Whether `message` is a well-formed `window-sync` event carrying a state object.
 * @param {Record<string, any>} message
 */
export function isWindowSync(message) {
  return (
    message.event === "window-sync" &&
    message.state !== null &&
    typeof message.state === "object" &&
    !Array.isArray(message.state)
  );
}

/**
 * Merge a `window-sync` payload from Settings into the main window's state.
 * Project and inputs apply only when the synced folder matches the open one;
 * the app-wide token updates regardless.
 * @param {{folder: string | null, project: any, inputs: Record<string, string | null>, token: any}} state
 * @param {Record<string, any>} incoming
 */
export function mergeMainSync(state, incoming) {
  if (state.folder !== null && incoming.folder === state.folder) {
    if (incoming.project !== undefined && incoming.project !== null) {
      state.project = incoming.project;
    }
    if (incoming.inputs !== undefined) {
      state.inputs = incoming.inputs;
    }
  }
  if (incoming.token !== undefined && incoming.token !== null) {
    state.token = incoming.token;
  }
}

/**
 * Start the separate Settings window against the shell's bridge.
 * @param {Document} doc
 * @param {Record<string, any>} els
 * @param {{
 *   call: (action: string, request: object) => Promise<any>,
 *   ask: (action: string, request: object) => Promise<any>,
 *   copy: (text: string, done: string) => Promise<void>,
 *   notices: {show: (notice: import("./notice.js").Notice) => void, clear: () => void},
 *   settingsNotices: {clear: () => void},
 *   refuse: (action: string, report: unknown) => void,
 * }} deps
 */
export function startSettingsWindow(doc, els, deps) {
  doc.body.classList.add("settings-window");
  els.toolbar.hidden = true;
  deps.notices.clear();
  deps.settingsNotices.clear();
  els.emptyPrompt.hidden = true;
  els.workspace.hidden = true;
  els.workspace.toggleAttribute("inert", true);
  els.settings.done.hidden = true;
  els.settingsView.hidden = false;

  const state = {
    /** @type {string | null} */ folder: null,
    /** @type {any} */ project: null,
    /** @type {Record<string, string | null>} */ inputs: {},
    /** @type {import("./settings_pane.js").TokenStatus | null} */ token: null,
  };

  let tokenChecks = 0;

  /** Push current Settings state back to the main window; report real failures. */
  const syncWindow = () =>
    pushWindowSync(deps.call, state, (text) => {
      els.problemText.textContent = text;
      els.problem.hidden = false;
    });

  /**
   * @param {any} project
   * @param {{ submittedExcludes?: string }} [options]
   */
  async function saveProject(project, options) {
    const folder = state.folder;
    const reply = await deps.ask("save-project", { folder, project });
    if (reply === null || folder !== state.folder) {
      return;
    }
    if (reply.exit !== 0) {
      deps.refuse("save-project", reply.report);
      return;
    }
    state.project = reply.result.project;
    state.inputs = reply.result.inputs ?? state.inputs;
    const force =
      options?.submittedExcludes !== undefined &&
      els.settings.excludes.value === options.submittedExcludes;
    settingsPane.show(/** @type {string} */ (state.folder), state.project, {
      force,
    });
    deps.notices.show(infoNotice("Saved the project."));
    syncWindow();
  }

  const settingsPane = mountSettingsPane(doc, els.settings, {
    ask: deps.ask,
    folder: () => state.folder,
    project: () => state.project,
    inputs: () => state.inputs,
    saveProject,
    onToken: (token) => {
      state.token = token;
      syncWindow();
    },
    onConfigSaved: (name, inputs) => {
      state.inputs = inputs;
      settingsPane.render();
      deps.notices.show(infoNotice(`Saved ${name}.toml.`));
      syncWindow();
    },
  });

  /** Apply state synced from the main window and re-render every section. */
  function applySync(/** @type {Record<string, any>} */ incoming) {
    const prevFolder = state.folder;
    const nextFolder = incoming.folder ?? null;
    if (incoming.inputs !== undefined) {
      state.inputs = incoming.inputs;
    } else if (nextFolder !== prevFolder) {
      state.inputs = {};
    }
    state.folder = nextFolder;
    state.project = incoming.project ?? null;
    if (nextFolder !== prevFolder) {
      settingsPane.editor.close();
    }
    if (incoming.token !== undefined && incoming.token !== null) {
      state.token = incoming.token;
    }
    if (state.folder !== null && state.project !== null) {
      settingsPane.show(state.folder, state.project);
    } else {
      settingsPane.reset();
    }
    if (state.token !== null) {
      settingsPane.showToken(state.token);
    }
  }

  /** Refresh token status and jump to the requested Settings target. */
  function onSettingsMenu(/** @type {any} */ target) {
    settingsPane.render();
    settingsPane.focusTarget(target);
    const mine = ++tokenChecks;
    settingsPane
      .refreshToken(() => mine === tokenChecks)
      .then(() => {
        if (target === "token" && mine === tokenChecks) {
          settingsPane.focusTarget("token");
        }
      });
  }

  /** @param {Record<string, any>} message */
  function onEvent(message) {
    if (isWindowSync(message)) {
      applySync(message.state);
    } else if (message.event === "menu" && message.item === "settings") {
      onSettingsMenu(message.target);
    }
  }

  els.problemDismiss.addEventListener("click", () => {
    els.problem.hidden = true;
  });

  const initial = ++tokenChecks;
  settingsPane.refreshToken(() => initial === tokenChecks);

  return {
    state,
    call: deps.call,
    ask: deps.ask,
    settingsPane,
    onEvent,
  };
}
