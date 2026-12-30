// review_page_line.js: what the review pane offers for a review entry too large
// for the embedded pane.
//
// `review-load` refuses such a review, naming the review tool's own page
// (`page`, project-relative) and whether it exists yet (`page_exists`). The
// line offers an in-app Generate review page button (`run-review-page`), Open
// page (`open-file`), and Show in Finder (`reveal`). Every string reaches the
// DOM through textContent.
import { inFolder, mountRevealLine } from "./reveal_line.js";
import { firstLine } from "./text.js";

/** The only pages the line names: a resolve folder's review page. */
const REVIEW_PAGE = /^resolved-(?:films|books)\/review\.html$/;

/**
 * Whether `page` is a review page a refusal may name.
 * @param {unknown} page
 * @returns {page is string}
 */
export function isReviewPage(page) {
  return typeof page === "string" && REVIEW_PAGE.test(page);
}

/**
 * The line's text for `page`.
 * @param {string} page
 */
export function pageLineText(page) {
  return `This review entry is too large for the pane. Generate its standalone page, ${page}, here and open it:`;
}

/**
 * Wire the line: `page` is the reveal line (box, text, reveal), `line` holds
 * the optional Generate, Open, and legacy Command controls.
 * @param {{box: HTMLElement, text: HTMLElement, reveal: HTMLButtonElement}} page
 * @param {{generate?: HTMLButtonElement, open?: HTMLButtonElement,
 *   command: HTMLElement, copy: HTMLButtonElement}} line
 * @param {{folder: () => string | null,
 *   ask: (action: string, request: object) => Promise<any>,
 *   copy: (text: string, done: string) => Promise<void>,
 *   say: (text: string) => void,
 *   viewCheck?: () => () => boolean}} deps
 */
export function mountReviewPageLine(page, line, deps) {
  const reveal = mountRevealLine(page, deps);
  /** @type {string | null} */
  let currentPage = null;
  let currentMedium = "film";
  let generating = false;

  function setControls(
    /** @type {boolean} */ visible,
    /** @type {boolean} */ exists,
  ) {
    if (line.generate) {
      line.generate.hidden = !visible;
    }
    if (line.open) {
      line.open.hidden = !visible || !exists;
    }
    line.command.hidden = true;
    line.copy.hidden = true;
  }

  line.generate?.addEventListener("click", async () => {
    const folder = deps.folder();
    if (generating || folder === null || currentPage === null) {
      return;
    }
    const current = deps.viewCheck ? deps.viewCheck() : () => true;
    const targetPage = currentPage;
    const targetMedium = currentMedium;
    generating = true;
    line.generate.disabled = true;
    try {
      const reply = await deps.ask("run-review-page", {
        folder,
        medium: targetMedium,
      });
      if (reply === null || !current()) {
        return;
      }
      if (reply.exit !== 0 || reply.result?.page_exists !== true) {
        deps.say(firstLine(reply.report));
        return;
      }
      reveal.show({ text: pageLineText(targetPage), path: targetPage });
      setControls(true, true);
      deps.say(`Generated ${targetPage}.`);
    } finally {
      generating = false;
      line.generate.disabled = false;
    }
  });

  line.open?.addEventListener("click", () => {
    const folder = deps.folder();
    if (folder !== null && currentPage !== null) {
      deps.ask("open-file", { path: inFolder(folder, currentPage) });
    }
  });

  return {
    /** Hide the line. */
    clear() {
      currentPage = null;
      reveal.show(null);
      setControls(false, false);
    },
    /**
     * Show the refusal's page controls for `medium`.
     * @param {Record<string, any>} result
     * @param {string} medium
     * @param {() => boolean} current
     */
    async show(result, medium, current) {
      if (!isReviewPage(result.page) || !current()) {
        return;
      }
      currentPage = result.page;
      currentMedium = medium;
      const exists = result.page_exists === true;
      reveal.show({
        text: pageLineText(result.page),
        path: exists ? result.page : null,
      });
      setControls(true, exists);
    },
  };
}
