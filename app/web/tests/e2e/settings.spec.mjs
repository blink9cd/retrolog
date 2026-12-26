// Both window modes for Settings: the separate Settings window
// (`index.html#settings`), main-window setup notices and `open-settings` /
// `window-sync` handoff, disabled runs, and broken-TOML run refusals.
import { expect, test } from "@playwright/test";

import { calls, openPage, openSample, queue, setToken } from "./helpers.mjs";

const SAMPLE = "/mock/Sample Project";
const SAMPLE_PROJECT = { schema: 1, lists: "lists", excludes: ["*music*"] };
const SAMPLE_INPUTS = {
  "rules.toml": "r1",
  "overrides.toml": null,
  "export.toml": "e1",
};
const READY_TOKEN = { configured: true, mode_ok: true, reason: null };
const MISSING_TOKEN = { configured: false, mode_ok: false, reason: null };

test("Settings window (#settings) hides main chrome and disables project/config controls with no project", async ({
  page,
}) => {
  const errors = await openPage(page, "#settings");
  await expect(page.locator("#view-settings")).toBeVisible();
  await expect(page.locator("header.toolbar")).toBeHidden();
  await expect(page.locator("#notice")).toBeHidden();
  await expect(page.locator("#settings-notice")).toBeHidden();
  await expect(page.locator("#empty-prompt")).toBeHidden();
  await expect(page.locator("#workspace")).toBeHidden();
  await expect(page.locator("#settings-done")).toBeHidden();
  await expect(page.locator("#settings-heading")).toHaveText("Settings");
  await expect(page.locator("#view-settings h3")).toHaveText([
    "This project",
    "App",
    "Config files",
  ]);
  await expect(page.locator("#settings-no-project")).toHaveText(
    "Open a project to change project settings.",
  );
  await expect(page.locator("#settings-project-controls")).toBeHidden();
  await expect(page.locator("#config-rules-open")).toBeDisabled();
  await expect(page.locator("#config-overrides-open")).toBeDisabled();
  await expect(page.locator("#config-export-open")).toBeDisabled();
  await expect(page.locator("#token-status")).toContainText(
    "No TMDb token configured",
  );
  // Settings fills the window cleanly from the top with no toolbar gap.
  const top = await page
    .locator("#view-settings")
    .evaluate((el) => el.getBoundingClientRect().top);
  expect(top).toBe(0);
  expect(errors).toEqual([]);
});

test("Settings window updates on window-sync, focuses targets, saves lists/excludes, and emits sync-window", async ({
  page,
}) => {
  const errors = await openPage(page, "#settings");
  await page.evaluate(
    ([folder, project, inputs, token]) => {
      window.mockBridge.syncWindow({ folder, project, inputs, token });
    },
    [SAMPLE, { ...SAMPLE_PROJECT, lists: null }, SAMPLE_INPUTS, MISSING_TOKEN],
  );
  await expect(page.locator("#settings-project-controls")).toBeVisible();
  await expect(page.locator("#project-folder")).toHaveText(SAMPLE);
  await expect(page.locator("#project-lists")).toHaveText("Not chosen yet");
  await expect(page.locator("#config-overrides-note")).toHaveText(
    "Not created yet. Created when you apply picks in Review.",
  );
  await expect(page.locator("#config-overrides-open")).toBeDisabled();
  await expect(page.locator("#config-overrides-reveal")).toBeDisabled();

  await page.locator("#config-rules-open").click();
  await expect
    .poll(async () => (await calls(page, "open-file")).at(-1)?.request)
    .toEqual({ path: `${SAMPLE}/rules.toml` });

  await page.locator("#config-export-reveal").click();
  await expect
    .poll(async () => (await calls(page, "reveal")).at(-1)?.request)
    .toEqual({ path: `${SAMPLE}/export.toml` });

  // Menu settings with target "lists" focuses Choose lists folder.
  await page.evaluate(() =>
    window.mockBridge.emit({
      event: "menu",
      item: "settings",
      target: "lists",
    }),
  );
  await expect(page.locator("#lists-choose")).toBeFocused();

  // Choosing a lists folder saves and emits sync-window back to the main window.
  await queue(page, "choose-folder", { path: "/mock/Lists" });
  await page.locator("#lists-choose").click();
  await expect(page.locator("#project-lists")).toHaveText("/mock/Lists");
  await expect
    .poll(
      async () =>
        (await calls(page, "sync-window")).at(-1)?.request.state.project.lists,
    )
    .toBe("/mock/Lists");

  // Saving excludes also emits sync-window back to the main window.
  await page.getByLabel("Excludes, one pattern per line").fill("*draft*\n");
  await page.getByRole("button", { name: "Save excludes" }).click();
  await expect
    .poll(
      async () =>
        (await calls(page, "sync-window")).at(-1)?.request.state.project
          .excludes,
    )
    .toEqual(["*draft*"]);

  // Menu settings with target "token" refreshes token and focuses the secret sheet button.
  await page.evaluate(() =>
    window.mockBridge.emit({
      event: "menu",
      item: "settings",
      target: "token",
    }),
  );
  await expect(page.locator("#token-configure")).toBeFocused();
  expect(errors).toEqual([]);
});

