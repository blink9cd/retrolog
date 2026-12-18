// mock_bridge.js: a stand-in for the app's Swift shell, for the node suites.
//
// Never shipped: the tests import it, and it touches no DOM, file, or network.
// `createMockShell()` gives the `post` a bridge is built over and answers each
// posted message the way the shell does: later (never inside `post`), through
// the `receive` handed to `connect`, as JSON text, with `{id, ok: true, reply}`
// or `{id, ok: false, error: {kind, detail}}`.
//
// - A backend action answers with the next reply queued for it by
//   `queue(action, reply)` (a fixture's `reply` envelope), or `{error}` when the
//   queued value carries one; with nothing queued it is `unknown-action`.
// - `confirm` is checked against the kit's limits (K2): title 1 to 120, message
//   1 to 2000, confirm 1 to 40, no format character, and newline the only
//   control character, in the message only. Over a limit or malformed it is a `native` error and no sheet;
//   otherwise `{confirmed}`, the answer set by `answerConfirm` (default false).
// - `calls` lists every posted message; `sheets` every confirm request shown.

/** The kit's confirm limits, in characters. */
export const CONFIRM_LIMITS = Object.freeze({
  title: 120,
  message: 2000,
  confirm: 40,
});

// Every control and format character; the message alone may hold a newline.
const CONTROL = /[\p{Cc}\p{Cf}]/u;
const CONTROL_BUT_NEWLINE = /[^\n\P{Cc}]|\p{Cf}/u;

/**
 * Why a confirm request would be refused, or null when the shell would show it.
 * @param {any} request
 * @returns {string | null}
 */
export function confirmRefusal(request) {
  for (const field of ["title", "message", "confirm"]) {
    const value = request?.[field];
    if (typeof value !== "string") {
      return `${field} is not a string`;
    }
    const length = [...value].length;
    if (length < 1 || length > CONFIRM_LIMITS[field]) {
      return `${field} is ${length} characters`;
    }
    const pattern = field === "message" ? CONTROL_BUT_NEWLINE : CONTROL;
    if (pattern.test(value)) {
      return `${field} holds a control or format character`;
    }
  }
  return null;
}

/** A mock shell; see the file comment. */
export function createMockShell() {
  const calls = [];
  const sheets = [];
  const queued = new Map();
  let receive = () => false;
  let confirmed = false;

  const send = (message) =>
    setTimeout(() => receive(JSON.stringify(message)), 0);

  function answerConfirm(id, request) {
    const refusal = confirmRefusal(request);
    if (refusal !== null) {
      send({ id, ok: false, error: { kind: "native", detail: refusal } });
      return;
    }
    sheets.push(request);
    send({ id, ok: true, reply: { confirmed } });
  }

  function answerBackend(id, action) {
    const next = (queued.get(action) ?? []).shift();
    if (next === undefined) {
      send({
        id,
        ok: false,
        error: { kind: "unknown-action", detail: action },
      });
    } else if (next.error !== undefined) {
      send({ id, ok: false, error: next.error });
    } else {
      send({ id, ok: true, reply: next });
    }
  }

  function post(message) {
    calls.push(JSON.parse(JSON.stringify(message)));
    if (message.action === "confirm") {
      answerConfirm(message.id, message.request);
    } else {
      answerBackend(message.id, message.action);
    }
  }

  return {
    post,
    calls,
    sheets,
    connect(handler) {
      receive = handler;
    },
    queue(action, reply) {
      queued.set(action, [...(queued.get(action) ?? []), reply]);
    },
    answerConfirm(answer) {
      confirmed = answer;
    },
    emit: send,
  };
}
