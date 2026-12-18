import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (f) => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");

test("new chat is a small compose icon, no text label", () => {
  const html = read("index.html"), app = read("app.js");
  assert.ok(!html.includes("New Chat") && !app.includes("＋ New Chat"));
  assert.match(html, /id="new-chat-button" class="icon-button new-chat-icon"[^>]*aria-label="New chat" title="New chat"><svg/);
  assert.match(html, /id="sidebar-new-chat" class="icon-button new-chat-icon"[^>]*aria-label="New chat"/);
});

test("no top chat header and nothing above the footer", () => {
  const app = read("app.js");
  assert.ok(!app.includes("chat-agent-name"));
  assert.ok(!app.includes('"Chats", "secondary-button compact chat-list-toggle"'));
  assert.ok(!app.includes("chat-more"));
  assert.match(app, /function appendSidebarChatMenu/);
  for (const label of ["Panel", "Chat settings", "Pin chat", "Rename chat", "Delete chat", "Child agent"]) {
    assert.ok(app.includes(`"${label}"`), label);
  }
});

test("hamburger rows with delete (phone) and flat list", () => {
  const app = read("app.js"), css = read("style.css");
  assert.match(app, /sidebar-chat-row/);
  assert.match(app, /sidebar-chat-delete/);
  assert.match(app, /aria-label.*Delete chat/);
  assert.match(app, /conversations as flat rows in the hamburger menu/);
  assert.match(css, /\.sidebar-chat-delete\{width:40px;height:44px/);
  assert.match(css, /body\.chat-view \.topbar\{flex-wrap:nowrap;white-space:nowrap\}/);
});

test("disposable chat is never persisted and discarded on leave", () => {
  const app = read("app.js");
  assert.match(app, /function startDisposableChat/);
  assert.match(app, /conversations: hasDisposable \? state\.conversations\.filter\(\(c\) => !c\.disposable\)/);
  assert.match(app, /if \(view !== "chat"\) discardDisposableChats\(\);/);
  assert.match(app, /discardDisposableChats\(conversation\.id\);/);
  assert.match(read("index.html"), /id="sidebar-disposable-chat"/);
});

test("neutral composer default and short model labels", () => {
  const app = read("app.js"), core = read("core.js");
  assert.match(core, /composerColor: "black"/);
  assert.match(app, /item\.type === "demo" \? "Demo" : \(item\.model \|\| item\.name\)/);
});
