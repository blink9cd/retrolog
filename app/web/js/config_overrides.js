// config_overrides.js: guided editors for overrides.toml, rules.toml
// [[terms]]/[[overrides]], export.toml cutoff/[[omit]], and unknown-key cleanup.
//
// Keeps config_editor.js concise and ensures every TOML table exposed by
// retrolog_parse, retrolog_resolve, and retrolog_export can be edited in-app
// without hand-editing raw TOML.

import { parseStrictNumber } from "./config_forms.js";
export { detectUnknownKeys, removeUnknownKey } from "./config_schema.js";

/**
 * Create a labeled input or select inside `row`.
 * @param {Document} doc
 * @param {HTMLElement} row
 * @param {string} labelText
 * @param {"text" | "number" | "select"} kind
 * @param {string[]} [choices]
 */
function makeMiniField(doc, row, labelText, kind, choices = []) {
  const wrap = doc.createElement("label");
  wrap.className = "mini-field";
  wrap.textContent = labelText;
  /** @type {any} */
  let input;
  if (kind === "select") {
    input = doc.createElement("select");
    for (const choice of choices) {
      const opt = doc.createElement("option");
      opt.value = choice;
      opt.textContent = choice;
      input.append(opt);
    }
  } else {
    input = doc.createElement("input");
    input.type = kind;
  }
  wrap.append(input);
  row.append(wrap);
  return input;
}

/**
 * Create a repeatable list section with Add/Remove buttons.
 * @param {Document} doc
 * @param {HTMLElement} container
 * @param {string} headingText
 * @param {string} addLabel
 * @param {(row: HTMLElement, data?: Record<string, any>) => any} buildRow
 */
function makeListSection(doc, container, headingText, addLabel, buildRow) {
  const wrap = doc.createElement("div");
  wrap.className = "list-editor";
  const heading = doc.createElement("h5");
  heading.textContent = headingText;
  const list = doc.createElement("div");
  list.className = "list-editor-rows";
  /** @type {Array<{el: HTMLElement, controls: any}>} */
  const rows = [];
  const addBtn = doc.createElement("button");
  addBtn.type = "button";
  addBtn.textContent = addLabel;

  /** @param {Record<string, any>} [data] */
  function add(data) {
    const row = doc.createElement("div");
    row.className = "list-editor-row";
    const controls = buildRow(row, data);
    const remove = doc.createElement("button");
    remove.type = "button";
    remove.textContent = "Remove";
    const entry = { el: row, controls };
    remove.addEventListener("click", () => {
      const idx = rows.indexOf(entry);
      if (idx >= 0) {
        rows.splice(idx, 1);
      }
      row.remove();
    });
    row.append(remove);
    rows.push(entry);
    list.append(row);
  }

  function clear() {
    rows.length = 0;
    list.replaceChildren();
  }

  addBtn.addEventListener("click", () => add());
  wrap.append(heading, list, addBtn);
  container.append(wrap);
  return { rows, add, clear };
}

/**
 * Build the guided `overrides.toml` editor inside `container`.
 * @param {Document} doc
 * @param {HTMLElement} container
 */
export function buildOverridesFields(doc, container) {
  container.replaceChildren();
  const section = makeListSection(
    doc,
    container,
    "Resolve overrides",
    "Add override",
    (row, data = {}) => {
      const medium = makeMiniField(doc, row, "Medium", "select", [
        "film",
        "book",
      ]);
      const title = makeMiniField(doc, row, "Title", "text");
      const file = makeMiniField(doc, row, "File (optional)", "text");
      const line = makeMiniField(doc, row, "Line (optional)", "number");
      const action = makeMiniField(doc, row, "Answer", "select", [
        "tmdb_id",
        "isbn13",
        "ol_work",
        "both_book",
        "unresolvable",
        "skip",
      ]);
      const primary = makeMiniField(doc, row, "ID / ISBN", "text");
      const secondary = makeMiniField(doc, row, "OL work (optional)", "text");
      medium.value = String(data.medium ?? "film");
      title.value = String(data.title ?? "");
      file.value = String(data.file ?? "");
      line.value = data.line !== undefined ? String(data.line) : "";
      if (data.unresolvable === true) {
        action.value = "unresolvable";
      } else if (data.skip === true) {
        action.value = "skip";
      } else if (data.isbn13 && data.ol_work) {
        action.value = "both_book";
        primary.value = String(data.isbn13);
        secondary.value = String(data.ol_work);
      } else if (data.isbn13) {
        action.value = "isbn13";
        primary.value = String(data.isbn13);
      } else if (data.ol_work) {
        action.value = "ol_work";
        primary.value = String(data.ol_work);
      } else {
        action.value = medium.value === "book" ? "isbn13" : "tmdb_id";
        primary.value = String(data.tmdb_id ?? "");
      }
      return { medium, title, file, line, action, primary, secondary };
    },
  );
  return { section };
}

