import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (f) => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");

/* 1.2.11: Arabic/Persian/Hebrew chat text must be right-to-left.
   dir=auto on the composer and every chat text surface flips direction
   from the first strong character; English stays LTR. Verified in real
   Chromium (typed Arabic: composer direction rtl, bubble right-aligned,
   final period on the correct side, English reply unchanged). */

test("composer and chat text surfaces use dir=auto", () => {
  const app = read("app.js");
  assert.match(app, /promptBox\.dir = "auto"/);
  assert.match(app, /messageBody\.dir = "auto"/);
  assert.match(app, /partial\.dir = "auto"/);
  assert.match(app, /tail\.dir = "auto"/);
  assert.match(app, /compactionBody\.dir = "auto"/);
  // Message content is wrapped so meta label and actions stay LTR.
  assert.match(app, /el\("div", "message-body", message\.content\)/);
});

test("RTL CSS aligns to start edge with plaintext bidi", () => {
  const css = read("style.css");
  assert.match(css, /\.composer textarea\{text-align:start\}/);
  assert.match(css, /\.message-body,\.partial-response,\.thinking-tail,\.collapsible-body\{text-align:start;unicode-bidi:plaintext\}/);
});
