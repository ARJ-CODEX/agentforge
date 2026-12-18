import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (f) => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");

test("chat page is full-width and composer is a footer with model + thinking", () => {
  const app = read("app.js"), css = read("style.css");
  assert.match(app, /main\.classList\.toggle\("chat-main", currentView === "chat"\)/);
  assert.match(css, /\.main\.chat-main\{width:100%;max-width:none/);
  assert.match(css, /\.chat-panel \.messages\{flex:1 1 auto;min-height:0;overflow-y:auto/);
  assert.match(app, /el\("footer", "composer composer-footer-bar"\)/);
  assert.match(app, /field\("Model", modelSelect\)/);
  assert.match(app, /field\("Thinking", thinkingSelect\)/);
  assert.match(app, /agent\.providerId = modelSelect\.value/);
  assert.match(app, /state\.settings\.reasoningLevel = Core\.normalizeReasoningLevel\(thinkingSelect\.value\)/);
  // Composer is appended last in the panel: it is the footer, tools above it.
  const chat = app.slice(app.indexOf("function renderChat"), app.indexOf("function renameConversation"));
  assert.ok(chat.indexOf("panel.append(childAgentPanel(conversation))") < chat.indexOf("panel.append(composer)"));
  assert.equal(chat.split("panel.append(composer)").length - 1, 1);
  // Draft preserved across model/thinking change re-render.
  assert.match(chat, /const persistDraft = \(\) => \{ clearTimeout\(draftTimer\); try \{ localStorage\.setItem\(DRAFT_KEY/);
  assert.equal(chat.split("persistDraft();").length - 1, 2);
  // Reasoning no longer duplicated in the side panel.
  assert.ok(!chat.includes('side.append(field("Reasoning (brain)"'));
});

test("thinking is a translucent red animation, not plain text", () => {
  const app = read("app.js"), css = read("style.css");
  assert.ok(!app.includes("partial = `Thinking…"), "no Thinking… text in partial");
  assert.match(app, /thinking-bubble/);
  assert.match(app, /activeRun\.thinking = true/);
  assert.match(css, /\.thinking-bubble\{[^}]*rgba\(217,4,41/);
  assert.match(css, /@keyframes thinking-wave/);
  assert.match(css, /@keyframes thinking-sweep/);
  assert.match(css, /prefers-reduced-motion:reduce\)\{\s*\.thinking-bubble::after,\.thinking-orb i\{animation:none\}/);
  assert.match(css, /\.thinking-bubble\{[^}]*min-height:64px/);
  assert.match(app, /chat-side-panel/);
  assert.match(app, /\["review", "Review"\], \["context", "Context"\], \["terminal", "Terminal"\]/);
});
