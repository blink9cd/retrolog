// config_schema.js: allowed TOML config table keys and unknown-key cleanup.
//
// Matches parse_rules.py, resolve_overrides.py, and export_config.py so the
// guided editors can surface and remove unknown keys without hand-editing TOML.

/** Allowed keys per TOML config table (matches the Python loaders). */
export const ALLOWED_KEYS = Object.freeze({
  rules: Object.freeze({
    "": new Set([
      "schema",
      "media",
      "ratings",
      "shapes",
      "lines",
      "dates",
      "terms",
      "overrides",
    ]),
    media: new Set(["book", "film"]),
    ratings: new Set([
      "letters",
      "split_separator",
      "colors",
      "color_tolerance",
      "legend_order",
    ]),
    lines: new Set(["headings", "sections", "progress"]),
    dates: new Set([
      "two_year_folder",
      "one_year_folder",
      "century",
      "earlier_words",
      "later_words",
      "explicit_year",
      "seasons",
    ]),
  }),
  overrides: Object.freeze({
    "": new Set(["schema", "overrides"]),
  }),
  export: Object.freeze({
    "": new Set(["schema", "letterboxd", "goodreads"]),
    letterboxd: new Set([
      "watched_date",
      "tags",
      "review_note",
      "review_note_rows",
      "ratings",
      "rating_tags",
      "rating_names",
      "review_note_rating",
      "cutoff",
      "omit",
    ]),
    goodreads: new Set([
      "ratings",
      "shelves",
      "undated_date_added",
      "private_note",
      "private_note_rating",
      "rating_names",
      "private_note_earlier",
      "cutoff",
      "omit",
      "shelf_tags",
    ]),
  }),
});

/** Allowed keys inside nested entry tables and array-of-tables entries. */
const ENTRY_KEYS = Object.freeze({
  rules: Object.freeze({
    terms: new Set(["file", "lines", "date", "expect"]),
    overrides: new Set(["file", "line", "expect", "action", "value"]),
  }),
  overrides: Object.freeze({
    overrides: new Set([
      "medium",
      "title",
      "file",
      "line",
      "isbn13",
      "ol_work",
      "tmdb_id",
      "unresolvable",
      "skip",
    ]),
  }),
  export: Object.freeze({
    cutoff: new Set(["file", "line", "title"]),
    omit: new Set(["title", "year"]),
  }),
});

/**
 * Format a structured path segment array for display.
 * @param {Array<string | number>} path
 * @returns {string}
 */
function formatPath(path) {
  let out = "";
  for (const seg of path) {
    if (typeof seg === "number") {
      out += `[${seg}]`;
    } else {
      const formatted = seg.includes(".") ? JSON.stringify(seg) : seg;
      out = out === "" ? formatted : `${out}.${formatted}`;
    }
  }
  return out;
}

/**
 * Append unknown keys found on a plain object table.
 * @param {Array<{label: string, path: Array<string | number>}>} found
 * @param {unknown} target
 * @param {Set<string>} allowed
 * @param {Array<string | number>} prefix
 */
function collectUnknown(found, target, allowed, prefix) {
  if (target === null || typeof target !== "object" || Array.isArray(target)) {
    return;
  }
  for (const key of Object.keys(target)) {
    if (!allowed.has(key)) {
      const path = [...prefix, key];
      found.push({ label: formatPath(path), path });
    }
  }
}

/**
 * Append unknown keys inside an array of entry tables.
 * @param {Array<{label: string, path: Array<string | number>}>} found
 * @param {unknown} list
 * @param {Set<string>} allowed
 * @param {Array<string | number>} prefix
 */
function collectUnknownList(found, list, allowed, prefix) {
  if (!Array.isArray(list)) {
    return;
  }
  list.forEach((entry, idx) =>
    collectUnknown(found, entry, allowed, [...prefix, idx]),
  );
}

/**
 * Detect unknown keys in a parsed config dict for `name`.
 * @param {"rules" | "overrides" | "export"} name
 * @param {Record<string, any> | null} config
 * @returns {Array<{label: string, path: Array<string | number>}>}
 */
export function detectUnknownKeys(name, config) {
  if (config === null || typeof config !== "object" || Array.isArray(config)) {
    return [];
  }
  const tables = ALLOWED_KEYS[name];
  /** @type {Array<{label: string, path: Array<string | number>}>} */
  const found = [];
  for (const [prefix, allowed] of Object.entries(tables)) {
    const target = prefix === "" ? config : config[prefix];
    collectUnknown(found, target, allowed, prefix === "" ? [] : [prefix]);
  }
  if (name === "rules") {
    collectUnknownList(found, config.terms, ENTRY_KEYS.rules.terms, ["terms"]);
    collectUnknownList(found, config.overrides, ENTRY_KEYS.rules.overrides, [
      "overrides",
    ]);
  } else if (name === "overrides") {
    collectUnknownList(
      found,
      config.overrides,
      ENTRY_KEYS.overrides.overrides,
      ["overrides"],
    );
  } else {
    for (const svc of ["letterboxd", "goodreads"]) {
      const section = config[svc];
      if (
        section !== null &&
        typeof section === "object" &&
        !Array.isArray(section)
      ) {
        collectUnknown(found, section.cutoff, ENTRY_KEYS.export.cutoff, [
          svc,
          "cutoff",
        ]);
        collectUnknownList(found, section.omit, ENTRY_KEYS.export.omit, [
          svc,
          "omit",
        ]);
      }
    }
  }
  return found.sort((a, b) => a.label.localeCompare(b.label));
}

/**
 * Return a copy of `config` with the key at segment array `path` removed.
 * @param {Record<string, any>} config
 * @param {Array<string | number>} path
 * @returns {Record<string, any>}
 */
export function removeUnknownKey(config, path) {
  /** @param {any} node @param {number} idx @returns {any} */
  function strip(node, idx) {
    const seg = path[idx];
    if (typeof seg === "number") {
      if (!Array.isArray(node) || seg < 0 || seg >= node.length) {
        return node;
      }
      const nextList = node.slice();
      nextList[seg] = strip(node[seg], idx + 1);
      return nextList;
    }
    if (node === null || typeof node !== "object" || Array.isArray(node)) {
      return node;
    }
    if (idx === path.length - 1) {
      const next = { ...node };
      delete next[seg];
      return next;
    }
    return { ...node, [seg]: strip(node[seg], idx + 1) };
  }
  return strip(config, 0);
}
