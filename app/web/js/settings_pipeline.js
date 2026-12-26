// settings_pipeline.js: guided form controls for the wired `project.json`
// pipeline settings (`survey`, `resolve`, and `export.<service>` options).
//
// Exposes all eight wired project.json keys plus `--no-convert`,
// `--max-file-mb`, `RETROLOG_CONTACT`, and per-tool `--timeout` caps without
// dropping `export.<service>.account` or unrelated keys.

import { parseStrictNumber } from "./config_forms.js";

/**
 * Create a labeled control inside `container`.
 * @param {Document} doc
 * @param {HTMLElement} container
 * @param {string} id
 * @param {string} labelText
 * @param {"number" | "text" | "checkbox" | "select"} kind
 * @param {string[]} [choices]
 */
function addControl(doc, container, id, labelText, kind, choices = []) {
  const row = doc.createElement("div");
  row.className = "config-field";
  const label = doc.createElement("label");
  label.htmlFor = id;
  label.textContent = labelText;
  /** @type {any} */
  let input;
  if (kind === "select") {
    input = doc.createElement("select");
    for (const choice of choices) {
      const opt = doc.createElement("option");
      opt.value = choice;
      opt.textContent = choice === "" ? "(default)" : choice;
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
 * Build pipeline-settings form fields inside `container`.
 * @param {Document} doc
 * @param {HTMLElement} container
 */
export function buildPipelineFields(doc, container) {
  container.replaceChildren();
  const error = doc.createElement("p");
  error.id = "pipeline-settings-error";
  error.className = "message refusal";
  error.hidden = true;
  const grid = doc.createElement("div");
  grid.className = "pipeline-grid";
  const fields = {
    error,
    surveyGroupDepth: addControl(
      doc,
      grid,
      "pipe-survey-group-depth",
      "Survey group depth",
      "number",
    ),
    surveySamples: addControl(
      doc,
      grid,
      "pipe-survey-samples",
      "Survey samples per group",
      "number",
    ),
    surveyNoConvert: addControl(
      doc,
      grid,
      "pipe-survey-no-convert",
      "Survey: skip .doc conversion (--no-convert)",
      "checkbox",
    ),
    surveyMaxFileMb: addControl(
      doc,
      grid,
      "pipe-survey-max-mb",
      "Survey max file size (MB)",
      "number",
    ),
    surveyTimeout: addControl(
      doc,
      grid,
      "pipe-survey-timeout",
      "Survey timeout (seconds)",
      "number",
    ),
    resolveDirectors: addControl(
      doc,
      grid,
      "pipe-resolve-directors",
      "Resolve directors credits",
      "select",
      ["", "none", "ambiguous", "all"],
    ),
    resolveVoteRatio: addControl(
      doc,
      grid,
      "pipe-resolve-vote-ratio",
      "Resolve vote ratio (0 or > 1)",
      "number",
    ),
    resolveVoteFloor: addControl(
      doc,
      grid,
      "pipe-resolve-vote-floor",
      "Resolve vote floor (0+)",
      "number",
    ),
    resolveResearch: addControl(
      doc,
      grid,
      "pipe-resolve-research",
      "Resolve extra title search (--research)",
      "select",
      ["", "true", "false"],
    ),
    resolveContact: addControl(
      doc,
      grid,
      "pipe-resolve-contact",
      "Resolve contact (RETROLOG_CONTACT)",
      "text",
    ),
    resolveTimeout: addControl(
      doc,
      grid,
      "pipe-resolve-timeout",
      "Resolve timeout (seconds)",
      "number",
    ),
    lbRowsPerFile: addControl(
      doc,
      grid,
      "pipe-lb-rows",
      "Letterboxd rows per file (max 1900)",
      "number",
    ),
    lbMaxBytes: addControl(
      doc,
      grid,
      "pipe-lb-bytes",
      "Letterboxd max bytes per file",
      "number",
    ),
    lbTimeout: addControl(
      doc,
      grid,
      "pipe-lb-timeout",
      "Letterboxd timeout (seconds)",
      "number",
    ),
    grRowsPerFile: addControl(
      doc,
      grid,
      "pipe-gr-rows",
      "Goodreads rows per file (max 10000)",
      "number",
    ),
    grMaxBytes: addControl(
      doc,
      grid,
      "pipe-gr-bytes",
      "Goodreads max bytes per file",
      "number",
    ),
    grTimeout: addControl(
      doc,
      grid,
      "pipe-gr-timeout",
      "Goodreads timeout (seconds)",
      "number",
    ),
  };
  const save = doc.createElement("button");
  save.type = "button";
  save.id = "pipeline-settings-save";
  save.textContent = "Save pipeline settings";
  container.append(error, grid, save);
  return { ...fields, save };
}

/** @param {unknown} value */
const textOf = (value) =>
  value === undefined || value === null ? "" : String(value);

/**
 * Populate pipeline controls from `project`.
 * @param {ReturnType<typeof buildPipelineFields>} ui
 * @param {Record<string, any>} project
 */
export function fillPipelineForm(ui, project) {
  const survey = project?.survey ?? {};
  const resolve = project?.resolve ?? {};
  const lb = project?.export?.letterboxd ?? {};
  const gr = project?.export?.goodreads ?? {};
  ui.surveyGroupDepth.value = textOf(survey.group_depth);
  ui.surveySamples.value = textOf(survey.samples);
  ui.surveyNoConvert.checked = Boolean(survey.no_convert);
  ui.surveyMaxFileMb.value = textOf(survey.max_file_mb);
  ui.surveyTimeout.value = textOf(survey.timeout);
  ui.resolveDirectors.value = textOf(resolve.directors);
  ui.resolveVoteRatio.value = textOf(resolve.vote_ratio);
  ui.resolveVoteFloor.value = textOf(resolve.vote_floor);
  ui.resolveResearch.value =
    typeof resolve.research === "boolean" ? String(resolve.research) : "";
  ui.resolveContact.value = textOf(resolve.contact);
  ui.resolveTimeout.value = textOf(resolve.timeout);
  ui.lbRowsPerFile.value = textOf(lb.rows_per_file);
  ui.lbMaxBytes.value = textOf(lb.max_bytes);
  ui.lbTimeout.value = textOf(lb.timeout);
  ui.grRowsPerFile.value = textOf(gr.rows_per_file);
  ui.grMaxBytes.value = textOf(gr.max_bytes);
  ui.grTimeout.value = textOf(gr.timeout);
}

/**
 * Assign an optional numeric field onto `target`, or delete it when blank.
 * @param {Record<string, any>} target
 * @param {string} key
 * @param {string} raw
 * @param {string} label
 */
function setOptionalNumber(target, key, raw, label) {
  const trimmed = raw.trim();
  if (trimmed === "") {
    delete target[key];
  } else {
    target[key] = parseStrictNumber(trimmed, label);
  }
}

/**
 * Read pipeline controls back into a shallow copy of `project`.
 * @template {Record<string, any>} T
 * @param {ReturnType<typeof buildPipelineFields>} ui
 * @param {T} project
 * @returns {T}
 */
export function readPipelineForm(ui, project) {
  const survey = { ...(project.survey ?? {}) };
  setOptionalNumber(
    survey,
    "group_depth",
    ui.surveyGroupDepth.value,
    "Survey group depth",
  );
  setOptionalNumber(
    survey,
    "samples",
    ui.surveySamples.value,
    "Survey samples",
  );
  if (ui.surveyNoConvert.checked) {
    survey.no_convert = true;
  } else {
    delete survey.no_convert;
  }
  setOptionalNumber(
    survey,
    "max_file_mb",
    ui.surveyMaxFileMb.value,
    "Survey max file size",
  );
  setOptionalNumber(
    survey,
    "timeout",
    ui.surveyTimeout.value,
    "Survey timeout",
  );

  const resolve = { ...(project.resolve ?? {}) };
  if (ui.resolveDirectors.value !== "") {
    resolve.directors = ui.resolveDirectors.value;
  } else {
    delete resolve.directors;
  }
  setOptionalNumber(
    resolve,
    "vote_ratio",
    ui.resolveVoteRatio.value,
    "Resolve vote ratio",
  );
  setOptionalNumber(
    resolve,
    "vote_floor",
    ui.resolveVoteFloor.value,
    "Resolve vote floor",
  );
  if (ui.resolveResearch.value === "true") {
    resolve.research = true;
  } else if (ui.resolveResearch.value === "false") {
    resolve.research = false;
  } else {
    delete resolve.research;
  }
  const contact = ui.resolveContact.value.trim();
  if (contact !== "") {
    resolve.contact = contact;
  } else {
    delete resolve.contact;
  }
  setOptionalNumber(
    resolve,
    "timeout",
    ui.resolveTimeout.value,
    "Resolve timeout",
  );

  const exports = { ...(project.export ?? {}) };
  /** @type {Array<[string, any, any, any, string]>} */
  const serviceRows = [
    ["letterboxd", ui.lbRowsPerFile, ui.lbMaxBytes, ui.lbTimeout, "Letterboxd"],
    ["goodreads", ui.grRowsPerFile, ui.grMaxBytes, ui.grTimeout, "Goodreads"],
  ];
  for (const [service, rowsEl, bytesEl, timeoutEl, label] of serviceRows) {
    const section = { ...(exports[service] ?? {}) };
    setOptionalNumber(section, "rows_per_file", rowsEl.value, `${label} rows`);
    setOptionalNumber(section, "max_bytes", bytesEl.value, `${label} bytes`);
    setOptionalNumber(section, "timeout", timeoutEl.value, `${label} timeout`);
    if (Object.keys(section).length > 0) {
      exports[service] = section;
    } else {
      delete exports[service];
    }
  }
  return /** @type {T} */ ({ ...project, survey, resolve, export: exports });
}
