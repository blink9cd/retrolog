// The token setup lines are quoted verbatim from retrolog_resolve's doc, and
// name the token file only by its `~` form.
import assert from "node:assert/strict";
import test from "node:test";

import { CHMOD_LINE, SETUP_LINES } from "../js/token_setup.js";
import { toolDoc } from "./fixtures.mjs";

const doc = toolDoc("retrolog_resolve");

/** The doc's section on the token file, up to the next heading. */
function tokenSection() {
  const start = doc.indexOf("### The TMDb token");
  assert.ok(start >= 0, "the doc has its token section");
  const end = doc.indexOf("\n#", start + 1);
  return doc.slice(start, end);
}

test("every setup line is a line of the doc's token section", () => {
  const lines = tokenSection().split("\n");
  for (const line of SETUP_LINES) {
    assert.ok(lines.includes(line), line);
  }
});

test("the chmod line is the doc's own", () => {
  assert.ok(tokenSection().includes(`\`${CHMOD_LINE}\``));
});

test("no line holds an expanded home path or a token value", () => {
  for (const line of [...SETUP_LINES, CHMOD_LINE]) {
    assert.doesNotMatch(line, /\/(Users|home)\//);
    assert.doesNotMatch(line, /RETROLOG_TMDB_TOKEN=[^%]/);
  }
});
