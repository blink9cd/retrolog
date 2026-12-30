// Tests for GUI/CLI parity JS modules and helpers.
import assert from "node:assert/strict";
import test from "node:test";

import {
  buildExportToolControls,
  mountExportTools,
} from "../js/export_tools.js";
import {
  detectUnknownKeys,
  removeUnknownKey,
  buildOverridesFields,
  fillOverridesForm,
  readOverridesForm,
} from "../js/config_overrides.js";
import {
  buildPipelineFields,
  fillPipelineForm,
  readPipelineForm,
} from "../js/settings_pipeline.js";
import { canHandOver } from "../js/gates.js";
import { APP_ACTIONS } from "../js/kind_actions.js";
import { envelope, loadPage, settle } from "./dom_helpers.mjs";

test("canHandOver returns false when summary.files is empty", () => {
  const base = {
    ready: true,
    gates: [{ id: "G1", state: "pass" }],
  };
  assert.equal(
    canHandOver({
      ...base,
      summary: { service: "letterboxd", files: [], rows: 0 },
    }),
    false,
  );
  assert.equal(
    canHandOver({
      ...base,
      summary: {
        service: "letterboxd",
        files: [{ name: "letterboxd-001.csv", rows: 1 }],
        rows: 1,
      },
    }),
    true,
  );
});

test("APP_ACTIONS.parse overrides rule-file-missing without --path", () => {
  assert.ok(Object.hasOwn(APP_ACTIONS.parse, "rule-file-missing"));
  assert.ok(!APP_ACTIONS.parse["rule-file-missing"].includes("--path"));
  assert.match(APP_ACTIONS.parse["rule-file-missing"], /lists folder/);
});

test("overrides form round-trips entries and unknown-key detection removes keys", () => {
  const doc = loadPage().document;
  const host = doc.createElement("div");
  const ui = buildOverridesFields(doc, host);
  fillOverridesForm(ui, {
    schema: 1,
    overrides: [
      { medium: "film", title: "Alpha", tmdb_id: "123" },
      {
        medium: "book",
        title: "Beta",
        file: "2020/b.txt",
        line: 3,
        isbn13: "9780306406157",
        ol_work: "/works/OL1W",
      },
    ],
  });
  const saved = readOverridesForm(ui);
  assert.equal(saved.schema, 1);
  assert.equal(saved.overrides.length, 2);
  assert.equal(saved.overrides[0].tmdb_id, "123");
  assert.equal(saved.overrides[1].isbn13, "9780306406157");
  assert.equal(saved.overrides[1].ol_work, "/works/OL1W");

  const unknown = detectUnknownKeys("rules", {
    schema: 1,
    bogus: true,
    ratings: { letters: {}, split_separator: "/", bad_key: 1 },
  });
  assert.deepEqual(unknown, [
    { label: "bogus", path: ["bogus"] },
    { label: "ratings.bad_key", path: ["ratings", "bad_key"] },
  ]);
  const cleaned = removeUnknownKey(
    {
      schema: 1,
      bogus: true,
      ratings: { letters: {}, split_separator: "/", bad_key: 1 },
    },
    ["ratings", "bad_key"],
  );
  assert.deepEqual(cleaned, {
    schema: 1,
    bogus: true,
    ratings: { letters: {}, split_separator: "/" },
  });
});

test("pipeline form fills and reads all 8 project.json keys plus flags", () => {
  const doc = loadPage().document;
  const host = doc.createElement("div");
  const ui = buildPipelineFields(doc, host);
  const project = {
    schema: 1,
    survey: {
      group_depth: 2,
      samples: 8,
      no_convert: true,
      max_file_mb: 25,
      timeout: 60,
    },
    resolve: {
      directors: "all",
      vote_ratio: 5.5,
      vote_floor: 3,
      research: false,
      contact: "user@example.invalid",
      timeout: 30,
    },
    export: {
      letterboxd: {
        account: "lb.zip",
        rows_per_file: 500,
        max_bytes: 500000,
        timeout: 20,
      },
      goodreads: {
        account: "gr.csv",
        rows_per_file: 1000,
        max_bytes: 2000000,
        timeout: 25,
      },
    },
  };
  fillPipelineForm(ui, project);
  const next = readPipelineForm(ui, project);
  assert.deepEqual(next.survey, project.survey);
  assert.deepEqual(next.resolve, project.resolve);
  assert.deepEqual(next.export.letterboxd, project.export.letterboxd);
  assert.deepEqual(next.export.goodreads, project.export.goodreads);
});

