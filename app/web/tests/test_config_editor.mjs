// Guided form UI for rules.toml and export.toml in Settings.
import assert from "node:assert/strict";
import test from "node:test";

import {
  linesToList,
  linesToListMap,
  linesToMap,
  linesToNumberMap,
  listMapToLines,
  listToLines,
  mapToLines,
  mountConfigEditor,
} from "../js/config_editor.js";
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
    letters: { a: "1", b: "2" },
    split_separator: "/",
    colors: { "33A02C": "1" },
    color_tolerance: 40,
    legend_order: ["1", "2"],
  },
  shapes: { "Wingdings/F06C": ["1", "2"] },
  lines: {
    headings: ["^list"],
    sections: ["work"],
    progress: "^(?P<title>.+)$",
  },
  dates: {
    two_year_folder: "^(\\d{2})-(\\d{2})$",
    one_year_folder: "^(\\d{2})$",
    century: 2000,
    earlier_words: ["fall"],
    later_words: ["spring"],
    explicit_year: ["\\((\\d{2})\\)"],
    seasons: { winter: 1 },
  },
  terms: [
    {
      file: "21-22/movies.txt",
      lines: [1, 4],
      date: "2022-01-31",
      expect: "x",
    },
  ],
};

const SAMPLE_EXPORT = {
  schema: 1,
  letterboxd: {
    watched_date: true,
    tags: ["retrolog"],
    review_note: "Note {year}",
    review_note_rating: "Rating {rating}",
    review_note_rows: "commented",
    ratings: { a: 1.5, b: 3 },
    rating_tags: { a: "retrolog-low" },
    rating_names: { a: "low" },
  },
  goodreads: {
    shelves: ["retrolog"],
    undated_date_added: "1900-01-01",
    private_note: "Read {year}",
    private_note_rating: "Rated {rating}",
    private_note_earlier: "Earlier {years}",
    ratings: { a: 1 },
    rating_names: { a: "poor" },
    shelf_tags: { custom: "custom-read" },
  },
};

test("config_editor pure helpers parse and format lists and maps", () => {
  assert.deepEqual(linesToList(" a \n\n b "), ["a", "b"]);
  assert.equal(listToLines(["a", "b"]), "a\nb");
  assert.equal(listToLines(null), "");
  assert.deepEqual(
    { ...linesToMap("a = 1\nb = 2") },
    {
      a: "1",
      b: "2",
    },
  );
  assert.throws(() => linesToMap("badline"), RangeError);
  assert.throws(() => linesToMap(" = empty"), RangeError);
  assert.equal(mapToLines({ a: "1" }), "a = 1");
  assert.equal(mapToLines(null), "");
  assert.equal(mapToLines([]), "");
  assert.deepEqual(
    { ...linesToNumberMap("a = 2.5\nb = 3\nc = -1\nd = .5") },
    {
      a: 2.5,
      b: 3,
      c: -1,
      d: 0.5,
    },
  );
  for (const bad of [
    "a = 2.5\nb = nope",
    "b = ",
    "b = NaN",
    "b = Infinity",
    "b = -Infinity",
    "b = 1.2.3",
    "b = 0x10",
    `b = ${"9".repeat(400)}`,
    "missing_equals",
    "= 5",
    "   = 5",
  ]) {
    assert.throws(() => linesToNumberMap(bad), RangeError);
  }
  assert.deepEqual({ ...linesToListMap("k = 1, 2, ") }, { k: ["1", "2"] });
  assert.equal(listMapToLines({ k: ["1", "2"], bad: "x" }), "k = 1, 2\nbad = ");
  assert.equal(listMapToLines(null), "");
});

