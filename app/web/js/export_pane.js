// export_pane.js: the export pane, one service at a time (Letterboxd, Goodreads).
//
// The pane names the service's account export (chosen with the shell's file
// panel and kept in project.json), runs `run-export` as a dry run, a numbered
// round, or (Letterboxd) a test film, with Stop, and shows the run's outcome,
// its review kinds with the operator's action for each and its other counts
// as rows of one table, its files as a list, and its report. The round a run just numbered is picked in the
// handover's list (handover_view.js), the only way from the app to a real
// round's files.
//
// The files a round writes are held, so the pane offers no command line for a
// real round at all: `retrolog_export` always numbers a new round, whose
// files no handover would guard. A dry run's and a test film's lines are
// offered. At the Letterboxd round the pane also hosts the confirmation-gated
// probe runner, restore runner, and copyable command lines (`command-line`
// with `run` "probe" or "restore"): probe still prompts for confirmation
// because Letterboxd's terms forbid automated access, and restore runs after
// the import. Once a round is handed over, Confirm against a fresh account
// export runs a dry run on a newly chosen export and shows its report.
//
// Every await is followed by a check that the pane still shows the same
// service of the same project before it writes; every string a reply carries
// reaches the DOM through textContent.
import { BridgeError } from "./bridge.js";
import { buildExportToolControls, mountExportTools } from "./export_tools.js";
import { serviceName } from "./gates.js";
import { mountHandoverView } from "./handover_view.js";
import { kindRows, outcomeLabel, tableFor } from "./outcome.js";
import { cutNotice, mountRevealLine } from "./reveal_line.js";
import {
  STOPPED,
  countsSummary,
  errorOutcome,
  listItems,
  mountTomlErrorBox,
  renderShownCore,
  statusLine,
  stopTime,
  tomlErrorFrom,
  viewCheck,
} from "./run_shared.js";
import { firstLine } from "./text.js";

/** The file types each service's account export comes as. */
export const ACCOUNT_TYPES = Object.freeze({
  letterboxd: ["zip"],
  goodreads: ["csv"],
});

/** Whether a service's account export may also be picked as an unpacked folder. */
export const ACCOUNT_DIRS = Object.freeze({
  letterboxd: true,
  goodreads: false,
});

/**
 * @typedef {{kind: string, count: number, error?: boolean, action?: string}} Row
 * @typedef {{outcome: string, refusal: string, report: string,
 *   rows: {review: Row[], counts: Row[]},
 *   files: Array<{name: string, rows: number | null}>,
 *   cut: {text: string, path: string | null} | null,
 *   tomlError: import("./run_shared.js").TomlError | null,
 *   stoppedAt?: string}} Shown
 * @typedef {{
 *   call: (action: string, request: object) => Promise<any>,
 *   ask: (action: string, request: object) => Promise<any>,
 *   folder: () => string | null,
 *   project: () => Record<string, any> | null,
 *   saveProject: (project: any) => Promise<void>,
 *   generation: () => number,
 *   rounds: () => Record<string, string[]> | undefined,
 *   record: (stage: string) => Record<string, any> | undefined,
 *   isStale: (stage: string) => boolean,
 *   setRunning: (running: boolean) => void,
 *   afterRun: (reply: any) => Promise<void>,
 *   problem: (text: string) => void,
 *   refuse: (action: string, report: unknown) => void,
 *   copy: (text: string, done: string) => Promise<void>,
 *   now: () => number,
 * }} ExportDeps
 */

/**
 * An export run as the pane shows it, from the backend's reply.
 * @param {string} service
 * @param {any} reply
 * @returns {Shown}
 */
export function exportShown(service, reply) {
  const result = reply.result ?? {};
  const tomlError = tomlErrorFrom(`Export ${serviceName(service)}`, reply);
  return {
    outcome: outcomeLabel(result.outcome),
    refusal:
      tomlError === null && reply.exit === 2 ? firstLine(reply.report) : "",
    report: String(reply.report),
    rows: kindRows(tableFor("run-export", service), result.kinds ?? {}),
    files: Array.isArray(result.files) ? result.files : [],
    cut: cutNotice(result),
    tomlError,
  };
}

/**
 * An export run as the pane shows it, from the bridge error that ended it.
 * @param {BridgeError} error
 * @returns {Shown}
 */
export function exportStopped(error) {
  return {
    outcome: errorOutcome(error.kind),
    refusal: "",
    report: "",
    rows: { review: [], counts: [] },
    files: [],
    cut: null,
    tomlError: null,
  };
}

