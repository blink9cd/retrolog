// review_pane.js: the review pane, the review tool's own page mounted in the app,
// with full in-app pagination for large reviews.
//
// The review tool's classic scripts (vendor/, loaded by index.html) define
// `RetrologReview`; its `mount(root, data, hooks)` draws a review into the
// pane's host and keeps answers only through the hooks handed to it. Here the
// hooks go over the bridge: `review-load` gives one page of the review, its
// digest, its pagination metadata, and the answers autosaved for that digest;
// every choice is saved with `review-save` once the operator pauses
// (AUTOSAVE_MS), merging across pages when paginated; Forget clears saved
// answers. Apply saves what is pending, then sends the picks (or `from_saved:
// true` when paginated across multiple pages) to `review-apply`, which writes
// the overrides, and offers the resolve run again.
import {
  DEFAULT_PAGE_SIZE,
  answersMap,
  appliedText,
  buildPagination,
  confirmMultiPageForget,
  paginationText,
  renderPagination,
  reviewData,
  wirePagination,
  wireReviewLinks,
} from "./review_helpers.js";
import { mountReviewPageLine } from "./review_page_line.js";
import { mountTomlErrorBox, tomlErrorFrom, viewCheck } from "./run_shared.js";
import { firstLine } from "./text.js";

export {
  DEFAULT_PAGE_SIZE,
  answersMap,
  appliedText,
  paginationText,
  reviewData,
};

/** How long the pane waits after a choice before saving the answers. */
export const AUTOSAVE_MS = 500;

/** Each medium's pane title. */
const TITLES = Object.freeze({ film: "Review films", book: "Review books" });

/**
 * What the pane says when Apply got no reply: the bridge's problem panel names
 * the failure, but not whether the review tool wrote overrides.toml first.
 */
export const NO_APPLY_REPLY =
  "No reply to Apply: the picks may not be applied. Show the review again to see.";

/** What the pane says when Stop ended Apply: it may have written some picks. */
export const APPLY_STOPPED =
  "Apply stopped: the picks may not all be applied. Show the review again to see.";

/**
 * @typedef {{set: (fn: () => void, ms: number) => any,
 *   clear: (handle: any) => void}} Delay
 * @typedef {{
 *   ask: (action: string, request: object) => Promise<any>,
 *   folder: () => string | null,
 *   review: () => any,
 *   delay: Delay,
 *   afterApply: (result: Record<string, any>) => void,
 *   showRun: (stage: string) => void,
 *   openOverrides?: () => void,
 *   copy: (text: string, done: string) => Promise<void>,
 * }} ReviewDeps
 */

/**
 * Wire the review pane's elements.
 * @param {Record<string, any>} els
 * @param {ReviewDeps} deps
 */
