/**
 * Drift guard: run_view.js knows the backend's token refusal by its first
 * words, so this reads them from rl_runs.py's source and fails when either
 * side is reworded without the other.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { TOKEN_REFUSAL, isTokenRefusal } from "../js/run_view.js";

const RL_RUNS = new URL("../../rl_app/src/rl_runs.py", import.meta.url);

/** The literal text before `{_TOKEN_FILE}` in the refusal's f-string. */
function backendPrefix() {
  const source = readFileSync(RL_RUNS, "utf8");
  const found = /f"(resolve's film run [^"{]*)\{_TOKEN_FILE\}/.exec(source);
  assert.ok(found, "rl_runs.py no longer holds the film token refusal");
  return found[1];
}

test("run_view's token refusal prefix matches rl_runs.py's refusal", () => {
  const prefix = backendPrefix();
  assert.equal(TOKEN_REFUSAL, prefix);
  assert.equal(
    isTokenRefusal(`${prefix}~/.config/retrolog/tmdb.env: no file.\n`),
    true,
  );
});
