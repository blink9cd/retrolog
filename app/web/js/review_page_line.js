// review_page_line.js: what the review pane offers for a review too large for
// it.
//
// `review-load` refuses such a review, naming the review tool's own page
// (`page`, project-relative) and whether it exists yet (`page_exists`). The
// line says so, shows the runnable command that writes the page (the core
// `command-line` action's `review-page` line, as pasted it runs) with Copy,
// and offers Show in Finder only once the page exists, since revealing a file
// not there shows nothing. Every string reaches the DOM through textContent.
import { mountRevealLine } from "./reveal_line.js";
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
  return `Write the review's own page, ${page}, with this command, then open it:`;
}

/**
 * Wire the line: `page` is the reveal line (box, text, reveal), `line` the
 * command and its Copy.
 * @param {{box: HTMLElement, text: HTMLElement, reveal: HTMLButtonElement}} page
 * @param {{command: HTMLElement, copy: HTMLButtonElement}} line
 * @param {{folder: () => string | null,
 *   ask: (action: string, request: object) => Promise<any>,
 *   copy: (text: string, done: string) => Promise<void>,
 *   say: (text: string) => void}} deps
 */
export function mountReviewPageLine(page, line, deps) {
  const reveal = mountRevealLine(page, deps);
  let command = "";

  line.copy.addEventListener("click", () =>
    deps.copy(command, "Copied the command."),
  );

  /** @param {string} text */
  function setCommand(text) {
    command = text;
    line.command.textContent = text;
    line.copy.hidden = text === "";
  }

  return {
    /** Hide the line. */
    clear() {
      reveal.show(null);
      setCommand("");
    },
    /**
     * Show the refusal's page for `medium`, and ask for its command line;
     * `current` says whether the pane still shows that refusal after the ask.
     * A result naming no review page shows nothing.
     * @param {Record<string, any>} result
     * @param {string} medium
     * @param {() => boolean} current
     */
    async show(result, medium, current) {
      if (!isReviewPage(result.page)) {
        return;
      }
      const path = result.page_exists === true ? result.page : null;
      reveal.show({ text: pageLineText(result.page), path });
      const reply = await deps.ask("command-line", {
        folder: deps.folder(),
        run: "review-page",
        fields: { medium },
      });
      if (reply === null || !current()) {
        return;
      }
      if (reply.exit !== 0) {
        deps.say(firstLine(reply.report));
        return;
      }
      setCommand(String(reply.result.text));
    },
  };
}