/**
 * Populate the `overrides.toml` form from a parsed config object.
 * @param {ReturnType<typeof buildOverridesFields>} ui
 * @param {Record<string, any> | null} config
 */
export function fillOverridesForm(ui, config) {
  ui.section.clear();
  const entries = Array.isArray(config?.overrides) ? config.overrides : [];
  for (const entry of entries) {
    ui.section.add(entry);
  }
}

/**
 * Read the `overrides.toml` form into a schema-1 object.
 * @param {ReturnType<typeof buildOverridesFields>} ui
 */
export function readOverridesForm(ui) {
  const overrides = ui.section.rows.map(({ controls }) => {
    /** @type {Record<string, any>} */
    const item = {
      medium: controls.medium.value,
      title: controls.title.value.trim(),
    };
    const file = controls.file.value.trim();
    const lineRaw = controls.line.value.trim();
    if (file !== "") {
      item.file = file;
    }
    if (lineRaw !== "") {
      item.line = parseStrictNumber(lineRaw, "Override line");
    }
    const kind = controls.action.value;
    if (kind === "unresolvable") {
      item.unresolvable = true;
    } else if (kind === "skip") {
      item.skip = true;
    } else if (kind === "both_book") {
      item.isbn13 = controls.primary.value.trim();
      item.ol_work = controls.secondary.value.trim();
    } else {
      item[kind] = controls.primary.value.trim();
    }
    return item;
  });
  return { schema: 1, overrides };
}

/**
 * Build `rules.toml` repeatable editors for `[[terms]]` and `[[overrides]]`.
 * @param {Document} doc
 * @param {HTMLElement} container
 */
export function buildRuleEntriesEditor(doc, container) {
  const terms = makeListSection(
    doc,
    container,
    "Term date blocks ([[terms]])",
    "Add term block",
    (row, data = {}) => {
      const file = makeMiniField(doc, row, "File", "text");
      const first = makeMiniField(doc, row, "First line", "number");
      const last = makeMiniField(doc, row, "Last line", "number");
      const date = makeMiniField(doc, row, "Date (YYYY-MM-DD)", "text");
      const expect = makeMiniField(doc, row, "Expect", "text");
      const lines = Array.isArray(data.lines) ? data.lines : [];
      file.value = String(data.file ?? "");
      first.value = lines[0] !== undefined ? String(lines[0]) : "";
      last.value = lines[1] !== undefined ? String(lines[1]) : "";
      date.value = String(data.date ?? "");
      expect.value = String(data.expect ?? "");
      return { file, first, last, date, expect };
    },
  );
  const overrides = makeListSection(
    doc,
    container,
    "Line overrides ([[overrides]])",
    "Add line override",
    (row, data = {}) => {
      const file = makeMiniField(doc, row, "File", "text");
      const line = makeMiniField(doc, row, "Line", "number");
      const expect = makeMiniField(doc, row, "Expect", "text");
      const action = makeMiniField(doc, row, "Action", "select", [
        "skip",
        "rating",
        "title",
        "unrated",
      ]);
      const value = makeMiniField(doc, row, "Value (optional)", "text");
      file.value = String(data.file ?? "");
      line.value = data.line !== undefined ? String(data.line) : "";
      expect.value = String(data.expect ?? "");
      action.value = String(data.action ?? "skip");
      value.value = String(data.value ?? "");
      return { file, line, expect, action, value };
    },
  );
  return { terms, overrides };
}

/**
 * Fill `rules.toml` `[[terms]]` and `[[overrides]]` sections.
 * @param {ReturnType<typeof buildRuleEntriesEditor>} ui
 * @param {Record<string, any>} config
 */
export function fillRuleEntries(ui, config) {
  ui.terms.clear();
  for (const term of Array.isArray(config?.terms) ? config.terms : []) {
    ui.terms.add(term);
  }
  ui.overrides.clear();
  for (const item of Array.isArray(config?.overrides) ? config.overrides : []) {
    ui.overrides.add(item);
  }
}

/**
 * Read `rules.toml` `[[terms]]` and `[[overrides]]` into config fields.
 * @param {ReturnType<typeof buildRuleEntriesEditor>} ui
 */
