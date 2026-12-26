# app

The Retrolog Dock app: the manifest, the entry script, and the icons that `page_app_kit`
builds into a regular Mac app. The app shows the page under `web/` and runs the backend
`rl_app/rl_app.py` for each action the page asks for, so the operator works through the
retrolog tools' survey, parse, resolve with review, and export rounds on one project
folder, configures the project in Settings (with guided TOML editors, a native
secret sheet for the TMDb token, and **Open in Editor**), runs preflight checks in
**Preflight / Doctor**, pages through large reviews in-app, inspects export round
reviews, runs probe and restore in-app, and gets the import files only through a
checked, confirmed, and recorded handover.

Everything but the manifest, the page, the icons, the backend, and one install check is
`page_app_kit`'s: building, signing, installing, and removing the app, and the app itself.
`app.py` locates the kit by searching upward from its own file, names the manifest beside
it, `retrolog.page-app.json`, and, before an install, asks the backend whether the
interpreter the app will run can import python-docx and lxml. The kit's own doc,
`page_app_kit.md` in the kit's folder, covers the manifest's keys and the install steps in
full.

## Usage

```bash
python3.12 app.py --mode check-manifest
python3.12 app.py --mode install-app
python3.12 app.py --mode uninstall-app
```

Any Python 3.12 or later interpreter runs it; `python3.12` stands for one.

| Option | Default | Meaning |
| --- | --- | --- |
| `--mode` | (required) | `check-manifest`, `install-app`, or `uninstall-app` |
| `--python` | this interpreter | `install-app`: the interpreter the app runs the backend with |
| `--signing-config` | `~/.config/swift_gate/signing.toml` | `install-app`: the signing setting naming the codesign identity |
| `--dry-bundle` | none | `install-app`: build, sign, and verify the app into this folder, and install nothing |

`--help` prints the same, with each mode's meaning, the interpreter probe, and the
prerequisites.

**Exit codes.** `0` done; `1` a build, sign, install, or removal step failed; `2` the
manifest or the install was refused (the interpreter probe included), a usage error, or
the entry could not run: no `page_app_kit` or `bounded_run` above it, or another module
of either name earlier on `sys.path`.

## Installing

1. Check the manifest with the `check-manifest` mode, the first command under Usage. It
   prints what the manifest declares, as in `samples/check-manifest.txt`, and exits `0`.
2. Install with the `install-app` mode. First the entry runs the backend's
   `probe-interpreter` action with the interpreter the app will run (`--python`, or the
   one running `app.py`), in isolated mode (`-I`), and refuses the install, exit `2` with
   one line naming the interpreter and the reason, unless it imports both python-docx and
   lxml: the survey and parse stages read `.docx` files through them, and would fail at
   every run. Then the app is built, signed, and installed as
   `~/Applications/Retrolog.app`, with the bundle id `local.pageappkit.retrolog`. Run it
   from the repository's main checkout, not a linked worktree: the app runs the backend
   from where it was installed, and a removed worktree would take the backend with it.
3. Open **Retrolog** from `~/Applications` and keep it in the Dock.

The interpreter must be Python 3.12 or later. The probe applies to `--dry-bundle` too, so
a dry bundle proves the same interpreter. Install again after moving the project, since
the app records the backend's absolute path. `uninstall-app` removes the app, only if the
kit made it; it never touches a project folder.

## Using it

The window holds one project folder at a time, laid out as `rl_app/rl_app.md` describes:
`project.json`, the three TOML files, and one output folder per stage. A project folder
is refused inside a git work tree or inside the lists folder, so the outputs never land in
either. The lists and the account exports are only read.

1. **Open a project.** **New project** asks for an empty folder and starts one from the
   tools' example TOML files; **Open project** opens a project folder, or adopts a folder
   already laid out by hand.
