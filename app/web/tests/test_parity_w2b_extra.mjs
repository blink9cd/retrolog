// Branch-coverage tests for recovery, doctor, schema, and overrides modules.
import assert from "node:assert/strict";
import test from "node:test";

import { mountProjectRecovery, runDoctorAction } from "../js/app_recovery.js";
import { buildRulesFields } from "../js/config_forms.js";
import { readRulesForm } from "../js/config_mappers.js";
import {
  applyExportExtras,
  buildExportEntriesEditor,
  buildOverridesFields,
  buildRuleEntriesEditor,
  fillExportEntries,
  fillOverridesForm,
  fillRuleEntries,
  readOverridesForm,
  readRuleEntries,
} from "../js/config_overrides.js";
import { detectUnknownKeys, removeUnknownKey } from "../js/config_schema.js";
import { buildDoctorRow } from "../js/doctor_panel.js";
import {
  byId,
  defaultAnswers,
  envelope,
  loadPage,
  opened,
  settle,
} from "./dom_helpers.mjs";

test("app_recovery: mountProjectRecovery covers clear ticks, cancel, refusal, null, and reveal", async () => {
  const doc = loadPage().document;
  const noop = mountProjectRecovery(doc, null, {
    ask: async () => null,
    openProject: async () => undefined,
    say: () => undefined,
    refuse: () => undefined,
  });
  noop.clear();
  noop.offerForOpenFailure("/p", "project.json too large");

  const box = doc.createElement("div");
  box.hidden = true;
  const events = [];
  let confirmAnswer = { confirmed: false };
  let recoverReply = envelope({}, 0, "cleared\n");
  const recovery = mountProjectRecovery(doc, box, {
    ask: async (action, req) => {
      events.push({ action, req });
      if (action === "confirm") return confirmAnswer;
      if (action === "recover-project") return recoverReply;
      return {};
    },
    openProject: async (folder) => events.push({ opened: folder }),
    say: (text) => events.push({ say: text }),
    refuse: (action, report) => events.push({ refuse: [action, report] }),
  });

  recovery.offerForOpenFailure("/p", "unrelated error");
  assert.equal(box.hidden, true);
  assert.equal(box.children.length, 0);

  recovery.offerForOpenFailure(
    "/p",
    "/p is not a retrolog project: it holds no project.json and none of the tools' files",
  );
  assert.equal(box.hidden, true);
  assert.equal(box.children.length, 0);

  recovery.offerForOpenFailure("/p", "missing project.json");
  assert.equal(box.hidden, false);
  assert.equal(box.querySelector("#recovery-clear-ticks"), null);
  box.querySelector("#recovery-reveal-project").click();
  await settle();
  assert.deepEqual(events.at(-1), {
    action: "reveal",
    req: { path: "/p/project.json" },
  });

  recovery.offerForOpenFailure("/p", "project.json leaves no room");
  box.querySelector("#recovery-clear-ticks").click();
  await settle();
  assert.equal(
    events.some((e) => e.action === "recover-project"),
    false,
  );

  confirmAnswer = { confirmed: true };
  recoverReply = null;
  box.querySelector("#recovery-clear-ticks").click();
  await settle();
  assert.equal(
    events.some((e) => e.refuse),
    false,
  );

  recoverReply = envelope({}, 2, "cannot write\n");
  box.querySelector("#recovery-clear-ticks").click();
  await settle();
  assert.deepEqual(events.at(-1), {
    refuse: ["recover-project", "cannot write\n"],
  });

  recoverReply = envelope({}, 0, "cleared\n");
  box.querySelector("#recovery-clear-ticks").click();
  await settle();
  assert.equal(box.hidden, true);
  assert.deepEqual(events.at(-1), { opened: "/p" });
});

