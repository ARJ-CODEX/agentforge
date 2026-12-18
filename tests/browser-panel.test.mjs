import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { normalizeBrowserUrl } = require("../browser-panel.js");
const read = (file) => fs.readFileSync(new URL("../" + file, import.meta.url), "utf8");

test("browser URL policy allows web/local and blocks unsafe schemes", () => {
  assert.equal(normalizeBrowserUrl("example.com/docs"), "https://example.com/docs");
  assert.equal(normalizeBrowserUrl("http://example.com"), "https://example.com/");
  assert.equal(normalizeBrowserUrl("http://localhost:3000/app"), "http://localhost:3000/app");
  assert.match(normalizeBrowserUrl("agentforge browser"), /^https:\/\/duckduckgo\.com\/\?q=/);
  for (const bad of ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "https://user:pass@example.com"]) {
    assert.equal(normalizeBrowserUrl(bad), "", bad);
  }
});

test("side panel has tabs, navigation, bookmarks, approval, cleanup", () => {
  const js = read("browser-panel.js"), css = read("browser-panel.css"), html = read("index.html");
  for (const text of ["New browser tab", "Search or enter web address", "Bookmarks & history",
    "Agent browser approval", "Open externally", "Close browser panel", "download-blocked"]) {
    assert.ok(js.includes(text), text);
  }
  assert.match(js, /closest\("a\[href\], \[data-browser-url\]"\)/);
  assert.match(js, /sandbox", "allow-scripts allow-forms"/);
  assert.doesNotMatch(js, /allow-popups-to-escape-sandbox/);
  assert.match(js, /clearTimeout\(loadTimer\); cancelAnimationFrame\(boundsTimer\)/);
  assert.match(js, /api\.closeTab\(tab\.id\)/);
  assert.match(css, /width:min\(var\(--browser-panel-width,440px\)/);
  assert.match(css, /@media\(max-width:900px\)\{\.browser-panel\{inset:0;width:100%/);
  assert.match(css, /min-height:44px/);
  assert.match(css, /prefers-reduced-motion:reduce/);
  assert.match(html, /browser-panel\.css/);
  assert.match(html, /browser-panel\.js/);
  assert.match(html, /frame-src https: http:\/\/localhost:\* http:\/\/127\.0\.0\.1:\*/);
});

test("desktop browser is isolated and lifecycle-clean", () => {
  const main = read("desktop/main.js"), preload = read("desktop/preload.js");
  assert.match(main, /new WebContentsView/);
  assert.match(main, /partition: "persist:agentforge-browser"/);
  assert.match(main, /nodeIntegration: false, sandbox: true/);
  assert.match(main, /setPermissionRequestHandler\(\(_wc, _permission, callback\) => callback\(false\)\)/);
  assert.match(main, /will-download/);
  assert.match(main, /event\.sender !== mainWindow\.webContents/);
  assert.match(main, /destroyAllBrowserViews\(\)/);
  assert.match(main, /view\.webContents\.close/);
  assert.doesNotMatch(main, /webviewTag:\s*true/);
  assert.match(preload, /browser: Object\.freeze/);
  assert.doesNotMatch(preload, /ipcRenderer\.send\(/);
});

test("packaging and offline assets include browser panel", () => {
  assert.match(read("sw.js"), /browser-panel\.js/);
  assert.match(read("desktop/package.json"), /browser-panel\.js/);
  assert.match(read("mobile/scripts/stage-web.mjs"), /browser-panel\.js/);
});

test("docs describe side browser honestly", () => {
  for (const file of ["README.md", "GUIDE.md", "guide.js", "docs/SECURITY.md"]) {
    assert.match(read(file), /side browser|Browser panel|internal browser/i, file);
  }
  assert.match(read("GUIDE.md"), /refuse embedding/);
  assert.match(read("docs/SECURITY.md"), /Downloads and device permissions are blocked/);
});
