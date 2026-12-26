// gates.js: the handover gates as display rows, and the native confirm.
//
// The backend's `check-handover` answers `{ready, handed_over, gates,
// summary}`. Only the gates that apply to the round are in `gates`: G5
// is Letterboxd's alone and G6 Goodreads's, so the page shows what is present
// and nothing else. When every gate passes, the Hand over button posts the
// kit's native `confirm` with the request `confirmMessage` builds, worded as
// the design's import guard states it and kept within the kit's limits.

/** The kit's confirm limits (K2), in characters. */
export const CONFIRM_LIMITS = Object.freeze({
  title: 120,
  message: 2000,
  confirm: 40,
});

/** The confirm button's words. */
export const CONFIRM_LABEL = "Hand Over Files";

/** What each gate checks, as the operator reads it. */
export const GATE_LABELS = Object.freeze({
  G1: "The round exited 0: no held item and no error kind",
  G2: "A dry run exited 0 with the same fingerprint: the same resolved CSVs, config, and account export",
  G3: "The round's files are byte-for-byte what it wrote",
  G4: "I downloaded this account export from the site just now, after the last import",
  G5: "I imported the test film and its diary entry shows no stars",
  G6: "I removed the books this round lists as remove-first",
});

/** @type {Readonly<Record<string, string>>} */
const STATE_LABELS = Object.freeze({
  pass: "Passed",
  fail: "Failed",
  todo: "To do",
});

/** @type {Readonly<Record<string, string>>} */
const SERVICES = Object.freeze({
  letterboxd: "Letterboxd",
  goodreads: "Goodreads",
});

// Every control and format character: the sheet allows a newline only where
// this module puts one, and refuses a format character (a zero-width one, a
// bidirectional mark, override, or isolate, any of which can hide or reorder the
// words the operator reads), so text from data has each replaced.
const CONTROL = /[\p{Cc}\p{Cf}]/gu;

/** The most characters of a handover date the message quotes. */
const DATE_CHARS = 64;

/** The most characters of a cut list's whole-file path the message quotes. */
const WHOLE_CHARS = 256;

/** What a date that cannot be read is called. */
const NO_DATE = "an earlier date";

/**
 * The site's own name for a service key.
 * @param {string} service
 */
export function serviceName(service) {
  if (!Object.hasOwn(SERVICES, service)) {
    throw new RangeError(`no service is named ${service}`);
  }
  return SERVICES[service];
}

/**
 * `text` with each control or format character replaced, safe for one line of a sheet.
 * @param {unknown} text
 */
function oneLine(text) {
  return String(text).replace(CONTROL, "�");
}

/**
 * The date a handover record names, or null when there is no record. The
 * record is the backend's handover log entry, which carries the time as
 * `at`; a record without a readable `at` is still a handover, of a date the
 * message cannot name.
 * @param {unknown} handedOver
 * @returns {string | null}
 */
export function handoverDate(handedOver) {
  if (handedOver === null || handedOver === undefined) {
    return null;
  }
  // Object() boxes a primitive, whose `at` (if any) is never a string here.
  const at = /** @type {{at?: unknown}} */ (Object(handedOver)).at;
  if (typeof at !== "string" || at === "") {
    return NO_DATE;
  }
  const day = /^\d{4}-\d{2}-\d{2}/u.exec(at);
  return day === null ? at : day[0];
}

/**
 * `count` rows, singular for one.
 * @param {unknown} count
 */
function rowsText(count) {
  return `${oneLine(count)} ${count === 1 ? "row" : "rows"}`;
}

/**
 * The lines naming files, as many as `room` characters hold, then how many
 * more there are.
 * @param {string[]} lines
 * @param {number} room
 */
function fittedList(lines, room) {
  for (let shown = lines.length; shown > 0; shown -= 1) {
    const hidden = lines.length - shown;
    const more = hidden === 0 ? [] : [moreLine(hidden)];
    const text = [...lines.slice(0, shown), ...more].join("\n");
    if ([...text].length <= room) {
      return text;
    }
  }
  return moreLine(lines.length);
}

