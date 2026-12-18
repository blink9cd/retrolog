// open_state.js: what the page frame shows with and without a project.
//
// With no project open the sidebar and every pane are hidden (and inert, so
// nothing in them is reachable), and one centered prompt offers New project
// and Open project. The header names the open folder by its last path part,
// with the whole path, home shortened to `~`, as the tooltip.
import { shortenPaths } from "./notice.js";
import { folderName } from "./text.js";

/** What the header says with no project open. */
export const NO_PROJECT = "No project open";

/**
 * @typedef {{projectName: HTMLElement, workspace: HTMLElement,
 *   emptyPrompt: HTMLElement}} FrameElements
 */

/**
 * Name `folder` in the header, or say no project is open when it is null.
 * @param {FrameElements} els
 * @param {string | null} folder
 */
export function nameProject(els, folder) {
  if (folder === null) {
    els.projectName.textContent = NO_PROJECT;
    els.projectName.removeAttribute("title");
    return;
  }
  els.projectName.textContent = folderName(folder);
  els.projectName.title = shortenPaths(folder);
}

/**
 * Show the workspace (sidebar and panes) when a project is open, else the
 * prompt.
 * @param {FrameElements} els
 * @param {boolean} open
 */
export function showWorkspace(els, open) {
  els.workspace.hidden = !open;
  els.workspace.toggleAttribute("inert", !open);
  els.emptyPrompt.hidden = open;
}
