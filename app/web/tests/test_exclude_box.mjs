// The parse errors the app can settle by excluding a file: app wording, the
// Open Settings button, and Exclude this file with its escaped pattern.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

import { escapeGlob, excludableFiles } from "../js/exclude_box.js";
import {
  actions,
  byId,
  defaultAnswers,
  envelope,
  opened,
  settle,
} from "./dom_helpers.mjs";

const item = (kind, rel_path) => ({ kind, rel_path, line: 0, text: "" });

/** A project opened on Parse, run once with `items`; `saves` records saves. */
async function parsed(items) {
  const saves = [];
  const kinds = {};
  for (const { kind } of items) {
    kinds[kind] = (kinds[kind] ?? 0) + 1;
  }
  const answers = defaultAnswers({
    "run-parse": () =>
      envelope({ outcome: "written-with-items", kinds, items }, 1),
    "save-project": (request) => {
      saves.push(request.project);
      return envelope({ project: request.project });
    },
  });
  const { win, posted } = await opened(answers);
  byId(win, "nav-parse").click();
  byId(win, "run-start").click();
  await settle();
  const buttons = () => [
    ...byId(win, "run-exclude-list").querySelectorAll("button"),
  ];
  return { win, posted, saves, buttons };
}

test("escapeGlob makes every glob character match only itself", () => {
  assert.equal(escapeGlob("23/music.doc"), "23/music.doc");
  assert.equal(escapeGlob("23/a*b?[c]!.doc"), "23/a[*]b[?][[]c]!.doc");
});

test("an escaped name matches itself alone under Python's fnmatchcase", () => {
  const name = "23/Mix [2009]*?.doc";
  const script =
    "import fnmatch,sys;p=sys.argv[1];" +
    "print([fnmatch.fnmatchcase(n,p) for n in sys.argv[2:]])";
  const run = spawnSync(
    "python3",
    ["-I", "-c", script, escapeGlob(name), name, "23/Mix 2xy.doc"],
    { encoding: "utf8", timeout: 30000 },
  );
  assert.equal(run.stdout.trim(), "[True, False]", run.stderr);
});

test("excludableFiles keeps each unmatched or unreadable file once", () => {
  const items = [
    item("no-medium", "23/songs.doc"),
    item("no-medium", "23/songs.doc"),
    item("read-error", "23/broken.docx"),
    item("unrated", "23/books.txt"),
    item("no-medium", ""),
    item("no-medium", undefined),
    // The lists folder itself: excluding it would only hide the failure.
    item("read-error", "."),
    null,
  ];
  assert.deepEqual(excludableFiles({ items }), [
    "23/songs.doc",
    "23/broken.docx",
  ]);
  assert.deepEqual(excludableFiles({}), []);
});

test("parse errors read in the app's words, not the command line's", async () => {
  const { win } = await parsed([
    item("no-medium", "23/songs.doc"),
    item("read-error", "23/broken.docx"),
    item("unrated", "23/books.txt"),
  ]);
  const said = Object.fromEntries(
    [...win.document.querySelectorAll("#run-kinds tbody tr")].map((row) => [
      row.cells[0].textContent,
      row.cells[2].textContent,
    ]),
  );
  assert.match(said["no-medium (error)"], /music list/);
  assert.match(said["no-medium (error)"], /add it to Excludes in Settings/);
  assert.match(said["read-error (error)"], /add it to Excludes in Settings/);
  assert.doesNotMatch(Object.values(said).join(" "), /--/);
  assert.equal(
    said.unrated,
    "Rate it by hand later, or add a rating override.",
  );
});

test("Open Settings beside the files jumps to Excludes", async () => {
  const { win, posted } = await parsed([item("no-medium", "23/songs.doc")]);
  assert.equal(byId(win, "run-exclude").hidden, false);
  byId(win, "run-exclude-settings").click();
  await settle();
  assert.equal(actions(posted).at(-1), "open-settings");
  assert.deepEqual(posted.at(-1).request, { target: "excludes" });
});

test("Exclude this file saves the escaped path once and says so", async () => {
  const { saves, buttons } = await parsed([
    item("no-medium", "23/Mix [2009].doc"),
  ]);
  assert.equal(buttons()[0].textContent, "Exclude this file");
  assert.equal(
    buttons()[0].getAttribute("aria-label"),
    "Exclude this file: 23/Mix [2009].doc",
  );
  buttons()[0].click();
  await settle();
  assert.deepEqual(saves[0].excludes, ["*music*", "23/Mix [[]2009].doc"]);
  assert.equal(buttons()[0].textContent, "Excluded");
  assert.equal(buttons()[0].disabled, true);
  assert.equal(
    buttons()[0].getAttribute("aria-label"),
    "Excluded: 23/Mix [2009].doc",
  );
});

test("a run with nothing to exclude shows no box", async () => {
  const { win } = await parsed([item("unrated", "23/books.txt")]);
  assert.equal(byId(win, "run-exclude").hidden, true);
});
