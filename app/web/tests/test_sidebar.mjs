// The sidebar: each stage row's last outcome, staleness, and this session's
// counts; each Review row's undecided count.
import assert from "node:assert/strict";
import test from "node:test";

import {
  dotState,
  renderSidebar,
  reviewDotState,
  undecidedText,
} from "../js/sidebar.js";
import { loadPage } from "./dom_helpers.mjs";

const nav = () => loadPage().document.querySelector("nav.stages");
const text = (root, selector) => root.querySelector(selector).textContent;

/** Sidebar inputs with nothing run and nothing stale. */
const quiet = (extra = {}) => ({
  stages: {},
  stale: new Set(),
  summary: () => "",
  undecided: () => null,
  ...extra,
});

test("undecided reads as a count, or nothing when unknown", () => {
  assert.equal(undecidedText(null), "");
  assert.equal(undecidedText(0), "0 undecided");
  assert.equal(undecidedText(12), "12 undecided");
});

test("a stage row shows its outcome, staleness, and counts", () => {
  const root = nav();
  renderSidebar(
    root,
    quiet({
      stages: { parse: { outcome: "clean" } },
      stale: new Set(["parse"]),
      summary: (stage) => (stage === "export-goodreads" ? "stopped" : ""),
    }),
  );
  assert.equal(text(root, "#nav-parse .stage-state"), "Clean");
  assert.equal(root.querySelector("#nav-parse .stale-mark").hidden, false);
  assert.equal(text(root, "#nav-survey .stage-state"), "Not run");
  assert.equal(root.querySelector("#nav-survey .stale-mark").hidden, true);
  // A run Stop ended this session reads Stopped, not its counts' "stopped".
  assert.equal(text(root, "#nav-export-goodreads .stage-state"), "Stopped");
  assert.equal(text(root, "#nav-export-goodreads .stage-counts"), "");
});

test("a stopped row keeps its Stale mark, its dot amber", () => {
  const root = nav();
  renderSidebar(
    root,
    quiet({
      stages: { parse: { outcome: "clean" } },
      stale: new Set(["parse"]),
      summary: (stage) => (stage === "parse" ? "stopped" : "3 to review"),
    }),
  );
  assert.equal(text(root, "#nav-parse .stage-state"), "Stopped");
  assert.equal(root.querySelector("#nav-parse .stale-mark").hidden, false);
  assert.equal(
    root.querySelector("#nav-parse .state-dot").dataset.state,
    "stopped",
  );
  assert.equal(text(root, "#nav-survey .stage-state"), "Not run");
  assert.equal(text(root, "#nav-survey .stage-counts"), "3 to review");
});

test("a Review row shows its resolve's undecided count", () => {
  const root = nav();
  renderSidebar(
    root,
    quiet({ undecided: (stage) => (stage === "resolve-film" ? 3 : null) }),
  );
  assert.equal(text(root, "#nav-review-film .stage-counts"), "3 undecided");
  assert.equal(text(root, "#nav-review-book .stage-counts"), "");
});

test("a run row's dot: gray not run, green done, amber stale or stopped, red failed", () => {
  const done = { outcome: "clean" };
  assert.equal(dotState(undefined, false, ""), "none");
  assert.equal(dotState(done, false, ""), "done");
  assert.equal(dotState({ outcome: "written-with-items" }, false, ""), "done");
  assert.equal(dotState(done, true, ""), "stale");
  assert.equal(dotState({ outcome: "refused" }, true, ""), "failed");
  assert.equal(dotState({ outcome: "stopped" }, false, ""), "stopped");
  assert.equal(dotState({ outcome: "mystery" }, false, ""), "failed");
  // This session's run that Stop or its time limit ended.
  assert.equal(dotState(done, false, "stopped"), "stopped");
  assert.equal(dotState(undefined, false, "stopped"), "stopped");
  assert.equal(dotState({ outcome: "refused" }, false, "stopped"), "stopped");
  assert.equal(dotState(undefined, true, ""), "none");
});

test("each run row draws its dot before the state text, hidden from readers", () => {
  const root = nav();
  renderSidebar(
    root,
    quiet({
      stages: { parse: { outcome: "clean" }, survey: { outcome: "refused" } },
      stale: new Set(["parse"]),
    }),
  );
  const dot = (stage) => root.querySelector(`#nav-${stage} .state-dot`);
  assert.equal(dot("parse").dataset.state, "stale");
  assert.equal(dot("survey").dataset.state, "failed");
  assert.equal(dot("resolve-film").dataset.state, "none");
  assert.equal(dot("parse").getAttribute("aria-hidden"), "true");
  assert.equal(dot("parse").nextElementSibling.className, "stage-state");
  assert.equal(dot("parse").textContent, "");
});

test("a Review row's dot: gray unknown, amber undecided, green all decided", () => {
  assert.equal(reviewDotState(null), "none");
  assert.equal(reviewDotState(3), "undecided");
  assert.equal(reviewDotState(0), "decided");
});

test("each Review row draws its dot before its count, never a run outcome", () => {
  const root = nav();
  renderSidebar(
    root,
    quiet({
      // A refused resolve is the Resolve row's to report, not Review's.
      stages: { "resolve-book": { outcome: "refused" } },
      undecided: (stage) => (stage === "resolve-film" ? 3 : null),
    }),
  );
  const dot = (medium) =>
    root.querySelector(`#nav-review-${medium} .state-dot`);
  assert.equal(dot("film").dataset.state, "undecided");
  assert.equal(dot("book").dataset.state, "none");
  assert.equal(dot("film").getAttribute("aria-hidden"), "true");
  assert.equal(dot("film").nextElementSibling.className, "stage-counts");
});
