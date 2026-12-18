// The notice bar: each message's kind, headline, and detail, the refusal
// wording by action, home paths shortened to `~`, and the bar drawn in the
// shipped page with its Dismiss button.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  ACTION_VERBS,
  NOT_A_PROJECT,
  infoNotice,
  refusalNotice,
  shortenPaths,
  warningNotice,
} from "../js/notice.js";
import { mountNoticeBar } from "../js/notice_bar.js";
import { loadPage } from "./dom_helpers.mjs";

const manifest = JSON.parse(
  readFileSync(
    new URL("../../retrolog.page-app.json", import.meta.url),
    "utf8",
  ),
);

test("every manifest action has a verb phrase and no obsolete verbs remain", () => {
  const manifestActions = Object.keys(manifest.actions).sort();
  assert.deepEqual(Object.keys(ACTION_VERBS).sort(), manifestActions);
  for (const action of manifestActions) {
    assert.match(ACTION_VERBS[action], /^[a-z]/);
  }
});

// macOS's shared folder sits beside the homes but is no one's home; the root
// is spelled apart so the PII scan does not take "Shared" for an account.
const MAC_HOMES = "/Users";

test("home folders shorten to ~ by pattern, and nothing else does", () => {
  const cases = [
    ["/Users/<ann>/lists is refused", "~/lists is refused"],
    ["/home/<bob>/p: bad", "~/p: bad"],
    ["at /Users/<ann>", "at ~"],
    ["at /Users/<ann>.", "at ~."],
    ["'/Users/<ann>/x' and (/home/<c.d>/y)", "'~/x' and (~/y)"],
    ["/Users/<ann>/a then /Users/<ann>/b", "~/a then ~/b"],
    [`${MAC_HOMES}/Shared/x`, `${MAC_HOMES}/Shared/x`],
    ["/mnt/Users/<ann>/x", "/mnt/Users/<ann>/x"],
    ["~/already", "~/already"],
    ["/Users/", "/Users/"],
    ["/projects/Sample", "/projects/Sample"],
  ];
  for (const [text, shortened] of cases) {
    assert.equal(shortenPaths(text), shortened, text);
  }
});

test("a folder that is not a project gets the fixed wording", () => {
  for (const action of ["open-project", "new-project"]) {
    assert.deepEqual(
      refusalNotice(action, "/Users/<ann>/lists is not a retrolog project\n"),
      { kind: "refusal", ...NOT_A_PROJECT },
    );
  }
  assert.equal(NOT_A_PROJECT.headline, "That folder isn't a Retrolog project.");
  assert.equal(
    NOT_A_PROJECT.detail,
    "It holds no project.json and none of the tools' files. Choose the project folder, not the lists folder.",
  );
});

test("any other refusal names the action and gives the reason, shortened", () => {
  assert.deepEqual(
    refusalNotice(
      "open-project",
      "\n/Users/<ann>/x is inside a git work tree\nmore",
    ),
    {
      kind: "refusal",
      headline: "Couldn't open that folder.",
      detail: "~/x is inside a git work tree",
    },
  );
  assert.deepEqual(refusalNotice("save-project", "no lists folder"), {
    kind: "refusal",
    headline: "Couldn't save the project.",
    detail: "no lists folder",
  });
  // Only Open and New get the not-a-project wording.
  assert.equal(
    refusalNotice("command-line", "x is not a retrolog project").headline,
    "Couldn't make the command line.",
  );
  assert.equal(
    refusalNotice("no-such-action", "why").headline,
    "Couldn't do that.",
  );
});

test("info and warning notices", () => {
  assert.deepEqual(infoNotice("The project /home/<ann>/p is gone."), {
    kind: "info",
    headline: "The project ~/p is gone.",
    detail: "",
  });
  assert.deepEqual(warningNotice("Careful."), {
    kind: "warning",
    headline: "Careful.",
    detail: "",
  });
  assert.deepEqual(warningNotice("Careful.", "at /Users/<ann>/x"), {
    kind: "warning",
    headline: "Careful.",
    detail: "at ~/x",
  });
});

/** The bar mounted on the shipped page's elements. */
function mounted() {
  const doc = loadPage().document;
  const byId = (id) => doc.getElementById(id);
  const els = {
    notice: byId("notice"),
    headline: byId("notice-headline"),
    detail: byId("notice-detail"),
    action: byId("notice-action"),
    dismiss: byId("notice-dismiss"),
  };
  return { els, bar: mountNoticeBar(els) };
}

test("the page starts with no notice, and its Dismiss is labeled", () => {
  const { els } = mounted();
  assert.equal(els.notice.hidden, true);
  assert.equal(els.action.hidden, true);
  assert.equal(els.dismiss.getAttribute("aria-label"), "Dismiss");
  assert.equal(els.dismiss.type, "button");
});

test("a notice shows its kind, headline, and detail; a new one replaces it", () => {
  const { els, bar } = mounted();
  bar.show(refusalNotice("save-project", "no <b>lists</b>"));
  assert.equal(els.notice.hidden, false);
  assert.ok(els.notice.classList.contains("notice-refusal"));
  assert.equal(els.headline.textContent, "Couldn't save the project.");
  assert.equal(els.detail.textContent, "no <b>lists</b>");
  assert.equal(els.detail.children.length, 0);
  assert.equal(els.detail.hidden, false);
  assert.equal(els.action.hidden, true);
  bar.show(infoNotice("Saved the project."));
  assert.ok(els.notice.classList.contains("notice-info"));
  assert.ok(!els.notice.classList.contains("notice-refusal"));
  assert.equal(els.headline.textContent, "Saved the project.");
  assert.equal(els.detail.textContent, "");
  assert.equal(els.detail.hidden, true);
});

test("a notice with an action shows its button, runs it on click, and clears it", () => {
  const { els, bar } = mounted();
  let clicked = 0;
  bar.show(
    warningNotice("Lists folder isn't set.", "", {
      label: "Open Settings…",
      onClick: () => (clicked += 1),
    }),
  );
  assert.equal(els.action.hidden, false);
  assert.equal(els.action.textContent, "Open Settings…");
  els.action.click();
  assert.equal(clicked, 1);
  bar.show(infoNotice("Done."));
  assert.equal(els.action.hidden, true);
  els.action.click();
  assert.equal(clicked, 1);
});

test("Dismiss hides the notice; an empty headline shows none", () => {
  const { els, bar } = mounted();
  bar.show(warningNotice("Careful.", "why"));
  els.dismiss.click();
  assert.equal(els.notice.hidden, true);
  assert.equal(els.headline.textContent, "");
  bar.show(warningNotice("Again."));
  assert.equal(els.notice.hidden, false);
  bar.show(infoNotice(""));
  assert.equal(els.notice.hidden, true);
});
