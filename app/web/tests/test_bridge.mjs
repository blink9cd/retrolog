// The page-side bridge client: ids, the pending map, errors, and events.
import assert from "node:assert/strict";
import test from "node:test";

import {
  BridgeError,
  ERROR_KINDS,
  ID_PATTERN,
  createBridge,
} from "../js/bridge.js";
import { replyText } from "./fixtures.mjs";
import { createMockShell } from "./mock_bridge.js";

/** A bridge whose posts are kept for the test to answer. */
function harness() {
  const posted = [];
  const events = [];
  const bridge = createBridge(
    (message) => posted.push(message),
    (event) => events.push(event),
  );
  return { bridge, posted, events };
}

test("call posts one message with a valid id, action and request", () => {
  const { bridge, posted } = harness();
  bridge.call("run-parse", { folder: "/f" });
  bridge.call("cancel");
  assert.equal(posted.length, 2);
  assert.equal(posted[0].action, "run-parse");
  assert.deepEqual(posted[0].request, { folder: "/f" });
  assert.deepEqual(posted[1].request, {});
  for (const message of posted) {
    assert.match(message.id, ID_PATTERN);
  }
  assert.notEqual(posted[0].id, posted[1].id);
});

test("ID_PATTERN and ERROR_KINDS are the kit's contract", () => {
  assert.equal(ID_PATTERN.source, "^[A-Za-z0-9-]{1,64}$");
  assert.deepEqual(ERROR_KINDS, [
    "busy",
    "unknown-action",
    "bad-message",
    "timeout",
    "canceled",
    "backend",
    "native",
  ]);
});

test("a reply resolves the matching call, out of order", async () => {
  const { bridge, posted } = harness();
  const first = bridge.call("run-parse");
  const second = bridge.call("run-survey");
  assert.equal(
    bridge.receive({ id: posted[1].id, ok: true, reply: { n: 2 } }),
    true,
  );
  assert.equal(
    bridge.receive(JSON.stringify({ id: posted[0].id, ok: true, reply: 1 })),
    true,
  );
  assert.equal(await first, 1);
  assert.deepEqual(await second, { n: 2 });
  assert.equal(bridge.pendingCount(), 0);
});

test("pendingCount follows the calls still waiting", () => {
  const { bridge, posted } = harness();
  bridge.call("run-parse");
  bridge.call("run-survey");
  assert.equal(bridge.pendingCount(), 2);
  bridge.receive({ id: posted[0].id, ok: true, reply: {} });
  assert.equal(bridge.pendingCount(), 1);
});

test("ok false rejects with the error's kind and detail", async () => {
  const { bridge, posted } = harness();
  const pending = bridge.call("run-resolve");
  bridge.receive({
    id: posted[0].id,
    ok: false,
    error: { kind: "canceled", detail: "stopped" },
  });
  await assert.rejects(pending, (error) => {
    assert.ok(error instanceof BridgeError);
    assert.equal(error.name, "BridgeError");
    assert.equal(error.kind, "canceled");
    assert.equal(error.detail, "stopped");
    assert.equal(error.message, "canceled: stopped");
    return true;
  });
});

test("a malformed error still rejects, as a bad message", async () => {
  const { bridge, posted } = harness();
  const pending = bridge.call("run-parse");
  bridge.receive({ id: posted[0].id, ok: false, error: "boom" });
  await assert.rejects(pending, { kind: "bad-message" });
});

test("an error with no detail rejects with an empty detail", async () => {
  const { bridge, posted } = harness();
  const pending = bridge.call("run-parse");
  bridge.receive({ id: posted[0].id, ok: false, error: { kind: "busy" } });
  await assert.rejects(pending, { kind: "busy", detail: "" });
});

test("an error kind outside the contract is a bad message", async () => {
  const { bridge, posted } = harness();
  const pending = bridge.call("run-parse");
  bridge.receive({
    id: posted[0].id,
    ok: false,
    error: { kind: "exploded", detail: "boom" },
  });
  await assert.rejects(pending, {
    kind: "bad-message",
    detail: "unknown error kind exploded: boom",
  });
});

test("a reply is delivered once; a repeat or a stranger is ignored", async () => {
  const { bridge, posted } = harness();
  const pending = bridge.call("run-parse");
  const answer = { id: posted[0].id, ok: true, reply: {} };
  assert.equal(bridge.receive(answer), true);
  assert.equal(bridge.receive(answer), false);
  assert.equal(bridge.receive({ id: "r-999", ok: true, reply: {} }), false);
  await pending;
});

test("messages without an id are events for onEvent", () => {
  const { bridge, events } = harness();
  assert.equal(bridge.receive({ event: "menu", item: "new" }), true);
  assert.equal(
    bridge.receive('{"event": "recent-missing", "path": "/x"}'),
    true,
  );
  assert.deepEqual(events, [
    { event: "menu", item: "new" },
    { event: "recent-missing", path: "/x" },
  ]);
});

test("unreadable messages are dropped, never thrown", () => {
  const { bridge, events } = harness();
  for (const junk of ["{not json", "null", "[1]", 7, null, { item: "x" }]) {
    assert.equal(bridge.receive(junk), false);
  }
  assert.deepEqual(events, []);
});

test("a post that throws rejects the call and forgets it", async () => {
  const bridge = createBridge(
    () => {
      throw new Error("no handler");
    },
    () => {},
  );
  await assert.rejects(bridge.call("run-parse"), {
    kind: "native",
    detail: "no handler",
  });
  assert.equal(bridge.pendingCount(), 0);
});

test("an action name is required", () => {
  const { bridge } = harness();
  assert.throws(() => bridge.call(""), TypeError);
  assert.throws(() => bridge.call(undefined), TypeError);
});

test("ids stay valid and distinct past many calls", () => {
  const { bridge, posted } = harness();
  for (let index = 0; index < 1000; index += 1) {
    bridge.call("probe-interpreter");
  }
  assert.equal(new Set(posted.map((m) => m.id)).size, 1000);
  assert.match(posted.at(-1).id, ID_PATTERN);
});

test("each retrolog reply fixture, as raw text, resolves its call", async () => {
  for (const name of [
    "check-handover-ready",
    "check-handover-todo",
    "refusal",
    "run-export-held",
    "run-parse-exit1",
  ]) {
    const text = replyText(name);
    const fixture = JSON.parse(text);
    const { bridge, posted } = harness();
    const pending = bridge.call(fixture.reply.action, {});
    const raw = text.replace(
      `"id": "${fixture.id}"`,
      `"id": "${posted[0].id}"`,
    );
    assert.equal(bridge.receive(raw), true, name);
    assert.deepEqual(await pending, fixture.reply, name);
  }
});

test("over the mock shell: a queued reply, an unknown action, an event", async () => {
  const shell = createMockShell();
  const events = [];
  const bridge = createBridge(shell.post, (event) => events.push(event));
  shell.connect(bridge.receive);
  shell.queue("probe-interpreter", { schema: 1, result: { ok: true } });
  shell.queue("run-parse", { error: { kind: "busy", detail: "running" } });
  assert.deepEqual(await bridge.call("probe-interpreter"), {
    schema: 1,
    result: { ok: true },
  });
  await assert.rejects(bridge.call("run-parse"), { kind: "busy" });
  await assert.rejects(bridge.call("run-survey"), { kind: "unknown-action" });
  shell.emit({ event: "menu", item: "open" });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual(events, [{ event: "menu", item: "open" }]);
  assert.equal(shell.calls.length, 3);
});
