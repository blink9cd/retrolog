# The Retrolog Dock app's page

The page the Retrolog Dock app shows in its window: plain HTML, CSS, and ES modules served
verbatim, with no framework, no build step, and no network. It talks to the app's Python
backend only through the `page_app_kit` bridge (see the kit's app README).

## The page

`index.html` holds the shell: the New project and Open project buttons, the open folder's
name (its whole path, home written `~`, as the tooltip), the notice bars (the transient
notice bar and the persistent setup warning bar), an error panel for a backend failure (the
shell's stderr tail), the Settings view (shown only in the separate Settings window at
`index.html#settings`), and the stages sidebar with one main view
at a time (defaulting to Survey on project open). With no project open the sidebar and every
main view are hidden and inert, and one centered prompt, "Open a project folder, or start a
new one.", offers New project and Open project in their place; the separate Settings window
remains reachable from the app menu even with no project open. Its Content-Security-Policy
sets `default-src 'self'` and `img-src 'self' data:` (for the empty data-URI favicon), with `base-uri` and `form-action` set to `'none'`, so the page loads its
own module and two stylesheets (`css/app.css`, with every color as a custom property per
scheme, and `css/frame.css`, the notice bars, the prompt, and the run dots), and the review
tool's three classic scripts, and nothing else.

The notice bar shows one notice at a time, a new one replacing the last, with an optional
action button and a Dismiss button. Alongside transient notices (refusals, warnings, and
info), a persistent setup warning bar alerts when the open project is missing its lists
folder or its TMDb token needs attention, offering an `Open Settings…` action button that
jumps straight to that section in Settings. Each notice has a kind, which sets its tint: a
`refusal` (red) of a backend action, headed "Couldn't" and the action in plain words, its
detail the backend's reason, or for a folder that holds no project the fixed "That folder
isn't a Retrolog project." with what to choose instead; a `warning` (amber), such as the
missing backend, missing setup, or a recent folder no longer there; and `info`, a line the
page reports (opened, saved, copied). Paths in a notice have
any `/Users/<name>` or `/home/<name>` prefix written `~`: no reply names the home folder, so
it is matched by its shape. Refusals of `review-load`, `review-save`, `review-apply`,
`check-handover`, and `record-handover` never reach the bar: each shows in its own pane's
line, so their entries in `ACTION_VERBS` serve only the bar's fallback, should one ever be
sent there. Each run row in the sidebar has a dot before its state, gray
for not run, green done, amber stale or stopped, and red refused; it is hidden from screen
readers, since the text says the same. A run Stop or its time limit ended this session
reads "Stopped" in the state's place, with no counts beside it: a stop is the operator's
choice, not a failure. Its pane's first line says when, "Stopped today at 12:35 PM.",
followed by the last recorded run when there is one; only a stage that never ran reads "Not
run yet." A Review row's dot is for its undecided count alone, never a
run's outcome: gray with no resolve this session, amber while any entry is undecided, and
green at none.

Every time the page shows (a stage's last run or stop, a round's handover) reads in words, in the
machine's local time: "today at 12:22 PM", "yesterday at 12:22 PM", or "Dec 14 at 12:22
PM" (with the year when it is not this year), and the element's tooltip holds the full ISO
time. A run's review kinds and its other counts are rows of one table (Kind, Count, What to
do, the What to do cell empty for a plain count), hidden with its heading while it has no
rows; the export pane lists a round's files below it. The Report heading and box are hidden
while the report is empty, as after a stop.

Those scripts (`review_storage.js`, `review_view.js`, `review.js`, in the order the review
tool inlines them) load from `vendor/`, where the app's manifest places them (`web_extra`),
deferred so they run after parsing and before the module. `review.js` starts the tool's
standalone page on load; with no review data in this page, that start only unhides its
`#unreadable` note, which `index.html` keeps inside a hidden holder.