export function mountReviewPane(els, deps) {
  els.pagination = buildPagination(els.paginationBox);
  let medium = "film";
  let shown = 0;
  let project = 0;
  let currentPage = 1;
  let pageSize = DEFAULT_PAGE_SIZE;
  let totalPages = 1;
  /** @type {{picks: () => object} | null} */
  let mounted = null;
  /** @type {{request: object, handle: any} | null} */
  let pending = null;
  /** @type {Promise<boolean> | null} */
  let inFlight = null;
  let applyGuard = 0;
  let applying = 0;
  let stopped = false;
  let forgetting = false;
  let forgotten = 0;
  let lastSaveError = "";

  const say = (/** @type {string} */ text) => {
    els.status.textContent = text;
  };
  const sameView = viewCheck(
    () => shown,
    () => project,
  );
  const pageLine = mountReviewPageLine(els.page, els.pageLine, {
    ...deps,
    say,
    viewCheck: sameView,
  });
  const tomlErrorBox = els.tomlError
    ? mountTomlErrorBox(els.tomlError, deps)
    : null;

  /** Cancel any scheduled autosave timer and drop the pending request. */
  function clearPending() {
    if (pending !== null && pending.handle !== null) {
      deps.delay.clear(pending.handle);
    }
    pending = null;
  }

  /**
   * Send one `review-save` request, updating status and preserving pending on failure.
   * @param {object} request
   * @param {boolean} keepOnFailure
   */
  async function sendSave(request, keepOnFailure) {
    const current = sameView();
    const forgotAtStart = forgotten;
    const reply = await deps.ask("review-save", request);
    if (reply === null || reply.exit !== 0) {
      if (current()) {
        const detail = reply === null ? "." : `: ${firstLine(reply.report)}`;
        const message = `The answers were not saved${detail}`;
        lastSaveError = message;
        if (forgotAtStart === forgotten) {
          if (keepOnFailure) {
            pending = pending ?? { request, handle: null };
          }
          say(message);
        }
      }
      return false;
    }
    return true;
  }

  /**
   * Run `request` as the active `inFlight` save, clearing the handle on settle.
   * @param {object} request
   * @param {boolean} keepOnFailure
   */
  function startSave(request, keepOnFailure) {
    /** @type {Promise<boolean> | null} */
    let run = null;
    run = (async () => {
      try {
        return await sendSave(request, keepOnFailure);
      } finally {
        if (inFlight === run) {
          inFlight = null;
        }
      }
    })();
    inFlight = run;
    return run;
  }

  /**
   * Save the answers waiting for the pause, at once; true when nothing failed.
   * @param {boolean} [keepOnFailure]
   */
  async function flush(keepOnFailure = true) {
    while (inFlight !== null) {
      if (!(await inFlight)) {
        return false;
      }
    }
    if (pending === null) {
      return true;
    }
    const { request } = pending;
    clearPending();
    return startSave(request, keepOnFailure);
  }

  /**
   * Guard Forget against double-triggers and confirm before wiping multiple pages.
   * @param {() => void} runForget
   */
  async function startForget(runForget) {
    if (forgetting) {
      return;
    }
    forgetting = true;
    const current = sameView();
    if (totalPages > 1) {
      const answer = await confirmMultiPageForget(deps.ask, totalPages);
      if (!current()) {
        return;
      }
      if (answer?.confirmed !== true) {
        forgetting = false;
        say("Kept saved answers.");
        return;
      }
    }
    runForget();
  }

  /**
   * Mount `reviewObj` into the host and wire guarded Forget handling.
   * @param {string} folder @param {string} sha @param {any} reviewObj @param {unknown} saved
   */
  function mountCurrent(folder, sha, reviewObj, saved) {
    mounted = deps
      .review()
      .mount(
        els.host,
        reviewData(reviewObj),
        hooks(folder, sha, reviewObj, saved),
      );
    const forgetBtn = /** @type {HTMLButtonElement} */ (
      els.host.querySelector("#forget-picks")
    );
    const runForget = /** @type {() => void} */ (forgetBtn.onclick);
    forgetBtn.onclick = () => startForget(runForget);
  }

  /**
   * The mount's hooks for the review `sha` of `medium` in `folder`.
   * @param {string} folder @param {string} sha @param {any} reviewObj @param {unknown} saved
   */
  function hooks(folder, sha, reviewObj, saved) {
    const target = { folder, medium, sha };
    const knownAnswers = answersMap(saved);
    /** @type {Map<string, unknown> | null} */
    let pickedDuringForget = null;
    /** @param {Map<string, unknown>} answers @param {boolean} [merge] */
    const schedule = (answers, merge = totalPages > 1) => {
      clearPending();
      const extra = merge ? { merge: true } : {};
      const request = {
        ...target,
        ...extra,
        answers: Object.fromEntries(answers),
      };
      pending = { request, handle: deps.delay.set(flush, AUTOSAVE_MS) };
    };
    return {
      load: () => answersMap(saved),
      save: (/** @type {Map<string, unknown>} */ answers) => {
        for (const [key, value] of answers) {
          knownAnswers.set(key, value);
        }
        if (pickedDuringForget !== null) {
          pickedDuringForget = new Map(answers);
        }
        schedule(answers);
      },
      forget: async () => {
        const current = sameView();
        const previousPending = pending;
        clearPending();
        pickedDuringForget = new Map();
        let ok;
        /** @type {Map<string, unknown>} */
        let midFlight;
        try {
          ok = await startSave({ ...target, answers: {} }, false);
        } finally {
          midFlight = pickedDuringForget;
          pickedDuringForget = null;
          if (current()) {
            forgetting = false;
          }
        }
        if (!current()) {
          return;
        }
        if (!ok) {
          if (pending === null && previousPending !== null) {
            pending = { request: previousPending.request, handle: null };
          } else if (pending !== null) {
            schedule(knownAnswers);
          }
          mountCurrent(
            folder,
            sha,
            reviewObj,
            Object.fromEntries(knownAnswers),
          );
          return;
        }
        forgotten += 1;
        if (midFlight.size === 0) {
          clearPending();
        }
        if (totalPages > 1) {
          const after =
            midFlight.size > 0 ? Object.fromEntries(midFlight) : null;
          mountCurrent(folder, sha, reviewObj, after);
          say("Forgot the saved answers across all pages of this review.");
        } else {
          knownAnswers.clear();
          for (const [key, value] of midFlight) {
            knownAnswers.set(key, value);
          }
          say("Forgot the saved answers for this review.");
        }
      },
      linkAsText: (/** @type {string} */ url) => {
        deps.copy(url, "Copied the link.");
      },
    };
  }

  /**
   * Show the review, or the refusal naming its standalone page.
   * @param {any} reply @param {string} folder @param {() => boolean} current
   */
  async function showLoaded(reply, folder, current) {
    if (reply.exit !== 0) {
      say(firstLine(reply.report));
      await pageLine.show(reply.result ?? {}, medium, current);
      return;
    }
    const { review, sha, answers, pagination } = reply.result;
    ({ currentPage, totalPages } = renderPagination(
      els.pagination,
      pagination,
      currentPage,
    ));
    mountCurrent(folder, sha, review, answers);
    els.host.hidden = false;
    els.apply.disabled = false;
  }

  /** Clear what the last review left: its entries, refusal, pagination, and buttons. */
  function clear() {
    shown += 1;
    mounted = null;
    totalPages = 1;
    forgetting = false;
    inFlight = null;
    lastSaveError = "";
    clearPending();
    els.host.hidden = true;
    els.pagination.box.hidden = true;
    els.apply.disabled = true;
    els.rerun.hidden = true;
    els.entries.replaceChildren();
    pageLine.clear();
    tomlErrorBox?.show(null);
    say("");
  }

  /**
   * Load `next` ("film" or "book") at `targetPage` (default 1), flushing pending
   * answers first. Aborts without clearing if the flush fails.
   * @param {string} next
   * @param {number} [targetPage]
   * @param {number} [nextPageSize]
   */
  async function show(next, targetPage = 1, nextPageSize = pageSize) {
    applyGuard += 1;
    const before = sameView();
    const saved = await flush();
    if (!before()) {
      return false;
    }
    if (!saved) {
      els.pagination.size.value = String(pageSize);
      say(`Could not leave this page: ${lastSaveError}`);
      return false;
    }
    pageSize = nextPageSize;
    clear();
    medium = next;
    currentPage = targetPage;
    els.heading.textContent = TITLES[/** @type {keyof typeof TITLES} */ (next)];
    const folder = /** @type {string} */ (deps.folder());
    const current = sameView();
    const request =
      targetPage === 1 && pageSize === DEFAULT_PAGE_SIZE
        ? { folder, medium }
        : { folder, medium, page: targetPage, page_size: pageSize };
    const reply = await deps.ask("review-load", request);
    if (reply !== null && current()) {
      await showLoaded(reply, folder, current);
    }
    return true;
  }

  async function apply() {
    if (mounted === null) {
      return;
    }
    const request =
      totalPages > 1
        ? { folder: deps.folder(), medium, from_saved: true }
        : { folder: deps.folder(), medium, picks: mounted.picks() };
    els.apply.disabled = true;
    const current = sameView();
    const guard = applyGuard;
    const saved = await flush();
    if (!current()) {
      return;
    }
    if (!saved) {
      els.apply.disabled = false;
      say(`Not applied: ${lastSaveError}`);
      return;
    }
    if (guard !== applyGuard) {
      return;
    }
    const projectAtStart = project;
    const reply = await sendApply(request);
    if (reply !== null && reply.exit === 0 && projectAtStart === project) {
      deps.afterApply(reply.result);
    }
    if (!current()) {
      return;
    }
    els.apply.disabled = false;
    if (reply === null) {
      say(stopped ? APPLY_STOPPED : NO_APPLY_REPLY);
      return;
    }
    if (reply.exit !== 0) {
      const tomlErr = tomlErrorFrom("Apply picks", reply);
      if (tomlErr !== null && tomlErrorBox !== null) {
        tomlErrorBox.show(tomlErr);
        say("");
      } else {
        tomlErrorBox?.show(null);
        say(firstLine(reply.report));
      }
      return;
    }
    tomlErrorBox?.show(null);
    say(appliedText(reply.result));
    els.rerun.hidden = false;
  }

  /**
   * Send `request` to `review-apply`, with Stop shown while it runs.
   * @param {object} request
   */
  async function sendApply(request) {
    applying += 1;
    stopped = false;
    els.stop.hidden = false;
    try {
      return await deps.ask("review-apply", request);
    } finally {
      applying -= 1;
      els.stop.hidden = applying === 0;
    }
  }

  /** Stop the Apply in flight, if any: its call then ends `canceled`. */
  async function stop() {
    if (applying > 0) {
      stopped = true;
      await deps.ask("cancel", {});
    }
  }

  els.apply.addEventListener("click", apply);
  els.stop.addEventListener("click", stop);
  wireReviewLinks(els, () => medium, deps);
  wirePagination(els.pagination, {
    get: () => ({ medium, currentPage, totalPages }),
    show,
  });

  return {
    show,
    apply,
    flush,
    stop,
    /** Leave the review: what waits for the pause is saved, then dropped. */
    reset() {
      project += 1;
      const prior = inFlight;
      const waiting = pending?.request ?? null;
      const queued = waiting === null ? null : sendSave(waiting, false);
      clear();
      if (queued === null) {
        return prior ?? Promise.resolve(true);
      }
      if (prior === null) {
        return queued;
      }
      return Promise.all([prior, queued]).then(([a, b]) => a && b);
    },
  };
}
