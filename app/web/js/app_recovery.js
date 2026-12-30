// app_recovery.js: oversized project.json recovery buttons and Doctor row
// action dispatch, keeping app.js concise.

import { inFolder } from "./reveal_line.js";
import { firstLine } from "./text.js";

/**
 * Show or clear recovery buttons in `#problem-actions` for a failed project open.
 * @param {Document} doc
 * @param {HTMLElement | null} box
 * @param {{
 *   ask: (action: string, request: object) => Promise<any>,
 *   openProject: (folder: string) => Promise<void>,
 *   say: (text: string) => void,
 *   refuse: (action: string, report: unknown) => void,
 * }} deps
 */
export function mountProjectRecovery(doc, box, deps) {
  let offer = 0;

  function clear() {
    offer += 1;
    if (box) {
      box.replaceChildren();
      box.hidden = true;
    }
  }

  /**
   * Offer Clear ticks and Show in Finder when `open-project` failed on `folder`.
   * @param {string} folder
   * @param {string} report
   */
  function offerForOpenFailure(folder, report) {
    offer += 1;
    const mine = offer;
    if (!box) {
      return;
    }
    const text = String(report);
    const oversized = text.includes("too large") || text.includes("no room");
    const buttons = [];
    if (oversized) {
      const clearBtn = doc.createElement("button");
      clearBtn.type = "button";
      clearBtn.id = "recovery-clear-ticks";
      clearBtn.textContent = "Clear ticks and reopen…";
      clearBtn.addEventListener("click", async () => {
        const answer = await deps.ask("confirm", {
          title: "Clear ticks in project.json?",
          message:
            "This clears saved operator handover ticks in project.json so the project fits the reply budget again. Handover history and export files are kept.",
          confirm: "Clear Ticks",
        });
        if (answer?.confirmed !== true || mine !== offer) {
          return;
        }
        const reply = await deps.ask("recover-project", {
          folder,
          op: "clear-stale-ticks",
        });
        if (reply === null || mine !== offer) {
          return;
        }
        if (reply.exit !== 0) {
          deps.refuse("recover-project", reply.report);
          return;
        }
        clear();
        deps.say("Cleared stale ticks in project.json.");
        await deps.openProject(folder);
      });
      buttons.push(clearBtn);
    }
    const notProject = text.includes("is not a retrolog project");
    if (!notProject && (oversized || text.includes("project.json"))) {
      const revealBtn = doc.createElement("button");
      revealBtn.type = "button";
      revealBtn.id = "recovery-reveal-project";
      revealBtn.textContent = "Show project.json in Finder";
      revealBtn.addEventListener("click", () => {
        deps.ask("reveal", { path: inFolder(folder, "project.json") });
      });
      buttons.push(revealBtn);
    }
    box.replaceChildren(...buttons);
    box.hidden = buttons.length === 0;
  }

  return { clear, offerForOpenFailure };
}

/**
 * Execute one Doctor row action button.
 * @param {{id: string, label: string, target?: string, path?: string, service?: string}} action
 * @param {{
 *   folder: () => string | null,
 *   ask: (action: string, request: object) => Promise<any>,
 *   openSettings: (target?: any) => void,
 *   configureToken: () => Promise<any>,
 *   showExport: (service: string) => void,
 *   rerunDoctor: () => Promise<any>,
 *   refuse: (action: string, report: unknown) => void,
 *   say: (text: string) => void,
 * }} deps
 */
