// Gate display text and the native confirm the handover posts.
import assert from "node:assert/strict";
import test from "node:test";

import { createBridge } from "../js/bridge.js";
import {
  CONFIRM_LABEL,
  CONFIRM_LIMITS,
  GATE_LABELS,
  canHandOver,
  confirmMessage,
  cutLine,
  gateRows,
  handoverDate,
  serviceName,
} from "../js/gates.js";
import { kitConfirm, reply } from "./fixtures.mjs";
import {
  CONFIRM_LIMITS as SHELL_LIMITS,
  confirmRefusal,
  createMockShell,
} from "./mock_bridge.js";

const READY = reply("check-handover-ready").reply.result;
const TODO = reply("check-handover-todo").reply.result;
const UNDONE =
  "The upload cannot be undone. Retrolog does not upload: you will upload these files yourself on";

/** A summary of `count` files named with `width` characters each. */
function manyFiles(count, width = 40) {
  const files = Array.from({ length: count }, (_, index) => ({
    name: `${String(index).padStart(width - 4, "x")}.csv`,
    rows: 10,
  }));
  return { service: "letterboxd", files, rows: count * 10 };
}

test("the limits are the kit's K2 limits", () => {
  assert.deepEqual(CONFIRM_LIMITS, SHELL_LIMITS);
  assert.deepEqual(CONFIRM_LIMITS, { title: 120, message: 2000, confirm: 40 });
});

test("serviceName gives the site's own name, or refuses", () => {
  assert.equal(serviceName("letterboxd"), "Letterboxd");
  assert.equal(serviceName("goodreads"), "Goodreads");
  assert.throws(() => serviceName("imdb"), RangeError);
  assert.throws(() => serviceName("constructor"), RangeError);
});

test("the ready Goodreads round's confirm, in the spec's words", () => {
  const confirm = confirmMessage(READY.summary, READY.handed_over);
  assert.deepEqual(confirm, {
    title: "Hand over the Goodreads import files?",
    message:
      "goodreads-001.csv: 9 rows\n" +
      "Total: 9 rows\n\n" +
      `${UNDONE} Goodreads's import page.`,
    confirm: "Hand Over Files",
  });
  assert.equal(CONFIRM_LABEL, "Hand Over Files");
  // The kit's sample confirm starts the same way.
  const sample = kitConfirm().request;
  assert.equal(confirm.title, sample.title);
  assert.equal(confirm.confirm, sample.confirm);
  assert.ok(confirm.message.startsWith(sample.message.split("\n")[0]));
});

test("a Letterboxd round names every file, a one-row file singular", () => {
  const summary = {
    service: "letterboxd",
    files: [...TODO.summary.files, { name: "letterboxd-003.csv", rows: 1 }],
    rows: 8,
  };
  const { title, message } = confirmMessage(summary, null);
  assert.equal(title, "Hand over the Letterboxd import files?");
  assert.equal(
    message,
    "letterboxd-001.csv: 4 rows\n" +
      "letterboxd-002.csv: 3 rows\n" +
      "letterboxd-003.csv: 1 row\n" +
      "Total: 8 rows\n\n" +
      `${UNDONE} Letterboxd's import page.`,
  );
});

test("an already handed-over round says so first, with the record's date", () => {
  const record = {
    service: "goodreads",
    round: "round-002",
    at: "2026-12-20T18:04:11Z",
    files: [],
  };
  const { message } = confirmMessage(READY.summary, record);
  assert.ok(
    message.startsWith(
      "These files were already handed over on 2026-12-20.\n\ngoodreads-001.csv: 9 rows\n",
    ),
  );
});

test("handoverDate reads a record's date, or none", () => {
  assert.equal(handoverDate(null), null);
  assert.equal(handoverDate(undefined), null);
  assert.equal(handoverDate({ at: "2026-12-20T18:04:11Z" }), "2026-12-20");
  // The handed_over shape is a record; anything else names no date.
  assert.equal(handoverDate("2026-12-20"), "an earlier date");
  assert.equal(handoverDate({ at: "yesterday" }), "yesterday");
  assert.equal(handoverDate({}), "an earlier date");
  assert.equal(handoverDate({ at: "" }), "an earlier date");
});

