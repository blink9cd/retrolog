// token_setup.js: data only, the TMDb token file's setup lines.
//
// Quoted verbatim from retrolog_resolve's companion doc ("The TMDb token");
// tests/test_token_setup.mjs fails when a line here drifts from it. The lines
// name the default token file by its `~` form, as the doc does, and type the
// token at a hidden prompt: the page never sees a token value or an expanded
// path, and the backend's `token-status` judges the file by `stat` alone.

/** Create the token file once, readable by its owner only. */
export const SETUP_LINES = Object.freeze([
  "mkdir -p ~/.config/retrolog",
  "( umask 077 && printf 'TMDb read token: ' && read -rs t && printf 'RETROLOG_TMDB_TOKEN=%s\\n' \"$t\" > ~/.config/retrolog/tmdb.env ); echo",
]);

/** Restrict a token file that exists, or that an editor wrote. */
export const CHMOD_LINE = "chmod 600 ~/.config/retrolog/tmdb.env";
