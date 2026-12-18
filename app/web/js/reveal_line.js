// reveal_line.js: a line of text naming a file in the project, with a Reveal
// button that shows that file in Finder (the shell's native `reveal`).
//
// A run whose list was too large for one reply says so with `truncated: true`
// and `whole`, the project-relative file or folder holding all of it
// (rl_app.md, "Reply bounds"); the review pane's line for a review too large
// for it (review_page_line.js) names the review tool's own page. The line's
// text goes to
// the DOM through textContent; only a project-relative path the reply names
// is revealed, joined to the open project's folder.
//
// A cut list whose whole lies inside a numbered round folder (a round's
// `round.json`) is shown as text only, with no Reveal: a round's files are
// held, and the handover's own reveal, after its confirm and its log, is the
// one way from the app to them.

/** A numbered round folder's name, as one segment of a path. */
const ROUND_SEGMENT = /^round-[0-9]{3,9}$/;

/**
 * Whether `path` lies inside (or is) a numbered round folder.
 * @param {string} path project-relative
 */
function inRound(path) {
  return path.split("/").some((segment) => ROUND_SEGMENT.test(segment));
}

/**
 * The cut notice for a reply's result, or null when nothing was cut.
 * @param {Record<string, any> | undefined} result
 * The path is null, so the line offers no Reveal, when the whole lies in a
 * round folder.
 * @returns {{text: string, path: string | null} | null}
 */
export function cutNotice(result) {
  if (result?.truncated !== true || typeof result.whole !== "string") {
    return null;
  }
  const text = `This list was cut to fit the reply; all of it is in ${result.whole}.`;
  return { text, path: inRound(result.whole) ? null : result.whole };
}

/**
 * `relative` under `folder`, with one slash between.
 * @param {string} folder
 * @param {string} relative
 */
export function inFolder(folder, relative) {
  return `${folder.replace(/\/+$/, "")}/${relative}`;
}

/**
 * Wire a reveal line: `els.box` (shown only with a notice), `els.text`, and
 * `els.reveal`, the button.
 * @param {{box: HTMLElement, text: HTMLElement, reveal: HTMLButtonElement}} els
 * @param {{folder: () => string | null,
 *   ask: (action: string, request: object) => Promise<any>}} deps
 */
export function mountRevealLine(els, deps) {
  /** @type {string | null} */
  let path = null;

  els.reveal.addEventListener("click", () => {
    const folder = deps.folder();
    if (folder !== null && path !== null) {
      deps.ask("reveal", { path: inFolder(folder, path) });
    }
  });

  return {
    /**
     * Show `notice`, or hide the line when it is null; a notice with no
     * path shows its text with no Reveal.
     * @param {{text: string, path: string | null} | null} notice
     */
    show(notice) {
      path = notice?.path ?? null;
      els.text.textContent = notice?.text ?? "";
      els.box.hidden = notice === null;
      els.reveal.hidden = path === null;
    },
  };
}
