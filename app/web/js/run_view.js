// run_view.js: the run pane shared by survey, parse, and the two resolves.
//
// Run posts the stage's backend action for the open project; Stop posts the
// shell's native `cancel`, which kills the run's process group, so the run's
// call ends `canceled`. While a run is in flight the elapsed time ticks once
// a second. A reply shows its outcome (outcome.js), its review kinds with the
// operator's action for each and its other counts, all as rows of one
// table, and its report (hidden when empty); the last run's time reads in
// words, and a run Stop ended says when it stopped; a refusal's one line is
// shown beside Run, or a broken-TOML refusal shows the loader error with
// Open in Editor. Missing setup (lists folder or TMDb token) turns Run off
// with an inline hint (settings_pane.js `runBlockReason`). A film resolve
// refused before it starts (no token file, or one resolve refuses) checks
// `secret-status` and offers the native `open-secret-sheet` button beside Run.
// A list the reply cut to fit says so, with Reveal for the file holding all of
// it (reveal_line.js). A parse's files with no medium or that could not be
// read are listed to exclude (exclude_box.js). Copy command asks the backend for the run's equivalent
// command line and puts it on the clipboard. The sidebar's counts are this
// session's latest run's. Every string a reply carries reaches the DOM
// through textContent.
import { BridgeError } from "./bridge.js";
import { excludableFiles, mountExcludeBox } from "./exclude_box.js";
import { APP_ACTIONS } from "./kind_actions.js";
import { kindRows, outcomeLabel, tableFor } from "./outcome.js";
import { cutNotice, mountRevealLine } from "./reveal_line.js";
import {
  STOPPED,
  countsSummary,
  errorOutcome,
  mountTomlErrorBox,
  renderShownCore,
  statusLine,
  stopTime,
  tomlErrorFrom,
} from "./run_shared.js";
import { firstLine, formatElapsed } from "./text.js";

/** Each stage this pane runs: its title, its action, and its fields. */
export const RUNS = Object.freeze({
  survey: { title: "Survey", action: "run-survey", fields: {} },
  parse: { title: "Parse", action: "run-parse", fields: {} },
  "resolve-film": {
    title: "Resolve films",
    action: "run-resolve",
    fields: { medium: "film" },
  },
  "resolve-book": {
    title: "Resolve books",
    action: "run-resolve",
    fields: { medium: "book" },
  },
});

/** How often the elapsed time is redrawn. */
export const TICK_MS = 1000;

/** What a stopped resolve says: its cache kept every answer it had. */
export const RESUMES = "Run again: it resumes from the cache.";

/**
 * @typedef {{kind: string, count: number, error?: boolean, action?: string}} Row
 * @typedef {{status: string, buttonLabel: string}} TokenNote
 * @typedef {{outcome: string, refusal: string, note: string, report: string,
 *   rows: {review: Row[], counts: Row[]},
 *   cut: {text: string, path: string | null} | null,
 *   tomlError: import("./run_shared.js").TomlError | null,
 *   token: TokenNote | null,
 *   excludable: string[],
 *   undecided: number | null,
 *   stoppedAt?: string}} Shown
 * @typedef {{
 *   call: (action: string, request: object) => Promise<any>,
 *   ask: (action: string, request: object) => Promise<any>,
 *   folder: () => string | null,
 *   excludes: () => string[],
 *   exclude: (pattern: string) => Promise<void>,
 *   openSettings: (target?: string) => void,
 *   record: (stage: string) => Record<string, any> | undefined,
 *   isStale: (stage: string) => boolean,
 *   blockReason: (stage: string) => string,
 *   setRunning: (running: boolean) => void,
 *   afterRun: (reply: any) => Promise<void>,
 *   problem: (text: string) => void,
 *   refuse: (action: string, report: unknown) => void,
 *   copy: (text: string, done: string) => Promise<void>,
 *   checkToken: () => Promise<TokenNote | null>,
 *   configureToken?: () => Promise<TokenNote | null>,
 *   now: () => number,
 *   timers: {setInterval: (fn: () => void, ms: number) => any,
 *     clearInterval: (handle: any) => void},
 * }} RunDeps
 */

/**
 * One parse review item as a line of the report area.
 * @param {any} item
 */
export function itemLine(item) {
  const where = `${String(item?.rel_path)}:${String(item?.line)}`;
  const detail = item?.detail ? ` (${String(item.detail)})` : "";
  return `${where}: ${String(item?.kind)}: ${String(item?.text)}${detail}`;
}

/**
 * The report area's text: the tool's report, then the run's own large field,
 * survey's report.md or parse's review items, as the backend bounded them
 * (its cut line names the file holding all of it).
 * @param {string} report
 * @param {Record<string, any>} result
 */
export function reportText(report, result) {
  if (typeof result.report_md === "string") {
    return `${report}\n${result.report_md}`;
  }
  if (Array.isArray(result.items) && result.items.length > 0) {
    return `${report}\nReview items:\n${result.items.map(itemLine).join("\n")}\n`;
  }
  return report;
}

