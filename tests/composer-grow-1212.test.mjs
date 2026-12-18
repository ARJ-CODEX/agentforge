import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (f) => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");

/* 1.2.12: the composer grows with the draft so the full text stays
   visible, up to a cap; past the cap it scrolls internally.
   Real-Chromium behavior: tests/e2e/composer-grow.mjs. */

test("composer auto-grow is wired to input, first paint, and send-clear", () => {
  const app = read("app.js");
  assert.match(app, /function fitComposerTextarea\(box\)/);
  assert.match(app, /promptBox\.addEventListener\("input", \(\) => fitComposerTextarea\(promptBox\)\)/);
  assert.match(app, /fitComposerTextarea\(promptBox\); \}\);/); // first paint rAF
  assert.match(app, /promptBox\.value = "";\n    fitComposerTextarea\(promptBox\);/);
  assert.match(app, /visualViewport\.addEventListener\("resize", refit\)/);
});

test("composer height is capped and scrolls only past the cap", () => {
  const css = read("style.css");
  assert.match(css, /\.composer textarea\{height:auto;min-height:56px;max-height:min\(240px,42dvh\);resize:none;overflow-y:hidden/);
  assert.match(css, /\.composer textarea\{height:auto;min-height:52px;max-height:min\(220px,38dvh\)\}/);
  assert.match(css, /\.composer textarea\.composer-textarea-capped\{overflow-y:auto/);
});
