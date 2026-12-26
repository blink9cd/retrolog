// config_forms.js: builds the guided form DOM controls for rules.toml and export.toml.
//
// Keeps index.html compact and declarative: each field is created with a
// matching `<label for="...">` so screen readers and Playwright tests can
// locate every control by label or id.

/**
 * Create a labeled textarea or input field inside `container`.
 * @param {Document} doc
 * @param {HTMLElement} container
 * @param {string} id
 * @param {string} labelText
 * @param {"textarea" | "text" | "number" | "checkbox" | "select"} kind
 * @param {string[]} [choices]
 */
function addField(doc, container, id, labelText, kind, choices = []) {
  const row = doc.createElement("div");
  row.className = "config-field";
  const label = doc.createElement("label");
  label.htmlFor = id;
  label.textContent = labelText;
  /** @type {any} */
  let input;
  if (kind === "textarea") {
    input = doc.createElement("textarea");
    input.rows = 3;
    input.spellcheck = false;
  } else if (kind === "select") {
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
  input.id = id;
  if (kind === "checkbox") {
    row.append(input, label);
  } else {
    row.append(label, input);
  }
  container.append(row);
  return input;
}

/**
 * Build the guided `rules.toml` form controls inside `container`.
 * @param {Document} doc
 * @param {HTMLElement} container
 */
export function buildRulesFields(doc, container) {
  container.replaceChildren();
  return {
    rulesBook: addField(
      doc,
      container,
      "cfg-rules-book",
      "Book file globs (one per line)",
      "textarea",
    ),
    rulesFilm: addField(
      doc,
      container,
      "cfg-rules-film",
      "Film file globs (one per line)",
      "textarea",
    ),
    rulesLetters: addField(
      doc,
      container,
      "cfg-rules-letters",
      "Rating letters (letter = key)",
      "textarea",
    ),
    rulesSplit: addField(
      doc,
      container,
      "cfg-rules-split",
      "Split separator",
      "text",
    ),
    rulesColors: addField(
      doc,
      container,
      "cfg-rules-colors",
      "Rating colors (RRGGBB = key)",
      "textarea",
    ),
    rulesTolerance: addField(
      doc,
      container,
      "cfg-rules-tolerance",
      "Color tolerance (0-442)",
      "number",
    ),
    rulesLegend: addField(
      doc,
      container,
      "cfg-rules-legend",
      "Legend order (one key per line)",
      "textarea",
    ),
    rulesShapes: addField(
      doc,
      container,
      "cfg-rules-shapes",
      "Shapes (Font/HEX4 = keys)",
      "textarea",
    ),
    rulesHeadings: addField(
      doc,
      container,
      "cfg-rules-headings",
      "Heading patterns (one regex per line)",
      "textarea",
    ),
    rulesSections: addField(
      doc,
      container,
      "cfg-rules-sections",
      "Section words (one per line)",
      "textarea",
    ),
    rulesProgress: addField(
      doc,
      container,
      "cfg-rules-progress",
      "Progress line regex",
      "text",
    ),
    rulesTwoYear: addField(
      doc,
      container,
      "cfg-rules-two-year",
      "Two-year folder regex",
      "text",
    ),
    rulesOneYear: addField(
      doc,
      container,
      "cfg-rules-one-year",
      "One-year folder regex",
      "text",
    ),
    rulesCentury: addField(
      doc,
      container,
      "cfg-rules-century",
      "Century base year",
      "number",
    ),
    rulesEarlier: addField(
      doc,
      container,
      "cfg-rules-earlier",
      "Earlier-year words (one per line)",
      "textarea",
    ),
    rulesLater: addField(
      doc,
      container,
      "cfg-rules-later",
      "Later-year words (one per line)",
      "textarea",
    ),
    rulesExplicit: addField(
      doc,
      container,
      "cfg-rules-explicit",
      "Explicit-year patterns (one regex per line)",
      "textarea",
    ),
    rulesSeasons: addField(
      doc,
      container,
      "cfg-rules-seasons",
      "Seasons (word = month 1-12)",
      "textarea",
    ),
  };
}

/**
 * Build the guided `export.toml` form controls inside `container`.
 * @param {Document} doc
 * @param {HTMLElement} container
 */
export function buildExportFields(doc, container) {
  container.replaceChildren();
  return {
    expLbEnabled: addField(
      doc,
      container,
      "cfg-exp-lb-enabled",
      "Enable Letterboxd export",
      "checkbox",
    ),
    expLbWatched: addField(
      doc,
      container,
      "cfg-exp-lb-watched",
      "Write WatchedDate",
      "checkbox",
    ),
    expLbTags: addField(
      doc,
      container,
      "cfg-exp-lb-tags",
      "Letterboxd tags (start with retrolog)",
      "textarea",
    ),
    expLbNote: addField(
      doc,
      container,
      "cfg-exp-lb-note",
      "Review note template",
      "text",
    ),
    expLbNoteRating: addField(
      doc,
      container,
      "cfg-exp-lb-note-rating",
      "Review note rating template",
      "text",
    ),
    expLbNoteRows: addField(
      doc,
      container,
      "cfg-exp-lb-note-rows",
      "Review note rows",
      "select",
      ["commented", "all"],
    ),
    expLbRatings: addField(
      doc,
      container,
      "cfg-exp-lb-ratings",
      "Letterboxd ratings (key = stars)",
      "textarea",
    ),
    expLbRatingTags: addField(
      doc,
      container,
      "cfg-exp-lb-rating-tags",
      "Letterboxd rating tags (key = tag)",
      "textarea",
    ),
    expLbRatingNames: addField(
      doc,
      container,
      "cfg-exp-lb-rating-names",
      "Letterboxd rating names (key = word)",
      "textarea",
    ),
    expGrEnabled: addField(
      doc,
      container,
      "cfg-exp-gr-enabled",
      "Enable Goodreads export",
      "checkbox",
    ),
    expGrShelves: addField(
      doc,
      container,
      "cfg-exp-gr-shelves",
      "Goodreads shelves (start with retrolog)",
      "textarea",
    ),
    expGrUndated: addField(
      doc,
      container,
      "cfg-exp-gr-undated",
      "Undated Date Added (YYYY-MM-DD)",
      "text",
    ),
    expGrNote: addField(
      doc,
      container,
      "cfg-exp-gr-note",
      "Private note template",
      "text",
    ),
    expGrNoteRating: addField(
      doc,
      container,
      "cfg-exp-gr-note-rating",
      "Private note rating template",
      "text",
    ),
    expGrNoteEarlier: addField(
      doc,
      container,
      "cfg-exp-gr-note-earlier",
      "Private note earlier template",
      "text",
    ),
    expGrRatings: addField(
      doc,
      container,
      "cfg-exp-gr-ratings",
      "Goodreads ratings (key = stars)",
      "textarea",
    ),
    expGrRatingNames: addField(
      doc,
      container,
      "cfg-exp-gr-rating-names",
      "Goodreads rating names (key = word)",
      "textarea",
    ),
    expGrShelfTags: addField(
      doc,
      container,
      "cfg-exp-gr-shelf-tags",
      "Goodreads shelf tags (shelf = tag)",
      "textarea",
    ),
  };
}

const STRICT_NUMBER = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;

/**
 * Split newline-separated text into trimmed non-empty strings.
 * @param {string} text
 * @returns {string[]}
 */
export function linesToList(text) {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

/**
 * Join a string list into newline-separated text.
 * @param {unknown} list
 * @returns {string}
 */
export function listToLines(list) {
  return Array.isArray(list) ? list.map(String).join("\n") : "";
}

/**
 * Parse `key = value` lines into a string map.
 * @param {string} text
 * @returns {Record<string, string>}
 */
export function linesToMap(text) {
  /** @type {Record<string, string>} */
  const out = Object.create(null);
  for (const line of linesToList(text)) {
    const eq = line.indexOf("=");
    if (eq <= 0) {
      throw new RangeError(`Expected "key = value", got "${line}".`);
    }
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim();
    out[key] = val;
  }
  return out;
}

/**
 * Format a string or number map as `key = value` lines.
 * @param {unknown} obj
 * @returns {string}
 */
export function mapToLines(obj) {
  if (obj === null || typeof obj !== "object" || Array.isArray(obj)) {
    return "";
  }
  return Object.entries(obj)
    .map(([k, v]) => `${k} = ${String(v)}`)
    .join("\n");
}

/**
 * Parse `raw` as a finite decimal number, or throw a RangeError naming `label`.
 * @param {string} raw
 * @param {string} label
 * @returns {number}
 */
export function parseStrictNumber(raw, label) {
  const trimmed = raw.trim();
  if (!STRICT_NUMBER.test(trimmed)) {
    throw new RangeError(`${label} must be a valid number.`);
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num)) {
    throw new RangeError(`${label} must be a finite number.`);
  }
  return num;
}

/**
 * Parse `key = number` lines into a number map, rejecting invalid numbers.
 * @param {string} text
 * @returns {Record<string, number>}
 */
export function linesToNumberMap(text) {
  /** @type {Record<string, number>} */
  const out = Object.create(null);
  for (const line of linesToList(text)) {
    const eq = line.indexOf("=");
    if (eq <= 0) {
      throw new RangeError(`Expected "key = number", got "${line}".`);
    }
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim();
    out[key] = parseStrictNumber(val, `Value for "${key}"`);
  }
  return out;
}

/**
 * Parse `key = a, b` lines into a map of string arrays.
 * @param {string} text
 * @returns {Record<string, string[]>}
 */
export function linesToListMap(text) {
  /** @type {Record<string, string[]>} */
  const out = Object.create(null);
  for (const [k, v] of Object.entries(linesToMap(text))) {
    out[k] = v
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part !== "");
  }
  return out;
}

/**
 * Format a map of string arrays as `key = a, b` lines.
 * @param {unknown} obj
 * @returns {string}
 */
export function listMapToLines(obj) {
  if (obj === null || typeof obj !== "object" || Array.isArray(obj)) {
    return "";
  }
  return Object.entries(obj)
    .map(([k, v]) => `${k} = ${Array.isArray(v) ? v.join(", ") : ""}`)
    .join("\n");
}