test("app_recovery: runDoctorAction covers all allowlisted actions and edge paths", async () => {
  const events = [];
  let folder = "/p";
  let confirmAnswer = { confirmed: false };
  let recoverReply = envelope({}, 0, "moved aside\n");
  const deps = {
    folder: () => folder,
    ask: async (action, req) => {
      events.push({ action, req });
      if (action === "confirm") return confirmAnswer;
      if (action === "recover-project") return recoverReply;
      return {};
    },
    openSettings: (target) => events.push({ settings: target }),
    configureToken: async () => events.push({ token: true }),
    showExport: (service) => events.push({ export: service }),
    rerunDoctor: async () => events.push({ rerun: true }),
    refuse: (action, report) => events.push({ refuse: [action, report] }),
    say: (text) => events.push({ say: text }),
  };

  await runDoctorAction({ id: "open-settings", label: "S" }, deps);
  await runDoctorAction(
    { id: "open-settings", label: "S", target: "token" },
    deps,
  );
  await runDoctorAction({ id: "open-secret-sheet", label: "T" }, deps);
  await runDoctorAction(
    { id: "open-file", label: "O", path: "rules.toml" },
    deps,
  );
  await runDoctorAction(
    { id: "reveal", label: "R", path: "project.json" },
    deps,
  );
  await runDoctorAction(
    { id: "open-export", label: "E", service: "goodreads" },
    deps,
  );
  await runDoctorAction({ id: "clear-stale-ticks", label: "C" }, deps);
  confirmAnswer = { confirmed: true };
  recoverReply = null;
  await runDoctorAction({ id: "move-handovers-aside", label: "M" }, deps);
  recoverReply = envelope({}, 2, "failed\n");
  await runDoctorAction({ id: "clear-stale-ticks", label: "C" }, deps);
  recoverReply = envelope({}, 0, "ok\n");
  await runDoctorAction({ id: "move-handovers-aside", label: "M" }, deps);

  folder = null;
  await runDoctorAction(
    { id: "open-file", label: "O", path: "rules.toml" },
    deps,
  );
  await runDoctorAction({ id: "clear-stale-ticks", label: "C" }, deps);

  assert.deepEqual(events[0], { settings: null });
  assert.deepEqual(events[1], { settings: "token" });
  assert.ok(events.some((e) => e.token === true));
  assert.ok(events.some((e) => e.export === "goodreads"));
  assert.ok(events.some((e) => e.refuse?.[0] === "recover-project"));
  assert.ok(events.some((e) => e.say === "ok"));
});

test("app.js wires Doctor row actions through mountDoctorPanel", async () => {
  const { win, posted } = await opened(
    defaultAnswers({
      doctor: () =>
        envelope({
          ok: false,
          checks: [
            {
              id: "lists",
              label: "Lists",
              status: "fail",
              detail: "missing",
              action: {
                id: "open-settings",
                label: "Open Settings",
                target: "lists",
              },
            },
            {
              id: "token",
              label: "Token",
              status: "warn",
              detail: "bad mode",
              action: { id: "open-secret-sheet", label: "Fix" },
            },
            {
              id: "exp",
              label: "Export",
              status: "warn",
              detail: "account",
              action: {
                id: "open-export",
                label: "Export",
                service: "letterboxd",
              },
            },
          ],
        }),
    }),
  );
  win.pageApp.receive({ event: "menu", item: "doctor" });
  await settle();
  const btns = [...byId(win, "doctor-list").querySelectorAll(".doctor-action")];
  assert.equal(btns.length, 3);
  btns[0].click();
  btns[1].click();
  btns[2].click();
  await settle();
  assert.ok(posted.some((m) => m.action === "open-settings"));
  assert.ok(posted.some((m) => m.action === "open-secret-sheet"));
});

