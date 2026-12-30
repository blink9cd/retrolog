// The review page's drawing half: an entry's section and its radio rows, the
// progress line, and the wiring that turns a click into a stored answer.
//
// A classic script, like review.js, and inlined between review_storage.js and
// review.js into the same <script> by retrolog_review. It holds no pick logic
// and no storage: every rule (what an answer is, which one is in force) comes
// from the `logic` a Page carries, and every write goes through the Page's
// hooks, so the same drawing serves the standalone page and any host that
// mounts the review into its own element. Its helpers are exposed, frozen, as
// `globalThis.RetrologReviewView` for review.js; its shape is declared in
// review_types.d.ts.
"use strict";

(function (root) {
  const CANDIDATE = "candidate-";
  const PICKS_FILE = "picks.json";
  const BAD_FILM_ID =
    "Not a TMDb id: type 1 to 10 digits with no leading zero.";
  const BAD_BOOK_ID =
    "Not a work id or ISBN: type /works/OL…W, or 10 or 13 digits.";

  /**
   * A new element with attributes and optional text.
   * @param {Document} doc @param {string} tag
   * @param {Record<string, string>} attrs @param {string} [text]
   */
  function make(doc, tag, attrs, text) {
    const node = doc.createElement(tag);
    for (const [key, value] of Object.entries(attrs))
      node.setAttribute(key, value);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  /** What `selector` names in `scope`. @param {ParentNode} scope @param {string} selector */
  function find(scope, selector) {
    // Every selector here names an element the review's host always holds.
    return /** @type {HTMLInputElement} */ (scope.querySelector(selector));
  }

  /** A radio choice and its label. @param {Slot} slot @param {string} value */
  function radioRow(slot, value, /** @type {string} */ text = "") {
    const doc = slot.page.doc;
    const id = "pick-" + slot.index + "-" + value;
    const name = "pick-" + slot.index;
    const row = make(doc, "div", { class: "choice" });
    const label = make(doc, "label", { for: id }, text);
    row.append(make(doc, "input", { type: "radio", name, value, id }), label);
    return { row, label };
  }

  /** A candidate's year, creator and votes, where known. */
  function candidateFacts(
    /** @type {Slot} */ slot,
    /** @type {Candidate} */ c,
  ) {
    const { countOf } = slot.page.logic;
    const votes = typeof c.votes === "number" ? countOf(c.votes, "vote") : "";
    const year = c.year ? String(c.year) : "";
    return [year, c.creator, votes].filter(Boolean).join(", ");
  }

  /** A candidate's row: its facts, Suggested on the first, and its link. */
  function candidateRow(/** @type {Slot} */ slot, /** @type {number} */ at) {
    const { doc, logic } = slot.page;
    const { medium } = slot.entry;
    const candidate = slot.entry.candidates[at];
    const { row, label } = radioRow(slot, CANDIDATE + at);
    const span = (/** @type {string} */ cls, /** @type {string} */ text) =>
      label.append(make(doc, "span", { class: cls }, text));
    row.classList.add("candidate");
    span("cand-title", candidate.title);
    if (at === 0) span("suggested", "Suggested");
    const original = candidate.original_title;
    if (original && original !== candidate.title) {
      span("cand-original", "Original title: " + original);
    }
    const facts = candidateFacts(slot, candidate);
    if (facts) span("cand-facts", facts);
    const href = logic.catalogUrl(medium, candidate.id);
    if (href === null) return row;
    const site = medium === "film" ? "TMDb" : "Open Library";
    const { linkAsText } = slot.page.hooks;
    if (linkAsText !== undefined) {
      row.append(...linkText(doc, href, site, linkAsText));
      return row;
    }
    const attrs = { class: "catalog-link", href, target: "_blank" };
    const link = { ...attrs, rel: "noopener noreferrer" };
    row.append(make(doc, "a", link, "View on " + site));
    return row;
  }

  /**
   * A catalog link for a host whose window opens no link: the URL as
   * selectable text, and a button handing it to the host's `copy`.
   * @param {Document} doc @param {string} href @param {string} site
   * @param {(url: string) => void} copy
   */
  function linkText(doc, href, site, copy) {
    const url = make(doc, "span", { class: "catalog-url" }, href);
    const attrs = { type: "button", class: "catalog-copy" };
    const button = make(doc, "button", attrs, "Copy " + site + " link");
    button.addEventListener("click", () => copy(href));
    return [url, button];
  }

  /** The "Type an id" row: its radio, the id field, and the field's message. */
  function typedRow(/** @type {Slot} */ slot) {
    const doc = slot.page.doc;
    const { row } = radioRow(slot, "typed", "Type an id");
    const id = "typed-" + slot.index;
    const messageId = id + "-message";
    const film = slot.entry.medium === "film";
    const what = film ? "TMDb id" : "Open Library work id or ISBN";
    const field = { type: "text", class: "typed-id", id, autocomplete: "off" };
    const more = { spellcheck: "false", "aria-describedby": messageId };
    const message = { class: "field-message", id: messageId };
    row.classList.add("typed");
    row.append(
      make(doc, "label", { for: id, class: "field-label" }, what),
      make(doc, "input", { ...field, ...more }),
      make(doc, "p", { ...message, "aria-live": "polite" }),
    );
    return row;
  }

  /** The typed id's answer, marking the field and its message when invalid. */
  function typedAnswer(/** @type {Slot} */ slot) {
    const { medium } = slot.entry;
    const field = find(slot.part, "input.typed-id");
    const answer = slot.page.logic.classifyTypedId(medium, field.value);
    const invalid = answer === null && field.value.trim() !== "";
    const bad = medium === "film" ? BAD_FILM_ID : BAD_BOOK_ID;
    find(slot.part, ".field-message").textContent = invalid ? bad : "";
    if (invalid) field.setAttribute("aria-invalid", "true");
    else field.removeAttribute("aria-invalid");
    return answer;
  }

  /** The checked radio's answer. @param {Slot} slot @returns {Answer | null} */
  function choiceAnswer(slot) {
    const value = find(slot.part, "input[type=radio]:checked").value;
    const { medium, candidates } = slot.entry;
    if (value === "keep") return "keep";
    if (value === "none") return { unresolvable: true };
    if (value === "skip") return { skip: true };
    if (value === "typed") return typedAnswer(slot);
    const at = Number(value.slice(CANDIDATE.length));
    return slot.page.logic.candidateAnswer(medium, candidates[at]);
  }

  /**
   * Re-draw progress and decided marks; with `filter`, re-apply "Show only
   * undecided" too, which typing skips so an entry cannot vanish mid-word.
   * @param {Page} page @param {Slot[]} slots @param {boolean} filter
   */
  function refresh(page, slots, filter) {
    const only = find(page.host, "#only-undecided").checked;
    let decided = 0;
    for (const { entry, part } of slots) {
      const isDecided = page.logic.answerFor(entry, page.answers) !== null;
      if (isDecided) decided += 1;
      part.classList.toggle("decided", isDecided);
      if (filter) part.hidden = only && isDecided;
    }
    const progress = decided + " of " + slots.length + " decided";
    find(page.host, "#progress").textContent = progress;
  }

  /**
   * Record a slot's current choice, hand the answers to keep to the save hook,
   * and re-draw. Before Forget that is every answer; after it, only those
   * picked since, so a hook that simply stores what it is given cannot bring
   * the forgotten picks back.
   * @param {Slot} slot @param {Slot[]} slots @param {boolean} filter
   */
  function onChoice(slot, slots, filter) {
    const { page } = slot;
    const key = page.logic.entryKey(slot.entry);
    const answer = choiceAnswer(slot);
    page.answers.set(key, answer);
    if (page.kept !== null) page.kept.set(key, answer);
    page.hooks.save(page.kept ?? page.answers);
    refresh(page, slots, filter);
  }

  /** Forget: the hook clears its store, and only later picks are kept again. */
  function onForget(/** @type {Page} */ page) {
    page.kept = new Map();
    page.hooks.forget();
  }

  /** Check the radio an answer selects; a typed one also refills the field. */
  function restoreChoice(/** @type {Slot} */ slot) {
    const { entry } = slot;
    const { logic } = slot.page;
    const answer = logic.answerFor(entry, slot.page.answers);
    if (answer === null) return;
    const matches = (/** @type {Candidate} */ c) =>
      logic.canonical(logic.candidateAnswer(entry.medium, c)) ===
      logic.canonical(answer);
    const at = entry.candidates.findIndex(matches);
    let value = at >= 0 ? CANDIDATE + at : "typed";
    if (answer === "keep") value = "keep";
    else if (answer.unresolvable) value = "none";
    else if (answer.skip) value = "skip";
    else if (value === "typed") {
      const typed = answer.tmdb_id ?? answer.ol_work ?? answer.isbn13;
      find(slot.part, "input.typed-id").value = String(typed);
    }
    find(slot.part, 'input[value="' + value + '"]').checked = true;
  }

  /** An entry's section: its heading, facts, and fieldset of choices. */
  function renderEntry(/** @type {Slot} */ slot) {
    const { doc, logic } = slot.page;
    const { entry, part } = slot;
    const meta = "Kind: " + entry.kind + ", medium: " + entry.medium;
    const rows = "Rows: " + entry.rows.join(", ");
    part.append(make(doc, "h2", {}, entry.title));
    part.append(make(doc, "p", { class: "entry-meta" }, meta));
    part.append(make(doc, "p", { class: "entry-rows" }, rows));
    if (entry.detail) {
      part.append(make(doc, "p", { class: "entry-detail" }, entry.detail));
    }
    const set = make(doc, "fieldset", {});
    set.append(make(doc, "legend", {}, "Pick for " + entry.title));
    if (logic.startingAnswer(entry)) {
      set.append(radioRow(slot, "keep", "Keep").row);
    }
    entry.candidates.forEach((_, at) => set.append(candidateRow(slot, at)));
    set.append(
      typedRow(slot),
      radioRow(slot, "none", "None of these").row,
      radioRow(slot, "skip", "Skip (do not import)").row,
    );
    part.append(set);
    restoreChoice(slot);
  }

  /**
   * Wire a rendered slot: any change records the choice and re-filters;
   * typing selects "Type an id" and records without re-filtering.
   * @param {Slot} slot @param {Slot[]} slots
   */
  function wireEntry(slot, slots) {
    const { part } = slot;
    part.addEventListener("change", () => onChoice(slot, slots, true));
    // Typing in the field is choosing it, so the radio follows the keyboard.
    find(part, "input.typed-id").addEventListener("input", () => {
      find(part, 'input[value="typed"]').checked = true;
      onChoice(slot, slots, false);
    });
  }

  /**
   * Fill and show the not-shown line when anything was left off the review.
   * A host without the line has nowhere to say it, so it is skipped there.
   */
  function renderNotShown(/** @type {Page} */ page) {
    const { errors, applied } = page.data.not_shown;
    const line = find(page.host, "#not-shown");
    if (line === null) return;
    // Set both ways, so a remount with nothing left off hides the line again.
    line.hidden = errors + applied === 0;
    if (line.hidden) return;
    const { countOf } = page.logic;
    const counts = [
      countOf(errors, "error"),
      countOf(applied, "applied override"),
    ];
    find(line, "#not-shown-counts").textContent = counts.join(" and ");
  }

  /**
   * Wire Save picks file and Forget stored picks to their hooks. With no
   * savePicks hook the host saves picks its own way, so the button is hidden
   * rather than left doing nothing; either button may be absent. Handlers
   * are set as properties, not added, so a remount replaces the last mount's
   * instead of stacking beside them.
   */
  function wireButtons(/** @type {Page} */ page) {
    const { host, hooks, logic } = page;
    const { savePicks } = hooks;
    const save = find(host, "#save-picks");
    const picks = () => logic.buildPicks(page.data, page.answers);
    if (save !== null) {
      save.hidden = !savePicks;
      save.onclick = savePicks ? () => savePicks(picks()) : null;
    }
    const forget = find(host, "#forget-picks");
    if (forget !== null) forget.onclick = () => onForget(page);
  }

  /**
   * Draw every entry of `page` into its host and wire its controls. Safe to
   * call again on the same host: the last mount's sections and handlers are
   * replaced, not added to.
   */
  function render(/** @type {Page} */ page) {
    const { doc, host, data } = page;
    renderNotShown(page);
    const slots = data.entries.map((entry, index) => {
      const part = make(doc, "section", { class: "entry" });
      return { page, entry, index, part };
    });
    slots.forEach((slot) => renderEntry(slot));
    slots.forEach((slot) => wireEntry(slot, slots));
    // replaceChildren, so a remount drops the last mount's sections and the
    // listeners they carried.
    find(host, "#entries").replaceChildren(...slots.map((slot) => slot.part));
    find(host, "#empty").hidden = slots.length > 0;
    refresh(page, slots, true);
    const toggle = find(host, "#only-undecided");
    toggle.onchange = () => refresh(page, slots, true);
    wireButtons(page);
  }

  /** Save picks.json through a blob link, then let the URL go. */
  function downloadPicks(
    /** @type {Document} */ doc,
    /** @type {PageWindow} */ win,
    /** @type {Picks} */ picks,
  ) {
    const text = JSON.stringify(picks, null, 2) + "\n";
    const blob = new win.Blob([text], { type: "application/json" });
    const href = win.URL.createObjectURL(blob);
    const link = make(doc, "a", { href, download: PICKS_FILE, hidden: "" });
    doc.body.append(link);
    link.click();
    link.remove();
    // Revoked after a short grace window rather than immediately: a browser may
    // start reading the blob only once the download handoff completes.
    win.setTimeout(() => win.URL.revokeObjectURL(href), 10_000);
  }

  const api = Object.freeze({ downloadPicks, find, make, render });
  Object.defineProperty(root, "RetrologReviewView", { value: api });
})(globalThis);
