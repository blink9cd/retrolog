// The shell: new and open project, Settings window, and the token status.
import { expect, test } from "@playwright/test";

import { calls, openPage, openSample, queue, setToken } from "./helpers.mjs";

const SAMPLE = "/mock/Sample Project";
const SAMPLE_PROJECT = { schema: 1, lists: "lists", excludes: ["*music*"] };

test("open project shows Survey by default and syncs project settings", async ({
  page,
}) => {
  const errors = await openSample(page);
  await expect(page.locator("#run-heading")).toHaveText("Survey");
  await expect(page.locator("#nav-parse .stage-state")).toHaveText("Not run");
  expect(await calls(page, "open-recent")).toEqual([
    expect.objectContaining({ request: { path: SAMPLE } }),
  ]);
  const syncs = await calls(page, "sync-window");
  expect(syncs.at(-1).request.state.folder).toBe(SAMPLE);
  expect(syncs.at(-1).request.state.project.lists).toBe("lists");
  expect(errors).toEqual([]);
});

test("new project creates one in the chosen folder", async ({ page }) => {
  const errors = await openPage(page);
  await queue(page, "choose-folder", { path: "/mock/Fresh" });
  await page.locator("#project-new").click();
  await expect(page.locator("#project-name")).toHaveText("Fresh");
  await expect(page.locator("#notice-headline")).toContainText("Created Fresh");
  expect(await calls(page, "new-project")).toEqual([
    expect.objectContaining({ request: { folder: "/mock/Fresh" } }),
  ]);
  const syncs = await calls(page, "sync-window");
  expect(syncs.at(-1).request.state.inputs["overrides.toml"]).toBeNull();
  expect(errors).toEqual([]);
});

test("a folder already in use is refused, naming the reason", async ({
  page,
}) => {
  await openPage(page);
  await page.locator("#project-new").click();
  await expect(page.locator("#notice-headline")).toHaveText(
    "Couldn't start a new project.",
  );
  await expect(page.locator("#notice-detail")).toContainText(
    "is not empty: a new project needs a folder of its own",
  );
  await expect(page.locator("#project-name")).toHaveText("No project open");
});

test("no token file shows the setup lines to copy", async ({ page }) => {
  await openPage(page, "#settings");
  await expect(page.locator("#token-status")).toContainText(
    "No TMDb token file",
  );
  const lines = page.locator("#token-lines");
  await expect(lines).toBeVisible();
  await expect(lines).toContainText("mkdir -p ~/.config/retrolog");
  await expect(lines).toContainText("umask 077");
  await expect(page.locator("#token-copy")).toBeVisible();
});

test("a token file resolve refuses shows its reason and chmod", async ({
  page,
}) => {
  await openPage(page, "#settings");
  await setToken(page, {
    present: true,
    mode_ok: false,
    reason: "the token file is readable by others (mode 644)",
  });
  await page.evaluate(() =>
    window.mockBridge.emit({ event: "menu", item: "settings" }),
  );
  await expect(page.locator("#token-status")).toContainText("mode 644");
  await expect(page.locator("#token-lines")).toHaveText(
    "chmod 600 ~/.config/retrolog/tmdb.env",
  );
});

test("a token file in place hides the setup lines", async ({ page }) => {
  await openPage(page, "#settings");
  await setToken(page, { present: true, mode_ok: true, reason: null });
  await page.evaluate(() =>
    window.mockBridge.emit({ event: "menu", item: "settings" }),
  );
  await expect(page.locator("#token-status")).toHaveText(
    "The TMDb token file is in place.",
  );
  await expect(page.locator("#token-lines")).toBeHidden();
});

test("lists and excludes are saved to the project", async ({ page }) => {
  await openPage(page, "#settings");
  await page.evaluate(
    ([folder, project]) => {
      window.mockBridge.syncWindow({ folder, project });
    },
    [SAMPLE, SAMPLE_PROJECT],
  );
  await queue(page, "choose-folder", { path: "/mock/Lists" });
  await page.getByRole("button", { name: "Choose lists folder…" }).click();
  await expect(page.locator("#project-lists")).toHaveText("/mock/Lists");
  await page.getByLabel("Excludes, one pattern per line").fill("*music*\n\n");
  await page.getByRole("button", { name: "Save excludes" }).click();
  await expect(page.locator("#notice-headline")).toContainText(
    "Saved the project",
  );
  const saves = await calls(page, "save-project");
  expect(saves.at(-1).request.project.excludes).toEqual(["*music*"]);
  expect(saves.at(-1).request.project.lists).toBe("/mock/Lists");
});

test("the menu's Close leaves the project", async ({ page }) => {
  await openSample(page);
  await page.evaluate(() =>
    window.mockBridge.emit({ event: "menu", item: "close" }),
  );
  await expect(page.locator("#project-name")).toHaveText("No project open");
  await expect(page.locator("#workspace")).toHaveAttribute("inert", "");
  await expect(page.locator("#workspace")).toBeHidden();
  await expect(page.locator("#empty-prompt")).toBeVisible();
});
