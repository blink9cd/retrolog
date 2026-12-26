// calls.js: how the page talks to the shell, one action at a time.
//
// The shell answers a second backend action `busy`, so backend actions go
// through a chain, each starting once the last has settled; the shell's own
// actions (NATIVE_ACTIONS) skip it, so Stop's `cancel` reaches the shell while
// a run holds the chain. `ask` is `call` with a bridge failure shown in the
// problem panel, and `copy` writes the clipboard and says how it went.
import { BridgeError } from "./bridge.js";
import { infoNotice, warningNotice } from "./notice.js";

/** The shell's own actions, answered in Swift; they skip the backend chain. */
export const NATIVE_ACTIONS = Object.freeze([
  "choose-folder",
  "choose-file",
  "save-file",
  "reveal",
  "open-file",
  "open-recent",
  "open-settings",
  "sync-window",
  "open-secret-sheet",
  "secret-status",
  "cancel",
  "confirm",
]);

const CLIPBOARD_REFUSED =
  "The clipboard refused the text: select it and copy it by hand.";

/**
 * The page's three ways to the shell, over `bridge`.
 * @param {{call: (action: string, request: object) => Promise<any>}} bridge
 * @param {{problem: (text: string) => void,
 *   notify: (notice: import("./notice.js").Notice) => void,
 *   clipboard: () => {writeText: (text: string) => Promise<void>}}} deps
 */
export function makeCalls(bridge, deps) {
  let chain = Promise.resolve();

  /**
   * One entry point: native actions go at once, backend actions in turn.
   * @param {string} action
   * @param {object} request
   */
  function call(action, request) {
    if (NATIVE_ACTIONS.includes(action)) {
      return bridge.call(action, request);
    }
    const next = chain.then(() => bridge.call(action, request));
    chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  /**
   * `call` with a bridge failure shown in the problem panel; null then. A
   * canceled call is the operator's own doing, so it says nothing.
   * @param {string} action
   * @param {object} request
   */
  async function ask(action, request) {
    try {
      return await call(action, request);
    } catch (error) {
      if (!(error instanceof BridgeError)) {
        throw error;
      }
      if (error.kind !== "canceled") {
        deps.problem(`${action} failed (${error.kind}): ${error.detail}`);
      }
      return null;
    }
  }

  /** @param {string} text @param {string} done */
  async function copy(text, done) {
    try {
      await deps.clipboard().writeText(text);
      deps.notify(infoNotice(done));
    } catch {
      deps.notify(warningNotice(CLIPBOARD_REFUSED));
    }
  }

  return { call, ask, copy };
}
