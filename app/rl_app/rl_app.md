# rl_app

The retrolog tools' JSON backend for the Retrolog Dock app. The app's shell runs it once per
action; it reads one JSON request file, prints exactly one JSON envelope to stdout, and exits.
The tools' command lines are unchanged: this backend imports the tools' own modules (their
loaders, their output guard, their atomic writer) and calls them, so a message in a reply is
the one a terminal run prints.

## Usage

```bash
python3.12 rl_app.py --action validate-toml --request request.json
```

Any Python 3.12 or later interpreter runs it; `python3.12` stands for one. The survey and
parse stages also need python-docx and lxml, which `probe-interpreter` checks.

| Option | Required | Description |
| --- | --- | --- |
| `--action` | yes | An action one of the backend's tables serves (below). |
| `--request` | yes | The JSON request file to read, at most 4 MiB. |

Prerequisites: Python 3.12 or later, and this folder inside the retrolog project. The
backend finds the tools by searching upward from its own `src/rl_tools.py` for
`retrolog_bootstrap/retrolog_bootstrap.py`, so the project can be moved freely.

## Exit codes

| Exit | Meaning |
| --- | --- |
| `0` | Answered: one envelope on stdout. The action's own verdict is the envelope's `exit`. |
| `2` | Not answered: the request file was unreadable or malformed, or no table serves the action. One line on stderr, nothing on stdout. |

A refusal met while handling a well-formed request (a project folder inside a git work tree,
a path that resolves outside the folder, a disk that is full) is answered, not failed: exit 0,
with envelope `exit` 2 and the reason as `report`, so the page can show it beside the action.
An `OSError` is reported by its class and reason only, since its message names the path.

## The envelope

```json
{"schema": 1, "action": "validate-toml", "exit": 0, "report": "rules.toml is valid\n",
 "warnings": [], "result": {"ok": true, "error": null}}
```

It is printed as one line of ASCII JSON, so the bytes do not depend on the stream's encoding.

## The action tables

`src/rl_dispatch.py` builds one table from ten modules, each exporting `ACTIONS` (a name to
handler mapping): `rl_actions` (the core actions below), `rl_config` (`read-config`,
`save-config`), `rl_doctor` (`doctor`), `rl_runs` (the survey, parse, and resolve runs),
`rl_export_run` (the export run and its records), `rl_export_review` (`read-export-review`),
`rl_tools_run` (`run-restore`, `run-probe`, `run-review-page`), `rl_recovery`
(`recover-project`), `rl_review` (the review pane), and `rl_handover` (the import guard). A
name two modules both claim stops the
backend at import; a name in none of them is refused with exit 2. `rl_runs.COMMAND_LINES` maps each run's name (and `probe`, `restore`, and `review-page`, below) to the builder of its equivalent
command line (`src/rl_lines.py`), which both the run and `command-line` use, so the line shown
is the line run.

A core action reads its own fields, and a field it does not read is refused rather than
ignored. Any other action's request is read only as far as one JSON object, kept whole as the
request's `body` for its own handler.

## Core actions

| Action | Request fields | Result fields |
| --- | --- | --- |
| `new-project` | `folder`, optional `lists` | `project`, `inputs` |
| `open-project` | `folder` | `project`, `inputs`, `stages`, `adopted` |
| `save-project` | `folder`, `project` | `project`, `inputs` |
| `validate-toml` | `name`, `text` | `ok`, `error` |
| `read-config` | `folder`, `name` | `exists`, `valid`, `error`, `config`, `has_comments` |
| `save-config` | `folder`, `name`, `config` | `ok`, `inputs` (refusal: `ok`, `error`) |
| `doctor` | optional `folder` | `ok`, `checks` |
| `probe-interpreter` | none | `python`, `modules`, `ok` |
| `command-line` | `folder`, `run`, optional `fields` | `argv`, `text` |
| `read-export-review` | `folder`, `service`, `round`, optional `kind`, `page`, `page_size` | `service`, `round`, `kind`, `kind_counts`, `entries`, `total`, `page`, `page_size`, `total_pages`, `truncated` |
| `run-restore` | `folder`, `backup`, optional `current` | `exit`, `outcome`, `restore_md`, `truncated`, `whole`, `rows`, `out_dir`, `csv_path` |
| `run-probe` | `folder`, `round`, optional `refresh`, `cache_only`, `control_id`, `confirmed` | `exit`, `outcome`, `report_md`, `truncated`, `whole`, `report_path` |
| `run-review-page` | `folder`, `medium` | `exit`, `outcome`, `medium`, `page`, `page_exists` |
| `recover-project` | `folder`, `op` (`clear-stale-ticks` or `move-handovers-aside`) | op-specific recovery fields |

