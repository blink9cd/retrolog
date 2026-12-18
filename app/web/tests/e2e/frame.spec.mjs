// The page frame: the no-project prompt, the notice bar's refusal, the
// header's project name, and the sidebar's run dots, each in light and dark
// with its text's contrast measured. Set RL_SHOTS to a folder to keep a
// screenshot of each state at each window size.
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import { openPage, openSample, queue } from "./helpers.mjs";

/** WCAG AA's least contrast for body text. */
const AA_TEXT = 4.5;

/**
 * Save a screenshot named `name` for this window size, when asked to. A
 * screenshot injects a style that the page's Content-Security-Policy refuses
 * and logs as an error, so each test checks its errors before this.
 */
async function shoot(page, testInfo, name) {
  const folder = process.env.RL_SHOTS;
  if (folder !== undefined) {
    const file = `${name}-${testInfo.project.name}.png`;
    await page.screenshot({ path: join(folder, file) });
  }
}

/**
 * The contrast ratio of `selector`'s text on the first opaque background at
 * or above it, by WCAG's relative luminance.
 */
async function contrastOf(page, selector) {
  return page.locator(selector).evaluate((element) => {
    const rgb = (color) => color.match(/[\d.]+/g).map(Number);
    const background = (node) => {
      for (let at = node; at !== null; at = at.parentElement) {
        const parts = rgb(getComputedStyle(at).backgroundColor);
        if (parts.length === 3 || parts[3] === 1) {
          return parts;
        }
      }
      return [255, 255, 255];
    };
    const channel = (value) => {
      const c = value / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    const luminance = ([r, g, b]) =>
      0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    const text = luminance(rgb(getComputedStyle(element).color));
    const back = luminance(background(element));
    return (Math.max(text, back) + 0.05) / (Math.min(text, back) + 0.05);
  });
}

/** Assert each selector's text meets AA in both color schemes. */
async function expectLegible(page, selectors) {
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme });
    for (const selector of selectors) {
      const ratio = await contrastOf(page, selector);
      expect(ratio, `${selector} in ${colorScheme}`).toBeGreaterThanOrEqual(
        AA_TEXT,
      );
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
}

test("with no project open, one centered prompt and no panes", async ({
  page,
}, testInfo) => {
  const errors = await openPage(page);
  const prompt = page.locator("#empty-prompt");
  await expect(prompt).toBeVisible();
  await expect(prompt.locator("h2")).toHaveText(
    "Open a project folder, or start a new one.",
  );
  await expect(prompt.getByRole("button")).toHaveText([
    "New project",
    "Open project",
  ]);
  await expect(page.locator("#workspace")).toBeHidden();
  await expect(page.locator("#lists-choose")).toBeHidden();
  await expect(page.locator("#project-name")).toHaveText("No project open");
  const box = await prompt.locator("h2").boundingBox();
  const width = page.viewportSize().width;
  expect(Math.abs(box.x + box.width / 2 - width / 2)).toBeLessThan(2);
  await expectLegible(page, ["#empty-heading"]);
  expect(errors).toEqual([]);
  await shoot(page, testInfo, "no-project");
});

test("a folder that is not a project gets the refusal notice", async ({
  page,
}, testInfo) => {
  const errors = await openPage(page);
  await queue(page, "choose-folder", { path: "/mock/lists" });
  await page.locator("#empty-open").click();
  const notice = page.locator("#notice");
  await expect(page.locator("#notice-headline")).toHaveText(
    "That folder isn't a Retrolog project.",
  );
  await expect(page.locator("#notice-detail")).toHaveText(
    "It holds no project.json and none of the tools' files. Choose the project folder, not the lists folder.",
  );
  await expect(notice).toHaveClass(/notice-refusal/);
  await expect(page.locator("#empty-prompt")).toBeVisible();
  await expect(page.locator("#workspace")).toBeHidden();
  await expectLegible(page, ["#notice-headline", "#notice-detail"]);
  expect(errors).toEqual([]);
  await shoot(page, testInfo, "not-a-project");
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(notice).toBeHidden();
});

