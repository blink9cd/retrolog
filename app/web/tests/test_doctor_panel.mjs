// Preflight / Doctor menu item and panel rendering.
import assert from "node:assert/strict";
import test from "node:test";

import { buildDoctorRow, mountDoctorPanel } from "../js/doctor_panel.js";
import {
  FOLDER,
  byId,
  defaultAnswers,
  envelope,
  loadPage,
  opened,
  settle,
  started,
} from "./dom_helpers.mjs";

const OK_DOCTOR = {
  ok: true,
  checks: [
    { id: "python", label: "Python", status: "ok", detail: "3.12" },
    { id: "token", label: "TMDb token", status: "warn", detail: "Not set" },
  ],
};

const FAIL_DOCTOR = {
  ok: false,
  checks: [
    { id: "python", label: "Python", status: "fail", detail: "missing docx" },
    { id: "other", label: "Custom", status: "custom", detail: "info" },
  ],
};

test("App > Preflight / Doctor menu event runs doctor with or without an open project", async () => {
  const answers = defaultAnswers({
    doctor: () => envelope(OK_DOCTOR),
  });
  const { win, posted } = started(answers);
  win.pageApp.receive({ event: "menu", item: "doctor", target: "doctor" });
  await settle();
  assert.equal(byId(win, "doctor-panel").hidden, false);
  assert.equal(
    byId(win, "doctor-summary").textContent,
    "All required preflight checks passed.",
  );
  assert.equal(byId(win, "doctor-list").children.length, 2);
  assert.deepEqual(posted.at(-1).request, {});

  // Re-run button re-invokes doctor; Dismiss hides the panel.
  byId(win, "doctor-rerun").click();
  await settle();
  assert.equal(posted.filter((m) => m.action === "doctor").length, 2);
  byId(win, "doctor-dismiss").click();
  assert.equal(byId(win, "doctor-panel").hidden, true);
});

test("Doctor passes open project folder, handles failures, refusals, and null replies", async () => {
  const answers = defaultAnswers({
    doctor: () => envelope(FAIL_DOCTOR),
  });
  const { win, posted } = await opened(answers);
  win.pageApp.receive({ event: "menu", item: "doctor" });
  await settle();
  assert.deepEqual(posted.at(-1).request, { folder: FOLDER });
  assert.equal(
    byId(win, "doctor-summary").textContent,
    "One or more preflight checks need attention.",
  );
  assert.equal(byId(win, "doctor-list").children.length, 2);

  // Refused doctor shows notice bar.
  answers.doctor = () => envelope({}, 2, "doctor refused\n");
  byId(win, "doctor-rerun").click();
  await settle();
  assert.match(byId(win, "notice-detail").textContent, /doctor refused/);

  // Bridge error (null reply) is handled quietly.
  answers.doctor = () => ({ error: { kind: "backend", detail: "down" } });
  byId(win, "doctor-rerun").click();
  await settle();
  assert.equal(byId(win, "problem").hidden, false);

  // Direct mountDoctorPanel hide() and non-array checks guard.
  const doc = loadPage().document;
  const panel = mountDoctorPanel(doc, doc.getElementById("doctor-panel"), {
    ask: async () => null,
    folder: () => null,
    refuse: () => undefined,
  });
  panel.show({ ok: true, checks: /** @type {any} */ (null) });
  assert.equal(doc.getElementById("doctor-list").children.length, 0);
  panel.hide();
  assert.equal(doc.getElementById("doctor-panel").hidden, true);
  const row = buildDoctorRow(doc, {
    id: "x",
    label: "X",
    status: "unknown",
    detail: "d",
  });
  assert.equal(row.querySelector(".doctor-badge").textContent, "unknown");
});