test("a round with no files is refused, not confirmed", () => {
  for (const files of [[], undefined, "letterboxd-001.csv"]) {
    assert.throws(
      () => confirmMessage({ service: "letterboxd", files, rows: 0 }, null),
      RangeError,
    );
  }
});

test("a total of one row is singular too", () => {
  const summary = {
    service: "goodreads",
    files: [{ name: "g.csv", rows: 1 }],
    rows: 1,
  };
  assert.ok(confirmMessage(summary, null).message.includes("Total: 1 row\n"));
});

test("a long file list stops where the message would pass 2000, and says how many more", () => {
  const summary = manyFiles(300);
  const { message } = confirmMessage(summary, { at: "2026-12-20T00:00:00Z" });
  assert.ok([...message].length <= 2000, `${[...message].length}`);
  const listed = message
    .split("\n")
    .filter((line) => line.endsWith(": 10 rows"));
  const more = /\nand (\d+) more files\n/u.exec(message);
  assert.ok(more, message.slice(-300));
  assert.equal(listed.length + Number(more[1]), 300);
  assert.ok(listed.length > 10);
  assert.ok(message.includes("Total: 3000 rows\n\n"));
  assert.ok(message.endsWith("Letterboxd's import page."));
  // One more file listed would not have fit.
  const oneMore = `${summary.files[listed.length].name}: 10 rows\n`;
  assert.ok([...message].length + oneMore.length > 2000);
});

test("a list that just fits is listed whole, with no 'more' line", () => {
  const whole = confirmMessage(manyFiles(10), null).message;
  assert.ok(!whole.includes("more file"));
  assert.equal(
    whole.split("\n").filter((l) => l.endsWith(": 10 rows")).length,
    10,
  );
});

test("one file too long to list is counted, singular", () => {
  const summary = {
    service: "goodreads",
    files: [{ name: `${"n".repeat(2500)}.csv`, rows: 5 }],
    rows: 5,
  };
  const { message } = confirmMessage(summary, null);
  assert.ok(message.startsWith("and 1 more file\nTotal: 5 rows\n\n"));
  assert.ok([...message].length <= 2000);
});

test("a control character in a file name never reaches the sheet", () => {
  const summary = {
    service: "goodreads",
    files: [{ name: "bad\nname\u0007.csv", rows: 2 }],
    rows: 2,
  };
  const confirm = confirmMessage(summary, { at: "2026-12-20\u0000" });
  assert.ok(
    confirm.message.startsWith(
      "These files were already handed over on 2026-12-20.\n",
    ),
  );
  assert.ok(confirm.message.includes("bad�name�.csv: 2 rows\n"));
  assert.equal(confirmRefusal(confirm), null);
});

test("a format character in a file name or date never reaches the sheet", () => {
  // Zero-width, bidirectional marks, an override and an isolate: each can hide or
  // reorder the words, so each is replaced as a control character is.
  const hidden = [
    "\u200b",
    "\u200f",
    "\u202a",
    "\u202e",
    "\u2066",
    "\u2069",
    "\ufeff",
  ];
  const summary = {
    service: "letterboxd",
    files: [{ name: `a${hidden.join("")}b.csv`, rows: 1 }],
    rows: 1,
  };
  const confirm = confirmMessage(summary, { at: "2026\u202e-12-20" });
  assert.ok(
    confirm.message.includes(`a${"\ufffd".repeat(hidden.length)}b.csv`),
  );
  assert.ok(confirm.message.includes("on 2026\ufffd-12-20."));
  assert.equal(/\p{Cf}/u.test(confirm.message), false);
  assert.equal(confirmRefusal(confirm), null);
});

test("the mock refuses a format character as the shell does", async () => {
  const shell = createMockShell();
  const bridge = createBridge(shell.post, () => {});
  shell.connect(bridge.receive);
  for (const words of [
    { title: "t\u202e", message: "m", confirm: "c" },
    { title: "t", message: "m\u200b", confirm: "c" },
    { title: "t", message: "m", confirm: "c\u2066" },
  ]) {
    await assert.rejects(bridge.call("confirm", words));
  }
  assert.equal(shell.sheets.length, 0);
});