test("export_tools mounts review inspector, confirmed probe, and restore", async () => {
  const doc = loadPage().document;
  const container = doc.createElement("div");
  const posted = [];
  const ui = buildExportToolControls(doc, container);
  const tools = mountExportTools(doc, ui, {
    ask: async (action, request) => {
      posted.push({ action, request });
      if (action === "confirm") {
        return { confirmed: true };
      }
      if (action === "choose-file") {
        return { path: "/d/chosen.zip" };
      }
      if (action === "read-export-review") {
        return envelope({
          service: "goodreads",
          round: "round-001",
          kind_counts: { "remove-first": 1 },
          entries: [
            {
              kind: "remove-first",
              title: "Old Book",
              rows: ["b.txt:1"],
              detail: "remove first",
              error: false,
            },
          ],
          total: 1,
          page: 1,
          page_size: 50,
          total_pages: 1,
          truncated: false,
        });
      }
      if (action === "run-probe") {
        return envelope({
          exit: 0,
          outcome: "clean",
          report_md: "# Probe\nok",
          report_path: "export/letterboxd/probe-round-001.md",
        });
      }
      if (action === "run-restore") {
        return envelope({
          exit: 0,
          outcome: "clean",
          restore_md: "# Restore\nfilm",
          rows: 1,
          out_dir: "export/letterboxd/restore",
        });
      }
      return envelope({});
    },
    folder: () => "/p",
    service: () => "letterboxd",
    round: () => "round-001",
    setRunning: () => undefined,
  });

  await tools.inspectReview("remove-first");
  assert.equal(ui.reviewList.children.length, 1);
  assert.match(ui.reviewList.textContent, /Old Book/);

  ui.probeRun.click();
  await settle();
  assert.ok(posted.some((m) => m.action === "confirm"));
  assert.ok(
    posted.some(
      (m) => m.action === "run-probe" && m.request.confirmed === true,
    ),
  );
  assert.match(ui.probeReport.textContent, /# Probe/);

  ui.restoreBackupChoose.click();
  await settle();
  ui.restoreRun.click();
  await settle();
  assert.ok(posted.some((m) => m.action === "run-restore"));
  assert.match(ui.restoreReport.textContent, /# Restore/);
});

test("export_tools drops stale overlapping inspectReview replies and distinguishes probe exit codes", async () => {
  const doc = loadPage().document;
  const container = doc.createElement("div");
  const ui = buildExportToolControls(doc, container);
  let resolveFirst;
  let callCount = 0;
  let probeExit = 1;
  let probeReport = "";
  const tools = mountExportTools(doc, ui, {
    ask: async (action) => {
      if (action === "read-export-review") {
        callCount += 1;
        if (callCount === 1) {
          return new Promise((resolve) => {
            resolveFirst = resolve;
          });
        }
        return envelope({
          service: "letterboxd",
          round: "round-001",
          entries: [
            {
              kind: "held",
              title: "Newer Entry",
              rows: ["a.txt:1"],
              detail: "second",
              error: false,
            },
          ],
          total: 1,
          page: 2,
          page_size: 50,
          total_pages: 2,
          truncated: false,
        });
      }
      if (action === "run-probe") {
        return {
          schema: 1,
          action: "run-probe",
          exit: probeExit,
          report: probeReport,
          warnings: [],
          result: { report_md: "", report_path: null },
        };
      }
      return envelope({});
    },
    folder: () => "/p",
    service: () => "letterboxd",
    round: () => "round-001",
    setRunning: () => undefined,
  });

  const first = tools.inspectReview("", 1);
  const second = tools.inspectReview("", 2);
  await second;
  assert.match(ui.reviewList.textContent, /Newer Entry/);
  assert.match(ui.reviewInfo.textContent, /Page 2 of 2/);

  resolveFirst(
    envelope({
      service: "letterboxd",
      round: "round-001",
      entries: [
        {
          kind: "held",
          title: "Stale Entry",
          rows: ["a.txt:1"],
          detail: "first",
          error: false,
        },
      ],
      total: 1,
      page: 1,
      page_size: 50,
      total_pages: 2,
      truncated: false,
    }),
  );
  await first;
  assert.match(ui.reviewList.textContent, /Newer Entry/);
  assert.match(ui.reviewInfo.textContent, /Page 2 of 2/);

  // Cache-only probe with exit 1 vs unexpected exit 3.
  ui.probeCacheOnly.checked = true;
  probeExit = 1;
  probeReport = "missing films\n";
  ui.probeRun.click();
  await settle();
  assert.equal(
    ui.probeStatus.textContent,
    "Probe finished with missing or unknown films.",
  );

  probeExit = 3;
  probeReport = "unexpected probe failure\n";
  ui.probeRun.click();
  await settle();
  assert.equal(ui.probeStatus.textContent, "unexpected probe failure");
});
