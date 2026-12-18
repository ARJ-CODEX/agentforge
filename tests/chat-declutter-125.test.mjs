import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (f) => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");

test("chat is one central column; list and side panel are hidden drawers", () => {
  const app = read("app.js"), css = read("style.css");
  assert.match(app, /let chatListOpen = false;/);
  assert.match(app, /let chatSideOpen = false;/);
  assert.match(css, /\.chat-main \.chat-layout\{display:block/);
  assert.match(css, /\.chat-main \.conversation-panel\{position:fixed[^}]*visibility:hidden/);
  assert.match(css, /\.chat-side-panel\{position:fixed[^}]*visibility:hidden/);
  assert.match(css, /\.chat-panel \.messages\{width:min\(880px,100%\)/);
  assert.match(css, /\.chat-panel \.composer\{width:min\(880px,100%\)/);
  // No clutter cards: chat panel itself is borderless/transparent.
  assert.match(css, /\.chat-panel\{height:100%;border:0;border-radius:0;box-shadow:none;background:transparent/);
});

test("audit: duplicates removed in chat view", () => {
  const app = read("app.js"), css = read("style.css");
  // Sidebar is a hidden drawer in chat, opened by the menu button.
  assert.match(css, /body\.chat-view \.app\{grid-template-columns:minmax\(0,1fr\)\}/);
  assert.match(css, /body\.chat-view \.sidebar\{position:fixed[^}]*translateX\(-105%\)/);
  assert.match(css, /body\.chat-view #menu-button/);
  // Redundant Back/title hidden; compose icon stays in the topbar (1.2.6).
  assert.match(css, /body\.chat-view #back-button,body\.chat-view \.topbar-title,body\.chat-view #new-chat-button\{display:none\}/);
  assert.match(css, /body\.chat-view #new-chat-button\{display:inline-grid;margin-left:auto\}/);
  assert.match(css, /body\.chat-view \.conversation-panel \.new-chat-prominent\{display:none\}/);
  // Guide float hidden in chat.
  assert.match(css, /body\.chat-view \.arj-guide-button\{display:none\}/);
  // No More bar above the footer (1.2.6): tools live in the hamburger menu.
  assert.ok(!app.includes("chat-more"));
  assert.match(app, /appendSidebarChatMenu\(chatsPanel\);/);
  // Icon-only attach/camera with accessible labels.
  assert.match(app, /attachButton\.setAttribute\("aria-label", "Attach files"\)/);
  assert.match(app, /cameraButton\.setAttribute\("aria-label", "Camera \/ photo"\)/);
  assert.ok(!app.includes('button("Attach files"'));
  // Estimate/plan/hint/color clutter hidden in composer (warn still shows).
  assert.match(css, /\.chat-panel \.composer \.run-estimate\{display:none\}/);
  assert.match(css, /\.run-estimate\.run-estimate-warn\{display:block\}/);
  // Color picker lives in Settings only, not in the composer.
  assert.ok(!app.includes("composerColorPicker(), fileInput"));
  assert.match(app, /field\("Text box color", composerColor\)/);
  // Small model+thinking pills in footer.
  assert.match(css, /\.composer-footer select\{min-height:40px[^}]*border-radius:999px/);
});
