// handover_view.js: the export pane's handover checklist and its Hand over.
//
// A round's import files are uploaded by hand on the service's site, which
// cannot be undone, so the app reaches them only through this handover.
// The round is picked from a list of the service's round folders, newest
// first, which every project reply carries (`rounds`), so no folder name is
// typed. "Check the gates" asks `check-handover` for the round picked and
// shows each gate the reply holds (gates.js). An operator gate
// (G4, G5, G6) that carries a `tick` gets a checkbox: ticking it stores that
// exact value in project.json's `ticks`, unticking removes it, and the gates
// are checked again; a gate whose `tick` is null can pass no tick, so it has
// none. Hand over is on only when every gate passes (canHandOver). It posts
// the shell's native confirm (confirmMessage), and only a reply of
// `confirmed: true` goes on: `record-handover` judges every gate again
// itself, and only once it has logged the handover is the round's folder
// revealed in Finder. A round the log already holds says so above the gates,
// its time in words (when.js) and the full time as the line's tooltip.
//
// Every await is followed by a check that the pane still shows the same round
// of the same service of the same project, so a reply arriving after a
// switch, another round picked, a Close, or an Open writes nothing. A change
// that voids the last check (a tick, a new account export) forgets it before
// its save is awaited, so Hand over cannot act on it meanwhile.
import {
  canHandOver,
  confirmMessage,
  gateRows,
  handoverDate,
  serviceName,
} from "./gates.js";
import { cutNotice, inFolder, mountRevealLine } from "./reveal_line.js";
import { viewCheck } from "./run_shared.js";
import { firstLine } from "./text.js";
import { isTime, timePhrase } from "./when.js";

/** The key in `ticks.<service>` each operator gate's tick is stored under. */
export const TICK_KEYS = Object.freeze({
  G4: "fresh_export",
  G5: "test_film",
  G6: "remove_first",
});

/** What the pane says when the operator declines the confirm. */
export const DECLINED = "Not handed over: nothing was revealed.";

/**
 * What the pane says when the recording got no reply: the bridge's problem
 * panel names the failure, but not whether the backend logged the handover
 * before it, so only a new check can tell.
 */
export const NO_REPLY =
  "No reply to the handover: nothing was revealed. Check the gates again to see whether it was logged.";

/** What the pane says when the checked round wrote zero import files. */
const NO_IMPORT_FILES = "This round wrote no import files to hand over.";

/**
 * @typedef {{
 *   ask: (action: string, request: object) => Promise<any>,
 *   folder: () => string | null,
 *   project: () => Record<string, any> | null,
 *   saveProject: (project: any) => Promise<void>,
 *   generation: () => number,
 *   rounds: () => Record<string, string[]> | undefined,
 *   service: () => string,
 *   changed: () => void,
 *   inspectReview?: (kind?: string) => void,
 *   now: () => number,
 * }} HandoverDeps
 */

/**
 * The project with the tick for `gate` of `service` set to `tick`, or
 * removed when `tick` is null. The project itself is left as it was.
 * @param {Record<string, any>} project
 * @param {string} service
 * @param {string} gate
 * @param {string | null} tick
 */
export function withTick(project, service, gate, tick) {
  const key = TICK_KEYS[/** @type {keyof typeof TICK_KEYS} */ (gate)];
  const ticks = { ...(project.ticks ?? {}) };
  const own = { ...(ticks[service] ?? {}) };
  if (tick === null) {
    delete own[key];
  } else {
    own[key] = tick;
  }
  ticks[service] = own;
  return { ...project, ticks };
}

/**
 * The handover record's time, or undefined when it names none.
 * @param {unknown} handedOver the reply's `handed_over`
 */
function handoverAt(handedOver) {
  // Object() boxes a primitive, whose `at` (if any) is never a string here.
  const at = /** @type {{at?: unknown}} */ (Object(handedOver ?? {})).at;
  return typeof at === "string" ? at : undefined;
}

/**
 * The line saying the round was already handed over, or "": when in words
 * for a readable time, else the gates' own date wording.
 * @param {unknown} handedOver the reply's `handed_over`
 * @param {import("./when.js").Clock} clock
 */
export function alreadyText(handedOver, clock) {
  const date = handoverDate(handedOver);
  if (date === null) {
    return "";
  }
  const at = handoverAt(handedOver);
  const when = isTime(at) ? timePhrase(at, clock) : `on ${date}`;
  return `These files were already handed over ${when}.`;
}

/**
 * Wire the handover checklist's elements.
 * @param {Document} doc
 * @param {Record<string, any>} els
 * @param {HandoverDeps} deps
 */
