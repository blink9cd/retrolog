// The export pane and its guarded handover: the gates hold the Hand over
// button, the native confirm decides, and only a recorded handover reveals the
// round's files. Probe's and restore's lines are shown at the Letterboxd round.
import { expect, test } from "@playwright/test";

import { calls, openSample, queue } from "./helpers.mjs";

const SAMPLE = "/mock/Sample Project";

/** Open the Letterboxd export, choose its account export, and run a round. */
async function runRound(page) {
  await page.locator("#nav-export-letterboxd").click();
  await expect(page.locator("#export-heading")).toHaveText("Export Letterboxd");
  await page.getByRole("button", { name: "Choose account export…" }).click();
  await expect(page.locator("#export-account")).toHaveText(
    "/mock/Downloads/account-export.zip",
  );
  await page.getByRole("button", { name: "Run round" }).click();
  await expect(page.locator("#export-outcome")).toHaveText("Clean");
  await expect(page.locator("#handover-round")).toHaveValue("round-001");
}

/** Tick each operator gate the check offers, then wait for it to pass. */
async function tickAll(page) {
  for (const id of ["G4", "G5"]) {
    await page.locator(`#gate-tick-${id}`).check();
    await expect(page.locator(`#gate-state-${id}`)).toHaveText("Passed");
  }
}

test("Hand over stays off until every gate passes", async ({ page }) => {
  const errors = await openSample(page);
  await runRound(page);
  await page.getByRole("button", { name: "Check the gates" }).click();
  await expect(page.locator("#gate-state-G4")).toHaveText("To do");
  await expect(page.locator("#gate-state-G5")).toHaveText("To do");
  const handOver = page.getByRole("button", { name: "Hand over files…" });
  await expect(handOver).toBeDisabled();
  await page.locator("#gate-tick-G4").check();
  await expect(page.locator("#gate-state-G4")).toHaveText("Passed");
  await expect(handOver).toBeDisabled();
  await page.locator("#gate-tick-G5").check();
  await expect(page.locator("#gate-state-G5")).toHaveText("Passed");
  await expect(handOver).toBeEnabled();
  // The ticks are stored in project.json as the gate's own tick value.
  const saved = (await calls(page, "save-project")).at(-1).request.project;
  expect(Object.keys(saved.ticks.letterboxd).sort()).toEqual([
    "fresh_export",
    "test_film",
  ]);
  expect(errors).toEqual([]);
});

test("a confirm answered false reveals nothing", async ({ page }) => {
  await openSample(page);
  await runRound(page);
  await page.getByRole("button", { name: "Check the gates" }).click();
  await tickAll(page);
  await queue(page, "confirm", { confirmed: false });
  await page.getByRole("button", { name: "Hand over files…" }).click();
  await expect(page.locator("#handover-result")).toHaveText(
    "Not handed over: nothing was revealed.",
  );
  const [sheet] = await calls(page, "confirm");
  expect(sheet.request.title).toBe("Hand over the Letterboxd import files?");
  expect(sheet.request.confirm).toBe("Hand Over Files");
  expect(await calls(page, "record-handover")).toEqual([]);
  expect(await calls(page, "reveal")).toEqual([]);
});

/**
 * The already line for a handover on `day` (as "Dec 20"), in words: the
 * browser's own time zone and today's date set the exact form.
 */
const alreadyAt = (day) =>
  new RegExp(
    `^These files were already handed over (today|yesterday|on ${day}(, \\d{4})?) at \\d{1,2}:\\d{2} [AP]M\\.$`,
    "u",
  );

test("a confirm answered true records the handover, then reveals the round", async ({
  page,
}) => {
  await openSample(page);
  await runRound(page);
  await page.getByRole("button", { name: "Check the gates" }).click();
  await tickAll(page);
  await queue(page, "confirm", { confirmed: true });
  await page.getByRole("button", { name: "Hand over files…" }).click();
  await expect.poll(async () => (await calls(page, "reveal")).length).toBe(1);
  const all = await page.evaluate(() => window.mockBridge.calls);
  const order = all.map((call) => call.action);
  expect(order.indexOf("record-handover")).toBeLessThan(
    order.indexOf("reveal"),
  );
  expect((await calls(page, "record-handover"))[0].request).toEqual({
    folder: SAMPLE,
    service: "letterboxd",
    round: "round-001",
  });
  expect((await calls(page, "reveal"))[0].request).toEqual({
    path: `${SAMPLE}/export/letterboxd/round-001`,
  });
  // The round is now in the log: the pane says so, and the repeat is held.
  await expect(page.locator("#handover-already")).toHaveText(
    alreadyAt("Dec 20"),
  );
  await expect(page.locator("#handover-already")).toHaveAttribute(
    "title",
    "2026-12-20T18:04:11Z",
  );
  await expect(page.locator("#gate-state-G4")).toHaveText("To do");
  await expect(page.locator("#gate-tick-G4")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Hand over files…" }),
  ).toBeDisabled();
  await expect(page.locator("#fresh")).toBeVisible();
});

