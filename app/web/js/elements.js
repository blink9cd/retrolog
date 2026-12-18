// elements.js: the page's elements, looked up once by id from index.html.
//
// Each group is the element set one view's module wires (`settings_pane.js`,
// `run_view.js`, `review_pane.js`, `export_pane.js` with its
// `handover_view.js`); the ids are index.html's, kept here alone. The review
// tool's own drawing finds its elements inside the review host by itself.

/**
 * The page's elements, looked up once by id.
 * @param {Document} doc
 */
export function findElements(doc) {
  const byId = (/** @type {string} */ id) =>
    /** @type {any} */ (doc.getElementById(id));
  /** @type {(ids: Record<string, string>) => any} */
  const group = (ids) =>
    Object.fromEntries(Object.entries(ids).map(([key, id]) => [key, byId(id)]));
  return {
    ...group({
      problem: "problem",
      problemText: "problem-text",
      problemDismiss: "problem-dismiss",
      workspace: "workspace",
      settingsView: "view-settings",
      projectName: "project-name",
      newProject: "project-new",
      openProject: "project-open",
      emptyPrompt: "empty-prompt",
      emptyNew: "empty-new",
      emptyOpen: "empty-open",
    }),
    noticeBar: group({
      notice: "notice",
      headline: "notice-headline",
      detail: "notice-detail",
      action: "notice-action",
      dismiss: "notice-dismiss",
    }),
    settingsNotice: group({
      notice: "settings-notice",
      headline: "settings-notice-headline",
      detail: "settings-notice-detail",
      action: "settings-notice-action",
      dismiss: "settings-notice-dismiss",
    }),
    toolbar: /** @type {HTMLElement} */ (doc.querySelector("header.toolbar")),
    nav: /** @type {HTMLElement} */ (doc.querySelector("nav.stages")),
    views: {
      run: byId("view-run"),
      review: byId("view-review"),
      export: byId("view-export"),
    },
    settings: group({
      heading: "settings-heading",
      done: "settings-done",
      projectHeading: "settings-project-heading",
      noProject: "settings-no-project",
      projectControls: "settings-project-controls",
      folder: "project-folder",
      lists: "project-lists",
      excludes: "project-excludes",
      reveal: "project-reveal",
      chooseLists: "lists-choose",
      saveExcludes: "excludes-save",
      tokenHeading: "token-heading",
      tokenStatus: "token-status",
      tokenSetup: "token-setup",
      tokenLines: "token-lines",
      tokenCopy: "token-copy",
      configFiles: "config-files",
    }),
    run: {
      ...group({
        heading: "run-heading",
        last: "run-last",
        start: "run-start",
        stop: "run-stop",
        elapsed: "run-elapsed",
        copy: "run-copy",
        blocked: "run-blocked",
        refusal: "run-refusal",
        command: "run-command",
        outcome: "run-outcome",
        note: "run-note",
        kindsHeading: "kinds-heading",
        kindsTable: "run-kinds",
        report: "run-report",
        reportHeading: "report-heading",
      }),
      kinds: doc.querySelector("#run-kinds tbody"),
      tomlError: group({
        box: "run-toml-error",
        headline: "run-toml-error-headline",
        detail: "run-toml-error-detail",
        open: "run-toml-error-open",
      }),
      token: group({
        box: "run-token",
        status: "run-token-status",
        lines: "run-token-lines",
        copy: "run-token-copy",
      }),
      cut: group({
        box: "run-cut",
        text: "run-cut-text",
        reveal: "run-cut-reveal",
      }),
    },
    review: {
      ...group({
        heading: "review-heading",
        status: "review-status",
        host: "review-host",
        entries: "entries",
        apply: "review-apply",
        stop: "review-stop",
        rerun: "review-rerun",
      }),
      page: group({
        box: "review-page",
        text: "review-page-text",
        reveal: "review-page-reveal",
      }),
      pageLine: group({
        command: "review-page-command",
        copy: "review-page-copy",
      }),
    },
    export: findExportElements(byId, group),
  };
}

/**
 * The export pane's elements, its handover checklist's among them.
 * @param {(id: string) => any} byId
 * @param {(ids: Record<string, string>) => any} group
 */
function findExportElements(byId, group) {
  return {
    ...group({
      heading: "export-heading",
      last: "export-last",
      account: "export-account",
      chooseAccount: "export-account-choose",
      dry: "export-dry",
      round: "export-round",
      test: "export-test",
      stop: "export-stop",
      blocked: "export-blocked",
      copyDry: "export-copy-dry",
      copyTest: "export-copy-test",
      command: "export-command",
      refusal: "export-refusal",
      outcome: "export-outcome",
      files: "export-files",
      kindsHeading: "export-kinds-heading",
      kindsTable: "export-kinds",
      report: "export-report",
      reportHeading: "export-report-heading",
      tools: "export-tools",
      probe: "probe-copy",
      restore: "restore-copy",
      toolsCommand: "tools-command",
      fresh: "fresh",
      freshChoose: "fresh-choose",
      freshRun: "fresh-run",
      freshReport: "fresh-report",
    }),
    kinds: byId("export-kinds").querySelector("tbody"),
    tomlError: group({
      box: "export-toml-error",
      headline: "export-toml-error-headline",
      detail: "export-toml-error-detail",
      open: "export-toml-error-open",
    }),
    cut: group({
      box: "export-cut",
      text: "export-cut-text",
      reveal: "export-cut-reveal",
    }),
    handover: {
      ...group({
        round: "handover-round",
        check: "handover-check",
        already: "handover-already",
        go: "handover-go",
        result: "handover-result",
      }),
      gates: byId("handover-gates").querySelector("tbody"),
      cut: group({
        box: "handover-cut",
        text: "handover-cut-text",
        reveal: "handover-cut-reveal",
      }),
    },
  };
}
