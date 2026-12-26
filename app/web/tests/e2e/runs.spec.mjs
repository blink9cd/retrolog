// The run controls: Run, Stop, the elapsed time, Copy command, the report,
// and the review kinds with the operator's action for each.
import { expect, test } from "@playwright/test";

import { calls, openSample, queue, setToken } from "./helpers.mjs";

test("a parse run lists its review kinds with their actions", async ({
  page,
}) => {
  const errors = await openSample(page);
  await page.locator("#nav-parse").click();
  await page.locator("#run-start").click();
  await expect(page.locator("#run-outcome")).toHaveText(
    "Written, with review items",
  );
  const noMedium = page.locator("#run-kinds tbody tr", {
    hasText: "no-medium",
  });
  await expect(noMedium.locator("td").nth(1)).toHaveText("1");
  await expect(noMedium.locator("td").nth(2)).toContainText(
    "add it to Excludes in Settings",
  );
  const file = page.locator("#run-exclude-list li");
  await expect(file).toHaveCount(1);
  await file.getByRole("button", { name: /^Exclude this file/ }).click();
  await expect(file.getByRole("button")).toHaveText("Excluded");
  await page.locator("#run-exclude-settings").click();
  await expect
    .poll(async () => (await calls(page, "open-settings")).at(-1)?.request)
    .toEqual({ target: "excludes" });
  await expect(page.locator("#run-report")).toContainText("rows: 18");
  await expect(page.locator("#nav-parse .stage-state")).toHaveText(
    "Written, with review items",
  );
  expect((await calls(page, "run-parse"))[0].request).toEqual({
    folder: "/mock/Sample Project",
  });
  expect(errors).toEqual([]);
});

test("Stop ends a run, which resolve resumes from its cache", async ({
  page,
}) => {
  await openSample(page);
  await page.evaluate(() => window.mockBridge.hold("run-resolve"));
  await page.locator("#nav-resolve-book").click();
  await page.locator("#run-start").click();
  await expect(page.locator("#run-stop")).toBeEnabled();
  await expect(page.locator("#run-start")).toBeDisabled();
  await expect(page.locator("#run-elapsed")).toHaveText(/^0:0\d$/);
  await page.locator("#run-stop").click();
  await expect(page.locator("#run-outcome")).toHaveText("Stopped");
  await expect(page.locator("#run-note")).toHaveText(
    "Run again: it resumes from the cache.",
  );
  await expect(page.locator("#run-stop")).toBeDisabled();
  await expect(page.locator("#run-start")).toBeEnabled();
  expect(await calls(page, "cancel")).toHaveLength(1);
  expect((await calls(page, "run-resolve"))[0].request).toEqual({
    folder: "/mock/Sample Project",
    medium: "book",
  });
});

test("a refusal is shown beside the Run button", async ({ page }) => {
  await openSample(page);
  await queue(page, "run-parse", { fixture: "refusal.json" });
  await page.locator("#nav-parse").click();
  await page.locator("#run-start").click();
  await expect(page.locator("#run-outcome")).toHaveText("Refused");
  // A refused run stays red, unlike a stopped one.
  await expect(page.locator("#nav-parse .state-dot")).toHaveAttribute(
    "data-state",
    "failed",
  );
  await expect(page.locator("#run-refusal")).toHaveText(
    "retrolog_parse.py: invalid --rules: ratings: unknown key 'split_marker'",
  );
});

test("a film resolve is disabled without a token and runs once ready", async ({
  page,
}) => {
  await openSample(page);
  await page.locator("#nav-resolve-film").click();
  await expect(page.locator("#run-start")).toBeDisabled();
  await expect(page.locator("#run-blocked")).toContainText(
    "Set up the TMDb token in Settings",
  );
  await expect(page.locator("#nav-review-book .state-dot")).toHaveAttribute(
    "data-state",
    "none",
  );
  // Books never needed the token.
  await page.locator("#nav-resolve-book").click();
  await expect(page.locator("#run-start")).toBeEnabled();
  await page.locator("#run-start").click();
  await expect(page.locator("#run-outcome")).toHaveText(
    "Written, with review items",
  );
  await expect(page.locator("#nav-review-book .state-dot")).toHaveAttribute(
    "data-state",
    "undecided",
  );
  // Once the token is ready and synced from Settings, Resolve films runs.
  await setToken(page, { configured: true, mode_ok: true, reason: null });
  await page.evaluate(() =>
    window.mockBridge.syncWindow({
      folder: "/mock/Sample Project",
      project: null,
      token: { configured: true, mode_ok: true, reason: null },
    }),
  );
  await page.locator("#nav-resolve-film").click();
  await expect(page.locator("#run-start")).toBeEnabled();
  await page.locator("#run-start").click();
  await expect(page.locator("#run-outcome")).toHaveText(
    "Written, with review items",
  );
  await expect(page.locator("#run-refusal")).toHaveText("");
  await expect(page.locator("#run-token")).toBeHidden();
});

test("a cut list says so, with Show in Finder for all of it", async ({
  page,
}) => {
  await openSample(page);
  await page.evaluate(() => {
    window.mockBridge.cut = true;
  });
  await page.locator("#nav-parse").click();
  await page.locator("#run-start").click();
  await expect(page.locator("#run-cut-text")).toHaveText(
    "This list was cut to fit the reply; all of it is in parsed/review.json.",
  );
  await page.locator("#run-cut-reveal").click();
  await expect
    .poll(async () => (await calls(page, "reveal")).at(-1)?.request)
    .toEqual({ path: "/mock/Sample Project/parsed/review.json" });
});

test("the sidebar counts this session's latest run, none after reopening", async ({
  page,
}) => {
  await openSample(page);
  await page.locator("#nav-parse").click();
  await page.locator("#run-start").click();
  await expect(page.locator("#nav-parse .stage-counts")).toHaveText(
    /^\d+ to review$/,
  );
  await page.locator("#project-open").click();
  await expect(page.locator("#notice-headline")).toHaveText(
    "Opened Sample Project.",
  );
  await expect(page.locator("#nav-parse .stage-counts")).toHaveText("");
  await expect(page.locator("#nav-parse .stage-state")).toHaveText(
    "Written, with review items",
  );
});

test("Copy command shows the run's command line", async ({ page }) => {
  await openSample(page);
  await page.locator("#nav-parse").click();
  await page.getByRole("button", { name: "Copy command" }).click();
  await expect(page.locator("#run-command")).toContainText("run-parse");
  const [line] = await calls(page, "command-line");
  expect(line.request).toEqual({
    folder: "/mock/Sample Project",
    run: "run-parse",
    fields: {},
  });
});

test("a backend failure shows its stderr tail in the error panel", async ({
  page,
}) => {
  await openSample(page);
  await queue(page, "run-survey", {
    error: { kind: "backend", detail: "Traceback: the backend stopped" },
  });
  await page.locator("#nav-survey").click();
  await page.locator("#run-start").click();
  await expect(page.locator("#problem")).toContainText(
    "Traceback: the backend stopped",
  );
  await expect(page.locator("#run-outcome")).toHaveText("The run failed");
});
