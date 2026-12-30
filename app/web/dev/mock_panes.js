// mock_panes.js: the dev mock's review and export answers, for browser checks
// only.
//
// Never shipped. `dev/stage.mjs` loads it as a classic script just ahead of
// `dev/mock_bridge.js`, which calls `window.mockBackendParts(kit)` once and
// adds the handlers it returns to its own table, keeping the mock's core
// concise. `kit` is the core's shared helpers: `envelope`,
// `entryFor`, `projectResult`, `record`, `digest`, and `state`, the switches a
// test sets through `window.mockBridge`.
//
// The answers follow rl_app.md's shapes over invented data:
//
// - `review-load` answers a two-entry review and the answers `review-save`
//   kept for it; with `state.reviewTooLarge` it is refused as the backend
//   refuses a review too large for the pane, naming the review tool's own page
//   (not yet written).
// - `review-apply` counts the picks and changes `overrides.toml`, so the
//   resolves go stale as after a real apply.
// - `run-export` numbers its rounds from `round-001`, per project folder, lists
//   each in the project's `rounds`, newest first, and records its stage.
// - `check-handover` judges G1 to G3 as passed and G4 to G6 from the
//   project's ticks, with a stand-in digest of the account export's path for
//   the account and of the round's name for its `round.json`. Once a handover
//   is logged on an account export, G4 and G5 read "download a fresh export"
//   with no tick, as the backend's do, until another export is chosen.
//   `record-handover` re-checks and refuses with `failed_gates`, or logs it.
(() => {
  /** The invented review every film or book review-load answers. */
  function sampleReview(medium) {
    const film = medium === "film";
    const candidate = (title, year, id) => ({
      title,
      original_title: title,
      year,
      creator: "Invented Maker",
      id: film ? id : `/works/OL${id}W`,
      isbn13: "",
      votes: 10,
    });
    return {
      schema: 1,
      review_sha256: "c".repeat(64),
      medium,
      not_shown: { errors: 0, applied: 0 },
      entries: [
        {
          kind: "ambiguous",
          medium,
          title: "Placeholder Title One",
          rows: ["2010/seen.txt:3"],
          detail: "two candidates are close in votes",
          candidates: [
            candidate("Placeholder Title One", 1990, "1000001"),
            candidate("Placeholder Title One", 2004, "1000002"),
          ],
        },
        {
          kind: "not-found",
          medium,
          title: "Placeholder Title Two",
          rows: ["2010/seen.txt:7"],
          detail: "no candidate matched",
          candidates: [],
        },
      ],
    };
  }

  /** The operator gates' tick keys, as project.json's `ticks` holds them. */
  const TICK_KEYS = { G4: "fresh_export", G5: "test_film", G6: "remove_first" };

  window.mockBackendParts = (kit) => {
    const { envelope, entryFor, projectResult, record, digest, state } = kit;
    // A switch the core's window.mockBridge sets: see the file comment.
    state.reviewTooLarge = false;
    const answersKept = new Map();
    const log = [];

    function accountDigest(entry, service) {
      const account = entry.project.export?.[service]?.account;
      return typeof account === "string" ? digest(account).repeat(8) : null;
    }

    function operatorGate(entry, service, id, tick) {
      const stored = entry.project.ticks?.[service]?.[TICK_KEYS[id]];
      if (tick === null) {
        const reason = "choose the account export first";
        return { id, state: "fail", reason, tick: null };
      }
      const stale =
        id !== "G6" &&
        log.some((r) => r.service === service && r.account === tick);
      if (stale) {
        const reason =
          "download a fresh export: this one predates the last handover";
        return { id, state: "todo", reason, tick: null };
      }
      if (stored === tick) {
        return { id, state: "pass", tick };
      }
      return { id, state: "todo", reason: "tick needed", tick };
    }

    function judge(entry, service, round) {
      const account = accountDigest(entry, service);
      const gates = [
        { id: "G1", state: "pass" },
        { id: "G2", state: "pass" },
        { id: "G3", state: "pass" },
        operatorGate(entry, service, "G4", account),
      ];
      if (service === "letterboxd") {
        gates.push(operatorGate(entry, service, "G5", account));
      } else {
        gates.push(operatorGate(entry, service, "G6", digest(round).repeat(8)));
      }
      const name = `${service}-001.csv`;
      const files = [{ name, rows: 4 }];
      const summary = {
        service,
        files,
        rows: 4,
        truncated: false,
        whole: null,
      };
      const handedOver =
        log.findLast((r) => r.service === service && r.round === round) ?? null;
      const ready = gates.every((gate) => gate.state === "pass");
      return { ready, handed_over: handedOver, gates, summary, account };
    }

    async function checkHandover(request) {
      const entry = await entryFor(request.folder);
      // The account digest is the log's, never part of the gate reply.
      const result = judge(entry, request.service, request.round);
      delete result.account;
      return envelope("check-handover", result);
    }

    async function recordHandover(request) {
      const entry = await entryFor(request.folder);
      const judged = judge(entry, request.service, request.round);
      const failed = judged.gates.filter((gate) => gate.state !== "pass");
      if (failed.length > 0) {
        const result = { ok: false, failed_gates: failed, record: null };
        const report = `refused: ${failed.map((g) => g.id).join(", ")} not passed\n`;
        return envelope("record-handover", result, 2, report);
      }
      const record = {
        service: request.service,
        round: request.round,
        at: "2026-12-20T18:04:11Z",
        account: judged.account,
        files: judged.summary.files,
        truncated: false,
        whole: null,
      };
      log.push(record);
      const result = { ok: true, failed_gates: [], record };
      return envelope("record-handover", result, 0, "handed over\n");
    }

    function exportResult(entry, service, mode) {
      if (mode === "dry-run") {
        return { kinds: null, held: null, files: [] };
      }
      if (mode === "test-film") {
        return {
          kinds: null,
          held: null,
          files: [{ name: "letterboxd-test.csv", rows: 2 }],
        };
      }
      entry.rounds ??= { letterboxd: [], goodreads: [] };
      const listed = entry.rounds[service];
      const round = `round-${String(listed.length + 1).padStart(3, "0")}`;
      listed.unshift(round);
      const kinds = { files: 1, "rows-sent": 4 };
      if (service === "letterboxd") {
        kinds["logged-no-stars"] = 1;
      }
      const files = [
        { name: `${service}-001.csv`, rows: 4, sha256: "d".repeat(64) },
      ];
      return { kinds, held: 0, files, round };
    }

    async function runExport(request) {
      const entry = await entryFor(request.folder);
      const broken = window.mockBrokenTomlReply(
        "run-export",
        "export.toml",
        state,
        entry,
        projectResult,
        envelope,
      );
      if (broken !== null) {
        return broken;
      }
      const { service, mode } = request;
      if (accountDigest(entry, service) === null) {
        const report = `choose the ${service} account export before exporting\n`;
        return envelope(
          "run-export",
          { exit: 2, outcome: "refused" },
          2,
          report,
        );
      }
      if (mode !== "test-film") {
        record(entry, `export-${service}`, "clean", "export");
      }
      const result = {
        exit: 0,
        outcome: "clean",
        fingerprint: "e".repeat(64),
        truncated: false,
        whole: null,
        ...exportResult(entry, service, mode),
        ...projectResult(entry),
      };
      const report = "films sent: 4\nrows sent: 4\n";
      return envelope("run-export", result, 0, report);
    }

    async function reviewLoad(request) {
      const { medium } = request;
      if (state.reviewTooLarge) {
        const folder = medium === "film" ? "resolved-films" : "resolved-books";
        const page = `${folder}/review.html`;
        const report =
          "this review is too large for the app's review pane; review it on the " +
          `review tool's own page, ${page}, which works standalone: generate it ` +
          "here or copy the command line to write it\n";
        const result = { medium, page, page_exists: false };
        return envelope("review-load", result, 2, report);
      }
      const review = sampleReview(medium);
      const answers = answersKept.get(`${request.folder}|${medium}`) ?? null;
      const total = review.entries.length;
      const pagination = {
        page: 1,
        page_size: 50,
        total_entries: total,
        total_pages: 1,
        start: total > 0 ? 1 : 0,
        end: total,
      };
      const result = {
        review,
        sha: review.review_sha256,
        answers,
        pagination,
      };
      return envelope("review-load", result);
    }

    async function reviewSave(request) {
      const key = `${request.folder}|${request.medium}`;
      if (request.merge === true) {
        const prior = answersKept.get(key) ?? {};
        answersKept.set(key, { ...prior, ...request.answers });
      } else {
        answersKept.set(key, request.answers);
      }
      return envelope("review-save", {});
    }

    async function reviewApply(request) {
      const entry = await entryFor(request.folder);
      const picks =
        request.from_saved === true
          ? Object.values(
              answersKept.get(`${request.folder}|${request.medium}`) ?? {},
            ).filter((value) => value !== null && value !== undefined)
          : request.picks.picks;
      const kept = picks.filter((pick) => pick.answer === "keep").length;
      const previous = entry.tomls.overrides ?? "";
      entry.tomls.overrides = `${previous}# applied ${picks.length}\n`;
      const result = {
        exit: 0,
        outcome: "clean",
        written: picks.length - kept,
        kept,
        undecided: Math.max(0, 2 - picks.length),
        inputs: projectResult(entry).inputs,
      };
      return envelope("review-apply", result, 0, "overrides written\n");
    }

    return {
      "review-load": reviewLoad,
      "review-save": reviewSave,
      "review-apply": reviewApply,
      "run-export": runExport,
      "check-handover": checkHandover,
      "record-handover": recordHandover,
    };
  };
})();