test("every confirm built is one the shell shows, and the answer comes back", async () => {
  const shell = createMockShell();
  const bridge = createBridge(shell.post, () => {});
  shell.connect(bridge.receive);
  shell.answerConfirm(true);
  for (const summary of [READY.summary, TODO.summary, manyFiles(400, 60)]) {
    const answer = await bridge.call(
      "confirm",
      confirmMessage(summary, { at: "2026-12-20T00:00:00Z" }),
    );
    assert.deepEqual(answer, { confirmed: true });
  }
  assert.equal(shell.sheets.length, 3);
  // And the mock does refuse what the shell refuses.
  await assert.rejects(
    bridge.call("confirm", {
      title: "t",
      message: "x".repeat(2001),
      confirm: "c",
    }),
    { kind: "native" },
  );
});

test("gate labels cover G1 to G6", () => {
  assert.deepEqual(Object.keys(GATE_LABELS), [
    "G1",
    "G2",
    "G3",
    "G4",
    "G5",
    "G6",
  ]);
});

test("gateRows shows only the gates the reply holds: no G5 for Goodreads", () => {
  const rows = gateRows(READY);
  assert.deepEqual(
    rows.map((row) => row.id),
    ["G1", "G2", "G3", "G4", "G6"],
  );
  assert.deepEqual(rows[4], {
    id: "G6",
    label: GATE_LABELS.G6,
    state: "pass",
    stateLabel: "Passed",
    reason: "",
  });
});

test("gateRows shows a todo with its reason, and no G6 for Letterboxd", () => {
  const rows = gateRows(TODO);
  assert.deepEqual(
    rows.map((row) => row.id),
    ["G1", "G2", "G3", "G4", "G5"],
  );
  assert.equal(rows[3].stateLabel, "To do");
  assert.equal(rows[3].reason, "tick needed for this account export");
});

test("gateRows labels a failure, and an unknown gate or state as such", () => {
  const rows = gateRows({
    gates: [
      { id: "G3", state: "fail", reason: "letterboxd-001.csv changed" },
      { id: "G9", state: "maybe" },
    ],
  });
  assert.equal(rows[0].stateLabel, "Failed");
  assert.equal(rows[0].reason, "letterboxd-001.csv changed");
  assert.deepEqual(rows[1], {
    id: "G9",
    label: "G9",
    state: "maybe",
    stateLabel: "Unknown",
    reason: "",
  });
  assert.deepEqual(gateRows({}), []);
  assert.deepEqual(gateRows(null), []);
});

test("canHandOver needs ready and every present gate passed", () => {
  assert.equal(canHandOver(READY), true);
  assert.equal(canHandOver(TODO), false);
  assert.equal(canHandOver({ ...READY, ready: false }), false);
  assert.equal(
    canHandOver({
      ...READY,
      gates: [...READY.gates, { id: "G5", state: "todo" }],
    }),
    false,
  );
  assert.equal(canHandOver({ ready: true, gates: [] }), false);
  assert.equal(canHandOver(null), false);
});

test("a gate entry that is not an object is an unknown gate, never passed", () => {
  for (const entry of [null, "G1", 7]) {
    const result = { ...READY, gates: [...READY.gates, entry] };
    assert.deepEqual(gateRows(result).at(-1), {
      id: "?",
      label: "Unknown gate",
      state: "unknown",
      stateLabel: "Unknown",
      reason: "the reply holds a gate entry that cannot be read",
    });
    assert.equal(canHandOver(result), false);
  }
});

test("a cut file list says so in the confirm, naming the whole file", () => {
  const summary = {
    ...READY.summary,
    truncated: true,
    whole: "export/goodreads/round-001/round.json",
  };
  const request = confirmMessage(summary, null);
  assert.match(
    request.message,
    /\nThis list was cut to fit: every file is listed in export\/goodreads\/round-001\/round\.json\.\nTotal: 9 rows/,
  );
  assert.equal(confirmRefusal(request), null);
  // A long or odd whole-file name is cut to one line within the limits.
  const odd = { ...summary, whole: `a\u0007${"b".repeat(4000)}` };
  const capped = confirmMessage({ ...manyFiles(400), ...odd }, null);
  assert.equal(confirmRefusal(capped), null);
  assert.match(capped.message, /listed in a�b+\./);
});

test("a whole list, or a cut one naming no file, adds no cut line", () => {
  assert.equal(cutLine(READY.summary), "");
  assert.equal(cutLine({ truncated: true, whole: null }), "");
  assert.equal(cutLine({ truncated: "yes", whole: "round.json" }), "");
});
