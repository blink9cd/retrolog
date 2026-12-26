// mock_bridge.js: a stand-in for the app's Swift shell and backend, for
// browser checks only.
//
// Never shipped: the app bundles index.html, css/, and js/ only.
// `dev/stage.mjs` writes a staged copy of the page that loads this as a
// classic script ahead of the page's module, so
// `window.webkit.messageHandlers.pageApp` exists when the page looks for it,
// exactly as it does in the app's window.
//
// It answers the way the shell does: asynchronously, through
// `window.pageApp.receive(<json text>)`, with `{id, ok, reply}` or
// `{id, ok: false, error}`. Replies use the backend's envelope (`schema` 1,
// `action`, `exit`, `report`, `warnings`, `result`), shaped from
// app/samples/replies and the backend's documented replies (rl_app.md), over
// an in-memory set of project folders. Every reply that returns a project
// also returns the project's `stages`, the top-level `inputs` map, each
// TOML's current digest by file name, from which stages.js marks stale
// stages, and `rounds`, each service's round folders, newest first. A second
// backend action while one is in flight is answered `busy`, as the shell
// answers it.
//
// The TOML answers are `dev/mock_tomls.js`'s and the review and export answers
// `dev/mock_panes.js`'s, which the staged page loads first and this script
// adds to its table.
//
// One behavior is the mock's own, not the backend's: its input digests are a
// short stand-in hash, not SHA-256.
//
// Tests drive it through `window.mockBridge`: `calls` lists every message
// posted, `queue(action, reply)` sets the next reply for an action
// (`{fixture: "<reply file>"}`, `{reply: <envelope>}`, or
// `{error: {kind, detail}}`), `emit(message)` sends an event such as a menu
// item, `token` is the token file's status as `secret-status` answers it,
// `cut = true` makes survey's and parse's lists come back cut (`truncated`
// and `whole`, as a list too large for one reply), `reviewTooLarge = true`
// makes `review-load` refuse the review as too large for the pane, and
// `hold(action)` keeps the next reply for an action back until
// `release(action)`; the native `cancel` ends a held run as the shell ends
// one on Stop, answering it `canceled`.
(() => {
  // Read while this script runs: currentScript is null once it has finished.
  const openAtLoad =
    new URLSearchParams(location.search).get("mock-open") ??
    document.currentScript?.dataset.open;
  const FIXTURES = "dev/fixtures/";
  const SAMPLE_FOLDER = "/mock/Sample Project";
  const NATIVE = new Set([
    "choose-folder",
    "choose-file",
    "save-file",
    "reveal",
    "open-file",
    "open-recent",
    "open-settings",
    "sync-window",
    "open-secret-sheet",
    "secret-status",
    "cancel",
    "confirm",
  ]);
  const NATIVE_DEFAULTS = {
    "choose-folder": { path: SAMPLE_FOLDER },
    "choose-file": { path: "/mock/Downloads/account-export.zip" },
    "secret-status": { id: "tmdb-token", configured: false, mode_ok: false },
    "open-secret-sheet": { id: "tmdb-token", configured: true, mode_ok: true },
    confirm: { confirmed: false },
  };
  // The backend's own token refusal (rl_runs.token_refusal), cut to its first
  // line: the page knows a token refusal by it, and fetches the setup lines.
  const NEEDS_TOKEN =
    "resolve's film run needs the TMDb token file ~/.config/retrolog/tmdb.env: " +
    "there is no token file or it is not readable by you only.\n";

  const calls = [];
  const queued = {};
  const held = {};
  const projects = new Map();
  let inFlight = false;
  const state = {
    token: { id: "tmdb-token", configured: false, mode_ok: false },
    cut: false,
    brokenToml: {},
  };

  const fetchJson = async (path) => (await fetch(path)).json();
  const fetchText = async (path) => (await fetch(path)).text();

  function send(message) {
    setTimeout(() => window.pageApp.receive(JSON.stringify(message)), 5);
  }

  function envelope(action, result, exit = 0, report = "") {
    return { schema: 1, action, exit, report, warnings: [], result };
  }

  /** A short stand-in digest of `text` (FNV-1a), or null for no file. */
  function digest(text) {
    if (text === null) {
      return null;
    }
    let hash = 0x811c9dc5;
    for (const char of text) {
      hash = Math.imul(hash ^ char.codePointAt(0), 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, "0");
  }

  function inputsOf(entry) {
    return Object.fromEntries(
      ["rules", "overrides", "export"].map((name) => [
        `${name}.toml`,
        digest(entry.tomls[name]),
      ]),
    );
  }

  /** The result fields every project-returning reply carries. */
  function projectResult(entry, extra = {}) {
    return {
      project: { ...entry.project, stages: entry.stages },
      stages: entry.stages,
      inputs: inputsOf(entry),
      rounds: {
        letterboxd: [...(entry.rounds?.letterboxd ?? [])],
        goodreads: [...(entry.rounds?.goodreads ?? [])],
      },
      ...extra,
    };
  }

  async function sampleEntry() {
    if (!projects.has(SAMPLE_FOLDER)) {
      const project = await fetchJson(`${FIXTURES}project/project.json`);
      projects.set(SAMPLE_FOLDER, {
        project,
        stages: {},
        tomls: {
          rules: await fetchText(`${FIXTURES}project/rules.toml`),
          overrides: null,
          export: await fetchText(`${FIXTURES}project/export.toml`),
        },
      });
    }
    return projects.get(SAMPLE_FOLDER);
  }

  async function entryFor(folder) {
    return folder === SAMPLE_FOLDER ? sampleEntry() : projects.get(folder);
  }

  async function newProject(request) {
    if (projects.has(request.folder) || request.folder === SAMPLE_FOLDER) {
      const report = `${request.folder} is not empty: a new project needs a folder of its own\n`;
      return envelope("new-project", {}, 2, report);
    }
    const sample = await sampleEntry();
    const entry = {
      project: { schema: 1, lists: request.lists ?? null, excludes: [] },
      stages: {},
      tomls: { ...sample.tomls, overrides: null },
    };
    projects.set(request.folder, entry);
    const report = `created the project ${request.folder}\n`;
    return envelope("new-project", projectResult(entry), 0, report);
  }

  async function openProject(request) {
    const entry = await entryFor(request.folder);
    if (entry === undefined) {
      const report =
        `${request.folder} is not a retrolog project: it holds no ` +
        "project.json and none of the tools' files\n";
      return envelope("open-project", {}, 2, report);
    }
    const result = projectResult(entry, { adopted: false });
    return envelope("open-project", result, 0, `opened the project\n`);
  }

  async function saveProject(request) {
    const entry = await entryFor(request.folder);
    // The backend alone records stages: the page's copy is dropped.
    const project = { ...request.project };
    delete project.stages;
    entry.project = project;
    return envelope("save-project", projectResult(entry), 0, "saved\n");
  }

  /** The `truncated` and `whole` fields: cut when the mock is told to cut. */
  function bound(whole) {
    return state.cut
      ? { truncated: true, whole }
      : { truncated: false, whole: null };
  }

  /** Record a run's stage as the backend does after it. */
  function record(entry, stage, outcome, file) {
    const inputs = file === null ? null : digest(entry.tomls[file]);
    const at = new Date().toISOString();
    entry.stages = { ...entry.stages, [stage]: { outcome, at, inputs } };
  }

  async function runParse(request) {
    const entry = await entryFor(request.folder);
    const broken = window.mockBrokenTomlReply(
      "run-parse",
      "rules.toml",
      state,
      entry,
      projectResult,
      envelope,
    );
    if (broken !== null) {
      return broken;
    }
    const reply = (await fetchJson(`${FIXTURES}replies/run-parse-exit1.json`))
      .reply;
    record(entry, "parse", reply.result.outcome, "rules");
    const result = {
      ...reply.result,
      ...bound("parsed/review.json"),
      ...projectResult(entry),
    };
    return { ...reply, result };
  }

  async function runSurvey(request) {
    const entry = await entryFor(request.folder);
    record(entry, "survey", "clean", null);
    const result = {
      exit: 0,
      outcome: "clean",
      counts: { files: 7, folders: 3 },
      report_md: "",
      ...bound("survey/report.md"),
      ...projectResult(entry),
    };
    return envelope("run-survey", result, 0, "files: 7\nfolders: 3\n");
  }

  async function runResolve(request) {
    const entry = await entryFor(request.folder);
    const broken = window.mockBrokenTomlReply(
      "run-resolve",
      "overrides.toml",
      state,
      entry,
      projectResult,
      envelope,
    );
    if (broken !== null) {
      return broken;
    }
    const film = request.medium === "film";
    if (film && !(state.token.configured && state.token.mode_ok)) {
      const result = { exit: 2, outcome: "refused", ...projectResult(entry) };
      return envelope("run-resolve", result, 2, NEEDS_TOKEN);
    }
    record(
      entry,
      `resolve-${request.medium}`,
      "written-with-items",
      "overrides",
    );
    const kinds = { ambiguous: 1, "not-found": 1, matched: 5 };
    const result = {
      exit: 1,
      outcome: "written-with-items",
      kinds,
      undecided: 2,
      ...projectResult(entry),
    };
    const report = "rows: 7\nambiguous: 1\nnot-found: 1\n";
    return envelope("run-resolve", result, 1, report);
  }

  const BACKEND = {
    "new-project": newProject,
    "open-project": openProject,
    "save-project": saveProject,
    "run-survey": runSurvey,
    "run-parse": runParse,
    "run-resolve": runResolve,
    "command-line": async (request) => {
      const argv = ["python3", "-I", `${request.run}.py`, "--out", "parsed"];
      return envelope("command-line", { argv, text: argv.join(" ") });
    },
  };

  Object.assign(
    BACKEND,
    window.mockTomlParts({ envelope }),
    window.mockBackendParts({
      envelope,
      entryFor,
      projectResult,
      record,
      digest,
      state,
    }),
  );

  /** The queued answer for an action, as `{reply}` or `{error}`, or null. */
  async function queuedAnswer(action) {
    const next = (queued[action] ?? []).shift();
    if (next === undefined) {
      return null;
    }
    if (next.fixture !== undefined) {
      return {
        reply: (await fetchJson(`${FIXTURES}replies/${next.fixture}`)).reply,
      };
    }
    return next;
  }

  /** Wait out a hold; true when Stop's cancel ended it. */
  async function waitHold(action) {
    const hold = held[action];
    if (hold === undefined) {
      return false;
    }
    await hold.promise;
    return hold.canceled;
  }

  async function answerBackend({ id, action, request }) {
    if (inFlight) {
      send({
        id,
        ok: false,
        error: { kind: "busy", detail: "an action is running" },
      });
      return;
    }
    inFlight = true;
    try {
      if (await waitHold(action)) {
        send({ id, ok: false, error: { kind: "canceled", detail: "stopped" } });
        return;
      }
      const answer =
        (await queuedAnswer(action)) ??
        (action in BACKEND ? { reply: await BACKEND[action](request) } : null);
      if (answer === null) {
        send({
          id,
          ok: false,
          error: { kind: "unknown-action", detail: action },
        });
      } else if (answer.error) {
        send({ id, ok: false, error: answer.error });
      } else {
        send({ id, ok: true, reply: answer.reply });
      }
    } finally {
      inFlight = false;
    }
  }

  function answerNative({ id, action }) {
    if (action === "cancel") {
      // As the shell: the kill ends the held run, which answers `canceled`.
      for (const [name, hold] of Object.entries(held)) {
        hold.canceled = true;
        hold.release();
        delete held[name];
      }
    }
    const defaultReply =
      action === "secret-status" ? { ...state.token } : NATIVE_DEFAULTS[action];
    const reply = (queued[action] ?? []).shift() ?? defaultReply ?? {};
    if (action === "open-secret-sheet" && !reply.error) {
      state.token = { ...reply };
    }
    if (reply.error) {
      send({ id, ok: false, error: reply.error });
      return;
    }
    send({ id, ok: true, reply });
  }

  function postMessage(message) {
    calls.push(JSON.parse(JSON.stringify(message)));
    if (NATIVE.has(message.action)) {
      answerNative(message);
    } else {
      answerBackend(message);
    }
  }

  window.webkit = { messageHandlers: { pageApp: { postMessage } } };
  window.mockBridge = {
    calls,
    queue(action, reply) {
      (queued[action] ??= []).push(reply);
    },
    emit: send,
    /** Deliver a `window-sync` event to this window. */
    syncWindow(syncState) {
      send({ event: "window-sync", state: syncState });
    },
    get token() {
      return state.token;
    },
    set token(value) {
      state.token = value;
    },
    /** Whether survey's and parse's lists come back cut, as too large. */
    get cut() {
      return state.cut;
    },
    set cut(value) {
      state.cut = value;
    },
    /** Simulated broken-TOML errors by file name, for run refusal tests. */
    get brokenToml() {
      return state.brokenToml;
    },
    set brokenToml(value) {
      state.brokenToml = value ?? {};
    },
    /** Change a sample TOML file's text in memory to simulate an external edit. */
    touchToml(name) {
      const entry = projects.get(SAMPLE_FOLDER);
      if (entry !== undefined) {
        entry.tomls[name] = `${entry.tomls[name] ?? ""}\n# edited\n`;
      }
    },
    /** Whether review-load refuses the review as too large for the pane. */
    get reviewTooLarge() {
      return state.reviewTooLarge;
    },
    set reviewTooLarge(value) {
      state.reviewTooLarge = value;
    },
    hold(action) {
      let release;
      const promise = new Promise((resolve) => (release = resolve));
      held[action] = { promise, release, canceled: false };
    },
    release(action) {
      held[action]?.release();
      delete held[action];
    },
  };

  if (openAtLoad === "sample") {
    window.addEventListener("load", () =>
      send({ event: "menu", item: "open" }),
    );
  }
})();
