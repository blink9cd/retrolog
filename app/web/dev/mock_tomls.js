// mock_tomls.js: the dev mock's TOML validation and broken-TOML run refusal
// helpers, for browser checks only.
//
// Never shipped. `dev/stage.mjs` loads it as a classic script ahead of
// `dev/mock_bridge.js`, which calls `window.mockTomlParts(kit)` once and adds
// the handlers it returns to its own table, keeping the mock's core concise.
//
// One behavior is the mock's own, not the backend's: its TOML "loader" refuses
// only an assignment whose key is `split_marker` or starts with `unknown_`
// (with the message the real loader gives the fixture's unknown key).
(() => {
  /** The mock loader's refusal for `text`, or null; see the file comment. */
  function loaderError(text) {
    let table = "";
    for (const line of text.split("\n")) {
      const header = /^\s*\[+([^\]]+)\]+/.exec(line);
      if (header) {
        table = header[1].trim();
        continue;
      }
      const key = /^\s*([A-Za-z0-9_]+)\s*=/.exec(line)?.[1];
      if (key === "split_marker" || key?.startsWith("unknown_")) {
        return `${table}: unknown key '${key}'`;
      }
    }
    return null;
  }

  window.mockTomlParts = ({ envelope }) => {
    async function validateToml(request) {
      const error = loaderError(request.text);
      const ok = error === null;
      const report = ok ? `${request.name}.toml is valid\n` : `${error}\n`;
      return envelope("validate-toml", { ok, error }, ok ? 0 : 2, report);
    }

    return {
      "validate-toml": validateToml,
    };
  };

  /**
   * Build a pre-run broken-TOML refusal envelope when `state.brokenToml[file]`
   * is set, or null when the file has no simulated error.
   */
  window.mockBrokenTomlReply = (
    action,
    file,
    state,
    entry,
    projectResult,
    envelope,
  ) => {
    const error = state.brokenToml?.[file];
    if (typeof error !== "string" || error === "") {
      return null;
    }
    const result = {
      exit: 2,
      outcome: "refused",
      toml_error: { file, error },
      ...projectResult(entry),
    };
    return envelope(action, result, 2, `${file}: ${error}\n`);
  };
})();
