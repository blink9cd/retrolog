// settings_pane.js: the Settings view (This project, App, and Config files),
// plus the missing-setting notice and run-blocking rules.
//
// Settings runs in its own window (`index.html#settings`) opened from the
// shell's Settings menu item or from the setup notice's Open Settings button
// (with an optional jump target, "lists", "excludes", or "token"), and stays usable even
// when no project is open: the App section checks the TMDb token via the
// shell's native `secret-status` action and opens the native secure sheet via
// `open-secret-sheet` (secret values never enter JS or HTML), while Config
// files offers guided form editing for `rules.toml` and `export.toml`.
import { mountConfigEditor } from "./config_editor.js";
import { warningNotice } from "./notice.js";
import { inFolder } from "./reveal_line.js";
import {
  buildPipelineFields,
  fillPipelineForm,
  readPipelineForm,
} from "./settings_pipeline.js";

/** The manifest-declared secret id for the TMDb token. */
export const TMDB_SECRET_ID = "tmdb-token";

/** The three project config files shown in Settings -> Config files. */
export const CONFIG_FILES = Object.freeze([
  "rules.toml",
  "overrides.toml",
  "export.toml",
]);

/** Config files that support the guided form editor. */
const GUIDED_CONFIGS = new Set(["rules.toml", "overrides.toml", "export.toml"]);

/** Note shown on a config file row whose file has not been created yet. */
export const NOT_CREATED_YET = "Not created yet.";

/** Note shown on `overrides.toml` before picks are applied in Review. */
export const OVERRIDES_NOT_CREATED_YET =
  "Not created yet. Created when you apply picks in Review.";

/**
 * @typedef {{schema: number, lists: string | null, excludes: string[],
 *   [key: string]: unknown}} Project
 * @typedef {{configured: boolean, mode_ok: boolean}} TokenStatus
 * @typedef {"lists" | "excludes" | "token" | "overrides" | "config"} FocusTarget
 * @typedef {{
 *   ask: (action: string, request: object) => Promise<any>,
 *   folder: () => string | null,
 *   project: () => Project | null,
 *   inputs: () => Record<string, string | null> | undefined,
 *   saveProject: (project: Project, options?: { submittedExcludes?: string }) => Promise<void>,
 *   onToken: (token: TokenStatus) => void,
 *   onConfigSaved?: (name: string, inputs: Record<string, string | null>) => void,
 * }} SettingsDeps
 */

/**
 * Normalize a `secret-status` or `open-secret-sheet` reply into a `TokenStatus`.
 * @param {any} reply
 * @returns {TokenStatus}
 */
export function tokenFromSecret(reply) {
  return {
    configured: Boolean(reply?.configured),
    mode_ok: Boolean(reply?.mode_ok),
  };
}

/**
 * What the pane says about the TMDb token and the button label for its sheet.
 * @param {TokenStatus} token
 * @returns {{status: string, buttonLabel: string}}
 */
export function tokenText(token) {
  if (token.configured && token.mode_ok) {
    return {
      status: "The TMDb token is configured.",
      buttonLabel: "Update or remove TMDb token…",
    };
  }
  if (token.configured) {
    return {
      status:
        "The TMDb token file is present, but its permissions need fixing.",
      buttonLabel: "Fix TMDb token…",
    };
  }
  return {
    status:
      "No TMDb token configured. Resolve films needs one; books run without it.",
    buttonLabel: "Set TMDb token…",
  };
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
  return token !== null && (!token.configured || !token.mode_ok);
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
    const missing = !token.configured;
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
    return !token.configured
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
  /** @type {HTMLButtonElement | null} */
  let edit = null;
  if (GUIDED_CONFIGS.has(file)) {
    edit = doc.createElement("button");
    edit.type = "button";
    edit.id = `config-${key}-edit`;
    edit.textContent = "Edit…";
    edit.disabled = true;
    actions.append(edit);
  }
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
  return { li, note, edit, open, reveal };
}

/**
 * Wire the Settings view's elements.
 * @param {Document} doc
 * @param {Record<string, any>} els
 * @param {SettingsDeps} deps
 */
