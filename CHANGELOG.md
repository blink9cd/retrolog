# Changelog

## 0.5.2 - 2026-12-29

### Fixed

- `app`: active `run-probe` and `run-restore` jobs can now be canceled from Stop, project
  switches, Close, and service switches; `review_page_line` guards against double-clicks and
  stale view switches during `run-review-page`; `review_pane.apply` still calls `afterApply`
  when switching mediums within the same project; `run_view` guards the TMDb token-sheet
  callback against project resets; `config_schema` removes quoted dotted TOML keys via
  structured segment paths; and `config_editor` updates its heading on `read-config` errors.
- `rl_app`: backend file reads now verify regular files with `O_NONBLOCK` (`rl_files`),
  `review-save` with `merge = true` locks a sibling lock file and refuses corrupt, oversized,
  non-regular, or mismatched saved-answers files instead of wiping other pages, `read-config`
  bounds returned error strings, `read-export-review` truncates oversized single entries
  instead of returning an empty page, and `rl_tools` verifies `retrolog_bootstrap.__file__`.
- `retrolog_resolve` and `retrolog_export`: wrapped `DictReader` in `csv_field_limit()` so
  CSV cells past 131,072 characters load cleanly.
- `retrolog_survey`: `_write_images` checks for Windows directory junctions alongside
  symlinks, `compare_converters` reports a missing `textutil` binary as `absent`,
  `default_soffice_candidates` includes Windows Program Files paths, `_unreadable_dir_entry`
  handles `exc.filename is None`, and `survey_lines` recognizes common BMP rating symbols.
- `retrolog_parse`, `retrolog_resolve`, `retrolog_export`, `retrolog_review`, and `rl_app`:
  schema version checks now reject float `1.0`, `parse_rules` matches glyph font names
  case-insensitively, `retrolog_init` caps `--timeout` at 3600 seconds, `retrolog_review`
  flushes and fsyncs before hard-linking new files, rejects NUL in review titles, and gives
  Blob download URLs a 10-second revocation window.

## 0.5.1 - 2026-12-26

### Fixed

- `app`: `inspectReview` now tracks a monotonic request ID so overlapping `read-export-review`
  replies cannot overwrite newer pages, and `runProbe` explicitly distinguishes exit `1`
  (missing or unknown films) from unexpected non-zero exits.

## 0.5.0 - 2026-12-26

### Added

- `app`: full GUI/CLI parity controls in the macOS app, including the separate **Settings**
  window (`Cmd-,`, synced via `open-settings` and `sync-window`), native TMDb secret sheet
  (`secret-status` and `open-secret-sheet`, owner-only `0600`/`0400`, symlink-rejecting),
  guided TOML editors for `rules.toml`, `overrides.toml`, and `export.toml` (`read-config`
  and `save-config` with loader validation, unknown-key cleanup, and comment/field-loss
  warnings), pipeline settings controls (`--no-convert`, `--max-file-mb`, `RETROLOG_CONTACT`,
  and per-tool `--timeout`), **Preflight / Doctor** (`doctor` / `doctor_action`), pre-run
  TOML validation (`toml_error` with **Open in Editor**), in-app recovery (`recover-project`
  with `clear-stale-ticks` and `move-handovers-aside`), in-app review pagination
  (`review-load` `page`/`page_size`/`pagination`, `review-save` `merge`, `review-apply`
  `from_saved`, and multi-page Forget confirmation), `run-review-page`, Export round review
  inspection (`read-export-review` plus preview entries in `run-export`), confirmation-gated
  `run-probe`, `run-restore` with optional `current` export override, and cancel
  process-group cleanup.

### Changed

- Hardened project switching with open config editors, `open-file` path refusal, POSIX
  `flock` locking, and standalone Python 3.12 / Swift export verification.

## 0.4.0 - 2026-12-17

### Added

- `retrolog_resolve`, `retrolog_review`, and `retrolog_export`: added a **Skip (do not
  import)** (`skip = true`) override choice so an entry can be excluded from lookup and
  import directly during review (marked `resolve_status = "skipped"` and omitted from
  Letterboxd and Goodreads exports).
- `retrolog_init`: new command writing commented starter `rules.toml` and `export.toml`
  into `--out` (creating missing parent directories after checking the folder is outside
  any git work tree; exits `1` without writing if either file exists unless `--force` is
  passed).
