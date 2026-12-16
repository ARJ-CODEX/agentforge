import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { SIDES, clampWidth, snapWidth } = require("../layout-resize.js");
const read = (f) => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");

test("defaults are narrower and limits clamp safely", () => {
  assert.equal(SIDES.browser.def, 440);
  assert.equal(SIDES.sidebar.def, 280);
  assert.equal(clampWidth("browser", 10), 340);
  assert.equal(clampWidth("browser", 5000, 1440), 820);
  assert.equal(clampWidth("browser", 5000, 1024), 820);
  assert.equal(clampWidth("browser", 5000, 800), 752);
  assert.equal(clampWidth("sidebar", 10), 220);
  assert.equal(clampWidth("sidebar", 5000), 420);
  assert.equal(clampWidth("browser", "hostile"), 440);
});

test("snap points animate only near preferred widths", () => {
  assert.equal(snapWidth("browser", 452), 440);
  assert.equal(snapWidth("browser", 545), 560);
  assert.equal(snapWidth("browser", 500), 500);
  assert.equal(snapWidth("sidebar", 333), 340);
  assert.equal(snapWidth("sidebar", 300), 300);
});

test("drag is pointer-captured, rAF-throttled, persisted, keyboard accessible", () => {
  const js = read("layout-resize.js"), css = read("layout-resize.css"), html = read("index.html");
  for (const text of ["setPointerCapture", "requestAnimationFrame", "agentforge.layout.v1",
    "role\", \"separator", "aria-valuenow", "ArrowLeft", "ArrowRight", "Home", "End",
    "dblclick", "setCollapsed", "layout-sidebar-collapsed", "layout-collapsed",
    "touch-action:none", "pointer-events:none"]) {
    assert.ok((js + css).includes(text), text);
  }
  assert.match(css, /--browser-panel-width:440px/);
  assert.match(css, /grid-template-columns:var\(--sidebar-width\)/);
  assert.match(css, /\.layout-resize-handle:hover::before/);
  assert.match(css, /box-shadow:0 0 14px/);
  assert.match(css, /body\.layout-dragging[^{]*\{transition:none!important\}/);
  assert.match(css, /@media\(max-width:900px\)\{[^}]*\.layout-resize-handle[^{]*\{display:none!important\}/s);
  assert.match(css, /prefers-reduced-motion:reduce/);
  assert.match(html, /layout-resize\.css/);
  assert.match(html, /layout-resize\.js/);
});

test("packaging, offline assets, and docs include layout resizing", () => {
  for (const file of ["sw.js", "desktop/package.json", "mobile/scripts/stage-web.mjs"]) {
    assert.match(read(file), /layout-resize\.js/, file);
    assert.match(read(file), /layout-resize\.css/, file);
  }
  for (const file of ["README.md", "GUIDE.md", "guide.js", "CHANGELOG.md"]) {
    assert.match(read(file), /440px/, file);
    assert.match(read(file), /double-click/i, file);
  }
});