/**
 * The stage's run as the pane shows it, from the backend's reply.
 * @param {string} stage
 * @param {any} reply
 * @returns {Shown}
 */
export function shownFromReply(stage, reply) {
  const spec = RUNS[/** @type {keyof typeof RUNS} */ (stage)];
  const result = reply.result ?? {};
  // Survey lists no review kinds: every count it reports is a tally.
  const table = stage === "survey" ? [] : tableFor(spec.action);
  const tomlError = tomlErrorFrom(spec.title, reply);
  return {
    outcome: outcomeLabel(result.outcome),
    refusal:
      tomlError === null && reply.exit === 2 ? firstLine(reply.report) : "",
    note: "",
    report: reportText(String(reply.report), result),
    rows: kindRows(
      table,
      result.kinds ?? result.counts,
      stage === "parse" ? APP_ACTIONS.parse : {},
    ),
    cut: cutNotice(result),
    tomlError,
    token: null,
    excludable: excludableFiles(result),
    undecided: Number.isInteger(result.undecided) ? result.undecided : null,
  };
}

/**
 * The stage's run as the pane shows it, from the bridge error that ended it.
 * @param {string} stage
 * @param {BridgeError} error
 * @returns {Shown}
 */
export function shownFromError(stage, error) {
  const resumes =
    Object.hasOwn(STOPPED, error.kind) && stage.startsWith("resolve-");
  return {
    outcome: errorOutcome(error.kind),
    refusal: "",
    note: resumes ? RESUMES : "",
    report: "",
    rows: { review: [], counts: [] },
    cut: null,
    tomlError: null,
    token: null,
    excludable: [],
    undecided: null,
  };
}

/**
 * The first words of the backend's token refusal (rl_runs.token_refusal);
 * tests/test_token_refusal_drift.mjs fails when the two drift apart.
 */
export const TOKEN_REFUSAL = "resolve's film run needs the TMDb token file ";

/**
 * Whether a refusal is the backend's token one, so the setup lines belong
 * beside Run; any other refusal (a bad overrides file, say) shows no token box.
 * @param {string | undefined} report
 */
export function isTokenRefusal(report) {
  return (report ?? "").startsWith(TOKEN_REFUSAL);
}

/**
 * Wire the run pane's elements.
 * @param {Document} doc
 * @param {Record<string, any>} els
 * @param {RunDeps} deps
 */
