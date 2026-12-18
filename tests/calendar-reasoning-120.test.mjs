import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const Core = require("../core.js");
const read = (f) => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");
const HOUR = 3600000, DAY = 86400000;

test("schedules normalize, persist in state, and survive export/import shape", () => {
  const now = Date.now();
  const state = Core.normalizeState({ schedules: [
    { title: "Morning brief", kind: "agent", prompt: "Summarize", runAt: now + HOUR, repeat: "daily" },
    { title: "Bad", runAt: 0 },
    { title: "Once", kind: "reminder", runAt: now + HOUR, repeat: "bogus" }
  ], settings: { reasoningLevel: "max" } });
  assert.equal(state.schedules.length, 2);
  assert.equal(state.schedules[0].repeat, "daily");
  assert.equal(state.schedules[1].repeat, "none");
  assert.equal(state.settings.reasoningLevel, "max");
  assert.equal(Core.normalizeState({}).settings.reasoningLevel, "auto");
  assert.deepEqual(Core.normalizeState({}).schedules, []);
  const exported = Core.exportState(state);
  assert.equal(exported.state.schedules.length, 2);
  assert.equal(exported.state.settings.reasoningLevel, "max");
});

test("due, next-run, and advance logic: repeats skip missed, one-time disables", () => {
  const t0 = 1800000000000;
  const daily = Core.normalizeSchedule({ title: "D", runAt: t0, repeat: "daily", kind: "reminder" });
  assert.equal(Core.nextScheduleRun(daily, t0 - 1), t0);
  assert.equal(Core.nextScheduleRun(daily, t0 + 2.5 * DAY), t0 + 3 * DAY);
  assert.deepEqual(Core.dueSchedules([daily], t0 + DAY).map((s) => s.title), ["D"]);
  assert.deepEqual(Core.dueSchedules([daily], t0 - 1), []);
  const advanced = Core.advanceSchedule(daily, t0 + 2.5 * DAY);
  assert.equal(advanced.runAt, t0 + 3 * DAY);
  assert.equal(advanced.lastStatus, "missed");
  assert.equal(advanced.enabled, true);
  const once = Core.normalizeSchedule({ title: "O", runAt: t0, repeat: "none" });
  const done = Core.advanceSchedule(once, t0 + 1000);
  assert.equal(done.enabled, false);
  assert.equal(done.lastStatus, "done");
  assert.equal(Core.nextScheduleRun(done, t0), 0);
  const weekly = Core.normalizeSchedule({ title: "W", runAt: t0, repeat: "weekly" });
  assert.equal(Core.advanceSchedule(weekly, t0 + 8 * DAY).runAt, t0 + 14 * DAY);
});

test("calendar UI and scheduler engine are wired with honest limits", () => {
  const app = read("app.js");
  assert.match(app, /\["calendar", "Calendar"/);
  assert.match(app, /"chat", "code", "tasks", "calendar", "create"/);
  assert.match(app, /calendar: renderCalendar/);
  assert.match(app, /function renderCalendar\(main\)/);
  assert.match(app, /function editSchedule\(existing\)/);
  assert.match(app, /datetime-local/);
  assert.match(app, /function startScheduler\(\)/);
  assert.match(app, /Core\.dueSchedules\(state\.schedules/);
  assert.match(app, /clearTimeout\(scheduleTimer\)/);
  assert.match(app, /not an operating-system alarm/);
  assert.match(app, /deferred 1 minute/);
  assert.match(app, /Notification\.requestPermission/);
});

test("reasoning Off/Low/High/Max maps natively per provider with honest fallback", () => {
  assert.deepEqual(Core.REASONING_LEVELS.map((l) => l.id), ["auto", "off", "low", "high", "max"]);
  const openai = { type: "openai-compatible", presetId: "openai", model: "gpt-5.2", baseUrl: "https://api.openai.com/v1", apiKey: "x", contextTokens: 128000, maxOutputTokens: 8192 };
  assert.equal(Core.reasoningPlan(openai, "balanced", "off").patch.reasoning_effort, "minimal");
  assert.equal(Core.reasoningPlan(openai, "balanced", "low").patch.reasoning_effort, "low");
  assert.equal(Core.reasoningPlan(openai, "eco", "high").patch.reasoning_effort, "high");
  assert.equal(Core.reasoningPlan(openai, "eco", "max").patch.reasoning_effort, "xhigh");
  assert.equal(Core.reasoningPlan(openai, "balanced", "auto").patch.reasoning_effort, "medium");
  const req = Core.providerRequest(openai, [{ role: "user", content: "Hi" }], [], "eco", false, "max");
  assert.equal(req.body.reasoning_effort, "xhigh");
  const anthropic = { type: "openai-compatible", presetId: "anthropic", model: "claude-sonnet-4-5", baseUrl: "https://api.anthropic.com/v1", apiKey: "x", contextTokens: 200000, maxOutputTokens: 16384 };
  assert.deepEqual(Core.reasoningPlan(anthropic, "balanced", "off").patch, {});
  assert.equal(Core.reasoningPlan(anthropic, "balanced", "low").patch.thinking.budget_tokens, 1024);
  assert.equal(Core.reasoningPlan(anthropic, "balanced", "max").patch.thinking.budget_tokens, 16384);
  const gemini = Core.normalizeProvider({ type: "openai-compatible", presetId: "google-gemini", model: "gemini-2.5-flash", baseUrl: "https://generativelanguage.googleapis.com/v1beta", apiKey: "x", contextTokens: 1000000, maxOutputTokens: 8192 });
  assert.equal(Core.reasoningPlan(gemini, "balanced", "off").patch.generationConfig.thinkingConfig.thinkingBudget, 0);
  assert.equal(Core.reasoningPlan(gemini, "balanced", "high").patch.generationConfig.thinkingConfig.thinkingBudget, 8192);
  const ollama = { type: "ollama", presetId: "ollama", model: "qwen3:8b", baseUrl: "http://localhost:11434", contextTokens: 32768, maxOutputTokens: 4096 };
  assert.equal(Core.reasoningPlan(ollama, "max", "off").patch.think, false);
  assert.equal(Core.reasoningPlan(ollama, "eco", "high").patch.think, true);
  const unknown = { type: "openai-compatible", presetId: "custom", model: "mystery-1", baseUrl: "https://example.com/v1", apiKey: "x", contextTokens: 32000, maxOutputTokens: 4096 };
  const fallback = Core.reasoningPlan(unknown, "balanced", "max");
  assert.equal(fallback.native, false);
  assert.match(fallback.note, /cannot be sent natively/);
  assert.equal(Core.normalizeReasoningLevel("bogus"), "auto");
  const estimate = Core.runEstimate({ prompt: "hi", intensity: "eco", provider: openai, reasoningLevel: "max" });
  assert.equal(estimate.reasoningLevel, "max");
  assert.match(estimate.costWarning, /Max reasoning/);
});

test("reasoning selector is persisted in chat and settings UI", () => {
  const app = read("app.js");
  assert.match(app, /Reasoning \(brain\)/);
  assert.match(app, /state\.settings\.reasoningLevel = Core\.normalizeReasoningLevel\(thinkingSelect\.value\)/);
  assert.match(app, /state\.settings\.reasoningLevel = Core\.normalizeReasoningLevel\(reasoning\.value\)/);
  assert.match(app, /reasoningLevel\(\)\)/);
  assert.match(app, /Auto follows intensity/);
});
