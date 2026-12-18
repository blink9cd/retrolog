// The entry point and the shipped page's head: what loads, and under which policy.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

import { startApp } from "../js/app.js";
import { loadPage } from "./dom_helpers.mjs";
import { APP, PROJECT } from "./fixtures.mjs";

/** The bundle paths the app's manifest ships from outside web/ (web_extra). */
function webExtra() {
  const manifest = JSON.parse(
    readFileSync(`${APP}/retrolog.page-app.json`, "utf8"),
  );
  return manifest.web_extra;
}

/** The review tool's scripts, in the order it inlines them (`_SCRIPTS`). */
function reviewScriptOrder() {
  const source = readFileSync(
    `${PROJECT}/retrolog_review/retrolog_review.py`,
    "utf8",
  );
  const tuple = /^_SCRIPTS = \(([^)]*)\)/m.exec(source)[1];
  return [...tuple.matchAll(/"([^"]+)"/g)].map(([, name]) => name);
}

test("main.js starts the controller on the page it is loaded into", async () => {
  const win = loadPage();
  globalThis.window = win;
  globalThis.document = win.document;
  try {
    await import("../js/main.js");
  } finally {
    delete globalThis.window;
    delete globalThis.document;
  }
  // jsdom has no shell, so the controller reports the missing bridge.
  assert.equal(
    win.document.getElementById("notice-headline").textContent,
    "The app's backend isn't connected.",
  );
  assert.match(
    win.document.getElementById("notice-detail").textContent,
    /inside the Retrolog app/,
  );
  assert.ok(
    win.document.getElementById("notice").classList.contains("notice-warning"),
  );
});

test("without the shell the controller is null and the page stays inert", () => {
  const win = loadPage();
  assert.equal(startApp(win.document, win), null);
  assert.ok(win.document.getElementById("workspace").hasAttribute("inert"));
});

// base-uri and form-action do not fall back to default-src, so they are named.
test("the page loads the review scripts, then its own module, under the page's CSP", () => {
  const doc = loadPage().document;
  const csp = doc.querySelector('meta[http-equiv="Content-Security-Policy"]');
  assert.equal(
    csp.getAttribute("content"),
    "default-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'",
  );
  const scripts = [...doc.querySelectorAll("script")].map((s) => [
    s.type,
    s.getAttribute("src"),
    s.defer,
  ]);
  // The three classic scripts, deferred so they run after parsing and before
  // the module, in the review tool's own order, each one the manifest ships.
  const vendor = reviewScriptOrder().map((name) => [
    "",
    `vendor/${name}`,
    true,
  ]);
  assert.deepEqual(scripts, [...vendor, ["module", "js/main.js", false]]);
  for (const [, src] of vendor) {
    assert.ok(Object.hasOwn(webExtra(), src), src);
  }
});

// The app bundles index.html, css/, and js/, and the manifest's web_extra
// files, so the page may name nothing else (dev/ and tests/ above all).
test("the shipped page names only bundled or data: resources", () => {
  const doc = loadPage().document;
  const refs = [...doc.querySelectorAll("[src], [href]")].map(
    (el) => el.getAttribute("src") ?? el.getAttribute("href"),
  );
  assert.ok(refs.length > 0);
  const extra = webExtra();
  for (const ref of refs) {
    assert.ok(
      /^(css\/|js\/|data:)/.test(ref) || Object.hasOwn(extra, ref),
      ref,
    );
  }
});

test("every module imports only a sibling module in js/", () => {
  const folder = new URL("../js/", import.meta.url);
  const specifier =
    /(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+)["']([^"']+)["']/gm;
  let checked = 0;
  for (const name of readdirSync(folder).filter((f) => f.endsWith(".js"))) {
    const source = readFileSync(new URL(name, folder), "utf8");
    for (const [, target] of source.matchAll(specifier)) {
      assert.match(target, /^\.\/[^/]+\.js$/, `${name} imports ${target}`);
      checked += 1;
    }
  }
  assert.ok(checked > 0);
});

test("the sidebar has a row for every stage the backend records", async () => {
  const { STAGES } = await import("../js/stages.js");
  const doc = loadPage().document;
  for (const stage of STAGES) {
    const row = doc.getElementById(`nav-${stage}`);
    assert.ok(row?.querySelector(".stage-state"), stage);
    assert.ok(row.querySelector(".stale-mark"), stage);
  }
});
