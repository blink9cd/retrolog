// when.js: a backend time (an ISO 8601 string) as words a person reads.
//
// Pure: the clock is a parameter, `{now, timeZone}`, so a test fixes both;
// the page passes its own `now` and no time zone, which is the machine's
// local one. A time today reads "today at 12:22 PM", yesterday "yesterday at
// 12:22 PM", and any other "Dec 14 at 12:22 PM", with the year when it is not
// the clock's year. "Today" is the calendar day in that time zone, not the
// last 24 hours. A value that is not an ISO time is shown as given.

/** The words are English, whatever the machine's locale. */
const LOCALE = "en-US";

/** Milliseconds in a day, for counting calendar days between two dates. */
const DAY_MS = 86_400_000;

/** The short month names, January first. */
const MONTHS = Object.freeze([
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
]);

/** An ISO date and time: the date, a `T`, then at least the hour. */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}/u;

/**
 * @typedef {{now: number, timeZone?: string}} Clock
 * @typedef {{year: number, month: number, day: number, time: string}} Parts
 */

/**
 * The parts of `ms` the words need, in `timeZone` (local when undefined).
 * The time is built from its parts, since Intl puts a narrow no-break space
 * before AM or PM.
 * @param {number} ms
 * @param {string | undefined} timeZone
 * @returns {Parts}
 */
function partsOf(ms, timeZone) {
  const format = new Intl.DateTimeFormat(LOCALE, {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
  /** @type {Record<string, string>} */
  const part = {};
  for (const { type, value } of format.formatToParts(ms)) {
    part[type] = value;
  }
  return {
    year: Number(part.year),
    month: Number(part.month),
    day: Number(part.day),
    time: `${part.hour}:${part.minute} ${part.dayPeriod.toUpperCase()}`,
  };
}

/**
 * Whole calendar days from `then` to `now`, both read in the same zone.
 * @param {Parts} then
 * @param {Parts} now
 */
function daysBetween(then, now) {
  /** @param {Parts} parts */
  const day = (parts) => Date.UTC(parts.year, parts.month - 1, parts.day);
  return Math.round((day(now) - day(then)) / DAY_MS);
}

/**
 * The milliseconds `value` names, or null when it is not an ISO time.
 * @param {unknown} value
 */
function parseTime(value) {
  if (typeof value !== "string" || !ISO_TIME.test(value)) {
    return null;
  }
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Whether `value` is an ISO time the words can name.
 * @param {unknown} value
 */
export function isTime(value) {
  return parseTime(value) !== null;
}

/**
 * `value` as words: "today at 12:22 PM", "yesterday at 12:22 PM", "Dec 14 at
 * 12:22 PM", or "Dec 14, 2025 at 12:22 PM"; as given when it is no time.
 * @param {unknown} value
 * @param {Clock} clock
 */
export function readableTime(value, clock) {
  const ms = parseTime(value);
  if (ms === null) {
    return String(value);
  }
  const then = partsOf(ms, clock.timeZone);
  const now = partsOf(clock.now, clock.timeZone);
  const days = daysBetween(then, now);
  if (days === 0) {
    return `today at ${then.time}`;
  }
  if (days === 1) {
    return `yesterday at ${then.time}`;
  }
  const year = then.year === now.year ? "" : `, ${then.year}`;
  return `${MONTHS[then.month - 1]} ${then.day}${year} at ${then.time}`;
}

/**
 * `value` as words that follow a verb: "today at ...", "yesterday at ...",
 * "on Dec 14 at ...", or "at <value>" when it is no time.
 * @param {unknown} value
 * @param {Clock} clock
 */
export function timePhrase(value, clock) {
  const text = readableTime(value, clock);
  if (!isTime(value)) {
    return `at ${text}`;
  }
  return /^(today|yesterday) /u.test(text) ? text : `on ${text}`;
}