test("an open project: its name in the header, and a dot on each run row", async ({
  page,
}, testInfo) => {
  const errors = await openSample(page);
  await expect(page.locator("#empty-prompt")).toBeHidden();
  await expect(page.locator("#project-name")).toHaveAttribute(
    "title",
    "/mock/Sample Project",
  );
  for (const stage of ["survey", "parse"]) {
    await page.locator(`#nav-${stage}`).click();
    await page.locator("#run-start").click();
    await expect(page.locator("#run-start")).toBeEnabled();
    await expect(page.locator(`#nav-${stage} .stage-state`)).not.toHaveText(
      "Not run",
    );
  }
  await page.evaluate(() => window.mockBridge.hold("run-resolve"));
  await page.locator("#nav-resolve-book").click();
  await page.locator("#run-start").click();
  await page.locator("#run-stop").click();
  await expect(page.locator("#run-outcome")).toHaveText("Stopped");
  // A stopped row reads Stopped, with no "Not run" and no "stopped" count.
  await expect(page.locator("#nav-resolve-book .stage-state")).toHaveText(
    "Stopped",
  );
  await expect(page.locator("#nav-resolve-book .stage-counts")).toHaveText("");
  await page.evaluate(() => {
    window.mockBridge.touchToml("rules");
  });
  await page.locator("#nav-survey").click();
  await page.locator("#run-start").click();
  await expect(page.locator("#nav-parse .stale-mark")).toBeVisible();
  const dot = (stage) => page.locator(`#nav-${stage} .state-dot`);
  await expect(dot("survey")).toHaveAttribute("data-state", "done");
  await expect(dot("parse")).toHaveAttribute("data-state", "stale");
  await expect(dot("resolve-book")).toHaveAttribute("data-state", "stopped");
  await expect(dot("resolve-film")).toHaveAttribute("data-state", "none");
  await expect(dot("parse")).toHaveAttribute("aria-hidden", "true");
  const colors = await Promise.all(
    ["survey", "parse", "resolve-book", "resolve-film"].map((stage) =>
      dot(stage).evaluate((node) => getComputedStyle(node).backgroundColor),
    ),
  );
  // Stopped is amber, as stale is: a stop is not a failure.
  expect(colors[2]).toBe(colors[1]);
  expect(new Set(colors).size).toBe(3);
  await expectLegible(page, [
    "#nav-survey .stage-state",
    "#nav-parse .stage-state",
  ]);
  await page.locator("#nav-survey").click();
  // The last run reads in local time, its full time the tooltip.
  const last = page.locator("#run-last");
  await expect(last).toHaveText(
    /^Last run: Clean, today at \d{1,2}:\d{2} [AP]M\.$/,
  );
  await expect(last).toHaveAttribute("title", /^\d{4}-\d{2}-\d{2}T/);
  // Survey's tallies are rows of the table, not a list under it.
  await expect(page.locator("#run-kinds tbody tr")).toHaveCount(2);
  await expect(page.locator("#run-kinds tbody tr").first()).toContainText(
    "files",
  );
  await expect(page.locator("#run-counts")).toHaveCount(0);
  expect(errors).toEqual([]);
  await shoot(page, testInfo, "open-project");
  await page.locator("#nav-resolve-book").click();
  await expect(page.locator("#run-outcome")).toHaveText("Stopped");
  // The first line says when it stopped, not "Not run yet.", and an empty
  // report draws no Report box.
  await expect(last).toHaveText(/^Stopped today at \d{1,2}:\d{2} [AP]M\.$/);
  await expect(last).toHaveAttribute("title", /^\d{4}-\d{2}-\d{2}T/);
  await expect(page.locator("#report-heading")).toBeHidden();
  await expect(page.locator("#run-report")).toBeHidden();
  await shoot(page, testInfo, "stopped-run");
});
