import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const A = require("../annotation.js");
const read = (file) => fs.readFileSync(new URL("../" + file, import.meta.url), "utf8");

test("all annotation tools normalize with exact coordinates", () => {
  const doc = A.createDocument({ source: "browser", title: "Page", pageUrl: "https://example.com/app?token=secret#x",
    width: 1200, height: 800, viewport: { width: 600, height: 400, zoom: 1.5 },
    marks: [
      { type: "arrow", from: { x: 100, y: 200 }, to: { x: 300, y: 400 }, note: "Move this" },
      { type: "box", from: { x: 900, y: 100 }, to: { x: 700, y: 300 } },
      { type: "circle", from: { x: 100, y: 600 }, to: { x: 300, y: 800 } },
      { type: "pen", points: [{ x: 0, y: 0 }, { x: 50, y: 60 }, { x: 100, y: 20 }] },
      { type: "marker", at: { x: 500, y: 500 }, number: 1, note: "Button", element: { label: "Save button", selector: "button.save", role: "button" } },
      { type: "text", at: { x: 650, y: 650 }, note: "Make red" }
    ] });
  assert.equal(doc.marks.length, 6);
  assert.equal(doc.pageUrl, "https://example.com/app");
  const context = A.structuredContext(doc);
  assert.deepEqual(context.marks[0].toPx, { x: 360, y: 320 });
  assert.deepEqual(context.marks[4].atPx, { x: 600, y: 400 });
  assert.equal(context.marks[4].element.label, "Save button");
  assert.match(A.contextText(doc), /edit exactly the marked locations/);
  assert.match(A.contextText(doc), /Structured annotation JSON/);
  assert.doesNotMatch(A.contextText(doc), /token=secret/);
});

test("hostile marks, notes, urls and caps are sanitized", () => {
  assert.equal(A.normalizeMark({ type: "script", at: { x: 1, y: 1 } }), null);
  assert.equal(A.normalizeMark({ type: "text", at: { x: 1, y: 1 }, note: "" }), null);
  const mark = A.normalizeMark({ type: "marker", at: { x: 9999, y: -5 }, note: "api_key=abc123456789 Bearer xyz" });
  assert.deepEqual(mark.at, { x: 1000, y: 0 });
  assert.doesNotMatch(mark.note, /abc123|xyz/);
  assert.equal(A.safePageUrl("javascript:alert(1)"), "");
  const many = A.createDocument({ width: 10, height: 10,
    marks: Array.from({ length: 500 }, () => ({ type: "marker", at: { x: 1, y: 1 } })) });
  assert.equal(many.marks.length, A.MAX_MARKS);
});

test("history undo redo clear is exact", () => {
  const history = A.createHistory();
  history.commit([{ id: "a" }]); history.commit([{ id: "a" }, { id: "b" }]);
  assert.deepEqual(history.undo().map((x) => x.id), ["a"]);
  assert.deepEqual(history.redo().map((x) => x.id), ["a", "b"]);
  assert.deepEqual(history.clear(), []);
  assert.deepEqual(history.undo().map((x) => x.id), ["a", "b"]);
});

test("editor, browser capture, chat attach and packaging are wired", () => {
  const js = read("annotation.js"), css = read("annotation.css"), app = read("app.js"),
    browser = read("browser-panel.js"), main = read("desktop/main.js"), preload = read("desktop/preload.js");
  for (const text of ["↗ Arrow", "▭ Box", "○ Circle", "✎ Pen", "① Marker", "T Text",
    "Export PNG", "Attach to chat", "agentforge:annotation-attachment", "getCoalescedEvents",
    "pointercancel", "Control Z undo", "Nothing is sent until you attach"]) assert.ok(js.includes(text), text);
  assert.match(css, /touch-action:none/);
  assert.match(css, /min-height:44px/);
  assert.match(css, /@media\(max-width:900px\)/);
  assert.match(css, /prefers-reduced-motion:reduce/);
  assert.match(browser, /Annotate page for agent/);
  assert.match(browser, /AgentForgeAnnotate\.openBrowser/);
  assert.match(main, /agentforge-browser-capture/);
  assert.match(main, /capturePage\(\)/);
  assert.match(preload, /capture: \(tabId\)/);
  assert.match(app, /agentforge:annotation-attachment/);
  assert.match(app, /Core\.normalizeAttachment\(event\.detail/);
  assert.match(app, /button\("Annotate"/);
  for (const file of ["index.html", "sw.js", "desktop/package.json", "mobile/scripts/stage-web.mjs"]) {
    assert.match(read(file), /annotation\.js/, file);
    assert.match(read(file), /annotation\.css/, file);
  }
});

test("docs describe annotation and privacy honestly", () => {
  for (const file of ["README.md", "GUIDE.md", "guide.js", "docs/SECURITY.md"]) {
    assert.match(read(file), /visual annotation|Annotate/i, file);
  }
  assert.match(read("GUIDE.md"), /cross-origin|refuse embedding|screenshot/i);
  assert.match(read("docs/SECURITY.md"), /query strings|private information/i);
});