export function mountRunView(doc, els, deps) {
  let current = "parse";
  /** @type {Map<string, Shown>} */
  const results = new Map();
  /** @type {{stage: string, started: number} | null} */
  let running = null;
  // Bumped on reset, so a run that ends after its project closed shows nothing.
  let generation = 0;
  const cutLine = mountRevealLine(els.cut, deps);
  const tomlErrorBox = mountTomlErrorBox(els.tomlError, deps);
  const excludeBox = mountExcludeBox(doc, els.excludeBox, deps);

  /** @param {Shown | undefined} shown */
  function renderShown(shown) {
    renderShownCore(doc, els, cutLine, tomlErrorBox, shown);
    els.note.textContent = shown?.note ?? "";
    const token = shown?.token ?? null;
    els.token.box.hidden = token === null;
    els.token.status.textContent = token?.status ?? "";
    els.token.configure.textContent = token?.buttonLabel ?? "Set TMDb token…";
    excludeBox.show(shown?.excludable ?? []);
  }

  function resolveFields() {
    const spec = RUNS[/** @type {keyof typeof RUNS} */ (current)];
    if (!current.startsWith("resolve-")) {
      return spec.fields;
    }
    /** @type {Record<string, any>} */
    const out = { ...spec.fields };
    if (els.resolveRefresh?.checked) {
      out.refresh = true;
    }
    if (els.resolveCacheOnly?.checked) {
      out.cache_only = true;
    }
    return out;
  }

  function render() {
    const spec = RUNS[/** @type {keyof typeof RUNS} */ (current)];
    const isResolve = current.startsWith("resolve-");
    const cacheOnly = isResolve && Boolean(els.resolveCacheOnly?.checked);
    const rawBlocked = deps.blockReason(current);
    const blocked = current === "resolve-film" && cacheOnly ? "" : rawBlocked;
    const here = running !== null && running.stage === current;
    els.heading.textContent = spec.title;
    const line = statusLine(
      deps.record(current),
      deps.isStale(current),
      { now: deps.now() },
      results.get(current)?.stoppedAt,
    );
    els.last.textContent = line.text;
    els.last.title = line.title;
    els.blocked.textContent = blocked;
    if (els.blockedSettings) {
      els.blockedSettings.hidden = blocked === "";
    }
    if (els.resolveOptions) {
      els.resolveOptions.hidden = !isResolve;
    }
    els.start.disabled = running !== null || blocked !== "";
    els.stop.disabled = !here;
    els.copy.disabled = running !== null;
    els.elapsed.textContent = here ? els.elapsed.textContent : "";
    renderShown(results.get(current));
  }

  function tick() {
    if (running !== null && running.stage === current) {
      els.elapsed.textContent = formatElapsed(deps.now() - running.started);
    }
  }

  /**
   * The run's reply and its view, or the error's; a failure also opens the
   * problem panel.
   * @param {string} stage
   */
  async function runStage(stage) {
    const spec = RUNS[/** @type {keyof typeof RUNS} */ (stage)];
    const fields = resolveFields();
    const request = { folder: deps.folder(), ...fields };
    try {
      const reply = await deps.call(spec.action, request);
      const shown = shownFromReply(stage, reply);
      if (stage === "resolve-film" && isTokenRefusal(reply.report)) {
        // Refused before it starts: show how to set the token file up.
        shown.token = await deps.checkToken();
      }
      return { reply, shown };
    } catch (error) {
      if (!(error instanceof BridgeError)) {
        throw error;
      }
      if (!Object.hasOwn(STOPPED, error.kind)) {
        deps.problem(
          `The ${spec.title} run failed (${error.kind}): ${error.detail}`,
        );
      }
      return { reply: null, shown: shownFromError(stage, error) };
    }
  }

  async function run() {
    const stage = current;
    const mine = generation;
    running = { stage, started: deps.now() };
    results.delete(stage);
    deps.setRunning(true);
    render();
    els.elapsed.textContent = formatElapsed(0);
    const handle = deps.timers.setInterval(tick, TICK_MS);
    const { reply, shown } = await runStage(stage).finally(() =>
      deps.timers.clearInterval(handle),
    );
    if (mine !== generation) {
      return;
    }
    running = null;
    // A stop keeps its time, so the first line can say when it stopped.
    results.set(stage, { ...shown, stoppedAt: stopTime(shown, deps.now()) });
    deps.setRunning(false);
    await deps.afterRun(reply);
    if (mine !== generation) {
      return;
    }
    render();
  }

  /** Stop the run in flight, if any; its call then ends `canceled`. */
  async function stop() {
    if (running !== null) {
      await deps.ask("cancel", {});
    }
  }

  async function copyCommand() {
    const stage = current;
    const mine = generation;
    const spec = RUNS[/** @type {keyof typeof RUNS} */ (stage)];
    const reply = await deps.ask("command-line", {
      folder: deps.folder(),
      run: spec.action,
      fields: resolveFields(),
    });
    if (reply === null || mine !== generation || stage !== current) {
      return;
    }
    if (reply.exit !== 0) {
      deps.refuse("command-line", reply.report);
      return;
    }
    els.command.textContent = reply.result.text;
    await deps.copy(reply.result.text, "Copied the command.");
  }

  els.start.addEventListener("click", run);
  els.stop.addEventListener("click", stop);
  els.copy.addEventListener("click", copyCommand);
  els.blockedSettings?.addEventListener("click", () =>
    deps.openSettings(current === "resolve-film" ? "token" : "lists"),
  );
  els.resolveRefresh?.addEventListener("change", () => {
    if (els.resolveRefresh.checked && els.resolveCacheOnly) {
      els.resolveCacheOnly.checked = false;
    }
    render();
  });
  els.resolveCacheOnly?.addEventListener("change", () => {
    if (els.resolveCacheOnly.checked && els.resolveRefresh) {
      els.resolveRefresh.checked = false;
    }
    render();
  });
  els.token.configure.addEventListener("click", async () => {
    const stage = current;
    const mine = generation;
    const updated = await deps.configureToken?.();
    if (mine !== generation) {
      return;
    }
    if (updated !== null && updated !== undefined) {
      const shown = results.get(stage);
      if (shown !== undefined) {
        shown.token = updated;
      }
      render();
    }
  });

  return {
    /** @param {string} stage */
    show(stage) {
      if (stage !== current) {
        if (els.resolveRefresh) {
          els.resolveRefresh.checked = false;
        }
        if (els.resolveCacheOnly) {
          els.resolveCacheOnly.checked = false;
        }
      }
      current = stage;
      els.command.textContent = "";
      render();
    },
    render,
    run,
    /**
     * The sidebar's counts for `stage`: this session's latest run's, or "".
     * @param {string} stage
     */
    summary(stage) {
      const shown = results.get(stage);
      return shown === undefined ? "" : countsSummary(shown);
    },
    /**
     * How many entries `stage`'s latest run this session left undecided, or
     * null when it has not run or did not say (only resolve says).
     * @param {string} stage
     */
    undecided(stage) {
      return results.get(stage)?.undecided ?? null;
    },
    stop,
    reset() {
      generation += 1;
      running = null;
      results.clear();
      els.command.textContent = "";
      render();
    },
  };
}