A `folder` is always absolute, because the backend runs in no particular working directory.
`name` is one of `rules`, `overrides`, or `export`.

Every reply that carries the project (these three, and each run) also carries `inputs`: the
SHA-256 of `rules.toml`, `overrides.toml`, and `export.toml` as they are now, or `null` for one
that is absent or resolves outside the folder. It is computed for each reply and never stored,
so the page can compare it with the digest each stage recorded (below) and mark a stage whose
TOML changed since it ran.

Each such reply also carries `rounds` (`src/rl_rounds.py`): for `letterboxd` and `goodreads`,
the numbered round folders under `export/<service>/`, newest first by number, at most 100
each (`rl_rounds.MAX_ROUNDS`, within `rl_bounds.ROUNDS_BUDGET`). Only a real folder with a
round's name counts: a file, a link (even to a round inside the project), and any other name
are left out, and a service folder that resolves outside the project lists none. The export
pane picks the round to check and hand over from this list, so no folder name is typed.

- **`new-project`** lays out a new folder, or an empty existing one (Finder's `.DS_Store` and
  macOS's AppleDouble `._*` files do not count): `project.json`, and `rules.toml` and `export.toml` copied from the tools' own
  invented examples. There is no `overrides.toml` until the first review Apply writes one.
- **`open-project`** answers `project.json`. A folder without one that holds any of the tools'
  own files or folders (laid out as the app lays it out, or as the tools' README lays out its
  working folder) is adopted: every default, `adopted` true, and no `project.json` until the
  first save. A folder holding neither is refused.
- **`save-project`** writes the page's settings to `project.json` atomically. `stages` is the
  backend's alone, recorded after each run, so the folder's own `stages` are kept and the
  page's are ignored.
- **`validate-toml`** checks text not yet saved with the tool's own loader: parse's
  `load_rules`, resolve's `load_overrides`, or export's `load_config`, given the text's UTF-8
  bytes. `error` is the loader's message, naming the key at fault; the envelope's `exit` is 2
  when there is one.
- **`read-config`** reads `rules.toml`, `overrides.toml`, or `export.toml` inside the
  project as a JSON-safe object (`tomllib` dates and times converted via `.isoformat()`,
  non-finite floats converted as strings), reports whether TOML comments exist outside
  quoted strings (`has_comments`), and validates the text with the tool's own loader. A
  missing file answers `exit` 0 with `exists: false`. Syntax errors, >4,300-digit integer
  errors, and recursion errors answer `exit` 0 with `exists: true`, `valid: false`,
  `config: null`, and `error`.
- **`save-config`** renders deterministic TOML for `rules.toml`, `overrides.toml`, or
  `export.toml`, validates it with the tool's own loader, and writes it atomically inside
  the project (`survey_write.write_atomic`). Invalid edits are refused with `exit` 2,
  `ok: false`, and the bounded loader message as `error`, leaving the file untouched.
- **`doctor`** runs preflight checks for Python/`docx`/`lxml`, the TMDb token (via
  `lstat`/`stat` alone, never reading the secret), and the five required pipeline tools,
  plus (when `folder` is supplied) the project folder, stage room, lists folder,
  `handovers.json`, export account paths, and project TOML files. Each actionable check
  includes an `action` object for the Doctor panel.
- **`recover-project`** runs one explicit recovery op: `clear-stale-ticks` clears
  `ticks` in an oversized schema-1 `project.json`, verifies stage room, saves atomically,
  and answers `project`, `inputs`, `rounds`, `stages`, and `adopted: false`;
  `move-handovers-aside` holds the handover lock, unlinks a leaf symlink
  (`removed_symlink: true`, `backup: null`), or renames a corrupt `handovers.json` to a
  non-colliding `handovers.bad-<timestamp>[-N].json` backup (`backup`,
  `removed_symlink: false`).
- **`probe-interpreter`** imports `docx` and `lxml.etree` for real (a package present but
  broken is found only that way), and answers each, the Python version, and `ok`. The
  envelope's `exit` is 2 when either fails, so install can refuse that interpreter.
- **`command-line`** answers the equivalent command line for a run: this interpreter, `-I`, the
  tool's entry point, and the argv the run's builder in `rl_runs.COMMAND_LINES` gives for the
  project and the request's `fields`. A run with no builder is refused. The line travels once,
  in the result (the report only names the run), and an argv and text that together take over
  384 KiB encoded are refused (`is too long to show`) rather than cut, since a cut line would
  not run: each exclude is its own argument, and shell quoting grows an apostrophe sevenfold.

  Three copyable lines correspond to in-app actions: `run-probe`, `run-restore`, and
  `run-review-page`. `probe`, with
  `fields` `{"round"}` (a round's folder name, as `round-001`), runs `retrolog_probe` on that round's import files, writing its report as
  `export/letterboxd/probe-<round>.md` (or a numbered variant via `run-probe`) and its cache as `probe-cache.json` in that same folder.
  `restore`, with `fields` `{"backup"}` (the account export kept from before the deletion,
  read against the project folder when relative), runs `retrolog_restore` with that export as
  `--backup`, the project's Letterboxd account export as `--current` (or an explicit `current` override), and
  `export/letterboxd/restore/` as `--out`. Each output path is confined to the project, as a
  run's is.

  The third is `review-page`, with `fields` `{"medium"}`: `retrolog_review --mode page` with
  the medium's `resolved-<medium>s/review.json` as `--review` and `review.html` beside it as
  `--out`, the page a review too large for the pane is reviewed on (`review-load`, below).

## Run actions

| Action | Request fields | Result fields |
| --- | --- | --- |
| `run-survey` | `folder` | `exit`, `outcome`, `counts`, `report_md`, `truncated`, `whole` |
| `run-parse` | `folder` | `exit`, `outcome`, `kinds`, `items`, `truncated`, `whole` |
| `run-resolve` | `folder`, `medium` | `exit`, `outcome`, `kinds`, `undecided` |
| `run-export` | `folder`, `service`, `mode` | `exit`, `outcome`, `kinds`, `held`, `files`, `fingerprint`, `review_entries`, `review_truncated`, and `round` for a round |

Each also answers `project` and `inputs`. `medium` is `film` or `book`; `service` is
`letterboxd` or `goodreads`; `mode` is `dry-run`, `round`, or `test-film`. A field the action
does not read is refused.

A run calls the tool's own `main(argv)` in this process (`rl_runs.run_tool`), with `argv[0]`
set to the tool's script so its messages name it as a terminal run does. `report` is the
tool's standard output followed by its standard error, verbatim, and the envelope's `exit` is
the tool's. An argparse refusal, or any exception, is exit 2, the exception named by its class
and reason only. The tools' own seams (resolve's fetch, the converters) are the real ones;
`rl_runs.SEAMS` is where the tests replace them.

**Outcome.** Exit 1 means something different in each tool, so `rl_stages.OUTCOME` maps each
tool's exits to the one word the page reads: for survey, parse, resolve, and export, 0 is
`clean`, 1 `written-with-items` (an export's `held-*` items among them), and 2 `refused`; for
review, 0 is `clean` and 1 and 2 are `refused`. `stopped` is the shell's, for Stop or the time
limit, and never comes from here.

**Fields.** They are read from the files the run wrote, never from its printed report, and
only after exit 0 or 1; a refused run answers `exit` and `outcome` alone.

- `counts`: the survey's `report.json` totaled over its groups: `groups`, `files`, `lines`,
  and `errors`. `report_md` is `report.md` as written.
- `kinds`: the `counts` object of the `review.json` the tool wrote, every kind included (an
  export's totals too). `items` is parse's review `items` list.
- `undecided`: resolve's review entries the review page starts undecided (`ambiguous`,
  `suspect-exact`, and `not-found`).
- `held`: an export's `held-*` entries. `files`: each import file `<service>-*.csv` the run
  wrote, as `{name, rows, sha256}`, `rows` counting CSV records after the header.

**Reply bounds.** The shell reads at most 1 MiB of a reply, so every large field has a budget
(`src/rl_bounds.py`), measured on the envelope's ASCII JSON, where one non-ASCII character can
take twelve bytes. A run's `report` is kept to 128 KiB: past that it is cut, ends with a line
saying so, and the envelope's `warnings` says it was cut. Survey's `report_md`, parse's
`items`, and an export's `files` are kept to 384 KiB each: past that they are cut (a list to
whole items), and the result's `truncated` is `true`, with `whole` naming where all of it is,
as a path from the project folder (the survey's `report.md`, parse's `review.json`, a round's
`round.json`, which keeps every file, or the test film's folder); otherwise `truncated` is
`false` and `whole` `null`, as always for a dry run, whose `files` are empty. The review
pane's data is never cut, since the pane needs every entry: see `review-load`. Every exit-2
answer but a tool run's is built by `rl_envelope.refused`, which keeps its reason to 4 KiB,
ending with a note when cut, since a loader's message can quote a key from the file: a refused
`validate-toml` gives that same cut text as `report` and as `error`, a pre-run TOML refusal
gives it as `report` and `toml_error.error`, and a
refused `probe-interpreter` cuts its `python` alike. A tool run's exit 2 carries the tool's
report, kept to its 128 KiB as above (`rl_runs.run_answer`). The suite fails on any exit-2
answer built another way.

The project a reply carries is bounded too: one whose content takes over 128 KiB as encoded is
refused at open (`project.json is too large to open`) and at save (`the project is too large
to save`, nothing written), whatever the file's own size. A run records its stage after the
tool ran, so the bound leaves room for it: a project that would pass 128 KiB with every stage
holding its largest record (`rl_stages.check_stage_room`) is refused at open, by
`open-project` and before any run starts (`project.json leaves no room to record its
stages`), and at save, so a project that opens can always record its stages. So the largest
replies stay under three quarters of the cap in the worst case: a run or an export (project,
report, one capped field, and 64 KiB for everything else), `review-load` (review data,
answers, and the same 64 KiB), `open-project` (the project, its stages again, and the
64 KiB), and `command-line` (its argv and text, and the 64 KiB).
`rl_bounds.largest_replies` adds them up, and the suite fails when any budget is
raised past that margin; it also renders each family's reply from inputs at or past every
budget and measures it against both.

**Settings.** Each output folder is the layout's own: `survey/`, `parsed/`, `resolved-films/`
and `resolved-books/` (resolve with `--medium film` or `book`), and `export/<service>/`.
`project.json`'s settings pass on as the tool's options, in their `--option=value` form so a
value that starts with a dash stays a value: `survey.group_depth`, `samples`,
`no_convert` (emits `--no-convert` when `true`), `max_file_mb`, and `timeout`; `excludes`
(survey and parse, each as `--exclude=`); `resolve.directors`, `vote_ratio`, `vote_floor`,
and `research` (`true` or `false`, as `--research` or `--no-research`), plus `contact`
(passed via `RETROLOG_CONTACT`, not argv) and `timeout`; and
`export.<service>.rows_per_file`, `max_bytes`, and `timeout`. `export.<service>.account` is the account
export's path, read against the project folder when relative. Any other key is refused, so a
misspelled one is noticed; a value's range is the tool's to judge. A setting left out takes
the tool's own default. Resolve gets `--overrides` once `overrides.toml` exists.

**The token.** A film resolve is refused before it starts (unless `cache_only` is true),
running nothing, unless resolve's default token file is a regular file (never a symlink),
owned by the user, and mode `0600` or `0400` (`rl_token`, via `os.lstat`). The refusal directs
the operator to **Settings -> TMDb token** (and the in-app **Set / Fix TMDb token** sheet)
without terminal commands, and says books resolve without it. Token status queries in the UI
go through the kit's native `secret-status` and `open-secret-sheet` actions.

**Pre-run TOML validation.** Before spawning `retrolog_parse`, `retrolog_resolve` (after the
film token check), or `retrolog_export`, the backend checks `rules.toml`, `overrides.toml`, or
`export.toml` on disk (`rl_toml.check_project_toml`). When the file does not exist and is not
a link, the check passes so the tool handles missing files (and optional `overrides.toml` can
be absent). Otherwise the file must resolve inside the project folder, be a regular file, be
at most 160 KiB, be valid UTF-8, and load with its tool's own loader. On failure, no tool runs
and no stage is recorded; the reply is exit 2 with `outcome` `"refused"`, the project reply,
and `toml_error`: `{"file": "<name>.toml", "error": "<file>: <reason>"}`.

**Stages.** Each run that started records its stage in `project.json` (`stages`), an export
only for a numbered round (a dry run and a test film hand nothing over, so neither marks the
stage done nor clears its staleness), keyed
`survey`, `parse`, `resolve-film`, `resolve-book`, `export-letterboxd`, or
`export-goodreads`: `{"outcome", "at", "inputs"}`, where `at` is UTC ISO 8601 to the second
with a `Z`, and `inputs` is the SHA-256 of the one TOML the stage reads, taken before the run
(parse `rules.toml`, both resolves `overrides.toml`, both exports `export.toml`; the survey
reads none, so `null`). A run refused before it starts (a bad field, no lists folder, no token
file) records nothing. A folder that was adopted gains its `project.json` here.

**Export modes and records.** `round` writes into the next numbered folder,
`export/<service>/round-NNN/` (one past the highest name there, from `round-001`, counting
any entry of a round's name, so a dangling link is never chosen), and, when the tool wrote,
adds the round record `round.json` there. The whole `--out` is checked to resolve inside the
project, its last part too, so a `test-film` or round folder that is a link leading out is
refused before the run. Should the round's inputs no longer all hash once it has written (an
input moved during the run), `round.json` and the stage are still recorded, with a `null`
fingerprint and a warning, since its handover cannot pass without one. `dry-run` names that same next folder as
`--out`, so it checks the very place the round will write, and writes nothing there; the
backend records `export/<service>/dry-run.json` after every dry run, whatever its exit. A dry
run writes no review, so its `kinds` and `held` are `null` and its `files` empty. `test-film`
writes into `export/letterboxd/test-film/`, which a later test run reuses, and records
nothing. Every JSON record the backend keeps (these two, and the review's picks and answers)
is written by `rl_json.write_json`: atomically, its folder made, indented, as UTF-8. Both records are `{"exit", "fingerprint", "files", "kinds", "held"}`.

`fingerprint` (`rl_runs.fingerprint`) is the SHA-256 of sorted lines, one per input read by
the export (`rl_runs.export_inputs`), each `<SHA-256, lowercase hex> <name as a JSON string>`
ending in a newline. The inputs and their names are the service's resolved CSVs (parse's own
name pattern, its medium only), each `resolved/<file name>`; `export.toml`; and the account
export, a file as `account`, or every file under a folder but `.DS_Store` and `._*` files as
`account/<path inside it>` (`rl_runs.account_inputs`). Only regular files are hashed, as the
export tool reads only those. Any one of them changing changes it, and so do two of them
swapping their bytes, since each digest is tied to its name.
A dry run whose inputs cannot all be read records a `null` fingerprint; a test film has none.

## Review actions

| Action | Request fields | Result fields |
| --- | --- | --- |
| `review-load` | `folder`, `medium`, optional `page`, `page_size` | `review`, `sha`, `answers`, `pagination` |
| `review-save` | `folder`, `medium`, `sha`, `answers`, optional `merge` | none |
| `review-apply` | `folder`, `medium`, `picks` or `from_saved` | `exit`, `outcome`, `written`, `kept`, `undecided`, `inputs` |

The pane reads the `review.json` that medium's resolve wrote, in `resolved-films/` or
`resolved-books/`; before there is one, each action is refused.

- **`review-load`** answers `review`, the data block the review tool's own page embeds
  (`review_read.page_data`), checked by its own reader, whose message a refusal quotes,
  sliced to `page` (default `1`) and `page_size` (default `50`, maximum `100`) and bounded
  to `REVIEW_BUDGET`; `sha`, the review's SHA-256; `answers`, those autosaved for that
  digest (filtered to the page's keys when `total_pages > 1`), or `null`; and
  `pagination` (`page`, `page_size`, `total_entries`, `total_pages`, `start`, and
  `end`). Only when a single page or entry still passes `REVIEW_BUDGET` is the request
  refused rather than cut, naming `resolved-<medium>s/review.html`, the review tool's own
  page, which works standalone at any size. The refusal's result is `medium`, `page` (that
  project-relative path), and `page_exists`, true only when the page is a file and not a
  link; the pane can generate it in-app (`run-review-page`) or copy its command line
  (`command-line` with `review-page`), and shows **Show in Finder** only once the page
  exists.
- **`review-save`** keeps the page's `answers`, an object of entry keys to answers, as
  `review/answers-<medium>-<sha12>.json`, atomically, for the review whose `sha` (64 lowercase
  hex digits) it names. When optional `merge` is `true` (default `false`), it merges the
  incoming entries into existing answers saved for that `sha`, validating each answer's
  shape (`review_picks.validate_answer`) both before and after merging. Answers saved for
  another review are never loaded for this one.
  Answers (including the merged total when `merge` is `true`) over 128 KiB as encoded are
  refused, nothing saved, and a file holding more (edited by hand) is not loaded.
- **`review-apply`** writes `review/picks-<medium>-<sha12>.json` either from the request's
  `picks` object or, when optional `from_saved` is `true` (default `false`), built across
  every entry of `review.json` from the saved answers for that `sha` (validated before
  building; entries in `most-voted`, `variant`, `re-searched`, and `no-isbn` default to
  `"keep"` unless overridden). When `from_saved` is `false`, `picks` is required. It then
  runs `retrolog_review --mode overrides` on it: with `--out` while there is no
  `overrides.toml`, and with `--append-to` on it every time after. `written`, `kept`, and
  `undecided` come from the review tool's own picks reader, on exit 0 only; on a refusal
  or unreadable counts (which emit a warning) they are `null`. `inputs` is the TOMLs'
  digests after the apply. Its `report` is bounded as a run's is.

## Handover actions

| Action | Request fields | Result fields |
| --- | --- | --- |
| `check-handover` | `folder`, `service`, `round` | `ready`, `handed_over`, `gates`, `summary` |
| `record-handover` | `folder`, `service`, `round` | `ok`, `failed_gates`, `record` |

A real round's import files are uploaded by hand on the service's site, and that upload
cannot be undone, so the app hands a round over only when six gates pass. `round` is the
round's folder name under `export/<service>/`, as `run-export` numbered it (`round-001`); a
round folder that is missing, leads out of the project, or holds no readable `round.json` in
the shape `run-export` writes is refused with exit 2. A field the action does not read is
refused.

Each gate is `pass`, `fail` (with a `reason`), or `todo` (a tick still to give, with a
`reason`); a passed gate has no `reason`, and every reason is cut as a refusal's is
(`rl_gates`). Each operator gate (G4, G5, G6) also carries `tick`, the exact value the page
stores in `project.json` when the operator ticks it, and the gate passes only when the stored
tick is that value:

| Gate | Passes when | Read from |
| --- | --- | --- |
| G1 | the round exited 0, and lists no held item and no error kind | `round.json` |
| G2 | the last dry run exited 0, and its fingerprint, the round's, and the fingerprint of the export's inputs as they are now are one | `dry-run.json`, `round.json`, the inputs |
| G3 | each file the round lists is a regular file with the SHA-256 it recorded, and the round folder holds no other `<service>-*.csv` | the round folder |
| G4 | `ticks.<service>.fresh_export` is the account export's digest, and no handover was judged on that export | `project.json`, the account export, `handovers.json` |
| G5 | `ticks.letterboxd.test_film` is the account export's digest, and no handover was judged on that export | `project.json`, the account export, `handovers.json` |
| G6 | `ticks.goodreads.remove_first` is the SHA-256 of this round's `round.json` | `project.json`, `round.json` |

G5 is listed only for a Letterboxd round whose `kinds` count `logged-no-stars` above zero,
and G6 only for Goodreads; a gate that does not apply is left out. The fingerprint is
`rl_runs.fingerprint` over `rl_runs.export_inputs`, exactly what the run hashed, so an edited
resolved CSV, `export.toml`, or account export fails G2. The account export's digest is the
file's own SHA-256, or, for a folder, `rl_runs.fingerprint` over its files
(`rl_runs.account_inputs`): a new download changes it, which returns G4 and G5 to `todo`. An
account export that is not chosen or cannot be read fails G4 and G5, and G2, with `tick` null.

An account export that a logged handover of the service was judged on (its `account`) predates
that import, so it cannot show what the account holds now: G4 and G5 read `todo`, with the
reason "download a fresh export: this one predates the last handover" and `tick` null, since no
tick can pass them until a fresh export is downloaded. G6's tick is tied to the round's own
record, so a tick given for a round deleted and laid out again under the same name does not
carry over.

A `round.json` is refused unless it is in the shape `run-export` writes: each count the gates
read (every error kind and `logged-no-stars`), each file's `rows`, and `held` a count from
zero to a billion (`rl_handover_log.MAX_COUNT`) when present, `held` present whenever
`kinds` is, and each file named as the export tool names its import
files: `<service>-001.csv` onward (three to nine digits), or Letterboxd's `letterboxd-test.csv`,
so no folder part, and no format character that could hide or reorder a name on the confirm
sheet, reaches a check. The round folder must be
`<project>/export/<service>/<round>` itself, not a link to another folder, even one inside the
project. G3 lists the round folder and compares names case-folded, so `Letterboxd-003.CSV` is
an extra import file too.

**`check-handover`** answers exit 0 with an empty `report`:

```json
{"ready": false, "handed_over": null,
 "gates": [{"id": "G1", "state": "pass"},
           {"id": "G4", "state": "todo", "reason": "tick needed for this account export",
            "tick": "<sha256 of the account export>"}],
 "summary": {"service": "letterboxd", "files": [{"name": "letterboxd-001.csv", "rows": 4}],
             "rows": 4, "truncated": false, "whole": null}}
```

`ready` is true when every gate listed passed. `summary` is what the confirm dialog names:
each file and its data rows, and `rows` counting every file. `handed_over` is the most recent
record in `handovers.json` this round would repeat: the same service with the same round
name, or with any file of the same SHA-256, so a later round holding the same bytes is flagged
too. Otherwise it is `null`.

**`record-handover`** judges every gate again itself, G1 to G3 from disk and G4 to G6 from
`project.json`, so no page state can skip one. With any gate not passed it is refused, exit 2,
nothing written: `ok` false, `failed_gates` the gates not passed as `check-handover` gives
them, and `record` null. Otherwise it appends `{"service", "round", "at", "account", "files":
[{"name", "rows", "sha256"}]}` to `handovers.json`, `at` in UTC to the second with a `Z` and
`account` the account export's digest the gates were judged on, and answers `ok` true,
`failed_gates` empty, and `record`. Since that export now predates the handover, the same
round, or any other, passes G4 again only on a freshly downloaded export.

**The log.** `handovers.json` is a JSON list, only ever appended to: it is read whole, each
record checked, and replaced atomically (a temporary file, then `os.replace`) by itself plus
the new record, earlier records written back as they were read, keys of their own included. A
log that is not a list of handover records is refused by both actions and never rewritten. It
is read and written inside the project folder only, so a log that is a link leading out, or a
link to nothing, is refused. A record without `account` reads as `null`.

`record-handover` holds an exclusive `flock` on `.handovers.lock`, beside the log, from reading
the log through the gates to the append, so two recordings at once cannot both write back the
log they read and lose a record: the second waits, then reopens the project and reads the log
the first wrote, so it judges the ticks and the log as they are once it holds the lock. It waits
10 seconds at most (`rl_handover_log.LOCK_TIMEOUT`), then is refused ("another handover is
being recorded in this project"). The lock file is opened without following a link, so a link
planted in its place is refused.

**Bounds.** A round's file list is kept whole in its `round.json` and the log, but each list a
reply carries, `summary.files` and the `files` of `handed_over` or `record`, is kept to
192 KiB (`rl_bounds.HANDOVER_FILES_BUDGET`). A list past that is cut to whole entries, and its
`truncated` is `true`, with `whole` naming where all of it is: the round's `round.json` for
`summary`, `handovers.json` for a record. Otherwise `truncated` is `false` and `whole`
`null`. Both are in `rl_bounds.largest_replies`.

## Project folder rules

Every write lands inside the project folder, checked on the resolved path, so a `..` part, an
absolute path elsewhere, and a link leading out of the folder are refused alike; a link that
resolves inside is allowed. Pre-run TOML validation applies the same check before reading a
TOML file on disk.

The project folder itself is refused, at create, open, and save, inside a git work tree (the
tools' own guard, `survey_guard.check_outside_work_tree`) or inside the lists folder (by
resolved path, and by file identity, since a case-insensitive volume lets two spellings name
one folder). A lists folder inside the project folder is fine. `lists` in `project.json` is
read against the project folder when relative, and stands as written when absolute.

## Samples

`samples/` holds two `validate-toml` requests and the replies the backend printed for them,
for checking it by hand; `samples/README.md` says how to run them.
