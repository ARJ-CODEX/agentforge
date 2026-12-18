import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Core from "../core.js";

/* Behavioral: tiny 1,024-token input limit fills fast; observe the fill
   percent cross the auto-compact threshold and compaction shrink it. */
const tiny = Core.normalizeProvider({
  name: "Tiny", presetId: "custom-openai", protocol: "openai-compatible",
  baseUrl: "https://api.example.com/v1", model: "tiny", contextTokens: 1024, maxOutputTokens: 256
});
const msg = (role, words, i) => ({ id: `m${i}`, role, content: "word ".repeat(words), createdAt: i, status: "complete" });

test("footer fill percent rises with messages and draft", () => {
  const empty = Core.contextFillModel([], tiny);
  assert.equal(empty.percent, 0);
  assert.equal(empty.autoCompact, false);
  const half = Core.contextFillModel([msg("user", 200, 1), msg("assistant", 200, 2)], tiny);
  assert.ok(half.percent > 30 && half.percent < 85, `half=${half.percent}`);
  const withDraft = Core.contextFillModel([msg("user", 200, 1)], tiny, 500);
  assert.ok(withDraft.percent > half.percent);
  assert.equal(withDraft.limit, 1024);
});

test("auto-compact decision fires near full and compaction shrinks fill", () => {
  const messages = Array.from({ length: 10 }, (_, i) => msg(i % 2 ? "assistant" : "user", 120, i));
  const decision = Core.autoCompactDecision(messages, tiny);
  assert.ok(decision.used >= decision.autoThresholdTokens, `used=${decision.used}`);
  assert.equal(decision.needed, true);
  assert.match(decision.reason, /auto-compacting/);

  const plan = decision.plan;
  assert.ok(plan.tailStart > 0, "older messages summarised");
  const applied = Core.applyCompaction(messages, { summary: "Short summary.", plan });
  assert.ok(applied.messages.length < messages.length);
  assert.match(applied.messages[0].content, /Context summary checkpoint/);
  const after = Core.contextFillModel(applied.messages, tiny);
  assert.ok(after.percent < decision.percent, `after=${after.percent} before=${decision.percent}`);
  assert.equal(Core.autoCompactDecision(applied.messages, tiny).needed, false);
});

test("short chats never auto-compact even when full", () => {
  const decision = Core.autoCompactDecision([msg("user", 2000, 1)], tiny);
  assert.ok(decision.percent > 100, "percent is uncapped");
  assert.equal(decision.percentCapped, 100);
  assert.equal(decision.needed, false);
});

test("footer indicator and auto-compact are wired in the composer", () => {
  const app = readFileSync(new URL("../app.js", import.meta.url), "utf8");
  assert.match(app, /context-fill-text/);
  assert.match(app, /Context \$\{rounded\}%/);
  assert.match(app, /autoCompactDecision\(conversation\.messages, providerFor\(agent\)\)/);
  assert.match(app, /await compactConversation\(conversation, agent, \{ auto: true \}\)/);
  const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");
  assert.match(css, /\.context-fill\{/);
});
