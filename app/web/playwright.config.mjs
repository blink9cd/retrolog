// Playwright config for the page's browser checks (tests/e2e).
//
// The page runs in a WKWebView in the app, so the checks run in WebKit, at the
// window's minimum size (820x600, the kit's PageWindow.minimumSize) and a desktop size (1440x900). Before the
// specs run, `dev/stage.mjs` writes a staged copy of the page that loads the
// mock bridge, and `loopback_site` serves it on a loopback port the
// operating system picks; the port is read off the server's one line into
// RL_PORT, which the specs' `openPage` reads.
//
// Environment: GATE_PYTHON names the interpreter that runs loopback_site
// (default `python3`, which must meet that tool's floor); RL_STAGE names the
// staging folder (default a fresh temp folder). The engines come from
// PLAYWRIGHT_BROWSERS_PATH, which `npm run e2e` points at the checkout's
// shared Playwright folder when unset.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig } from "@playwright/test";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..");
// Workers load this file again; the env var keeps them on the runner's folder.
process.env.RL_STAGE ??= mkdtempSync(join(tmpdir(), "rl-e2e-"));
const stage = process.env.RL_STAGE;
const python = process.env.GATE_PYTHON ?? "python3";
const server = join(repoRoot, "loopback_site", "loopback_site.py");
const quote = (text) => `'${text.replaceAll("'", "'\\''")}'`;

/** The two window sizes every spec runs at. */
const SIZES = [
  { name: "minimum", width: 820, height: 600 },
  { name: "desktop", width: 1440, height: 900 },
];

export default defineConfig({
  testDir: join(here, "tests", "e2e"),
  testMatch: "*.spec.mjs",
  outputDir: `${stage}-results`,
  reporter: "list",
  fullyParallel: true,
  workers: 2,
  timeout: 30_000,
  projects: SIZES.map(({ name, width, height }) => ({
    name: `webkit-${name}`,
    use: { browserName: "webkit", viewport: { width, height } },
  })),
  webServer: {
    command: [
      `node ${quote(join(here, "dev", "stage.mjs"))} --out ${quote(stage)}`,
      `${quote(python)} ${quote(server)} --directory ${quote(stage)} --pages /index.html`,
    ].join(" && "),
    wait: { stdout: /serving .* at http:\/\/127\.0\.0\.1:(?<rl_port>\d+)/ },
    stdout: "pipe",
    gracefulShutdown: { signal: "SIGINT", timeout: 2_000 },
    timeout: 30_000,
  },
});
