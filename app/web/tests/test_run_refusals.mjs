// Run pane refusals and cut notices: broken-TOML refusals with Open in Editor,
// film resolve token refusals with setup lines, and cut-list reveal notices.
import assert from "node:assert/strict";
import test from "node:test";

import { isTokenRefusal } from "../js/run_view.js";
import {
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

test("a film resolve refused for its token opens the native secret sheet beside Run", async () => {
  let checks = 0;
  const answers = defaultAnswers({
    "secret-status": () => {
      checks += 1;
      // Ready when opened so Run is enabled; then missing when run-resolve refuses.
      return checks === 1
        ? { id: "tmdb-token", configured: true, mode_ok: true }
        : { id: "tmdb-token", configured: false, mode_ok: false };
    },
    "open-secret-sheet": () => ({
      id: "tmdb-token",
      configured: true,
      mode_ok: true,
    }),
    "run-resolve": FILM_REFUSAL,
  });
  const { win, posted } = await showStage(answers, "resolve-film");
  byId(win, "run-start").click();
  await settle();
  assert.equal(actions(posted).filter((a) => a === "secret-status").length, 2);
  assert.equal(byId(win, "run-token").hidden, false);
  assert.match(
    byId(win, "run-token-status").textContent,
    /^No TMDb token configured/,
  );
  assert.equal(byId(win, "run-token-configure").textContent, "Set TMDb token…");
  // After the refusal's fresh check saw a missing token, Run is now disabled.
  assert.equal(byId(win, "run-start").disabled, true);
  // Clicking the native secret sheet button configures the token and re-enables Run.
  byId(win, "run-token-configure").click();
  await settle();
  assert.equal(
    actions(posted).filter((a) => a === "open-secret-sheet").length,
    1,
  );
  assert.equal(byId(win, "run-start").disabled, false);
  assert.equal(
    byId(win, "run-token-status").textContent,
    "The TMDb token is configured.",
  );
  // A secret-status the bridge lost leaves the refusal line alone.
  answers["secret-status"] = () => ({ error: { kind: "native", detail: "x" } });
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
  assert.equal(actions(posted).filter((a) => a === "secret-status").length, 1);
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
    "secret-status": () => ({
      id: "tmdb-token",
      configured: true,
      mode_ok: true,
    }),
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
  assert.equal(actions(posted).filter((a) => a === "secret-status").length, 1);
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