export function mountHandoverView(doc, els, deps) {
  /** @type {Record<string, any> | null} */
  let last = null;
  let view = 0;
  // Each `<service>/<round>` this session saw handed over, by a check or a
  // recording, which the export pane reads to show the fresh-check box.
  const handed = new Set();
  const cutLine = mountRevealLine(els.cut, deps);

  const round = () => els.round.value;
  const key = () => `${deps.service()}/${round()}`;

  /**
   * List the service's rounds, newest first, keeping `keep` picked while the
   * list holds it and picking the newest otherwise; a pick that changed
   * forgets the last check.
   * @param {string} keep
   */
  function fillRounds(keep) {
    const names = deps.rounds()?.[deps.service()] ?? [];
    const before = round();
    const options = names.map((name) => {
      const option = doc.createElement("option");
      option.value = name;
      option.textContent = name;
      return option;
    });
    if (options.length === 0) {
      const none = doc.createElement("option");
      none.value = "";
      none.textContent = "No round yet";
      options.push(none);
    }
    els.round.replaceChildren(...options);
    els.round.value = names.includes(keep) ? keep : (names[0] ?? "");
    els.round.disabled = names.length === 0;
    els.check.disabled = names.length === 0;
    if (round() !== before) {
      clear();
      els.result.textContent = "";
    }
  }

  /** A check that the pane still shows what it showed when this was taken. */
  const sameView = viewCheck(
    () => view,
    () => deps.generation(),
  );

  /**
   * One gate's row: its id, check, state with any reason, and its tick.
   * @param {{id: string, label: string, state: string, stateLabel: string,
   *   reason: string}} row
   * @param {any} gate the raw entry, whose `tick` the checkbox stores
   */
  function gateRow(row, gate) {
    const tr = doc.createElement("tr");
    const cells = [row.id, row.label, ""].map((text) => {
      const td = doc.createElement("td");
      td.textContent = text;
      return td;
    });
    const state = doc.createElement("span");
    state.id = `gate-state-${row.id}`;
    state.textContent = row.stateLabel;
    cells[2].append(state);
    if (row.reason !== "") {
      const reason = doc.createElement("p");
      reason.className = "hint";
      reason.textContent = row.reason;
      cells[2].append(reason);
    }
    if (
      deps.inspectReview &&
      (row.id === "G6" || (row.id === "G1" && row.state === "fail"))
    ) {
      const inspect = doc.createElement("button");
      inspect.type = "button";
      inspect.className = "doctor-action";
      inspect.textContent =
        row.id === "G6" ? "View remove-first" : "Inspect review";
      inspect.addEventListener("click", () =>
        deps.inspectReview?.(row.id === "G6" ? "remove-first" : undefined),
      );
      cells[2].append(inspect);
    }
    const tickCell = doc.createElement("td");
    if (Object.hasOwn(TICK_KEYS, row.id) && typeof gate?.tick === "string") {
      tickCell.append(tickBox(row, gate.tick));
    }
    tr.append(...cells, tickCell);
    return tr;
  }

  /**
   * The checkbox that stores `tick` for a gate.
   * @param {{id: string, label: string, state: string}} row
   * @param {string} tick
   */
  function tickBox(row, tick) {
    const box = doc.createElement("input");
    box.type = "checkbox";
    box.id = `gate-tick-${row.id}`;
    box.checked = row.state === "pass";
    box.setAttribute("aria-label", row.label);
    box.addEventListener("change", () =>
      setTick(row.id, box.checked ? tick : null),
    );
    return box;
  }

  /** @param {Record<string, any>} result a gate reply, or `{gates}` of the failed ones */
  function renderGates(result) {
    const raw = result.gates ?? [];
    const rows = gateRows(result).map((row, at) => gateRow(row, raw[at]));
    els.gates.replaceChildren(...rows);
  }

  /** Forget the last check: its gates no longer describe the round picked. */
  function clear() {
    view += 1;
    last = null;
    els.gates.replaceChildren();
    els.already.textContent = "";
    els.already.title = "";
    els.go.disabled = true;
    if (els.recovery) {
      els.recovery.hidden = true;
    }
    cutLine.show(null);
  }

  /** @param {string} text */
  function updateRecovery(text) {
    if (els.recovery) {
      els.recovery.hidden = !text.includes("handovers.json");
    }
  }

  /** @param {Record<string, any>} result the check's result */
  function showChecked(result) {
    last = result;
    if (result.handed_over !== null && result.handed_over !== undefined) {
      handed.add(key());
    }
    renderGates(result);
    els.already.textContent = alreadyText(result.handed_over, {
      now: deps.now(),
    });
    els.already.title = handoverAt(result.handed_over) ?? "";
    cutLine.show(cutNotice(result.summary));
    const files = result.summary?.files;
    if (Array.isArray(files) && files.length === 0) {
      els.result.textContent = NO_IMPORT_FILES;
    } else if (els.result.textContent === NO_IMPORT_FILES) {
      els.result.textContent = "";
    }
    els.go.disabled = !canHandOver(result);
  }

  async function check() {
    if (round() === "") {
      return;
    }
    const request = {
      folder: deps.folder(),
      service: deps.service(),
      round: round(),
    };
    clear();
    const current = sameView();
    const reply = await deps.ask("check-handover", request);
    if (reply === null || !current()) {
      return;
    }
    if (reply.exit !== 0) {
      const line = firstLine(reply.report);
      els.result.textContent = line;
      updateRecovery(line);
    } else {
      showChecked(reply.result);
    }
    deps.changed();
  }

  /**
   * Store (or, with null, remove) a gate's tick, then check again.
   * @param {string} gate @param {string | null} tick
   */
  async function setTick(gate, tick) {
    const project = deps.project();
    if (project === null) {
      return;
    }
    // Forget the check first: Hand over must not act on the old ticks while
    // the save is on its way.
    clear();
    const current = sameView();
    await deps.saveProject(withTick(project, deps.service(), gate, tick));
    if (current()) {
      await check();
    }
  }

  /** The confirm request, or null with the reason shown when none can be built. */
  function confirmRequest(/** @type {Record<string, any>} */ result) {
    try {
      return confirmMessage(result.summary, result.handed_over);
    } catch (error) {
      if (!(error instanceof RangeError)) {
        throw error;
      }
      els.result.textContent = `Not handed over: ${error.message}.`;
      return null;
    }
  }

  async function handOver() {
    const result = last;
    if (result === null || !canHandOver(result)) {
      return;
    }
    const request = confirmRequest(result);
    if (request === null) {
      return;
    }
    const target = {
      folder: /** @type {string} */ (deps.folder()),
      service: deps.service(),
      round: round(),
    };
    const current = sameView();
    const answer = await deps.ask("confirm", request);
    if (!current()) {
      return;
    }
    // Anything but a plain yes declines: a failed sheet answers null.
    if (answer?.confirmed !== true) {
      els.result.textContent = DECLINED;
      return;
    }
    await record(target, current);
  }

  /**
   * Log the handover, then, only once it is logged, reveal the round's folder.
   * @param {{folder: string, service: string, round: string}} target
   * @param {() => boolean} current
   */
  async function record(target, current) {
    const reply = await deps.ask("record-handover", target);
    if (reply === null) {
      if (current()) {
        clear();
        els.result.textContent = NO_REPLY;
      }
      return;
    }
    if (reply.exit !== 0 || reply.result?.ok !== true) {
      if (current()) {
        // The check the confirm acted on no longer holds: forget it.
        last = null;
        renderGates({ gates: reply.result?.failed_gates ?? [] });
        els.go.disabled = true;
        const line = firstLine(reply.report);
        els.result.textContent = `Not handed over: ${line}`;
        updateRecovery(line);
      }
      return;
    }
    handed.add(`${target.service}/${target.round}`);
    // Revealed even if the pane moved on meanwhile: the handover is logged,
    // and a repeat on the same account export is refused, so this is the one
    // reveal the operator confirmed.
    const path = `export/${target.service}/${target.round}`;
    await deps.ask("reveal", { path: inFolder(target.folder, path) });
    if (!current()) {
      return;
    }
    els.result.textContent =
      `Handed over ${target.round}: upload its files yourself on ` +
      `${serviceName(target.service)}'s import page.`;
    await check();
  }

  async function moveLogAside() {
    const folder = deps.folder();
    if (folder === null) {
      return;
    }
    const current = sameView();
    const answer = await deps.ask("confirm", {
      title: "Move handovers.json aside?",
      message:
        "The unreadable handovers.json will be renamed to a backup file in the project folder so a fresh log can start.",
      confirm: "Move Aside",
    });
    if (answer?.confirmed !== true || !current() || folder !== deps.folder()) {
      return;
    }
    const reply = await deps.ask("recover-project", {
      folder,
      op: "move-handovers-aside",
    });
    if (reply === null || !current() || folder !== deps.folder()) {
      return;
    }
    if (reply.exit !== 0) {
      els.result.textContent = firstLine(reply.report);
      return;
    }
    els.result.textContent = firstLine(reply.report);
    if (els.recovery) {
      els.recovery.hidden = true;
    }
    await check();
  }

  els.check.addEventListener("click", check);
  els.go.addEventListener("click", handOver);
  els.revealLog?.addEventListener("click", () => {
    const folder = deps.folder();
    if (folder !== null) {
      deps.ask("reveal", { path: inFolder(folder, "handovers.json") });
    }
  });
  els.moveAside?.addEventListener("click", moveLogAside);
  els.round.addEventListener("change", () => {
    clear();
    els.result.textContent = "";
    deps.changed();
  });

  return {
    check,
    handOver,
    /** The round picked, or "" with none listed. */
    round,
    /** Whether this session saw the round picked handed over. */
    handedOver: () => handed.has(key()),
    /** List the rounds again, from the project's latest reply. */
    listRounds: () => fillRounds(round()),
    /** Pick `name`, as a round run just numbered it. */
    setRound(/** @type {string} */ name) {
      fillRounds(name);
      clear();
      els.result.textContent = "";
    },
    /** Forget the check, as a changed account export makes it stale. */
    clear,
    /** Show another service: its round is named again. */
    show() {
      fillRounds("");
      clear();
      els.result.textContent = "";
    },
    /** Leave the project: nothing of its handovers is kept. */
    reset() {
      handed.clear();
      clear();
      els.round.replaceChildren();
      els.result.textContent = "";
    },
  };
}
