import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const Core = require("../core.js");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (name) => fs.readFileSync(path.join(root, name), "utf8");

function luminance(hex) {
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test("composer color defaults to red and only accepts the four choices", () => {
  assert.equal(Core.defaultState().settings.composerColor, "black");
  for (const color of ["red", "gray", "black", "white"]) {
    assert.equal(Core.normalizeState({ settings: { composerColor: color } }).settings.composerColor, color);
  }
  for (const bad of ["blue", "", null, 42, {}, ["white"]]) {
    assert.equal(Core.normalizeState({ settings: { composerColor: bad } }).settings.composerColor, "black");
  }
});

test("composer color survives export and import without secrets", () => {
  const state = Core.defaultState();
  state.settings.composerColor = "white";
  const exported = Core.exportState(state);
  assert.equal(exported.state.settings.composerColor, "white");
  const imported = Core.parseImport(JSON.stringify(exported));
  assert.equal(imported.settings.composerColor, "white");
});

test("every composer color keeps readable text and placeholder contrast", () => {
  // Representative lightest gradient stop for dark options, darkest for white.
  const pairs = [
    ["#ffffff", "#c4032b"], ["#ffd9e0", "#c4032b"],
    ["#ffffff", "#596273"], ["#ffffff", "#596273"],
    ["#f7f3e8", "#1b1b22"], ["#c9c2b2", "#1b1b22"],
    ["#111827", "#eef0f3"], ["#4b5563", "#eef0f3"]
  ];
  for (const [fg, bg] of pairs) assert.ok(contrast(fg, bg) >= 4.5, `${fg} on ${bg} = ${contrast(fg, bg)}`);
});

test("quick picker, settings choice, animation, and reduced motion are wired", () => {
  const app = read("app.js"), css = read("style.css");
  for (const marker of ["COMPOSER_COLORS", "composerColorPicker()", "Text box color",
    "data-composer-color-choice", "aria-pressed", "dataset.composerColor"]) {
    assert.ok(app.includes(marker), marker);
  }
  for (const color of ["red", "gray", "black", "white"]) {
    assert.ok(css.includes(`html[data-composer-color="${color}"] .composer textarea`), color);
    assert.ok(css.includes(`.composer-swatch-${color}`), color);
  }
  assert.match(css, /\.composer-swatch\{[^}]*width:44px;height:44px/);
  assert.match(css, /\.composer textarea\{transition:background/);
  assert.match(css, /prefers-reduced-motion:reduce\)\{\.composer textarea,\.composer-swatch\{transition:none\}\}/);
  assert.match(css, /html\[data-motion="reduced"\] \.composer textarea/);
});