test("main window Open Settings fires open-settings without hiding workspace, and window-sync re-enables runs", async ({
  page,
}) => {
  const errors = await openPage(page);
  await queue(page, "choose-folder", { path: "/mock/Fresh" });
  await page.locator("#project-new").click();
  await expect(page.locator("#project-name")).toHaveText("Fresh");
  await expect(page.locator("#settings-notice")).toBeVisible();
  await expect(page.locator("#settings-notice-headline")).toHaveText(
    "Lists folder isn't set. Set it in Settings.",
  );
  await expect(page.locator("#run-heading")).toHaveText("Survey");
  await expect(page.locator("#run-start")).toBeDisabled();
  await expect(page.locator("#run-blocked")).toHaveText(
    "Set the lists folder in Settings before running.",
  );
  await page.locator("#nav-parse").click();
  await expect(page.locator("#run-start")).toBeDisabled();
  await page.locator("#nav-resolve-film").click();
  await expect(page.locator("#run-start")).toBeDisabled();
  await page.locator("#nav-resolve-book").click();
  await expect(page.locator("#run-start")).toBeEnabled();

  await page.locator("#settings-notice-action").click();
  await expect
    .poll(async () => (await calls(page, "open-settings")).at(-1)?.request)
    .toEqual({ target: "lists" });
  await expect(page.locator("#view-settings")).toBeHidden();
  await expect(page.locator("#workspace")).toBeVisible();

  // Receiving window-sync from Settings with lists set updates notice and re-enables Survey/Parse.
  await page.evaluate(() => {
    window.mockBridge.syncWindow({
      folder: "/mock/Fresh",
      project: { schema: 1, lists: "/mock/Lists", excludes: [] },
      token: { configured: false, mode_ok: false, reason: null },
    });
  });
  await expect(page.locator("#settings-notice-headline")).toHaveText(
    "TMDb token isn't set. Set it up in Settings.",
  );
  await page.locator("#nav-survey").click();
  await expect(page.locator("#run-start")).toBeEnabled();
  await page.locator("#nav-parse").click();
  await expect(page.locator("#run-start")).toBeEnabled();

  // Clicking Open Settings now targets "token".
  await page.locator("#settings-notice-action").click();
  await expect
    .poll(async () => (await calls(page, "open-settings")).at(-1)?.request)
    .toEqual({ target: "token" });

  // Receiving window-sync with ready token hides notice and re-enables Resolve films.
  await page.locator("#nav-resolve-film").click();
  await expect(page.locator("#run-start")).toBeDisabled();
  await page.evaluate(
    ([token]) => {
      window.mockBridge.syncWindow({
        folder: "/mock/Fresh",
        project: { schema: 1, lists: "/mock/Lists", excludes: [] },
        token,
      });
    },
    [READY_TOKEN],
  );
  await expect(page.locator("#settings-notice")).toBeHidden();
  await expect(page.locator("#run-start")).toBeEnabled();
  expect(errors).toEqual([]);
});

