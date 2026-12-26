// parity_dom.js: populates Wave 2B control containers inside index.html so
// index.html stays below the 500-line limit while keeping every element ID
// available synchronously when findElements(doc) runs.

/** @param {Document} doc @param {string} id @param {string} text @param {boolean} [hidden] */
function makeButton(doc, id, text, hidden = false) {
  const btn = doc.createElement("button");
  btn.type = "button";
  btn.id = id;
  btn.textContent = text;
  btn.hidden = hidden;
  return btn;
}

/** @param {Document} doc @param {string} tag @param {string} id @param {string} [cls] */
function makeEl(doc, tag, id, cls = "") {
  const el = doc.createElement(tag);
  el.id = id;
  if (cls !== "") {
    el.className = cls;
  }
  return el;
}

/**
 * Populate Wave 2B containers in `doc` if empty (idempotent).
 * @param {Document} doc
 */
export function ensureParityDom(doc) {
  const resolveOpts = doc.getElementById("run-resolve-options");
  if (resolveOpts && resolveOpts.children.length === 0) {
    for (const [id, text] of [
      ["run-resolve-refresh", " Refresh cache"],
      ["run-resolve-cache-only", " Cache only"],
    ]) {
      const label = doc.createElement("label");
      label.className = "toggle";
      const input = doc.createElement("input");
      input.type = "checkbox";
      input.id = id;
      label.append(input, text);
      resolveOpts.append(label);
    }
  }

  const reviewToml = doc.getElementById("review-toml-error");
  if (reviewToml && reviewToml.children.length === 0) {
    const headline = makeEl(doc, "p", "review-toml-error-headline", "refusal");
    const detail = makeEl(doc, "pre", "review-toml-error-detail", "code-block");
    detail.tabIndex = 0;
    detail.setAttribute("aria-labelledby", "review-toml-error-headline");
    const openBtn = makeButton(doc, "review-toml-error-open", "Open in Editor");
    reviewToml.append(headline, detail, openBtn);
  }

  const reviewPage = doc.getElementById("review-page");
  if (reviewPage && reviewPage.children.length === 0) {
    const text = makeEl(doc, "p", "review-page-text");
    const gen = makeButton(
      doc,
      "review-page-generate",
      "Generate review page",
      true,
    );
    const open = makeButton(doc, "review-page-open", "Open page", true);
    const cmd = makeEl(doc, "code", "review-page-command", "command-text");
    cmd.hidden = true;
    const copy = makeButton(doc, "review-page-copy", "Copy command", true);
    const reveal = makeButton(doc, "review-page-reveal", "Show in Finder");
    reviewPage.append(text, gen, open, cmd, copy, reveal);
  }

  const notShown = doc.getElementById("not-shown");
  if (notShown && !doc.getElementById("review-open-md")) {
    notShown.append(
      " ",
      makeButton(doc, "review-open-md", "Open review.md"),
      " ",
      makeButton(doc, "review-edit-overrides", "Edit overrides.toml…"),
    );
  }

  const exportTools = doc.getElementById("export-tools");
  if (exportTools && exportTools.children.length === 0) {
    const probeH = doc.createElement("h3");
    probeH.textContent = "Before the import: probe (optional)";
    const probeHint = doc.createElement("p");
    probeHint.className = "hint";
    probeHint.textContent =
      "Probe asks Letterboxd about each film in the round. Letterboxd's terms of use forbid automated access without permission, so network runs ask for confirmation first.";
    const probeCopy = makeButton(doc, "probe-copy", "Copy probe command");
    const restoreH = doc.createElement("h3");
    restoreH.textContent = "After the import: restore";
    const restoreHint = doc.createElement("p");
    restoreHint.className = "hint";
    restoreHint.textContent =
      "Restore rebuilds diary entries deleted before importing. Choose your backup export (and optionally a current export).";
    const restoreCopy = makeButton(doc, "restore-copy", "Copy restore command");
    const cmd = makeEl(doc, "code", "tools-command", "command-text");
    exportTools.append(
      probeH,
      probeHint,
      probeCopy,
      restoreH,
      restoreHint,
      restoreCopy,
      cmd,
    );
  }

  const handoverRec = doc.getElementById("handover-recovery");
  if (handoverRec && handoverRec.children.length === 0) {
    handoverRec.append(
      makeButton(doc, "handover-reveal-log", "Show handovers.json in Finder"),
      makeButton(doc, "handover-move-aside", "Move aside…"),
    );
  }
}