export async function runDoctorAction(action, deps) {
  const folder = deps.folder();
  if (action.id === "open-settings") {
    deps.openSettings(action.target ?? null);
  } else if (action.id === "open-secret-sheet") {
    await deps.configureToken();
    await deps.rerunDoctor();
  } else if (action.id === "open-file" && folder !== null && action.path) {
    deps.ask("open-file", { path: inFolder(folder, action.path) });
  } else if (action.id === "reveal" && folder !== null && action.path) {
    deps.ask("reveal", { path: inFolder(folder, action.path) });
  } else if (action.id === "open-export" && action.service) {
    deps.showExport(action.service);
  } else if (
    (action.id === "clear-stale-ticks" ||
      action.id === "move-handovers-aside") &&
    folder !== null
  ) {
    const answer = await deps.ask("confirm", {
      title:
        action.id === "clear-stale-ticks"
          ? "Clear ticks in project.json?"
          : "Move handovers.json aside?",
      message:
        action.id === "clear-stale-ticks"
          ? "This clears saved handover ticks so project.json fits its budget."
          : "The unreadable handovers.json will be renamed to a backup file.",
      confirm: action.id === "clear-stale-ticks" ? "Clear Ticks" : "Move Aside",
    });
    if (answer?.confirmed !== true || folder !== deps.folder()) {
      return;
    }
    const reply = await deps.ask("recover-project", {
      folder,
      op: action.id,
    });
    if (reply === null || folder !== deps.folder()) {
      return;
    }
    if (reply.exit !== 0) {
      deps.refuse("recover-project", reply.report);
      return;
    }
    deps.say(firstLine(reply.report));
    await deps.rerunDoctor();
  }
}

/**
 * Create the main window's sidebar/nav view switcher and event router helpers.
 * @param {Record<string, any>} els
 * @param {Record<string, any>} views
 */
export function makeViewSwitcher(els, views) {
  /** @type {Record<string, (key: string) => string>} */
  const ids = {
    run: (key) => `nav-${key}`,
    review: (key) => `nav-review-${key}`,
    export: (key) => `nav-export-${key}`,
  };
  /** @param {"run" | "review" | "export"} view @param {string} key */
  return function showView(view, key) {
    for (const [name, section] of Object.entries(els.views)) {
      section.hidden = name !== view;
    }
    const id = ids[view](key);
    for (const button of els.nav.querySelectorAll("button")) {
      button.toggleAttribute("aria-current", button.id === id);
    }
    views[view].show(key);
  };
}

/**
 * Attach top-level toolbar, prompt, problem dismiss, and sidebar click handlers.
 * @param {Record<string, any>} els
 * @param {{
 *   chooseProject: (action: string) => void,
 *   clearRecovery: () => void,
 *   showView: (view: "run" | "review" | "export", key: string) => void,
 * }} ops
 */
export function wireMainControls(els, ops) {
  for (const button of [els.newProject, els.emptyNew]) {
    button.addEventListener("click", () => ops.chooseProject("new-project"));
  }
  for (const button of [els.openProject, els.emptyOpen]) {
    button.addEventListener("click", () => ops.chooseProject("open-project"));
  }
  els.problemDismiss.addEventListener("click", () => {
    ops.clearRecovery();
    els.problem.hidden = true;
  });
  els.nav.addEventListener("click", (event) => {
    const button = /** @type {HTMLElement} */ (event.target).closest("button");
    if (button?.dataset.stage !== undefined) {
      ops.showView("run", button.dataset.stage);
    } else if (button?.dataset.review !== undefined) {
      ops.showView("review", button.dataset.review);
    } else if (button?.dataset.export !== undefined) {
      ops.showView("export", button.dataset.export);
    }
  });
}

/**
 * Create the main window's shell event router (`window-sync`, `recent-missing`, `menu`).
 * @param {Record<string, any>} menu
 * @param {{
 *   onSync: (incoming: Record<string, any>) => void,
 *   onRecentMissing: (path: unknown) => void,
 * }} handlers
 */
export function makeMainEventHandler(menu, handlers) {
  return function onEvent(/** @type {Record<string, any>} */ message) {
    if (
      message.event === "window-sync" &&
      message.state !== null &&
      typeof message.state === "object" &&
      !Array.isArray(message.state)
    ) {
      handlers.onSync(message.state);
    } else if (message.event === "recent-missing") {
      handlers.onRecentMissing(message.path);
    } else if (message.event === "menu" && Object.hasOwn(menu, message.item)) {
      menu[/** @type {string} */ (message.item)](message);
    }
  };
}