2. **Configure in Settings.** Open **Settings...** from the app menu (`Cmd-,`), or click
   **Open Settings...** in a missing-setting notice, to open the separate macOS **Settings**
   window (closed with `Cmd-W` or the window close button). The main and Settings windows
   stay in sync through the kit's native `open-settings` and `sync-window` actions. Settings
   holds the lists folder (picked with the native `choose-folder` panel), the excludes,
   pipeline settings (`survey.group_depth`, `samples`, `no_convert`, `max_file_mb`, and
   `timeout`; `resolve.directors`, `vote_ratio`, `vote_floor`, `research`, `contact` /
   `RETROLOG_CONTACT`, and `timeout`; and `export.<service>.rows_per_file`, `max_bytes`,
   and `timeout`), and Show in Finder; the TMDb token status (via the native
   `secret-status` action, checking the file's mode `0600` or `0400` and rejecting
   symlinks, never reading the token into JavaScript or HTML) managed through the native
   `open-secret-sheet` sheet (including in-app permission and symlink recovery); and the
   three TOML config files (`rules.toml`, `overrides.toml`, and `export.toml`), each with
   **Edit…** (a guided form editor backed by `read-config` and `save-config`, with
   loader validation, atomic writes, unknown-key cleanup, warnings before stripping TOML
   comments or dropping `cutoff` or `omit` fields when disabling a service, and recovery
   buttons on syntax errors), **Open in Editor** (through the native `open-file` action),
   and **Show in Finder**. When
   a required setting is missing (the lists folder for survey and parse, or the TMDb token
   for a film resolve), the main window shows a notice with **Open Settings…** and
   disables the runs that need it. An exclude is a pattern matched against a file's whole
   path from the lists folder, so `*/music*.docx` matches in every year folder and
   `music*.docx` matches none.
3. **Run Preflight / Doctor.** Choose **Preflight / Doctor…** from the app menu (wired
   through `doctor_action` to the `doctor` action), usable with or without a project open.
   It checks Python, `docx`, `lxml`, the TMDb token, the five required pipeline tools, and
   (when a project is open or failed to open) the project folder, stage room, lists
   folder, `handovers.json`, export account paths, and TOML files, attaching inline action
   buttons for Settings, the native secret sheet, **Open in Editor**, **Show in Finder**,
   Export, and in-app recovery (`clear-stale-ticks` and `move-handovers-aside` via
   `recover-project`).
4. **Edit and validate the TOML files.** Edit `rules.toml`, `overrides.toml`, and
   `export.toml` in Settings with **Edit…** (`read-config` and `save-config`) or in your
   default editor with **Open in Editor** (`open-file`). Before each run, the backend
   validates every TOML file that run reads using the tool's own loader (`validate-toml`);
   a broken file refuses the run with the loader's error and an **Open in Editor**
   button.
5. **Run the stages.** Survey, parse, and resolve (films and books) each have Run, Stop,
   the elapsed time, and Copy command, which gives the same run as a command line. A stopped
   resolve loses nothing: run it again and it resumes from its cache. Export has its own pane
   (below), with Stop but no elapsed time; it offers Copy command for a dry run, a test
   film, probe, and restore, never for a real round, whose files only the handover may
   reach. The export pane also includes **Inspect round review** (`read-export-review`,
   filterable by kind and paginated, alongside prioritized preview entries returned by
   `run-export`), a confirmation-gated Letterboxd **Run probe…** runner (`run-probe`,
   which requires explicit confirmation before contacting Letterboxd unless `cache_only`
   is set), and a Letterboxd **Run restore** runner (`run-restore`, using the project's
   account export or an optional `current` export picked through `choose-file` with
   `directories: true`). After a parse,
   each file that matched no media pattern (often a music list) or could not be read is
   listed with **Exclude this file**, which adds that one file to the excludes; run parse
   again to leave it out.
6. **Review.** The review pane is the review tool's own page script, loaded from the
   bundle's `vendor/` folder, with in-app pagination (`review-load` slices by `page` and
   `page_size`, default 50 and max 100, bounded to the reply budget). Picks save
   themselves in the project (`review-save`, passing `merge: true` when paginated); Forget
   confirms across all pages before clearing saved answers. Page switches and Apply flush
   any pending or in-flight save before proceeding; Apply, stoppable while it runs, sends
   `from_saved: true` on multi-page reviews so `review-apply` writes `overrides.toml`
   across every page through the review tool, then offers resolve again. If a single
   review entry is too large for the pane, the pane lets you generate and open the review
   tool's own standalone page (`run-review-page`) and also offers its command line.
7. **Export and hand over.** See the next section.

`web/README.md` documents the page itself, view by view.

## The handover

