// Regression tests for review pane, export tools, and async UI state handling.
import assert from "node:assert/strict";
import test from "node:test";

import { findElements } from "../js/elements.js";
import { buildExportToolControls } from "../js/export_tools.js";
import { mountReviewPane } from "../js/review_pane.js";
import {
  FOLDER,
  INPUTS,
  PROJECT,
  byId,
  defaultAnswers,
  deferred,
  envelope,
  loadPage,
  opened,
  settle,
  started,
  startedSettings,
} from "./dom_helpers.mjs";

test("non-project open failure does not trigger #problem or recovery buttons, and close clears recovery", async () => {
  const notProj = await opened(
    defaultAnswers({
      "open-project": () =>
        envelope(
          {},
          2,
          "/x is not a retrolog project: it holds no project.json and none of the tools' files\n",
        ),
    }),
  );
  assert.equal(byId(notProj.win, "problem").hidden, true);
  assert.equal(byId(notProj.win, "problem-actions").children.length, 0);

  let doctorFolder = undefined;
  const corrupt = started(
    defaultAnswers({
      "open-project": () =>
        envelope({}, 2, "project.json is not valid JSON: bad\n"),
      doctor: (req) => {
        doctorFolder = req.folder;
        return envelope({ ok: true, checks: [] });
      },
    }),
  );
  byId(corrupt.win, "project-open").click();
  await settle();
  assert.equal(byId(corrupt.win, "problem").hidden, false);
  assert.equal(byId(corrupt.win, "problem-actions").hidden, false);
  corrupt.win.pageApp.receive({ event: "menu", item: "close" });
  await settle();
  assert.equal(byId(corrupt.win, "problem-actions").hidden, true);
  assert.equal(byId(corrupt.win, "problem-actions").children.length, 0);
  corrupt.win.pageApp.receive({ event: "menu", item: "doctor" });
  await settle();
  assert.equal(doctorFolder, undefined);
});

test("review_pane clears stale tomlErrorBox on non-TOML apply error", async () => {
  const win = loadPage();
  const els = findElements(win.document).review;
  let applyCount = 0;
  const rev = mountReviewPane(els, {
    ask: async (action) => {
      if (action === "review-load") {
        return envelope({
          review: { schema: 1, medium: "film", entries: [] },
          sha: "a".repeat(64),
          answers: null,
        });
      }
      if (action === "review-apply") {
        applyCount += 1;
        if (applyCount === 1) {
          return envelope(
            { toml_error: { file: "overrides.toml", error: "bad schema" } },
            2,
            "overrides.toml: bad schema\n",
          );
        }
        return envelope({}, 2, "generic apply failure\n");
      }
      return envelope({});
    },
    folder: () => FOLDER,
    review: () => ({
      mount: (host) => {
        const btn = win.document.createElement("button");
        btn.id = "forget-picks";
        host.replaceChildren(btn);
        return { picks: () => ({ picks: [] }) };
      },
    }),
    delay: { set: () => 1, clear: () => undefined },
    afterApply: () => undefined,
    showRun: () => undefined,
    copy: async () => undefined,
  });
  await rev.show("film");
  await rev.apply();
  assert.equal(els.tomlError.box.hidden, false);
  await rev.apply();
  assert.equal(els.tomlError.box.hidden, true);
  assert.equal(els.status.textContent, "generic apply failure");
});

test("Settings window surfaces genuine sync-window errors containing closed or unavailable", async () => {
  for (const detail of [
    "connection closed unexpectedly",
    "sync state unavailable: disk full",
  ]) {
    const sw = startedSettings(
      defaultAnswers({
        "sync-window": () => ({ error: { kind: "native", detail } }),
      }),
    );
    sw.win.pageApp.receive({
      event: "window-sync",
      state: { folder: FOLDER, project: PROJECT, inputs: INPUTS },
    });
    sw.win.pageApp.receive({
      event: "menu",
      item: "settings",
      target: "token",
    });
    await settle();
    assert.equal(byId(sw.win, "problem").hidden, false);
    assert.match(byId(sw.win, "problem-text").textContent, new RegExp(detail));
  }
});

