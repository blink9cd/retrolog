// Config editor safety: invalid TOML syntax, comment/cutoff/omit warnings,
// and strict numeric validation.
import assert from "node:assert/strict";
import test from "node:test";

import { mountConfigEditor } from "../js/config_editor.js";
import {
  FOLDER,
  INPUTS,
  PROJECT,
  byId,
  defaultAnswers,
  deferred,
  envelope,
  loadPage,
  settle,
  startedSettings,
} from "./dom_helpers.mjs";

const SAMPLE_RULES = {
  schema: 1,
  media: { book: ["*book*"], film: ["*film*"] },
  ratings: {
    letters: { a: "1" },
    split_separator: "/",
    colors: { "33A02C": "1" },
    color_tolerance: 40,
    legend_order: ["1"],
  },
  shapes: { "Wingdings/F06C": ["1"] },
  lines: { headings: ["^list"], sections: ["work"], progress: "^(?P<t>.+)$" },
  dates: {
    two_year_folder: "^(\\d{2})-(\\d{2})$",
    one_year_folder: "^(\\d{2})$",
    century: 2000,
    earlier_words: ["fall"],
    later_words: ["spring"],
    explicit_year: ["\\((\\d{2})\\)"],
    seasons: { winter: 1 },
  },
};

const SAMPLE_EXPORT = {
  schema: 1,
  letterboxd: {
    watched_date: true,
    tags: ["retrolog"],
    review_note: "Note {year}",
    review_note_rows: "commented",
    ratings: { a: 1.5 },
    cutoff: { file: "2019/films.txt", line: 12, title: "Example Film" },
    omit: [{ title: "Omitted Film", year: 1960 }],
  },
  goodreads: {
    shelves: ["retrolog"],
    ratings: { a: 1 },
    cutoff: { file: "2019/books.txt", line: 4, title: "Example Book" },
    omit: [{ title: "Omitted Book", year: 1955 }],
  },
};

test("syntactically invalid TOML disables Save, hides form, and offers Open in Editor", async () => {
  const posted = [];
  const answers = defaultAnswers({
    "read-config": () =>
      envelope({
        exists: true,
        valid: false,
        error: "Invalid statement (at line 1, column 10)",
        config: null,
        has_comments: true,
      }),
    "save-config": (req) => {
      posted.push({ action: "save-config", req });
      return envelope({ ok: true, inputs: INPUTS });
    },
    "open-file": (req) => {
      posted.push({ action: "open-file", req });
      return {};
    },
  });
  const { win, app } = startedSettings(answers);
  await settle();
  win.pageApp.receive({
    event: "window-sync",
    state: { folder: FOLDER, project: PROJECT, inputs: INPUTS },
  });

  byId(win, "config-rules-edit").click();
  await settle();
  assert.equal(byId(win, "config-editor").hidden, false);
  assert.equal(byId(win, "config-rules-form").hidden, true);
  assert.equal(byId(win, "config-export-form").hidden, true);
  assert.equal(byId(win, "config-editor-save").disabled, true);
  assert.equal(byId(win, "config-editor-open").hidden, false);
  assert.match(
    byId(win, "config-editor-error").textContent,
    /Invalid statement/,
  );

  // Programmatic save while unparseable is a no-op.
  await app.settingsPane.editor.save();
  assert.equal(posted.filter((c) => c.action === "save-config").length, 0);

  // Open in Editor uses open-file on the broken file.
  byId(win, "config-editor-open").click();
  await settle();
  assert.deepEqual(posted.filter((c) => c.action === "open-file").at(-1)?.req, {
    path: `${FOLDER}/rules.toml`,
  });

  // Fallback message when syntax error text is null, and null-folder open guard.
  const doc = loadPage().document;
  let folder = FOLDER;
  const openCalls = [];
  const ed = mountConfigEditor(doc, doc.getElementById("config-editor"), {
    ask: async (action, req) => {
      if (action === "open-file") {
        openCalls.push(req);
        return {};
      }
      return envelope({
        exists: true,
        valid: false,
        error: null,
        config: null,
      });
    },
    folder: () => folder,
    onSaved: () => undefined,
  });
  await ed.open("export");
  assert.match(
    doc.getElementById("config-editor-error").textContent,
    /syntax error/,
  );
  folder = null;
  doc.getElementById("config-editor-open").click();
  assert.equal(openCalls.length, 0);
});

