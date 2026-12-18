// Run pane refusals and cut notices: broken-TOML refusals with Open in Editor,
// film resolve token refusals with setup lines, and cut-list reveal notices.
import assert from "node:assert/strict";
import test from "node:test";

import { isTokenRefusal } from "../js/run_view.js";
import { SETUP_LINES } from "../js/token_setup.js";
import {
  FOLDER,
  actions,
  byId,
  defaultAnswers,
  envelope,
  opened,
  settle,
} from "./dom_helpers.mjs";

/** Open the project and show stage `stage`'s pane. */
async function showStage(answers, stage, options) {
  const page = await opened(answers, options);
  byId(page.win, `nav-${stage}`).click();
  return page;
}

const FILM_REFUSAL = () =>
  envelope(
    { exit: 2, outcome: "refused" },
    2,
    "resolve's film run needs the TMDb token file ~/.config/retrolog/tmdb.env: there is no token file.\n",
  );

test("a broken-TOML refusal shows the file error and opens it in Editor", async () => {
  const answers = defaultAnswers({
    "run-parse": () =>
      envelope(
        {
          exit: 2,
          outcome: "refused",
          toml_error: {
            file: "rules.toml",
            error: "ratings: unknown key 'split_marker'",
          },
        },
        2,
        "rules.toml: ratings: unknown key 'split_marker'\n",
      ),
  });
  const { win, posted } = await showStage(answers, "parse");
  byId(win, "run-start").click();
  await settle();
  assert.equal(byId(win, "run-toml-error").hidden, false);
  assert.equal(
    byId(win, "run-toml-error-headline").textContent,
    "Couldn't run Parse: rules.toml has an error.",
  );
  assert.equal(
    byId(win, "run-toml-error-detail").textContent,
    "ratings: unknown key 'split_marker'",
  );
  assert.equal(byId(win, "run-refusal").textContent, "");
  byId(win, "run-toml-error-open").click();
  await settle();
  assert.deepEqual(posted.at(-1).action, "open-file");
  assert.deepEqual(posted.at(-1).request, {
    path: "/projects/Sample/rules.toml",
  });
});

test("a film resolve refused for its token shows the setup lines beside Run", async () => {
  const copied = [];
  let checks = 0;
  const answers = defaultAnswers({
    "token-status": () => {
      checks += 1;
      // Ready when opened so Run is enabled; then missing when run-resolve refuses.
      return checks === 1
        ? envelope({ present: true, mode_ok: true, reason: null })
        : envelope({ present: false, mode_ok: false, reason: null });
    },
    "run-resolve": FILM_REFUSAL,
  });
  const { win, posted } = await showStage(answers, "resolve-film", {
    clipboard: { writeText: async (text) => copied.push(text) },
  });
  byId(win, "run-start").click();
  await settle();
  assert.equal(actions(posted).filter((a) => a === "token-status").length, 2);
  assert.equal(byId(win, "run-token").hidden, false);
  assert.match(
    byId(win, "run-token-status").textContent,
    /^No TMDb token file/,
  );
  assert.equal(
    byId(win, "run-token-lines").textContent,
    SETUP_LINES.join("\n"),
  );
  byId(win, "run-token-copy").click();
  await settle();
  assert.deepEqual(copied, [SETUP_LINES.join("\n")]);
  // After the refusal's fresh check saw a missing token, Run is now disabled.
  assert.equal(byId(win, "run-start").disabled, true);
  // A token synced as ready from Settings re-enables Run and shows no lines to copy.
  answers["token-status"] = () =>
    envelope({ present: true, mode_ok: true, reason: null });
  win.pageApp.receive({
    event: "window-sync",
    state: {
      folder: FOLDER,
      project: null,
      token: { present: true, mode_ok: true, reason: null },
    },
  });
  assert.equal(byId(win, "run-start").disabled, false);
  byId(win, "run-start").click();
  await settle();
  assert.equal(
    byId(win, "run-token-status").textContent,
    "The TMDb token file is in place.",
  );
  assert.equal(byId(win, "run-token-copy").hidden, true);
  // A token-status the bridge lost leaves the refusal line alone.
  answers["token-status"] = () => ({ error: { kind: "backend", detail: "x" } });
  byId(win, "run-start").click();
  await settle();
  assert.equal(byId(win, "run-token").hidden, true);
  assert.match(
    byId(win, "run-refusal").textContent,
    /needs the TMDb token file/,
  );
});

test("a book resolve refused asks nothing about the token", async () => {
  const answers = defaultAnswers({ "run-resolve": FILM_REFUSAL });
  const { win, posted } = await showStage(answers, "resolve-book");
  byId(win, "run-start").click();
  await settle();
  assert.equal(actions(posted).filter((a) => a === "token-status").length, 1);
  assert.equal(byId(win, "run-token").hidden, true);
});

test("a cut list shows its notice and reveals the whole file", async () => {
  const answers = defaultAnswers({
    "run-survey": () =>
      envelope({
        outcome: "clean",
        counts: { files: 7 },
        report_md: "# cut",
        truncated: true,
        whole: "survey/report.md",
      }),
  });
  const { win, posted } = await showStage(answers, "survey");
  byId(win, "run-start").click();
  await settle();
  assert.equal(byId(win, "run-cut").hidden, false);
  assert.match(byId(win, "run-cut-text").textContent, /survey\/report.md\.$/);
  byId(win, "run-cut-reveal").click();
  await settle();
  assert.deepEqual(posted.at(-1).request, {
    path: "/projects/Sample/survey/report.md",
  });
  assert.equal(
    win.document.querySelector("#nav-survey .stage-counts").textContent,
    "files 7",
  );
  // Another stage, never run this session, counts nothing.
  assert.equal(
    win.document.querySelector("#nav-parse .stage-counts").textContent,
    "",
  );
});

test("a film resolve refused for another reason shows no token lines", async () => {
  const answers = defaultAnswers({
    "token-status": () =>
      envelope({ present: true, mode_ok: true, reason: null }),
    "run-resolve": () =>
      envelope(
        { exit: 2, outcome: "refused" },
        2,
        "retrolog_resolve.py: invalid --overrides: films: unknown key 'x'\n",
      ),
  });
  const { win, posted } = await showStage(answers, "resolve-film");
  byId(win, "run-start").click();
  await settle();
  assert.equal(actions(posted).filter((a) => a === "token-status").length, 1);
  assert.equal(byId(win, "run-token").hidden, true);
  assert.match(byId(win, "run-refusal").textContent, /unknown key 'x'/);
});

test("isTokenRefusal knows only the backend's token refusal", () => {
  assert.equal(isTokenRefusal(FILM_REFUSAL().report), true);
  assert.equal(
    isTokenRefusal("retrolog_resolve.py: a film row needs a TMDb token\n"),
    false,
  );
  assert.equal(isTokenRefusal(undefined), false);
});
