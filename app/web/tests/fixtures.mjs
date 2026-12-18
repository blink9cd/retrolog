// Reads the contract fixtures the suites share, by path from this file.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

/** The web folder's parent: app/. */
export const APP = join(here, "..", "..");

/** The retrolog repository root. */
export const PROJECT = join(APP, "..");

/** The raw text of a reply fixture in app/samples/replies. */
export function replyText(name) {
  return readFileSync(join(APP, "samples", "replies", `${name}.json`), "utf8");
}

/** A reply fixture in app/samples/replies, parsed. */
export function reply(name) {
  return JSON.parse(replyText(name));
}

/** The page_app_kit's sample confirm message. */
export function kitConfirm() {
  const path = join(
    PROJECT,
    "page_app_kit",
    "samples",
    "messages",
    "confirm.json",
  );
  return JSON.parse(readFileSync(path, "utf8"));
}

/** A tool's companion doc, <tool>/<tool>.md. */
export function toolDoc(tool) {
  return readFileSync(join(PROJECT, tool, `${tool}.md`), "utf8");
}