test("guided editor warns and confirms before stripping comments or dropping cutoff/omit", async () => {
  const savedConfigs = [];
  const confirms = [];
  let confirmAnswer = false;
  let hasComments = true;
  const answers = defaultAnswers({
    "read-config": (req) =>
      envelope({
        exists: true,
        valid: true,
        error: null,
        config: req.name === "rules" ? SAMPLE_RULES : SAMPLE_EXPORT,
        has_comments: hasComments,
      }),
    confirm: (req) => {
      confirms.push(req);
      return { confirmed: confirmAnswer };
    },
    "save-config": (req) => {
      savedConfigs.push(req);
      return envelope({ ok: true, inputs: INPUTS });
    },
  });
  const { win } = startedSettings(answers);
  await settle();
  win.pageApp.receive({
    event: "window-sync",
    state: { folder: FOLDER, project: PROJECT, inputs: INPUTS },
  });

  // Opening rules.toml with comments shows inline warning + Open in Editor and confirms on Save.
  byId(win, "config-rules-edit").click();
  await settle();
  assert.equal(byId(win, "config-editor-warning").hidden, false);
  assert.match(byId(win, "config-editor-warning").textContent, /comments/);
  assert.equal(byId(win, "config-editor-open").hidden, false);

  byId(win, "config-editor-save").click();
  await settle();
  assert.equal(confirms.length, 1);
  assert.match(confirms[0].message, /comments/);
  assert.equal(savedConfigs.length, 0);

  confirmAnswer = true;
  byId(win, "config-editor-save").click();
  await settle();
  assert.equal(savedConfigs.length, 1);

  // Opening export.toml without comments warns live when unchecking a service with cutoff/omit.
  hasComments = false;
  confirmAnswer = false;
  byId(win, "config-export-edit").click();
  await settle();
  assert.equal(byId(win, "config-editor-warning").hidden, true);

  byId(win, "cfg-exp-lb-enabled").checked = false;
  byId(win, "cfg-exp-lb-enabled").dispatchEvent(new win.Event("change"));
  assert.equal(byId(win, "config-editor-warning").hidden, false);
  assert.match(
    byId(win, "config-editor-warning").textContent,
    /letterboxd\.cutoff, letterboxd\.omit/,
  );

  // Re-checking restores preservation and clears the warning.
  byId(win, "cfg-exp-lb-enabled").checked = true;
  byId(win, "cfg-exp-lb-enabled").dispatchEvent(new win.Event("change"));
  assert.equal(byId(win, "config-editor-warning").hidden, true);

  // Unchecking Goodreads warns and requires confirmation before saving.
  byId(win, "cfg-exp-gr-enabled").checked = false;
  byId(win, "cfg-exp-gr-enabled").dispatchEvent(new win.Event("change"));
  assert.match(
    byId(win, "config-editor-warning").textContent,
    /goodreads\.cutoff, goodreads\.omit/,
  );
  byId(win, "config-editor-save").click();
  await settle();
  assert.equal(savedConfigs.length, 1);
  assert.match(confirms.at(-1).message, /goodreads\.cutoff, goodreads\.omit/);

  confirmAnswer = true;
  byId(win, "config-editor-save").click();
  await settle();
  assert.equal(savedConfigs.length, 2);
  assert.equal(savedConfigs[1].config.goodreads, undefined);
  assert.deepEqual(
    savedConfigs[1].config.letterboxd.cutoff,
    SAMPLE_EXPORT.letterboxd.cutoff,
  );
});

