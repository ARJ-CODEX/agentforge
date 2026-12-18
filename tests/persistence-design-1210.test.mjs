import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const Core = require("../core.js");
const read = (f) => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");

/* 1.2.10: chats + long-term memory must not be lost (IndexedDB mirror,
   cross-tab union merge with tombstones, streaming checkpoint), plus
   MiniMax design fixes and transform/opacity-only mobile motion. */

const conv = (id, updatedAt, text = "hi") => ({
  id, title: id, agentId: "", folderId: "", pinned: false, archived: false,
  messages: [{ id: id + "-m1", role: "user", content: text, createdAt: updatedAt, status: "complete" }],
  createdAt: updatedAt, updatedAt
});
const mem = (id, createdAt, text = "fact") => ({ id, text, tags: [], pinned: false, createdAt, updatedAt: createdAt });

test("merge unions chats and memories from both copies, newer wins", () => {
  const local = { conversations: [conv("a", 100), conv("b", 100, "old")], memories: [mem("m1", 100)], conversationFolders: [], tombstones: { conversations: [], memories: [] } };
  const remote = { conversations: [conv("b", 200, "new"), conv("c", 150)], memories: [mem("m2", 150)], conversationFolders: [], tombstones: { conversations: [], memories: [] } };
  const merged = Core.mergeWorkspaceStates(local, remote);
  assert.deepEqual(merged.conversations.map((c) => c.id).sort(), ["a", "b", "c"]);
  assert.equal(merged.conversations.find((c) => c.id === "b").messages[0].content, "new");
  assert.deepEqual(merged.memories.map((m) => m.id).sort(), ["m1", "m2"]);
  // Idempotent: merging again changes nothing (cross-tab convergence).
  const again = Core.mergeWorkspaceStates(merged, remote);
  assert.deepEqual(again.conversations.map((c) => c.id), merged.conversations.map((c) => c.id));
  assert.deepEqual(again.memories.map((m) => m.id), merged.memories.map((m) => m.id));
});

test("tombstone keeps a deleted chat/memory deleted across merge", () => {
  const local = { conversations: [], memories: [], conversationFolders: [], tombstones: { conversations: [{ id: "a", at: 300 }], memories: [{ id: "m1", at: 300 }] } };
  const stale = { conversations: [conv("a", 100)], memories: [mem("m1", 100)], conversationFolders: [], tombstones: { conversations: [], memories: [] } };
  const merged = Core.mergeWorkspaceStates(local, stale);
  assert.equal(merged.conversations.length, 0);
  assert.equal(merged.memories.length, 0);
  // A chat recreated/updated after the deletion survives.
  const revived = Core.mergeWorkspaceStates(local, { ...stale, conversations: [conv("a", 400)] });
  assert.equal(revived.conversations.length, 1);
});

test("streaming reply is recovered as interrupted, content kept", () => {
  const state = Core.normalizeState({
    conversations: [{ ...conv("a", 100), messages: [
      { id: "m1", role: "user", content: "q", createdAt: 1, status: "complete" },
      { id: "m2", role: "assistant", content: "partial answer", createdAt: 2, status: "streaming" }
    ] }],
    memories: [mem("x", 1)]
  });
  assert.equal(state.conversations[0].messages[1].status, "streaming");
  assert.equal(Core.recoverInterruptedMessages(state), 1);
  const msg = state.conversations[0].messages[1];
  assert.equal(msg.status, "interrupted");
  assert.match(msg.content, /partial answer/);
  assert.match(msg.content, /Interrupted/);
  assert.equal(Core.recoverInterruptedMessages(state), 0);
});

test("tombstones and memory updatedAt survive normalize round-trip", () => {
  const state = Core.normalizeState({
    conversations: [], memories: [mem("m1", 100)],
    tombstones: { conversations: [{ id: "gone", at: 5 }, { id: "bad id!", at: 9 }], memories: [] }
  });
  assert.deepEqual(state.tombstones.conversations, [{ id: "gone", at: 5 }]);
  assert.equal(state.memories[0].updatedAt, 100);
  assert.equal(Core.memoryKey("  Likes   TEA "), "likes tea");
});

test("app wires mirror, cross-tab merge, checkpoint, dedupe, persist", () => {
  const app = read("app.js");
  assert.match(app, /indexedDB\.open\("agentforge-state", 1\)/);
  assert.match(app, /queueMirror\(json\)/);
  assert.match(app, /recoverFromMirror\(\)/);
  assert.match(app, /addEventListener\("storage"/);
  assert.match(app, /mergeWorkspaceStates\(state, remote\)/);
  assert.match(app, /navigator\.storage\.persist\(\)/);
  assert.match(app, /status: "streaming"/);
  assert.match(app, /checkpoint\.content = partial/);
  assert.match(app, /recordTombstone\("conversations"/);
  assert.match(app, /recordTombstone\("memories"/);
  assert.match(app, /Already in memory/);
  assert.match(app, /Read-back mismatch/);
});

test("MiniMax design fixes: fixed Send, contrast borders, compact mobile footer", () => {
  const css = read("style.css");
  assert.match(css, /\.composer-send\{width:96px;min-width:88px;max-width:120px/);
  assert.match(css, /border-color:#6B6B78/);
  assert.match(css, /\.pill\{border-color:#8A7A45/);
  assert.match(css, /\.topbar \.icon-button\{background:#2A2A33;border:1px solid #6B6B78;font-size:20px/);
  const mobile = css.slice(css.indexOf("@media(max-width:560px){\n  .chat-panel{padding:6px"));
  assert.match(mobile, /\.composer-footer\{flex-wrap:nowrap/);
  assert.match(mobile, /\.composer textarea\{min-height:44px/);
  assert.match(mobile, /env\(safe-area-inset-bottom\)/);
});

test("motion is transform/opacity only: no backdrop blur, no layout transitions", () => {
  const css = read("style.css");
  const blur = [...css.matchAll(/backdrop-filter:([^;}]+)/g)].map((m) => m[1].trim());
  assert.ok(blur.every((v) => v.startsWith("none")), `backdrop-filter values: ${blur}`);
  for (const m of css.matchAll(/transition:([^;}]+)/g)) {
    assert.ok(!/\b(width|height|top|left|right|bottom|margin|padding|font-size)\b/.test(m[1]),
      `layout transition: ${m[1]}`);
  }
  for (const m of css.matchAll(/@keyframes ([\w-]+)\{/g)) {
    let depth = 1, i = m.index + m[0].length;
    const start = i;
    while (i < css.length && depth > 0) { if (css[i] === "{") depth++; else if (css[i] === "}") depth--; i++; }
    const body = css.slice(start, i);
    const props = [...body.matchAll(/(?:^|[;{])\s*([a-z-]+)\s*:/g)].map((p) => p[1]);
    for (const prop of props) {
      assert.ok(["transform", "opacity", "visibility"].includes(prop), `keyframe ${m[1]} animates ${prop}`);
    }
  }
});