test("Settings focusTarget awaits editor.open('overrides') before focusing the control", async () => {
  const held = deferred();
  const sw = startedSettings(
    defaultAnswers({
      "read-config": () => held.promise,
    }),
  );
  await settle();
  sw.win.pageApp.receive({
    event: "window-sync",
    state: { folder: FOLDER, project: PROJECT, inputs: INPUTS },
  });
  const focusOrder = [];
  const heading = byId(sw.win, "config-editor-heading");
  const origHeadingFocus = heading.focus.bind(heading);
  heading.focus = () => {
    focusOrder.push("editor-heading-focused");
    origHeadingFocus();
  };
  const editBtn = byId(sw.win, "config-overrides-edit");
  const origFocus = editBtn.focus.bind(editBtn);
  editBtn.focus = () => {
    focusOrder.push("edit-focused");
    origFocus();
  };
  const promise = sw.app.settingsPane.focusTarget("overrides");
  assert.deepEqual(focusOrder, []);
  held.resolve(
    envelope({
      exists: true,
      has_comments: false,
      config: { schema: 1, overrides: [] },
    }),
  );
  await promise;
  assert.deepEqual(focusOrder, ["editor-heading-focused"]);
});

test("export_tools_ui offers all export review filter kinds", () => {
  const doc = loadPage().document;
  const ui = buildExportToolControls(doc, doc.createElement("div"));
  const values = [...ui.reviewFilter.options].map((opt) => opt.value);
  for (const expected of [
    "held-ambiguous",
    "held-failed",
    "held-split",
    "held-no-title",
    "omitted",
    "skipped",
    "on-service",
    "same-date",
    "logged-no-stars",
    "watched-only",
    "override-unchecked",
    "remove-first",
    "by-title",
    "title-only",
    "author-missing",
    "reread-merged",
    "unrated",
    "undated",
    "formula-cell",
  ]) {
    assert.ok(values.includes(expected), `missing filter kind: ${expected}`);
  }
});

test("run_view resets resolve checkboxes on medium switch and handover_view clears stale empty-files note", async () => {
  const { mountRunView } = await import("../js/run_view.js");
  const { mountHandoverView } = await import("../js/handover_view.js");
  const win = loadPage();
  const els = findElements(win.document);
  const rv = mountRunView(win.document, els.run, {
    call: async () => envelope({}),
    ask: async () => null,
    folder: () => "/p",
    excludes: () => [],
    exclude: async () => undefined,
    openSettings: () => undefined,
    record: () => undefined,
    isStale: () => false,
    blockReason: () => "",
    setRunning: () => undefined,
    afterRun: async () => undefined,
    problem: () => undefined,
    refuse: () => undefined,
    copy: async () => undefined,
    checkToken: async () => null,
    now: () => 0,
    timers: { setInterval: () => 1, clearInterval: () => undefined },
  });
  rv.show("resolve-film");
  els.run.resolveRefresh.checked = true;
  els.run.resolveCacheOnly.checked = true;
  rv.show("resolve-book");
  assert.equal(els.run.resolveRefresh.checked, false);
  assert.equal(els.run.resolveCacheOnly.checked, false);

  let files = [];
  const hv = mountHandoverView(win.document, els.export.handover, {
    ask: async (action) => {
      if (action === "check-handover") {
        return envelope({
          ready: files.length > 0,
          handed_over: null,
          gates: [{ id: "G1", state: "pass" }],
          summary: {
            service: "letterboxd",
            files,
            rows: files.length,
          },
        });
      }
      if (action === "confirm") return { confirmed: true };
      if (action === "record-handover") {
        return envelope({ ok: true, failed_gates: [], record: {} });
      }
      return {};
    },
    folder: () => "/p",
    project: () => ({ schema: 1 }),
    saveProject: async () => undefined,
    generation: () => 1,
    rounds: () => ({ letterboxd: ["round-001"] }),
    service: () => "letterboxd",
    changed: () => undefined,
    now: () => 0,
  });
  hv.show();
  await hv.check();
  assert.equal(
    els.export.handover.result.textContent,
    "This round wrote no import files to hand over.",
  );
  files = [{ name: "letterboxd-001.csv", rows: 1 }];
  await hv.check();
  assert.equal(els.export.handover.result.textContent, "");
  await hv.handOver();
  assert.match(
    els.export.handover.result.textContent,
    /^Handed over round-001/,
  );
});
