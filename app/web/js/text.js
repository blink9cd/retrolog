// text.js: small pure helpers for the words the page shows.

/**
 * The first non-blank line of `text`, trimmed; "" when there is none. A
 * tool's refusal is one stderr line, so this is what the page shows beside
 * the control that was refused.
 * @param {unknown} text
 */
export function firstLine(text) {
  const lines = String(text ?? "").split("\n");
  return lines.map((line) => line.trim()).find((line) => line !== "") ?? "";
}

/**
 * A folder's own name, the last part of its path; the path itself when it
 * has no named part (the root).
 * @param {string} path
 */
export function folderName(path) {
  return (
    path
      .split("/")
      .filter((part) => part !== "")
      .at(-1) ?? path
  );
}

/**
 * Milliseconds as minutes and seconds, `m:ss`.
 * @param {number} ms
 */
export function formatElapsed(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const rest = String(seconds % 60).padStart(2, "0");
  return `${Math.floor(seconds / 60)}:${rest}`;
}
