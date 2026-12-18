// settings_pane.js: the Settings view (This project, App, and Config files),
// plus the missing-setting notice and run-blocking rules.
//
// Settings runs in its own window (`index.html#settings`) opened from the
// shell's Settings menu item or from the setup notice's Open Settings button
// (with an optional jump target, "lists" or "token"), and stays usable even
// when no project is open: the App section still shows the TMDb token file's
// status (judged by `stat` alone, never read), while This project shows a
// prompt and disables its controls, and Config files disables its Open in
// Editor and Show in Finder buttons.
import { warningNotice } from "./notice.js";
import { inFolder } from "./reveal_line.js";
import { CHMOD_LINE, SETUP_LINES } from "./token_setup.js";

/** The three project config files shown in Settings -> Config files. */
export const CONFIG_FILES = Object.freeze([
  "rules.toml",
  "overrides.toml",
  "export.toml",
]);

/** Note shown on a config file row whose file has not been created yet. */
export const NOT_CREATED_YET = "Not created yet.";

/** Note shown on `overrides.toml` before picks are applied in Review. */
export const OVERRIDES_NOT_CREATED_YET =
  "Not created yet. Created when you apply picks in Review.";

/**
 * @typedef {{schema: number, lists: string | null, excludes: string[],
 *   [key: string]: unknown}} Project
 * @typedef {{present: boolean, mode_ok: boolean, reason: string | null}} TokenStatus
 * @typedef {"lists" | "token"} FocusTarget
 * @typedef {{
 *   ask: (action: string, request: object) => Promise<any>,
 *   folder: () => string | null,
 *   project: () => Project | null,
 *   inputs: () => Record<string, string | null> | undefined,
 *   saveProject: (project: Project) => Promise<void>,
 *   copy: (text: string, done: string) => Promise<void>,
 *   onToken: (token: TokenStatus) => void,
 * }} SettingsDeps
 */

/**
 * What the pane says about the token file, and the lines it offers to copy.
 * @param {TokenStatus} token
 * @returns {{status: string, lines: readonly string[]}}
 */
export function tokenText(token) {
  if (token.present && token.mode_ok) {
    return { status: "The TMDb token file is in place.", lines: [] };
  }
  if (token.present) {
    const status = `The TMDb token file is there, but resolve refuses it: ${token.reason}`;
    return { status, lines: [CHMOD_LINE] };
  }
  if (token.reason) {
    const status = `The TMDb token file could not be checked: ${token.reason}`;
    return { status, lines: [] };
  }
  const status =
    "No TMDb token file: resolve's film run needs one, and books run without it. Set it up once:";
  return { status, lines: SETUP_LINES };
}

/**
 * The excludes as typed, one pattern per line, blank lines dropped.
 * @param {string} text
 */
