// export_tools.js: in-app round review inspector, confirmation-gated probe,
// and restore runner for the Export pane.
//
// Builds its own labeled DOM inside the container mounted by export_pane.js so
// export_pane.js and index.html stay concise. Every string from replies reaches
// the DOM through textContent only.

import { buildExportToolControls, buildReviewItem } from "./export_tools_ui.js";
import { inFolder } from "./reveal_line.js";
import { firstLine } from "./text.js";

export { buildExportToolControls };

/**
 * Wire review inspection, probe execution, and restore execution.
 * @param {Document} doc
 * @param {ReturnType<typeof buildExportToolControls>} ui
 * @param {{
 *   ask: (action: string, request: object) => Promise<any>,
 *   folder: () => string | null,
 *   service: () => string,
 *   round: () => string,
 *   setRunning: (running: boolean) => void,
 *   viewCheck?: () => () => boolean,
 * }} deps
 */
export function mountExportTools(doc, ui, deps) {
  let reviewPage = 1;
  let reviewTotalPages = 1;
  let reviewRequestId = 0;
  let localView = 0;
  let probing = false;
  let restoring = false;
  let activeJobs = 0;
  let currentService = deps.service();
  /** @type {string | null} */
  let probePath = null;
  /** @type {string | null} */
  let restoreDir = null;
  /** @type {string | null} */
  let backupPath = null;
  /** @type {string | null} */
  let currentPath = null;

  function clearInFlight() {
    localView += 1;
    probing = false;
    restoring = false;
    ui.probeRun.disabled = false;
    ui.restoreRun.disabled = false;
    if (activeJobs > 0) {
      activeJobs = 0;
      deps.setRunning(false);
    }
  }

  function captureView() {
    const mine = localView;
    const outer = deps.viewCheck ? deps.viewCheck() : () => true;
    return () => mine === localView && outer();
  }

  function updateRestorePaths() {
    const parts = [];
    parts.push(`Backup: ${backupPath ?? "not chosen"}`);
    parts.push(`Current: ${currentPath ?? "project account export"}`);
    ui.restorePaths.textContent = parts.join(" | ");
  }

  /**
   * Show inline preview entries returned directly by `run-export`.
   * @param {unknown} entries
   * @param {boolean} truncated
   */
  function showPreview(entries, truncated) {
    const list = Array.isArray(entries) ? entries : [];
    ui.reviewList.replaceChildren(
      ...list.map((entry) => buildReviewItem(doc, entry)),
    );
    ui.reviewInfo.textContent = truncated
      ? `Showing ${list.length} prioritized entries (use Inspect round review for all).`
      : list.length === 0
        ? "No review entries."
        : `${list.length} review ${list.length === 1 ? "entry" : "entries"}.`;
    ui.reviewPrev.disabled = true;
    ui.reviewNext.disabled = true;
  }

  /**
   * Load one page of a round's `review.json` with optional `kind` filter.
   * @param {string} [kindOverride]
   * @param {number} [page]
   */
  async function inspectReview(kindOverride, page = 1) {
    const folder = deps.folder();
    const round = deps.round();
    if (folder === null || round === "") {
      ui.reviewInfo.textContent = "Select a round first.";
      return;
    }
    if (kindOverride !== undefined) {
      ui.reviewFilter.value = kindOverride;
    }
    /** @type {Record<string, any>} */
    const request = {
      folder,
      service: deps.service(),
      round,
      page,
    };
    if (ui.reviewFilter.value !== "") {
      request.kind = ui.reviewFilter.value;
    }
    const current = captureView();
    reviewRequestId += 1;
    const reqId = reviewRequestId;
    const reply = await deps.ask("read-export-review", request);
    if (reply === null || !current() || reqId !== reviewRequestId) {
      return;
    }
    if (reply.exit !== 0) {
      ui.reviewInfo.textContent = firstLine(reply.report);
      ui.reviewList.replaceChildren();
      return;
    }
    const result = reply.result;
    reviewPage = result.page;
    reviewTotalPages = result.total_pages;
    ui.reviewList.replaceChildren(
      ...result.entries.map((entry) => buildReviewItem(doc, entry)),
    );
    const cut = result.truncated ? " (cut to fit)" : "";
    ui.reviewInfo.textContent = `Page ${result.page} of ${result.total_pages} (${result.total} total)${cut}.`;
    ui.reviewPrev.disabled = reviewPage <= 1;
    ui.reviewNext.disabled = reviewPage >= reviewTotalPages;
  }

  async function runProbe() {
    if (probing) {
      return;
    }
    const folder = deps.folder();
    const round = deps.round();
    if (folder === null || round === "") {
      ui.probeStatus.textContent = "Select a Letterboxd round first.";
      return;
    }
    const current = captureView();
    const cacheOnly = ui.probeCacheOnly.checked;
    const refresh = ui.probeRefresh.checked;
    probing = true;
    ui.probeRun.disabled = true;
    let started = false;
    try {
      if (!cacheOnly) {
        const answer = await deps.ask("confirm", {
          title: "Run probe against Letterboxd?",
          message:
            "Probe sends one request per TMDb ID to letterboxd.com (no cookies or account). " +
            "Letterboxd's terms of use forbid automated access without permission.",
          confirm: "Run Probe",
        });
        if (!current()) {
          return;
        }
        if (answer?.confirmed !== true) {
          ui.probeStatus.textContent = "Probe canceled.";
          return;
        }
      }
      /** @type {Record<string, any>} */
      const request = { folder, round, refresh, cache_only: cacheOnly };
      if (!cacheOnly) {
        request.confirmed = true;
      }
      const controlId = ui.probeControl.value.trim();
      if (controlId !== "") {
        request.control_id = controlId;
      }
      started = true;
      activeJobs += 1;
      deps.setRunning(true);
      const reply = await deps.ask("run-probe", request);
      if (reply === null || !current()) {
        return;
      }
      if (reply.exit === 2) {
        ui.probeStatus.textContent = firstLine(reply.report);
        return;
      }
      probePath =
        typeof reply.result?.report_path === "string"
          ? reply.result.report_path
          : null;
      ui.probeReveal.hidden = probePath === null;
      ui.probeReport.textContent = String(reply.result?.report_md ?? "");
      ui.probeReport.hidden = ui.probeReport.textContent === "";
      ui.probeStatus.textContent =
        reply.exit === 0
          ? "Probe complete: all films present."
          : reply.exit === 1
            ? "Probe finished with missing or unknown films."
            : firstLine(reply.report);
    } finally {
      if (current()) {
        probing = false;
        ui.probeRun.disabled = false;
        if (started) {
          activeJobs -= 1;
          if (activeJobs === 0) {
            deps.setRunning(false);
          }
        }
      }
    }
  }

  async function chooseExport(/** @type {"backup" | "current"} */ which) {
    const current = captureView();
    const chosen = await deps.ask("choose-file", {
      extensions: ["zip"],
      directories: true,
    });
    if (typeof chosen?.path !== "string" || !current()) {
      return;
    }
    if (which === "backup") {
      backupPath = chosen.path;
    } else {
      currentPath = chosen.path;
    }
    updateRestorePaths();
  }

  async function runRestore() {
    if (restoring) {
      return;
    }
    const folder = deps.folder();
    if (folder === null || backupPath === null) {
      ui.restorePaths.textContent = "Choose a backup export first.";
      return;
    }
    const current = captureView();
    /** @type {Record<string, any>} */
    const request = { folder, backup: backupPath };
    if (currentPath !== null) {
      request.current = currentPath;
    }
    restoring = true;
    ui.restoreRun.disabled = true;
    activeJobs += 1;
    deps.setRunning(true);
    try {
      const reply = await deps.ask("run-restore", request);
      if (reply === null || !current()) {
        return;
      }
      if (reply.exit === 2) {
        ui.restorePaths.textContent = firstLine(reply.report);
        return;
      }
      restoreDir =
        typeof reply.result?.out_dir === "string" ? reply.result.out_dir : null;
      ui.restoreReveal.hidden = reply.exit !== 0 || restoreDir === null;
      ui.restoreReport.textContent = String(
        reply.result?.restore_md || firstLine(reply.report),
      );
      ui.restoreReport.hidden = ui.restoreReport.textContent === "";
      updateRestorePaths();
    } finally {
      if (current()) {
        restoring = false;
        ui.restoreRun.disabled = false;
        activeJobs -= 1;
        if (activeJobs === 0) {
          deps.setRunning(false);
        }
      }
    }
  }

  ui.probeRefresh.addEventListener("change", () => {
    if (ui.probeRefresh.checked) {
      ui.probeCacheOnly.checked = false;
    }
  });
  ui.probeCacheOnly.addEventListener("change", () => {
    if (ui.probeCacheOnly.checked) {
      ui.probeRefresh.checked = false;
    }
  });
  ui.reviewInspect.addEventListener("click", () => inspectReview(undefined, 1));
  ui.reviewFilter.addEventListener("change", () => inspectReview(undefined, 1));
  ui.reviewPrev.addEventListener("click", () => {
    if (reviewPage > 1) {
      inspectReview(undefined, reviewPage - 1);
    }
  });
  ui.reviewNext.addEventListener("click", () => {
    if (reviewPage < reviewTotalPages) {
      inspectReview(undefined, reviewPage + 1);
    }
  });
  ui.probeRun.addEventListener("click", runProbe);
  ui.probeReveal.addEventListener("click", () => {
    const folder = deps.folder();
    if (folder !== null && probePath !== null) {
      deps.ask("reveal", { path: inFolder(folder, probePath) });
    }
  });
  ui.restoreBackupChoose.addEventListener("click", () =>
    chooseExport("backup"),
  );
  ui.restoreCurrentChoose.addEventListener("click", () =>
    chooseExport("current"),
  );
  ui.restoreRun.addEventListener("click", runRestore);
  ui.restoreReveal.addEventListener("click", () => {
    const folder = deps.folder();
    if (folder !== null && restoreDir !== null) {
      deps.ask("reveal", { path: inFolder(folder, restoreDir) });
    }
  });

  updateRestorePaths();

  return {
    showPreview,
    inspectReview,
    /** Options for `command-line` probe copy. */
    probeFields() {
      /** @type {Record<string, any>} */
      const out = {};
      if (ui.probeRefresh.checked) {
        out.refresh = true;
      }
      if (ui.probeCacheOnly.checked) {
        out.cache_only = true;
      }
      const ctrl = ui.probeControl.value.trim();
      if (ctrl !== "") {
        out.control_id = ctrl;
      }
      return out;
    },
    /** Optional `--current` path for `command-line` restore copy. */
    restoreCurrent: () => currentPath,
    /** Whether a probe or restore job is currently in flight. */
    isRunning() {
      return probing || restoring;
    },
    /** Cancel any active probe or restore job. */
    async stop() {
      if (activeJobs > 0) {
        await deps.ask("cancel", {});
      }
    },
    /** Hide Letterboxd-only probe/restore boxes on Goodreads. */
    setService(/** @type {string} */ service) {
      if (service !== currentService) {
        if (activeJobs > 0) {
          deps.ask("cancel", {});
        }
        currentService = service;
        clearInFlight();
      }
      const lb = service === "letterboxd";
      ui.probeBox.hidden = !lb;
      ui.restoreBox.hidden = !lb;
    },
    reset() {
      clearInFlight();
      reviewPage = 1;
      reviewTotalPages = 1;
      probePath = null;
      restoreDir = null;
      backupPath = null;
      currentPath = null;
      ui.reviewList.replaceChildren();
      ui.reviewInfo.textContent = "";
      ui.reviewPrev.disabled = true;
      ui.reviewNext.disabled = true;
      ui.probeReport.textContent = "";
      ui.probeReport.hidden = true;
      ui.probeReveal.hidden = true;
      ui.probeStatus.textContent = "";
      ui.restoreReport.textContent = "";
      ui.restoreReport.hidden = true;
      ui.restoreReveal.hidden = true;
      updateRestorePaths();
    },
  };
}