/**
 * The list lines under the kinds table: each file with its rows.
 * @param {{files: Array<{name: string, rows: number | null}>}} shown
 */
export function fileLines(shown) {
  return shown.files.map((file) =>
    file.rows === null
      ? `${file.name}: unknown rows`
      : `${file.name}: ${file.rows} ${file.rows === 1 ? "row" : "rows"}`,
  );
}

/**
 * Wire the export pane's elements.
 * @param {Document} doc
 * @param {Record<string, any>} els
 * @param {ExportDeps} deps
 */
export function mountExportPane(doc, els, deps) {
  let service = "letterboxd";
  let view = 0;
  // The pane's own project generation, bumped only by reset (an accepted Open,
  // a Close): a refused Open leaves it, so a run in flight then settles here.
  let generation = 0;
  let running = false;
  /** @type {Map<string, Shown>} */
  const results = new Map();
  const cutLine = mountRevealLine(els.cut, deps);
  const tomlErrorBox = mountTomlErrorBox(els.tomlError, deps);
  const toolUi = els.toolsExtra
    ? buildExportToolControls(doc, els.toolsExtra)
    : null;
  // Bumped by each show and reset: a reply for a service no longer shown
  // writes nothing there.
  const sameView = viewCheck(
    () => view,
    () => deps.generation(),
  );
  const tools = toolUi
    ? mountExportTools(doc, toolUi, {
        ask: deps.ask,
        folder: deps.folder,
        service: () => service,
        round: () => handover.round(),
        setRunning: (active) => {
          deps.setRunning(active);
          els.stop.disabled = !(running || tools?.isRunning());
        },
        viewCheck: sameView,
      })
    : null;
  const handover = mountHandoverView(doc, els.handover, {
    ...deps,
    service: () => service,
    changed: () => render(),
    inspectReview: (kind) => tools?.inspectReview(kind),
  });

  /** @param {Shown | undefined} shown */
  function renderShown(shown) {
    renderShownCore(doc, els, cutLine, tomlErrorBox, shown);
    els.files.replaceChildren(
      ...listItems(doc, shown === undefined ? [] : fileLines(shown)),
    );
  }

  function render() {
    els.heading.textContent = `Export ${serviceName(service)}`;
    const stage = `export-${service}`;
    const line = statusLine(
      deps.record(stage),
      deps.isStale(stage),
      { now: deps.now() },
      results.get(service)?.stoppedAt,
    );
    els.last.textContent = line.text;
    els.last.title = line.title;
    const account = deps.project()?.export?.[service]?.account;
    els.account.textContent =
      typeof account === "string" ? account : "Not chosen yet.";
    const letterboxd = service === "letterboxd";
    els.test.hidden = !letterboxd;
    els.copyTest.hidden = !letterboxd;
    els.tools.hidden = !letterboxd;
    tools?.setService(service);
    els.blocked.textContent = "";
    for (const button of [els.dry, els.round, els.test, els.freshRun]) {
      button.disabled = running;
    }
    els.stop.disabled = !(running || tools?.isRunning());
    handover.listRounds();
    els.fresh.hidden = !handover.handedOver();
    renderShown(results.get(service));
  }

  /**
   * The run's reply and view, or the error's; a failure also opens the
   * problem panel.
   * @param {{folder: string | null, service: string, mode: string}} request
   */
  async function exportRun(request) {
    try {
      const reply = await deps.call("run-export", request);
      return { reply, shown: exportShown(request.service, reply) };
    } catch (error) {
      if (!(error instanceof BridgeError)) {
        throw error;
      }
      if (!Object.hasOwn(STOPPED, error.kind)) {
        deps.problem(`The export failed (${error.kind}): ${error.detail}`);
      }
      return { reply: null, shown: exportStopped(error) };
    }
  }

  /**
   * Run the export in `mode`; the view shown, or null when the pane moved on.
   * @param {string} mode
   */
  async function run(mode) {
    const request = { folder: deps.folder(), service, mode };
    const mine = generation;
    const shownView = view;
    running = true;
    deps.setRunning(true);
    render();
    const { reply, shown } = await exportRun(request);
    if (mine !== generation) {
      return null;
    }
    running = false;
    deps.setRunning(false);
    // A stop keeps its time, so the first line can say when it stopped.
    results.set(request.service, {
      ...shown,
      stoppedAt: stopTime(shown, deps.now()),
    });
    await deps.afterRun(reply);
    if (mine !== generation) {
      return null;
    }
    const here = shownView === view;
    const round = reply?.result?.round;
    if (here && mode === "round") {
      if (typeof round === "string") {
        handover.setRound(round);
      }
      tools?.showPreview(
        reply?.result?.review_entries,
        Boolean(reply?.result?.review_truncated),
      );
    }
    // Drawn even when the view moved on: its buttons were drawn mid-run.
    render();
    return here ? shown : null;
  }

  async function chooseAccount() {
    const current = sameView();
    const svc = /** @type {keyof typeof ACCOUNT_TYPES} */ (service);
    /** @type {Record<string, any>} */
    const request = { extensions: ACCOUNT_TYPES[svc] };
    if (ACCOUNT_DIRS[svc]) {
      request.directories = true;
    }
    const chosen = await deps.ask("choose-file", request);
    const project = deps.project();
    if (typeof chosen?.path !== "string" || project === null || !current()) {
      return;
    }
    const exports = { ...(project.export ?? {}) };
    exports[service] = { ...(exports[service] ?? {}), account: chosen.path };
    // The gates were judged on the export before: forget them now, so Hand
    // over cannot act on them while the save is on its way.
    handover.clear();
    await deps.saveProject({ ...project, export: exports });
    if (current()) {
      render();
    }
  }

  /**
   * Ask for a command line and copy it, showing it in `target`.
   * @param {string} run @param {object} fields @param {HTMLElement} target
   */
  async function copyLine(run, fields, target) {
    const current = sameView();
    const reply = await deps.ask("command-line", {
      folder: deps.folder(),
      run,
      fields,
    });
    if (reply === null || !current()) {
      return;
    }
    if (reply.exit !== 0) {
      deps.refuse("command-line", reply.report);
      return;
    }
    target.textContent = reply.result.text;
    await deps.copy(reply.result.text, "Copied the command.");
  }

  /** @param {string} mode */
  const copyMode = (mode) =>
    copyLine("run-export", { service, mode }, els.command);

  async function copyRestore() {
    const current = sameView();
    const chosen = await deps.ask("choose-file", {
      extensions: ["zip"],
      directories: true,
    });
    if (typeof chosen?.path === "string" && current()) {
      /** @type {Record<string, any>} */
      const fields = { backup: chosen.path };
      const altCurrent = tools?.restoreCurrent();
      if (altCurrent) {
        fields.current = altCurrent;
      }
      await copyLine("restore", fields, els.toolsCommand);
    }
  }

  async function freshCheck() {
    els.freshReport.textContent = "";
    const shown = await run("dry-run");
    if (shown !== null) {
      els.freshReport.textContent = shown.report;
    }
  }

  els.chooseAccount.addEventListener("click", chooseAccount);
  els.freshChoose.addEventListener("click", chooseAccount);
  els.dry.addEventListener("click", () => run("dry-run"));
  els.round.addEventListener("click", () => run("round"));
  els.test.addEventListener("click", () => run("test-film"));
  els.stop.addEventListener("click", () => deps.ask("cancel", {}));
  els.copyDry.addEventListener("click", () => copyMode("dry-run"));
  els.copyTest.addEventListener("click", () => copyMode("test-film"));
  els.probe.addEventListener("click", () =>
    copyLine(
      "probe",
      { round: handover.round(), ...(tools?.probeFields() ?? {}) },
      els.toolsCommand,
    ),
  );
  els.restore.addEventListener("click", copyRestore);
  els.freshRun.addEventListener("click", freshCheck);

  return {
    render,
    run,
    handover,
    /** Stop the export, probe, or restore in flight, if any; its call then ends `canceled`. */
    async stop() {
      if (running) {
        await deps.ask("cancel", {});
      }
      await tools?.stop();
    },
    /**
     * The sidebar's counts for `stage`: this session's latest run's, or "".
     * @param {string} stage "export-letterboxd" or "export-goodreads"
     */
    summary(stage) {
      const shown = results.get(stage.replace(/^export-/, ""));
      return shown === undefined ? "" : countsSummary(shown);
    },
    /** @param {string} next "letterboxd" or "goodreads" */
    show(next) {
      tools?.stop();
      view += 1;
      service = next;
      els.command.textContent = "";
      els.toolsCommand.textContent = "";
      els.freshReport.textContent = "";
      handover.show();
      tools?.reset();
      render();
    },
    reset() {
      view += 1;
      generation += 1;
      running = false;
      results.clear();
      els.command.textContent = "";
      els.toolsCommand.textContent = "";
      els.freshReport.textContent = "";
      handover.reset();
      tools?.reset();
      render();
    },
  };
}
