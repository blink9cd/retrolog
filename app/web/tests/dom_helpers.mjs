// Shared scaffolding for the DOM suites: the real index.html in jsdom, a fake
// shell answering by action, fake timers, and the replies a project gives.
// Named without the `test_` prefix, so `node --test` does not collect it.
import { readFileSync } from "node:fs";

import { JSDOM } from "jsdom";

import { startApp } from "../js/app.js";

const indexHtml = readFileSync(
  new URL("../index.html", import.meta.url),
  "utf8",
);

/** The shipped index.html, parsed (its module script is not run). */
export function loadPage(hash = "") {
  return new JSDOM(indexHtml, {
    url: `https://page-app.invalid/index.html${hash}`,
  }).window;
}

/** The review tool's classic scripts, in the order index.html loads them. */
const REVIEW_SCRIPTS = ["review_storage.js", "review_view.js", "review.js"].map(
  (name) =>
    readFileSync(
      new URL(`../../../retrolog_review/page/${name}`, import.meta.url),
      "utf8",
    ),
);

/**
 * The shipped page with the review tool's scripts run in it, as the app's
 * window runs them from vendor/: `window.RetrologReview` is defined.
 */
export function loadReviewPage() {
  const win = new JSDOM(indexHtml, { runScripts: "outside-only" }).window;
  for (const script of REVIEW_SCRIPTS) {
    win.eval(script);
  }
  return win;
}

/** Let every pending promise callback run, a few macrotask turns deep. */
export async function settle() {
  for (let turn = 0; turn < 4; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/** A promise with its resolve exposed, for holding a shell reply back. */
export function deferred() {
  let resolve;
  const promise = new Promise((done) => (resolve = done));
  return { promise, resolve };
}

/**
 * A fake Swift shell on `win`: every posted message is recorded in `posted`
 * and answered from `answers[action](request)`, which returns the reply, or
 * `{error: {kind, detail}}`, or a promise of either. An action with no answer
 * stays pending.
 */
export function fakeShell(win, answers) {
  const posted = [];
  win.webkit = {
    messageHandlers: {
      pageApp: {
        postMessage(message) {
          posted.push(message);
          const answer = answers[message.action];
          if (answer === undefined) {
            return;
          }
          Promise.resolve(answer(message.request)).then((reply) =>
            win.pageApp.receive(
              reply.error
                ? { id: message.id, ok: false, error: reply.error }
                : { id: message.id, ok: true, reply },
            ),
          );
        },
      },
    },
  };
  return posted;
}

/** Fake interval timers: `fire()` runs every live callback once. */
export function fakeTimers() {
  const live = new Map();
  let next = 0;
  return {
    setInterval(fn) {
      next += 1;
      live.set(next, fn);
      return next;
    },
    clearInterval(handle) {
      live.delete(handle);
    },
    fire() {
      [...live.values()].forEach((fn) => fn());
    },
    live,
  };
}

/** A backend envelope. */
export function envelope(result, exit = 0, report = "") {
  return { schema: 1, action: "test", exit, report, warnings: [], result };
}

export const FOLDER = "/projects/Sample";

export const PROJECT = Object.freeze({
  schema: 1,
  lists: "lists",
  excludes: ["*music*"],
  stages: {},
});

export const INPUTS = Object.freeze({
  "rules.toml": "r1",
  "overrides.toml": null,
  "export.toml": "e1",
});

/** The default shell: one project, its files, no token file. */
export function defaultAnswers(overrides = {}) {
  return {
    "choose-folder": () => ({ path: FOLDER }),
    "open-recent": () => ({}),
    "open-settings": () => ({}),
    "sync-window": () => ({}),
    "secret-status": () => ({
      id: "tmdb-token",
      configured: false,
      mode_ok: false,
    }),
    "open-secret-sheet": () => ({
      id: "tmdb-token",
      configured: true,
      mode_ok: true,
    }),
    reveal: () => ({}),
    "open-file": () => ({}),
    cancel: () => ({}),
    "open-project": () =>
      envelope({
        project: PROJECT,
        stages: {},
        inputs: INPUTS,
        adopted: false,
      }),
    "new-project": () => envelope({ project: PROJECT, inputs: INPUTS }),
    ...overrides,
  };
}

/** The page's element with `id`. */
export const byId = (win, id) => win.document.getElementById(id);

/**
 * A started page with a fake shell; `options` go to startApp. Returns the
 * window, the controller, and the posted messages.
 */
export function started(answers = defaultAnswers(), options = {}) {
  const win = loadPage(options.hash ?? "");
  const posted = fakeShell(win, answers);
  const app = startApp(win.document, win, {
    timers: fakeTimers(),
    now: () => 0,
    clipboard: { writeText: async () => undefined },
    ...options,
  });
  return { win, app, posted };
}

/** A started Settings window page (`#settings`) with a fake shell. */
export function startedSettings(answers = defaultAnswers(), options = {}) {
  return started(answers, { hash: "#settings", ...options });
}

/** A started page with the project opened through Open project. */
export async function opened(answers = defaultAnswers(), options = {}) {
  const page = started(answers, options);
  byId(page.win, "project-open").click();
  await settle();
  return page;
}

/** The actions posted, in order. */
export const actions = (posted) => posted.map((message) => message.action);

/** Type `text` into a text field and send its input event. */
export function type(win, field, text) {
  field.value = text;
  field.dispatchEvent(new win.Event("input", { bubbles: true }));
}
