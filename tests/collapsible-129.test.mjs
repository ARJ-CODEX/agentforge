import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (f) => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");

/* 1.2.9: thinking text and the compaction summary are collapsible in
   chat, hidden until tapped, so the conversation stays tidy. */

test("compaction summary renders as a closed details row, not full text", () => {
  const app = read("app.js");
  assert.match(app, /el\("details", "collapsible-note compaction-details"\)/);
  assert.match(app, /summarised/);
  assert.match(app, /"Show summary"/);
  assert.match(app, /el\("div", "collapsible-body", message\.content\)/);
  // Closed by default; only re-opened if the user already opened it.
  assert.match(app, /if \(openCompactionIds\.has\(message\.id\)\) details\.open = true;/);
  assert.ok(!/details\.open = true;\s*\n\s*details\.addEventListener/.test(app.replace(/if \(openCompactionIds[^\n]*\n/, "")));
});

test("thinking reasoning is collapsed behind the animated row", () => {
  const app = read("app.js");
  assert.match(app, /el\("details", "thinking-bubble"\)/);
  assert.match(app, /thinking-summary/);
  assert.match(app, /tap to show or hide the reasoning text/);
  // Open state survives re-renders during the run, closed by default.
  assert.match(app, /if \(activeRun\.thinkingOpen\) thinking\.open = true;/);
  assert.match(app, /activeRun\.thinkingOpen = thinking\.open/);
  // Streaming still updates the (hidden) tail in place.
  assert.match(app, /tailNode\.textContent = activeRun\.reasoningTail/);
});

test("collapsible rows are tidy, tappable and overflow-safe", () => {
  const css = read("style.css");
  assert.match(css, /\.collapsible-summary\{[^}]*min-height:44px[^}]*cursor:pointer/);
  assert.match(css, /\.collapsible-summary::after\{content:"›"/);
  assert.match(css, /details\[open\]>\.collapsible-summary::after\{transform:rotate\(90deg\)\}/);
  assert.match(css, /\.collapsible-body\{[^}]*overflow-wrap:anywhere/);
  assert.match(css, /\.thinking-bubble:not\(\[open\]\) \.thinking-tail\{display:none\}/);
});