test("Settings guided editor loads, edits, and saves rules.toml and export.toml", async () => {
  const savedConfigs = [];
  const answers = defaultAnswers({
    "read-config": (req) =>
      envelope({
        exists: true,
        valid: true,
        error: null,
        config: req.name === "rules" ? SAMPLE_RULES : SAMPLE_EXPORT,
      }),
    "save-config": (req) => {
      savedConfigs.push(req);
      return envelope({
        ok: true,
        inputs: { ...INPUTS, [`${req.name}.toml`]: "new-sha" },
      });
    },
  });
  const { win } = startedSettings(answers);
  await settle();
  win.pageApp.receive({
    event: "window-sync",
    state: { folder: FOLDER, project: PROJECT, inputs: INPUTS },
  });

  // Edit rules.toml
  byId(win, "config-rules-edit").click();
  await settle();
  assert.equal(byId(win, "config-editor").hidden, false);
  assert.equal(byId(win, "config-rules-form").hidden, false);
  assert.equal(byId(win, "cfg-rules-book").value, "*book*");
  byId(win, "cfg-rules-film").value = "*film*\n*cinema*";
  byId(win, "config-editor-save").click();
  await settle();
  assert.equal(byId(win, "config-editor").hidden, true);
  assert.equal(savedConfigs.length, 1);
  assert.deepEqual(savedConfigs[0].config.media.film, ["*film*", "*cinema*"]);
  assert.equal(savedConfigs[0].config.terms.length, 1);
  assert.equal(byId(win, "notice-headline").textContent, "Saved rules.toml.");

  // Single-medium rules.toml omits empty media keys so parse_rules accepts it.
  byId(win, "config-rules-edit").click();
  await settle();
  byId(win, "cfg-rules-book").value = "";
  byId(win, "cfg-rules-film").value = "*film*";
  byId(win, "config-editor-save").click();
  await settle();
  assert.deepEqual(savedConfigs.at(-1).config.media, { film: ["*film*"] });

  byId(win, "config-rules-edit").click();
  await settle();
  byId(win, "cfg-rules-book").value = "*book*";
  byId(win, "cfg-rules-film").value = "";
  byId(win, "config-editor-save").click();
  await settle();
  assert.deepEqual(savedConfigs.at(-1).config.media, { book: ["*book*"] });

  // Edit export.toml (both services enabled, then clearing optional fields)
  byId(win, "config-export-edit").click();
  await settle();
  assert.equal(byId(win, "config-export-form").hidden, false);
  assert.equal(byId(win, "cfg-exp-lb-enabled").checked, true);
  byId(win, "cfg-exp-lb-note-rating").value = "";
  byId(win, "cfg-exp-lb-rating-tags").value = "";
  byId(win, "cfg-exp-lb-rating-names").value = "";
  byId(win, "cfg-exp-gr-undated").value = "";
  byId(win, "cfg-exp-gr-note").value = "";
  byId(win, "cfg-exp-gr-note-rating").value = "";
  byId(win, "cfg-exp-gr-note-earlier").value = "";
  byId(win, "cfg-exp-gr-rating-names").value = "";
  byId(win, "cfg-exp-gr-shelf-tags").value = "";
  byId(win, "config-editor-save").click();
  await settle();
  assert.equal(savedConfigs.length, 4);
  assert.equal(savedConfigs[3].config.letterboxd.review_note_rating, undefined);
  assert.equal(savedConfigs[3].config.goodreads.undated_date_added, undefined);

  // Edit export.toml with all optional fields kept and services toggled off
  byId(win, "config-export-edit").click();
  await settle();
  byId(win, "config-editor-save").click();
  await settle();
  assert.equal(savedConfigs.length, 5);
  assert.equal(
    savedConfigs[4].config.letterboxd.review_note_rating,
    "Rating {rating}",
  );
  assert.equal(
    savedConfigs[4].config.goodreads.undated_date_added,
    "1900-01-01",
  );

  byId(win, "config-export-edit").click();
  await settle();
  byId(win, "cfg-exp-lb-enabled").checked = false;
  byId(win, "cfg-exp-gr-enabled").checked = false;
  byId(win, "config-editor-save").click();
  await settle();
  assert.deepEqual(savedConfigs[5].config, { schema: 1 });
});

test("config_editor handles refusals, bridge failures, cancel, and null guards", async () => {
  const doc = loadPage().document;
  let folder = null;
  let nextReply = null;
  const editor = mountConfigEditor(doc, doc.getElementById("config-editor"), {
    ask: async () => nextReply,
    folder: () => folder,
    onSaved: () => undefined,
  });
  // Null folder guards open and save.
  await editor.open("rules");
  await editor.save();

  folder = FOLDER;
  // Bridge failure on open.
  nextReply = null;
  await editor.open("rules");
  assert.equal(doc.getElementById("config-editor").hidden, true);

  // Refused read-config shows error.
  nextReply = envelope({}, 2, "read failed\n");
  await editor.open("rules");
  assert.equal(doc.getElementById("config-editor").hidden, false);
  assert.equal(
    doc.getElementById("config-editor-error").textContent,
    "read failed",
  );

  // Loaded config with schema error (config is parsed) shows error and keeps form editable.
  nextReply = envelope({
    exists: true,
    valid: false,
    error: "bad schema",
    config: SAMPLE_RULES,
    has_comments: false,
  });
  await editor.open("rules");
  assert.equal(
    doc.getElementById("config-editor-error").textContent,
    "bad schema",
  );
  assert.equal(doc.getElementById("config-editor-save").disabled, false);

  // Open export with null config to exercise empty-config defaults.
  nextReply = envelope({
    exists: false,
    valid: false,
    error: null,
    config: null,
  });
  await editor.open("export");
  assert.equal(doc.getElementById("cfg-exp-lb-enabled").checked, false);
  // Save with empty export config (baseConfig === null, both enabled) exercises base ?? {}.
  doc.getElementById("cfg-exp-lb-enabled").checked = true;
  doc.getElementById("cfg-exp-gr-enabled").checked = true;
  nextReply = envelope(
    { ok: false, error: "tags must start with retrolog" },
    2,
    "fallback\n",
  );
  await editor.save();
  assert.equal(
    doc.getElementById("config-editor-error").textContent,
    "tags must start with retrolog",
  );

  // Save with report fallback, empty report fallback, and null reply.
  nextReply = envelope({}, 2, "report fallback\n");
  await editor.save();
  assert.equal(
    doc.getElementById("config-editor-error").textContent,
    "report fallback",
  );

  nextReply = envelope({}, 2, null);
  await editor.save();

  nextReply = null;
  await editor.save();

  // Open rules with null config and save once to exercise base ?? {} on rules.
  nextReply = envelope({
    exists: false,
    valid: false,
    error: null,
    config: null,
  });
  await editor.open("rules");
  nextReply = envelope({}, 2, null);
  await editor.save();

  // Refused read-config with null report.
  nextReply = envelope({}, 2, null);
  await editor.open("rules");

  // Cancel closes the editor.
  doc.getElementById("config-editor-cancel").click();
  assert.equal(doc.getElementById("config-editor").hidden, true);
  // Save while closed is a no-op.
  await editor.save();

  // Overtaken read-config does nothing.
  const held = deferred();
  const ed2 = mountConfigEditor(doc, doc.getElementById("config-editor"), {
    ask: () => held.promise,
    folder: () => folder,
    onSaved: () => undefined,
  });
  const pending = ed2.open("export");
  ed2.close();
  held.resolve(
    envelope({ exists: true, valid: true, error: null, config: null }),
  );
  await pending;
  assert.equal(doc.getElementById("config-editor").hidden, true);
});