No part of the app uploads anything. Each export round writes CSV files that the operator
uploads on Letterboxd's or Goodreads' own import page, and neither service can undo an
import. So the files a real round writes are held: the Export view lists them, but the
only way to reach them from the app is the handover.

The round to check is picked from a list of the service's round folders, newest first,
which every project reply carries. The handover's checklist (`check-handover`) reports each gate as passed, failed with its
reason, or still to tick: the round exited 0 with nothing held back, a dry run on the same
inputs gave the same fingerprint, the round's files are byte for byte what it wrote, and
the operator's own ticks (a fresh account export, and the test film or the books to remove
first, by service). When every gate passes, **Hand over** shows a native confirmation whose
default button is Cancel, naming each file and its rows. Only on a click of its confirm
button does `record-handover` check the automatic gates again itself and append the round to
the project's `handovers.json`, after which the page shows the round folder in Finder. If
`handovers.json` is unreadable or corrupt, the pane offers in-app recovery
(`recover-project` with `move-handovers-aside`) to back it up or unlink a leaf symlink. If
`project.json` exceeds its reply budget on open, the problem panel and Doctor offer
`recover-project` with `clear-stale-ticks` to clear saved handover ticks and reopen.

## What the manifest sets

- **Documents.** A document is a project folder (`document.kind` `folder`), and a new one
  is titled "New Retrolog Project".
- **Actions.** Only the actions below may run, each through the backend. Each has a time
  limit, past which the app kills the run; only the runs may be stopped early with the
  `cancel` native action.
- **Settings menu, `secrets`, `doctor_action`, and `open-file`.** `settings_menu` is
  `true`, adding **Settings...** (`Cmd-,`) to the app menu; choosing it opens or raises
  the separate **Settings** window (`index.html#settings`, synced with the main window via
  the native `open-settings` and `sync-window` actions, and closed with `Cmd-W` or the
  window close button). `secrets` declares `tmdb-token` (stored at
  `~/.config/retrolog/tmdb.env`, key `RETROLOG_TMDB_TOKEN`, mode `0600`), managed through
  the kit's native `secret-status` and `open-secret-sheet` actions. `doctor_action` is
  `"doctor"`, wiring **Preflight / Doctor…** in the app menu to the backend's `doctor`
  action. Project and lists folders are chosen with the kit's native `choose-folder`
  action; account, backup, and current exports use `choose-file` (allowing folders with
  `directories: true` for Letterboxd).
  `open_file_extensions` is `[".toml", ".md", ".html"]`, permitting the native `open-file`
  action to open regular `.toml`, `.md`, and `.html` files (config files, `review.md`, and
  `review.html`) with their default app while refusing symlinks, Finder aliases,
  bundles, and executables.
- **What ships.** Only the web root's entries `web_include` names (`index.html`, `css`,
  `js`) are copied into the app, so the page's development files, tests, and tool configs
  never ship. `web_extra` adds the review tool's three page scripts,
  `review_storage.js`, `review_view.js`, and `review.js` from
  `../retrolog_review/page/`, under the same names in the bundle's `vendor/`
  folder, in the order the review tool inlines them; `root` `..` lets the manifest reach
  them inside the project. The File menu adds no items of its own.

## What each action runs

Every action runs the backend with no shell, as
`<python> -I rl_app/rl_app.py --action <name> --request <request file>`, in isolated mode as
the install probe certified the interpreter (no user site folder, no `PYTHON*` variable);
`rl_app/rl_app.md` documents each request and reply.

| Action | Time limit | May be stopped with `cancel` |
| --- | --- | --- |
| `new-project`, `open-project`, `save-project`, `validate-toml`, `read-config`, `save-config`, `doctor`, `probe-interpreter`, `command-line`, `read-export-review`, `recover-project`, `review-load`, `review-save`, `check-handover`, `record-handover` | 30 s | no |
| `run-survey`, `run-parse`, `run-export`, `run-restore`, `run-review-page`, `review-apply` | 300 s | yes |
| `run-resolve`, `run-probe` | 3600 s, the kit's maximum | yes |

`read-config` and `save-config` back the guided editor for `rules.toml`, `overrides.toml`,
and `export.toml`; `doctor` runs preflight checks; `read-export-review` filters and pages
an export round's `review.json`; `recover-project` handles `clear-stale-ticks` and
`move-handovers-aside`; and `run-restore`, `run-probe`, and `run-review-page` run
`retrolog_restore`, `retrolog_probe`, and `retrolog_review --mode page` in-app.