test("config_schema and config_overrides cover every branch and removal", () => {
  assert.deepEqual(detectUnknownKeys("rules", null), []);
  assert.deepEqual(detectUnknownKeys("rules", { ratings: [] }), []);
  assert.deepEqual(removeUnknownKey({ ratings: [] }, ["ratings", "bad"]), {
    ratings: [],
  });
  assert.deepEqual(removeUnknownKey({ terms: [] }, ["terms", 5, "x"]), {
    terms: [],
  });
  assert.deepEqual(removeUnknownKey({ schema: 1, extra: 2 }, ["extra"]), {
    schema: 1,
  });
  assert.deepEqual(
    detectUnknownKeys("rules", {
      schema: 1,
      terms: [
        {
          file: "a",
          lines: [1, 2],
          date: "2020-01-01",
          expect: "x",
          bogus_t: 1,
        },
      ],
      overrides: [
        { file: "a", line: 1, expect: "x", action: "skip", bogus_o: 2 },
      ],
    }),
    [
      { label: "overrides[0].bogus_o", path: ["overrides", 0, "bogus_o"] },
      { label: "terms[0].bogus_t", path: ["terms", 0, "bogus_t"] },
    ],
  );
  assert.deepEqual(
    detectUnknownKeys("overrides", {
      schema: 1,
      overrides: [{ medium: "film", title: "X", tmdb_id: "1", extra_ov: true }],
    }),
    [{ label: "overrides[0].extra_ov", path: ["overrides", 0, "extra_ov"] }],
  );
  assert.deepEqual(
    detectUnknownKeys("export", {
      schema: 1,
      letterboxd: {
        cutoff: { file: "a", line: 1, title: "t", extra_c: 1 },
        omit: [{ title: "x", extra_om: 2 }],
      },
      goodreads: {
        cutoff: { file: "b", line: 2, title: "u", gr_c: 3 },
        omit: [{ title: "y", year: 2020, gr_om: 4 }],
      },
    }),
    [
      { label: "goodreads.cutoff.gr_c", path: ["goodreads", "cutoff", "gr_c"] },
      {
        label: "goodreads.omit[0].gr_om",
        path: ["goodreads", "omit", 0, "gr_om"],
      },
      {
        label: "letterboxd.cutoff.extra_c",
        path: ["letterboxd", "cutoff", "extra_c"],
      },
      {
        label: "letterboxd.omit[0].extra_om",
        path: ["letterboxd", "omit", 0, "extra_om"],
      },
    ],
  );
  assert.deepEqual(
    removeUnknownKey({ terms: [{ file: "a", bogus_t: 1 }] }, [
      "terms",
      0,
      "bogus_t",
    ]),
    { terms: [{ file: "a" }] },
  );
  assert.deepEqual(
    removeUnknownKey({ letterboxd: { cutoff: { file: "a", extra_c: 1 } } }, [
      "letterboxd",
      "cutoff",
      "extra_c",
    ]),
    { letterboxd: { cutoff: { file: "a" } } },
  );
  assert.deepEqual(
    removeUnknownKey({ goodreads: { omit: [{ title: "y", gr_om: 4 }] } }, [
      "goodreads",
      "omit",
      0,
      "gr_om",
    ]),
    { goodreads: { omit: [{ title: "y" }] } },
  );

  const doc = loadPage().document;
  const ovHost = doc.createElement("div");
  const ovUi = buildOverridesFields(doc, ovHost);
  fillOverridesForm(ovUi, null);
  assert.equal(ovUi.section.rows.length, 0);
  fillOverridesForm(ovUi, {
    overrides: [
      { medium: "film", title: "U", unresolvable: true },
      { medium: "film", title: "S", skip: true },
      { medium: "book", title: "B", isbn13: "978", ol_work: "/works/OL1W" },
      { medium: "book", title: "I", isbn13: "978" },
      { medium: "book", title: "O", ol_work: "/works/OL2W" },
      { medium: "book", title: "DefaultBook" },
      { medium: "film", title: "DefaultFilm" },
    ],
  });
  const parsed = readOverridesForm(ovUi);
  assert.equal(parsed.overrides.length, 7);
  assert.equal(parsed.overrides[0].unresolvable, true);
  assert.equal(parsed.overrides[1].skip, true);
  assert.equal(parsed.overrides[2].ol_work, "/works/OL1W");
  ovHost.querySelectorAll("button")[1].click();
  assert.equal(ovUi.section.rows.length, 6);

  const rHost = doc.createElement("div");
  const rUi = buildRuleEntriesEditor(doc, rHost);
  fillRuleEntries(rUi, {});
  assert.equal(rUi.terms.rows.length, 0);
  fillRuleEntries(rUi, {
    terms: [{ file: "a.txt", lines: [1, 2], date: "2020-01-01", expect: "x" }],
    overrides: [
      { file: "a.txt", line: 3, expect: "y", action: "skip" },
      { file: "a.txt", line: 4, expect: "z", action: "rating", value: "4" },
    ],
  });
  const readR = readRuleEntries(rUi);
  assert.equal(readR.terms.length, 1);
  assert.equal(readR.overrides[0].value, undefined);
  assert.equal(readR.overrides[1].value, "4");
  rUi.terms.add({
    file: "b.txt",
    lines: [5, 6],
    date: "2021-01-01",
    expect: "",
  });
  rUi.overrides.add({ file: "b.txt", line: 7, expect: "", action: "skip" });
  assert.equal(rUi.terms.rows.length, 2);

  const eHost = doc.createElement("div");
  const eUi = buildExportEntriesEditor(doc, eHost);
  fillExportEntries(eUi, {
    letterboxd: {
      cutoff: { file: "a.txt", line: 1, title: "T" },
      omit: [{ title: "O", year: 2000 }, { title: "N" }],
    },
    goodreads: {},
  });
  const lb = {};
  applyExportExtras(eUi.letterboxd, lb, "Letterboxd");
  assert.equal(lb.cutoff.line, 1);
  assert.equal(lb.omit.length, 2);
  const gr = {
    cutoff: { file: "x", line: 1, title: "y" },
    omit: [{ title: "z" }],
  };
  applyExportExtras(eUi.goodreads, gr, "Goodreads");
  assert.equal(gr.cutoff, undefined);
  assert.equal(gr.omit, undefined);

  const rulesEls = buildRulesFields(doc, doc.createElement("div"));
  rulesEls.rulesSplit.value = "/";
  rulesEls.rulesTolerance.value = "10";
  rulesEls.rulesCentury.value = "2000";
  const mapped = readRulesForm(rulesEls, {}, rUi);
  assert.equal(mapped.terms.length, 2);
  assert.equal(mapped.overrides.length, 3);
  rUi.terms.clear();
  rUi.overrides.clear();
  const emptyMapped = readRulesForm(
    rulesEls,
    { terms: [], overrides: [] },
    rUi,
  );
  assert.equal(emptyMapped.terms, undefined);
  assert.equal(emptyMapped.overrides, undefined);
});

test("doctor_panel ignores disallowed or unconfigured action rows", () => {
  const doc = loadPage().document;
  const rowNoCb = buildDoctorRow(doc, {
    id: "x",
    label: "X",
    status: "warn",
    detail: "d",
    action: { id: "open-settings", label: "Open" },
  });
  assert.equal(rowNoCb.querySelector("button"), null);
  const rowBadId = buildDoctorRow(
    doc,
    {
      id: "x",
      label: "X",
      status: "warn",
      detail: "d",
      action: { id: "shell-exec", label: "Bad" },
    },
    () => undefined,
  );
  assert.equal(rowBadId.querySelector("button"), null);
  const rowOk = buildDoctorRow(
    doc,
    {
      id: "x",
      label: "X",
      status: "ok",
      detail: "d",
      action: { id: "open-settings", label: "Open" },
    },
    () => undefined,
  );
  assert.equal(rowOk.querySelector("button").textContent, "Open");
});
