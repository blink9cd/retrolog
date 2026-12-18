// ESLint flat config. `.mjs` so it is parsed as ESM whatever package.json
// says. The presets resolve from this folder's own node_modules.
import js from "@eslint/js";
import globals from "globals";

// The house rules every file here is held to, browser module or Node suite.
const rules = {
  eqeqeq: "error",
  "prefer-const": "error",
  "no-var": "error",
};

// Text safety: list, review, and report text reaches the DOM through
// textContent only. These are the DOM's ways of parsing a string as markup.
const HTML_SINKS = "/^(innerHTML|outerHTML)$/";
// Every sink by name, the properties and the methods, for the computed forms.
const ANY_SINK =
  "/^(innerHTML|outerHTML|insertAdjacentHTML|createContextualFragment|write|writeln|parseFromString|setHTMLUnsafe)$/";
const textSafety = {
  "no-restricted-syntax": [
    "error",
    {
      selector: `AssignmentExpression > MemberExpression.left[property.name=${HTML_SINKS}]`,
      message: "Set textContent, never innerHTML or outerHTML.",
    },
    {
      // `el["innerHTML"]` and `` el[`innerHTML`] `` reach the same sinks by a
      // string, so any computed access naming one is refused, read or write.
      selector: `MemberExpression[computed=true]:matches([property.value=${ANY_SINK}], [property.quasis.0.value.cooked=${ANY_SINK}])`,
      message: "Name no markup sink by a string; set textContent.",
    },
    {
      // Object.assign(el, { innerHTML }) sets the sink as an assignment would.
      selector: `CallExpression[callee.object.name="Object"][callee.property.name="assign"] > ObjectExpression > Property:matches([key.name=${HTML_SINKS}], [key.value=${HTML_SINKS}])`,
      message: "Set textContent, never innerHTML or outerHTML.",
    },
    {
      selector: `CallExpression[callee.property.name=/^(insertAdjacentHTML|createContextualFragment|writeln|parseFromString|setHTMLUnsafe)$/]`,
      message: "Build nodes and set textContent; never parse text as markup.",
    },
    {
      // `document.write` and every other `write` stay banned, since each can
      // parse markup; only the Clipboard API's `<x>.clipboard.write`, which
      // parses none, is let through, so a report line can be copied.
      // tests/test_eslint_rules.mjs probes both halves.
      selector: `CallExpression[callee.property.name="write"]:not([callee.object.property.name="clipboard"])`,
      message: "Build nodes and set textContent; never parse text as markup.",
    },
  ],
};

export default [
  js.configs.recommended,
  {
    // The page's modules load as <script type="module"> in the app's window,
    // the test mock bridge is written to the same rules, and the dev mock
    // loads beside them in a staged copy.
    files: ["**/*.js"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      globals: globals.browser,
    },
    rules: { ...rules, ...textSafety },
  },
  {
    // Every `.mjs` runs under Node: the `node --test` suites, the Playwright
    // specs and config, the staging script, and this file.
    files: ["**/*.mjs"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      globals: globals.node,
    },
    rules,
  },
  {
    // The browser specs also hand callbacks to page.evaluate, which run in
    // the page, where `window` and `document` are the page's own.
    files: ["tests/e2e/**/*.mjs"],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
];