export function readRuleEntries(ui) {
  const terms = ui.terms.rows.map(({ controls }) => ({
    file: controls.file.value.trim(),
    lines: [
      parseStrictNumber(controls.first.value, "Term first line"),
      parseStrictNumber(controls.last.value, "Term last line"),
    ],
    date: controls.date.value.trim(),
    expect: controls.expect.value,
  }));
  const overrides = ui.overrides.rows.map(({ controls }) => {
    /** @type {Record<string, any>} */
    const item = {
      file: controls.file.value.trim(),
      line: parseStrictNumber(controls.line.value, "Rule override line"),
      expect: controls.expect.value,
      action: controls.action.value,
    };
    const val = controls.value.value;
    if (val !== "" && (item.action === "rating" || item.action === "title")) {
      item.value = val;
    }
    return item;
  });
  return { terms, overrides };
}

/**
 * Build one service's `cutoff` and `[[omit]]` editor.
 * @param {Document} doc
 * @param {HTMLElement} container
 * @param {string} label
 */
function buildServiceExtras(doc, container, label) {
  const wrap = doc.createElement("div");
  wrap.className = "list-editor";
  const heading = doc.createElement("h5");
  heading.textContent = `${label} cutoff`;
  const row = doc.createElement("div");
  row.className = "list-editor-row";
  const cutoffFile = makeMiniField(doc, row, "File", "text");
  const cutoffLine = makeMiniField(doc, row, "Line", "number");
  const cutoffTitle = makeMiniField(doc, row, "Title", "text");
  wrap.append(heading, row);
  container.append(wrap);
  const omit = makeListSection(
    doc,
    container,
    `${label} omit list ([[${label.toLowerCase()}.omit]])`,
    `Add ${label} omit`,
    (omitRow, data = {}) => {
      const title = makeMiniField(doc, omitRow, "Title", "text");
      const year = makeMiniField(doc, omitRow, "Year (optional)", "number");
      title.value = String(data.title ?? "");
      year.value = data.year !== undefined ? String(data.year) : "";
      return { title, year };
    },
  );
  return { cutoffFile, cutoffLine, cutoffTitle, omit };
}

/**
 * Build `export.toml` `cutoff` and `[[omit]]` editors for both services.
 * @param {Document} doc
 * @param {HTMLElement} container
 */
export function buildExportEntriesEditor(doc, container) {
  return {
    letterboxd: buildServiceExtras(doc, container, "Letterboxd"),
    goodreads: buildServiceExtras(doc, container, "Goodreads"),
  };
}

/**
 * Fill `export.toml` `cutoff` and `[[omit]]` sections from `config`.
 * @param {ReturnType<typeof buildExportEntriesEditor>} ui
 * @param {Record<string, any>} config
 */
export function fillExportEntries(ui, config) {
  for (const service of /** @type {const} */ (["letterboxd", "goodreads"])) {
    const data = config?.[service];
    const target = ui[service];
    const cutoff = data?.cutoff;
    target.cutoffFile.value = String(cutoff?.file ?? "");
    target.cutoffLine.value =
      cutoff?.line !== undefined ? String(cutoff.line) : "";
    target.cutoffTitle.value = String(cutoff?.title ?? "");
    target.omit.clear();
    for (const entry of Array.isArray(data?.omit) ? data.omit : []) {
      target.omit.add(entry);
    }
  }
}

/**
 * Apply one service's `cutoff` and `[[omit]]` values onto `section`.
 * @param {ReturnType<typeof buildServiceExtras>} target
 * @param {Record<string, any>} section
 * @param {string} label
 */
export function applyExportExtras(target, section, label) {
  const file = target.cutoffFile.value.trim();
  const lineRaw = target.cutoffLine.value.trim();
  const title = target.cutoffTitle.value.trim();
  if (file !== "" || lineRaw !== "" || title !== "") {
    section.cutoff = {
      file,
      line: parseStrictNumber(lineRaw, `${label} cutoff line`),
      title,
    };
  } else {
    delete section.cutoff;
  }
  const omit = target.omit.rows.map(({ controls }) => {
    /** @type {Record<string, any>} */
    const item = { title: controls.title.value.trim() };
    const yearRaw = controls.year.value.trim();
    if (yearRaw !== "") {
      item.year = parseStrictNumber(yearRaw, `${label} omit year`);
    }
    return item;
  });
  if (omit.length > 0) {
    section.omit = omit;
  } else {
    delete section.omit;
  }
}
