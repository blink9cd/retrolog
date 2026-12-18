// bridge.js: the page's side of the bridge to the app's Swift shell.
//
// The page_app_kit contract (page_app_kit/app/README.md), as this page
// speaks it. `createBridge(post, onEvent)` returns
// `{call, receive, pendingCount}`. `call(action, request)` posts
// `{id, action, request}` through the injected `post` (the page passes
// `window.webkit.messageHandlers.pageApp.postMessage`; tests pass a recorder
// or the mock shell) and returns a promise of the reply. The shell answers by
// calling `receive(message)`, exposed to it as `pageApp.receive`, with JSON
// text (or, in tests, an object):
//
// - `{id, ok: true, reply}` resolves the call with that id to `reply`;
// - `{id, ok: false, error: {kind, detail}}` rejects it with a BridgeError
//   (a kind outside ERROR_KINDS becomes "bad-message", its kind kept in the
//   detail);
// - a message with no id is an event (`{event: "menu", item}`) for `onEvent`.
//
// `receive` never throws: the shell has nobody to hand an exception to, so an
// unreadable message, or a reply to no pending call (a late answer after
// Stop), is dropped and `receive` returns false.

/** The ids the shell accepts. */
export const ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;

/** Every error kind the shell sends (US spelling: "canceled"). */
export const ERROR_KINDS = Object.freeze([
  "busy",
  "unknown-action",
  "bad-message",
  "timeout",
  "canceled",
  "backend",
  "native",
]);

/** A failed call: `kind` is one of ERROR_KINDS, `detail` the shell's words. */
export class BridgeError extends Error {
  /**
   * @param {string} kind
   * @param {string} detail
   */
  constructor(kind, detail) {
    super(`${kind}: ${detail}`);
    this.name = "BridgeError";
    this.kind = kind;
    this.detail = detail;
  }
}

/**
 * `message` as an object, parsing it when it arrives as JSON text; null when
 * it is neither.
 * @param {unknown} message
 * @returns {Record<string, any> | null}
 */
function readMessage(message) {
  let value = message;
  if (typeof message === "string") {
    try {
      value = JSON.parse(message);
    } catch {
      return null;
    }
  }
  const isObject =
    value !== null && typeof value === "object" && !Array.isArray(value);
  return isObject ? /** @type {Record<string, any>} */ (value) : null;
}

/**
 * The BridgeError an `ok: false` message stands for.
 * @param {unknown} error
 */
function errorFrom(error) {
  const known = readMessage(error);
  if (known === null || typeof known.kind !== "string") {
    return new BridgeError("bad-message", "the shell sent an unreadable error");
  }
  const detail = String(known.detail ?? "");
  if (!ERROR_KINDS.includes(known.kind)) {
    // A kind the page cannot act on is a contract break; keep it in the detail.
    return new BridgeError(
      "bad-message",
      `unknown error kind ${known.kind}: ${detail}`,
    );
  }
  return new BridgeError(known.kind, detail);
}

/**
 * A bridge client over `post`, routing events to `onEvent`.
 * @param {(message: {id: string, action: string, request: object}) => void} post
 * @param {(event: Record<string, any>) => void} onEvent
 */
export function createBridge(post, onEvent) {
  /** @type {Map<string, {resolve: (reply: any) => void, reject: (error: Error) => void}>} */
  const pending = new Map();
  let counter = 0;

  /**
   * Post one action and wait for its reply.
   * @param {string} action
   * @param {object} [request]
   * @returns {Promise<any>}
   */
  function call(action, request = {}) {
    if (typeof action !== "string" || !action) {
      throw new TypeError("a bridge call names an action");
    }
    counter += 1;
    const id = `r-${counter}`;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      try {
        post({ id, action, request });
      } catch (error) {
        pending.delete(id);
        reject(new BridgeError("native", /** @type {Error} */ (error).message));
      }
    });
  }

  /**
   * Take one message from the shell; true when it was delivered.
   * @param {unknown} raw
   */
  function receive(raw) {
    const message = readMessage(raw);
    if (message === null) {
      return false;
    }
    if (message.id === undefined) {
      if (typeof message.event !== "string") {
        return false;
      }
      onEvent(message);
      return true;
    }
    const waiter = pending.get(message.id);
    if (waiter === undefined) {
      return false;
    }
    pending.delete(message.id);
    if (message.ok === true) {
      waiter.resolve(message.reply);
    } else {
      waiter.reject(errorFrom(message.error));
    }
    return true;
  }

  /** How many calls still wait for a reply. */
  const pendingCount = () => pending.size;

  return { call, receive, pendingCount };
}