## Files

| Path | What it holds |
| --- | --- |
| `app.py` | The entry: finds the kit, probes the interpreter before an install, and calls the kit with the manifest |
| `retrolog.page-app.json` | The manifest: name, icons, web root, what ships, actions |
| `rl_app/` | The backend each action runs |
| `web/` | The page; only the entries the manifest's `web_include` names ship |
| `icon/app-icon.svg` | The full icon: a film strip of handwritten frames over an open book page of gold stars, on a sepia-to-indigo tile |
| `icon/app-icon-small.svg` | The 16 and 32 pixel icon: no handwriting, larger perforations, and two rows of two larger stars |
| `icon/AppIcon.icns` | The pre-rendered macOS icon bundle built from the two SVGs; install copies it directly when present |
| `samples/` | A sample project folder, reply fixtures, and the `check-manifest` report |
| `test_app.py` | The suite (below) |
| `tests/` | The live boundary smoke, its guard, the guard's tests, and the icon checks (below) |

Both drawings are hand-written SVG; install copies the pre-rendered `icon/AppIcon.icns`
when present, and only re-renders it from the SVGs when it is absent.

## Prerequisites

macOS and Python 3.12 or later, with this folder inside the retrolog project and
`page_app_kit` and `bounded_run` above it (directly under the repository root). Install also needs an interpreter that imports python-docx and lxml, Xcode's
`swift`, and a codesign identity in the signing setting; Inkscape is only needed when
re-rendering `icon/AppIcon.icns` from the SVGs.

## Testing

`test_app.py` loads the manifest through the kit and checks its identity, `settings_menu`,
and `open_file_extensions`; that it declares
exactly the backend's actions; each action's command (with `-I`), time limit, and cancel flag;
that no development file ships and the extra files are the review tool's scripts in its
own order; that `--help` and `--mode check-manifest` run in a fresh interpreter under a
temporary home; that a missing or shadowed kit stops the entry with exit `2`; and the
interpreter probe, with its subprocess and the
kit's entry replaced by fakes: an install whose probe fails is refused with exit `2` and
never reaches the kit, and every other branch of the probe's reading of the reply.

Its `load_tests` hook also runs the three suites under `tests/`, each held to a floor of
tests so one that stops loading fails rather than vanishing. `tests/test_live_smoke.py` is
the live boundary smoke: it builds a dry bundle into a temporary folder (its argv first
held by `tests/_rl_live_guard.py` to a dry build there, and the real app path and the
kit's state folder compared before and after), checks it with `codesign --verify --strict`,
lays out the sample project with the parse sample's lists and the export sample's resolved
films and account export, and runs the kit's live Swift tests against the bundle under a
temporary home, in two rounds. The first runs `run-parse` through the baked command (exit
0), loads the bundle's page in the app's window (its module sets up `pageApp.receive`, the
three `vendor/` scripts define `RetrologReview`, and `.toolbar` is a flex row), and shows
the confirm sheet, the kit's own and one Retrolog's page posts over that page, with the
page's own confirm label. The second runs `run-export` as a dry run, exit 1, since the
export sample holds films back by design; the suite then reads the stages (the parse's
alone, since only a round records the export stage) and the dry run's record. The README of the kit's Swift package names each
variable. The class
is skipped, with the reason, off macOS, outside a GUI login session, without `swift`,
`codesign`, or the signing setting, without Inkscape when `icon/AppIcon.icns` is absent, or
when the running interpreter lacks python-docx or lxml. `tests/test_live_guard.py` tests the guard itself, on every host, and
`tests/test_icons.py` checks that both icons parse as square SVG on the approved tile, with no
text.

The same live check by hand, from this folder, with `$SCRATCH` a scratch folder of the
operator's choosing and `$PYTHON` an interpreter with python-docx and lxml:

```bash
"$PYTHON" app.py --mode install-app --python "$PYTHON" --dry-bundle "$SCRATCH/bundle"
codesign --verify --strict --verbose=2 "$SCRATCH/bundle/Retrolog.app"
```

The dry bundle installs nothing and writes nothing under the home; `codesign` accepting
it shows the review scripts under `Contents/Resources/web/vendor/` are inside the seal.