test("token attention notice opens Settings at token and clears on window-sync", async ({
  page,
}) => {
  const errors = await openPage(page);
  await setToken(page, {
    configured: true,
    mode_ok: false,
    reason: "mode 644",
  });
  await page.locator("#project-open").click();
  await expect(page.locator("#settings-notice-headline")).toHaveText(
    "TMDb token needs attention. Check it in Settings.",
  );
  await page.locator("#nav-resolve-film").click();
  await expect(page.locator("#run-start")).toBeDisabled();
  await page.locator("#settings-notice-action").click();
  await expect
    .poll(async () => (await calls(page, "open-settings")).at(-1)?.request)
    .toEqual({ target: "token" });
  await expect(page.locator("#view-settings")).toBeHidden();
  await page.evaluate(
    ([token]) => {
      window.mockBridge.syncWindow({
        folder: "/mock/Sample Project",
        project: null,
        token,
      });
    },
    [READY_TOKEN],
  );
  await expect(page.locator("#settings-notice")).toBeHidden();
  await expect(page.locator("#run-start")).toBeEnabled();
  expect(errors).toEqual([]);
});

test("broken-TOML refusals show the loader error and Open in Editor", async ({
  page,
}) => {
  const errors = await openSample(page);
  await page.evaluate(() => {
    window.mockBridge.brokenToml = {
      "rules.toml": "ratings: unknown key 'split_marker'",
      "overrides.toml": "books: unknown key 'unknown_field'",
      "export.toml": "letterboxd: unknown key 'unknown_opt'",
    };
  });

  await page.locator("#nav-parse").click();
  await page.locator("#run-start").click();
  await expect(page.locator("#run-toml-error")).toBeVisible();
  await expect(page.locator("#run-toml-error-headline")).toHaveText(
    "Couldn't run Parse: rules.toml has an error.",
  );
  await expect(page.locator("#run-toml-error-detail")).toHaveText(
    "ratings: unknown key 'split_marker'",
  );
  await page.locator("#run-toml-error-open").click();
  await expect
    .poll(async () => (await calls(page, "open-file")).at(-1)?.request)
    .toEqual({ path: `${SAMPLE}/rules.toml` });

  await page.locator("#nav-resolve-book").click();
  await page.locator("#run-start").click();
  await expect(page.locator("#run-toml-error-headline")).toHaveText(
    "Couldn't run Resolve books: overrides.toml has an error.",
  );
  await expect(page.locator("#run-toml-error-detail")).toHaveText(
    "books: unknown key 'unknown_field'",
  );
  await page.locator("#run-toml-error-open").click();
  await expect
    .poll(async () => (await calls(page, "open-file")).at(-1)?.request)
    .toEqual({ path: `${SAMPLE}/overrides.toml` });

  await page.locator("#nav-export-letterboxd").click();
  await page.getByRole("button", { name: "Choose account export…" }).click();
  await page.getByRole("button", { name: "Dry run" }).click();
  await expect(page.locator("#export-toml-error")).toBeVisible();
  await expect(page.locator("#export-toml-error-headline")).toHaveText(
    "Couldn't run Export Letterboxd: export.toml has an error.",
  );
  await expect(page.locator("#export-toml-error-detail")).toHaveText(
    "letterboxd: unknown key 'unknown_opt'",
  );
  await page.locator("#export-toml-error-open").click();
  await expect
    .poll(async () => (await calls(page, "open-file")).at(-1)?.request)
    .toEqual({ path: `${SAMPLE}/export.toml` });
  expect(errors).toEqual([]);
});