/**
 * The line counting files not listed.
 * @param {number} hidden
 */
function moreLine(hidden) {
  return `and ${hidden} more ${hidden === 1 ? "file" : "files"}`;
}

/**
 * The line saying the file list was cut to fit the reply, naming the file
 * that holds all of it; "" when the list is whole.
 * @param {{truncated?: unknown, whole?: unknown}} summary
 */
export function cutLine(summary) {
  if (summary.truncated !== true || typeof summary.whole !== "string") {
    return "";
  }
  const whole = [...oneLine(summary.whole)].slice(0, WHOLE_CHARS).join("");
  return `\nThis list was cut to fit: every file is listed in ${whole}.`;
}

/**
 * The native confirm request for handing over a round's files. A list the
 * reply cut (`truncated`) says so and names the file holding all of it.
 * @param {{service: string, files: Array<{name: string, rows: number}>,
 *   rows: number, truncated?: unknown, whole?: unknown}} summary
 * A round with no files has nothing to hand over, so it is refused.
 * @param {unknown} handedOver the reply's `handed_over`: null, or the record
 * @returns {{title: string, message: string, confirm: string}}
 */
export function confirmMessage(summary, handedOver) {
  const service = serviceName(summary.service);
  if (!Array.isArray(summary.files) || summary.files.length === 0) {
    throw new RangeError("a round with no files cannot be handed over");
  }
  const date = handoverDate(handedOver);
  const head =
    date === null
      ? ""
      : `These files were already handed over on ${[...oneLine(date)].slice(0, DATE_CHARS).join("")}.\n\n`;
  const tail =
    `${cutLine(summary)}\nTotal: ${rowsText(summary.rows)}\n\n` +
    "The upload cannot be undone. Retrolog does not upload: you will upload " +
    `these files yourself on ${service}'s import page.`;
  const lines = summary.files.map(
    (file) => `${oneLine(file.name)}: ${rowsText(file.rows)}`,
  );
  const room = CONFIRM_LIMITS.message - [...head].length - [...tail].length;
  return {
    title: `Hand over the ${service} import files?`,
    message: `${head}${fittedList(lines, room)}${tail}`,
    confirm: CONFIRM_LABEL,
  };
}

/** The row for a gate entry that is not an object: unknown, never passed. */
const UNREADABLE_GATE = Object.freeze({
  id: "?",
  label: "Unknown gate",
  state: "unknown",
  stateLabel: "Unknown",
  reason: "the reply holds a gate entry that cannot be read",
});

/**
 * One gate entry as a display row.
 * @param {unknown} entry
 */
function gateRow(entry) {
  if (entry === null || typeof entry !== "object") {
    return { ...UNREADABLE_GATE };
  }
  const gate = /** @type {Record<string, any>} */ (entry);
  return {
    id: String(gate.id),
    label: Object.hasOwn(GATE_LABELS, gate.id)
      ? /** @type {Record<string, string>} */ (GATE_LABELS)[gate.id]
      : String(gate.id),
    state: String(gate.state),
    stateLabel: Object.hasOwn(STATE_LABELS, gate.state)
      ? STATE_LABELS[gate.state]
      : "Unknown",
    reason: String(gate.reason ?? ""),
  };
}

/**
 * The gates the reply holds, in its order, as display rows. An entry that is
 * not an object reads as an unknown gate, which never counts as passed.
 * @param {unknown} result the `check-handover` result
 */
export function gateRows(result) {
  const gates = /** @type {{gates?: unknown[]} | null} */ (result)?.gates;
  return (gates ?? []).map(gateRow);
}

/**
 * Whether the round may be handed over: ready, with every gate it holds passed.
 * @param {unknown} result the `check-handover` result
 */
export function canHandOver(result) {
  const rows = gateRows(result);
  const record =
    /** @type {{ready?: unknown, summary?: {files?: unknown}} | null} */ (
      result
    );
  const files = record?.summary?.files;
  if (Array.isArray(files) && files.length === 0) {
    return false;
  }
  return (
    record?.ready === true &&
    rows.length > 0 &&
    rows.every((row) => row.state === "pass")
  );
}
