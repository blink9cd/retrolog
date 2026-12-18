// review_pane.js: the review pane, the review tool's own page mounted in the app.
//
// The review tool's classic scripts (vendor/, loaded by index.html) define
// `RetrologReview`; its `mount(root, data, hooks)` draws a review into the
// pane's host and keeps answers only through the hooks handed to it. Here the
// hooks go over the bridge: `review-load` gives the review, its digest, and
// the answers autosaved for that digest; every choice is saved with
// `review-save` once the operator pauses (AUTOSAVE_MS); Forget saves none.
// Apply saves what is pending, then sends the picks to `review-apply`, which
// writes the overrides, and offers the resolve run again, since the
// overrides it reads have changed. Stop, shown while Apply runs, cancels it
// through the shell.
//
// A review too large for one reply is refused by `review-load`, naming the
// review tool's standalone page; the pane shows the runnable line that writes
// that page, with Copy, and Show in Finder once it exists
// (review_page_line.js). Each await is followed by a check that
// the pane still shows the same review of the same project, so an answer that
// arrives after a Close, an Open, or a switch to the other medium writes
// nothing. Every string from a review reaches the DOM through the review
// tool's own drawing, which sets textContent, or through textContent here.
import { mountReviewPageLine } from "./review_page_line.js";
import { viewCheck } from "./run_shared.js";
import { firstLine } from "./text.js";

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
 *   copy: (text: string, done: string) => Promise<void>,
 * }} ReviewDeps
 */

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
  return `Applied: ${written} written, ${kept} kept, ${undecided} undecided.`;
}

/**
 * Wire the review pane's elements.
 * @param {Record<string, any>} els
 * @param {ReviewDeps} deps
 */
export function mountReviewPane(els, deps) {
  let medium = "film";
  // Bumped by each show and reset, so a reply for a review no longer shown
  // writes nothing. `project` is the pane's own count of the projects it has
  // shown, bumped only by reset (an accepted Open, a Close): a refused Open
  // leaves it, so an Apply in flight then still settles here.
  let shown = 0;
  let project = 0;
  /** @type {{picks: () => object} | null} */
  let mounted = null;
  /** @type {{request: object, handle: any} | null} */
  let pending = null;
  // How many Applies are in flight, and whether Stop ended the last one.
  let applying = 0;
  let stopped = false;

  const say = (/** @type {string} */ text) => {
    els.status.textContent = text;
  };
  const pageLine = mountReviewPageLine(els.page, els.pageLine, {
    ...deps,
    say,
  });

  /** A check that nothing replaced this pane's review since it was taken. */
  const sameView = viewCheck(
    () => shown,
    () => project,
  );

  /** Save the answers waiting for the pause, at once; nothing when none. */
  async function flush() {
    if (pending === null) {
      return;
    }
    const { request, handle } = pending;
    pending = null;
    deps.delay.clear(handle);
    const current = sameView();
    const reply = await deps.ask("review-save", request);
    if (reply !== null && reply.exit !== 0 && current()) {
      say(`The answers were not saved: ${firstLine(reply.report)}`);
    }
  }

  /**
   * The mount's hooks for the review `sha` of `medium` in `folder`.
   * @param {string} folder @param {string} sha @param {unknown} saved
   */
  function hooks(folder, sha, saved) {
    const target = { folder, medium, sha };
    /** @param {Map<string, unknown>} answers */
    const schedule = (answers) => {
      if (pending !== null) {
        deps.delay.clear(pending.handle);
      }
      const request = { ...target, answers: Object.fromEntries(answers) };
      pending = { request, handle: deps.delay.set(flush, AUTOSAVE_MS) };
    };
    return {
      load: () => answersMap(saved),
      save: schedule,
      forget: () => {
        schedule(new Map());
        say("Forgot the saved answers for this review.");
        return flush();
      },
      // The app's window opens no link: each is shown as text, with Copy.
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
    const { review, sha, answers } = reply.result;
    mounted = deps
      .review()
      .mount(els.host, reviewData(review), hooks(folder, sha, answers));
    els.host.hidden = false;
    els.apply.disabled = false;
  }

  /** Clear what the last review left: its entries, refusal, and buttons. */
  function clear() {
    shown += 1;
    mounted = null;
    els.host.hidden = true;
    els.apply.disabled = true;
    els.rerun.hidden = true;
    els.entries.replaceChildren();
    pageLine.clear();
    say("");
  }

  /**
   * Show the review of `next` ("film" or "book"), loaded afresh; answers
   * still waiting for the pause are saved first.
   * @param {string} next
   */
  async function show(next) {
    // A later show, a Close, or an Open during the save takes over the pane.
    const before = sameView();
    await flush();
    if (!before()) {
      return;
    }
    clear();
    medium = next;
    els.heading.textContent = TITLES[/** @type {keyof typeof TITLES} */ (next)];
    const folder = /** @type {string} */ (deps.folder());
    const current = sameView();
    const reply = await deps.ask("review-load", { folder, medium });
    if (reply !== null && current()) {
      await showLoaded(reply, folder, current);
    }
  }

  async function apply() {
    if (mounted === null) {
      return;
    }
    const picks = mounted.picks();
    const request = { folder: deps.folder(), medium, picks };
    els.apply.disabled = true;
    // Taken before the save: picks from a review the pane left are never sent.
    const current = sameView();
    await flush();
    if (!current()) {
      return;
    }
    const reply = await sendApply(request);
    if (!current()) {
      return;
    }
    els.apply.disabled = false;
    if (reply === null) {
      say(stopped ? APPLY_STOPPED : NO_APPLY_REPLY);
      return;
    }
    if (reply.exit !== 0) {
      say(firstLine(reply.report));
      return;
    }
    say(appliedText(reply.result));
    deps.afterApply(reply.result);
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
  els.rerun.addEventListener("click", () => deps.showRun(`resolve-${medium}`));

  return {
    show,
    apply,
    flush,
    stop,
    /** Leave the review: what waits for the pause is saved, then dropped. */
    reset() {
      project += 1;
      const saving = flush();
      clear();
      return saving;
    },
  };
}
