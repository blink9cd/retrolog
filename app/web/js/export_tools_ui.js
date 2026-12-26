// export_tools_ui.js: DOM builders for export_tools.js (review inspector,
// probe controls, and restore controls), keeping export_tools.js concise.

/** Kind options offered in the round review filter dropdown. */
const REVIEW_FILTERS = Object.freeze([
  "",
  "held-ambiguous",
  "held-failed",
  "held-split",
  "held-no-title",
  "omitted",
  "skipped",
  "on-service",
  "same-date",
  "logged-no-stars",
  "watched-only",
  "override-unchecked",
  "remove-first",
  "by-title",
  "title-only",
  "author-missing",
  "reread-merged",
  "unrated",
  "undated",
  "formula-cell",
]);

/**
 * Format one export review entry as an `<li>` element.
 * @param {Document} doc
 * @param {Record<string, any>} entry
 */
export function buildReviewItem(doc, entry) {
  const li = doc.createElement("li");
  li.className = entry?.error ? "review-item review-item-error" : "review-item";
  const tag = doc.createElement("strong");
  tag.textContent = `[${String(entry?.kind ?? "")}] `;
  const title = doc.createElement("span");
  title.textContent = String(entry?.title ?? "");
  const rows = Array.isArray(entry?.rows) ? entry.rows.join(", ") : "";
  const meta = doc.createElement("span");
  meta.className = "hint";
  const parts = [rows, String(entry?.detail ?? "")].filter((p) => p !== "");
  meta.textContent = parts.length > 0 ? ` -- ${parts.join(" | ")}` : "";
  li.append(tag, title, meta);
  return li;
}

/** @param {Document} doc @param {string} id @param {string} text */
function makeButton(doc, id, text, hidden = false, disabled = false) {
  const btn = doc.createElement("button");
  btn.type = "button";
  btn.id = id;
  btn.textContent = text;
  btn.hidden = hidden;
  btn.disabled = disabled;
  return btn;
}

/** @param {Document} doc @param {string} id @param {string} text */
function makeCheckboxToggle(doc, id, text) {
  const input = doc.createElement("input");
  input.type = "checkbox";
  input.id = id;
  const label = doc.createElement("label");
  label.className = "toggle";
  label.append(input, text);
  return { input, label };
}

/**
 * Build the in-app Export review inspector, Probe, and Restore DOM controls.
 * @param {Document} doc
 * @param {HTMLElement} container
 */
export function buildExportToolControls(doc, container) {
  const reviewBox = doc.createElement("div");
  reviewBox.id = "export-review-details";
  reviewBox.className = "tool-lines";
  const reviewHeading = doc.createElement("h3");
  reviewHeading.textContent = "Round review details";
  const reviewBar = doc.createElement("div");
  reviewBar.className = "button-row";
  const reviewFilter = doc.createElement("select");
  reviewFilter.id = "export-review-filter";
  reviewFilter.setAttribute("aria-label", "Filter review entries by kind");
  for (const kind of REVIEW_FILTERS) {
    const opt = doc.createElement("option");
    opt.value = kind;
    opt.textContent = kind === "" ? "All kinds" : kind;
    reviewFilter.append(opt);
  }
  const reviewInspect = makeButton(
    doc,
    "export-review-inspect",
    "Inspect round review",
  );
  const reviewPrev = makeButton(
    doc,
    "export-review-prev",
    "Previous",
    false,
    true,
  );
  const reviewNext = makeButton(doc, "export-review-next", "Next", false, true);
  const reviewInfo = doc.createElement("span");
  reviewInfo.id = "export-review-info";
  reviewInfo.className = "hint";
  reviewBar.append(
    reviewFilter,
    reviewInspect,
    reviewPrev,
    reviewNext,
    reviewInfo,
  );
  const reviewList = doc.createElement("ul");
  reviewList.id = "export-review-list";
  reviewList.className = "counts";
  reviewBox.append(reviewHeading, reviewBar, reviewList);

  const probeBox = doc.createElement("div");
  probeBox.id = "probe-runner";
  const probeRow = doc.createElement("div");
  probeRow.className = "button-row";
  const refresh = makeCheckboxToggle(doc, "probe-refresh", "Refresh cache");
  const cacheOnly = makeCheckboxToggle(doc, "probe-cache-only", "Cache only");
  const probeControl = doc.createElement("input");
  probeControl.type = "text";
  probeControl.id = "probe-control-id";
  probeControl.placeholder = "Control ID (default 19)";
  probeControl.setAttribute("aria-label", "Probe control TMDb ID");
  const probeRun = makeButton(doc, "probe-run", "Run probe...");
  const probeReveal = makeButton(
    doc,
    "probe-reveal",
    "Show probe report",
    true,
  );
  probeRow.append(
    refresh.label,
    cacheOnly.label,
    probeControl,
    probeRun,
    probeReveal,
  );
  const probeStatus = doc.createElement("p");
  probeStatus.id = "probe-status";
  probeStatus.className = "hint";
  const probeReport = doc.createElement("pre");
  probeReport.id = "probe-report";
  probeReport.className = "code-block";
  probeReport.hidden = true;
  probeBox.append(probeRow, probeStatus, probeReport);

  const restoreBox = doc.createElement("div");
  restoreBox.id = "restore-runner";
  const restoreRow = doc.createElement("div");
  restoreRow.className = "button-row";
  const restoreBackupChoose = makeButton(
    doc,
    "restore-backup-choose",
    "Choose backup export...",
  );
  const restoreCurrentChoose = makeButton(
    doc,
    "restore-current-choose",
    "Choose current export...",
  );
  const restoreRun = makeButton(doc, "restore-run", "Run restore");
  const restoreReveal = makeButton(
    doc,
    "restore-reveal",
    "Show restore folder",
    true,
  );
  restoreRow.append(
    restoreBackupChoose,
    restoreCurrentChoose,
    restoreRun,
    restoreReveal,
  );
  const restorePaths = doc.createElement("p");
  restorePaths.id = "restore-paths";
  restorePaths.className = "hint";
  const restoreReport = doc.createElement("pre");
  restoreReport.id = "restore-report";
  restoreReport.className = "code-block";
  restoreReport.hidden = true;
  restoreBox.append(restoreRow, restorePaths, restoreReport);

  container.replaceChildren(reviewBox, probeBox, restoreBox);
  return {
    reviewBox,
    reviewFilter,
    reviewInspect,
    reviewPrev,
    reviewNext,
    reviewInfo,
    reviewList,
    probeBox,
    probeRefresh: refresh.input,
    probeCacheOnly: cacheOnly.input,
    probeControl,
    probeRun,
    probeReveal,
    probeStatus,
    probeReport,
    restoreBox,
    restoreBackupChoose,
    restoreCurrentChoose,
    restoreRun,
    restoreReveal,
    restorePaths,
    restoreReport,
  };
}