export function mountSettingsPane(doc, els, deps) {
  /** @type {Record<string, {note: HTMLElement, edit: HTMLButtonElement | null, open: HTMLButtonElement, reveal: HTMLButtonElement}>} */
  const fileRows = {};
  const listItems = CONFIG_FILES.map((file) => {
    const row = buildConfigRow(doc, file);
    fileRows[file] = row;
    return row.li;
  });
  els.configFiles.replaceChildren(...listItems);

  const editor = mountConfigEditor(doc, els.configEditorBox, {
    ask: deps.ask,
    folder: deps.folder,
    onSaved: (name, inputs) => deps.onConfigSaved?.(name, inputs),
  });
  const pipeline = els.pipelineForm
    ? buildPipelineFields(doc, els.pipelineForm)
    : null;

  function renderProjectButtons(/** @type {boolean} */ hasProject) {
    els.reveal.disabled = !hasProject;
    els.chooseLists.disabled = !hasProject;
    els.excludes.disabled = !hasProject;
    els.saveExcludes.disabled = !hasProject;
    if (pipeline !== null) {
      pipeline.save.disabled = !hasProject;
    }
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
      if (row.edit !== null) {
        row.edit.disabled = !hasProject;
      }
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
      if (pipeline !== null) {
        fillPipelineForm(pipeline, project);
      }
    }
    renderProjectButtons(hasProject);
    renderFiles(hasProject);
  }

  /** @type {string | null} */
  let shownFolder = null;
  let savedExcludes = "";

  /**
   * Populate the project fields for an opened or saved project.
   * @param {string} folder
   * @param {Project} project
   * @param {{ force?: boolean }} [options]
   */
  function show(folder, project, { force = false } = {}) {
    els.folder.textContent = folder;
    els.lists.textContent = project.lists ?? "Not chosen yet";
    const nextExcludes = project.excludes.join("\n");
    if (
      folder !== shownFolder ||
      force ||
      els.excludes.value === savedExcludes
    ) {
      els.excludes.value = nextExcludes;
    }
    shownFolder = folder;
    savedExcludes = nextExcludes;
    render();
  }

  /** @param {TokenStatus} token */
  function showToken(token) {
    const { status, buttonLabel } = tokenText(token);
    els.tokenStatus.textContent = status;
    els.tokenConfigure.textContent = buttonLabel;
  }

  /**
   * Ask the shell for the TMDb token's status via `secret-status` and show it,
   * unless `current()` says the request was overtaken.
   * @param {() => boolean} current
   */
  async function refreshToken(current) {
    const reply = await deps.ask("secret-status", { id: TMDB_SECRET_ID });
    if (reply !== null && current()) {
      const token = tokenFromSecret(reply);
      showToken(token);
      deps.onToken(token);
    }
  }

  /** Open the native secure sheet to set, update, or remove the TMDb token. */
  async function configureToken() {
    const reply = await deps.ask("open-secret-sheet", { id: TMDB_SECRET_ID });
    if (reply !== null) {
      const token = tokenFromSecret(reply);
      showToken(token);
      deps.onToken(token);
    }
  }

  /**
   * Focus and scroll to the requested Settings target ("lists", "excludes", "token", or the heading).
   * @param {FocusTarget | null} [target]
   */
  async function focusTarget(target) {
    let control = els.heading;
    if (target === "lists") {
      control = els.chooseLists;
    } else if (target === "excludes") {
      control = els.excludes;
    } else if (target === "token") {
      control = els.tokenConfigure;
    } else if (target === "overrides") {
      control = fileRows["overrides.toml"].edit ?? els.heading;
      if (deps.folder() !== null) {
        await editor.open("overrides");
        return;
      }
    } else if (target === "config") {
      control = fileRows["rules.toml"].edit ?? els.heading;
    }
    control.focus();
    if (typeof control.scrollIntoView === "function") {
      control.scrollIntoView({ block: "nearest" });
    }
  }

  /**
   * Save the open project with `changes`; nothing when none is open.
   * @param {Partial<Project>} changes
   * @param {{ submittedExcludes?: string }} [options]
   */
  async function saveWith(changes, options) {
    const project = deps.project();
    if (project !== null) {
      await deps.saveProject({ ...project, ...changes }, options);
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
  els.saveExcludes.addEventListener("click", () => {
    const submittedExcludes = els.excludes.value;
    return saveWith(
      { excludes: parseExcludes(submittedExcludes) },
      { submittedExcludes },
    );
  });
  els.tokenConfigure.addEventListener("click", configureToken);
  pipeline?.save.addEventListener("click", async () => {
    const project = deps.project();
    if (project === null) {
      return;
    }
    try {
      const next = readPipelineForm(pipeline, project);
      pipeline.error.textContent = "";
      pipeline.error.hidden = true;
      await deps.saveProject(next);
    } catch (err) {
      pipeline.error.textContent = /** @type {Error} */ (err).message;
      pipeline.error.hidden = false;
    }
  });
  for (const file of CONFIG_FILES) {
    const row = fileRows[file];
    if (row.edit !== null) {
      const configName = /** @type {"rules" | "overrides" | "export"} */ (
        file.replace(".toml", "")
      );
      row.edit.addEventListener("click", () => editor.open(configName));
    }
    row.open.addEventListener("click", () => askProjectPath("open-file", file));
    row.reveal.addEventListener("click", () => askProjectPath("reveal", file));
  }

  function reset() {
    shownFolder = null;
    savedExcludes = "";
    editor.close();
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
    configureToken,
    focusTarget,
    editor,
    reset,
  };
}
