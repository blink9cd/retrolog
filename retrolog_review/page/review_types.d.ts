// The shapes the page scripts work with, for the type checker only: none of it
// is inlined into the page. The scripts are classic, so these are global
// declarations (this file has no import or export) and their JSDoc names them
// directly. They mirror the data block and picks.json; retrolog_review's Python
// half writes the first and reads the second.

/** One candidate title, as review.json lists it. */
interface Candidate {
  title: string;
  original_title: string;
  year: number | null;
  creator: string;
  /** A TMDb id for a film, an Open Library work path for a book. */
  id: string;
  isbn13: string;
  votes: number | null;
}

/** One decidable entry: a title and every row it covers. */
interface Entry {
  kind: string;
  medium: string;
  title: string;
  rows: string[];
  detail: string;
  candidates: Candidate[];
}

/** The parts of the data block the page reads, with defaults filled in. */
interface ReviewData {
  review_sha256: string;
  not_shown: { errors: number; applied: number };
  entries: Entry[];
}

/** An answer naming an id, "None of these", or "Skip (do not import)". */
interface IdAnswer {
  tmdb_id?: string;
  ol_work?: string;
  isbn13?: string;
  unresolvable?: boolean;
  skip?: boolean;
}

/** One entry's answer, as stored and as written to picks.json. */
type Answer = "keep" | IdAnswer;

/** Entry key to answer; null is "Type an id" holding no valid id yet. */
type Answers = Map<string, Answer | null>;

/** What the page uses of its window, so tests can hand in a stand-in. */
interface PageWindow {
  /** Optional: a browser with storage switched off may offer none. */
  localStorage?: Storage;
  Blob: typeof Blob;
  URL: Pick<typeof URL, "createObjectURL" | "revokeObjectURL">;
  setTimeout(callback: () => void, ms?: number): unknown;
}

/** One decided entry in picks.json, named by its medium, title and rows. */
interface ReviewPick {
  medium: string;
  title: string;
  rows: string[];
  answer: Answer;
}

/** picks.json's object, as buildPicks makes it. */
interface Picks {
  schema: number;
  review_sha256: string;
  picks: ReviewPick[];
}

/**
 * Where a mounted review keeps its answers. The standalone page passes a
 * localStorage adapter; a host app passes its own. With no savePicks, the
 * Save picks file button is hidden. After forget, save is handed only the
 * answers picked since.
 */
interface ReviewHooks {
  load(): Answers;
  save(answers: Answers): void;
  forget(): void;
  savePicks?: (picks: Picks) => void;
  /**
   * When given, each catalog link is drawn as its URL in selectable text with
   * a Copy button that hands the URL here, for a host whose window opens no
   * link; without it, each is an anchor opening a new tab.
   */
  linkAsText?: (url: string) => void;
}

/** What `mount` returns: the picks and undecided count as they stand now. */
interface MountedReview {
  picks(): Picks;
  undecided(): number;
}

/** The pick rules review.js hands review_view.js on every Page. */
interface ReviewLogic {
  answerFor(entry: Entry, answers: Answers): Answer | null;
  buildPicks(data: ReviewData, answers: Answers): Picks;
  candidateAnswer(medium: string, candidate: Candidate): IdAnswer;
  canonical(answer: Answer): string;
  catalogUrl(medium: string, id: string): string | null;
  classifyTypedId(medium: string, text: string): IdAnswer | null;
  countOf(n: number, word: string): string;
  entryKey(entry: { medium: string; title: string; rows: string[] }): string;
  startingAnswer(entry: Entry): "keep" | null;
}

/** A mounted review's live state, built once by `mount`. */
interface Page {
  doc: Document;
  /** The element the review is drawn into and its controls are found in. */
  host: ParentNode;
  data: ReviewData;
  answers: Answers;
  /** null until Forget; then only the answers picked since, which save gets. */
  kept: Answers | null;
  hooks: ReviewHooks;
  logic: ReviewLogic;
}

/** What review_storage.js exposes as `globalThis.RetrologStorage`. */
interface RetrologStorageApi {
  storageKey(sha: string): string;
  openStorage(win: { localStorage?: Storage }): Storage | null;
  readStored(
    storage: Storage | null,
    sha: string,
  ): { text: string | null; ok: boolean };
  saveAnswers(storage: Storage | null, sha: string, answers: Answers): boolean;
  forgetAnswers(storage: Storage | null, sha: string): boolean;
  isAnswer(value: unknown): boolean;
  isPlainObject(value: unknown): boolean;
  loadAnswers(
    storage: Storage | null,
    sha: string,
  ): { answers: Answers; ok: boolean };
}

/** Set by review_storage.js, which the page inlines ahead of review.js. */
declare var RetrologStorage: RetrologStorageApi;

/** What review_view.js exposes as `globalThis.RetrologReviewView`. */
interface RetrologReviewViewApi {
  make(
    doc: Document,
    tag: string,
    attrs: Record<string, string>,
    text?: string,
  ): HTMLElement;
  find(scope: ParentNode, selector: string): HTMLInputElement;
  render(page: Page): void;
  downloadPicks(doc: Document, win: PageWindow, picks: Picks): void;
}

/** Set by review_view.js, which the page inlines ahead of review.js. */
declare var RetrologReviewView: RetrologReviewViewApi;

/** One entry and the section that shows it. */
interface Slot {
  page: Page;
  entry: Entry;
  index: number;
  part: HTMLElement;
}