| Module                   | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `js/main.js`             | The entry point: `startApp(document, window)`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `js/calls.js`            | The page's ways to the shell: `call`, one backend action at a time (the shell answers a second one `busy`; native actions such as Stop's `cancel`, `open-file`, `open-settings`, and `sync-window` skip the wait), `ask`, which shows a bridge failure in the problem panel, and `copy`, the clipboard, which says how it went in the notice bar.                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `js/app.js`              | The controller: routes `index.html#settings` to `settings_window.js`, and in the main window handles starting, opening, and closing a project (from the buttons and the shell's File menu), opening the separate Settings window via `open-settings`, syncing project and token state over `sync-window` / `window-sync`, stopping first a run, an export, or a review's Apply in flight, and the sidebar. An open that a later open or Close overtook writes nothing.                                                                                                                                                                                                                                                                                                       |
| `js/settings_window.js`  | The separate Settings window (`index.html#settings`): hides main-window chrome (toolbar, notices, empty prompt, workspace, and Done button), shows `#view-settings` filling the window, applies incoming `window-sync` updates, handles `menu` `"settings"` focus/scroll jumps and token refreshes, and sends `sync-window` back after saves or token checks. Also exports the shared `pushWindowSync`, `isWindowSync`, and `mergeMainSync` helpers.                                                                                                                                                                                                                                                                                                                         |
| `js/settings_pane.js`    | The Settings view (`This project`, `App`, and `Config files`): the project folder (Show in Finder), the lists folder (the native folder panel), the excludes, the TMDb token status (`secret-status`) and native secure entry sheet (`open-secret-sheet`), and `Edit…` (guided form), `Open in Editor` (`open-file`), and `Show in Finder` (`reveal`) rows for `rules.toml`, `overrides.toml`, and `export.toml`. Also exports the setup notice and run-blocking rules (`settingsNotice`, `runBlockReason`).                                                                                                                                                                                                                                                                 |
| `js/config_editor.js`    | Guided form editor for `rules.toml` and `export.toml`, backed by `read-config` and `save-config` with loader validation and atomic writes. Disables Save and offers Open in Editor when a file has TOML syntax errors, warns and confirms before stripping existing TOML comments or dropping `cutoff`/`omit` entries when disabling an export service, and validates numeric inputs strictly rather than coercing invalid values.                                                                                                                                                                                                                                                                                                                                           |
| `js/config_forms.js`     | Builds the labeled guided form controls for `rules.toml` and `export.toml`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `js/doctor_panel.js`     | Renders the `Preflight / Doctor` checklist triggered by the manifest's `doctor_action` menu item.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `js/run_view.js`         | The run view for survey, parse, and both resolves: Run, Stop, the elapsed time, Copy command, the outcome, the review kinds with the operator's action for each, the files to exclude after a parse (`exclude_box.js`), the other counts, and the report, followed by survey's `report.md` or parse's review items as the reply bounded them. Missing setup disables Run with an inline hint; a pre-run broken-TOML refusal shows the loader error with `Open in Editor`; a film resolve refused for its token offers the native secret sheet button beside Run; a list the reply cut says so, with Show in Finder for the whole.                                                                                                                                            |
| `js/text.js`             | Small text helpers: a report's first line, a folder's name, the elapsed time.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `js/elements.js`         | The page's elements by id, grouped by the view that wires them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `js/review_pane.js`      | The review pane: the review tool's own `RetrologReview.mount` over the bridge, its catalog links drawn as text with Copy (`linkAsText`), since the app's window opens no link. `review-load` gives the review and the answers autosaved for it; each choice is saved with `review-save` 500 ms after the operator pauses; Forget saves none (and on paginated reviews confirms across all pages first and resets rendered selections once cleared, while preserving pending/mid-flight picks and resetting `page.kept` on failure); page switches and Apply flush what waits (including any in-flight save, aborting cleanly if saving fails), sending the picks to `review-apply` with Stop shown while it runs, updating `project.inputs`, and offering the resolve again. |
| `js/review_helpers.js`   | Pure formatting helpers and pagination bar builder shared by `review_pane.js` (`reviewData`, `answersMap`, `appliedText`, `paginationText`, `buildPagination`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `js/export_pane.js`      | The export pane, one service at a time: the account export (the native file panel), Dry run, Run round, and (Letterboxd) Run test film, with Stop, and the run's outcome, kinds with actions, files, and report; a pre-run broken-TOML refusal shows the loader error with `Open in Editor`; the sidebar row shows the run's counts. It offers Copy command for a dry run and a test film, never for a real round, since the backend numbers each new round and writes its `round.json`; a round run directly from the shell would have no handover guard. At the Letterboxd round it shows probe's and restore's command lines, which the app never runs, and once a round is handed over, Confirm against a fresh account export (a dry run on a newly chosen export).     |
| `js/handover_view.js`    | The handover checklist: the round picked from the project reply's `rounds` (newest first; no folder name is typed), `check-handover` for it, each gate as a row, a tick box for each operator gate whose `tick` is not null (storing that exact value in `project.json`'s `ticks`), and Hand over, on only when every gate passes. It posts the native confirm; only `confirmed: true` goes on to `record-handover`, and only a logged handover reveals the round's folder.                                                                                                                                                                                                                                                                                                  |
| `js/run_shared.js`       | What the run view and the export pane draw alike: the stopped outcomes, a kind row, the pane's first line (the last run, or when this session's run stopped) and its tooltip, broken-TOML refusal boxes (`tomlErrorFrom`, `mountTomlErrorBox`), the shown run's core (the kinds table and the Report, hidden when empty), the sidebar's counts (`stopped` for a run Stop or its time limit ended), and `viewCheck`, the check every async handler makes after each await that the pane still shows what it showed, in the same project.                                                                                                                                                                                                                                      |
| `js/exclude_box.js`      | The files a parse listed as `no-medium` or `read-error`, each with **Exclude this file** (its exact path from the lists folder, glob characters escaped), and **Open Settings…** at Excludes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `js/sidebar.js`          | The sidebar's rows: each stage's last outcome with its dot (`dotState`), or "Stopped" for this session's stopped run, Stale mark, and this session's counts; each Review row's undecided count from its medium's latest resolve this session, with a dot for that count (`reviewDotState`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `js/notice_bar.js`       | The notice bar: shows a notice from `notice.js` (its kind as the class, headline, detail, and optional action button as text), replacing the last, and hides it on Dismiss.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `js/open_state.js`       | The frame with and without a project: the header's folder name and tooltip, and the workspace or the no-project prompt.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `js/reveal_line.js`      | A line naming a project file with Show in Finder (native `reveal`): a reply's cut notice (`truncated`, `whole`), and the review page `review_page_line.js` names. A cut notice whose whole lies in a round folder shows its text with no Show in Finder, since a round's files are held.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `js/review_page_line.js` | A review too large for the pane: the refusal's page, the runnable `retrolog_review --mode page` line that writes it (`command-line`'s `review-page`) with Copy, and Show in Finder only once the page exists.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

The run requests are `{folder}` for `run-survey` and `run-parse`, `{folder, medium}` for
`run-resolve`, and `{folder, service, mode}` for `run-export`; `command-line` takes
`{folder, run, fields}`, `run` being the run's action, or `probe` with `{round}` and
`restore` with `{backup}`.
After a run the page takes the project, its `stages`, its `inputs`, and its `rounds` from the
reply when the reply carries them, and otherwise reads the project again.
A reply without `inputs` or `rounds` keeps the last ones known. The sidebar's counts are this session's latest run
of each stage, so a reopened project shows none until a stage runs again.

Opening a project while a run, an export, or a review's Apply is in flight stops it first:
the shell runs one backend action at a time, so the new folder could not be checked until the
run ended, up to an hour for resolve. A folder then refused leaves the open project as it was,
the run, export, or Apply shown as stopped and its buttons free again: the export and review
panes keep their own count of projects, bumped only when the project is replaced or closed, so
a refused Open does not orphan what was running there. A refused Open cancels nothing else
either: an earlier Open already accepted and still reading its files goes on to show its
project whole, so the page is never left with one project's name over another's panes. An
Open whose reply comes after a later Open or Close was asked is dropped before it changes
anything, and one overtaken while it reads its files by a later accepted Open or a Close
stops there, the later one replacing all it set.

## The pure modules

These hold every decision the page makes that a test can reach without a browser. None of
them writes to the DOM: the page puts every string they return there through `textContent`.

| Module               | What it answers                                                                                                                                                                                                                                                                         |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `js/bridge.js`       | `createBridge(post, onEvent)`: request ids, the map of calls waiting for a reply, the kit's error kinds, and the events (a menu item, a missing recent folder) the shell sends unasked.                                                                                                 |
| `js/stages.js`       | `staleStages(project)`: which stages a saved TOML, an appended override, or a later run of the stage before has outdated.                                                                                                                                                               |
| `js/notice.js`       | Each notice as data: `refusalNotice(action, report)` with the plain-words phrase for every manifest action (`ACTION_VERBS`, held to the manifest by a test), `infoNotice`, `warningNotice` (with optional action button), and `shortenPaths`, which writes a home folder prefix `~`.    |
| `js/outcome.js`      | A run's `outcome` as a label, and its `kinds` as rows: each review kind that occurred, with the operator's action for it, and every other count as a tally.                                                                                                                             |
| `js/kind_actions.js` | Data only: the per-kind action tables, quoted from each tool's companion doc (a test reads those docs and fails when a row here drifts from them), and `APP_ACTIONS`, the few the app words its own way.                                                                                |
| `js/when.js`         | `readableTime(value, clock)`: an ISO time as "today at ...", "yesterday at ...", or "Dec 14 at ...", in the clock's time zone (local when none); `timePhrase`, the same after a verb ("on Dec 14 at ..."); `isTime`. A value that is no ISO time is shown as given.                     |
| `js/gates.js`        | The handover gates as display rows (only the gates the reply holds), whether the round may be handed over, and `confirmMessage(summary, handedOver)`: the native confirm, kept within the kit's limits, with each control or format character from data (a file name, a date) replaced. |

## The stage keys

`staleStages` reads `project.stages`, keyed `survey`, `parse`, `resolve-film`,
`resolve-book`, `export-letterboxd`, and `export-goodreads`, and `project.inputs`, the
current SHA-256 of each TOML by file name (`rules.toml`, `overrides.toml`, `export.toml`,
null when the file does not exist yet). A stage's recorded `inputs` is the SHA-256 of the
one TOML it reads.

A stage is stale when its TOML changed since it ran, or when the stage it builds on ran
after it. Staleness is transitive: a stale stage marks every stage downstream of it stale,
so a saved `rules.toml` marks parse, both resolves, and both exports. A stage never run is
not stale and passes nothing on.

## Tests

`npm test` runs the `node --test` suites in `tests/` at 100% line, branch, and function
coverage of `js/`. The DOM modules are driven through the real `index.html` in jsdom, with a
fake shell (`tests/dom_helpers.mjs`); the review pane's suites also run the review tool's own scripts in that page, as the app's window does. `tests/test_eslint_rules.mjs` probes the text-safety
lint rule: every markup sink is still refused, and the clipboard's own `write` is not. `tests/mock_bridge.js` stands in for the Swift shell: it answers queued
replies later, as the shell does, and refuses a confirm over the kit's limits, so a confirm
the page builds is proven to be one the shell would show. The suites read the reply
fixtures in `../samples/replies/` and the kit's sample confirm.

`npm run e2e` runs the Playwright specs in `tests/e2e/` in WebKit, at the app window's
minimum size (820 by 600) and a desktop size (1440 by 900). Before they run,
`dev/stage.mjs` writes a staged copy of the page whose `index.html` loads
`dev/mock_bridge.js` (after `dev/mock_tomls.js` and `dev/mock_panes.js`, its broken-TOML, review, and export helpers) ahead of the
module, with the reply fixtures, the sample project, and the manifest's `web_extra` scripts
under `vendor/`, and `loopback_site` serves it on a loopback port. Set `GATE_PYTHON` to a Python 3.12 or later
interpreter (default `python3`) to run `loopback_site`. The browser mock answers in the backend's envelope
over an in-memory set of projects; `mockBridge.brokenToml` simulates pre-run broken-TOML
refusals, and its input digests are a stand-in, not SHA-256. Its handover
gates pass G1 to G3 and judge G4 to G6 from the project's ticks against stand-in digests. Neither `dev/`
nor `tests/` ships: the app bundles `index.html`, `css/`, and `js/`.

For a look by hand or a Lighthouse run, stage the page (`npm run stage -- --out <folder>`)
and serve that folder; `/sample.html` opens the sample project at load.

Install `node_modules` first with `npm ci --ignore-scripts`. `package.json` defines `npm test`
(unit suites with 100% coverage), `npm run e2e` (Playwright specs), and `npm run stage`
(stage the page for manual inspection); prettier, html-validate, stylelint, and eslint are
installed as devDependencies and can be run via `npx`.