test("a round already handed over shows the already handed over line", async ({
  page,
}) => {
  await openSample(page);
  await runRound(page);
  const handedOver = {
    schema: 1,
    action: "check-handover",
    exit: 0,
    report: "",
    warnings: [],
    result: {
      ready: false,
      handed_over: {
        service: "letterboxd",
        round: "round-001",
        at: "2026-12-18T09:00:00Z",
        files: [{ name: "letterboxd-001.csv", rows: 4 }],
      },
      gates: [{ id: "G1", state: "pass" }],
      summary: {
        service: "letterboxd",
        files: [{ name: "letterboxd-001.csv", rows: 4 }],
        rows: 4,
        truncated: false,
        whole: null,
      },
    },
  };
  await queue(page, "check-handover", { reply: handedOver });
  await page.getByRole("button", { name: "Check the gates" }).click();
  // Its time reads in local time, the full time the tooltip.
  await expect(page.locator("#handover-already")).toHaveText(
    alreadyAt("Dec 18"),
  );
  await expect(page.locator("#handover-already")).toHaveAttribute(
    "title",
    "2026-12-18T09:00:00Z",
  );
});

test("a real round offers no command line, before or after its handover", async ({
  page,
}) => {
  await openSample(page);
  await runRound(page);
  await expect(
    page.getByRole("button", { name: "Copy round command" }),
  ).toHaveCount(0);
  // A dry run's and a test film's lines are offered.
  await page.getByRole("button", { name: "Copy dry-run command" }).click();
  await page.getByRole("button", { name: "Copy test film command" }).click();
  await page.getByRole("button", { name: "Check the gates" }).click();
  await tickAll(page);
  await queue(page, "confirm", { confirmed: true });
  await page.getByRole("button", { name: "Hand over files…" }).click();
  await expect(page.locator("#handover-result")).toContainText("Handed over");
  await expect(
    page.getByRole("button", { name: "Copy round command" }),
  ).toHaveCount(0);
  const lines = await calls(page, "command-line");
  expect(lines.map((line) => line.request.fields)).toEqual([
    { service: "letterboxd", mode: "dry-run" },
    { service: "letterboxd", mode: "test-film" },
  ]);
});

test("the round is picked from the project's rounds, newest first", async ({
  page,
}) => {
  await openSample(page);
  await runRound(page);
  await page.getByRole("button", { name: "Run round" }).click();
  const field = page.getByLabel("Round", { exact: true });
  await expect(field).toHaveValue("round-002");
  await expect(field.locator("option")).toHaveText(["round-002", "round-001"]);
  await field.selectOption("round-001");
  await page.getByRole("button", { name: "Check the gates" }).click();
  await expect(page.locator("#gate-state-G1")).toHaveText("Passed");
  const checks = await calls(page, "check-handover");
  expect(checks.at(-1).request.round).toBe("round-001");
  // Goodreads has no round yet: nothing to pick, nothing to check.
  await page.locator("#nav-export-goodreads").click();
  await expect(field).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Check the gates" }),
  ).toBeDisabled();
});

test("probe's and restore's lines are shown at the Letterboxd round only", async ({
  page,
}) => {
  await openSample(page);
  await runRound(page);
  await expect(page.locator("#export-tools")).toContainText(
    "terms of use forbid automated access",
  );
  await page.getByRole("button", { name: "Copy probe command" }).click();
  await expect
    .poll(async () => (await calls(page, "command-line")).at(-1)?.request)
    .toEqual({
      folder: SAMPLE,
      run: "probe",
      fields: { round: "round-001" },
    });
  await queue(page, "choose-file", { path: "/mock/Downloads/before.zip" });
  await page.getByRole("button", { name: "Copy restore command" }).click();
  await expect
    .poll(async () => (await calls(page, "command-line")).at(-1)?.request)
    .toEqual({
      folder: SAMPLE,
      run: "restore",
      fields: { backup: "/mock/Downloads/before.zip" },
    });
  await page.locator("#nav-export-goodreads").click();
  await expect(page.locator("#export-heading")).toHaveText("Export Goodreads");
  await expect(page.locator("#export-tools")).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Run test film" }),
  ).toBeHidden();
});
