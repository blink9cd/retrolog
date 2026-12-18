// Stale marking: which recorded stages an input change or a later upstream run outdates.
import assert from "node:assert/strict";
import test from "node:test";

import { INPUT_FILE, STAGES, UPSTREAM, staleStages } from "../js/stages.js";

const RULES = "a".repeat(64);
const OVERRIDES = "b".repeat(64);
const EXPORT = "c".repeat(64);

/** A stage record run at `at` against `inputs`. */
function ran(at, inputs = null) {
  return { outcome: "clean", at, inputs };
}

/** A project whose every stage ran in order against the current inputs. */
function freshProject() {
  return {
    schema: 1,
    inputs: {
      "rules.toml": RULES,
      "overrides.toml": OVERRIDES,
      "export.toml": EXPORT,
    },
    stages: {
      survey: ran("2026-12-15T09:00:00Z"),
      parse: ran("2026-12-15T10:00:00Z", RULES),
      "resolve-film": ran("2026-12-15T11:00:00Z", OVERRIDES),
      "resolve-book": ran("2026-12-15T11:30:00Z", OVERRIDES),
      "export-letterboxd": ran("2026-12-15T12:00:00Z", EXPORT),
      "export-goodreads": ran("2026-12-15T12:30:00Z", EXPORT),
    },
  };
}

test("the stage names, their input files and their upstreams", () => {
  assert.deepEqual(STAGES, [
    "survey",
    "parse",
    "resolve-film",
    "resolve-book",
    "export-letterboxd",
    "export-goodreads",
  ]);
  assert.deepEqual(INPUT_FILE, {
    parse: "rules.toml",
    "resolve-film": "overrides.toml",
    "resolve-book": "overrides.toml",
    "export-letterboxd": "export.toml",
    "export-goodreads": "export.toml",
  });
  assert.deepEqual(UPSTREAM, {
    "resolve-film": "parse",
    "resolve-book": "parse",
    "export-letterboxd": "resolve-film",
    "export-goodreads": "resolve-book",
  });
});

test("a project run in order against its current inputs has nothing stale", () => {
  assert.deepEqual(staleStages(freshProject()), new Set());
});

test("a project with no stages, or none at all, has nothing stale", () => {
  assert.deepEqual(staleStages({ schema: 1 }), new Set());
  assert.deepEqual(staleStages(null), new Set());
  assert.deepEqual(staleStages({ stages: [] }), new Set());
});

test("a saved rules.toml outdates parse and everything after it", () => {
  const project = freshProject();
  project.inputs["rules.toml"] = "d".repeat(64);
  assert.deepEqual(
    staleStages(project),
    new Set([
      "parse",
      "resolve-film",
      "resolve-book",
      "export-letterboxd",
      "export-goodreads",
    ]),
  );
});

test("an appended override outdates both resolves and their exports", () => {
  const project = freshProject();
  project.inputs["overrides.toml"] = "e".repeat(64);
  assert.deepEqual(
    staleStages(project),
    new Set([
      "resolve-film",
      "resolve-book",
      "export-letterboxd",
      "export-goodreads",
    ]),
  );
});

test("the first override written outdates a resolve run with none", () => {
  const project = freshProject();
  project.stages["resolve-film"].inputs = null;
  project.stages["resolve-book"].inputs = null;
  project.inputs["overrides.toml"] = null;
  assert.deepEqual(staleStages(project), new Set());
  project.inputs["overrides.toml"] = OVERRIDES;
  assert.ok(staleStages(project).has("resolve-film"));
});

test("a saved export.toml outdates only the exports", () => {
  const project = freshProject();
  project.inputs["export.toml"] = "f".repeat(64);
  assert.deepEqual(
    staleStages(project),
    new Set(["export-letterboxd", "export-goodreads"]),
  );
});

test("an upstream run after a stage outdates it and what follows", () => {
  const project = freshProject();
  project.stages["resolve-book"].at = "2026-12-16T08:00:00Z";
  assert.deepEqual(staleStages(project), new Set(["export-goodreads"]));
  project.stages.parse.at = "2026-12-17T08:00:00Z";
  assert.deepEqual(
    staleStages(project),
    new Set([
      "resolve-film",
      "resolve-book",
      "export-letterboxd",
      "export-goodreads",
    ]),
  );
});

test("an input the project does not report is not judged", () => {
  const project = freshProject();
  delete project.inputs["rules.toml"];
  project.stages.parse.inputs = "0".repeat(64);
  assert.deepEqual(staleStages(project), new Set());
  delete project.inputs;
  assert.deepEqual(staleStages(project), new Set());
});

test("a stage never run is not stale, nor does it outdate what follows", () => {
  const project = freshProject();
  delete project.stages.parse;
  delete project.stages["export-goodreads"];
  project.inputs["rules.toml"] = "9".repeat(64);
  project.inputs["export.toml"] = "8".repeat(64);
  assert.deepEqual(staleStages(project), new Set(["export-letterboxd"]));
});

test("an unreadable time is never read as later", () => {
  const project = freshProject();
  project.stages.parse.at = "not a time";
  project.stages["resolve-film"].at = 7;
  assert.deepEqual(staleStages(project), new Set());
});

test("a stage the page does not know is ignored", () => {
  const project = freshProject();
  project.stages.restore = ran("2026-12-20T00:00:00Z", "x");
  assert.deepEqual(staleStages(project), new Set());
});