- macOS Dock app (`app/`): now included alongside a pre-rendered
  `app/icon/AppIcon.icns`, so installing does not require Inkscape (see `app/app.md`).

### Changed

- `retrolog_review`: automatically creates missing parent directories for `--out` in both
  `page` and `overrides` modes (after verifying the destination lies outside any git work
  tree), matching the other tools.
- Added `[build-system]` (`setuptools`) and `[tool.setuptools] packages = []` to
  `pyproject.toml` so `pip install .` and `pip install '.[test]'` install the pinned
  dependencies directly on every platform (replacing the `tomllib` / `xargs` one-liner).

## 0.3.1 - 2026-12-07

### Fixed

- `retrolog_export --service goodreads` matches a book against the Goodreads library
  export across joined and spaced titles (`Candle Maker` against `CandleMaker`),
  inverted or dated author names (`Writer, Ann, 1972-` against `Ann Writer`, with
  only ASCII digits 0 to 9 treated as dates), and every author on both sides (all
  list coauthors and a library row's `Additional Authors` column, bounded to 40
  names). Hold propagation in both services runs without cubic fixed-point passes.
- `retrolog_probe` sends a GET request that follows no redirect and reads no body,
  where Letterboxd's front end now answers HEAD requests with a 403 challenge.
- `retrolog_parse` removes quadratic backtracking on long non-matching lines in its
  divider, rewatch-tail, and unknown-code patterns, and in its sample `progress`
  pattern.
- `retrolog_survey`, `retrolog_parse`, and `retrolog_probe` reject non-finite or
  overlong `--timeout` values (capped at 3600 seconds), and `bounded_run` rejects a
  non-finite or non-positive `timeout` before spawning a child process.
- `retrolog_resolve` caps Open Library search `author_name` lists to 40 entries, and
  `retrolog_restore` checks every output cell (not only free-text columns) when
  counting formula-starting cells.
- `bounded_run` fixes stream cleanup races around watchdog kills, early exits, and
  interrupts, and records the watched child's pid on `TreeObserver`.

### Changed

- `retrolog_review`'s pinned development lockfile updates `cross-spawn` to 7.1.2.
- The live tests in `retrolog_resolve` and `retrolog_probe` skip when the remote
  service refuses or fails to answer (403, 429, 5xx, or a failed request), rather
  than failing on service availability.

## 0.3.0 - 2026-11-23

### Added

- `retrolog_export --service goodreads` writes a Goodreads import file for your books.
  It reads a Goodreads library export, so a book already on the account is not sent
  again, and its `review.md` lists the books to remove from their shelves before the
  import. The config's `[goodreads]` table sets the shelves, the star ratings (half
  stars included), the Private Notes sentences, the date an undated book is added, a
  cutoff, an omit list, and a tag for each custom shelf. A book read more than once
  goes out as one row; one whose reads carry different keys is held as `held-split`
  for review, since Goodreads keeps one record per book.
- The README walks through a Goodreads run, and `retrolog_export.md` documents the
  service, its columns, and its review kinds.
- `retrolog_resolve --medium book` fills an override book's author, and an empty
  year, from its Open Library work, and picks one ISBN-13 per work from that work's
  edition list. Both are new requests to Open Library, cached like the search. A rerun
  can change the ISBN-13 an earlier release gave a book: every book resolved to a work
  now takes one ISBN-13 for that work, an override's own, else one picked from the
  work's edition list passing over known print-on-demand imprints, else the search's.
- `bounded_run` takes `memory_limit=`, which bounds the whole process tree's memory
  and kills the tree on a breach, and `stream_bounded`, a streaming entry point under
  the same timeout and tree kill. `memory_limit=` is refused on Windows.

### Changed

- `retrolog_export`'s selection and review are shared by both services, and the
  Letterboxd output is unchanged.
- `retrolog_export --out`'s help names the folders it refuses.
- The sample commands run in Python's isolated mode, `python3 -I`, as the README's do.

### Fixed

- `retrolog_resolve` skips an Open Library search result whose key is not a work. Such
  a result could resolve a book to an id the overrides file then refused, and the review
  page refused the whole review list.

## 0.2.3 - 2026-11-17

### Fixed

