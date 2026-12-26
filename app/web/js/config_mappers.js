// config_mappers.js: pure form-to-object mappers and save-warning helpers for
// rules.toml and export.toml, keeping config_editor.js concise.

import {
  linesToList,
  linesToListMap,
  linesToMap,
  linesToNumberMap,
  listMapToLines,
  listToLines,
  mapToLines,
  parseStrictNumber,
} from "./config_forms.js";
import {
  applyExportExtras,
  fillExportEntries,
  fillRuleEntries,
  readRuleEntries,
} from "./config_overrides.js";

/**
 * Advanced `export.toml` fields (`cutoff`, `omit`) that disabling a service
 * checkbox would permanently remove on save.
 * @param {Record<string, any>} els
 * @param {Record<string, any> | null} base
 * @returns {string[]}
 */
export function droppedExportFields(els, base) {
  /** @type {string[]} */
  const dropped = [];
  /** @type {Array<[string, boolean]>} */
  const services = [
    ["letterboxd", Boolean(els.expLbEnabled.checked)],
    ["goodreads", Boolean(els.expGrEnabled.checked)],
  ];
  for (const [service, checked] of services) {
    if (checked) {
      continue;
    }
    const section = base?.[service];
    if (section?.cutoff !== undefined) {
      dropped.push(`${service}.cutoff`);
    }
    if (Array.isArray(section?.omit) && section.omit.length > 0) {
      dropped.push(`${service}.omit`);
    }
  }
  return dropped;
}

/**
 * Human-readable warning lines describing what a guided save would strip.
 * @param {boolean} hasComments
 * @param {string[]} droppedFields
 * @returns {string[]}
 */
export function saveLossWarnings(hasComments, droppedFields) {
  /** @type {string[]} */
  const warnings = [];
  if (hasComments) {
    warnings.push(
      "Saving from the guided editor removes existing TOML comments (# ...). Use Open in Editor to keep comments.",
    );
  }
  if (droppedFields.length > 0) {
    warnings.push(
      `Disabling an export service will permanently remove ${droppedFields.join(", ")}.`,
    );
  }
  return warnings;
}

/**
 * Build a `rules.toml` config object from guided form values and `base`.
 * @param {Record<string, any>} els
 * @param {Record<string, any> | null} base
 * @param {ReturnType<typeof import("./config_overrides.js").buildRuleEntriesEditor> | null} [entriesUi]
 */
export function readRulesForm(els, base, entriesUi = null) {
  /** @type {Record<string, string[]>} */
  const media = {};
  const bookGlobs = linesToList(els.rulesBook.value);
  const filmGlobs = linesToList(els.rulesFilm.value);
  if (bookGlobs.length > 0) {
    media.book = bookGlobs;
  }
  if (filmGlobs.length > 0) {
    media.film = filmGlobs;
  }
  /** @type {Record<string, any>} */
  const result = {
    ...(base ?? {}),
    schema: 1,
    media,
    ratings: {
      letters: linesToMap(els.rulesLetters.value),
      split_separator: els.rulesSplit.value,
      colors: linesToMap(els.rulesColors.value),
      color_tolerance: parseStrictNumber(
        els.rulesTolerance.value,
        "Color tolerance",
      ),
      legend_order: linesToList(els.rulesLegend.value),
    },
    shapes: linesToListMap(els.rulesShapes.value),
    lines: {
      headings: linesToList(els.rulesHeadings.value),
      sections: linesToList(els.rulesSections.value),
      progress: els.rulesProgress.value,
    },
    dates: {
      two_year_folder: els.rulesTwoYear.value,
      one_year_folder: els.rulesOneYear.value,
      century: parseStrictNumber(els.rulesCentury.value, "Century base year"),
      earlier_words: linesToList(els.rulesEarlier.value),
      later_words: linesToList(els.rulesLater.value),
      explicit_year: linesToList(els.rulesExplicit.value),
      seasons: linesToNumberMap(els.rulesSeasons.value),
    },
  };
  if (entriesUi !== null) {
    const { terms, overrides } = readRuleEntries(entriesUi);
    if (terms.length > 0) {
      result.terms = terms;
    } else {
      delete result.terms;
    }
    if (overrides.length > 0) {
      result.overrides = overrides;
    } else {
      delete result.overrides;
    }
  }
  return result;
}

/**
 * Populate the `rules.toml` guided form elements from `config`.
 * @param {Record<string, any>} els
 * @param {Record<string, any>} config
 * @param {ReturnType<typeof import("./config_overrides.js").buildRuleEntriesEditor> | null} [entriesUi]
 */
export function fillRulesForm(els, config, entriesUi = null) {
  const media = config?.media ?? {};
  const ratings = config?.ratings ?? {};
  const lines = config?.lines ?? {};
  const dates = config?.dates ?? {};
  els.rulesBook.value = listToLines(media.book);
  els.rulesFilm.value = listToLines(media.film);
  els.rulesLetters.value = mapToLines(ratings.letters);
  els.rulesSplit.value = String(ratings.split_separator ?? "/");
  els.rulesColors.value = mapToLines(ratings.colors);
  els.rulesTolerance.value = String(ratings.color_tolerance ?? 40);
  els.rulesLegend.value = listToLines(ratings.legend_order);
  els.rulesShapes.value = listMapToLines(config?.shapes);
  els.rulesHeadings.value = listToLines(lines.headings);
  els.rulesSections.value = listToLines(lines.sections);
  els.rulesProgress.value = String(lines.progress ?? "");
  els.rulesTwoYear.value = String(dates.two_year_folder ?? "");
  els.rulesOneYear.value = String(dates.one_year_folder ?? "");
  els.rulesCentury.value = String(dates.century ?? 2000);
  els.rulesEarlier.value = listToLines(dates.earlier_words);
  els.rulesLater.value = listToLines(dates.later_words);
  els.rulesExplicit.value = listToLines(dates.explicit_year);
  els.rulesSeasons.value = mapToLines(dates.seasons);
  if (entriesUi !== null) {
    fillRuleEntries(entriesUi, config);
  }
}

