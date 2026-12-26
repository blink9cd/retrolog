// exclude_box.js: the files a parse could not use, each with a one-click
// exclude, and the button that opens Settings at Excludes.
//
// A `no-medium` file (its name matches no media glob) is usually a music or
// other non-list file, and a `read-error` file may be one nobody needs; both
// are settled by an exclude. The tools match an exclude, as a glob, against
// the file's whole path from the lists folder, so the button saves that path
// with its glob characters escaped: a name holding `[2009]` or `*` then
// matches itself and nothing else. Every path reaches the DOM through
// textContent or an attribute.

/** The parse errors that excluding the file settles. */
const EXCLUDABLE_KINDS = new Set(["no-medium", "read-error"]);

/** How the walk names the lists folder itself, which no exclude should hide. */
const LISTS_FOLDER = ".";

/**
 * `path` as a glob that matches only itself, as Python's `glob.escape`.
 * @param {string} path
 */
export function escapeGlob(path) {
  return path.replace(/[*?[]/g, "[$&]");
}

/**
 * The relative path of each file a parse reply names in an excludable error,
 * once each, in the reply's order.
 * @param {Record<string, any>} result
 * @returns {string[]}
 */
export function excludableFiles(result) {
  if (!Array.isArray(result.items)) {
    return [];
  }
  const paths = result.items
    .filter((item) => EXCLUDABLE_KINDS.has(item?.kind))
    .map((item) => item.rel_path)
    .filter(
      (path) =>
        typeof path === "string" && path !== "" && path !== LISTS_FOLDER,
    );
  return [...new Set(paths)];
}

/**
 * Build the box's contents: `show(paths)` draws a row per file, or hides it with none.
 * @param {Document} doc
 * @param {HTMLElement} box
 * @param {{excludes: () => string[],
 *   exclude: (pattern: string) => Promise<void>,
 *   openSettings: () => void}} deps
 */
export function mountExcludeBox(doc, box, deps) {
  const heading = doc.createElement("h3");
  heading.textContent = "Files parse could not use";
  const list = doc.createElement("ul");
  list.id = "run-exclude-list";
  list.className = "exclude-list";
  const settings = doc.createElement("button");
  settings.type = "button";
  settings.id = "run-exclude-settings";
  settings.textContent = "Open Settings…";
  settings.addEventListener("click", () => deps.openSettings());
  box.replaceChildren(heading, list, settings);

  /** @param {string} path */
  function fileRow(path) {
    const pattern = escapeGlob(path);
    const excluded = deps.excludes().includes(pattern);
    const li = doc.createElement("li");
    li.className = "exclude-row";
    const code = doc.createElement("code");
    code.textContent = path;
    const button = doc.createElement("button");
    button.type = "button";
    button.textContent = excluded ? "Excluded" : "Exclude this file";
    button.setAttribute("aria-label", `${button.textContent}: ${path}`);
    button.disabled = excluded;
    button.addEventListener("click", () => deps.exclude(pattern));
    li.append(code, button);
    return li;
  }

  return {
    /** @param {string[]} paths */
    show(paths) {
      box.hidden = paths.length === 0;
      list.replaceChildren(...paths.map(fileRow));
    },
  };
}
