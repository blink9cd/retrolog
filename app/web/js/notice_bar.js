// notice_bar.js: the notice bar above the workspace.
//
// One notice at a time (notice.js): a new one replaces the last. Its kind
// sets the bar's class, which picks the tint; the headline, the detail, and
// any action button's label reach the DOM through textContent only. Dismiss
// hides the bar until the next notice. The live region wraps the bars in
// index.html and is never hidden itself, so a screen reader hears each new
// headline.

/**
 * @typedef {{notice: HTMLElement, headline: HTMLElement,
 *   detail: HTMLElement, action: HTMLButtonElement,
 *   dismiss: HTMLElement}} NoticeElements
 */

const noop = () => undefined;

/**
 * Wire the bar's elements; returns `show(notice)` and `clear()`.
 * @param {NoticeElements} els
 */
export function mountNoticeBar(els) {
  /** @type {() => void} */
  let onAction = noop;

  function clear() {
    els.notice.hidden = true;
    els.headline.textContent = "";
    els.detail.textContent = "";
    els.action.textContent = "";
    els.action.hidden = true;
    onAction = noop;
  }

  /**
   * Show `notice` in place of any other; one with no headline shows none.
   * @param {import("./notice.js").Notice} notice
   */
  function show(notice) {
    if (notice.headline === "") {
      clear();
      return;
    }
    els.notice.className = `notice notice-${notice.kind}`;
    els.headline.textContent = notice.headline;
    els.detail.textContent = notice.detail;
    els.detail.hidden = notice.detail === "";
    if (notice.action === undefined) {
      els.action.textContent = "";
      els.action.hidden = true;
      onAction = noop;
    } else {
      els.action.textContent = notice.action.label;
      els.action.hidden = false;
      onAction = notice.action.onClick;
    }
    els.notice.hidden = false;
  }

  els.action.addEventListener("click", () => onAction());
  els.dismiss.addEventListener("click", clear);
  return { show, clear };
}
