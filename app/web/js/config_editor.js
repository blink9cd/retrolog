// config_editor.js: guided form UI for viewing and editing rules.toml,
// overrides.toml, and export.toml, with unknown-key cleanup and failure recovery.
//
// Reads structured config objects via `read-config` and saves edits via
// `save-config` (which validates with the tool's own loader and writes
// atomically). On read-config failures or syntax errors, exposes Open in
// Editor and Show in Finder so every broken file stays recoverable in-app.

import {
  buildExportFields,
  buildRulesFields,
  linesToList,
  linesToListMap,
  linesToMap,
  linesToNumberMap,
  listMapToLines,
  listToLines,
  mapToLines,
  parseStrictNumber,
} from "./config_forms.js";
import {
  droppedExportFields,
  fillExportForm,
  fillRulesForm,
  readExportForm,
  readRulesForm,
  saveLossWarnings,
} from "./config_mappers.js";
import {
  buildExportEntriesEditor,
  buildOverridesFields,
  buildRuleEntriesEditor,
  detectUnknownKeys,
  fillOverridesForm,
  readOverridesForm,
  removeUnknownKey,
} from "./config_overrides.js";
import { inFolder } from "./reveal_line.js";

export {
  droppedExportFields,
  fillExportForm,
  fillRulesForm,
  linesToList,
  linesToListMap,
  linesToMap,
  linesToNumberMap,
  listMapToLines,
  listToLines,
  mapToLines,
  parseStrictNumber,
  readExportForm,
  readRulesForm,
  saveLossWarnings,
};

/**
 * Wire the guided config editor section in Settings.
 * @param {Document} doc
 * @param {HTMLElement} box
 * @param {{
 *   ask: (action: string, request: object) => Promise<any>,
 *   folder: () => string | null,
 *   onSaved: (name: string, inputs: Record<string, string | null>) => void,
 * }} deps
 */
