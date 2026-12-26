// doctor_panel.js: renders the Preflight / Doctor checklist in the main window.
//
// Triggered by the `App > Preflight / Doctor…` menu item (`doctor_action` in
// retrolog.page-app.json) and usable whether or not a project is open.

/** Human-readable status labels for doctor check items. */
const STATUS_LABELS = Object.freeze({
  ok: "OK",
  warn: "Warning",
  fail: "Fail",
});

/** Allowed action identifiers rendered as inline buttons on Doctor rows. */
const ALLOWED_ACTIONS = new Set([
  "open-settings",
  "open-secret-sheet",
  "open-file",
  "reveal",
  "open-export",
  "clear-stale-ticks",
  "move-handovers-aside",
]);

/**
 * Format one doctor check row into an `<li>` element, with an optional action button.
 * @param {Document} doc
 * @param {{id: string, label: string, status: string, detail: string,
 *   action?: {id: string, label: string, target?: string, path?: string, service?: string}}} check
 * @param {(action: {id: string, label: string, target?: string, path?: string, service?: string}) => void} [onAction]
 */
export function buildDoctorRow(doc, check, onAction) {
  const li = doc.createElement("li");
  li.className = `doctor-row doctor-${check.status}`;
  const badge = doc.createElement("span");
  badge.className = "doctor-badge";
  badge.textContent =
    STATUS_LABELS[/** @type {keyof typeof STATUS_LABELS} */ (check.status)] ??
    check.status;
  const label = doc.createElement("strong");
  label.textContent = `${check.label}: `;
  const detail = doc.createElement("span");
  detail.textContent = check.detail;
  li.append(badge, label, detail);
  const action = check.action;
  if (
    onAction &&
    action !== undefined &&
    typeof action.id === "string" &&
    ALLOWED_ACTIONS.has(action.id) &&
    typeof action.label === "string"
  ) {
    const button = doc.createElement("button");
    button.type = "button";
    button.className = "doctor-action";
    button.textContent = action.label;
    button.addEventListener("click", () => onAction(action));
    li.append(button);
  }
  return li;
}

/**
 * Wire the Doctor panel's container and backend `doctor` call.
 * @param {Document} doc
 * @param {HTMLElement} box
 * @param {{
 *   ask: (action: string, request: object) => Promise<any>,
 *   folder: () => string | null,
 *   refuse: (action: string, report: unknown) => void,
 *   onAction?: (action: {id: string, label: string, target?: string, path?: string, service?: string}) => void,
 * }} deps
 */
export function mountDoctorPanel(doc, box, deps) {
  let lastAction = "doctor";
  const header = doc.createElement("div");
  header.className = "doctor-header";
  const heading = doc.createElement("h2");
  heading.id = "doctor-heading";
  heading.textContent = "Preflight / Doctor";
  const buttons = doc.createElement("div");
  buttons.className = "button-row";
  const rerun = doc.createElement("button");
  rerun.type = "button";
  rerun.id = "doctor-rerun";
  rerun.textContent = "Re-run";
  const dismiss = doc.createElement("button");
  dismiss.type = "button";
  dismiss.id = "doctor-dismiss";
  dismiss.textContent = "Dismiss";
  buttons.append(rerun, dismiss);
  header.append(heading, buttons);
  const summary = doc.createElement("p");
  summary.id = "doctor-summary";
  summary.className = "hint";
  const list = doc.createElement("ul");
  list.id = "doctor-list";
  list.className = "doctor-list";
  box.replaceChildren(header, summary, list);

  /** @param {{ok: boolean, checks: Array<{id: string, label: string, status: string, detail: string, action?: any}>}} result */
  function show(result) {
    const checks = Array.isArray(result?.checks) ? result.checks : [];
    summary.textContent = result?.ok
      ? "All required preflight checks passed."
      : "One or more preflight checks need attention.";
    list.replaceChildren(
      ...checks.map((check) => buildDoctorRow(doc, check, deps.onAction)),
    );
    box.hidden = false;
  }

  /** Run the manifest-declared doctor action and display its checklist. */
  async function run(/** @type {string} */ action = "doctor") {
    lastAction = action;
    const folder = deps.folder();
    const reply = await deps.ask(action, folder === null ? {} : { folder });
    if (reply === null) {
      return;
    }
    if (reply.exit !== 0) {
      deps.refuse(action, reply.report);
      return;
    }
    show(reply.result);
  }

  rerun.addEventListener("click", () => run(lastAction));
  dismiss.addEventListener("click", () => {
    box.hidden = true;
  });

  return {
    show,
    run,
    hide() {
      box.hidden = true;
    },
  };
}
