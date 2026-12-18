# Retrolog app samples

Data for the Retrolog Dock app's tests and for checking it by hand, so the bridge contract
is checked against real files rather than prose. Nothing here comes from a real list or
account: every reply's report was printed by a retrolog tool run on that tool's own
invented sample inputs.

| File | Purpose |
| --- | --- |
| `project/` | A sample project folder before its first review Apply: `project.json`, `rules.toml`, and `export.toml`, the TOMLs copied unchanged from the tools' examples |
| `replies/run-parse-exit1.json` | A `run-parse` that wrote its output with one error item (exit 1, `written-with-items`) |
| `replies/run-export-held.json` | A real Letterboxd round that held five films back (exit 1, `held` 5, two files) |
| `replies/check-handover-todo.json` | A Letterboxd round whose automatic gates pass and whose two ticks (G4, G5) are still to give |
| `replies/check-handover-ready.json` | A Goodreads round with every gate passed, never handed over |
| `replies/open-project-rounds.json` | An `open-project` of the sample project with two Letterboxd rounds and one Goodreads round laid out: its `rounds`, newest first. The report's folder is a placeholder; a test renders the reply and compares its result |
| `replies/refusal.json` | A `run-parse` the tool refused (exit 2, `refused`): its one stderr line, nothing written |
| `check-manifest.txt` | What `app.py --mode check-manifest` prints for the app's manifest |

Each reply carries every field the backend sends, the project's `project`, `inputs`, and
`rounds` and the bounded lists' `truncated` and `whole` among them:
`rl_app/tests/test_rl_reply_shapes.py` renders each family from a real run and fails when its
key sets and the fixture's part, so a field the backend adds or drops shows here too. A
stage's run time (`at`) is a fixed stand-in.

## The sample project

`rules.toml` is `../../retrolog_parse/samples/rules.example.toml` and `export.toml`
is `../../retrolog_export/samples/export.example.toml`, each copied byte for byte. There is no
`overrides.toml`, on purpose: a project has none until its first review Apply writes it
(`retrolog_review --out`), and resolve runs without `--overrides` until then, so the sample
shows a project before that first Apply. `project.json` gives only what no tool default
supplies: `lists` is `lists`, a path relative to the project folder, and `excludes`,
`ticks`, and `stages` start empty. Every other setting is left out, so it comes
from the tool's own default at run time.

The lists folder is not committed: the parse sample's builder writes it. The app refuses a
project inside a git work tree, so copy the folder out of the repository first. Run this
from `app/`, the folder holding `samples/`, where its relative paths
resolve:

```bash
work="$(mktemp -d "${TMPDIR:-/tmp}/retrolog_app.XXXXXX")"
cp -R samples/project "$work/project"
python3.12 -I ../retrolog_parse/samples/build_parse_tree.py --out "$work/project/lists"
```

## Reply shapes

Each reply is `{"id", "ok": true, "reply": {"schema": 1, "action", "exit", "report",
"warnings", "result"}}`. For a run action, `report` is the tool's standard output followed by
its standard error, verbatim, and `result` carries `exit` and `outcome`. `kinds` is the
`counts` object of the `review.json` the tool wrote, every kind included, and `items` is that
file's `items` list. A gate reply (`check-handover`) runs no tool: its `exit` is 0 and its
`report` empty.

## How each report was produced

From each tool's folder, with a Python 3.12 or later interpreter run as `python -I`, into a scratch folder
`$work` outside any git work tree:

- `run-parse-exit1.json`: the parse sample (`build_parse_tree.py --out "$work/lists"`, then
  `retrolog_parse.py --path "$work/lists" --rules samples/rules.example.toml --out
  "$work/parsed"`), with one file added to the built tree first: `23/songs.txt`, holding two
  rated lines. No medium glob matches its name, so it is a `no-medium` error and the run
  exits 1.
- `run-export-held.json`: the Letterboxd sample exactly as its README runs it
  (`--rows-per-file 4`), with `--out "$work/export/letterboxd/round-001"` and the account
  folder zipped into one `letterboxd-export.zip`, so the account export is one file to hash.
  Its output matched `samples/expected/` byte for byte. `held` counts the review's `held-*`
  entries; `files` gives each CSV's data rows and SHA-256. Its `fingerprint` was computed
  under the first contract, the SHA-256 of the sorted SHA-256s alone, and cannot be computed
  again, since a zip's bytes hold the time it was made. The backend's fingerprint now also
  names each input, so two inputs swapping their bytes change it (`rl_app/rl_app.md`, "Export
  modes and records"); no test reads this value.
- `refusal.json`: the parse run above with a copy of the rules file that adds the unknown key
  `split_marker` under `[ratings]`.
- `check-handover-*.json`: built to the contract, not run. Their file names and row counts
  are the Letterboxd sample's round and the Goodreads sample's `goodreads-001.csv`; the gate
  states are set by hand, since both sample rounds exit 1 and so could never pass G1.
  Gates that do not apply to a service (G5 for Goodreads, G6 for Letterboxd) are left out.
  Each operator gate (G4, G5, G6) carries `tick`, the value the page stores when the
  operator ticks it; these are invented digests (all `a`, the account export's; all `b`, the
  round's `round.json`).

## Checking the manifest by hand

From `app/`, with any Python 3.12 or later:

```bash
python3.12 app.py --mode check-manifest
```

It exits 0 and prints exactly `check-manifest.txt`: the app's name, bundle id, install
path, document kind, interpreter floor, and every action with its time limit. The report
holds no absolute path, so it reads the same on any machine; `test_app.py` holds the file
equal to the kit's report.
