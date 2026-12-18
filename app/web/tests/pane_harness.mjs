// The export pane's and the handover checklist's test harnesses: each mounts
// its pane over the real page with fake deps that record what they are handed.
import { findElements } from "../js/elements.js";
import { mountExportPane } from "../js/export_pane.js";
import { mountHandoverView } from "../js/handover_view.js";
import { envelope, loadPage } from "./dom_helpers.mjs";

/** The project folder every harness opens. */
export const FOLDER = "/projects/Sample";

/** Every harness's clock: 2026-12-21 at 09:00 UTC. */
export const NOW = Date.parse("2026-12-21T09:00:00Z");

/** The actions in `posted`, in order. */
export const actionsOf = (posted) => posted.map((call) => call.action);

/**
 * A mounted checklist over the real page with a fake `ask` answering from
 * `answers[action](request)`; `posted` records each call.
 */
export function view(
  answers = {},
  {
    service = "goodreads",
    project = {},
    rounds = { goodreads: ["round-002", "round-001"], letterboxd: [] },
  } = {},
) {
  const win = loadPage();
  const els = findElements(win.document).export.handover;
  const posted = [];
  const saved = [];
  let changed = 0;
  let generation = 0;
  const state = { project: { schema: 1, ...project }, rounds, hold: null };
  const deps = {
    ask: async (action, request) => {
      posted.push({ action, request });
      const answer = answers[action];
      return answer === undefined ? {} : answer(request);
    },
    folder: () => FOLDER,
    project: () => state.project,
    saveProject: async (next) => {
      saved.push(next);
      state.project = next;
      state.onSave?.();
      await state.hold;
    },
    generation: () => generation,
    rounds: () => state.rounds,
    service: () => service,
    changed: () => (changed += 1),
    now: () => NOW,
  };
  const handover = mountHandoverView(win.document, els, deps);
  handover.show();
  els.round.value = "round-001";
  return {
    win,
    els,
    handover,
    posted,
    saved,
    state,
    changes: () => changed,
    now: NOW,
    bump: () => (generation += 1),
  };
}

/** A clean round run's reply, numbering round-004. */
export const ROUND = envelope({
  exit: 0,
  outcome: "clean",
  kinds: { files: 1, "rows-sent": 4 },
  files: [{ name: "letterboxd-001.csv", rows: 1 }],
  truncated: false,
  whole: null,
  round: "round-004",
});

/**
 * A mounted pane over the real page. `call` answers run-export, `answers`
 * every other action by name; `log` records what each dep was handed.
 */
export function pane({
  call,
  answers = {},
  project = { schema: 1 },
  ...extra
} = {}) {
  const win = loadPage();
  const els = findElements(win.document).export;
  const log = {
    posted: [],
    saved: [],
    running: [],
    after: [],
    problems: [],
    refused: [],
    copied: [],
  };
  let generation = 0;
  const state = {
    project,
    rounds: { letterboxd: ["round-004", "round-003", "round-001"] },
    hold: null,
    generation: () => generation,
  };
  const deps = {
    call: async (action, request) => {
      log.posted.push({ action, request });
      return call ? call(request) : ROUND;
    },
    ask: async (action, request) => {
      log.posted.push({ action, request });
      const answer = answers[action];
      return answer === undefined ? {} : answer(request);
    },
    folder: () => FOLDER,
    project: () => state.project,
    saveProject: async (next) => {
      log.saved.push(next);
      state.project = next;
      state.onSave?.();
      await state.hold;
    },
    generation: () => generation,
    rounds: () => state.rounds,
    record: () => undefined,
    isStale: () => false,
    setRunning: (running) => log.running.push(running),
    afterRun: async (value) => log.after.push(value),
    problem: (text) => log.problems.push(text),
    refuse: (action, report) => log.refused.push([action, report]),
    copy: async (text, done) => log.copied.push([text, done]),
    now: () => NOW,
    ...extra,
  };
  const view = mountExportPane(win.document, els, deps);
  view.show("letterboxd");
  return { win, els, view, log, state, bump: () => (generation += 1) };
}