/**
 * Set or remove an optional string-map key on `target`.
 * @param {Record<string, any>} target
 * @param {string} key
 * @param {string} raw
 */
function setOptionalMap(target, key, raw) {
  const map = linesToMap(raw);
  if (Object.keys(map).length > 0) {
    target[key] = map;
  } else {
    delete target[key];
  }
}

/**
 * Build an `export.toml` config object from guided form values and `base`.
 * @param {Record<string, any>} els
 * @param {Record<string, any> | null} base
 * @param {ReturnType<typeof import("./config_overrides.js").buildExportEntriesEditor> | null} [entriesUi]
 */
export function readExportForm(els, base, entriesUi = null) {
  /** @type {Record<string, any>} */
  const out = { schema: 1 };
  if (els.expLbEnabled.checked) {
    /** @type {Record<string, any>} */
    const lb = {
      ...(base?.letterboxd ?? {}),
      watched_date: els.expLbWatched.checked,
      tags: linesToList(els.expLbTags.value),
      review_note: els.expLbNote.value,
      review_note_rows: els.expLbNoteRows.value,
      ratings: linesToNumberMap(els.expLbRatings.value),
    };
    const ratingNote = els.expLbNoteRating.value;
    if (ratingNote !== "") {
      lb.review_note_rating = ratingNote;
    } else {
      delete lb.review_note_rating;
    }
    setOptionalMap(lb, "rating_tags", els.expLbRatingTags.value);
    setOptionalMap(lb, "rating_names", els.expLbRatingNames.value);
    if (entriesUi !== null) {
      applyExportExtras(entriesUi.letterboxd, lb, "Letterboxd");
    }
    out.letterboxd = lb;
  }
  if (els.expGrEnabled.checked) {
    /** @type {Record<string, any>} */
    const gr = {
      ...(base?.goodreads ?? {}),
      shelves: linesToList(els.expGrShelves.value),
      ratings: linesToNumberMap(els.expGrRatings.value),
    };
    const undated = els.expGrUndated.value.trim();
    if (undated !== "") {
      gr.undated_date_added = undated;
    } else {
      delete gr.undated_date_added;
    }
    for (const [key, field] of [
      ["private_note", els.expGrNote],
      ["private_note_rating", els.expGrNoteRating],
      ["private_note_earlier", els.expGrNoteEarlier],
    ]) {
      if (field.value !== "") {
        gr[key] = field.value;
      } else {
        delete gr[key];
      }
    }
    setOptionalMap(gr, "rating_names", els.expGrRatingNames.value);
    setOptionalMap(gr, "shelf_tags", els.expGrShelfTags.value);
    if (entriesUi !== null) {
      applyExportExtras(entriesUi.goodreads, gr, "Goodreads");
    }
    out.goodreads = gr;
  }
  return out;
}

/**
 * Populate the `export.toml` guided form elements from `config`.
 * @param {Record<string, any>} els
 * @param {Record<string, any>} config
 * @param {ReturnType<typeof import("./config_overrides.js").buildExportEntriesEditor> | null} [entriesUi]
 */
export function fillExportForm(els, config, entriesUi = null) {
  const lb = config?.letterboxd;
  els.expLbEnabled.checked = lb !== undefined && lb !== null;
  els.expLbWatched.checked = Boolean(lb?.watched_date ?? true);
  els.expLbTags.value = listToLines(lb?.tags);
  els.expLbNote.value = String(lb?.review_note ?? "");
  els.expLbNoteRating.value = String(lb?.review_note_rating ?? "");
  els.expLbNoteRows.value = String(lb?.review_note_rows ?? "commented");
  els.expLbRatings.value = mapToLines(lb?.ratings);
  els.expLbRatingTags.value = mapToLines(lb?.rating_tags);
  els.expLbRatingNames.value = mapToLines(lb?.rating_names);

  const gr = config?.goodreads;
  els.expGrEnabled.checked = gr !== undefined && gr !== null;
  els.expGrShelves.value = listToLines(gr?.shelves);
  els.expGrUndated.value = String(gr?.undated_date_added ?? "");
  els.expGrNote.value = String(gr?.private_note ?? "");
  els.expGrNoteRating.value = String(gr?.private_note_rating ?? "");
  els.expGrNoteEarlier.value = String(gr?.private_note_earlier ?? "");
  els.expGrRatings.value = mapToLines(gr?.ratings);
  els.expGrRatingNames.value = mapToLines(gr?.rating_names);
  els.expGrShelfTags.value = mapToLines(gr?.shelf_tags);
  if (entriesUi !== null) {
    fillExportEntries(entriesUi, config);
  }
}
