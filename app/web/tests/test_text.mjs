// The page's small text helpers.
import assert from "node:assert/strict";
import test from "node:test";

import { firstLine, folderName, formatElapsed } from "../js/text.js";

test("firstLine is the first non-blank line, trimmed", () => {
  assert.equal(firstLine("\n  tool: refused  \nmore\n"), "tool: refused");
  assert.equal(firstLine("\n \n"), "");
  assert.equal(firstLine(undefined), "");
});

test("folderName is a path's last part, or the path when it has none", () => {
  assert.equal(folderName("/projects/My Project/"), "My Project");
  assert.equal(folderName("/"), "/");
});

test("formatElapsed writes minutes and two-digit seconds", () => {
  assert.equal(formatElapsed(0), "0:00");
  assert.equal(formatElapsed(65_999), "1:05");
  assert.equal(formatElapsed(-5), "0:00");
});
