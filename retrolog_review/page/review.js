// The retrolog review page: a section and a choice per title retrolog_resolve
// could not settle alone, and a button saving the choices as picks.json.
//
// A classic script, not a module: retrolog_review inlines it into a plain
// <script> so the page runs from file://, where a module would be refused. This
// file holds the pick logic and the two entry points. `mount` draws a review
// into any element and keeps its answers through hooks its caller hands in;
// `boot`, the only line that runs on load, reads the `review-data` JSON block
// and mounts it into the page with hooks keeping each choice in localStorage
// (until Forget stored picks removes them). The page makes no request of any
// kind; its fixed text is in review.html.
// Its helpers are exposed, frozen, as `globalThis.RetrologReview` for the
// suites and for a host that mounts the review. The types its JSDoc names
// (Entry, Answer, Page and the rest) are declared in review_types.d.ts. The
// storage helpers come from review_storage.js and the drawing from
// review_view.js, both inlined ahead of this file.
"use strict";

(function (root) {
  const { forgetAnswers, isAnswer, isPlainObject } = root.RetrologStorage;
  const { loadAnswers, openStorage, saveAnswers, storageKey } =
    root.RetrologStorage;
  const view = root.RetrologReviewView;
  // The kinds whose resolve result stands unless the operator changes it.
  const KEEP_KINDS = ["most-voted", "variant", "re-searched", "no-isbn"];
  // NUL cannot occur in a title, so medium, title and row never run together.
  const KEY_SEPARATOR = "\u0000";
  // A TMDb id: resolve_columns.TMDB_ID, which a Python test pins this to.
  const TMDB_ID = /^[1-9][0-9]{0,9}$/;
  const WORK_ID = /^\/works\/OL\d+W$/;
  // The ISBN forms resolve's isbn13_or_none accepts: an ISBN-13 of 978 or 979,
  // or an ISBN-10 whose check character alone may be X. Each must also carry
  // its check digit, or --mode overrides would refuse the saved picks. A
  // Python test pins these and the arithmetic below to resolve_isbn's.
  const ISBN13 = /^97[89][0-9]{10}$/;
  const ISBN10 = /^[0-9]{9}[0-9X]$/;
  // Over every character, check included: ISBN-13 weighs them 1, 3, 1, ...
  // modulo 10, ISBN-10 ten down to one modulo 11, X standing for ten.
  const ISBN13_WEIGHTS = [1, 3];
  const ISBN13_MODULUS = 10;
  const ISBN10_MODULUS = 11;
  const ISBN10_X = 10;
  const ISBN_NOISE = /[-\s]/g;
  const TMDB_MOVIE = "https://www.themoviedb.org/movie/";
  const OPEN_LIBRARY = "https://openlibrary.org";
  const PICKS_SCHEMA = 1;
  // The data block's schema, review_read.PAGE_SCHEMA.
  const PAGE_SCHEMA = 1;

  /**
   * An entry's storage key: its medium, title and first row. resolve groups
   * rows by both years too, so one title can make several entries; no row is
   * in two of them, so the first row tells them apart.
   * @param {{medium: string, title: string, rows: string[]}} entry
   */
  function entryKey(entry) {
    return [entry.medium, entry.title, entry.rows[0]].join(KEY_SEPARATOR);
  }

  /** `n word`, with an s unless n is 1. @param {number} n @param {string} word */
  function countOf(n, word) {
    return n + " " + word + (n === 1 ? "" : "s");
  }

  /** What an entry starts on: keep, or undecided (null). @param {Entry} entry */
  function startingAnswer(entry) {
    return KEEP_KINDS.includes(entry.kind) ? "keep" : null;
  }

  /** Whether bare ISBN text carries its check digit. @param {string} bare */
  function isValidIsbn(bare) {
    const digits = [...bare].map((c) => (c === "X" ? ISBN10_X : Number(c)));
    const sum = (/** @type {(at: number) => number} */ weight) =>
      digits.reduce((total, digit, at) => total + weight(at) * digit, 0);
    if (ISBN13.test(bare)) {
      const weights = (/** @type {number} */ at) => ISBN13_WEIGHTS[at % 2];
      return sum(weights) % ISBN13_MODULUS === 0;
    }
    const weights = (/** @type {number} */ at) => bare.length - at;
    return ISBN10.test(bare) && sum(weights) % ISBN10_MODULUS === 0;
  }

  /**
   * Classify a typed id. A film's is a TMDb id; a book's is a work id, or an
   * ISBN of ten or thirteen digits once hyphens and spaces are dropped, its
   * check digit correct.
   * @param {string} medium @param {string} text
   * @returns {IdAnswer | null} null when the text is no valid id.
   */
  function classifyTypedId(medium, text) {
    const id = text.trim();
    const isbn = id.replace(ISBN_NOISE, "").toUpperCase();
    if (medium === "film") return TMDB_ID.test(id) ? { tmdb_id: id } : null;
    if (WORK_ID.test(id)) return { ol_work: id };
    return isValidIsbn(isbn) ? { isbn13: isbn } : null;
  }

  /**
   * The answer picking `candidate` gives; a book's ISBN only if it has one.
   * @param {string} medium @param {Candidate} candidate @returns {IdAnswer}
   */
  function candidateAnswer(medium, candidate) {
    if (medium === "film") return { tmdb_id: candidate.id };
    if (!candidate.isbn13) return { ol_work: candidate.id };
    return { ol_work: candidate.id, isbn13: candidate.isbn13 };
  }

  /**
   * A candidate's catalog page, or null with no usable id. The id must be its
   * catalog's (a film's TMDb id, a book's work key), so the link can never be
   * turned toward another host or path.
   * @param {string} medium @param {string} id @returns {string | null}
   */
  function catalogUrl(medium, id) {
    if (medium !== "film") return WORK_ID.test(id) ? OPEN_LIBRARY + id : null;
    return TMDB_ID.test(id) ? TMDB_MOVIE + id : null;
  }

  /** An answer as text, its keys sorted, so two compare. @param {Answer} a */
  function canonical(a) {
    return JSON.stringify(a, Object.keys(a).sort());
  }

  /**
   * Whether `entry`'s own choices can show `answer`: Keep only where the
   * entry offers it, an id pair only as a candidate's, and a single id as a
   * candidate's or as the id field would take it typed.
   * @param {Entry} entry @param {Answer} answer
   */
  function fitsEntry(entry, answer) {
    if (answer === "keep") return startingAnswer(entry) === "keep";
    if (answer.unresolvable || answer.skip) return true;
    const same = (/** @type {Answer | null} */ other) =>
      other !== null && canonical(other) === canonical(answer);
    const { medium, candidates } = entry;
    if (candidates.some((c) => same(candidateAnswer(medium, c)))) return true;
    const ids = Object.values(answer);
    return ids.length === 1 && same(classifyTypedId(medium, String(ids[0])));
  }

  /**
   * Drop each stored answer its entry cannot show, so an edited store can
   * neither stop the page rendering nor reach the picks file.
   * @param {Entry[]} entries @param {Answers} answers
   */
  function dropUnfit(entries, answers) {
    for (const entry of entries) {
      const key = entryKey(entry);
      const answer = /** @type {Answer} */ (answers.get(key));
      if (answers.has(key) && !fitsEntry(entry, answer)) answers.delete(key);
    }
  }

  /**
   * The answer in force: the operator's, else the entry's starting one.
   * @param {Entry} entry @param {Answers} answers @returns {Answer | null}
   */
  function answerFor(entry, answers) {
    const key = entryKey(entry);
    if (!answers.has(key)) return startingAnswer(entry);
    return /** @type {Answer | null} */ (answers.get(key));
  }

  /**
   * picks.json's object: one pick per decided entry, in entry order, each
   * naming its entry by medium, title and rows (in the data block's order).
   * @param {ReviewData} data @param {Answers} answers
   */
  function buildPicks(data, answers) {
    const picks = [];
    for (const entry of data.entries) {
      const answer = answerFor(entry, answers);
      if (answer === null) continue;
      const { medium, title, rows } = entry;
      picks.push({ medium, title, rows: [...rows], answer });
    }
    return { schema: PICKS_SCHEMA, review_sha256: data.review_sha256, picks };
  }

  /**
   * The page's review, or null when its data block cannot be read or names a
   * schema other than PAGE_SCHEMA. The bare template's `{}` reads as a review
   * with nothing in it.
   * @param {Document} doc @returns {ReviewData | null}
   */
  function readData(doc) {
    const block = doc.getElementById("review-data");
    let raw;
    try {
      raw = JSON.parse(block === null ? "" : String(block.textContent));
    } catch {
      return null;
    }
    if (!isPlainObject(raw)) return null;
    const bare = Object.keys(raw).length === 0;
    if (!bare && raw.schema !== PAGE_SCHEMA) return null;
    const { errors = 0, applied = 0 } = raw.not_shown || {};
    const { review_sha256 = "", entries = [] } = raw;
    return { review_sha256, not_shown: { errors, applied }, entries };
  }

  // The rules review_view.js draws by, handed to it on every Page.
  const LOGIC = Object.freeze({
    answerFor,
    buildPicks,
    candidateAnswer,
    canonical,
    catalogUrl,
    classifyTypedId,
    countOf,
    entryKey,
    startingAnswer,
  });

  /**
   * The answers `hooks.load` gives, keeping only answer shapes, then only
   * those each entry can show: an app's store is no more trusted than a
   * browser's.
   * @param {ReviewData} data @param {ReviewHooks} hooks @returns {Answers}
   */
  function loadedAnswers(data, hooks) {
    /** @type {Answers} */
    const answers = new Map();
    for (const [key, value] of hooks.load()) {
      if (isAnswer(value)) answers.set(key, value);
    }
    dropUnfit(data.entries, answers);
    return answers;
  }

  /**
   * Draw `data`'s review into `host` (an element holding the template's
   * progress line, toggle, entries list and empty note) and keep its answers
   * through `hooks`: `load` once now, `save` after every choice, `forget` from
   * Forget stored picks, and `savePicks`, when given, from Save picks file,
   * which is hidden without it; `linkAsText`, when given, draws each catalog
   * link as selectable text with a Copy button handing it the URL. After Forget, `save` gets only the answers
   * picked since. Safe to call again on the same host, which it redraws.
   * Touches no storage of its own.
   * @param {Element} host @param {ReviewData} data @param {ReviewHooks} hooks
   * @returns {MountedReview}
   */
  function mount(host, data, hooks) {
    const answers = loadedAnswers(data, hooks);
    const doc = host.ownerDocument;
    view.render({ doc, host, data, answers, kept: null, hooks, logic: LOGIC });
    const undecided = () =>
      data.entries.filter((entry) => answerFor(entry, answers) === null).length;
    return Object.freeze({ picks: () => buildPicks(data, answers), undecided });
  }

  /**
   * The standalone page's hooks: this review's answers in `localStorage`
   * under its SHA, each failure shown by the page's own notices. After
   * Forget, storage is dropped, so later picks are not stored again.
   * @param {Document} doc @param {PageWindow} win @param {string} sha
   * @returns {ReviewHooks}
   */
  function storageHooks(doc, win, sha) {
    let storage = openStorage(win);
    // Shown on the first failure and never hidden again: picks already made
    // are no safer for a later write succeeding.
    const notice = () => (view.find(doc, "#storage-notice").hidden = false);
    function load() {
      const { answers, ok } = loadAnswers(storage, sha);
      if (!ok) notice();
      return answers;
    }
    function save(/** @type {Answers} */ answers) {
      if (!saveAnswers(storage, sha, answers)) notice();
    }
    function forget() {
      const forgotten = forgetAnswers(storage, sha);
      storage = null;
      view.find(doc, "#forgotten").hidden = !forgotten;
      view.find(doc, "#forget-failed").hidden = forgotten;
      notice();
    }
    const savePicks = (/** @type {Picks} */ picks) =>
      view.downloadPicks(doc, win, picks);
    return { load, save, forget, savePicks };
  }

  /** Render the page's review into `doc` through `mount`, kept in storage. */
  function init(/** @type {Document} */ doc, /** @type {PageWindow} */ win) {
    const data = readData(doc);
    if (data === null) {
      view.find(doc, "#unreadable").hidden = false;
      return;
    }
    const hooks = storageHooks(doc, win, data.review_sha256);
    mount(/** @type {HTMLElement} */ (doc.body), data, hooks);
  }

  /** Run `init` where there is a page; false where there is none. */
  function boot(/** @type {{document?: Document}} */ scope) {
    if (scope.document === undefined) return false;
    const win = /** @type {PageWindow} */ (/** @type {unknown} */ (scope));
    init(scope.document, win);
    return true;
  }

  const api = Object.freeze({
    boot,
    buildPicks,
    candidateAnswer,
    catalogUrl,
    classifyTypedId,
    countOf,
    entryKey,
    forgetAnswers,
    init,
    isAnswer,
    loadAnswers,
    mount,
    openStorage,
    readData,
    saveAnswers,
    startingAnswer,
    storageKey,
  });
  Object.defineProperty(root, "RetrologReview", { value: api });
  boot(root);
})(globalThis);
