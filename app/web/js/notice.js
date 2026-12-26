// notice.js: what the page's notice bar says, as data.
//
// Every message above the workspace is a notice of one kind: a refusal of an
// action, a warning, or plain information. A notice has a short headline and
// an optional detail; a refusal's detail is the backend's own reason. Paths in
// the words are shortened so a home folder reads `~`: the page is never told
// where home is (no reply carries it), so the macOS and Linux home roots are
// matched by their shape. Nothing here touches the DOM; notice_bar.js puts the
// strings there through textContent.
import { firstLine } from "./text.js";

/**
 * @typedef {"refusal" | "warning" | "info"} NoticeKind
 * @typedef {{label: string, onClick: () => void}} NoticeAction
 * @typedef {{kind: NoticeKind, headline: string, detail: string,
 *   action?: NoticeAction}} Notice
 */

/**
 * Each backend action named in plain words, for "Couldn't <phrase>." Every
 * action in the app's manifest has one; a test reads the manifest.
 * @type {Readonly<Record<string, string>>}
 */
export const ACTION_VERBS = Object.freeze({
  "new-project": "start a new project",
  "open-project": "open that folder",
  "save-project": "save the project",
  "validate-toml": "validate the TOML file",
  "read-config": "read the config file",
  "save-config": "save the config file",
  doctor: "run preflight checks",
  "probe-interpreter": "check the Python interpreter",
  "command-line": "make the command line",
  "run-survey": "run survey",
  "run-parse": "run parse",
  "run-resolve": "run resolve",
  "run-export": "run the export",
  "read-export-review": "read the export review",
  "run-restore": "run restore",
  "run-probe": "run probe",
  "run-review-page": "generate the review page",
  "recover-project": "recover the project",
  "review-load": "load the review",
  "review-save": "save the review answers",
  "review-apply": "apply the review",
  "check-handover": "check the handover",
  "record-handover": "record the handover",
});

/** The phrase for an action no table row names. */
const UNKNOWN_VERB = "do that";

/** The wording for a folder that holds no project. */
export const NOT_A_PROJECT = Object.freeze({
  headline: "That folder isn't a Retrolog project.",
  detail:
    "It holds no project.json and none of the tools' files. Choose the project folder, not the lists folder.",
});

/** The backend's words for that refusal (rl_app's project check). */
const NOT_A_PROJECT_REASON = "is not a retrolog project";

/** The actions that refuse a folder for holding no project. */
const PROJECT_ACTIONS = Object.freeze(["new-project", "open-project"]);

// A home folder at the start of a path: `/Users/<name>` or `/home/<name>`,
// where the path begins the text or follows a space, quote, bracket, or `=`,
// and the name ends at a separator, a space, closing punctuation, a sentence's
// closing period, or the end. macOS's `Shared` folder beside the homes is
// no one's home.
const HOME_PATH =
  /(?<=^|[\s'"([=])\/(?:Users|home)\/(?!Shared(?=[/\s.,:;'")\]]|$))[^/\s]+?(?=[/\s:;,'")\]]|\.(?:\s|$)|$)/g;

/**
 * `text` with every home folder prefix written `~`. A path outside a home is
 * left as it is.
 * @param {string} text
 */
export function shortenPaths(text) {
  return text.replace(HOME_PATH, "~");
}

/**
 * The notice for a backend refusal of `action`, from its `report`.
 * @param {string} action
 * @param {unknown} report
 * @returns {Notice}
 */
export function refusalNotice(action, report) {
  const reason = firstLine(report);
  if (
    PROJECT_ACTIONS.includes(action) &&
    reason.includes(NOT_A_PROJECT_REASON)
  ) {
    return { kind: "refusal", ...NOT_A_PROJECT };
  }
  const verb = Object.hasOwn(ACTION_VERBS, action)
    ? ACTION_VERBS[action]
    : UNKNOWN_VERB;
  return {
    kind: "refusal",
    headline: `Couldn't ${verb}.`,
    detail: shortenPaths(reason),
  };
}

/**
 * A line the page already shows (saved, opened, copied) as information.
 * @param {string} text
 * @returns {Notice}
 */
export function infoNotice(text) {
  return { kind: "info", headline: shortenPaths(text), detail: "" };
}

/**
 * A warning, with an optional detail and an optional action button.
 * @param {string} headline
 * @param {string} [detail]
 * @param {NoticeAction | null} [action]
 * @returns {Notice}
 */
export function warningNotice(headline, detail = "", action = null) {
  const base = {
    kind: /** @type {const} */ ("warning"),
    headline: shortenPaths(headline),
    detail: shortenPaths(detail),
  };
  return action === null ? base : { ...base, action };
}