test("strict numeric validation blocks saving invalid numbers in rules and export forms", async () => {
  const savedConfigs = [];
  const answers = defaultAnswers({
    "read-config": (req) =>
      envelope({
        exists: true,
        valid: true,
        error: null,
        config: req.name === "rules" ? SAMPLE_RULES : SAMPLE_EXPORT,
        has_comments: false,
      }),
    "save-config": (req) => {
      savedConfigs.push(req);
      return envelope({ ok: true, inputs: INPUTS });
    },
  });
  const { win } = startedSettings(answers);
  await settle();
  win.pageApp.receive({
    event: "window-sync",
    state: { folder: FOLDER, project: PROJECT, inputs: INPUTS },
  });

  // Invalid color tolerance in rules.toml
  byId(win, "config-rules-edit").click();
  await settle();
  byId(win, "cfg-rules-tolerance").value = "";
  byId(win, "config-editor-save").click();
  await settle();
  assert.equal(savedConfigs.length, 0);
  assert.match(byId(win, "config-editor-error").textContent, /Color tolerance/);

  // Invalid rating value in export.toml
  byId(win, "config-export-edit").click();
  await settle();
  byId(win, "cfg-exp-lb-ratings").value = "a = nope";
  byId(win, "config-editor-save").click();
  await settle();
  assert.equal(savedConfigs.length, 0);
  assert.match(byId(win, "config-editor-error").textContent, /"a"/);
});

test("overtaken save during confirm or save-config never writes stale data or re-enables Save", async () => {
  const doc = loadPage().document;
  let folder = FOLDER;
  let confirmHeld = null;
  let saveHeld = null;
  let holdSave = false;
  let readReply = null;
  const saved = [];
  const onSavedCalls = [];
  const ed = mountConfigEditor(doc, doc.getElementById("config-editor"), {
    ask: async (action, req) => {
      if (action === "read-config") {
        return readReply;
      }
      if (action === "confirm") {
        confirmHeld = deferred();
        return confirmHeld.promise;
      }
      if (action === "save-config") {
        saved.push(req);
        if (!holdSave) {
          return envelope({ ok: true, inputs: INPUTS });
        }
        saveHeld = deferred();
        return saveHeld.promise;
      }
      return {};
    },
    folder: () => folder,
    onSaved: (name, inputs) => onSavedCalls.push({ name, inputs }),
  });

  // Overtaken during confirm by reloading the SAME config (`rules`) as unparseable.
  readReply = envelope({
    exists: true,
    valid: true,
    error: null,
    config: SAMPLE_RULES,
    has_comments: true,
  });
  await ed.open("rules");
  const savingDuringConfirm = ed.save();
  await settle();
  readReply = envelope({
    exists: true,
    valid: false,
    error: "syntax broken",
    config: null,
    has_comments: true,
  });
  await ed.open("rules");
  assert.equal(doc.getElementById("config-editor-save").disabled, true);
  confirmHeld.resolve({ confirmed: true });
  await savingDuringConfirm;
  assert.equal(saved.length, 0);
  assert.equal(doc.getElementById("config-editor-save").disabled, true);

  // Overtaken during save-config by reloading as unparseable must NOT re-enable Save.
  holdSave = true;
  readReply = envelope({
    exists: true,
    valid: true,
    error: null,
    config: SAMPLE_RULES,
    has_comments: false,
  });
  await ed.open("rules");
  const savingInFlight = ed.save();
  await settle();
  assert.equal(doc.getElementById("config-editor-save").disabled, true);
  readReply = envelope({
    exists: true,
    valid: false,
    error: "syntax broken now",
    config: null,
    has_comments: false,
  });
  await ed.open("rules");
  assert.equal(doc.getElementById("config-editor-save").disabled, true);
  saveHeld.resolve(envelope({ ok: true, inputs: INPUTS }));
  await savingInFlight;
  assert.equal(doc.getElementById("config-editor-save").disabled, true);
  assert.equal(onSavedCalls.length, 0);
  assert.equal(doc.getElementById("config-editor").hidden, false);

  // Non-overtaken bridge failure (null reply) still re-enables Save for retry.
  readReply = envelope({
    exists: true,
    valid: true,
    error: null,
    config: SAMPLE_RULES,
    has_comments: false,
  });
  await ed.open("rules");
  const savingNull = ed.save();
  await settle();
  saveHeld.resolve(null);
  await savingNull;
  assert.equal(doc.getElementById("config-editor-save").disabled, false);

  // Folder changing mid-save also aborts without re-enabling Save.
  const savingFolder = ed.save();
  await settle();
  folder = "/projects/Other";
  saveHeld.resolve(envelope({ ok: true, inputs: INPUTS }));
  await savingFolder;
  assert.equal(doc.getElementById("config-editor-save").disabled, true);
  assert.equal(onSavedCalls.length, 0);
});
