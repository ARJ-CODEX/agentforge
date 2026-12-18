import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Core from "../core.js";

/* MiniMax 1.2.7 compaction review fix, behavioral on a tiny window:
   effective-budget threshold, 40-50% post-compaction target, hysteresis,
   minimum-savings anti-thrash gate, and one consistent estimator. */
const tiny = Core.normalizeProvider({
  name: "Tiny", presetId: "custom-openai", protocol: "openai-compatible",
  baseUrl: "https://api.example.com/v1", model: "tiny", contextTokens: 1024, maxOutputTokens: 256
});
const msg = (role, words, i) => ({ id: `m${i}`, role, content: "word ".repeat(words), createdAt: i, status: "complete" });
const full = () => Array.from({ length: 10 }, (_, i) => msg(i % 2 ? "assistant" : "user", 120, i));

test("effective budget subtracts capped output, tool and safety reserves", () => {
  const budget = Core.compactionBudget(tiny);
  assert.equal(budget.limit, 1024);
  assert.equal(budget.outputReserve, 256);
  assert.equal(budget.effectiveBudget, 1024 - 256 - budget.toolReserve - budget.safetyReserve);
  assert.equal(budget.autoThresholdTokens, Math.floor(budget.effectiveBudget * 0.8));
  assert.equal(budget.softWarnTokens, Math.floor(budget.effectiveBudget * 0.7));
  assert.equal(budget.hardThresholdTokens, Math.floor(budget.effectiveBudget * 0.95));
  assert.ok(budget.targetTokens / budget.limit >= 0.4 && budget.targetTokens / budget.limit <= 0.5,
    `target=${budget.targetTokens}`);
  assert.ok(budget.targetTokens < budget.autoThresholdTokens, "hysteresis gap");
  // A huge output limit cannot eat the whole window: reserve caps at 25%.
  const huge = Core.compactionBudget(Core.normalizeProvider({
    name: "H", presetId: "custom-openai", protocol: "openai-compatible",
    baseUrl: "https://api.example.com/v1", model: "h", contextTokens: 128000, maxOutputTokens: 1000000
  }));
  assert.equal(huge.outputReserve, 32000);
  assert.ok(huge.effectiveBudget >= 64000);
});

test("one estimator: footer, planner and message tokens agree; percent uncapped", () => {
  const messages = full();
  const fill = Core.contextFillModel(messages, tiny);
  const plan = Core.planCompaction(messages, { contextLimit: 1024 });
  const summed = messages.reduce((sum, m) => sum + Core.estimateMessageTokens(m), 0);
  assert.equal(fill.used, summed);
  assert.equal(plan.totalTokens, summed);
  assert.equal(Core.messageTokens(messages[0]), Core.estimateMessageTokens(messages[0]));
  assert.ok(fill.percent > 100, `percent=${fill.percent} must not saturate at 100`);
  assert.equal(fill.percentCapped, 100);
});

test("tiny window: auto-compact projects into the 40-50% band, not 79%", () => {
  const messages = full();
  const decision = Core.autoCompactDecision(messages, tiny);
  assert.equal(decision.needed, true);
  assert.ok(decision.projectedPercent >= 40 && decision.projectedPercent <= 50,
    `projected=${decision.projectedPercent}`);
  assert.ok(decision.savingsShare >= 0.25);
  assert.match(decision.reason, /effective budget/);
  // Even a summary that fills its whole budget lands in the band.
  const summary = "summary ".repeat(Math.ceil(decision.plan.summaryBudgetTokens / 2));
  const applied = Core.applyCompaction(messages, { summary, plan: decision.plan });
  const after = Core.contextFillModel(applied.messages, tiny);
  assert.ok(after.percent <= 55, `after=${after.percent}`);
  assert.equal(Core.autoCompactDecision(applied.messages, tiny).needed, false);
});

test("hysteresis: small follow-ups do not re-trigger; real growth does", () => {
  const decision = Core.autoCompactDecision(full(), tiny);
  const applied = Core.applyCompaction(full(), { summary: "Short summary.", plan: decision.plan });
  const grown = [...applied.messages, msg("user", 20, 99), msg("assistant", 20, 100)];
  assert.equal(Core.autoCompactDecision(grown, tiny).needed, false, "no thrash after compaction");
  const muchBigger = [...grown, ...Array.from({ length: 6 }, (_, i) => msg("user", 120, 200 + i))];
  assert.equal(Core.autoCompactDecision(muchBigger, tiny).needed, true);
});

test("minimum-savings gate: low-saving auto-compaction is skipped below hard ceiling", () => {
  // One huge recent message dominates the tail, so summarising the small
  // older messages saves almost nothing.
  const messages = [
    msg("user", 10, 1), msg("assistant", 10, 2), msg("user", 10, 3),
    msg("assistant", 400, 4)
  ];
  const decision = Core.autoCompactDecision(messages, tiny);
  assert.ok(decision.used >= decision.autoThresholdTokens, `used=${decision.used}`);
  assert.ok(decision.savingsShare < 0.25, `savings=${decision.savingsShare}`);
  if (!decision.hard) {
    assert.equal(decision.needed, false);
    assert.match(decision.reason, /skipped/);
  }
  // Short chats still never auto-compact.
  assert.equal(Core.autoCompactDecision([msg("user", 2000, 1)], tiny).needed, false);
});

test("app wiring uses the single decision model and summary budget", () => {
  const app = readFileSync(new URL("../app.js", import.meta.url), "utf8");
  assert.match(app, /Core\.autoCompactDecision\(conversation\.messages, provider\)/);
  assert.match(app, /summaryBudgetTokens/);
  assert.match(app, /deterministicSummary\(older, summaryMaxChars\)/);
  assert.match(app, /if \(options\.auto && !plan\.needed\) return false;/);
  assert.doesNotMatch(app, /85%\+|half the input limit/);
});