export function mountConfigEditor(doc, box, deps) {
  const heading = doc.createElement("h4");
  heading.id = "config-editor-heading";
  heading.tabIndex = -1;
  heading.textContent = "Edit config";
  const error = doc.createElement("p");
  error.id = "config-editor-error";
  error.className = "message refusal";
  error.hidden = true;
  const warning = doc.createElement("p");
  warning.id = "config-editor-warning";
  warning.className = "message hint";
  warning.hidden = true;
  const unknownBox = doc.createElement("div");
  unknownBox.id = "config-unknown-keys";
  unknownBox.className = "button-row";
  unknownBox.hidden = true;
  const rulesForm = doc.createElement("div");
  rulesForm.id = "config-rules-form";
  rulesForm.hidden = true;
  const overridesForm = doc.createElement("div");
  overridesForm.id = "config-overrides-form";
  overridesForm.hidden = true;
  const exportForm = doc.createElement("div");
  exportForm.id = "config-export-form";
  exportForm.hidden = true;
  const actions = doc.createElement("div");
  actions.className = "button-row";
  const saveBtn = doc.createElement("button");
  saveBtn.type = "button";
  saveBtn.id = "config-editor-save";
  saveBtn.textContent = "Save config";
  const openBtn = doc.createElement("button");
  openBtn.type = "button";
  openBtn.id = "config-editor-open";
  openBtn.textContent = "Open in Editor";
  openBtn.hidden = true;
  const revealBtn = doc.createElement("button");
  revealBtn.type = "button";
  revealBtn.id = "config-editor-reveal";
  revealBtn.textContent = "Show in Finder";
  revealBtn.hidden = true;
  const cancelBtn = doc.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.id = "config-editor-cancel";
  cancelBtn.textContent = "Cancel";
  actions.append(saveBtn, openBtn, revealBtn, cancelBtn);
  box.replaceChildren(
    heading,
    error,
    warning,
    unknownBox,
    rulesForm,
    overridesForm,
    exportForm,
    actions,
  );

  const fields = {
    ...buildRulesFields(doc, rulesForm),
    ...buildExportFields(doc, exportForm),
  };
  const ruleEntries = buildRuleEntriesEditor(doc, rulesForm);
  const exportEntries = buildExportEntriesEditor(doc, exportForm);
  const overridesUi = buildOverridesFields(doc, overridesForm);

  /** @type {"rules" | "overrides" | "export" | null} */
  let active = null;
  /** @type {"rules" | "overrides" | "export" | null} */
  let targetFile = null;
  /** @type {string | null} */
  let loadedFolder = null;
  /** @type {Record<string, any> | null} */
  let baseConfig = null;
  let hasComments = false;
  let unparseable = false;
  let loads = 0;

  function setError(/** @type {string} */ text) {
    error.textContent = text;
    error.hidden = text === "";
  }

  function setWarning(/** @type {string} */ text) {
    warning.textContent = text;
    warning.hidden = text === "";
  }

  function renderUnknownKeys() {
    if (active === null || baseConfig === null) {
      unknownBox.replaceChildren();
      unknownBox.hidden = true;
      return;
    }
    const keys = detectUnknownKeys(active, baseConfig);
    unknownBox.hidden = keys.length === 0;
    unknownBox.replaceChildren(
      ...keys.map((entry) => {
        const btn = doc.createElement("button");
        btn.type = "button";
        btn.textContent = `Remove unknown key: ${entry.label}`;
        btn.addEventListener("click", () => {
          if (baseConfig !== null) {
            baseConfig = removeUnknownKey(baseConfig, entry.path);
            renderUnknownKeys();
          }
        });
        return btn;
      }),
    );
  }

  function currentWarnings() {
    const dropped =
      active === "export" ? droppedExportFields(fields, baseConfig) : [];
    return saveLossWarnings(hasComments, dropped);
  }

  function updateWarning() {
    setWarning(currentWarnings().join(" "));
  }

  function clearState() {
    active = null;
    targetFile = null;
    loadedFolder = null;
    baseConfig = null;
    hasComments = false;
    unparseable = false;
    rulesForm.hidden = true;
    overridesForm.hidden = true;
    exportForm.hidden = true;
    openBtn.hidden = true;
    revealBtn.hidden = true;
    unknownBox.replaceChildren();
    unknownBox.hidden = true;
  }

  function close() {
    loads += 1;
    clearState();
    box.hidden = true;
    saveBtn.disabled = false;
    setError("");
    setWarning("");
  }

  /** @param {"rules" | "overrides" | "export"} name */
  function fillActive(name) {
    rulesForm.hidden = name !== "rules";
    overridesForm.hidden = name !== "overrides";
    exportForm.hidden = name !== "export";
    if (name === "rules") {
      fillRulesForm(fields, baseConfig ?? {}, ruleEntries);
    } else if (name === "overrides") {
      fillOverridesForm(overridesUi, baseConfig ?? {});
    } else {
      fillExportForm(fields, baseConfig ?? {}, exportEntries);
    }
    renderUnknownKeys();
  }

  /**
   * Load `name` ("rules", "overrides", or "export") and open its guided form.
   * @param {"rules" | "overrides" | "export"} name
   */
  async function open(name) {
    const folder = deps.folder();
    if (folder === null) {
      return;
    }
    const mine = ++loads;
    setError("");
    setWarning("");
    const reply = await deps.ask("read-config", { folder, name });
    if (reply === null || mine !== loads || folder !== deps.folder()) {
      return;
    }
    if (reply.exit !== 0) {
      clearState();
      targetFile = name;
      loadedFolder = folder;
      heading.textContent = `Edit ${name}.toml`;
      saveBtn.disabled = true;
      openBtn.hidden = false;
      revealBtn.hidden = false;
      setError(String(reply.report ?? "").trim());
      box.hidden = false;
      heading.focus();
      return;
    }
    active = name;
    targetFile = name;
    loadedFolder = folder;
    baseConfig = reply.result.config ?? null;
    hasComments = Boolean(reply.result.has_comments);
    heading.textContent = `Edit ${name}.toml`;
    const parseFailed = Boolean(reply.result.exists) && baseConfig === null;
    unparseable = parseFailed;
    if (parseFailed) {
      rulesForm.hidden = true;
      overridesForm.hidden = true;
      exportForm.hidden = true;
      saveBtn.disabled = true;
      openBtn.hidden = false;
      revealBtn.hidden = false;
      setError(
        String(
          reply.result.error ??
            `${name}.toml has a syntax error and cannot be edited here.`,
        ),
      );
      box.hidden = false;
      heading.focus();
      return;
    }
    saveBtn.disabled = false;
    openBtn.hidden = !hasComments;
    revealBtn.hidden = !reply.result.exists;
    fillActive(name);
    updateWarning();
    if (reply.result.error) {
      setError(String(reply.result.error));
    }
    box.hidden = false;
    heading.focus();
  }

  async function save() {
    const folder = deps.folder();
    if (!active || !folder || loadedFolder !== folder || unparseable) {
      return;
    }
    const mine = loads;
    const name = active;
    let config;
    try {
      if (name === "rules") {
        config = readRulesForm(fields, baseConfig, ruleEntries);
      } else if (name === "overrides") {
        config = readOverridesForm(overridesUi);
      } else {
        config = readExportForm(fields, baseConfig, exportEntries);
      }
    } catch (err) {
      setError(/** @type {Error} */ (err).message);
      return;
    }
    setError("");
    const warnings = currentWarnings();
    if (warnings.length > 0) {
      const answer = await deps.ask("confirm", {
        title: `Save ${name}.toml?`,
        message: warnings.join("\n\n"),
        confirm: "Save Anyway",
      });
      if (
        mine !== loads ||
        folder !== deps.folder() ||
        answer?.confirmed !== true
      ) {
        return;
      }
    }
    saveBtn.disabled = true;
    const reply = await deps.ask("save-config", { folder, name, config });
    if (mine !== loads || folder !== deps.folder()) {
      return;
    }
    saveBtn.disabled = false;
    if (reply === null) {
      return;
    }
    if (reply.exit !== 0) {
      setError(String(reply.result?.error ?? reply.report ?? "").trim());
      return;
    }
    baseConfig = config;
    hasComments = false;
    deps.onSaved(name, reply.result.inputs);
    close();
  }

  /** @param {"open-file" | "reveal"} action */
  function fileAction(action) {
    const folder = deps.folder();
    if (folder !== null && targetFile !== null && loadedFolder === folder) {
      deps.ask(action, { path: inFolder(folder, `${targetFile}.toml`) });
    }
  }

  openBtn.addEventListener("click", () => fileAction("open-file"));
  revealBtn.addEventListener("click", () => fileAction("reveal"));
  fields.expLbEnabled.addEventListener("change", updateWarning);
  fields.expGrEnabled.addEventListener("change", updateWarning);
  saveBtn.addEventListener("click", save);
  cancelBtn.addEventListener("click", close);

  return { open, save, close };
}
