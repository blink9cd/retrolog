// The readable times: today, yesterday, or a date, in a fixed time zone
// against a fixed clock, and an unreadable value shown as given.
import assert from "node:assert/strict";
import { test } from "node:test";

import { isTime, readableTime, timePhrase } from "../js/when.js";

// 2026-12-16 at 15:00 in New York (UTC-5 in December).
const NOW = Date.parse("2026-12-16T20:00:00Z");
const NEW_YORK = { now: NOW, timeZone: "America/New_York" };

test("a time today reads today, in the clock's time zone", () => {
  assert.equal(
    readableTime("2026-12-16T17:22:56.691Z", NEW_YORK),
    "today at 12:22 PM",
  );
  // Just after local midnight is still today there, though UTC says so too.
  assert.equal(
    readableTime("2026-12-16T05:01:00Z", NEW_YORK),
    "today at 12:01 AM",
  );
});

test("a time yesterday in the time zone reads yesterday", () => {
  // 03:30 UTC on the 16th is 22:30 on the 15th in New York.
  assert.equal(
    readableTime("2026-12-16T03:30:00Z", NEW_YORK),
    "yesterday at 10:30 PM",
  );
});

test("an older time this year reads its month and day", () => {
  assert.equal(
    readableTime("2026-12-14T17:22:00Z", NEW_YORK),
    "Dec 14 at 12:22 PM",
  );
  assert.equal(
    readableTime("2026-01-02T14:05:00Z", NEW_YORK),
    "Jan 2 at 9:05 AM",
  );
});

test("a time in another year reads its year too", () => {
  assert.equal(
    readableTime("2025-12-14T17:22:00Z", NEW_YORK),
    "Dec 14, 2025 at 12:22 PM",
  );
  // A day ahead of the clock is a date, never today or yesterday.
  assert.equal(
    readableTime("2027-01-01T17:00:00Z", NEW_YORK),
    "Jan 1, 2027 at 12:00 PM",
  );
});

test("the time zone decides the day: the same time is today in Tokyo", () => {
  // At 10:00 UTC it is 19:00 on the 16th in Tokyo, 05:00 in New York.
  const now = Date.parse("2026-12-16T10:00:00Z");
  const at = "2026-12-16T03:30:00Z";
  assert.equal(
    readableTime(at, { now, timeZone: "Asia/Tokyo" }),
    "today at 12:30 PM",
  );
  assert.equal(
    readableTime(at, { now, timeZone: "America/New_York" }),
    "yesterday at 10:30 PM",
  );
});

test("a day across a clock change is still yesterday", () => {
  // New York's clocks went back an hour on 2026-11-01.
  const after = {
    now: Date.parse("2026-11-01T23:00:00Z"),
    timeZone: "America/New_York",
  };
  assert.equal(
    readableTime("2026-10-31T15:00:00Z", after),
    "yesterday at 11:00 AM",
  );
});

test("without a time zone the clock reads the local one", () => {
  const text = readableTime("2026-12-16T17:22:56Z", { now: NOW });
  assert.match(text, /^(today|yesterday|Dec \d+) at \d{1,2}:\d{2} [AP]M$/u);
});

test("an unreadable value shows as given", () => {
  for (const value of ["now", "", "2026-13-45T99:00:00Z", "12/16/2026"]) {
    assert.equal(readableTime(value, NEW_YORK), value);
  }
  assert.equal(readableTime(undefined, NEW_YORK), "undefined");
  assert.equal(readableTime(42, NEW_YORK), "42");
  assert.equal(isTime("now"), false);
  assert.equal(isTime("2026-12-16T17:22:56Z"), true);
});

test("timePhrase reads as prose after a verb", () => {
  assert.equal(
    timePhrase("2026-12-16T17:22:56Z", NEW_YORK),
    "today at 12:22 PM",
  );
  assert.equal(
    timePhrase("2026-12-16T03:30:00Z", NEW_YORK),
    "yesterday at 10:30 PM",
  );
  assert.equal(
    timePhrase("2026-12-14T17:22:00Z", NEW_YORK),
    "on Dec 14 at 12:22 PM",
  );
  assert.equal(timePhrase("now", NEW_YORK), "at now");
});
