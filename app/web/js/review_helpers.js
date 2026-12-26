// review_helpers.js: pure formatting and pagination DOM helpers for review_pane.js.
//
// Keeps review_pane.js focused on bridge orchestration, autosave/flush, and
// Forget/Apply state transitions while preserving its public helper exports.

/** Default number of entries shown per page in the review pane. */
export const DEFAULT_PAGE_SIZE = 50;

/**
 * The data block `review-load` answers, with the defaults the review tool's
 * own reader fills in, so the drawing never meets a missing part.
 * @param {any} block
 */
export function reviewData(block) {
  const notShown = block?.not_shown ?? {};
  return {
    review_sha256: String(block?.review_sha256 ?? ""),
    not_shown: {
      errors: Number(notShown.errors ?? 0),
      applied: Number(notShown.applied ?? 0),
    },
    entries: Array.isArray(block?.entries) ? block.entries : [],
  };
}

/**
 * Autosaved answers (an object of entry keys to answers) as the Map the
 * mount's `load` hook returns; anything but an object reads as none.
 * @param {unknown} saved
 * @returns {Map<string, unknown>}
 */
export function answersMap(saved) {
  const isObject =
    saved !== null && typeof saved === "object" && !Array.isArray(saved);
  return new Map(isObject ? Object.entries(saved) : []);
}

/**
 * What the pane says after an apply the review tool accepted.
 * @param {Record<string, any>} result
 */
export function appliedText(result) {
  const { written, kept, undecided } = result;
  if ([written, kept, undecided].some((count) => count === null)) {
    return "Applied (counts unavailable).";
  }
  return `Applied: ${written} written, ${kept} kept, ${undecided} undecided.`;
}

/**
 * Human-readable pagination summary for the review bar.
 * @param {{page: number, total_pages: number, start: number, end: number, total_entries: number}} info
 */
export function paginationText(info) {
  return `Page ${info.page} of ${info.total_pages} (${info.start}-${info.end} of ${info.total_entries})`;
}

/**
 * Build the pagination bar controls inside `box`.
 * @param {HTMLElement} box
 */
export function buildPagination(box) {
  const doc = box.ownerDocument;
  const prev = doc.createElement("button");
  prev.type = "button";
  prev.id = "review-prev";
  prev.textContent = "Previous";
  const info = doc.createElement("span");
  info.id = "review-page-info";
  info.className = "hint";
  const next = doc.createElement("button");
  next.type = "button";
  next.id = "review-next";
  next.textContent = "Next";
  const label = doc.createElement("label");
  label.htmlFor = "review-page-size";
  label.textContent = "Per page";
  const size = doc.createElement("select");
  size.id = "review-page-size";
  for (const n of [25, 50, 100]) {
    const opt = doc.createElement("option");
    opt.value = String(n);
    opt.textContent = String(n);
    opt.selected = n === DEFAULT_PAGE_SIZE;
    size.append(opt);
  }
  box.replaceChildren(prev, info, next, label, size);
  return { box, prev, info, next, size };
}

/**
 * Update the pagination bar controls from `pagination` metadata, or hide them
 * when absent, returning `{ currentPage, totalPages }`.
 * @param {{box: HTMLElement, prev: HTMLButtonElement, info: HTMLElement, next: HTMLButtonElement}} controls
 * @param {any} pagination
 * @param {number} fallbackPage
 */
export function renderPagination(controls, pagination, fallbackPage) {
  if (!pagination || pagination.total_entries === 0) {
    controls.box.hidden = true;
    return { currentPage: fallbackPage, totalPages: 1 };
  }
  const currentPage = pagination.page;
  const totalPages = pagination.total_pages;
  controls.info.textContent = paginationText(pagination);
  controls.prev.disabled = currentPage <= 1;
  controls.next.disabled = currentPage >= totalPages;
  controls.box.hidden = false;
  return { currentPage, totalPages };
}

/**
 * Wire the review pane's Rerun, Open review.md, and Edit overrides.toml links.
 * @param {Record<string, any>} els
 * @param {() => string} getMedium
 * @param {{
 *   folder: () => string | null,
 *   ask: (action: string, request: object) => Promise<any>,
 *   showRun: (stage: string) => void,
 *   openOverrides?: () => void,
 * }} deps
 */
export function wireReviewLinks(els, getMedium, deps) {
  els.rerun.addEventListener("click", () =>
    deps.showRun(`resolve-${getMedium()}`),
  );
  els.openMd?.addEventListener("click", () => {
    const folder = deps.folder();
    if (folder !== null) {
      const base = folder.replace(/\/+$/, "");
      const dir = getMedium() === "film" ? "resolved-films" : "resolved-books";
      deps.ask("open-file", { path: `${base}/${dir}/review.md` });
    }
  });
  els.editOverrides?.addEventListener("click", () => {
    if (deps.openOverrides) {
      deps.openOverrides();
    } else {
      deps.ask("open-settings", { target: "overrides" });
    }
  });
}

/**
 * Confirm before forgetting saved answers across multiple review pages.
 * @param {(action: string, request: object) => Promise<any>} ask
 * @param {number} totalPages
 */
export function confirmMultiPageForget(ask, totalPages) {
  return ask("confirm", {
    title: "Forget all saved answers?",
    message:
      `This review has ${totalPages} pages. Forgetting clears your saved ` +
      `answers across all ${totalPages} pages and resets selections on this page.`,
    confirm: "Forget Saved Answers",
  });
}

/**
 * Wire Prev, Next, and Per-page controls for review pagination.
 * @param {{prev: HTMLElement, next: HTMLElement, size: HTMLSelectElement}} pagination
 * @param {{get: () => {medium: string, currentPage: number, totalPages: number},
 *   show: (medium: string, page: number, size?: number) => Promise<any>}} ops
 */
export function wirePagination(pagination, ops) {
  pagination.prev.addEventListener("click", () => {
    const { medium, currentPage } = ops.get();
    if (currentPage > 1) {
      ops.show(medium, currentPage - 1);
    }
  });
  pagination.next.addEventListener("click", () => {
    const { medium, currentPage, totalPages } = ops.get();
    if (currentPage < totalPages) {
      ops.show(medium, currentPage + 1);
    }
  });
  pagination.size.addEventListener("change", () => {
    const { medium } = ops.get();
    const nextSize = Number(pagination.size.value) || DEFAULT_PAGE_SIZE;
    ops.show(medium, 1, nextSize);
  });
}
