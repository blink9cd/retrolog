// The review pane: the review tool's own scripts mounted with bridge hooks,
// catalog links drawn as text with Copy, answers autosaved, Apply updating
// overrides.toml (so Settings enables it), Stop during Apply, and the refusal
// of a review too large for the pane, with the runnable line that writes its
// own page.
import { expect, test } from "@playwright/test";

import { calls, openSample } from "./helpers.mjs";

test("review answers autosave, and Apply calls review-apply", async ({
  page,
}) => {
  const errors = await openSample(page);
  await page.locator("#nav-review-film").click();
  await expect(page.locator("#review-heading")).toHaveText("Review films");
  await expect(page.locator("#progress")).toHaveText("0 of 2 decided");
  await page
    .locator(".entry", { hasText: "Placeholder Title Two" })
    .getByLabel("None of these")
    .check();
  await expect(page.locator("#progress")).toHaveText("1 of 2 decided");
  // Saved after the 500 ms debounce, as the answers stood.
  await expect
    .poll(async () => (await calls(page, "review-save")).length)
    .toBe(1);
  const [save] = await calls(page, "review-save");
  expect(save.request.folder).toBe("/mock/Sample Project");
  expect(save.request.medium).toBe("film");
  expect(save.request.sha).toBe("c".repeat(64));
  expect(Object.values(save.request.answers)).toEqual([{ unresolvable: true }]);
  await page.getByRole("button", { name: "Apply picks" }).click();
  await expect(page.locator("#review-status")).toHaveText(
    "Applied: 1 written, 0 kept, 1 undecided.",
  );
  const [apply] = await calls(page, "review-apply");
  expect(apply.request.picks.picks).toHaveLength(1);
  expect(apply.request.picks.review_sha256).toBe("c".repeat(64));
  // The overrides changed, so the film resolve is offered again, and overrides.toml syncs to Settings.
  await page.getByRole("button", { name: "Run resolve again" }).click();
  await expect(page.locator("#run-heading")).toHaveText("Resolve films");
  const syncs = await calls(page, "sync-window");
  expect(typeof syncs.at(-1).request.state.inputs["overrides.toml"]).toBe(
    "string",
  );
  expect(errors).toEqual([]);
});

test("Skip (do not import) autosaves and Apply sends { skip: true }", async ({
  page,
}) => {
  const errors = await openSample(page);
  await page.locator("#nav-review-film").click();
  await expect(page.locator("#progress")).toHaveText("0 of 2 decided");
  const entry = page.locator(".entry", { hasText: "Placeholder Title Two" });
  const skipRadio = entry.locator('input[value="skip"]');
  await expect(entry.getByLabel("Skip (do not import)")).toBeVisible();
  await skipRadio.check();
  await expect(page.locator("#progress")).toHaveText("1 of 2 decided");
  await expect
    .poll(async () => (await calls(page, "review-save")).length)
    .toBe(1);
  const [save] = await calls(page, "review-save");
  expect(Object.values(save.request.answers)).toEqual([{ skip: true }]);
  await page.getByRole("button", { name: "Apply picks" }).click();
  await expect(page.locator("#review-status")).toHaveText(
    "Applied: 1 written, 0 kept, 1 undecided.",
  );
  const [apply] = await calls(page, "review-apply");
  expect(apply.request.picks.picks).toHaveLength(1);
  expect(apply.request.picks.picks[0].answer).toEqual({ skip: true });
  expect(errors).toEqual([]);
});

test("catalog links are text to select or copy, never links", async ({
  page,
}) => {
  await openSample(page);
  await page.locator("#nav-review-film").click();
  await expect(page.locator("#progress")).toHaveText("0 of 2 decided");
  await expect(page.locator("#entries a")).toHaveCount(0);
  const first = page.locator(".entry").first();
  await expect(first.locator(".catalog-url").first()).toHaveText(
    "https://www.themoviedb.org/movie/1000001",
  );
  await first.getByRole("button", { name: "Copy TMDb link" }).first().click();
  // WebKit's clipboard may refuse a test's write: either way the page says so.
  await expect(page.locator("#notice-headline")).toHaveText(
    /^(Copied the link\.|The clipboard refused the text: select it and copy it by hand\.)$/,
  );
  await expect(first.locator("input:checked")).toHaveCount(0);
});

test("Stop during Apply cancels it and says so", async ({ page }) => {
  await openSample(page);
  await page.locator("#nav-review-film").click();
  await expect(page.locator("#progress")).toHaveText("0 of 2 decided");
  await expect(page.locator("#review-stop")).toBeHidden();
  await page.evaluate(() => window.mockBridge.hold("review-apply"));
  await page.getByRole("button", { name: "Apply picks" }).click();
  await page.locator("#review-stop").click();
  await expect(page.locator("#review-status")).toHaveText(
    "Apply stopped: the picks may not all be applied. Show the review again to see.",
  );
  await expect(page.locator("#review-stop")).toBeHidden();
  await expect(page.getByRole("button", { name: "Apply picks" })).toBeEnabled();
});

test("autosaved answers come back when the review is opened again", async ({
  page,
}) => {
  await openSample(page);
  await page.locator("#nav-review-book").click();
  await page
    .locator(".entry", { hasText: "Placeholder Title Two" })
    .getByLabel("None of these")
    .check();
  await expect
    .poll(async () => (await calls(page, "review-save")).length)
    .toBe(1);
  await page.locator("#nav-survey").click();
  await page.locator("#nav-review-book").click();
  await expect(page.locator("#progress")).toHaveText("1 of 2 decided");
});

test("a review too large for the pane offers the line that writes its own page", async ({
  page,
}) => {
  await openSample(page);
  await page.evaluate(() => {
    window.mockBridge.reviewTooLarge = true;
  });
  await page.locator("#nav-review-film").click();
  await expect(page.locator("#review-status")).toContainText(
    "too large for the app's review pane",
  );
  await expect(page.locator("#review-host")).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Apply picks" }),
  ).toBeDisabled();
  await expect(page.locator("#review-page-text")).toContainText(
    "resolved-films/review.html",
  );
  const [line] = await calls(page, "command-line");
  expect(line.request).toEqual({
    folder: "/mock/Sample Project",
    run: "review-page",
    fields: { medium: "film" },
  });
  await expect(page.locator("#review-page-command")).not.toHaveText("");
  await expect(page.locator("#review-page-copy")).toBeVisible();
  // The page is not written yet, so there is nothing to show in Finder.
  await expect(page.locator("#review-page-reveal")).toBeHidden();
});
