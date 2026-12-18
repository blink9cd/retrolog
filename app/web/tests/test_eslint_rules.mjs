// The page's text-safety lint rule, probed: it still bans the DOM's markup
// sinks while it lets the clipboard's own `write` through.
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { ESLint } from "eslint";

const web = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The text-safety messages ESLint gives `code`, linted as a page module. */
async function sinkFindings(code) {
  const eslint = new ESLint({ cwd: web });
  const [result] = await eslint.lintText(code, {
    filePath: join(web, "js", "probe.js"),
  });
  return result.messages.filter(
    (message) => message.ruleId === "no-restricted-syntax",
  );
}

test("every markup sink is refused", async () => {
  for (const code of [
    "document.write('x');\n",
    "document.writeln('x');\n",
    "el.innerHTML = 'x';\n",
    "el.outerHTML = 'x';\n",
    "el.insertAdjacentHTML('beforeend', 'x');\n",
    "new DOMParser().parseFromString('x', 'text/html');\n",
    "document.createRange().createContextualFragment('x');\n",
    "el.setHTMLUnsafe('x');\n",
  ]) {
    assert.equal((await sinkFindings(code)).length, 1, code);
  }
});

test("a sink reached by computed member access is refused", async () => {
  for (const code of [
    "el['innerHTML'] = 'x';\n",
    'el["outerHTML"] = "x";\n',
    "el[`innerHTML`] = 'x';\n",
    "el['insertAdjacentHTML']('beforeend', 'x');\n",
    "document['write']('x');\n",
  ]) {
    assert.equal((await sinkFindings(code)).length, 1, code);
  }
});

test("Object.assign with a sink key is refused", async () => {
  for (const code of [
    "Object.assign(el, { innerHTML: 'x' });\n",
    "Object.assign(el, { 'outerHTML': 'x' });\n",
    "Object.assign(el, { ['innerHTML']: 'x' });\n",
  ]) {
    assert.equal((await sinkFindings(code)).length, 1, code);
  }
});

test("plain computed access and Object.assign stay allowed", async () => {
  const code =
    "el['textContent'] = 'x';\nconst k = 'a';\nel[k] = 1;\n" +
    "Object.assign(el, { textContent: 'x' });\n";
  assert.deepEqual(await sinkFindings(code), []);
});

test("the clipboard's own write is allowed", async () => {
  const code = "navigator.clipboard.write([]);\nnav.clipboard.write([]);\n";
  assert.deepEqual(await sinkFindings(code), []);
});