export function parseExcludes(text) {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

/**
 * Whether `token` is known and not ready for Resolve films.
 * @param {TokenStatus | null} token
 * @returns {token is TokenStatus}
 */
function tokenNeedsAttention(token) {
  return token !== null && (!token.present || !token.mode_ok);
}

/**
 * The main-window missing-setting warning notice for the open project, or null when none
 * applies. Missing lists folder takes priority over the TMDb token.
 * @param {Project | null} project
 * @param {TokenStatus | null} token
 * @param {(target: FocusTarget) => void} openSettings
 * @returns {{key: string, notice: import("./notice.js").Notice} | null}
 */
export function settingsNotice(project, token, openSettings) {
  if (project === null) {
    return null;
  }
  if (!project.lists) {
    return {
      key: "lists-missing",
      notice: warningNotice("Lists folder isn't set. Set it in Settings.", "", {
        label: "Open Settings…",
        onClick: () => openSettings("lists"),
      }),
    };
  }
  if (tokenNeedsAttention(token)) {
    const missing = !token.present && !token.reason;
    const headline = missing
      ? "TMDb token isn't set. Set it up in Settings."
      : "TMDb token needs attention. Check it in Settings.";
    return {
      key: missing ? "token-missing" : "token-attention",
      notice: warningNotice(headline, "", {
        label: "Open Settings…",
        onClick: () => openSettings("token"),
      }),
    };
  }
  return null;
}

/**
 * The inline hint disabling Run for `stage`, or "" when it can run.
 * Survey and Parse require a lists folder; Resolve films requires a ready
 * TMDb token; Resolve books remains enabled.
 * @param {string} stage
 * @param {Project | null} project
 * @param {TokenStatus | null} token
 */
export function runBlockReason(stage, project, token) {
  if ((stage === "survey" || stage === "parse") && project !== null) {
    return project.lists
      ? ""
      : "Set the lists folder in Settings before running.";
  }
  if (stage === "resolve-film" && tokenNeedsAttention(token)) {
    return !token.present && !token.reason
      ? "Set up the TMDb token in Settings before running."
      : "Check the TMDb token in Settings before running.";
  }
  return "";
}

/**
 * Build one config-file row for `file` inside `#config-files`.
 * @param {Document} doc
 * @param {string} file
 */
function buildConfigRow(doc, file) {
  const key = file.replace(".toml", "");
  const li = doc.createElement("li");
  li.className = "config-file-row";
  const name = doc.createElement("code");
  name.className = "config-file-name";
  name.textContent = file;
  const note = doc.createElement("span");
  note.id = `config-${key}-note`;
  note.className = "hint";
  note.hidden = true;
  const actions = doc.createElement("div");
  actions.className = "config-file-actions";
  const open = doc.createElement("button");
  open.type = "button";
  open.id = `config-${key}-open`;
  open.textContent = "Open in Editor";
  open.disabled = true;
  const reveal = doc.createElement("button");
  reveal.type = "button";
  reveal.id = `config-${key}-reveal`;
  reveal.textContent = "Show in Finder";
  reveal.disabled = true;
  actions.append(open, reveal);
  li.append(name, note, actions);
  return { li, note, open, reveal };
}

/**
 * Wire the Settings view's elements.
 * @param {Document} doc
 * @param {Record<string, any>} els
 * @param {SettingsDeps} deps
 */
export function mountSettingsPane(doc, els, deps) {
  /** @type {Record<string, {note: HTMLElement, open: HTMLButtonElement, reveal: HTMLButtonElement}>} */
  const fileRows = {};
  const listItems = CONFIG_FILES.map((file) => {
    const row = buildConfigRow(doc, file);
    fileRows[file] = row;
    return row.li;
  });
  els.configFiles.replaceChildren(...listItems);

  function renderProjectButtons(/** @type {boolean} */ hasProject) {
    els.reveal.disabled = !hasProject;
    els.chooseLists.disabled = !hasProject;
    els.excludes.disabled = !hasProject;
    els.saveExcludes.disabled = !hasProject;
  }

  function renderFiles(/** @type {boolean} */ hasProject) {
    const inputs = deps.inputs();
    for (const file of CONFIG_FILES) {
      const row = fileRows[file];
      const missing = hasProject && typeof inputs?.[file] !== "string";
      const disabled = !hasProject || missing;
      row.note.textContent = missing
        ? file === "overrides.toml"
          ? OVERRIDES_NOT_CREATED_YET
          : NOT_CREATED_YET
        : "";
      row.note.hidden = !missing;
      row.open.disabled = disabled;
      row.reveal.disabled = disabled;
    }
  }

  function render() {
    const folder = deps.folder();
    const project = deps.project();
    const hasProject = folder !== null && project !== null;
    els.noProject.hidden = hasProject;
    els.projectControls.hidden = !hasProject;
    if (hasProject) {
      els.folder.textContent = folder;
      els.lists.textContent = project.lists ?? "Not chosen yet";
    }
    renderProjectButtons(hasProject);
    renderFiles(hasProject);
  }

  /**
   * Populate the project fields for an opened or saved project.
   * @param {string} folder
   * @param {Project} project
   */
  function show(folder, project) {
    els.folder.textContent = folder;
    els.lists.textContent = project.lists ?? "Not chosen yet";
    els.excludes.value = project.excludes.join("\n");
    render();
  }

  /** @param {TokenStatus} token */
  function showToken(token) {
    const { status, lines } = tokenText(token);
    els.tokenStatus.textContent = status;
    els.tokenLines.textContent = lines.join("\n");
    els.tokenSetup.hidden = lines.length === 0;
  }

  /**
   * Ask for the token file's status and show it, unless `current()` says the
   * request was overtaken.
   * @param {() => boolean} current
   */
  async function refreshToken(current) {
    const reply = await deps.ask("token-status", {});
    if (reply !== null && current()) {
      showToken(reply.result);
      deps.onToken(reply.result);
    }
  }

  /**
   * Focus and scroll to the requested Settings target ("lists", "token", or the heading).
   * @param {FocusTarget | null} [target]
   */
  function focusTarget(target) {
    let control = els.heading;
    if (target === "lists") {
      control = els.chooseLists;
    } else if (target === "token") {
      control = els.tokenSetup.hidden ? els.tokenHeading : els.tokenCopy;
    }
    control.focus();
    if (typeof control.scrollIntoView === "function") {
      control.scrollIntoView({ block: "nearest" });
    }
  }

  /** Save the open project with `changes`; nothing when none is open. */
  async function saveWith(changes) {
    const project = deps.project();
    if (project !== null) {
      await deps.saveProject({ ...project, ...changes });
    }
  }

  async function chooseLists() {
    const folder = deps.folder();
    const chosen = await deps.ask("choose-folder", {});
    if (chosen !== null && chosen.path !== null && folder === deps.folder()) {
      await saveWith({ lists: chosen.path });
    }
  }

  /**
   * Run `action` against the open project folder, or `file` inside it.
   * @param {string} action
   * @param {string | null} [file]
   */
  function askProjectPath(action, file = null) {
    const folder = deps.folder();
    if (folder !== null) {
      deps.ask(action, {
        path: file === null ? folder : inFolder(folder, file),
      });
    }
  }

  els.reveal.addEventListener("click", () => askProjectPath("reveal"));
  els.chooseLists.addEventListener("click", chooseLists);
  els.saveExcludes.addEventListener("click", () =>
    saveWith({ excludes: parseExcludes(els.excludes.value) }),
  );
  els.tokenCopy.addEventListener("click", () =>
    deps.copy(els.tokenLines.textContent, "Copied the setup lines."),
  );
  for (const file of CONFIG_FILES) {
    const row = fileRows[file];
    row.open.addEventListener("click", () => askProjectPath("open-file", file));
    row.reveal.addEventListener("click", () => askProjectPath("reveal", file));
  }

  function reset() {
    els.folder.textContent = "";
    els.lists.textContent = "";
    els.excludes.value = "";
    render();
  }

  render();
  return {
    show,
    render,
    showToken,
    refreshToken,
    focusTarget,
    reset,
  };
}