- The bundled `bounded_fetch` library's `https_url_or_none`, which decides every URL the
  tools record or request, refuses a URL with a backslash anywhere in its host part.
  Python's `urlsplit` reads `\` as an ordinary host character while a browser reads it as
  `/`, so `https://evil.example\.wikipedia.org/x` had a host ending in `.wikipedia.org`
  for the check and led a browser to `evil.example`. A backslash in the path is still
  allowed.

### Changed

- `retrolog_review`'s pinned development dependency `eslint` moves to 10.15.0, which
  clears a reported vulnerability in its `minimatch` dependency.
- `bounded_run.md` records that the Windows job-object path, its three live tests
  included, now passes on a Windows runner at 100% branch coverage, where it said before
  that the path had not yet run on Windows.
- Tests and comments only, with no behavior change: each tool's property tests load one
  deterministic Hypothesis profile from a module of their own, so a suite run alone
  behaves as it does in the full run; test files write the invisible characters they
  check as escapes; unused `noqa` comments are removed; and comments and docstrings gain
  serial commas.

## 0.2.2 - 2026-11-10

### Changed

- The license is now two files. `LICENSE` holds the GNU AGPL v3 text exactly as the Free
  Software Foundation publishes it, so GitHub and other tools recognize it. `NOTICE` holds
  the copyright line and the "or any later version" grant. The terms are unchanged:
  AGPL-3.0-or-later.

## 0.2.1 - 2026-11-09

### Added

- `bounded_run`'s `run_bounded` takes `inherit_stderr=True`, which gives the child the
  caller's own stderr instead of a pipe, so a long run's progress lines appear as they
  are written rather than when it ends. The result's `stderr` is then `""`.

### Fixed

- Two of `bounded_run`'s tests failed on Windows and now run only where their subject
  does. The check that an unkillable `ps` is abandoned runs on POSIX alone, as its only
  caller does, and the late-tracking live test waits for a grandchild process on POSIX
  alone, since on Windows the child is still suspended at that point.
- `retrolog_probe`'s permission and overlong-name tests hold on Windows, and
  `retrolog_review`'s owner-only file-mode test skips on NTFS, which has no such mode.

### Documentation

- The bundled `bounded_run`, `bounded_fetch`, and `help_formatter` libraries' docs and
  comments are reworded for a reader outside the project they came from, without its
  tracking numbers, internal tool names, or development history.

## 0.2.0 - 2026-11-02

### Added

- `retrolog_probe` checks, before you import, which of the export's TMDb ids Letterboxd
  knows. Its report lists the missing films and prints `[[letterboxd.omit]]` entries to
  leave them out of the next export.
- `retrolog_restore` rebuilds an import file for diary entries deleted from Letterboxd,
  from an earlier account export, and lists the films whose like was lost with them.
- `retrolog_export` reads your Letterboxd account export, so a film already on the
  service is not sent again, matched across small year and hyphen differences.
- `retrolog_export --dry-run` writes nothing, and `--test-film` writes a one-film file to
  try the import with first. The config's `letterboxd.omit` list leaves named films out.
- `retrolog_resolve` holds a single exact title match that looks wrong for review instead
  of taking it, and an override takes its titles and year from TMDb's details.
- `retrolog_review --append-to` adds new picks to an existing overrides file.

### Changed

- Every tool checks a TMDb id by one rule, 1 to 10 digits with no leading zero, and every
  `--timeout` takes a finite number of seconds up to 3600.
- The README's install steps use a virtual environment.

### Fixed

- An omit entry now leaves its film out even when the only row it names is one the
  cutoff dropped.
- A film sharing a held film's title and a watched date is held with it.
- Export and restore read account files whose cells run past 131,072 characters, and
  probe reads import files with reviews that long.
- Resolve and export read parse's files for a year of any length, in year order.
- Restore lists a film to like again only when its like is gone.
- Probe gives one omit entry per title and year, as export requires, and refuses an
  `--out` inside `--files`.
- Restore counts the cells a spreadsheet would read as a formula, as export does.
- The review page checks an ISBN's check digit, and a damaged saved answer no longer
  stops it showing the later entries. Its page mode refuses a link at `--out`.
- Under `--refresh`, resolve fetches a URL repeated within one run only once.
- The README's test loop exits 1 when a suite fails.

## 0.1.0 - 2026-10-28

First public release.
