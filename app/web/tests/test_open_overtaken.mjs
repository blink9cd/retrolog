// An accepted Open overtaken by a refused one: the refused Open cancels
// nothing, so the page ends fully on the accepted project, never on a mix of
// its header and the state before it.
import assert from "node:assert/strict";
import test from "node:test";

import {
  FOLDER,
  PROJECT,
  actions,
  byId,
  defaultAnswers,
  deferred,
  envelope,
  opened,
  settle,
  started,
} from "./dom_helpers.mjs";

const OTHER = "/projects/Other";
const NOPE = "/elsewhere/Nope";
const PARSED = { outcome: "clean", at: "2026-12-15T10:00:00Z" };

/**
 * Answers whose token check waits on `held`, and an Open of NOPE that
 * the backend refuses.
 */
function heldAnswers(held) {
  const answers = defaultAnswers();
  const token = answers["secret-status"];
  answers["secret-status"] = () => (held.armed ? held.promise : token());
  answers["open-project"] = (request) => {
    if (request.folder === NOPE) {
      return envelope({}, 2, `${NOPE} is not a retrolog project\n`);
    }
    // Only the other project has a parse run, so its sidebar tells it apart.
    const stages = request.folder === OTHER ? { parse: PARSED } : {};
    return envelope({ project: PROJECT, stages, adopted: false });
  };
  return answers;
}

/** Open `folder` through Open project, then a refused one while it loads. */
async function openThenRefused(page, answers, held, folder) {
  held.armed = true;
  answers["choose-folder"] = () => ({ path: folder });
  byId(page.win, "project-open").click();
  await settle();
  answers["choose-folder"] = () => ({ path: NOPE });
  byId(page.win, "project-open").click();
  await settle();
  held.resolve(defaultAnswers()["secret-status"]());
  await settle();
}

/** Assert the page agrees, everywhere, that `folder` is open and shown. */
function assertShows(page, folder, name) {
  assert.equal(page.app.state.folder, folder);
  assert.equal(byId(page.win, "project-name").textContent, name);
  assert.equal(byId(page.win, "workspace").hidden, false);
  assert.equal(byId(page.win, "empty-prompt").hidden, true);
  // The open finished: it synced to Settings, joined Open Recent, and drew its sidebar.
  const synced = page.posted.filter((m) => m.action === "sync-window");
  assert.equal(synced.at(-1)?.request.state.folder, folder);
  const recent = page.posted.filter((m) => m.action === "open-recent");
  assert.equal(recent.at(-1)?.request.path, folder);
  const parse = byId(page.win, "nav-parse").querySelector(".stage-state");
  assert.equal(parse.textContent, folder === OTHER ? "Clean" : "Not run");
}

test("a refused Open during a first Open's load leaves it fully open", async () => {
  const held = deferred();
  const answers = heldAnswers(held);
  const page = started(answers);
  await openThenRefused(page, answers, held, FOLDER);
  assertShows(page, FOLDER, "Sample");
  // The refused Open was still asked, after the first one was accepted.
  assert.equal(
    actions(page.posted).filter((a) => a === "open-project").length,
    2,
  );
});

test("a refused Open during a later Open's load leaves that one fully open", async () => {
  const held = deferred();
  const answers = heldAnswers(held);
  const page = await opened(answers);
  await openThenRefused(page, answers, held, OTHER);
  assertShows(page, OTHER, "Other");
  assert.equal(byId(page.win, "run-heading").textContent, "Survey");
});

test("an accepted Open during an earlier one's load wins whole", async () => {
  const held = deferred();
  const answers = heldAnswers(held);
  const page = started(answers);
  held.armed = true;
  byId(page.win, "project-open").click();
  await settle();
  answers["choose-folder"] = () => ({ path: OTHER });
  byId(page.win, "project-open").click();
  await settle();
  held.armed = false;
  held.resolve(defaultAnswers()["secret-status"]());
  await settle();
  assertShows(page, OTHER, "Other");
  assert.equal(byId(page.win, "notice-headline").textContent, "Opened Other.");
});
