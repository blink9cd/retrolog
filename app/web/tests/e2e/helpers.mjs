// Shared steps for the browser specs. Not a spec itself (no `.spec.mjs`), so
// Playwright does not collect it.
import { expect } from "@playwright/test";

/** Open the staged page, collecting every console error and page error. */
export async function openPage(page, query = "") {
  const errors = [];
  page.on("console", (message) => {
    if (message.type() === "error") {
      errors.push(message.text());
    }
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${process.env.RL_PORT}/index.html${query}`);
  return errors;
}

/** Open the page with the mock's sample project loaded. */
export async function openSample(page) {
  const errors = await openPage(page);
  await page.locator("#project-open").click();
  await expect(page.locator("#project-name")).toHaveText("Sample Project");
  await expect(page.locator("#notice-headline")).toHaveText(
    "Opened Sample Project.",
  );
  return errors;
}

/** Set the mock's token file status before the project opens. */
export async function setToken(page, token) {
  await page.evaluate((value) => {
    window.mockBridge.token = value;
  }, token);
}

/** Queue the mock's next answer for `action`. */
export async function queue(page, action, answer) {
  await page.evaluate(
    ([name, value]) => window.mockBridge.queue(name, value),
    [action, answer],
  );
}

/** Every message the page posted for `action`, oldest first. */
export async function calls(page, action) {
  const all = await page.evaluate(() => window.mockBridge.calls);
  return all.filter((call) => call.action === action);
}
